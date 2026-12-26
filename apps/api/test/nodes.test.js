'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenHash, makeToken, validNodeUrl, validDockerImageRef, encryptToken, decryptToken } = require('../src/nodes');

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

test('Docker image references support registry ports, tags and digests safely', () => {
  assert.equal(validDockerImageRef('localhost:5000/game/server:1.0'), true);
  assert.equal(validDockerImageRef('registry.example.com:443/team/game'), true);
  assert.equal(validDockerImageRef('ubuntu'), true);
  assert.equal(validDockerImageRef('team/game:Release_1.0'), true);
  assert.equal(validDockerImageRef('registry.example.com:65536/team/game'), false);
  assert.equal(validDockerImageRef('registry.example.com:0/team/game'), false);
  assert.equal(validDockerImageRef('registry.example.com:/team/game'), false);
  assert.equal(validDockerImageRef('team/UPPERCASE'), false);
  assert.equal(validDockerImageRef('team/game@sha512:' + 'a'.repeat(128)), false);
  assert.equal(validDockerImageRef('team/game@sha256:' + 'A'.repeat(64)), false);
});

test('Docker image approval accepts exact safe references and optional immutable digests', () => {
  assert.equal(validDockerImageRef('ghcr.io/pterodactyl/yolks:java_21'), true);
  assert.equal(validDockerImageRef('itzg/minecraft-server:java21'), true);
  assert.equal(validDockerImageRef('ghcr.io/example/app@sha256:' + 'a'.repeat(64)), true);
  assert.equal(validDockerImageRef('https://example.com/image:latest'), false);
  assert.equal(validDockerImageRef('../escape:latest'), false);
  assert.equal(validDockerImageRef('repo//image:latest'), false);
  assert.equal(validDockerImageRef('/rootfs:latest'), false);
  assert.equal(validDockerImageRef('repo:latest\nmalicious'), false);
  assert.equal(validDockerImageRef('x'.repeat(191)), false);
});
