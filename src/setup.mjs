// doctor, setup and uninstall: checks and edits the MCP settings of the three agents.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { ADAPTERS } from './adapters/index.mjs';
import { oneLine } from './adapters/common.mjs';
import { appLanguage, appState, buildApp, dashboardState, findSwiftCompiler, installDashboard } from './app.mjs';
import { bridgeHome, findBinary, loadConfig, TARGETS } from './config.mjs';
import { childEnv, GuardError } from './guards.mjs';
import { createLineReader } from './process.mjs';
import { Runner } from './runner.mjs';
import { atomicWrite } from './store.mjs';

const BIN = fileURLToPath(new URL('../bin/sator-bridge.mjs', import.meta.url));
const SKILL = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url));
const NAME = 'sator-bridge';
const CODEX_NAME = 'sator_bridge'; // a hyphen would need quotes in every -c override
const TITLES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const MIN_NODE = 22;
const TOOL_TIMEOUT_SEC = 120;
const CLI_TIMEOUT_MS = 20_000;

// --- helpers ---

function run(file, args, env, timeout = CLI_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = execFile(file, args, { env, cwd: os.tmpdir(), timeout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout, stderr, message: oneLine(stderr.trim() || stdout.trim() || err?.message, 400) });
    });
    child.stdin?.end();
  });
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function lstat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

const realOrNull = (file) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
};

/** Keeps the permissions of the file and a symlink to it. */
function replaceText(file, text) {
  const real = realOrNull(file) ?? file;
  const mode = lstat(real)?.mode;
  fs.mkdirSync(path.dirname(real), { recursive: true });
  atomicWrite(real, text);
  if (mode !== undefined) fs.chmodSync(real, mode & 0o777);
}

/**
 * A path to this Node that survives upgrades: process.execPath points into a versioned
 * folder of Homebrew, and apps with an icon do not see the PATH of the terminal.
 */
export function stableNodePath({ env = process.env, execPath = process.execPath } = {}) {
  const real = realOrNull(execPath) ?? execPath;
  const dirs = [...(env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d)), '/opt/homebrew/bin', '/usr/local/bin'];
  const candidates = dirs.map((d) => path.join(d, 'node'));
  const cellar = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/.exec(real);
  if (cellar) candidates.push(`${cellar[1]}/opt/${cellar[2]}/${cellar[3]}`);
  const shortLived = /\/Cellar\/|\/fnm_multishells\//;
  return candidates.find((file) => !shortLived.test(file) && realOrNull(file) === real) ?? execPath;
}

// --- where the agents keep their settings ---

