// Safety rules: no loops, no self calls, one writer per project, clean environment, masked secrets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { TARGETS } from './config.mjs';
import { liveHolder, tryLock, withLock } from './locks.mjs';
import { processTable } from './process.mjs';

export class GuardError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GuardError';
    this.code = code;
  }
}

// --- loops ---

const WORKER_COMMAND = /sator-bridge(\.mjs)?["']?\s+worker\s+\d{8}-\d{6}-[0-9a-f]{6}(\s|$)/;

function hasWorkerAncestor(table, pid) {
  const seen = new Set();
  for (let p = pid; p > 1 && !seen.has(p); p = table.get(p)?.ppid ?? 0) {
    seen.add(p);
    if (WORKER_COMMAND.test(table.get(p)?.command ?? '')) return true;
  }
  return false;
}

/** A task started by the bridge must not start another one. The marker may get lost, the process chain does not. */
export function assertNotNested({ env = process.env, table = processTable(), pid = process.pid } = {}) {
  const marked = env.SATOR_BRIDGE_DEPTH !== undefined && env.SATOR_BRIDGE_DEPTH !== '' && env.SATOR_BRIDGE_DEPTH !== '0';
  if (marked || (table && hasWorkerAncestor(table, pid))) {
    throw new GuardError('nested', 'This agent was itself called through sator-bridge, so it cannot delegate further. Finish the task yourself.');
  }
}

export function assertTarget(caller, target) {
  if (!TARGETS.includes(target)) {
    throw new GuardError('bad_target', `Unknown target "${target}". Use one of: ${TARGETS.join(', ')}.`);
  }
  if (caller === target) {
    throw new GuardError('self_call', `${target} cannot delegate to itself through the bridge. Use your built-in subagents instead.`);
  }
}

// --- environment of the child ---

const PAID_KEYS = {
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'],
  antigravity: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
};
// GIT_DIR and the like are set inside git hooks and would point git at another repository.
const GIT_LOCATION = 'GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|PREFIX)$';
const SESSION_VARS = new RegExp(`^(${GIT_LOCATION}|AI_AGENT$|CLAUDECODE$|CLAUDE_(?!CONFIG_DIR$)|CODEX_(?!HOME$|API_KEY$)|SATOR_BRIDGE_)`);

export function childEnv({ env = process.env, caller, target, allowApiKey = false }) {
  const result = {};
  const banned = new Set(Object.entries(PAID_KEYS).flatMap(([name, keys]) => (name === target && allowApiKey ? [] : keys)));
  for (const [key, value] of Object.entries(env)) {
    if (!banned.has(key) && !SESSION_VARS.test(key)) result[key] = value;
  }
  // Apps with an icon start servers with a short PATH, but hooks and tools of the child need the usual one.
  const home = env.HOME || os.homedir();
  const dirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  result.PATH = dirs.join(path.delimiter);
  result.SATOR_BRIDGE_DEPTH = '1';
  result.SATOR_BRIDGE_CALLER = caller;
  return result;
}

// --- working directory ---

const SYSTEM_TREES = ['/System', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/dev', '/proc', '/sys', '/boot'];
const SYSTEM_DIRS = ['/', '/Users', '/home', '/root', '/opt', '/var', '/private', '/private/var', '/tmp', '/private/tmp', '/Library', '/Applications', '/Volumes', '/mnt', '/media'];
const HOME_DIRS = ['.', '.config', 'Documents', 'Desktop', 'Downloads'];
// Keys, start-up items and the settings, hooks and skills of the agents: refused at any depth.
const HOME_TREES = ['.ssh', '.aws', '.gnupg', '.config/gh', '.config/gcloud', '.claude', '.codex', '.gemini', '.agents', 'Library'];
// Places inside them where projects really live: worktrees, the default folder of Antigravity, cloud drives.
const PROJECT_PLACES = ['.codex/worktrees', '.gemini/antigravity/scratch', 'Library/Mobile Documents', 'Library/CloudStorage'];

export const isInside = (parent, child) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}/`);

function realOrSame(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** Returns the real path. In write mode refuses folders where an agent could damage more than one project. */
export function resolveCwd(cwd, mode, { env = process.env, bridgeDir = null } = {}) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.includes('\0')) {
    throw new GuardError('bad_cwd', '"cwd" must be an absolute path to the project folder.');
  }
  let real;
  try {
    real = fs.realpathSync.native(cwd);
    if (!fs.statSync(real).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new GuardError('bad_cwd', `The folder does not exist: ${cwd}`);
  }
  if (mode !== 'write') return real;
  const home = realOrSame(env.HOME || os.homedir());
  const inHome = (dir) => realOrSame(path.join(home, dir));
  const isProjectPlace = PROJECT_PLACES.some((dir) => real !== inHome(dir) && isInside(inHome(dir), real));
  const refused = SYSTEM_DIRS.includes(real)
    || SYSTEM_TREES.some((dir) => isInside(dir, real))
    || isInside(real, home)
    || HOME_DIRS.some((dir) => real === path.join(home, dir))
    || (!isProjectPlace && HOME_TREES.some((dir) => isInside(inHome(dir), real)))
    || (bridgeDir !== null && isInside(realOrSame(bridgeDir), real));
  if (refused) throw new GuardError('bad_cwd', `Write access to ${real} is refused: choose a specific project folder.`);
  return real;
}

// --- one writer per project ---

/** The git root when there is one, otherwise the folder itself. */
export function projectRoot(realCwd) {
  for (let dir = realCwd; ; dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    if (fs.existsSync(git)) return { root: dir, git: true, linked: isLinkedWorktree(git) };
    if (dir === path.dirname(dir)) return { root: realCwd, git: false, linked: false };
  }
}

function isLinkedWorktree(git) {
  try {
    return fs.statSync(git).isFile() && /^gitdir: .*\/worktrees\/[^/]+\s*$/.test(fs.readFileSync(git, 'utf8'));
  } catch {
    return false;
  }
}

const WRITE_LOCK = /^write-[0-9a-f]{16}\.lock$/;

/** A linked worktree inside a repository is a separate copy of the files, so it does not conflict with it. */
function overlaps(a, b) {
  if (a.root === b.root) return true;
  if (isInside(a.root, b.root)) return !b.linked;
  if (isInside(b.root, a.root)) return !a.linked;
  return false;
}

/** The live task that writes to the same, a parent or a nested folder, or null. */
export function findWriter(locksDir, project) {
  for (const name of fs.readdirSync(locksDir)) {
    if (!WRITE_LOCK.test(name)) continue;
    const holder = liveHolder(path.join(locksDir, name));
    if (holder?.root && overlaps(project, holder)) return holder;
  }
  return null;
}

export function assertNoWriter(locksDir, project) {
  const holder = findWriter(locksDir, project);
  if (holder) {
    throw new GuardError('busy', `Another task (${holder.job_id}) is changing files in ${holder.root}. Wait for it, cancel it, or use a git worktree.`);
  }
}

/** Takes the write lock for this process. Throws GuardError 'busy' when the project has a writer. */
export async function acquireWriteLock(locksDir, project, jobId) {
  return withLock(path.join(locksDir, 'write-guard.lock'), () => {
    assertNoWriter(locksDir, project);
    const hash = createHash('sha256').update(project.root).digest('hex').slice(0, 16);
    const lock = tryLock(path.join(locksDir, `write-${hash}.lock`), {
      info: { job_id: jobId, root: project.root, linked: project.linked },
    });
    if (!lock.ok) throw new GuardError('busy', `Another task is changing files in ${project.root}.`);
    return lock;
  });
}

// --- secrets ---

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|rk|pk)[-_](?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** Masks well-known key formats. It is a safety net for the log, not a guarantee. */
export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return text;
  let result = text.replace(/\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]');
  for (const pattern of SECRETS) result = result.replace(pattern, '[REDACTED]');
  return result;
}
