'use strict';

const { getPool } = require('./db');
const { decryptToken } = require('./nodes');
const { callDaemon } = require('./servers');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function handleUserFileRoute(req, res, url, user, helpers) {
  const match = /^\/api\/v1\/servers\/([0-9a-f-]{36})\/files(?:\/(read))?$/.exec(url.pathname);
  if (!match || req.method !== 'GET') return false;
  const serverId = match[1];
  if (!UUID_RE.test(serverId)) { helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid server id.' } }); return true; }
  const path = url.searchParams.get('path') || '';
  if (Buffer.byteLength(path) > 1024) { helpers.send(res, 400, { error: { code: 'INVALID_PATH', message: 'File path exceeds 1024 bytes.' } }); return true; }
  const sql = 'SELECT s.id,s.identifier,n.fqdn,n.token_ciphertext FROM servers s JOIN nodes n ON n.id=s.node_id WHERE s.id=$1 AND s.owner_id=$2 AND n.status=\'online\'';
  const row = await getPool().query(sql, [serverId, user.id]);
  const server = row.rows[0];
  if (!server) { helpers.send(res, 404, { error: { code: 'SERVER_NOT_FOUND', message: 'Server not found or its node is offline.' } }); return true; }
  if (!server.token_ciphertext) { helpers.send(res, 409, { error: { code: 'NODE_TOKEN_REQUIRED', message: 'Rotate the node token before using file access.' } }); return true; }
  try {
    const token = decryptToken(server.token_ciphertext);
    const operation = match[2] ? 'read' : 'list';
    const endpoint = '/v1/containers/' + encodeURIComponent(server.identifier) + '/files' + (operation === 'read' ? '/read' : '') + '?path=' + encodeURIComponent(path);
    const result = await callDaemon({ fqdn: server.fqdn }, token, endpoint);
    helpers.send(res, 200, { data: result });
  } catch (error) {
    helpers.send(res, error.status || 502, { error: { code: 'FILE_OPERATION_FAILED', message: 'The node could not complete the file operation.' } });
  }
  return true;
}

module.exports = { handleUserFileRoute };
