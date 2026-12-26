'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePterodactylEgg, normalizeGithubEggUrl, resolveEggVariables, publicEgg } = require('../src/eggs');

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

test('Egg variable resolver applies defaults and validates common Pterodactyl rules', () => {
  const source = egg();
  source.variables.push({
    name: 'Server Port', description: 'Port', env_variable: 'SERVER_PORT',
    default_value: '25565', user_viewable: true, user_editable: true,
    rules: 'required|integer|min:1024|max:65535', field_type: 'text'
  });
  const resolved = resolveEggVariables(source, { SERVER_JARFILE: 'paper.jar', SERVER_PORT: '25570' });
  assert.deepEqual(resolved.environment, { SERVER_JARFILE: 'paper.jar', SERVER_PORT: '25570' });
  assert.equal(resolveEggVariables(source, {}).environment.SERVER_PORT, '25565');
  assert.equal(resolveEggVariables(source, { SERVER_PORT: 'not-a-port' }).error, 'INVALID_ENVIRONMENT_VALUE');
});

test('Egg variable resolver rejects unknown, locked, control-character and invalid values', () => {
  const source = egg();
  source.variables[0].user_editable = false;
  assert.equal(resolveEggVariables(source, { UNKNOWN: 'x' }).error, 'UNKNOWN_ENVIRONMENT_KEY');
  assert.equal(resolveEggVariables(source, { SERVER_JARFILE: 'server.jar' }).error, 'ENVIRONMENT_NOT_EDITABLE');
  source.variables[0].user_editable = true;
  assert.equal(resolveEggVariables(source, { SERVER_JARFILE: 'bad\nvalue' }).error, 'INVALID_ENVIRONMENT_VALUE');
});


test('public Egg detail exposes startup metadata and variables but not install scripts', () => {
  const source = egg();
  const result = publicEgg({
    id: '00000000-0000-4000-8000-000000000001',
    external_uuid: 'egg-external-id',
    nest_name: 'Minecraft',
    name: source.name,
    author: source.author,
    description: source.description,
    startup: source.startup,
    docker_images: source.docker_images,
    variables: source.variables,
    config: source.config,
    scripts: source.scripts,
    egg_json: source,
    enabled: true,
    created_at: new Date('2026-01-01T00:00:00Z')
  });
  assert.equal(result.startup, source.startup);
  assert.equal(result.variables[0].env_variable, 'SERVER_JARFILE');
  assert.deepEqual(result.dockerImages, source.docker_images);
  assert.equal(Object.hasOwn(result, 'scripts'), false);
  assert.equal(Object.hasOwn(result, 'config'), false);
  assert.equal(Object.hasOwn(result, 'eggJson'), false);
});

test('public Egg projection hides variables marked not user-viewable', () => {
  const row = {
    id: 'egg-id', external_uuid: null, nest_name: 'Games', name: 'Example',
    author: '', description: '', startup: 'run', docker_images: { Java: 'java:21' },
    variables: [
      { name: 'Visible', env_variable: 'VISIBLE', default_value: 'ok', user_viewable: true, user_editable: true },
      { name: 'Secret', env_variable: 'SECRET', default_value: 'hidden-value', user_viewable: false, user_editable: false }
    ],
    enabled: 1, created_at: new Date()
  };
  const user = publicEgg(row);
  assert.deepEqual(user.variables.map(v => v.env_variable), ['VISIBLE']);
  assert.equal(JSON.stringify(user).includes('hidden-value'), false);
  const admin = publicEgg(row, true);
  assert.equal(admin.variables.length, 2);
});
