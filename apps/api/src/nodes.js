'use strict';

const crypto = require('node:crypto');
const { getPool } = require('./db');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,63}$/;

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function makeToken() {
  return crypto.randomBytes(48).toString('base64url');
}

function encryptionKey() {
  const raw = process.env.NODE_TOKEN_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error('NODE_TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters');
  return Buffer.from(raw, 'hex');
}

function encryptToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function decryptToken(value) {
  const raw = Buffer.from(value, 'base64');
  if (raw.length < 29) throw new Error('Stored node token ciphertext is invalid');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

function validNodeUrl(value) {
  if (typeof value !== 'string' || value.length > 255) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.search && !url.hash && url.pathname === '/';
  } catch { return false; }
}

function publicNode(row) {
  return {
    id: row.id,
    name: row.name,
    fqdn: row.fqdn,
    status: row.status,
    daemonVersion: row.daemon_version,
    dockerVersion: row.docker_version,
    cpuCores: row.cpu_cores,
    memoryTotalMb: row.memory_total_mb === null ? null : Number(row.memory_total_mb),
    memoryFreeMb: row.memory_free_mb === null ? null : Number(row.memory_free_mb),
    containersCount: row.containers_count,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at
  };
}

async function heartbeat(req, res, helpers) {
  const header = req.headers.authorization || '';
  const match = /^Bearer ([A-Za-z0-9_-]{64})$/.exec(header);
  if (!match) {
    helpers.send(res, 401, { error: { code: 'NODE_UNAUTHORIZED', message: 'Valid node token required.' } });
    return true;
  }
  const body = await helpers.readJson(req);
  const allowed = ['nodeId', 'daemonVersion', 'dockerVersion', 'cpuCores', 'memoryTotalMb', 'memoryFreeMb', 'containersCount'];
  if (Object.keys(body).some((key) => !allowed.includes(key)) ||
      !UUID_RE.test(body.nodeId || '') ||
      typeof body.daemonVersion !== 'string' || body.daemonVersion.length > 64 ||
      typeof body.dockerVersion !== 'string' || body.dockerVersion.length > 64 ||
      !Number.isInteger(body.cpuCores) || body.cpuCores < 1 || body.cpuCores > 4096 ||
      !Number.isSafeInteger(body.memoryTotalMb) || body.memoryTotalMb < 256 ||
      !Number.isSafeInteger(body.memoryFreeMb) || body.memoryFreeMb < 0 || body.memoryFreeMb > body.memoryTotalMb ||
      !Number.isInteger(body.containersCount) || body.containersCount < 0 || body.containersCount > 100000) {
    helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid node heartbeat payload.' } });
    return true;
  }
  const suppliedHash = Buffer.from(tokenHash(match[1]), 'hex');
  const result = await getPool().query(
    "SELECT id, token_hash FROM nodes WHERE id = $1 AND status <> 'disabled'",
    [body.nodeId]
  );
  const node = result.rows[0];
  if (!node || !crypto.timingSafeEqual(suppliedHash, Buffer.from(node.token_hash, 'hex'))) {
    helpers.send(res, 401, { error: { code: 'NODE_UNAUTHORIZED', message: 'Node token is invalid or revoked.' } });
    return true;
  }
  const updated = await getPool().query(
    "UPDATE nodes SET status = 'online', daemon_version = $1, docker_version = $2, cpu_cores = $3, memory_total_mb = $4, memory_free_mb = $5, containers_count = $6, last_seen_at = NOW(), updated_at = NOW() WHERE id = $7 AND token_hash = $8 AND status <> 'disabled' RETURNING id, status, last_seen_at",
    [body.daemonVersion, body.dockerVersion, body.cpuCores, body.memoryTotalMb, body.memoryFreeMb, body.containersCount, body.nodeId, tokenHash(match[1])]
  );
  if (!updated.rowCount) {
    helpers.send(res, 401, { error: { code: 'NODE_UNAUTHORIZED', message: 'Node token was revoked.' } });
    return true;
  }
  helpers.send(res, 200, { data: { nodeId: updated.rows[0].id, status: updated.rows[0].status, lastSeenAt: updated.rows[0].last_seen_at } });
  return true;
}

