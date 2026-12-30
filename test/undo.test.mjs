import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { acquireWriteLock, projectRoot } from '../src/guards.mjs';
import { snapshot } from '../src/git.mjs';
import { Store } from '../src/store.mjs';
import { compareFiles, rememberFiles, undoTask } from '../src/undo.mjs';

/** A project with work of the user in progress, and a "task" that changes files between two copies. */
async function setup(t, work) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator undo тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'Мой: проект');
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  const at = (name) => path.join(cwd, name);
  const write = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
  const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : null);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  write('src/a.js', 'one\ntwo\n');
  write('src/old.js', 'old\n');
  write('run.sh', '#!/bin/sh\n');
  fs.chmodSync(at('run.sh'), 0o755);
  write('.gitignore', 'build/\n.claude\n');
  write('.claude/worktrees/one/x.txt', 'another copy\n'); // an ignored folder must not break the copy
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'x');
  // Not committed, one part of it staged: exactly this must survive.
  write('src/a.js', 'one\nMINE\n');
  write('черновик.txt', 'draft\n');
  write('staged.txt', 'staged\n');
  git('add', 'staged.txt');
  write('.env', 'TOKEN=1\n');

  const home = path.join(dir, 'home');
  const store = new Store({ home });
  const { job_id } = await store.createRun({ caller: 'claude', target: 'codex', mode: 'write', cwd, prompt: 'x' });
  const before = await snapshot(cwd);
  const files = () => Object.fromEntries(['src/a.js', 'src/old.js', 'run.sh', 'черновик.txt', 'staged.txt', '.env', 'new/deep/b.js'].map((f) => [f, read(f)]));
  const original = files();
  const status = git('status', '--porcelain');
  const objects = () => fs.readdirSync(at('.git/objects'), { recursive: true }).length;
  const count = objects();

  const memory = await rememberFiles(home, job_id, cwd);
  assert.equal(memory.error, undefined);
  await work({ write, git, at });
  const patch = await compareFiles(home, memory, { committed: (await snapshot(cwd)).head !== before.head });
  const { run } = await store.updateRun(job_id, { status: 'completed', ...patch });
  return { cwd, at, write, read, git, home, store, run, files, original, status, objects, count, undo: (options) => undoTask(store, store.readRun(job_id), options) };
}
const edits = ({ write, at }) => {
  write('src/a.js', 'one\nMINE\nAGENT\n');
  write('new/deep/b.js', 'b\n');
  fs.rmSync(at('src/old.js'));
  write('run.sh', '#!/bin/sh\necho hi\n');
  write('build/out.txt', 'ignored\n');
};
const refused = (pattern) => (err) => err.code === 'no_undo' && pattern.test(err.message);

test('undo: shows and takes back only the changes of the task, redo puts them in again', async (t) => {
  const s = await setup(t, edits);
  assert.deepEqual(s.run.diff_stat, [
    { file: 'new/deep/b.js', added: 1, removed: 0 }, { file: 'run.sh', added: 1, removed: 0 }, { file: 'src/a.js', added: 1, removed: 0 }, { file: 'src/old.js', added: 0, removed: 1 },
  ]);
  assert.match(s.run.diff, /\+AGENT/);
  assert.doesNotMatch(s.run.diff, /\+MINE|TOKEN|draft/);
  assert.equal(s.objects(), s.count, 'the repository of the user gets no new objects');
  const changed = s.files();

  assert.deepEqual(await s.undo(), ['new/deep/b.js', 'run.sh', 'src/a.js', 'src/old.js']);
  assert.deepEqual(s.files(), s.original);
  assert.equal(s.git('status', '--porcelain'), s.status, 'the index of the user is as it was');
  assert.equal(fs.existsSync(s.at('new')), false);
  assert.ok(fs.statSync(s.at('run.sh')).mode & 0o100);
  assert.equal(s.read('build/out.txt'), 'ignored\n');
  assert.ok(s.store.readRun(s.run.job_id).undone_at);
  await assert.rejects(s.undo(), refused(/already taken back/));

  await s.undo({ redo: true });
  assert.deepEqual(s.files(), changed);
  assert.equal(s.store.readRun(s.run.job_id).undone_at, null);
  assert.equal(s.objects(), s.count);
  assert.equal(s.store.totals().all.runs, 1, 'the run is counted once');
});

test('undo: nothing is touched when a file was changed later', async (t) => {
  const s = await setup(t, edits);
  s.write('src/a.js', 'my later work\n');
  const now = s.files();
  await assert.rejects(s.undo(), refused(/changed after the task: src\/a\.js/));
  assert.deepEqual(s.files(), now);
  s.write('src/a.js', 'one\nMINE\nAGENT\n');
  s.write('черновик.txt', 'later, but not a file of the task\n');
  await s.undo();
  assert.equal(s.read('src/a.js'), s.original['src/a.js']);
  assert.equal(s.read('черновик.txt'), 'later, but not a file of the task\n');
});

test('undo: refused after a commit, without changes, without the copy and next to another writer', async (t) => {
  const committed = await setup(t, ({ write, git }) => { write('src/a.js', 'x\n'); git('commit', '-qam', 'agent'); });
  await assert.rejects(committed.undo(), refused(/made a commit/));

  const nothing = await setup(t, () => {});
  assert.equal(nothing.run.undo, null);
  await assert.rejects(nothing.undo(), refused(/nothing to take back/));

  const s = await setup(t, edits);
  const lock = await acquireWriteLock(s.store.locksDir, projectRoot(s.cwd), 'other');
  await assert.rejects(s.undo(), (err) => err.code === 'busy');
  lock.release();
  fs.rmSync(path.join(s.home, 'undo'), { recursive: true });
  await assert.rejects(s.undo(), refused(/copy of the files is gone/));
});

test('undo: only the newest copies are kept, a project without commits works', async (t) => {
  const s = await setup(t, edits);
  for (let i = 0; i < 25; i++) fs.mkdirSync(path.join(s.home, 'undo', `20200101-0000${String(i).padStart(2, '0')}-aaaaaa`));
  const cwd = path.join(s.home, '..', 'fresh');
  fs.mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  const { job_id } = await s.store.createRun({ target: 'codex', mode: 'write', cwd, prompt: 'x' });
  const memory = await rememberFiles(s.home, job_id, cwd);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'a\n');
  await s.store.updateRun(job_id, { status: 'completed', ...await compareFiles(s.home, memory, { committed: false }) });
  const kept = fs.readdirSync(path.join(s.home, 'undo'));
  assert.equal(kept.length, 20);
  assert.ok(kept.includes(job_id) && kept.includes(s.run.job_id));
  await undoTask(s.store, s.store.readRun(job_id));
  assert.deepEqual(fs.readdirSync(cwd), ['.git']);
});
