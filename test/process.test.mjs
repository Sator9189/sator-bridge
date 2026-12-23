import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { killOrphan, runProcess } from '../src/process.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-cli.mjs', import.meta.url));

function start(t, scenario, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sator process тест-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'log.json');
  const lines = [];
  const proc = runProcess({
    file: process.execPath, args: [FAKE], cwd: dir, env: { ...process.env, FAKE_SCENARIO: scenario, FAKE_LOG: log }, onLine: (l) => lines.push(l), ...options,
  });
  return { proc, lines, readLog: () => JSON.parse(fs.readFileSync(log, 'utf8')) };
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
  for (let i = 0; i < 200; i++) {
    try {
      if (check()) return;
    } catch { /* not yet */ }
    await sleep(25);
  }
  assert.fail('the condition was not met in time');
}
const assertGone = (pids) => until(() => pids.every((p) => !alive(p)));

test('process: input, output and exit code', async (t) => {
  const { proc, lines, readLog } = start(t, 'replay:claude-read', { input: '--привет "$(id)"' });
  const exit = await proc.done;
  assert.equal(exit.outcome, 'exited');
  assert.equal(exit.exitCode, 0);
  assert.equal(readLog().stdin, '--привет "$(id)"');
  assert.equal(JSON.parse(lines.at(-1)).type, 'result');
});

test('process: lines survive split characters, a missing final newline and unread input', async () => {
  const lines = [];
  const script = 'const b=Buffer.from("при\\nвет");process.stdout.write(b.subarray(0,3));setTimeout(()=>process.stdout.write(b.subarray(3)),50)';
  const exit = await runProcess({ file: process.execPath, args: ['-e', script], input: 'x'.repeat(1e6), onLine: (l) => lines.push(l) }).done;
  assert.equal(exit.exitCode, 0);
  assert.deepEqual(lines, ['при', 'вет']);
});

test('process: a missing program is reported', async () => {
  const proc = runProcess({ file: '/no/such/program' });
  assert.equal(proc.pid, null);
  const exit = await proc.done;
  assert.equal(exit.outcome, 'spawn_error');
  assert.match(exit.spawnError, /ENOENT/);
});

test('process: cancel removes children and those in another group', async (t) => {
  const { proc, readLog } = start(t, 'hang');
  await until(() => readLog().pids);
  const { pids } = readLog();
  assert.ok(pids.every(alive));
  proc.stop('cancelled');
  proc.stop('timed_out');
  assert.equal((await proc.done).outcome, 'cancelled');
  await assertGone(pids);
});

test('process: a timeout kills a program that ignores SIGTERM', async (t) => {
  const { proc, readLog } = start(t, 'stubborn', { timeoutMs: 1000, graceMs: 400 });
  const exit = await proc.done;
  assert.equal(exit.outcome, 'timed_out');
  assert.equal(exit.signal, 'SIGKILL');
  await assertGone(readLog().pids);
});

test('process: background leftovers of a finished program are removed', async (t) => {
  const { proc, readLog } = start(t, 'leftover');
  const exit = await proc.done;
  assert.equal(exit.outcome, 'exited');
  assert.equal(exit.exitCode, 0);
  await assertGone(readLog().pids);
});

test('process: an orphan is killed only when it is the same process', async (t) => {
  const { proc, readLog } = start(t, 'hang');
  await until(() => readLog().pids);
  assert.equal(killOrphan(proc.pid, 'Mon Jan  1 00:00:00 2001'), false);
  assert.equal(killOrphan(null, null), false);
  assert.ok(alive(proc.pid));
  assert.equal(killOrphan(proc.pid, proc.started_at), true);
  await proc.done;
  await assertGone(readLog().pids);
});

test('process: children started at the very moment of the cancel do not escape', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sator spawn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const list = path.join(dir, 'pids');
  // Starts a child in its own group every few milliseconds and never waits for it.
  const script = `
    const { spawn } = require('node:child_process'); const fs = require('node:fs');
    setInterval(() => { const c = spawn('/bin/sleep', ['300'], { detached: true, stdio: 'ignore' }); fs.appendFileSync(${JSON.stringify(list)}, c.pid + '\\n'); }, 4);`;
  for (let i = 0; i < 4; i++) {
    const proc = runProcess({ file: process.execPath, args: ['-e', script], graceMs: 1000 });
    await until(() => fs.readFileSync(list, 'utf8').split('\n').length > (i + 1) * 5);
    proc.stop('cancelled');
    await proc.done;
  }
  const pids = fs.readFileSync(list, 'utf8').trim().split('\n').map(Number);
  await assertGone(pids);
});

test('process: with onStart the program waits, keeps its PID and gets its arguments untouched', async (t) => {
  let seen = null;
  const { proc, readLog, lines } = start(t, 'replay:claude-read', {
    args: [FAKE, '-p', '$(id) "x" `y`', ''],
    input: 'line\nsecond',
    onStart: async (info) => {
      seen = info;
      await sleep(400);
      assert.throws(readLog, /ENOENT/, 'it must not work yet');
    },
  });
  const exit = await proc.done;
  assert.equal(exit.outcome, 'exited');
  assert.equal(exit.exitCode, 0, exit.stderr);
  assert.deepEqual(seen, { pid: proc.pid, started_at: proc.started_at });
  assert.deepEqual(readLog().args, ['-p', '$(id) "x" `y`', '']);
  assert.equal(readLog().stdin, 'line\nsecond');
  assert.equal(JSON.parse(lines.at(-1)).type, 'result');
});

test('process: when onStart fails or the run is stopped meanwhile, the program never starts', async (t) => {
  const failed = start(t, 'hang', { onStart: async () => { throw new Error('disk full'); } });
  const exit = await failed.proc.done;
  assert.equal(exit.outcome, 'start_failed');
  assert.equal(exit.startError.message, 'disk full');
  assert.throws(failed.readLog, /ENOENT/);

  const stopped = start(t, 'hang', { onStart: () => sleep(300) });
  stopped.proc.stop('cancelled');
  assert.equal((await stopped.proc.done).outcome, 'cancelled');
  await sleep(400);
  assert.throws(stopped.readLog, /ENOENT/);
  await assertGone([failed.proc.pid, stopped.proc.pid]);
});
