'use strict';

const crypto = require('node:crypto');
const { getPool } = require('./db');
const { decryptToken } = require('./nodes');
const { resolveTemplate } = require('./templates');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SERVER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,63}$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$/;

function publicServer(row) {
  return {
    id: row.id,
    identifier: row.identifier,
    name: row.name,
    nodeId: row.node_id,
    ownerId: row.owner_id,
    image: row.image,
    memoryMb: row.memory_mb,
    cpuLimit: Number(row.cpu_limit),
    status: row.status,
    containerId: row.container_id,
    lastError: row.last_error,
    volumeName: row.volume_name,
    ports: row.ports || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function callDaemon(node, token, path, method = 'GET', payload) {
  const base = new URL(node.fqdn);
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('Node endpoint must use HTTPS');
  const url = new URL(path, base);
  const response = await fetch(url, {
    method,
    headers: {
      authorization: 'Bearer ' + token,
      ...(payload ? { 'content-type': 'application/json' } : {})
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(120000),
    redirect: 'error'
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { throw new Error('Node daemon returned invalid JSON'); }
  if (!response.ok) {
    const error = new Error('Node daemon request failed with HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function getNodeForControl(nodeId) {
  const result = await getPool().query(
    "SELECT id, fqdn, token_ciphertext, status FROM nodes WHERE id = $1 AND status = 'online'",
    [nodeId]
  );
  const node = result.rows[0];
  if (!node) return null;
  if (!node.token_ciphertext) throw new Error('Node token must be rotated before remote control can be enabled');
  return { ...node, token: decryptToken(node.token_ciphertext) };
}

async function handleUserServerRoute(req, res, url, user, helpers) {
  if (req.method === 'GET' && url.pathname === '/api/v1/servers') {
    const result = await getPool().query(
      `SELECT s.*, COALESCE(json_agg(json_build_object('hostPort',a.host_port,'containerPort',a.container_port,'protocol',a.protocol)) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS ports FROM servers s LEFT JOIN server_allocations a ON a.server_id = s.id WHERE s.owner_id = $1 GROUP BY s.id ORDER BY s.created_at DESC LIMIT 200`,
      [user.id]
    );
    helpers.send(res, 200, { data: { servers: result.rows.map(publicServer) } });
    return true;
  }

  const action = /^\/api\/v1\/servers\/([0-9a-f-]{36})\/(start|stop|restart|delete)$/.exec(url.pathname);
  if (req.method === 'POST' && action) {
    const id = action[1];
    if (!UUID_RE.test(id)) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid server ID.' } });
      return true;
    }
    const result = await getPool().query(
      'SELECT s.*, n.fqdn, n.token_ciphertext, n.status AS node_status FROM servers s JOIN nodes n ON n.id = s.node_id WHERE s.id = $1 AND s.owner_id = $2',
      [id, user.id]
    );
    const server = result.rows[0];
    if (!server) {
      helpers.send(res, 404, { error: { code: 'SERVER_NOT_FOUND', message: 'Server not found.' } });
      return true;
    }
    if (server.node_status !== 'online' || !server.token_ciphertext || !server.container_id) {
      helpers.send(res, 409, { error: { code: 'NODE_UNAVAILABLE', message: 'The server node is not available.' } });
      return true;
    }
    let token;
    try { token = decryptToken(server.token_ciphertext); }
    catch { helpers.send(res, 503, { error: { code: 'NODE_CONTROL_UNAVAILABLE', message: 'Node control credentials are unavailable.' } }); return true; }
    const operation = action[2];
    try {
      if (operation === 'delete') {
        try {
          await callDaemon({ fqdn: server.fqdn }, token, '/v1/containers/' + encodeURIComponent(server.identifier), 'DELETE');
        } catch (error) {
          if (error.status !== 404) throw error;
        }
        if (server.volume_name) {
          try {
            await callDaemon({ fqdn: server.fqdn }, token, '/v1/volumes/' + encodeURIComponent(server.volume_name), 'DELETE');
          } catch (error) {
            if (error.status !== 404) throw error;
          }
        }
        await getPool().query('DELETE FROM servers WHERE id = $1 AND owner_id = $2', [id, user.id]);
        helpers.send(res, 200, { data: { deleted: true, id, dataVolumeDeleted: Boolean(server.volume_name) } });
        return true;
      }
      const result = await callDaemon({ fqdn: server.fqdn }, token, '/v1/containers/' + encodeURIComponent(server.identifier) + '/' + operation, 'POST');
      const status = operation === 'stop' ? 'stopped' : 'running';
      const updated = await getPool().query(
        'UPDATE servers SET status = $1, last_error = NULL, updated_at = NOW() WHERE id = $2 RETURNING *',
        [status, id]
      );
      helpers.send(res, 200, { data: { server: publicServer(updated.rows[0]), daemon: result } });
      return true;
    } catch (error) {
      await getPool().query("UPDATE servers SET status = 'error', last_error = $1, updated_at = NOW() WHERE id = $2", [error.message.slice(0, 500), id]);
      helpers.send(res, 502, { error: { code: 'NODE_OPERATION_FAILED', message: 'The node could not complete the requested operation.' } });
      return true;
    }
  }
  return false;
}

async function handleAdminServerRoute(req, res, url, admin, helpers) {
  if (req.method === 'GET' && url.pathname === '/api/v1/admin/servers') {
    const result = await getPool().query(`SELECT s.*, COALESCE(json_agg(json_build_object('hostPort',a.host_port,'containerPort',a.container_port,'protocol',a.protocol)) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS ports FROM servers s LEFT JOIN server_allocations a ON a.server_id = s.id GROUP BY s.id ORDER BY s.created_at DESC LIMIT 200`);
    helpers.send(res, 200, { data: { servers: result.rows.map(publicServer) } });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/admin/servers') {
    const body = await helpers.readJson(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const ownerId = typeof body.ownerId === 'string' ? body.ownerId : '';
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : '';
    const imageInput = typeof body.image === 'string' ? body.image : '';
    const templateId = typeof body.templateId === 'string' ? body.templateId : null;
    const environmentInput = body.environment === undefined ? {} : body.environment;
    const memoryMb = body.memoryMb;
    const cpuLimit = body.cpuLimit;
    const ports = body.ports === undefined ? [] : body.ports;
    if (Object.keys(body).some((key) => !['name','ownerId','nodeId','image','templateId','environment','memoryMb','cpuLimit','ports'].includes(key)) ||
        !SERVER_NAME_RE.test(name) || !UUID_RE.test(ownerId) || !UUID_RE.test(nodeId) ||
        (!templateId && !IMAGE_RE.test(imageInput)) || (templateId && (!UUID_RE.test(templateId) || imageInput)) || !environmentInput || typeof environmentInput !== 'object' || Array.isArray(environmentInput) || !Number.isInteger(memoryMb) || memoryMb < 256 || memoryMb > 8192 ||
        typeof cpuLimit !== 'number' || !Number.isFinite(cpuLimit) || cpuLimit < 0.25 || cpuLimit > 4 ||
        !Array.isArray(ports) || ports.length > 16 || ports.some((p) => !p || Object.keys(p).some((k) => !['hostPort','containerPort','protocol'].includes(k)) ||
          !Number.isInteger(p.hostPort) || p.hostPort < 1024 || p.hostPort > 65535 ||
          !Number.isInteger(p.containerPort) || p.containerPort < 1 || p.containerPort > 65535 || !['tcp','udp'].includes(p.protocol))) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid server name, owner, node, image, or resource limits.' } });
      return true;
    }

    let image = imageInput;
    let environment = {};
    if (templateId) {
      const resolved = await resolveTemplate(templateId, environmentInput);
      if (resolved.error) {
        const messages = {
          TEMPLATE_NOT_FOUND: 'Enabled server template not found.',
          UNKNOWN_ENVIRONMENT_KEY: 'An environment variable is not defined by this template.',
          REQUIRED_ENVIRONMENT_MISSING: 'Required environment variable missing: ' + resolved.key,
          INVALID_ENVIRONMENT_VALUE: 'Invalid value for environment variable: ' + resolved.key
        };
        const status = resolved.error === 'TEMPLATE_NOT_FOUND' ? 404 : 400;
        helpers.send(res, status, { error: { code: resolved.error, message: messages[resolved.error] } });
        return true;
      }
      image = resolved.image;
      environment = resolved.environment;
    } else if (Object.keys(environmentInput).length > 0) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Startup variables require a server template.' } });
      return true;
    }

    const owner = await getPool().query("SELECT id FROM users WHERE id = $1 AND status = 'active'", [ownerId]);
    if (!owner.rowCount) {
      helpers.send(res, 404, { error: { code: 'OWNER_NOT_FOUND', message: 'Active server owner not found.' } });
      return true;
    }
    let node;
    try { node = await getNodeForControl(nodeId); }
    catch (error) {
      helpers.send(res, 503, { error: { code: 'NODE_CONTROL_UNAVAILABLE', message: error.message } });
      return true;
    }
    if (!node) {
      helpers.send(res, 409, { error: { code: 'NODE_OFFLINE', message: 'Select an online node.' } });
      return true;
    }

    const id = crypto.randomUUID();
    const identifier = 'zy4-' + crypto.randomBytes(8).toString('hex');
    const volumeName = 'zy4-data-' + crypto.randomBytes(8).toString('hex');
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "INSERT INTO servers(id,owner_id,node_id,identifier,name,image,memory_mb,cpu_limit,volume_name,template_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')",
        [id, ownerId, nodeId, identifier, name, image, memoryMb, cpuLimit, volumeName, templateId]
      );
      for (const port of ports) {
        await client.query(
          'INSERT INTO server_allocations(server_id,node_id,host_port,container_port,protocol) VALUES($1,$2,$3,$4,$5)',
          [id, nodeId, port.hostPort, port.containerPort, port.protocol]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') {
        helpers.send(res, 409, { error: { code: 'PORT_IN_USE', message: 'One or more requested ports are already allocated on this node.' } });
        return true;
      }
      throw error;
    } finally {
      client.release();
    }
    try {
      const daemon = await callDaemon(node, node.token, '/v1/containers', 'POST', {
        name: identifier, image, memoryMb, cpus: cpuLimit, volumeName, ports, environment
      });
      if (typeof daemon.id !== 'string' || !/^[a-f0-9]{12,64}$/i.test(daemon.id)) {
        throw new Error('Node daemon returned an invalid container identifier');
      }
      const updated = await getPool().query(
        "UPDATE servers SET container_id = $1, status = 'running', last_error = NULL, updated_at = NOW() WHERE id = $2 RETURNING *",
        [daemon.id, id]
      );
      const allocations = await getPool().query(
        "SELECT host_port,container_port,protocol FROM server_allocations WHERE server_id = $1 ORDER BY host_port",
        [id]
      );
      updated.rows[0].ports = allocations.rows.map((p) => ({ hostPort: p.host_port, containerPort: p.container_port, protocol: p.protocol }));
      await getPool().query(
        "INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.server_created','server',$2,$3::jsonb)",
        [admin.id, id, JSON.stringify({ ownerId, nodeId, image, templateId, memoryMb, cpuLimit, ports, environmentKeys: Object.keys(environment) })]
      );
      helpers.send(res, 201, { data: { server: publicServer(updated.rows[0]) } });
    } catch (error) {
      await getPool().query(
        "UPDATE servers SET status = 'error', last_error = $1, updated_at = NOW() WHERE id = $2",
        [error.message.slice(0, 500), id]
      );
      await getPool().query('DELETE FROM server_allocations WHERE server_id = $1', [id]);
      helpers.send(res, 502, { error: { code: 'SERVER_CREATE_FAILED', message: 'The node could not create the container. The failed server record was retained for diagnosis.', serverId: id } });
    }
    return true;
  }
  return false;
}

module.exports = { handleUserServerRoute, handleAdminServerRoute, callDaemon };
