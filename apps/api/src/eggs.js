'use strict';

const crypto = require('node:crypto');
const { getPool } = require('./db');

const IMAGE_RE = /^[a-z0-9][a-z0-9._/-]{0,180}(:[a-zA-Z0-9_.-]{1,64})?$/;
const ENV_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_EGG_BYTES = 256 * 1024;

function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function asJson(value) { return typeof value === 'string' ? JSON.parse(value) : value; }
function safeText(value, max, field, optional = false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new Error('Invalid Egg field: ' + field);
  }
  return value;
}

function validatePterodactylEgg(egg, nestNameOverride) {
  if (!object(egg)) throw new Error('Egg JSON must be an object.');
  const encoded = JSON.stringify(egg);
  if (Buffer.byteLength(encoded, 'utf8') > MAX_EGG_BYTES) throw new Error('Egg JSON exceeds 256 KiB.');
  const name = safeText(egg.name, 100, 'name');
  if (name.trim().length < 2) throw new Error('Egg name must contain at least 2 characters.');
  const author = safeText(egg.author, 254, 'author', true);
  const description = safeText(egg.description, 4000, 'description', true);
  const startup = safeText(egg.startup, 2048, 'startup');
  const nestName = safeText(nestNameOverride || egg.nestName || egg.nest_name || 'Imported', 80, 'nestName');
  if (!nestName.trim()) throw new Error('Nest name cannot be empty.');

  const externalUuid = egg._uuid === undefined || egg._uuid === null || egg._uuid === '' ? null : safeText(egg._uuid, 64, '_uuid');
  if (externalUuid && !UUID_RE.test(externalUuid)) throw new Error('Egg _uuid must be a UUID.');

  const images = egg.docker_images;
  if (!object(images) || Object.keys(images).length < 1 || Object.keys(images).length > 16) {
    throw new Error('Egg docker_images must contain between 1 and 16 images.');
  }
  for (const [label, image] of Object.entries(images)) {
    safeText(label, 80, 'docker_images label');
    if (typeof image !== 'string' || !IMAGE_RE.test(image)) throw new Error('Egg contains an invalid Docker image reference.');
  }

  const variables = egg.variables === undefined ? [] : egg.variables;
  if (!Array.isArray(variables) || variables.length > 64) throw new Error('Egg variables must be an array of at most 64 entries.');
  const seen = new Set();
  for (const variable of variables) {
    if (!object(variable)) throw new Error('Invalid Egg variable definition.');
    const key = variable.env_variable;
    if (typeof key !== 'string' || !ENV_RE.test(key) || seen.has(key)) throw new Error('Egg contains an invalid or duplicate environment variable.');
    seen.add(key);
    safeText(variable.name, 100, 'variable.name');
    safeText(variable.description || '', 500, 'variable.description');
    safeText(variable.default_value == null ? '' : variable.default_value, 1024, 'variable.default_value');
    if (typeof variable.user_viewable !== 'boolean' || typeof variable.user_editable !== 'boolean') throw new Error('Egg variable visibility flags must be boolean.');
    if (variable.rules !== undefined && (typeof variable.rules !== 'string' || variable.rules.length > 512)) throw new Error('Egg variable rules are invalid.');
    if (variable.field_type !== undefined && !['text','textarea','password'].includes(variable.field_type)) throw new Error('Unsupported Egg variable field type.');
  }

  const config = egg.config === undefined ? {} : egg.config;
  if (!object(config) || Buffer.byteLength(JSON.stringify(config)) > 64 * 1024) throw new Error('Egg config must be an object no larger than 64 KiB.');
  const scripts = egg.scripts === undefined ? {} : egg.scripts;
  if (!object(scripts) || Buffer.byteLength(JSON.stringify(scripts)) > 64 * 1024) throw new Error('Egg scripts must be an object no larger than 64 KiB.');
  if (scripts.installation !== undefined) {
    if (!object(scripts.installation)) throw new Error('Egg installation script metadata is invalid.');
    safeText(scripts.installation.script || '', 48 * 1024, 'scripts.installation.script');
    if (scripts.installation.container !== undefined) { const containerImage = safeText(scripts.installation.container, 180, 'scripts.installation.container'); if (!IMAGE_RE.test(containerImage)) throw new Error('Egg installation container image is invalid.'); }
    if (scripts.installation.entrypoint !== undefined && scripts.installation.entrypoint !== null) { const entrypoint = safeText(scripts.installation.entrypoint, 32, 'scripts.installation.entrypoint'); if (!['bash','/bin/bash','ash','/bin/ash','sh','/bin/sh'].includes(entrypoint)) throw new Error('Egg installation entrypoint is not supported.'); }
  }
  return { name, author, description, startup, nestName, externalUuid, images, variables, config, scripts, egg };
}


function normalizeGithubEggUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Egg URL must be a valid HTTPS GitHub URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error('Egg URL must be a plain HTTPS GitHub URL without credentials, port, query or fragment.');
  }
  if (url.hostname === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 5 || parts[2] !== 'blob') throw new Error('Use a GitHub blob URL pointing to a file.');
    url = new URL('https://raw.githubusercontent.com/' + parts[0] + '/' + parts[1] + '/' + parts.slice(3).join('/'));
  } else if (url.hostname !== 'raw.githubusercontent.com') {
    throw new Error('Only github.com and raw.githubusercontent.com URLs are allowed.');
  }
  if (url.pathname.split('/').filter(Boolean).length < 4) throw new Error('GitHub URL must identify an Egg JSON file.');
  return url.toString();
}

async function fetchGithubEgg(url) {
  const target = normalizeGithubEggUrl(url);
  const response = await fetch(target, {
    headers: { accept: 'application/json', 'user-agent': 'ZY4-Nexus-Egg-Importer' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status + ' while fetching Egg JSON.');
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_EGG_BYTES) throw new Error('Egg JSON exceeds 256 KiB.');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_EGG_BYTES) {
        await reader.cancel();
        throw new Error('Egg JSON exceeds 256 KiB.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); } catch { throw new Error('The GitHub file is not valid JSON.'); }
}

async function importPterodactylEgg(input, adminId, nestNameOverride) {
  const parsed = validatePterodactylEgg(input, nestNameOverride);
  const id = crypto.randomUUID();
  const result = await getPool().query(
    'INSERT INTO pterodactyl_eggs(id,external_uuid,nest_name,name,author,description,startup,docker_images,config,scripts,variables,egg_json,imported_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [id, parsed.externalUuid, parsed.nestName, parsed.name, parsed.author, parsed.description, parsed.startup,
      JSON.stringify(parsed.images), JSON.stringify(parsed.config), JSON.stringify(parsed.scripts),
      JSON.stringify(parsed.variables), JSON.stringify(parsed.egg), adminId]
  );
  return result.rowCount ? id : null;
}

function publicEgg(row, includeAdmin = false) {
  const result = {
    id: row.id, externalUuid: row.external_uuid, nest: row.nest_name, name: row.name,
    author: row.author, description: row.description, startup: row.startup,
    dockerImages: asJson(row.docker_images), variables: (asJson(row.variables) || []).filter(v => includeAdmin || v.user_viewable === true),
    enabled: Boolean(row.enabled), createdAt: row.created_at
  };
  if (includeAdmin) {
    result.config = asJson(row.config);
    result.scripts = asJson(row.scripts);
    result.eggJson = asJson(row.egg_json);
  }
  return result;
}

async function handleUserEggRoute(req, res, url, h) {
  if (req.method !== 'GET') return false;
  const detail = /^\/api\/v1\/eggs\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (detail) {
    const result = await getPool().query(
      'SELECT id,external_uuid,nest_name,name,author,description,startup,docker_images,variables,enabled,created_at FROM pterodactyl_eggs WHERE id=$1 AND enabled=TRUE',
      [detail[1]]
    );
    if (!result.rowCount) {
      h.send(res, 404, { error: { code: 'EGG_NOT_FOUND', message: 'Egg not found.' } });
      return true;
    }
    h.send(res, 200, { data: { egg: publicEgg(result.rows[0]), startupExecutionEnabled: true, installationScriptsEnabled: true } });
    return true;
  }
  if (url.pathname !== '/api/v1/eggs') return false;
  const result = await getPool().query(
    'SELECT id,external_uuid,nest_name,name,author,description,startup,docker_images,variables,enabled,created_at FROM pterodactyl_eggs WHERE enabled=TRUE ORDER BY nest_name,name LIMIT 500'
  );
  h.send(res, 200, { data: { eggs: result.rows.map(row => publicEgg(row)) } });
  return true;
}

async function handleAdminEggRoute(req, res, url, admin, h) {
  if (req.method === 'POST' && url.pathname === '/api/v1/admin/eggs/import') {
    const body = await h.readJson(req);
    if (Object.keys(body).some(key => !['egg','nestName'].includes(key)) || !object(body.egg)) {
      h.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Provide an Egg JSON object in the egg field.' } });
      return true;
    }
    try {
      const id = await importPterodactylEgg(body.egg, admin.id, body.nestName);
      h.send(res, 201, { data: { id, imported: true, executionEnabled: false } });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        h.send(res, 409, { error: { code: 'EGG_EXISTS', message: 'This Egg UUID or Nest/name combination is already imported.' } });
      } else if (error.message.startsWith('Invalid') || error.message.startsWith('Egg ') || error.message.startsWith('Nest ')) {
        h.send(res, 400, { error: { code: 'INVALID_EGG', message: error.message } });
      } else throw error;
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/admin/eggs/import-url') {
    const body = await h.readJson(req);
    if (Object.keys(body).some(key => !['url','nestName'].includes(key)) || typeof body.url !== 'string' || body.url.length > 2048) {
      h.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Provide a public GitHub Egg JSON URL.' } });
      return true;
    }
    try {
      const egg = await fetchGithubEgg(body.url);
      const id = await importPterodactylEgg(egg, admin.id, body.nestName);
      h.send(res, 201, { data: { id, imported: true, executionEnabled: false, source: 'github' } });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') h.send(res, 409, { error: { code: 'EGG_EXISTS', message: 'This Egg UUID or Nest/name combination is already imported.' } });
      else if (error.message.startsWith('Egg ') || error.message.startsWith('Invalid') || error.message.startsWith('Nest ') || error.message.startsWith('Only ') || error.message.startsWith('Use ') || error.message.startsWith('GitHub ') || error.message.startsWith('The GitHub ') || error.message.startsWith('Egg URL')) {
        h.send(res, 400, { error: { code: 'INVALID_EGG', message: error.message } });
      } else throw error;
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/v1/admin/eggs') {
    const result = await getPool().query('SELECT * FROM pterodactyl_eggs ORDER BY nest_name,name LIMIT 500');
    h.send(res, 200, { data: { eggs: result.rows.map(row => publicEgg(row, true)) } });
    return true;
  }

  const exportMatch = /^\/api\/v1\/admin\/eggs\/([0-9a-f-]{36})\/export$/.exec(url.pathname);
  if (req.method === 'GET' && exportMatch) {
    const result = await getPool().query('SELECT egg_json FROM pterodactyl_eggs WHERE id=$1', [exportMatch[1]]);
    if (!result.rowCount) {
      h.send(res, 404, { error: { code: 'EGG_NOT_FOUND', message: 'Egg not found.' } });
      return true;
    }
    h.send(res, 200, { data: { egg: asJson(result.rows[0].egg_json) } });
    return true;
  }

  return false;
}


function validateEggVariableValue(variable, value) {
  const rules = String(variable.rules || '').split('|').filter(Boolean);
  if (rules.includes('required') && (value === '' || value === null || value === undefined)) {
    return 'required';
  }
  if (value === '' || value === null || value === undefined) return null;
  if (rules.includes('string') && typeof value !== 'string') return 'string';
  if (rules.includes('integer') && !/^-?\d+$/.test(String(value))) return 'integer';
  if (rules.includes('numeric') && !Number.isFinite(Number(value))) return 'numeric';
  if (rules.includes('boolean') && !['0','1','true','false'].includes(String(value).toLowerCase())) return 'boolean';
  for (const rule of rules) {
    const match = /^(min|max):(\d+)$/.exec(rule);
    if (!match) continue;
    const limit = Number(match[2]);
    const actual = rules.includes('numeric') || rules.includes('integer') ? Number(value) : String(value).length;
    if ((match[1] === 'min' && actual < limit) || (match[1] === 'max' && actual > limit)) return rule;
  }
  const allowed = rules.find(rule => rule.startsWith('in:'));
  if (allowed && !allowed.slice(3).split(',').includes(String(value))) return 'in';
  return null;
}

function resolveEggVariables(egg, supplied = {}) {
  if (!object(supplied)) return { error: 'INVALID_ENVIRONMENT' };
  const definitions = egg.variables || [];
  const known = new Set(definitions.map(v => v.env_variable));
  for (const key of Object.keys(supplied)) {
    if (!known.has(key)) return { error: 'UNKNOWN_ENVIRONMENT_KEY', key };
  }
  const environment = {};
  for (const variable of definitions) {
    const key = variable.env_variable;
    const hasValue = Object.prototype.hasOwnProperty.call(supplied, key);
    if (hasValue && variable.user_editable !== true) return { error: 'ENVIRONMENT_NOT_EDITABLE', key };
    const raw = hasValue ? supplied[key] : variable.default_value;
    const value = raw === null || raw === undefined ? '' : String(raw);
    if (value.length > 1024 || /[\x00-\x1f\x7f]/.test(value)) {
      return { error: 'INVALID_ENVIRONMENT_VALUE', key };
    }
    const failure = validateEggVariableValue(variable, value);
    if (failure) return { error: 'INVALID_ENVIRONMENT_VALUE', key, rule: failure };
    environment[key] = value;
  }
  return { environment };
}

module.exports = { validateEggVariableValue, resolveEggVariables, validatePterodactylEgg, normalizeGithubEggUrl, importPterodactylEgg, handleUserEggRoute, handleAdminEggRoute, publicEgg };
