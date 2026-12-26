'use strict';

const crypto = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { WebSocketServer, WebSocket } = require('ws');
const { getPool } = require('./db');
const { decryptToken } = require('./nodes');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tickets = new Map();
const TICKET_TTL_MS = 30_000;
const MAX_TICKETS = 10_000;

function pruneTickets(now = Date.now()) {
  for (const [key, value] of tickets) if (value.expiresAt <= now) tickets.delete(key);
}

async function handleConsoleTicket(req, res, url, user, h) {
  const match = /^\/api\/v1\/servers\/([0-9a-f-]{36})\/console-ticket$/.exec(url.pathname);
  if (req.method !== 'POST' || !match) return false;
  if (!UUID_RE.test(match[1])) {
    h.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid server ID.' } });
    return true;
  }
  const result = await getPool().query(
    "SELECT s.id, s.owner_id, s.identifier, s.container_id, n.fqdn, n.token_ciphertext, n.status AS node_status FROM servers s JOIN nodes n ON n.id=s.node_id WHERE s.id=$1 AND s.owner_id=$2",
    [match[1], user.id]
  );
  const server = result.rows[0];
  if (!server) {
    h.send(res, 404, { error: { code: 'SERVER_NOT_FOUND', message: 'Server not found.' } });
    return true;
  }
  if (server.node_status !== 'online' || !server.container_id || !server.token_ciphertext) {
    h.send(res, 409, { error: { code: 'NODE_UNAVAILABLE', message: 'The server node is not available.' } });
    return true;
  }
  pruneTickets();
  if (tickets.size >= MAX_TICKETS) {
    h.send(res, 503, { error: { code: 'CONSOLE_BUSY', message: 'Too many console sessions are being initialized.' } });
    return true;
  }
  const ticket = crypto.randomBytes(32).toString('base64url');
  tickets.set(ticket, { userId: user.id, serverId: server.id, expiresAt: Date.now() + TICKET_TTL_MS });
  h.send(res, 201, { data: { ticket, expiresIn: TICKET_TTL_MS / 1000, websocketPath: '/api/v1/servers/' + server.id + '/console' } });
  return true;
}

function attachConsoleWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
    const match = /^\/api\/v1\/servers\/([0-9a-f-]{36})\/console$/.exec(url.pathname);
    const origin = req.headers.origin;
    let sameOrigin = false;
    try {
      const parsedOrigin = new URL(origin);
      sameOrigin = ['http:', 'https:'].includes(parsedOrigin.protocol) &&
        parsedOrigin.hostname.toLowerCase() === String(req.headers.host || '').split(':')[0].toLowerCase();
    } catch {}
    const ticket = url.searchParams.get('ticket') || '';
    if (req.method !== 'GET' || !sameOrigin || !match || !UUID_RE.test(match[1]) || !/^[A-Za-z0-9_-]{40,64}$/.test(ticket)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    pruneTickets();
    if (wss.clients.size >= 100) {
      socket.write('HTTP/1.1 503 Service Unavailable\\r\\nConnection: close\\r\\n\\r\\n');
      socket.destroy();
      return;
    }
    const grant = tickets.get(ticket);
    tickets.delete(ticket); // one-use even when the subsequent handshake or node lookup fails
    if (!grant || grant.expiresAt <= Date.now() || grant.serverId !== match[1]) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, grant);
    });
  });

  wss.on('connection', async (ws, req, grant) => {
    const abort = new AbortController();
    let upstream;
    ws.on('message', () => ws.close(1008, 'Console is output-only'));
    ws.once('close', () => abort.abort());
    ws.once('error', () => abort.abort());
    try {
      const result = await getPool().query(
        "SELECT s.identifier, s.container_id, n.fqdn, n.token_ciphertext, n.status AS node_status FROM servers s JOIN nodes n ON n.id=s.node_id WHERE s.id=$1 AND s.owner_id=$2",
        [grant.serverId, grant.userId]
      );
      const item = result.rows[0];
      if (!item || item.node_status !== 'online' || !item.container_id || !item.token_ciphertext) {
        ws.close(1008, 'Server is no longer available');
        return;
      }
      const base = new URL(item.fqdn);
      if (base.protocol !== 'https:' || base.username || base.password) {
        ws.close(1011, 'Node endpoint is not secure');
        return;
      }
      const target = new URL('/v1/containers/' + encodeURIComponent(item.identifier) + '/logs?tail=100', base);
      upstream = await fetch(target, {
        headers: { authorization: 'Bearer ' + decryptToken(item.token_ciphertext) },
        signal: abort.signal,
        redirect: 'error'
      });
      if (!upstream.ok || !upstream.body) {
        ws.close(1011, 'Node console stream unavailable');
        return;
      }
      const reader = upstream.body.getReader();
      const decoder = new StringDecoder('utf8');
      try {
        while (!abort.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          if (ws.readyState !== WebSocket.OPEN) break;
          // Pause upstream reads when the client buffer grows to avoid unbounded memory use.
          while (ws.bufferedAmount > 1024 * 1024 && ws.readyState === WebSocket.OPEN) {
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          if (ws.readyState !== WebSocket.OPEN) break;
          const text = decoder.write(Buffer.from(value));
          if (text) ws.send(text);
        }
        const remainder = decoder.end();
        if (remainder && ws.readyState === WebSocket.OPEN) ws.send(remainder);
      } finally {
        try { await reader.cancel(); } catch {}
      }
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, 'Log stream ended');
    } catch (error) {
      if (!abort.signal.aborted) {
        console.error('Console stream failed:', error.message);
        if (ws.readyState === WebSocket.OPEN) ws.close(1011, 'Console stream failed');
      }
    } finally {
      if (upstream?.body) {
        try { await upstream.body.cancel(); } catch {}
      }
    }
  });
  return wss;
}

module.exports = { handleConsoleTicket, attachConsoleWebSocket, pruneTickets };
