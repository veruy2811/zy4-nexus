'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenHash, makeToken, validNodeUrl, encryptToken, decryptToken } = require('../src/nodes');

test('node tokens are high entropy URL-safe values', () => {
  const token = makeToken();
  assert.match(token, /^[A-Za-z0-9_-]{64}$/);
  assert.equal(tokenHash(token).length, 64);
  assert.notEqual(tokenHash(token), token);
});

test('node URL must use HTTPS and cannot include credentials or path tricks', () => {
  assert.equal(validNodeUrl('https://node.example.com/'), true);
  assert.equal(validNodeUrl('http://node.example.com/'), false);
  assert.equal(validNodeUrl('https://user:pass@node.example.com/'), false);
  assert.equal(validNodeUrl('https://node.example.com/admin'), false);
  assert.equal(validNodeUrl('https://node.example.com/?token=x'), false);
  assert.equal(validNodeUrl('not a URL'), false);
});

test('node control tokens are authenticated-encrypted at rest', () => {
  const previous = process.env.NODE_TOKEN_ENCRYPTION_KEY;
  process.env.NODE_TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  try {
    const token = makeToken();
    const encrypted = encryptToken(token);
    assert.notEqual(encrypted, token);
    assert.equal(decryptToken(encrypted), token);
    assert.throws(() => decryptToken(encrypted.slice(0, -4) + 'AAAA'));
  } finally {
    if (previous === undefined) delete process.env.NODE_TOKEN_ENCRYPTION_KEY;
    else process.env.NODE_TOKEN_ENCRYPTION_KEY = previous;
  }
});
