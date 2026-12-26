'use strict';

// Compile Pterodactyl {{VARIABLE}} placeholders into shell parameter
// expansions. This does not execute the command and never interpolates
// environment values into shell source.
const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function compileEggStartup(startup, environment, maxLength = 2048) {
  if (typeof startup !== 'string' || startup.length > maxLength) {
    return { error: 'INVALID_STARTUP_TEMPLATE' };
  }
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)) {
    return { error: 'INVALID_STARTUP_ENVIRONMENT' };
  }

  const keys = new Set(Object.keys(environment));
  for (const key of keys) {
    if (!ENV_KEY_RE.test(key) || typeof environment[key] !== 'string' ||
        environment[key].length > 1024 || /[\x00-\x1f\x7f]/.test(environment[key])) {
      return { error: 'INVALID_STARTUP_ENVIRONMENT', key };
    }
  }

  const used = [];
  const command = startup.replace(/\{\{([A-Z][A-Z0-9_]*)\}\}/g, (_match, key) => {
    if (!keys.has(key)) return _match;
    if (!used.includes(key)) used.push(key);
    return '${' + key + '}';
  });

  // Unknown or malformed placeholders must not silently reach the runtime.
  if (/\{\{|\}\}/.test(command)) {
    return { error: 'UNKNOWN_STARTUP_VARIABLE' };
  }
  return { command, usedVariables: used };
}

module.exports = { compileEggStartup };
