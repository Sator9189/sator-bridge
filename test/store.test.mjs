import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { isSameProcess, processStartedAt, selfIdentity, tryLock, withLock } from '../src/locks.mjs';
import { Store, toScriptExpression } from '../src/store.mjs';

const WRITER = fileURLToPath(new URL('./helpers/store-writer.mjs', import.meta.url));
const RACER = fileURLToPath(new URL('./helpers/store-racer.mjs', import.meta.url));
const TOKENS = { input_uncached: 10, cache_read: 5, cache_write: 1, output: 4, thinking: 2, total: 20 };
const TASK = { caller: 'claude', target: 'codex', cwd: '/work/probe', prompt: 'Say OK' };

function tempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sator-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'home');
}

function readState(store) {
  const window = {};
  vm.runInNewContext(fs.readFileSync(store.stateFile, 'utf8'), { window });
  return JSON.parse(JSON.stringify(window.__SATOR_BRIDGE_STATE__));
}

async function finished(store, extra = {}, patch = {}) {
  const run = await store.createRun({ ...TASK, ...extra });
  return (await store.updateRun(run.job_id, { status: 'completed', tokens: TOKENS, steps: 2, ...patch })).run;
}

async function deadPid() {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
}

test('store: files are private even in an existing open directory', async (t) => {
  const home = tempHome(t);
  fs.mkdirSync(path.join(home, 'runs'), { recursive: true, mode: 0o777 });
  const store = new Store({ home });
  const run = await finished(store);
  const mode = (p) => fs.statSync(path.join(home, p)).mode & 0o777;
  for (const dir of ['.', 'runs', 'locks']) assert.equal(mode(dir), 0o700, dir);
  for (const file of ['index.json', 'state.js', `runs/${run.job_id}.json`, `runs/${run.job_id}.js`]) assert.equal(mode(file), 0o600, file);
  const leftovers = fs.readdirSync(home, { recursive: true }).filter((f) => /tmp|lock$/.test(f));
  assert.deepEqual(leftovers, []);
});

test('store: life of a run is visible in the record, the list and state.js', async (t) => {
  const store = new Store({ home: tempHome(t), maxPromptPreviewChars: 5 });
  const run = await store.createRun({ ...TASK, prompt: 'Привет, мир' });
  assert.equal(run.status, 'queued');
  await store.updateRun(run.job_id, { status: 'running', worker_pid: process.pid, events: [{ kind: 'step', summary: 'Read a.txt' }] });
  let state = readState(store);
  assert.equal(state.active.length, 1);
  assert.equal(state.active[0].prompt_preview, 'Приве…');
  assert.equal(state.active[0].last_event, 'Read a.txt');
  assert.equal(state.totals.all.runs, 0);

  await store.updateRun(run.job_id, { status: 'completed', response: 'OK', tokens: TOKENS, steps: 2 });
  state = readState(store);
  assert.equal(state.active.length, 0);
  assert.equal(state.recent[0].job_id, run.job_id);
  assert.equal('response' in state.recent[0] || 'prompt' in state.recent[0] || 'counted' in state.recent[0], false);
  const record = store.readRun(run.job_id);
  assert.equal(record.response, 'OK');
  assert.ok(record.finished_at && record.duration_ms >= 0);
  assert.equal(store.listRuns({ target: 'codex' }).length, 1);
  assert.equal(store.listRuns({ status: 'failed' }).length, 0);
});

test('store: the first final status wins and is counted once', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const run = await finished(store);
  const late = await store.updateRun(run.job_id, { status: 'cancelled' });
  assert.equal(late.changed, false);
  assert.equal(late.run.status, 'completed');
  assert.equal(store.totals().all.runs, 1);
});

test('store: totals by target, pair and day; missing tokens are counted separately', async (t) => {
  const store = new Store({ home: tempHome(t) });
  await finished(store);
  await finished(store, { caller: 'codex', target: 'antigravity' });
  await finished(store, {}, { status: 'failed', tokens: null });
  const { all, by_target, by_pair, by_day } = store.totals();
  assert.equal(all.runs, 3);
  assert.deepEqual(all.by_status, { completed: 2, failed: 1 });
  assert.equal(all.tokens.total, 40);
  assert.equal(all.runs_without_tokens, 1);
  assert.equal(by_target.codex.runs, 2);
  assert.equal(by_pair['codex>antigravity'].tokens.cache_read, 5);
  const days = Object.values(by_day);
  assert.equal(days.reduce((n, d) => n + d.all.runs, 0), 3);
});

test('store: rotation removes the oldest finished runs and keeps the totals', async (t) => {
  const store = new Store({ home: tempHome(t), maxStoredRuns: 3 });
  const active = await store.createRun(TASK);
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push((await finished(store)).job_id);
  assert.equal(store.totals().all.runs, 6);
  assert.equal(store.totals().all.tokens.total, 120);
  assert.ok(store.readRun(active.job_id), 'an active run is never rotated');
  const files = fs.readdirSync(store.runsDir);
  assert.equal(files.length, 6, '3 runs with .json and .js');
  assert.equal(store.listRuns().length, 3);
});

