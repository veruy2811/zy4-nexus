'use strict';

const http = require('node:http');
const { handleConsoleTicket, attachConsoleWebSocket } = require('./console');
const crypto = require('node:crypto');
const { loadConfig } = require('./config');
const { getPool, closePool } = require('./db');
const { migrate } = require('./migrate');
const { heartbeat: nodeHeartbeat, handleAdminNodeRoute } = require('./nodes');
const { handleUserServerRoute, handleAdminServerRoute } = require('./servers');
const { handleUserFileRoute } = require('./files');
const { handleUserTemplateRoute, handleAdminTemplateRoute } = require('./templates');
const { handleUserEggRoute, handleAdminEggRoute } = require('./eggs');
const { hashPassword, verifyPassword, signAccessToken, verifyAccessToken } = require('./security');

const config = loadConfig();
const rateBuckets = new Map();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'"
  });
  res.end(payload);
}

function requestIp(req) {
  // Only trust X-Real-IP when the API has no published host port and traffic enters via the private web proxy.
  const forwarded = config.trustProxy ? req.headers['x-real-ip'] : null;
  return typeof forwarded === 'string' && forwarded.length <= 64 ? forwarded : (req.socket.remoteAddress || 'unknown');
}

function rateLimit(req, res, bucket, limit, windowMs) {
  const ip = requestIp(req);
  const key = bucket + ':' + ip;
  const now = Date.now();
  let entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + windowMs };
  entry.count += 1;
  rateBuckets.set(key, entry);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (v.resetAt <= now) rateBuckets.delete(k);
  }
  if (entry.count > limit) {
    res.setHeader('retry-after', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
    send(res, 429, { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } });
    return false;
  }
  return true;
}

async function readJson(req, maxBytes = config.bodyLimitBytes) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    const error = new Error('Content-Type must be application/json');
    error.status = 415;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('Request body is too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('JSON body must be an object');
    return parsed;
  } catch {
    const error = new Error('Invalid JSON body');
    error.status = 400;
    throw error;
  }
}

function bearer(req) {
  const value = req.headers.authorization || '';
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(value);
  return match ? match[1] : null;
}

async function authenticate(req) {
  const token = bearer(req);
  if (!token) return null;
  const claims = verifyAccessToken(token, config.jwtSecret);
  if (!claims) return null;
  const result = await getPool().query(
    'SELECT id, email, display_name, role, status, token_version, created_at FROM users WHERE id = $1',
    [claims.sub]
  );
  const user = result.rows[0];
  if (!user || user.status !== 'active' || user.token_version !== claims.ver) return null;
  return user;
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.display_name,
    role: user.role,
    createdAt: user.created_at
  };
}