function locations(env) {
  const home = env.HOME || os.homedir();
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  return {
    config: {
      claude: env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'),
      codex: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'),
      antigravity: path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    skillDir: path.join(home, '.agents', 'skills', NAME),
    claudeSkill: path.join(claudeDir, 'skills', NAME),
    agyCache: path.join(home, '.gemini', 'antigravity-cli', 'mcp', NAME),
    appDir: path.join(home, 'Applications'),
  };
}

function readJson(file) {
  const text = readText(file);
  if (text === null || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${err.message}`);
  }
}

/** The stored entry of the bridge as { command, args, env, disabled, raw }, or null. */
async function readEntry(target, ctx) {
  if (target !== 'codex') {
    const raw = readJson(ctx.where.config[target]).mcpServers?.[NAME];
    return raw ? { command: raw.command, args: raw.args ?? [], env: raw.env ?? {}, disabled: raw.disabled === true, raw } : null;
  }
  const out = await run(ctx.binaries.codex.path, ['mcp', 'get', CODEX_NAME, '--json'], ctx.cliEnv.codex);
  if (!out.ok) {
    if (/no mcp server named/i.test(out.message)) return null;
    throw new Error(`Codex cannot read its settings: ${out.message}`);
  }
  const raw = JSON.parse(out.stdout);
  const t = raw.transport ?? {};
  return { command: t.command, args: t.args ?? [], env: t.env ?? {}, envVars: t.env_vars ?? [], timeoutSec: raw.tool_timeout_sec ?? null, disabled: raw.enabled === false, raw };
}

function wantedEntry(target, ctx, current) {
  const { SATOR_BRIDGE_HOME: _old, ...env } = current?.env ?? {};
  // The agents do not pass this variable on, and without it they would use another history.
  if (ctx.env.SATOR_BRIDGE_HOME) env.SATOR_BRIDGE_HOME = ctx.home;
  const entry = { command: ctx.node, args: [BIN, 'mcp', '--caller', target], env };
  if (target === 'codex') {
    entry.envVars = [...new Set([...(current?.envVars ?? []), 'SATOR_BRIDGE_DEPTH'])];
    entry.timeoutSec = Math.max(current?.timeoutSec ?? 0, TOOL_TIMEOUT_SEC);
  }
  return entry;
}

function isCurrent(entry, wanted) {
  return !entry.disabled && Object.keys(wanted).every((key) => isDeepStrictEqual(entry[key], wanted[key]));
}

// --- config.toml of Codex ---
// Edited as text: "codex mcp add" over an existing entry drops its timeout, env_vars and tool approvals.

// A quoted part of a name may hold brackets: [projects."/work/[2026] site"]
const TABLE = /^\s*\[\[?\s*((?:"(?:\\.|[^"\\])*"|'[^']*'|[^\]"'])+?)\s*\]\]?\s*(#.*)?$/;
const OWN_KEYS = /^\s*(command|args|env|env_vars|tool_timeout_sec|enabled)\s*=/;
const tableName = (line) => TABLE.exec(line)?.[1].replace(/["'\s]/g, '') ?? null;
const isOwnTable = (name) => name === `mcp_servers.${CODEX_NAME}` || name?.startsWith(`mcp_servers.${CODEX_NAME}.`);
// Strings of several lines (the groups hold their closing quotes), plain strings, comments.
const QUIET = /"""(?:\\[\s\S]|[^\\])*?("{3,5}|(?![\s\S]))|'''[\s\S]*?('{3,5}|(?![\s\S]))|"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#[^\n]*/g;
/** True while a value, such as a list or a string of several lines, goes on in the next line. */
const isOpen = (text) => {
  let unfinished = false;
  const bare = text.replace(QUIET, (part, end1, end2) => {
    if (end1 === '' || end2 === '') unfinished = true;
    return '';
  });
  return unfinished || (bare.match(/[[{]/g)?.length ?? 0) > (bare.match(/[\]}]/g)?.length ?? 0);
};

/** Splits the file into the lines of the bridge and all the others. at is the index where they were. */
function splitToml(text) {
  const own = [];
  const rest = [];
  let at = null;
  let inside = false;
  let value = '';
  for (const line of text.split('\n')) {
    if (value && isOpen(value)) value += `\n${line}`; // a line of a list may look like a table header
    else if (TABLE.test(line)) {
      inside = isOwnTable(tableName(line));
      value = '';
    } else value = line;
    if (inside) at ??= rest.length;
    (inside ? own : rest).push(line);
  }
  return { own, rest, at };
}

function tomlSection(entry, own = []) {
  const kept = [];
  let table = null;
  for (let i = 0; i < own.length; i++) {
    const name = tableName(own[i]);
    if (name) {
      table = name;
      if (name === `mcp_servers.${CODEX_NAME}` || name === `mcp_servers.${CODEX_NAME}.env`) continue;
    } else if (table === `mcp_servers.${CODEX_NAME}.env`) continue; // merged into "env"
    else if (table === `mcp_servers.${CODEX_NAME}` && OWN_KEYS.test(own[i])) {
      for (let value = own[i]; isOpen(value) && i + 1 < own.length;) value += `\n${own[++i]}`;
      continue;
    }
    kept.push(own[i]);
  }
  const list = (items) => `[${items.map((s) => JSON.stringify(s)).join(', ')}]`;
  const env = Object.entries(entry.env).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`).join(', ');
  return [
    `[mcp_servers.${CODEX_NAME}]`,
    `command = ${JSON.stringify(entry.command)}`,
    `args = ${list(entry.args)}`,
    ...(env ? [`env = { ${env} }`] : []),
    `env_vars = ${list(entry.envVars)}`,
    `tool_timeout_sec = ${entry.timeoutSec}`,
    ...kept,
  ];
}

export function addToToml(text, entry) {
  const { own, rest, at } = splitToml(text);
  const section = tomlSection(entry, own);
  if (at !== null) return [...rest.slice(0, at), ...section, ...rest.slice(at)].join('\n');
  const before = text === '' || text.endsWith('\n') ? text : `${text}\n`;
  return `${before}${before ? '\n' : ''}${section.join('\n')}\n`;
}

export function removeFromToml(text) {
  const { rest, at } = splitToml(text);
  if (at === null) return text;
  const before = rest.slice(0, at);
  const after = rest.slice(at);
  while (before.length && before.at(-1).trim() === '') before.pop();
  if (!before.length) return after.join('\n');
  return `${before.join('\n')}\n${after.length ? `\n${after.join('\n')}` : ''}`;
}

async function writeCodex(ctx, change) {
  const file = ctx.where.config.codex;
  const before = readText(file);
  replaceText(file, change(before ?? ''));
  return () => (before === null ? fs.rmSync(file, { force: true }) : replaceText(file, before));
}

// --- changing the settings ---

async function cli(target, args, ctx) {
  const out = await run(ctx.binaries[target].path, args, ctx.cliEnv[target]);
  if (!out.ok) throw new Error(`"${path.basename(ctx.binaries[target].path)} ${args.slice(0, 2).join(' ')}" failed: ${out.message}`);
}

const envFlags = (flag, env) => Object.entries(env).flatMap(([k, v]) => [flag, `${k}=${v}`]);

/** Each function changes the settings and returns an undo function, or null when the CLI did it itself. */
const WRITERS = {
  claude: {
    async add(entry, current, ctx) {
      if (current) await cli('claude', ['mcp', 'remove', '-s', 'user', NAME], ctx); // it refuses to overwrite
      await cli('claude', ['mcp', 'add', '-s', 'user', NAME, ...envFlags('-e', entry.env), '--', entry.command, ...entry.args], ctx);
      return null;
    },
    async remove(ctx) {
      await cli('claude', ['mcp', 'remove', '-s', 'user', NAME], ctx);
      return null;
    },
  },
  codex: {
    add: (entry, _current, ctx) => writeCodex(ctx, (text) => addToToml(text, entry)),
    remove: (ctx) => writeCodex(ctx, removeFromToml),
  },
  antigravity: {
    async add(entry, _current, ctx) {
      await cli('antigravity', ['mcp', 'add', ...envFlags('--env', entry.env), NAME, '--', entry.command, ...entry.args], ctx);
      return null;
    },
    async remove(ctx) {
      await cli('antigravity', ['mcp', 'remove', NAME], ctx);
      if (lstat(ctx.where.agyCache)?.isDirectory()) fs.rmSync(ctx.where.agyCache, { recursive: true }); // its copy of our tool descriptions
      return null;
    },
  },
};

function diffLines(before, after) {
  const show = (sign, value) => (value ? value.split('\n').map((line) => `    ${sign} ${line}`) : []);
  return [...show('-', before), ...show('+', after)];
}

function describeEntry(target, entry, ctx) {
  if (!entry) return '';
  if (target !== 'codex') return JSON.stringify({ [NAME]: entry.raw ?? { command: entry.command, args: entry.args, env: entry.env } }, null, 2);
  const text = readText(ctx.where.config.codex) ?? '';
  const own = splitToml(entry.raw ? text : addToToml(text, entry)).own;
  return own.join('\n').trimEnd();
}

function backup(file, ctx) {
  if (!fs.existsSync(file)) return null;
  const dir = path.join(ctx.home, 'backups', ctx.stamp);
  for (const d of [ctx.home, path.dirname(dir), dir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    fs.chmodSync(d, 0o700);
  }
  const base = path.basename(file);
  let copy = path.join(dir, base);
  for (let n = 2; fs.existsSync(copy); n++) copy = path.join(dir, `${n}-${base}`);
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(copy, 0o600); // these files may hold tokens
  return copy;
}

/** Asks the stored command for its name, exactly as the agent would start it. Returns null or the problem. */
export function probeServer(entry, env, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let stderr = '';
    const child = spawn(entry.command, entry.args, { env: { ...env, ...entry.env }, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    const finish = (problem) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(problem);
    };
    const timer = setTimeout(() => finish('the server did not answer in time'), timeoutMs);
    const reader = createLineReader((line) => {
      try {
        finish(JSON.parse(line).result?.serverInfo?.name === NAME ? null : 'another program answered');
      } catch {
        finish('the server printed something else than JSON');
      }
    });
    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => finish(`the server stopped with code ${code}. ${oneLine(stderr, 200)}`));
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => reader.write(chunk));
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-2000); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'sator-bridge-setup', version: '1' } } })}\n`);
  });
}

function createContext({ env, only }) {
  for (const name of only ?? []) {
    if (!TARGETS.includes(name)) throw new GuardError('bad_input', `Unknown agent "${name}". Use: ${TARGETS.join(', ')}.`);
  }
  const home = bridgeHome(env);
  const config = loadConfig({ env, home });
  const binaries = {};
  const cliEnv = {};
  for (const target of TARGETS) {
    binaries[target] = findBinary(target, { env, config });
    cliEnv[target] = childEnv({ env, caller: 'user', target, allowApiKey: config.targets[target].allowApiKey });
    delete cliEnv[target].SATOR_BRIDGE_DEPTH;
  }
  return {
    env, home, config, binaries, cliEnv, where: locations(env), node: stableNodePath({ env }), targets: only?.length ? only : TARGETS,
    stamp: new Date().toISOString().replace(/[:.]/g, '-'),
  };
}

// --- the skill ---

const isOurSkill = (text) => /^---\r?\n(?:.*\r?\n)*?name: *["']?sator-bridge["']?\s*\r?\n/.test(text ?? '');

function planSkill(ctx) {
  const file = path.join(ctx.where.skillDir, 'SKILL.md');
  const link = ctx.where.claudeSkill;
  const current = readText(file);
  const linkStat = lstat(link);
  return {
    file,
    link,
    current,
    foreign: (current !== null && !isOurSkill(current)) || (lstat(ctx.where.skillDir) !== null && current === null),
    linked: linkStat !== null && realOrNull(link) === realOrNull(ctx.where.skillDir),
    linkStat,
  };
}

function installSkill(ctx, { dryRun, log }) {
  const plan = planSkill(ctx);
  if (plan.foreign) {
    log(`Skill: ${ctx.where.skillDir} already holds something else, left alone.`);
    return false;
  }
  const text = readText(SKILL);
  if (plan.current === text) log(`Skill: up to date (${plan.file})`);
  else {
    log(`Skill: ${dryRun ? 'would be ' : ''}${plan.current === null ? 'added' : 'updated'} (${plan.file})`);
    if (!dryRun) {
      backup(plan.file, ctx);
      fs.mkdirSync(ctx.where.skillDir, { recursive: true });
      replaceText(plan.file, text);
      fs.chmodSync(plan.file, 0o644);
    }
  }
  if (!ctx.targets.includes('claude') || !ctx.binaries.claude.found || plan.linked) return true;
  if (plan.linkStat) {
    log(`Skill: ${plan.link} already exists and points elsewhere, left alone.`);
    return false;
  }
  log(`Skill: ${dryRun ? 'would be ' : ''}linked for Claude Code (${plan.link})`);
  if (!dryRun) {
    fs.mkdirSync(path.dirname(plan.link), { recursive: true });
    fs.symlinkSync(path.relative(realOrNull(path.dirname(plan.link)), realOrNull(ctx.where.skillDir)), plan.link);
  }
  return true;
}

/** The agents that still have the bridge. An agent that cannot be asked counts as connected. */
async function connectedAgents(ctx, { dryRun }) {
  const states = await Promise.all(TARGETS.map(async (target) => {
    if (!ctx.binaries[target].found || (dryRun && ctx.targets.includes(target))) return false;
    return readEntry(target, ctx).then((entry) => entry !== null, () => true);
  }));
  return TARGETS.filter((_, i) => states[i]);
}

/** The link belongs to Claude Code, the skill itself is shared and goes with the last agent. */
function removeSkill(ctx, { connected, dryRun, log }) {
  const plan = planSkill(ctx);
  if (!connected.includes('claude') && plan.linked && plan.linkStat.isSymbolicLink()) {
    log(`Skill: ${dryRun ? 'the link would be removed' : 'the link is removed'} (${plan.link})`);
    if (!dryRun) fs.rmSync(plan.link);
  }
  if (connected.length || plan.current === null || plan.foreign) return;
  log(`Skill: ${dryRun ? 'would be ' : ''}removed (${plan.file})`);
  if (dryRun) return;
  if (plan.current !== readText(SKILL)) backup(plan.file, ctx); // edited by the user or older
  fs.rmSync(plan.file);
  if (!fs.readdirSync(ctx.where.skillDir).length) fs.rmdirSync(ctx.where.skillDir);
}

async function installApp(ctx, { dryRun, log, findCompiler = findSwiftCompiler, build = buildApp }) {
  const lang = appLanguage(ctx.env);
  const { state, target } = appState({ home: ctx.home, dir: ctx.where.appDir, lang, node: ctx.node });
  if (state === 'foreign') {
    log(`Mac app: ${target} belongs to another program, left alone. Open in browser with: sator-bridge dashboard`);
    return;
  }
  const compiler = await findCompiler();
  if (!compiler) {
    log('Mac app: Swift compiler not found, skipped. Open in browser with: sator-bridge dashboard');
    return;
  }
  if (state === 'current') {
    log(`Mac app: up to date (${target})`);
    return;
  }
  if (dryRun) {
    log(`Mac app: would be ${state === 'missing' ? 'built' : 'updated'} (${target})`);
    return;
  }
  try {
    await build({ home: ctx.home, dir: ctx.where.appDir, lang, node: ctx.node, compiler });
    log(`Mac app: ${target}`);
  } catch (err) {
    log(`Mac app: could not build (${oneLine(err.message, 200)}). Open in browser with: sator-bridge dashboard`);
  }
}

function removeApp(ctx, { connected, dryRun, log }) {
  if (connected.length) return;
  const { state, target } = appState({ home: ctx.home, dir: ctx.where.appDir, lang: appLanguage(ctx.env), node: ctx.node });
  if (state === 'missing' || state === 'foreign') return;
  log(`Mac app: ${dryRun ? 'would be ' : ''}removed (${target})`);
  if (!dryRun) fs.rmSync(target, { recursive: true, force: true });
}

// --- commands ---

/** Runs one change per agent. A problem with one agent does not stop the others. */
async function forEachAgent(ctx, log, change) {
  let ok = true;
  for (const target of ctx.targets) {
    const title = TITLES[target];
    if (!ctx.binaries[target].found) {
      log(`${title}: not installed, skipped.`);
      continue;
    }
    try {
      await change(target, title);
    } catch (err) {
      ok = false;
      log(`${title}: FAILED. ${err.message}`);
    }
  }
  return ok;
}

async function apply({ target, title, ctx, log, act, isDone }) {
  const saved = backup(ctx.where.config[target], ctx);
  if (saved) log(`    backup: ${saved}`);
  let undo = null;
  try {
    undo = await act();
    if (!isDone(await readEntry(target, ctx))) throw new Error('the settings do not show the change');
  } catch (err) {
    undo?.();
    throw new Error(`${err.message}${undo ? ' The settings were put back.' : saved ? ` The previous settings are in ${saved}` : ''}`);
  }
  log(`${title}: done.`);
}

export async function setup({ env = process.env, only, dryRun = false, app = process.platform === 'darwin', findCompiler, build, log = console.log } = {}) {
  if (/[\\/]_npx[\\/]/.test(BIN)) throw new GuardError('bad_input', 'This copy was started by npx and will be deleted. Clone the repository first and run setup from there.');
  const ctx = createContext({ env, only });
  let ok = await forEachAgent(ctx, log, async (target, title) => {
    const current = await readEntry(target, ctx);
    const wanted = wantedEntry(target, ctx, current);
    if (current && isCurrent(current, wanted)) {
      log(`${title}: already connected.`);
      return;
    }
    log(`${title}: ${current ? 'update' : 'add'} the server in ${ctx.where.config[target]}`);
    for (const line of diffLines(describeEntry(target, current, ctx), describeEntry(target, wanted, ctx))) log(line);
    if (dryRun) return;
    const problem = await probeServer(wanted, env);
    if (problem) throw new Error(`The server does not start: ${problem}`);
    await apply({
      target, title, ctx, log, act: () => WRITERS[target].add(wanted, current, ctx), isDone: (entry) => entry !== null && isCurrent(entry, wanted),
    });
  });
  ok = installSkill(ctx, { dryRun, log }) && ok;
  if (!dryRun) log(`Dashboard: ${installDashboard(ctx.home)}`);
  if (app) await installApp(ctx, { dryRun, log, findCompiler, build });
  log(dryRun ? 'Nothing was changed (--dry-run).' : 'Restart the open chats of the agents so that they see the bridge.');
  return ok;
}

export async function uninstall({ env = process.env, only, dryRun = false, log = console.log } = {}) {
  const ctx = createContext({ env, only });
  const ok = await forEachAgent(ctx, log, async (target, title) => {
    const current = await readEntry(target, ctx);
    if (!current) {
      log(`${title}: not connected.`);
      return;
    }
    log(`${title}: remove the server from ${ctx.where.config[target]}`);
    for (const line of diffLines(describeEntry(target, current, ctx), '')) log(line);
    if (dryRun) return;
    await apply({ target, title, ctx, log, act: () => WRITERS[target].remove(ctx), isDone: (entry) => entry === null });
  });
  const connected = await connectedAgents(ctx, { dryRun });
  removeSkill(ctx, { connected, dryRun, log });
  removeApp(ctx, { connected, dryRun, log });
  log(dryRun ? 'Nothing was changed (--dry-run).' : `The history and the backups stay in ${ctx.home}`);
  return ok;
}

async function loginState(target, ctx) {
  const { path: file } = ctx.binaries[target];
  if (target === 'claude') {
    const out = await run(file, ['auth', 'status', '--json'], ctx.cliEnv.claude);
    let status = null;
    try {
      status = JSON.parse(out.stdout);
    } catch { /* an older version */ }
    if (typeof status?.loggedIn !== 'boolean') return ['warn', 'login unknown'];
    return status.loggedIn ? ['ok', `signed in${status.subscriptionType ? `, plan ${status.subscriptionType}` : ''}`] : ['fail', 'not signed in, run: claude auth login'];
  }
  if (target === 'codex') {
    const out = await run(file, ['login', 'status'], ctx.cliEnv.codex);
    return out.ok ? ['ok', oneLine(out.message, 80)] : ['fail', 'not signed in, run: codex login'];
  }
  return ['info', 'the CLI has no quick check of the login, use --live'];
}

async function connectionState(target, ctx) {
  const entry = await readEntry(target, ctx);
  if (!entry) return ['info', 'not connected, run: sator-bridge setup'];
  if (entry.disabled) return ['warn', 'connected but switched off'];
  const problem = await probeServer(entry, ctx.env);
  if (problem) return ['fail', `connected but does not start: ${problem}`];
  return isCurrent(entry, wantedEntry(target, ctx, entry)) ? ['ok', 'connected, the server answers'] : ['warn', 'connected with other settings than this copy would write, run: sator-bridge setup'];
}

async function liveState(target, ctx) {
  // With a data folder of its own the question does not show up in the history of the user.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator-bridge-live-')));
  const [home, dir] = ['home', 'project'].map((name) => path.join(root, name));
  try {
    fs.mkdirSync(home, { mode: 0o700 });
    fs.mkdirSync(dir);
    if (fs.existsSync(ctx.config.file)) fs.copyFileSync(ctx.config.file, path.join(home, 'config.json'));
    const runner = new Runner({ env: { ...ctx.env, SATOR_BRIDGE_HOME: home } });
    const { job_id } = await runner.startTask({ caller: 'user', target, prompt: 'Answer with the single word OK.', cwd: dir, timeout_sec: 90 });
    const result = await runner.waitForTask(job_id, 120);
    return result.status === 'completed' ? ['ok', `answered in ${(result.duration_ms / 1000).toFixed(1)} s`] : ['fail', result.error ?? result.status];
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

function homeState(ctx) {
  const stat = lstat(ctx.home);
  if (!stat) return ['info', `${ctx.home} will be created with the first task`];
  if (stat.isDirectory() && (stat.mode & 0o077) === 0) return ['ok', `${ctx.home}, only you can read it`];
  return ['warn', `${ctx.home} is open to other users, run: chmod 700 "${ctx.home}"`];
}

/** Read-only, except that live asks every agent one short question. Returns rows { level, name, text }. */
export async function doctor({ env = process.env, live = false } = {}) {
  const ctx = createContext({ env });
  const guarded = (fn) => fn().catch((err) => ['fail', oneLine(err.message, 300)]);
  const major = Number(process.versions.node.split('.')[0]);
  const rows = [
    { name: 'Node.js', level: major >= MIN_NODE ? 'ok' : 'fail', text: `${process.version} (${ctx.node})${major >= MIN_NODE ? '' : `, version ${MIN_NODE} or newer is needed`}` },
  ];
  const groups = await Promise.all(TARGETS.map(async (target) => {
    const title = TITLES[target];
    const binary = ctx.binaries[target];
    if (!binary.found) return [{ name: title, level: 'info', text: `not installed: ${binary.reason}` }];
    const { preflight } = ADAPTERS[target];
    const checks = [
      ['', async () => {
        const out = await run(binary.path, ['--version'], ctx.cliEnv[target]);
        if (!out.ok) return ['fail', `${binary.path} does not start: ${out.message}`];
        const text = `${oneLine(out.stdout, 60)} (${binary.path})`;
        if (!ctx.config.targets[target].enabled) return ['info', `${text}, switched off in config.json`];
        return binary.warning ? ['warn', `${text}. ${binary.warning}`] : ['ok', text];
      }],
      [' login', () => loginState(target, ctx)],
      [' bridge', () => connectionState(target, ctx)],
      ...(preflight ? [[' secrets', async () => {
        await preflight({ file: binary.path, mode: 'read', env: ctx.cliEnv[target] });
        return ['ok', 'key files are hidden from the agent'];
      }]] : []),
      ...(live ? [[' live', () => liveState(target, ctx)]] : []),
    ];
    return Promise.all(checks.map(async ([suffix, check]) => {
      const [level, text] = await guarded(check);
      return { name: title + suffix, level, text };
    }));
  }));
  rows.push(...groups.flat());
  const skill = planSkill(ctx);
  const skillRow = skill.current === null ? ['info', 'not installed, run: sator-bridge setup']
    : skill.foreign ? ['warn', `${skill.file} belongs to something else`]
      : skill.current === readText(SKILL) ? ['ok', skill.file] : ['warn', 'differs from this version, run: sator-bridge setup'];
  rows.push({ name: 'Skill', level: skillRow[0], text: skillRow[1] });
  const page = dashboardState(ctx.home);
  rows.push({ name: 'Dashboard', ...{ missing: { level: 'info', text: 'not installed, run: sator-bridge setup' }, old: { level: 'warn', text: 'the page is from another version, run: sator-bridge setup' }, current: { level: 'ok', text: path.join(ctx.home, 'dashboard.html') } }[page] });
  const [level, text] = homeState(ctx);
  rows.push({ name: 'Data folder', level, text });
  for (const warning of ctx.config.warnings) rows.push({ name: 'config.json', level: 'warn', text: warning });
  return rows;
}

export function formatRows(rows) {
  const marks = { ok: 'OK  ', info: '-   ', warn: 'WARN', fail: 'FAIL' };
  const width = Math.max(...rows.map((r) => r.name.length));
  return rows.map((r) => `${marks[r.level]}  ${r.name.padEnd(width)}  ${r.text}`).join('\n');
}
