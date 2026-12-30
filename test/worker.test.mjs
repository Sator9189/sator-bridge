import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ownWorktree } from '../src/git.mjs';
import { tryLock } from '../src/locks.mjs';
import { Runner } from '../src/runner.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-cli.mjs', import.meta.url));
const BIN = fileURLToPath(new URL('../bin/sator-bridge.mjs', import.meta.url));

function setup(t, scenario, { git = false, config = {} } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator worker тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(dir, 'home');
  const cwd = path.join(dir, 'Мой проект');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  if (git) {
    fs.writeFileSync(path.join(cwd, 'old.txt'), 'old');
    for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']]) {
      execFileSync('git', args, { cwd });
    }
  }
  const targets = Object.fromEntries(['claude', 'codex', 'antigravity'].map((name) => [name, { bin: FAKE }]));
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ targets, ...config }));
  const log = path.join(dir, 'log.json');
  const env = { ...process.env, SATOR_BRIDGE_HOME: home, FAKE_SCENARIO: scenario, FAKE_LOG: log, ANTHROPIC_API_KEY: 'paid' };
  return {
    runner: new Runner({ env }), env, cwd, home, log,
    task: { caller: 'codex', target: 'claude', prompt: 'Do it', cwd },
    readLog: () => JSON.parse(fs.readFileSync(log, 'utf8')),
  };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(check) {
  for (let i = 0; i < 400; i++) {
    try {
      const value = check();
      if (value) return value;
    } catch { /* not yet */ }
    await sleep(25);
  }
  return assert.fail('the condition was not met in time');
}
const code = (value) => (err) => err.code === value;