async function audit(actorId, action, targetId, req) {
  await getPool().query(
    'INSERT INTO audit_logs(actor_user_id, action, target_type, target_id, ip_address) VALUES ($1, $2, $3, $4, $5)',
    [actorId, action, 'user', targetId || null, requestIp(req)]
  );
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') {
    return send(res, 200, { status: 'ok', service: 'zy4-nexus-api', version: process.env.ZY4_NEXUS_VERSION || '0.4.0', timestamp: new Date().toISOString() });
  }
  if (req.method === 'GET' && url.pathname === '/ready') {
    await getPool().query('SELECT 1');
    return send(res, 200, { status: 'ready', checks: { mysql: 'ok' } });
  }
  if (req.method === 'GET' && url.pathname === '/') {
    return send(res, 200, { name: 'ZY4 Nexus API', version: process.env.ZY4_NEXUS_VERSION || '0.2.0', endpoints: ['/health', '/ready', '/api/v1/auth/register', '/api/v1/auth/login', '/api/v1/auth/me', '/api/v1/auth/logout'] });
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/auth/register') {
    if (!rateLimit(req, res, 'register', 5, 15 * 60 * 1000)) return;
    const body = await readJson(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!EMAIL_RE.test(email) || email.length > 254) return send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'A valid email address is required.' } });
    if (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) return send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Name must be 2–80 characters.' } });
    if (password.length < 12 || password.length > 128) return send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Password must be 12–128 characters.' } });

    const pool = getPool();
    const client = await pool.connect();
    let user;
    try {
      const lock = await client.query("SELECT GET_LOCK('zy4_nexus_first_user', 10) AS acquired");
      if (Number(lock.rows[0]?.acquired) !== 1) throw new Error('Could not acquire first-user registration lock');
      await client.query('BEGIN');
      const count = await client.query('SELECT COUNT(*) AS total FROM users');
      const role = count.rows[0].total === 0 ? 'admin' : 'user';
      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      await client.query(
        'INSERT INTO users(id,email,display_name,password_hash,role) VALUES($1,$2,$3,$4,$5)',
        [id, email, name, passwordHash, role]
      );
      user = (await client.query('SELECT id,email,display_name,role,status,token_version,created_at FROM users WHERE id=$1', [id])).rows[0];
      await client.query(
        'INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,ip_address) VALUES($1,$2,$3,$4,$5)',
        [id, 'auth.register', 'user', id, req.socket.remoteAddress || null]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === 'ER_DUP_ENTRY') return send(res, 409, { error: { code: 'EMAIL_EXISTS', message: 'An account with this email already exists.' } });
      throw error;
    } finally {
      try { await client.query("SELECT RELEASE_LOCK('zy4_nexus_first_user')"); } catch {}
      client.release();
    }
    const token = signAccessToken(user, config.jwtSecret, config.tokenTtlSeconds);
    return send(res, 201, { data: { user: publicUser(user), accessToken: token, tokenType: 'Bearer', expiresIn: config.tokenTtlSeconds } });
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/auth/login') {
    if (!rateLimit(req, res, 'login', 10, 15 * 60 * 1000)) return;
    const body = await readJson(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!EMAIL_RE.test(email) || password.length > 128) return send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Email or password format is invalid.' } });
    const result = await getPool().query(
      'SELECT id,email,display_name,password_hash,role,status,token_version,created_at FROM users WHERE email = $1',
      [email]
    );
    const user = result.rows[0];
    const valid = await verifyPassword(password, user ? user.password_hash : 'invalid');
    if (!user || !valid || user.status !== 'active') return send(res, 401, { error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    const token = signAccessToken(user, config.jwtSecret, config.tokenTtlSeconds);
    await audit(user.id, 'auth.login', user.id, req);
    return send(res, 200, { data: { user: publicUser(user), accessToken: token, tokenType: 'Bearer', expiresIn: config.tokenTtlSeconds } });
  }

  if (req.method === 'GET' && url.pathname === '/api/v1/auth/me') {
    const user = await authenticate(req);
    if (!user) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    return send(res, 200, { data: { user: publicUser(user) } });
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/auth/logout') {
    const user = await authenticate(req);
    if (!user) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    await getPool().query('UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1', [user.id]);
    await audit(user.id, 'auth.logout', user.id, req);
    return send(res, 200, { data: { loggedOut: true } });
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/node/heartbeat') {
    return nodeHeartbeat(req, res, { send, readJson });
  }

  if (url.pathname === '/api/v1/eggs') {
    const user = await authenticate(req);
    if (!user) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    if (await handleUserEggRoute(req, res, url, { send, readJson })) return;
  }

  if (url.pathname === '/api/v1/templates') {
    const user = await authenticate(req);
    if (!user) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    if (await handleUserTemplateRoute(req, res, url, { send, readJson })) return;
  }

  if (url.pathname.startsWith('/api/v1/servers')) {
    const user = await authenticate(req);
    if (!user) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    if (url.pathname.endsWith('/console-ticket') && !rateLimit(req, res, 'console-ticket', 20, 60 * 1000)) return;
    if (await handleConsoleTicket(req, res, url, user, { send })) return;
    if (url.pathname.includes('/files') && !rateLimit(req, res, 'server-files', 120, 60 * 1000)) return;
    if (await handleUserServerRoute(req, res, url, user, { send, readJson })) return;
    if (await handleUserFileRoute(req, res, url, user, { send })) return;
  }

  if (url.pathname.startsWith('/api/v1/admin/')) {
    const admin = await authenticate(req);
    if (!admin) return send(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'A valid access token is required.' } });
    if (admin.role !== 'admin') return send(res, 403, { error: { code: 'FORBIDDEN', message: 'Administrator access is required.' } });

    if (await handleAdminNodeRoute(req, res, url, admin, { send, readJson })) return;
    if (await handleAdminTemplateRoute(req, res, url, admin, { send, readJson })) return;
    if (await handleAdminEggRoute(req, res, url, admin, { send, readJson: req => readJson(req, 300 * 1024) })) return;
    if (await handleAdminServerRoute(req, res, url, admin, { send, readJson })) return;

    if (req.method === 'GET' && url.pathname === '/api/v1/admin/users') {
      const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1));
      const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
      const search = (url.searchParams.get('search') || '').trim().slice(0, 100);
      const offset = (page - 1) * limit;
      const params = search ? [`%${search}%`] : [];
      const where = search ? 'WHERE email LIKE $1 OR display_name LIKE $1' : '';
      const rows = await getPool().query(
        `SELECT id,email,display_name,role,status,created_at FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const count = await getPool().query(`SELECT COUNT(*) AS total FROM users ${where}`, params);
      return send(res, 200, { data: { users: rows.rows.map(publicUser).map((u, i) => ({ ...u, status: rows.rows[i].status })), pagination: { page, limit, total: count.rows[0].total, pages: Math.ceil(count.rows[0].total / limit) } } });
    }

    const statusMatch = /^\/api\/v1\/admin\/users\/([0-9a-f-]{36})\/status$/.exec(url.pathname);
    if (req.method === 'PATCH' && statusMatch) {
      const body = await readJson(req);
      if (!['active', 'suspended'].includes(body.status)) return send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Status must be active or suspended.' } });
      const targetId = statusMatch[1];
      const changed = await getPool().query(
        "UPDATE users SET status = $1, token_version = token_version + 1, updated_at = NOW() WHERE id = $2 AND role = 'user'",
        [body.status, targetId]
      );
      if (!changed.rowCount) return send(res, 404, { error: { code: 'USER_NOT_FOUND', message: 'Regular user not found.' } });
      await audit(admin.id, 'admin.user_status_changed', targetId, req);
      const refreshed = await getPool().query('SELECT id,email,display_name,role,status,token_version,created_at FROM users WHERE id=$1', [targetId]);
      return send(res, 200, { data: { user: { ...publicUser(refreshed.rows[0]), status: refreshed.rows[0].status } } });
    }
  }

  return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error('Request failed:', error.message);
    send(res, status, { error: { code: status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST', message: status >= 500 ? 'An internal error occurred.' : error.message } });
  }
});

attachConsoleWebSocket(server);

async function start() {
  await migrate();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  console.log(`ZY4 Nexus API listening on ${config.host}:${config.port}`);
  setInterval(() => {
    getPool().query("UPDATE nodes SET status = 'offline', updated_at = NOW() WHERE status = 'online' AND last_seen_at < NOW() - INTERVAL 90 SECOND")
      .catch((error) => console.error('Node offline monitor failed:', error.message));
  }, 30000).unref();
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  server.close(async () => {
    try { await closePool(); process.exit(0); }
    catch (error) { console.error('Shutdown error:', error.message); process.exit(1); }
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start().catch((error) => {
  console.error('Startup failed:', error.message);
  process.exit(1);
});
