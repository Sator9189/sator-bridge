// Paths, defaults, user config and discovery of the official CLIs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TARGETS = Object.freeze(['claude', 'codex', 'antigravity']);

export const DEFAULTS = Object.freeze({
  defaultTimeoutSec: 900,
  maxTimeoutSec: 3600,
  defaultWaitSec: 45,
  maxConcurrentRuns: 3,
  maxStoredRuns: 500,
  maxPromptPreviewChars: 240,
});

// Inclusive bounds. defaultWaitSec stays below every known MCP client timeout.
const LIMITS = {
  defaultTimeoutSec: [1, 3600],
  maxTimeoutSec: [1, 86400],
  defaultWaitSec: [0, 45],
  maxConcurrentRuns: [1, 20],
  maxStoredRuns: [1, 100000],
  maxPromptPreviewChars: [0, 2000],
};

const BINARY_NAMES = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

// Tried after the regular lookup. The ChatGPT app ships its own complete Codex CLI.
const EXTRA_CANDIDATES = {
  codex: ['/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'],
};

const TARGET_KEYS = ['enabled', 'bin', 'allowApiKey'];

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

function homeDir(env) {
  return env.HOME || os.homedir();
}

export function expandHome(p, env = process.env) {
  if (p === '~') return homeDir(env);
  return p.startsWith('~/') ? path.join(homeDir(env), p.slice(2)) : p;
}

export function bridgeHome(env = process.env) {
  const custom = env.SATOR_BRIDGE_HOME;
  if (!custom) return path.join(homeDir(env), '.sator-bridge');
  const dir = expandHome(custom, env);
  // A relative path would mean a different history for every folder an agent starts in.
  if (!path.isAbsolute(dir)) throw new ConfigError('SATOR_BRIDGE_HOME must be an absolute path');
  return path.resolve(dir);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Reads <home>/config.json (optional). Bad values are an error, unknown keys a warning. */
export function loadConfig({ env = process.env, home = bridgeHome(env) } = {}) {
  const file = path.join(home, 'config.json');
  const config = { home, file, warnings: [], ...DEFAULTS, targets: {} };
  for (const t of TARGETS) config.targets[t] = { enabled: true, bin: null, allowApiKey: false };

  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return config;
    throw new ConfigError(`Cannot read ${file}: ${err.message}`);
  }
  let user;
  try {
    user = JSON.parse(raw);
  } catch (err) {
    throw new ConfigError(`${file} is not valid JSON: ${err.message}`);
  }
  if (!isObject(user)) throw new ConfigError(`${file} must contain a JSON object`);

  for (const [key, value] of Object.entries(user)) {
    if (key === 'targets') continue;
    if (!Object.hasOwn(LIMITS, key)) {
      config.warnings.push(`Unknown key "${key}" in ${file}`);
      continue;
    }
    const [min, max] = LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new ConfigError(`"${key}" in ${file} must be an integer from ${min} to ${max}`);
    }
    config[key] = value;
  }
  if (user.defaultTimeoutSec === undefined) {
    config.defaultTimeoutSec = Math.min(config.defaultTimeoutSec, config.maxTimeoutSec);
  }
  if (config.defaultTimeoutSec > config.maxTimeoutSec) {
    throw new ConfigError(`"defaultTimeoutSec" in ${file} is larger than "maxTimeoutSec"`);
  }

  if (user.targets !== undefined && !isObject(user.targets)) {
    throw new ConfigError(`"targets" in ${file} must be an object`);
  }
  for (const [name, value] of Object.entries(user.targets ?? {})) {
    if (!TARGETS.includes(name)) {
      config.warnings.push(`Unknown target "${name}" in ${file}`);
      continue;
    }
    if (!isObject(value)) throw new ConfigError(`"targets.${name}" in ${file} must be an object`);
    for (const key of Object.keys(value)) {
      if (!TARGET_KEYS.includes(key)) config.warnings.push(`Unknown key "targets.${name}.${key}" in ${file}`);
    }
    const target = config.targets[name];
    for (const key of ['enabled', 'allowApiKey']) {
      if (value[key] === undefined) continue;
      if (typeof value[key] !== 'boolean') {
        throw new ConfigError(`"targets.${name}.${key}" in ${file} must be true or false`);
      }
      target[key] = value[key];
    }
    if (value.bin !== undefined && value.bin !== null) {
      const bin = typeof value.bin === 'string' ? expandHome(value.bin, env) : '';
      if (!path.isAbsolute(bin)) {
        throw new ConfigError(`"targets.${name}.bin" in ${file} must be an absolute path`);
      }
      target.bin = bin;
    }
  }
  return config;
}

function isExecutableFile(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Codex runs its file and shell tools through a helper that sits next to the real binary.
 * Without it every tool call fails while the process still exits with code 0.
 * The npm package starts from a codex.js launcher and keeps the real binary elsewhere: not checked.
 */
function missingHelper(target, file) {
  if (target !== 'codex') return null;
  const real = fs.realpathSync(file);
  if (path.extname(real) === '.js') return null;
  const helper = path.join(path.dirname(real), 'codex-code-mode-host');
  return isExecutableFile(helper) ? null : helper;
}

/**
 * Finds the CLI of a target: config override, then PATH, then common directories.
 * GUI apps start MCP servers with a short PATH, hence the fallback directories.
 * The returned path keeps symlinks, so it survives package manager upgrades.
 */
export function findBinary(target, { env = process.env, config = null, dirs, extra } = {}) {
  if (!TARGETS.includes(target)) throw new ConfigError(`Unknown target "${target}"`);
  const name = BINARY_NAMES[target];
  const override = config?.targets?.[target]?.bin;
  if (override) {
    if (!isExecutableFile(override)) {
      return { found: false, target, name, path: null, warning: null, reason: `Not an executable file: ${override}` };
    }
    const helper = missingHelper(target, override);
    return { found: true, target, name, path: override, reason: null, warning: helper && `Missing helper: ${helper}` };
  }

  const fallbackDirs = dirs ?? [path.join(homeDir(env), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const pathDirs = (env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d));
  const candidates = [
    ...[...pathDirs, ...fallbackDirs].map((d) => path.join(d, name)),
    ...(extra ?? EXTRA_CANDIDATES[target] ?? []),
  ];
  let incomplete = null;
  for (const file of new Set(candidates)) {
    if (!isExecutableFile(file)) continue;
    const helper = missingHelper(target, file);
    if (!helper) return { found: true, target, name, path: file, reason: null, warning: null };
    incomplete ??= { found: true, target, name, path: file, reason: null, warning: `Missing helper: ${helper}` };
  }
  return incomplete ?? {
    found: false, target, name, path: null, warning: null, reason: `"${name}" was not found in PATH or common directories`,
  };
}