test('store: two processes writing 50 runs each lose nothing', { timeout: 60000 }, async (t) => {
  const home = tempHome(t);
  const children = [1, 2].map(() => spawn(process.execPath, [WRITER, home, '50'], { stdio: ['ignore', 'inherit', 'inherit'] }));
  const codes = await Promise.all(children.map(async (c) => (await once(c, 'exit'))[0]));
  assert.deepEqual(codes, [0, 0]);
  const store = new Store({ home, maxStoredRuns: 1000 });
  assert.equal(store.totals().all.runs, 100);
  assert.equal(store.totals().all.tokens.total, 600);
  assert.equal(store.listRuns({ limit: 1000 }).length, 100);
  assert.equal(readState(store).totals.all.runs, 100);

  const small = new Store({ home, maxStoredRuns: 10 });
  await small.reconcile();
  assert.equal(small.listRuns({ limit: 1000 }).length, 10);
  assert.equal(small.totals().all.runs, 100);
});

test('store: processes racing for the same runs and slots never both win', { timeout: 60000 }, async (t) => {
  const home = tempHome(t);
  const store = new Store({ home, maxStoredRuns: 1e6 });
  const ids = [];
  for (let i = 0; i < 40; i++) ids.push((await store.createRun(TASK)).job_id);
  const startAt = String(Date.now() + 700);
  const results = await Promise.all(['completed', 'cancelled', 'failed', 'timed_out'].map(async (status) => {
    const child = spawn(process.execPath, [RACER, home, startAt, status, ids.join(',')], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    assert.equal((await once(child, 'close'))[0], 0);
    return { status, ...JSON.parse(out) };
  }));
  const wins = results.flatMap((r) => r.won.map((id) => [id, r.status]));
  assert.equal(wins.length, ids.length, 'each run is finished exactly once');
  for (const [id, status] of wins) assert.equal(store.readRun(id).status, status);
  assert.equal(results.reduce((n, r) => n + r.created, 0), 3, 'the active limit holds across processes');
  assert.equal(store.totals().all.runs, ids.length);
});

test('store: a lock left by a killed process is taken over', async (t) => {
  const home = tempHome(t);
  const child = spawn(process.execPath, [WRITER, home, '0', 'crash'], { stdio: 'ignore' });
  const [, signal] = await once(child, 'exit');
  assert.equal(signal, 'SIGKILL');
  assert.ok(fs.existsSync(path.join(home, 'locks', 'store.lock')));
  const started = Date.now();
  await finished(new Store({ home }));
  assert.ok(Date.now() - started < 3000);
});

test('store: a run saved right before a crash is counted by the next writer', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const run = await store.createRun(TASK);
  const file = path.join(store.runsDir, `${run.job_id}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...run, status: 'completed', finished_at: new Date().toISOString(), tokens: TOKENS }));
  await store.reconcile();
  await store.reconcile();
  assert.equal(store.totals().all.runs, 1);
  assert.equal(store.listRuns()[0].status, 'completed');
});

test('store: old temporary files are removed, fresh ones are kept', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const old = path.join(store.runsDir, 'x.json.1.aa.tmp');
  const fresh = path.join(store.home, 'state.js.2.bb.tmp');
  for (const file of [old, fresh]) fs.writeFileSync(file, '');
  fs.utimesSync(old, new Date(), new Date(Date.now() - 120_000));
  await store.reconcile();
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
});

test('store: a damaged index is set aside and rebuilt', async (t) => {
  const store = new Store({ home: tempHome(t) });
  await finished(store);
  fs.writeFileSync(store.indexFile, '{"schema_ver');
  assert.equal(store.listRuns().length, 1);
  await finished(store);
  assert.equal(store.totals().all.runs, 2);
  assert.equal(readState(store).totals_partial, true);
  assert.ok(fs.readdirSync(store.home).some((f) => f.startsWith('index.json.damaged-')));
});

test('store: totals survive a read error, a newer format is left alone', { skip: process.getuid?.() === 0 }, async (t) => {
  const store = new Store({ home: tempHome(t), maxStoredRuns: 2 });
  for (let i = 0; i < 5; i++) await finished(store);
  fs.chmodSync(store.indexFile, 0);
  await assert.rejects(store.createRun(TASK), { code: 'EACCES' });
  assert.throws(() => store.totals(), { code: 'EACCES' });
  fs.chmodSync(store.indexFile, 0o600);
  assert.equal(store.totals().all.runs, 5);

  const newer = JSON.stringify({ ...JSON.parse(fs.readFileSync(store.indexFile, 'utf8')), schema_version: 99 });
  fs.writeFileSync(store.indexFile, newer);
  await assert.rejects(store.createRun(TASK), /newer version/);
  assert.equal(fs.readFileSync(store.indexFile, 'utf8'), newer);
});

test('store: a missing index is rebuilt and marked as partial', async (t) => {
  const store = new Store({ home: tempHome(t), maxStoredRuns: 2 });
  assert.equal((await store.reconcile()).length, 0);
  assert.equal(readState(store).totals_partial, false, 'a new store is complete');
  for (let i = 0; i < 4; i++) await finished(store);
  fs.rmSync(store.indexFile);
  await store.reconcile();
  assert.equal(readState(store).totals_partial, true);
  assert.equal(store.totals().all.runs, 2);
});

test('store: a damaged record of a dead run does not block new runs', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const run = await store.createRun(TASK);
  await store.updateRun(run.job_id, { status: 'running', worker_pid: await deadPid() });
  const file = path.join(store.runsDir, `${run.job_id}.json`);
  fs.writeFileSync(file, '{"job');
  assert.ok(await store.createRun(TASK));
  const restored = store.readRun(run.job_id);
  assert.equal(restored.status, 'lost');
  assert.equal(restored.prompt, TASK.prompt);
  assert.ok(fs.existsSync(`${file}.damaged`));
  assert.equal(store.totals().all.runs, 1);
});

test('store: runs without a living worker become lost', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const [dead, reused, alive, fresh] = [await store.createRun(TASK), await store.createRun(TASK), await store.createRun(TASK), await store.createRun(TASK)];
  await store.updateRun(dead.job_id, { status: 'running', worker_pid: await deadPid(), worker_started_at: 'x' });
  await store.updateRun(reused.job_id, { status: 'running', worker_pid: process.pid, worker_started_at: 'Mon Jan  1 00:00:00 2001' });
  await store.updateRun(alive.job_id, { status: 'running', worker_pid: process.pid, worker_started_at: selfIdentity().started_at });
  assert.deepEqual((await store.reconcile()).sort(), [dead.job_id, reused.job_id].sort());
  assert.equal(store.readRun(alive.job_id).status, 'running');
  assert.equal(store.readRun(fresh.job_id).status, 'queued');
});

test('store: the active limit holds for parallel callers', async (t) => {
  const store = new Store({ home: tempHome(t) });
  const results = await Promise.all(Array.from({ length: 8 }, () => store.createRun(TASK, { maxActive: 3 })));
  assert.equal(results.filter(Boolean).length, 3);
  assert.equal(store.countActive(), 3);
});

test('store: invalid input is rejected', async (t) => {
  const store = new Store({ home: tempHome(t) });
  assert.throws(() => store.readRun('../../etc/passwd'), /Invalid job id/);
  await assert.rejects(store.updateRun('../x', {}), /Invalid job id/);
  assert.equal(store.readRun('20260101-000000-abcdef'), null);
  await assert.rejects(store.createRun({ ...TASK, target: 'kimi' }), /Unknown target/);
  await assert.rejects(store.createRun({ ...TASK, mode: 'root' }), /Unknown mode/);
  const run = await store.createRun(TASK);
  await assert.rejects(store.updateRun(run.job_id, { status: 'done' }), /Unknown status/);
  await assert.rejects(store.updateRun(run.job_id, { cwd: '/' }), /cannot be changed/);
});

test('script wrapper: hostile text stays data', async (t) => {
  const evil = '</script><img src=x onerror=alert(1)>\u2028\u2029"\\`${1}<!--';
  const value = JSON.parse(`{"__proto__": {"polluted": true}, "text": ${JSON.stringify(evil)}}`);
  const code = toScriptExpression(value);
  assert.equal(/[<\u2028\u2029]/.test(code), false);
  const result = vm.runInNewContext(code);
  assert.equal(result.text, evil);
  assert.equal(result.polluted, undefined);

  const store = new Store({ home: tempHome(t) });
  const run = await finished(store, { prompt: evil }, { response: evil });
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(store.runsDir, `${run.job_id}.js`), 'utf8'), { window });
  assert.equal(window.__SATOR_BRIDGE_RUNS__[run.job_id].response, evil);
  assert.equal(readState(store).recent[0].prompt_preview, evil);
});

test('locks: identity, exclusivity and timeout', async (t) => {
  const home = tempHome(t);
  fs.mkdirSync(home);
  const file = path.join(home, 'a.lock');
  assert.equal(processStartedAt(await deadPid()), null);
  const own = selfIdentity().started_at;
  const shifted = (ms) => new Date(Date.parse(`${own} UTC`) + ms).toUTCString().replace(' GMT', '');
  assert.equal(isSameProcess(process.pid, own), true);
  assert.equal(isSameProcess(process.pid, shifted(1000)), true);
  assert.equal(isSameProcess(process.pid, shifted(60_000)), false);
  const first = tryLock(file, { info: { job_id: 'j1' } });
  assert.equal(first.ok, true);
  const second = tryLock(file);
  assert.equal(second.ok, false);
  assert.equal(second.holder.job_id, 'j1');
  await assert.rejects(withLock(file, () => {}, { timeoutMs: 100 }), /Timed out/);
  first.release();
  let inside = 0;
  await Promise.all(Array.from({ length: 10 }, () => withLock(file, async () => {
    assert.equal(++inside, 1);
    await new Promise((r) => setTimeout(r, 2));
    inside--;
  })));
  assert.equal(fs.existsSync(file), false);
});
