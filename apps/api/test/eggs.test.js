'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePterodactylEgg, normalizeGithubEggUrl } = require('../src/eggs');

function egg(overrides = {}) {
  return {
    _comment: 'Minecraft egg',
    meta: { version: 'PTDL_v2' },
    name: 'Minecraft Java',
    author: 'admin@example.com',
    description: 'Minecraft Java server',
    startup: 'java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}}',
    docker_images: { 'Java 21': 'ghcr.io/pterodactyl/yolks:java_21' },
    config: { files: '{}', startup: '{\"done\": \"Done\"}', logs: '{}', stop: 'stop' },
    scripts: { installation: { script: 'echo install', container: 'ghcr.io/pterodactyl/installers:alpine', entrypoint: 'ash' } },
    variables: [{
      name: 'Server Jar File', description: 'Jar filename', env_variable: 'SERVER_JARFILE',
      default_value: 'server.jar', user_viewable: true, user_editable: true,
      rules: 'required|string|max:64', field_type: 'text'
    }],
    ...overrides
  };
}

test('Pterodactyl Egg v2 metadata and installer script import as inert data', () => {
  const parsed = validatePterodactylEgg(egg());
  assert.equal(parsed.name, 'Minecraft Java');
  assert.equal(parsed.images['Java 21'], 'ghcr.io/pterodactyl/yolks:java_21');
  assert.equal(parsed.variables[0].env_variable, 'SERVER_JARFILE');
  assert.equal(parsed.scripts.installation.script, 'echo install');
});

test('Egg importer rejects invalid image references and duplicate variables', () => {
  assert.throws(() => validatePterodactylEgg(egg({ docker_images: { latest: 'ubuntu:latest;id' } })), /Docker image/);
  assert.throws(() => validatePterodactylEgg(egg({ variables: [
    { name: 'A', env_variable: 'VERSION', default_value: '', user_viewable: true, user_editable: true },
    { name: 'B', env_variable: 'VERSION', default_value: '', user_viewable: true, user_editable: true }
  ] })), /duplicate environment/);
});

test('Egg importer enforces size and script bounds', () => {
  assert.throws(() => validatePterodactylEgg(egg({ description: 'x'.repeat(300000) })), /256 KiB/);
  assert.throws(() => validatePterodactylEgg(egg({ scripts: { installation: { script: 'x'.repeat(50000) } } })), /scripts\.installation/);
});

test('Egg importer requires Pterodactyl variable visibility flags', () => {
  const bad = egg();
  delete bad.variables[0].user_editable;
  assert.throws(() => validatePterodactylEgg(bad), /visibility flags/);
});

test('GitHub Egg URL normalization accepts only public HTTPS GitHub files', () => {
  assert.equal(
    normalizeGithubEggUrl('https://github.com/parkervcp/eggs/blob/master/game_eggs/minecraft/egg-paper.json'),
    'https://raw.githubusercontent.com/parkervcp/eggs/master/game_eggs/minecraft/egg-paper.json'
  );
  assert.equal(
    normalizeGithubEggUrl('https://raw.githubusercontent.com/parkervcp/eggs/master/egg.json'),
    'https://raw.githubusercontent.com/parkervcp/eggs/master/egg.json'
  );
  assert.throws(() => normalizeGithubEggUrl('http://raw.githubusercontent.com/a/b/main/egg.json'), /HTTPS/);
  assert.throws(() => normalizeGithubEggUrl('https://example.com/egg.json'), /Only/);
  assert.throws(() => normalizeGithubEggUrl('https://github.com/owner/repo/issues/1'), /blob/);
});
