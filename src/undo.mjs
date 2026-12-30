// Copies of the project files before and after a task: they show what exactly it changed and take it back.
// Everything lies in the folder of the bridge, the repository of the user gets no new objects and its index is not touched.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { SECRET_MASKS } from './adapters/secret-files.mjs';
import { git } from './git.mjs';
import { acquireWriteLock, GuardError, projectRoot, redactSecrets } from './guards.mjs';

const KEEP = 20; // copies of the newest tasks
const MAX_DIFF_CHARS = 300_000;
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];

const undoRoot = (home) => path.join(home, 'undo');
const undoDir = (home, id) => path.join(undoRoot(home), id);
const lines = (text) => text.split('\0').filter(Boolean);

/** Runs fn with git settings that keep new objects and the index in our own folder. */
async function withOwnIndex(root, dir, fn) {
  const find = async (name) => path.resolve(root, (await git(root, ['rev-parse', '--git-path', name]) ?? '').replace(/\n$/, ''));
  const [objects, index] = await Promise.all([find('objects'), find('index')]);
  const own = path.join(dir, 'objects');
  fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `index-${randomBytes(4).toString('hex')}`);
  const env = { GIT_INDEX_FILE: file, GIT_OBJECT_DIRECTORY: own, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) };
  const run = async (args, input) => {
    let reason = '';
    const out = await git(root, args, { env, input, timeout: 60_000, onError: (text) => { reason = text; } });
    if (out === null) throw new Error(`git: ${reason.slice(0, 500)}`);
    return out;
  };
  try {
    return await fn(run, { file, index });
  } finally {
    for (const f of [file, `${file}.lock`]) fs.rmSync(f, { force: true });
  }
}

/** The files of the project as a git tree. Ignored files and files with keys are left out. */
function takeTree(root, dir) {
  return withOwnIndex(root, dir, async (run, { file, index }) => {
    if (fs.existsSync(index)) fs.copyFileSync(index, file); // git compares only what is newer than the index
    const secrets = SECRET_MASKS.map((mask) => `:(exclude,glob,icase)**/${mask}`);
    // Only masks with "**/" in front: git refuses the whole call when a plain path names something from .gitignore.
    await run(['-c', 'core.safecrlf=false', 'add', '-A', '--', '.', ':(exclude,glob)**/.claude/worktrees/**', ...secrets]);
    return (await run(['write-tree'])).trim();
  });
}

/** Starts watching a task. Returns { error } when no copy could be made: the task may still run, only without undo. */
export async function rememberFiles(home, id, root) {
  const dir = undoDir(home, id);
  try {
    return { dir, root, before: await takeTree(root, dir) };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { error: err.message };
  }
}

/** What the task changed: fields for its record. */
export async function compareFiles(home, memory, { committed }) {
  const { dir, root, before } = memory;
  try {
    const after = await takeTree(root, dir);
    if (after === before) {
      fs.rmSync(dir, { recursive: true, force: true });
      return {};
    }
    const { stat, text } = await withOwnIndex(root, dir, async (run) => ({
      stat: await run([...DIFF, '--numstat', '-z', before, after]), text: await run([...DIFF, before, after]),
    }));
    const diff = redactSecrets(text);
    return {
      undo: { before, after, committed },
      diff: diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n…` : diff,
      diff_stat: lines(stat).map((line) => {
        const [added, removed, ...file] = line.split('\t');
        return { file: file.join('\t'), added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) };
      }),
    };
  } catch {
    return {};
  } finally {
    prune(home);
  }
}

function prune(home) {
  try {
    for (const name of fs.readdirSync(undoRoot(home)).sort().slice(0, -KEEP)) fs.rmSync(path.join(undoRoot(home), name), { recursive: true, force: true });
  } catch { /* nothing to clean, or another worker is at it */ }
}

/**
 * Puts the files of a task back to how they were before it, or with redo to how the task left them.
 * All or nothing: when one of these files was changed later, nothing is touched.
 */
export async function undoTask(store, run, { redo = false } = {}) {
  const refuse = (text) => { throw new GuardError('no_undo', text); };
  if (!run.finished_at) refuse('The task is still running. Cancel it first.');
  if (!run.undo) refuse(run.mode === 'write' ? 'There is nothing to take back: the task changed no files that git can see, or it worked without a copy of them.' : 'This task only read files.');
  if (run.undo.committed) refuse('The agent made a commit, so the files alone cannot be put back. Use git revert.');
  if (Boolean(run.undone_at) !== redo) refuse(redo ? 'The changes of this task are in place already.' : 'The changes of this task were already taken back.');
  const dir = undoDir(store.home, run.job_id);
  const project = projectRoot(run.cwd);
  if (!fs.existsSync(dir)) refuse(`The copy of the files is gone: only those of the last ${KEEP} tasks are kept.`);
  if (!project.git) refuse('The folder is no longer under git.');

  const [from, to] = redo ? [run.undo.before, run.undo.after] : [run.undo.after, run.undo.before];
  const { root } = project;
  const lock = await acquireWriteLock(store.locksDir, project, run.job_id);
  try {
    const names = async (a, b) => lines(await withOwnIndex(root, dir, (git_) => git_([...DIFF, '--name-only', '-z', a, b])));
    const files = await names(from, to);
    const later = new Set(await names(from, await takeTree(root, dir)));
    const conflicts = files.filter((f) => later.has(f));
    if (conflicts.length) refuse(`Nothing was touched, because these files were changed after the task: ${conflicts.slice(0, 20).join(', ')}.`);

    await withOwnIndex(root, dir, async (git_) => {
      await git_(['read-tree', to]);
      const wanted = new Set(lines(await git_(['ls-files', '-z'])));
      for (const name of files) if (!wanted.has(name)) removeFile(root, name);
      const back = files.filter((name) => wanted.has(name));
      if (back.length) await git_(['checkout-index', '-f', '-z', '--stdin'], `${back.join('\0')}\0`);
    });
    const wrong = new Set(await names(to, await takeTree(root, dir)));
    if (files.some((f) => wrong.has(f))) throw new GuardError('no_undo', 'Not all files could be put back. Check them with git diff.');
    await store.noteUndo(run.job_id, redo ? null : new Date().toISOString());
    return files;
  } finally {
    lock.release();
  }
}

/** Removes a file the task had created (its content stays in the copy) and the folders that are empty without it. */
function removeFile(root, name) {
  fs.rmSync(path.join(root, name), { force: true });
  for (let dir = path.dirname(name); dir !== '.'; dir = path.dirname(dir)) {
    try {
      fs.rmdirSync(path.join(root, dir));
    } catch {
      return; // not empty
    }
  }
}
