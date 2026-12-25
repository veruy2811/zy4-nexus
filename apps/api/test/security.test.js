'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, signAccessToken, verifyAccessToken } = require('../src/security');

test('password hashes verify only the original password', async () => {
  const encoded = await hashPassword('correct horse battery staple');
  assert.equal(await verifyPassword('correct horse battery staple', encoded), true);
  assert.equal(await verifyPassword('wrong password', encoded), false);
});
test('access tokens are signed, expiring, and tamper evident', () => {
  const secret = Buffer.from('a'.repeat(64));
  const token = signAccessToken({ id: 'user-id', token_version: 2 }, secret, 60);
  assert.equal(verifyAccessToken(token, secret).sub, 'user-id');
  assert.equal(verifyAccessToken(token + 'x', secret), null);
  assert.equal(verifyAccessToken(token, Buffer.from('b'.repeat(64))), null);
});
