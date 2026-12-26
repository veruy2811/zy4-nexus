'use strict';

const { resolveEggVariables } = require('./eggs');
const { compileEggStartup } = require('./egg-startup');

function jsonValue(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function prepareEggProvisioning(egg, image, suppliedEnvironment = {}) {
  if (!egg || !egg.enabled) return { error: 'EGG_NOT_FOUND' };
  let images;
  let variables;
  let scripts;
  try {
    images = jsonValue(egg.docker_images);
    variables = jsonValue(egg.variables);
    scripts = jsonValue(egg.scripts || {});
  } catch {
    return { error: 'INVALID_EGG_DATA' };
  }
  if (!images || typeof images !== 'object' || Array.isArray(images) ||
      !Object.values(images).includes(image)) {
    return { error: 'EGG_IMAGE_NOT_ALLOWED' };
  }
  const resolved = resolveEggVariables({ variables }, suppliedEnvironment);
  if (resolved.error) return resolved;
  const compiled = compileEggStartup(egg.startup, resolved.environment);
  if (compiled.error) return compiled;
  if (!compiled.command.trim() || /[\x00-\x1f\x7f]/.test(compiled.command)) {
    return { error: 'INVALID_STARTUP_TEMPLATE' };
  }
  const result = {
    image,
    environment: resolved.environment,
    startupCommand: compiled.command,
    usedVariables: compiled.usedVariables
  };
  const installation = scripts && scripts.installation;
  if (installation && typeof installation.script === 'string' && installation.script.trim()) {
    if (typeof installation.container !== 'string' || !installation.container) return { error: 'INSTALLATION_IMAGE_REQUIRED' };
    const compiledScript = compileEggStartup(installation.script, resolved.environment, 48 * 1024);
    if (compiledScript.error) return compiledScript;
    result.installationImage = installation.container;
    result.installationEntrypoint = installation.entrypoint || '/bin/bash';
    result.installationScript = compiledScript.command;
  }
  return result;
}

module.exports = { prepareEggProvisioning };
