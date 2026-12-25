'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEnvironmentSchema } = require('../src/templates');

test('template environment schema accepts safe, unique keys', () => {
  assert.equal(validateEnvironmentSchema([
    { key: 'EULA', label: 'Accept EULA', required: true, options: ['TRUE','FALSE'] },
    { key: 'VERSION', required: false, defaultValue: 'LATEST' }
  ]), null);
});

test('template environment schema rejects duplicate keys and shell-like names', () => {
  assert.notEqual(validateEnvironmentSchema([
    { key: 'VERSION', required: false },
    { key: 'VERSION', required: false }
  ]), null);
  assert.notEqual(validateEnvironmentSchema([
    { key: 'PATH;ID', required: false }
  ]), null);
});

test('template default values must be in the declared options', () => {
  assert.notEqual(validateEnvironmentSchema([
    { key: 'EULA', required: false, defaultValue: 'YES', options: ['TRUE','FALSE'] }
  ]), null);
});
