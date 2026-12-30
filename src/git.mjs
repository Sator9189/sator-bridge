// What changed in a project: compares two snapshots of git status.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const MAX_FILES = 1000;

/** Inside a git hook these variables point at another repository and beat -C. */
const LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX'];

/** Output of a git command, or null when it fails. */
export function git(cwd, args, { env = {}, input = null, timeout = 20000, onError = () => {} } = {}) {
  return new Promise((resolve) => {
    const child = execFile('git', ['-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !LOCATION.includes(k))), GIT_OPTIONAL_LOCKS: '0', ...env }, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) onError(stderr.trim() || err.message);
      resolve(err ? null : stdout);
    });
    if (input !== null) {
      child.stdin.on('error', () => {}); // git may have left already, its exit code tells
      child.stdin.end(input);
    }
  });
}

/** State of the working tree, or null when the folder is not under git. */
export async function snapshot(root) {
  const [head, status] = await Promise.all([
    git(root, ['rev-parse', '--verify', '-q', 'HEAD']),
    git(root, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames']),
  ]);
  if (status === null) return null;
  const files = new Map();
  for (const entry of status.split('\0')) {
    if (!entry) continue;
    const name = entry.slice(3);
    if (name.startsWith('.claude/worktrees/')) continue; // separate copies made by Claude Code
    let stamp = 'gone';
    try {
      const st = fs.lstatSync(path.join(root, name));
      stamp = `${st.mtimeMs}:${st.size}`; // a file that was already modified may be modified again
    } catch { /* deleted */ }
    files.set(name, `${entry.slice(0, 2)}:${stamp}`);
  }
  return { head: head?.trim() ?? null, files };
}

/** Sorted paths that differ between two snapshots, including files committed in between. */
export async function changedFiles(root, before, after) {
  if (!before || !after) return null;
  const changed = new Set();
  for (const [name, state] of after.files) if (before.files.get(name) !== state) changed.add(name);
  for (const name of before.files.keys()) if (!after.files.has(name)) changed.add(name);
  if (after.head && before.head !== after.head) {
    const range = before.head ? ['diff', '--name-only', '-z', '--no-renames', before.head, after.head] : ['ls-tree', '-r', '--name-only', '-z', after.head];
    for (const name of (await git(root, range) ?? '').split('\0')) if (name) changed.add(name);
  }
  return [...changed].sort().slice(0, MAX_FILES);
}

export async function listWorktrees(root) {
  const out = await git(root, ['worktree', 'list', '--porcelain', '-z']);
  return (out ?? '').split('\0').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
}

const CLAUDE_WORKTREES = '/.claude/worktrees/';

/** The worktree of one task among those that appeared meanwhile, or null when it cannot be told. */
export function ownWorktree(added, { target, name = null, folder = null }) {
  const claude = target === 'claude';
  const candidates = added.filter((dir) => dir.includes(CLAUDE_WORKTREES) === claude);
  if (claude) return candidates.find((dir) => path.basename(dir) === name) ?? null;
  if (folder) return candidates.find((dir) => folder === dir || folder.startsWith(`${dir}/`)) ?? null;
  return candidates.length === 1 ? candidates[0] : null;
}

/** Commit from which a new worktree was created: what it shares with the main copy. */
export async function mergeBase(root, worktree) {
  const [a, b] = await Promise.all([root, worktree].map((dir) => git(dir, ['rev-parse', '--verify', '-q', 'HEAD'])));
  if (!a || !b) return null;
  return (await git(root, ['merge-base', a.trim(), b.trim()]))?.trim() ?? null;
}