async function handleAdminNodeRoute(req, res, url, admin, helpers) {
  if (req.method === 'GET' && url.pathname === '/api/v1/admin/nodes') {
    const result = await getPool().query('SELECT * FROM nodes ORDER BY created_at DESC LIMIT 200');
    helpers.send(res, 200, { data: { nodes: result.rows.map(publicNode) } });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/admin/nodes') {
    const body = await helpers.readJson(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const fqdn = typeof body.fqdn === 'string' ? body.fqdn.trim().toLowerCase() : '';
    if (Object.keys(body).some((key) => !['name', 'fqdn'].includes(key)) ||
        !NAME_RE.test(name) || !validNodeUrl(fqdn)) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Name and HTTPS node URL are required.' } });
      return true;
    }
    const id = crypto.randomUUID();
    const token = makeToken();
    const client = await getPool().connect();
    let created;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        'INSERT INTO nodes(id,name,fqdn,token_hash,token_ciphertext,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
        [id, name, fqdn, tokenHash(token), encryptToken(token), admin.id]
      );
      await client.query(
        "INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.node_created','node',$2,$3::jsonb)",
        [admin.id, id, JSON.stringify({ name, fqdn })]
      );
      await client.query('COMMIT');
      created = result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') {
        helpers.send(res, 409, { error: { code: 'NODE_EXISTS', message: 'A node with this URL already exists.' } });
        return true;
      }
      throw error;
    } finally {
      client.release();
    }
    helpers.send(res, 201, { data: { node: publicNode(created), token, tokenWarning: 'This token is shown once. Store it securely in the node daemon environment.' } });
    return true;
  }

  const rotate = /^\/api\/v1\/admin\/nodes\/([0-9a-f-]{36})\/rotate-token$/.exec(url.pathname);
  if (req.method === 'POST' && rotate) {
    const id = rotate[1];
    if (!UUID_RE.test(id)) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid node ID.' } });
      return true;
    }
    const token = makeToken();
    const client = await getPool().connect();
    let rotated;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        "UPDATE nodes SET token_hash = $1, token_ciphertext = $2, status = 'pending', last_seen_at = NULL, updated_at = NOW() WHERE id = $3 AND status <> 'disabled' RETURNING *",
        [tokenHash(token), encryptToken(token), id]
      );
      if (!result.rowCount) {
        await client.query('ROLLBACK');
        helpers.send(res, 404, { error: { code: 'NODE_NOT_FOUND', message: 'Active node not found.' } });
        return true;
      }
      await client.query(
        "INSERT INTO audit_logs(actor_user_id,action,target_type,target_id) VALUES($1,'admin.node_token_rotated','node',$2)",
        [admin.id, id]
      );
      await client.query('COMMIT');
      rotated = result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    helpers.send(res, 200, { data: { node: publicNode(rotated), token, tokenWarning: 'The previous token is now invalid. This token is shown once.' } });
    return true;
  }

  const status = /^\/api\/v1\/admin\/nodes\/([0-9a-f-]{36})\/status$/.exec(url.pathname);
  if (req.method === 'PATCH' && status) {
    const id = status[1];
    const body = await helpers.readJson(req);
    if (!UUID_RE.test(id) || Object.keys(body).length !== 1 || !['active', 'disabled'].includes(body.status)) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Status must be active or disabled.' } });
      return true;
    }
    const next = body.status === 'active' ? 'pending' : 'disabled';
    const client = await getPool().connect();
    let changed;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        'UPDATE nodes SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
        [next, id]
      );
      if (!result.rowCount) {
        await client.query('ROLLBACK');
        helpers.send(res, 404, { error: { code: 'NODE_NOT_FOUND', message: 'Node not found.' } });
        return true;
      }
      await client.query(
        "INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.node_status_changed','node',$2,$3::jsonb)",
        [admin.id, id, JSON.stringify({ status: body.status })]
      );
      await client.query('COMMIT');
      changed = result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    helpers.send(res, 200, { data: { node: publicNode(changed) } });
    return true;
  }
  return false;
}

module.exports = { heartbeat, handleAdminNodeRoute, tokenHash, makeToken, validNodeUrl, decryptToken, encryptToken };
