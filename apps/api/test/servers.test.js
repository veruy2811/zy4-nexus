'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { callDaemon } = require('../src/servers');

test('daemon control refuses plaintext HTTP endpoints', async () => {
  await assert.rejects(
    callDaemon({ fqdn: 'http://node.example.test/' }, 'token', '/v1/containers'),
    /HTTPS/
  );
});

test('daemon control uses bearer auth and rejects redirects', async () => {
  const originalFetch = global.fetch;
  let observed;
  global.fetch = async (url, options) => {
    observed = { url: String(url), options };
    return { ok: true, status: 200, text: async () => '{"data":"ok"}' };
  };
  try {
    const result = await callDaemon(
      { fqdn: 'https://node.example.test/' },
      'secret-token',
      '/v1/containers/demo/start',
      'POST'
    );
    assert.deepEqual(result, { data: 'ok' });
    assert.equal(observed.url, 'https://node.example.test/v1/containers/demo/start');
    assert.equal(observed.options.headers.authorization, 'Bearer secret-token');
    assert.equal(observed.options.redirect, 'error');
  } finally {
    global.fetch = originalFetch;
  }
});
