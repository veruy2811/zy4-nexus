'use strict';

const http = require('node:http');

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || '0.0.0.0';

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(payload);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, {
      status: 'ok',
      service: 'zy4-nexus-api',
      version: process.env.ZY4_NEXUS_VERSION || '0.1.0',
      timestamp: new Date().toISOString()
    });
  }

  if (req.method === 'GET' && req.url === '/ready') {
    // Database/cache readiness checks will be wired in with the persistence layer.
    return send(res, 200, { status: 'ready', checks: { bootstrap: 'ok' } });
  }

  if (req.method === 'GET' && req.url === '/') {
    return send(res, 200, {
      name: 'ZY4 Nexus API',
      version: process.env.ZY4_NEXUS_VERSION || '0.1.0',
      docs: 'API documentation is not published yet.'
    });
  }

  return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

server.listen(port, host, () => {
  console.log(`ZY4 Nexus API listening on ${host}:${port}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}; shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
