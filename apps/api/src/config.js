'use strict';
const crypto = require('node:crypto');

function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const jwtSecret = env.JWT_ACCESS_SECRET || '';
  if (production && (!/^[a-f0-9]{64,}$/.test(jwtSecret))) {
    throw new Error('JWT_ACCESS_SECRET must be at least 64 hexadecimal characters in production');
  }
  if (!production && jwtSecret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must contain at least 32 characters');
  }
  const port = Number(env.PORT || 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid');
  return Object.freeze({
    production,
    port,
    host: env.HOST || '0.0.0.0',
    jwtSecret: Buffer.from(jwtSecret, /^[a-f0-9]+$/i.test(jwtSecret) && jwtSecret.length % 2 === 0 ? 'hex' : 'utf8'),
    tokenTtlSeconds: 60 * 60,
    bodyLimitBytes: 16 * 1024
  });
}
module.exports = { loadConfig };