test('worker: a read task from start to finish', async (t) => {
  const s = setup(t, 'replay:claude-read');
  const secret = `sk-${'a1'.repeat(15)}`;
  const queued = await s.runner.startTask({ ...s.task, prompt: `Use ${secret}` });
  const run = await s.runner.waitForTask(queued.job_id, 20);
  assert.equal(run.status, 'completed', run.error);
  assert.match(run.response, /MANGO-42/);
  assert.ok(run.tokens.total > 0 && run.steps > 0 && run.events.length === run.steps && run.cli_pid);
  assert.equal(run.prompt, 'Use [REDACTED]');
  const log = s.readLog();
  assert.ok(log.stdin.includes(secret), 'the agent gets the original prompt');
  assert.match(log.stdin, /one single task/);
  assert.equal(log.cwd, s.cwd);
  assert.equal(log.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(log.env.SATOR_BRIDGE_DEPTH, '1');
  assert.equal(log.env.SATOR_BRIDGE_CALLER, 'codex');
  assert.deepEqual(fs.readdirSync(path.join(s.home, 'runs')).filter((f) => f.endsWith('.tmp')), []);
  assert.equal(s.runner.store.totals().by_pair['codex>claude'].runs, 1);
});

test('worker: all targets work through their adapters', async (t) => {
  for (const [target, name] of [['codex', 'codex-read'], ['antigravity', 'agy-read']]) {
    const s = setup(t, `replay:${name}`);
    const { job_id } = await s.runner.startTask({ ...s.task, caller: 'claude', target });
    const run = await s.runner.waitForTask(job_id, 20);
    assert.equal(run.status, 'completed', run.error);
    assert.match(run.response, /MANGO-42/);
  }
});

test('worker: Codex does not start without the protection of secrets', async (t) => {
  const s = setup(t, 'leaky');
  const { job_id } = await s.runner.startTask({ ...s.task, caller: 'claude', target: 'codex' });
  const run = await s.runner.waitForTask(job_id, 20);
  assert.equal(run.status, 'failed');
  assert.equal(run.error_code, 'no_protection');
  assert.equal(fs.existsSync(s.log), false);
});

test('worker: changed files are listed for git and explained without it', async (t) => {
  const s = setup(t, 'write', { git: true });
  fs.writeFileSync(path.join(s.cwd, 'mine.txt'), 'was dirty before');
  const { job_id } = await s.runner.startTask({ ...s.task, mode: 'write' });
  const run = await s.runner.waitForTask(job_id, 20);
  assert.equal(run.status, 'completed', run.error);
  assert.deepEqual(run.changed_files, ['new file.txt']);
  assert.deepEqual(run.diff_stat, [{ file: 'new file.txt', added: 1, removed: 0 }]);
  assert.deepEqual(await s.runner.undoTask(job_id), ['new file.txt']);
  assert.deepEqual(fs.readdirSync(s.cwd).sort(), ['.git', 'mine.txt', 'old.txt']);
  await until(() => fs.readdirSync(path.join(s.home, 'locks')).length === 0);

  const plain = setup(t, 'write');
  const second = await plain.runner.waitForTask((await plain.runner.startTask({ ...plain.task, mode: 'write' })).job_id, 20);
  assert.equal(second.changed_files, null);
  assert.match(second.warnings[0], /not under git/);
});

test('worker: two tasks in worktrees at the same time each know their own copy', async (t) => {
  const s = setup(t, 'worktree', { git: true });
  const start = (prompt) => s.runner.startTask({ ...s.task, prompt, mode: 'write', use_worktree: true });
  const jobs = [await start('one'), await start('two')];
  for (const [i, name] of ['one', 'two'].entries()) {
    const run = await s.runner.waitForTask(jobs[i].job_id, 20);
    assert.equal(run.status, 'completed', run.error);
    assert.equal(run.worktree_path, path.join(s.cwd, '.claude/worktrees', `sator-${run.job_id}`), run.warnings.join());
    assert.deepEqual(run.changed_files, [`${name}.txt`]);
  }
});

test('git: the worktree of a Codex task is found by the folder of its session', () => {
  const claude = '/p/.claude/worktrees/x';
  const [a, b] = ['/h/.codex/worktrees/a/p', '/h/.codex/worktrees/b/p'];
  assert.equal(ownWorktree([claude, a], { target: 'codex' }), a);
  assert.equal(ownWorktree([a, b], { target: 'codex' }), null);
  assert.equal(ownWorktree([a, b], { target: 'codex', folder: `${b}/packages/x` }), b);
  assert.equal(ownWorktree([a], { target: 'codex', folder: b }), null, 'the only copy belongs to another task');
  assert.equal(ownWorktree([a], { target: 'claude', name: 'mine' }), null);
});

test('worker: a failing CLI gives a clear error', async (t) => {
  const s = setup(t, 'crash');
  const run = await s.runner.waitForTask((await s.runner.startTask(s.task)).job_id, 20);
  assert.equal(run.status, 'failed');
  assert.equal(run.error_code, 'auth');
  assert.equal(run.exit_code, 3);
});

test('worker: timeout stops the task and keeps its steps', async (t) => {
  const s = setup(t, 'hang');
  const { job_id } = await s.runner.startTask({ ...s.task, timeout_sec: 2 });
  const run = await s.runner.waitForTask(job_id, 20);
  assert.equal(run.status, 'timed_out');
  assert.equal(run.events[0].summary, 'Read a.txt');
  assert.equal(run.actual_model, 'fake-model');
  await until(() => s.readLog().pids.every((p) => !alive(p)));
});

test('worker: the task survives the death of the process that started it', async (t) => {
  const s = setup(t, 'slow:1500');
  const child = spawn(process.execPath, [BIN, 'run', '--target', 'claude', '--prompt', 'x', '--cwd', s.cwd], { env: s.env, stdio: 'ignore', detached: true });
  const exited = once(child, 'exit');
  await until(() => s.readLog());
  process.kill(-child.pid, 'SIGKILL');
  await exited;
  const [{ job_id, status }] = await s.runner.listTasks();
  assert.equal(status, 'running');
  assert.equal((await s.runner.waitForTask(job_id, 20)).status, 'completed');
});

test('worker: another process cancels the task and its whole tree', async (t) => {
  const s = setup(t, 'hang');
  const { job_id } = await s.runner.startTask(s.task);
  const { pids } = await until(() => s.readLog());
  const out = spawnSync(process.execPath, [BIN, 'cancel', job_id, '--reason', 'не нужно'], { env: s.env, encoding: 'utf8' });
  assert.match(out.stdout, /is cancelled/, out.stderr);
  const run = s.runner.getTask(job_id);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.error, 'Cancelled: не нужно');
  assert.ok(pids.every((p) => !alive(p)));
  assert.equal((await s.runner.cancelTask(job_id)).cancelled, false);
});

