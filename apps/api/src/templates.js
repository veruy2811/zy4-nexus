'use strict';

const crypto = require('node:crypto');
const { getPool } = require('./db');

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,63}$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$/;

function validateEnvironmentSchema(schema) {
  if (!Array.isArray(schema) || schema.length > 32) return 'Schema must contain at most 32 fields.';
  const keys = new Set();
  for (const field of schema) {
    if (!field || typeof field !== 'object' || Array.isArray(field) ||
        Object.keys(field).some((key) => !['key','label','description','required','defaultValue','options'].includes(key)) ||
        typeof field.key !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(field.key) || keys.has(field.key) ||
        typeof field.required !== 'boolean' ||
        (field.label !== undefined && (typeof field.label !== 'string' || field.label.length > 80)) ||
        (field.description !== undefined && (typeof field.description !== 'string' || field.description.length > 200)) ||
        (field.defaultValue !== undefined && (typeof field.defaultValue !== 'string' || field.defaultValue.length > 256 || /[\\u0000-\\u001f\\u007f]/.test(field.defaultValue))) ||
        (field.options !== undefined && (!Array.isArray(field.options) || field.options.length > 64 || field.options.some((v) => typeof v !== 'string' || v.length > 256 || /[\\u0000-\\u001f\\u007f]/.test(v)))) ||
        (field.options !== undefined && field.defaultValue !== undefined && !field.options.includes(field.defaultValue))) {
      return 'Invalid or duplicate environment variable definition.';
    }
    keys.add(field.key);
  }
  return null;
}

async function handleUserTemplateRoute(req, res, url, helpers) {
  if (req.method !== 'GET' || url.pathname !== '/api/v1/templates') return false;
  const result = await getPool().query(
    'SELECT id,name,description,image,environment_schema FROM server_templates WHERE enabled = TRUE ORDER BY name'
  );
  helpers.send(res, 200, { data: { templates: result.rows.map((row) => ({
    id: row.id, name: row.name, description: row.description,
    image: row.image, environmentSchema: row.environment_schema
  })) } });
  return true;
}

async function handleAdminTemplateRoute(req, res, url, admin, helpers) {
  if (req.method === 'GET' && url.pathname === '/api/v1/admin/templates') {
    const result = await getPool().query(
      'SELECT id,name,description,image,environment_schema,enabled,created_at FROM server_templates ORDER BY name'
    );
    helpers.send(res, 200, { data: { templates: result.rows } });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/admin/templates') {
    const body = await helpers.readJson(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const image = typeof body.image === 'string' ? body.image.trim() : '';
    const schema = body.environmentSchema === undefined ? [] : body.environmentSchema;
    if (Object.keys(body).some((key) => !['name','description','image','environmentSchema'].includes(key)) ||
        !NAME_RE.test(name) || description.length > 500 || !IMAGE_RE.test(image) ||
        !Array.isArray(schema) || schema.length > 32) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid template details or environment schema.' } });
      return true;
    }
    const schemaError = validateEnvironmentSchema(schema);
    if (schemaError) {
      helpers.send(res, 400, { error: { code: 'VALIDATION_ERROR', message: schemaError } });
      return true;
    }
    const keys = new Set(schema.map((field) => field.key));
    const id = crypto.randomUUID();
    try {
      const result = await getPool().query(
        'INSERT INTO server_templates(id,name,description,image,environment_schema,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id,name,description,image,environment_schema,enabled,created_at',
        [id, name, description, image, JSON.stringify(schema), admin.id]
      );
      await getPool().query(
        "INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.template_created','server_template',$2,$3::jsonb)",
        [admin.id, id, JSON.stringify({ name, image, environmentKeys: [...keys] })]
      );
      helpers.send(res, 201, { data: { template: result.rows[0] } });
    } catch (error) {
      if (error.code === '23505') {
        helpers.send(res, 409, { error: { code: 'TEMPLATE_EXISTS', message: 'A template with this name already exists.' } });
        return true;
      }
      throw error;
    }
    return true;
  }
  return false;
}

async function resolveTemplate(templateId, input) {
  const result = await getPool().query(
    'SELECT id,image,environment_schema FROM server_templates WHERE id = $1 AND enabled = TRUE',
    [templateId]
  );
  const template = result.rows[0];
  if (!template) return { error: 'TEMPLATE_NOT_FOUND' };
  const schema = template.environment_schema;
  const allowed = new Set(schema.map((field) => field.key));
  if (Object.keys(input).some((key) => !allowed.has(key))) return { error: 'UNKNOWN_ENVIRONMENT_KEY' };
  const environment = {};
  for (const field of schema) {
    const value = Object.prototype.hasOwnProperty.call(input, field.key) ? input[field.key] : field.defaultValue;
    if (value === undefined || value === '') {
      if (field.required) return { error: 'REQUIRED_ENVIRONMENT_MISSING', key: field.key };
      continue;
    }
    if (typeof value !== 'string' || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value) ||
        (field.options && !field.options.includes(value))) return { error: 'INVALID_ENVIRONMENT_VALUE', key: field.key };
    environment[field.key] = value;
  }
  return { templateId: template.id, image: template.image, environment };
}

module.exports = { handleUserTemplateRoute, handleAdminTemplateRoute, resolveTemplate, validateEnvironmentSchema };
