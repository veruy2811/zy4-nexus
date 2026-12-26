'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareEggProvisioning } = require('../src/egg-provisioning');

const egg = {
  enabled: 1,
  startup: 'java -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}}',
  docker_images: { 'Java 21': 'ghcr.io/pterodactyl/yolks:java_21' },
  scripts: {
    installation: {
      container: 'ghcr.io/pterodactyl/installers:alpine',
      entrypoint: 'bash',
      script: 'mkdir -p /mnt/server && echo {{SERVER_JARFILE}}'
    }
  },
  variables: [
    { env_variable: 'SERVER_MEMORY', default_value: '1024', user_editable: true, rules: 'required|integer|min:128|max:8192' },
    { env_variable: 'SERVER_JARFILE', default_value: 'server.jar', user_editable: true, rules: 'required|string|max:100' }
  ]
};

test('prepares an enabled Egg with a validated image, startup and installer', () => {
  const result = prepareEggProvisioning(egg, 'ghcr.io/pterodactyl/yolks:java_21', { SERVER_MEMORY: '2048' });
  assert.deepEqual(result, {
    image: 'ghcr.io/pterodactyl/yolks:java_21',
    environment: { SERVER_MEMORY: '2048', SERVER_JARFILE: 'server.jar' },
    startupCommand: 'java -Xmx${SERVER_MEMORY}M -jar ${SERVER_JARFILE}',
    usedVariables: ['SERVER_MEMORY', 'SERVER_JARFILE'],
    installationImage: 'ghcr.io/pterodactyl/installers:alpine',
    installationEntrypoint: 'bash',
    installationScript: 'mkdir -p /mnt/server && echo ${SERVER_JARFILE}'
  });
});

test('rejects images not listed by the Egg', () => {
  assert.equal(prepareEggProvisioning(egg, 'ubuntu:latest', {}).error, 'EGG_IMAGE_NOT_ALLOWED');
});

test('rejects disabled Eggs, unknown variables and non-editable overrides', () => {
  assert.equal(prepareEggProvisioning({ ...egg, enabled: 0 }, 'ghcr.io/pterodactyl/yolks:java_21', {}).error, 'EGG_NOT_FOUND');
  assert.equal(prepareEggProvisioning(egg, 'ghcr.io/pterodactyl/yolks:java_21', { UNKNOWN: 'x' }).error, 'UNKNOWN_ENVIRONMENT_KEY');
  const locked = { ...egg, variables: [{ ...egg.variables[0], user_editable: false }] };
  assert.equal(prepareEggProvisioning(locked, 'ghcr.io/pterodactyl/yolks:java_21', { SERVER_MEMORY: '2048' }).error, 'ENVIRONMENT_NOT_EDITABLE');
});