test('worker: cancelling right after the start works too', async (t) => {
  const s = setup(t, 'hang');
  for (const delay of [0, 40, 120]) {
    const { job_id } = await s.runner.startTask(s.task);
    await sleep(delay);
    const { run } = await s.runner.cancelTask(job_id);
    assert.equal(run.status, 'cancelled', `after ${delay} ms`);
  }
});

test('worker: a killed worker gives lost, its CLI is stopped and the project is free again', async (t) => {
  const s = setup(t, 'hang', { git: true });
  const { job_id } = await s.runner.startTask({ ...s.task, mode: 'write' });
  const { pids } = await until(() => s.readLog());
  const { worker_pid } = await until(() => {
    const run = s.runner.getTask(job_id);
    return run.cli_pid ? run : null;
  });
  await assert.rejects(s.runner.startTask({ ...s.task, mode: 'write' }), code('busy'));
  process.kill(worker_pid, 'SIGKILL');
  await until(() => !alive(worker_pid));
  const run = await s.runner.waitForTask(job_id, 10);
  assert.equal(run.status, 'lost');
  await until(() => pids.every((p) => !alive(p)));
  s.runner.env.FAKE_SCENARIO = 'write';
  const next = await s.runner.startTask({ ...s.task, mode: 'write' });
  assert.equal((await s.runner.waitForTask(next.job_id, 20)).status, 'completed');
});

test('command line: a nested call is refused before anything is created', (t) => {
  const s = setup(t, 'hang');
  const home = path.join(s.home, 'nested');
  const out = spawnSync(process.execPath, [BIN, 'run', '--target', 'claude', '--prompt', 'x'], {
    env: { ...s.env, SATOR_BRIDGE_HOME: home, SATOR_BRIDGE_DEPTH: '1' }, encoding: 'utf8',
  });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /cannot delegate further/);
  assert.equal(fs.existsSync(home), false);
});

