'use strict';
const { Pool } = require('pg');
let pool;
function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: true } : undefined
    });
    pool.on('error', (err) => console.error('Unexpected PostgreSQL pool error', err.message));
  }
  return pool;
}
async function closePool() { if (pool) { const current = pool; pool = undefined; await current.end(); } }
module.exports = { getPool, closePool };
