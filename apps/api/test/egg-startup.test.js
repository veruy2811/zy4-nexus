'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compileEggStartup } = require('../src/egg-startup');

test('compiles known Egg placeholders to shell environment expansions', () => {
  const result = compileEggStartup(
    'java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}}',
    { SERVER_MEMORY: '2048', SERVER_JARFILE: 'server.jar' }
  );
  assert.deepEqual(result, {
    command: 'java -Xms128M -Xmx${SERVER_MEMORY}M -jar ${SERVER_JARFILE}',
    usedVariables: ['SERVER_MEMORY', 'SERVER_JARFILE']
  });
});

test('does not interpolate environment values into shell source', () => {
  const hostile = 'file.jar; touch /tmp/should-not-run; $(id)';
  const result = compileEggStartup('java -jar {{SERVER_JARFILE}}', {
    SERVER_JARFILE: hostile
  });
  assert.equal(result.command, 'java -jar ${SERVER_JARFILE}');
  assert.equal(result.usedVariables[0], 'SERVER_JARFILE');
  assert.equal(result.command.includes(hostile), false);
});

test('rejects placeholders with missing or malformed environment keys', () => {
  assert.equal(
    compileEggStartup('java -jar {{SERVER_JARFILE}}', {}).error,
    'UNKNOWN_STARTUP_VARIABLE'
  );
  assert.equal(
    compileEggStartup('java -jar {{server_jarfile}}', {}).error,
    'UNKNOWN_STARTUP_VARIABLE'
  );
  assert.equal(
    compileEggStartup('java -jar {{SERVER_JARFILE}}', { 'BAD-KEY': 'x' }).error,
    'INVALID_STARTUP_ENVIRONMENT'
  );
});

test('rejects invalid templates and control characters in environment values', () => {
  assert.equal(compileEggStartup(123, {}).error, 'INVALID_STARTUP_TEMPLATE');
  assert.equal(
    compileEggStartup('java -jar {{SERVER_JARFILE}}', { SERVER_JARFILE: 'bad\nvalue' }).error,
    'INVALID_STARTUP_ENVIRONMENT'
  );
  assert.equal(
    compileEggStartup('x'.repeat(2049), {}).error,
    'INVALID_STARTUP_TEMPLATE'
  );
});