test('command line: mistakes give one short line, -h and --version work', (t) => {
  const s = setup(t, 'hang');
  const call = (...args) => spawnSync(process.execPath, [BIN, ...args], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  for (const args of [['--prompt', 'x', '--cwd', 'missing'], ['--prompt-file', 'missing.txt']]) {
    const out = call('run', '--target', 'claude', ...args);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^Error: .*missing.*\n$/);
  }
  assert.match(call('-h').stdout, /^Usage:/);
  assert.match(call('--version').stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(call('-v').status, 0);
});

test('runner: bad requests are refused before anything is stored', async (t) => {
  const s = setup(t, 'hang', { config: { maxConcurrentRuns: 1 } });
  const bad = [
    [{ target: 'codex' }, 'self_call'], [{ target: 'kimi' }, 'bad_target'], [{ prompt: ' ' }, 'bad_input'], [{ prompt: 'a\0b' }, 'bad_input'],
    [{ cwd: 'x' }, 'bad_cwd'], [{ model: '--evil' }, 'bad_input'], [{ timeout_sec: 0 }, 'bad_input'], [{ timeout_sec: 1e6 }, 'bad_input'],
    [{ mode: 'root' }, 'bad_input'], [{ use_worktree: true }, 'bad_input'], [{ use_worktree: true, mode: 'write' }, 'bad_input'],
    [{ target: 'antigravity', prompt: 'я'.repeat(60000) }, 'bad_input'], [{ cwd: os.homedir(), mode: 'write' }, 'bad_cwd'],
  ];
  for (const [change, expected] of bad) {
    await assert.rejects(s.runner.startTask({ ...s.task, ...change }), code(expected), JSON.stringify(change).slice(0, 80));
  }
  assert.equal(s.runner.store.listRuns().length, 0);
  assert.throws(() => s.runner.getTask('../x'), code('bad_input'));
  assert.throws(() => s.runner.getTask('20260101-000000-abcdef'), code('not_found'));

  const nested = new Runner({ env: { ...s.env, SATOR_BRIDGE_DEPTH: '1' } });
  await assert.rejects(nested.startTask(s.task), code('nested'));

  const first = await s.runner.startTask(s.task);
  await assert.rejects(s.runner.startTask(s.task), code('limit'));
  const started = Date.now();
  assert.notEqual((await s.runner.waitForTask(first.job_id, 0)).status, 'completed');
  assert.ok(Date.now() - started < 500);
  await s.runner.cancelTask(first.job_id);
});

test('runner: a failed note about the worker does not break a task that already runs', async (t) => {
  const s = setup(t, 'replay:claude-read');
  const update = s.runner.store.updateRun.bind(s.runner.store);
  let calls = 0;
  s.runner.store.updateRun = async (...args) => {
    if (calls++ === 0) throw new Error('lock timeout');
    return update(...args);
  };
  const { job_id } = await s.runner.startTask(s.task);
  assert.equal((await s.runner.waitForTask(job_id, 20)).status, 'completed');
});

test('worker: killed before the PID of the CLI is stored, it leaves no CLI behind', async (t) => {
  const s = setup(t, 'hang');
  let job_id;
  let run;
  let lock;
  // Catch the moment between "running" and the stored PID: spin without pauses, try again when it was missed.
  for (let attempt = 0; attempt < 10; attempt++) {
    ({ job_id } = await s.runner.startTask(s.task));
    do run = s.runner.getTask(job_id); while (run.status === 'queued');
    do lock = tryLock(s.runner.store.lockFile); while (!lock.ok); // from now on the PID cannot be stored
    run = s.runner.getTask(job_id);
    if (!run.cli_pid) break;
    lock.release();
    await s.runner.cancelTask(job_id);
    fs.rmSync(s.log, { force: true });
  }
  assert.equal(run.cli_pid, null, 'the moment was never caught');
  await sleep(2000); // enough for a CLI to show up even on a busy computer
  assert.equal(fs.existsSync(s.log), false, 'the CLI waits for the record');
  process.kill(run.worker_pid, 'SIGKILL');
  lock.release();
  assert.equal((await s.runner.waitForTask(job_id, 10)).status, 'lost');
  await sleep(300);
  assert.equal(fs.existsSync(s.log), false, 'and never starts without it');
});

test('runner: the original prompt does not stay on disk when the worker dies early', async (t) => {
  const s = setup(t, 'hang');
  const run = await s.runner.store.createRun({ ...s.task, mode: 'read' });
  const file = path.join(s.home, 'runs', `${run.job_id}.prompt.tmp`);
  fs.writeFileSync(file, 'private');
  await s.runner.store.updateRun(run.job_id, { worker_pid: 999999, worker_started_at: 'Mon Jan  1 00:00:00 2001' });
  assert.equal((await s.runner.waitForTask(run.job_id, 5)).status, 'lost');
  assert.equal(fs.existsSync(file), false);
});

test('runner: waiting ends when a worker never reported', async (t) => {
  const s = setup(t, 'hang');
  const run = await s.runner.store.createRun({ ...s.task, mode: 'read' });
  const old = { ...run, started_at: new Date(Date.now() - 120_000).toISOString() };
  fs.writeFileSync(s.runner.store.recordFile(run.job_id), JSON.stringify(old));
  assert.equal((await s.runner.waitForTask(run.job_id, 4)).status, 'lost');
});
