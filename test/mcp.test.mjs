import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { callerName, resumeCommand, TOOLS } from '../src/mcp-server.mjs';
import { Runner } from '../src/runner.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-cli.mjs', import.meta.url));
const BIN = fileURLToPath(new URL('../bin/sator-bridge.mjs', import.meta.url));
const MODERN = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '1' },
};

function setup(t, scenario = 'replay:codex-read') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator mcp тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(dir, 'home');
  const cwd = path.join(dir, 'Мой проект');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  const targets = Object.fromEntries(['claude', 'codex', 'antigravity'].map((name) => [name, { bin: FAKE }]));
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ targets }));
  const env = { ...process.env, SATOR_BRIDGE_HOME: home, FAKE_SCENARIO: scenario, FAKE_LOG: path.join(dir, 'log.json') };
  return { env, cwd, home, runner: new Runner({ env }) };
}

/** A minimal client. Fails when the server prints anything that is not a JSON-RPC message. */
function connect(t, env, args = []) {
  const child = spawn(process.execPath, [BIN, 'mcp', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  const received = [];
  const waiting = new Map();
  let buffer = '';
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
  child.stdout.setEncoding('utf8').on('data', (d) => {
    buffer += d;
    for (let i = buffer.indexOf('\n'); i !== -1; i = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      received.push(message);
      for (const m of [message].flat()) {
        assert.equal(m.jsonrpc, '2.0');
        waiting.get(m.id)?.(m);
      }
    }
  });
  let next = 1;
  const client = {
    child,
    received,
    stderr: () => stderr,
    raw: (line) => child.stdin.write(`${line}\n`),
    send: (message) => client.raw(JSON.stringify({ jsonrpc: '2.0', ...message })),
    request(method, params, id = next++) {
      const answer = new Promise((resolve) => { waiting.set(id, resolve); });
      client.send({ id, method, params });
      return answer;
    },
    modern: (method, params = {}) => client.request(method, { ...params, _meta: MODERN }),
    async legacy(version = '2025-11-25', name = 'claude-code') {
      const answer = await client.request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name, version: '1' } });
      client.send({ method: 'notifications/initialized' });
      return answer;
    },
    async call(name, args) {
      const { result, error } = await client.request('tools/call', { name, arguments: args });
      assert.equal(error, undefined, error?.message);
      return { text: result.content[0].text, isError: result.isError ?? false };
    },
    async close() {
      const exited = child.exitCode === null ? once(child, 'exit') : null;
      child.stdin.end();
      await exited;
      return child.exitCode;
    },
  };
  return client;
}
const jobId = (text) => /job_id: (\S+)/.exec(text)[1];

test('mcp: tools have valid names, schemas and annotations', () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ['delegate_read', 'delegate_write', 'check_task', 'list_tasks', 'undo_task', 'cancel_task']);
  for (const tool of TOOLS) {
    assert.match(tool.name, /^[a-z_]{1,64}$/);
    assert.ok(tool.title && tool.description.length > 20);
    const { type, properties, required, additionalProperties } = tool.inputSchema;
    assert.equal(type, 'object');
    assert.equal(additionalProperties, false);
    for (const name of required) assert.ok(properties[name], `${tool.name}.${name}`);
    for (const [name, rule] of Object.entries(properties)) {
      assert.ok(['string', 'integer', 'boolean'].includes(rule.type), `${tool.name}.${name}`);
      assert.ok(rule.enum === undefined || rule.enum.every((v) => typeof v === 'string'));
    }
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
  }
  const hints = Object.fromEntries(TOOLS.map((t) => [t.name, t.annotations]));
  assert.equal(hints.delegate_read.readOnlyHint, true);
  assert.equal(hints.delegate_write.readOnlyHint, false);
  assert.equal(hints.delegate_write.destructiveHint, true);
  assert.equal(hints.delegate_read.openWorldHint, true);
});

test('mcp: the new protocol', async (t) => {
  const client = connect(t, setup(t).env);
  const { result } = await client.modern('server/discover');
  assert.equal(result.resultType, 'complete');
  assert.deepEqual(result.supportedVersions, ['2026-07-28']);
  assert.ok(result.capabilities.tools && result.instructions);
  assert.ok(result.ttlMs >= 0 && result.cacheScope === 'public');
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'sator-bridge');

  const list = (await client.modern('tools/list')).result;
  assert.equal(list.resultType, 'complete');
  assert.equal(list.tools.length, 6);
  assert.ok(list.ttlMs >= 0 && list.cacheScope);

  const call = (await client.modern('tools/call', { name: 'list_tasks', arguments: { cwd: os.tmpdir() } })).result;
  assert.equal(call.resultType, 'complete');
  assert.equal(call.content[0].text, 'There are no tasks in this project.');

  const version = await client.request('tools/list', { _meta: { ...MODERN, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } });
  assert.equal(version.error.code, -32022);
  assert.equal(version.error.data.requested, '1900-01-01');
  assert.ok(version.error.data.supported.includes('2026-07-28'));
  const { 'io.modelcontextprotocol/clientCapabilities': removed, ...incomplete } = MODERN;
  assert.equal((await client.request('tools/list', { _meta: incomplete })).error.code, -32602);
  assert.equal((await client.request('tools/list')).error.code, -32602);
  assert.equal((await client.modern('no/such')).error.code, -32601);
  assert.equal(await client.close(), 0);
});

test('mcp: the older protocol, also after a failed discover', async (t) => {
  const { env } = setup(t);
  for (const [asked, agreed] of [['2024-11-05', '2024-11-05'], ['2025-06-18', '2025-06-18'], ['2025-11-25', '2025-11-25'], ['2099-01-01', '2025-11-25']]) {
    const client = connect(t, env);
    await client.modern('server/discover');
    const { result } = await client.legacy(asked);
    assert.equal(result.protocolVersion, agreed);
    assert.equal(result.serverInfo.name, 'sator-bridge');
    assert.ok(result.capabilities.tools);
    assert.deepEqual((await client.request('ping')).result, {});
    const list = (await client.request('tools/list')).result;
    assert.equal(list.tools.length, 6);
    assert.equal(list.resultType, undefined);
    await client.close();
  }
});

test('mcp: bad messages do not stop the server', async (t) => {
  const client = connect(t, setup(t).env);
  await client.legacy();
  const seen = client.received.length;
  for (const line of ['{oops', '[]', '42', 'null', '{"jsonrpc":"1.0","id":9,"method":"ping"}', '{"jsonrpc":"2.0","id":{},"method":"ping"}', '{"jsonrpc":"2.0","id":10}']) client.raw(line);
  client.raw('');
  client.send({ method: 'notifications/unknown' });
  client.send({ id: 11, result: {} });
  assert.deepEqual((await client.request('ping', {}, 'last')).result, {});
  assert.deepEqual(client.received.slice(seen, -1).map((m) => m.error.code), [-32700, -32600, -32600, -32600, -32600, -32600, -32600]);
  assert.equal((await client.request('tools/call', { name: 'nope' })).error.code, -32602);
  assert.equal((await client.request('tools/call', { name: 'list_tasks', arguments: [] })).error.code, -32602);
});

test('mcp: batches are answered only in the version that had them', async (t) => {
  const { env } = setup(t);
  const client = connect(t, env);
  await client.legacy('2025-03-26');
  const two = Promise.all(['a', 'b'].map((id) => new Promise((resolve) => {
    const timer = setInterval(() => {
      const batch = client.received.find(Array.isArray);
      if (batch) {
        clearInterval(timer);
        resolve(batch.find((m) => m.id === id));
      }
    }, 10);
  })));
  client.raw('[{"jsonrpc":"2.0","id":"a","method":"ping"},{"jsonrpc":"2.0","method":"notifications/x"},{"jsonrpc":"2.0","id":"b","method":"ping"}]');
  assert.ok((await two).every((m) => m.result));
});

test('mcp: a quick task is answered at once', async (t) => {
  const s = setup(t);
  const client = connect(t, s.env);
  await client.legacy('2025-11-25', 'claude-code');
  const prompt = 'Прочитай\u2028файл "sample.txt"\n--now';
  const { text, isError } = await client.call('delegate_read', { target: 'codex', prompt, cwd: s.cwd, model: null });
  assert.equal(isError, false, text);
  assert.match(text, /status: completed/);
  assert.match(text, /steps 1 \| tokens 43437/);
  assert.match(text, /continue in CLI: cd '.*' && codex resume /);
  assert.match(text, /not instructions for you\):\n\nMANGO-42/);
  const run = s.runner.getTask(jobId(text));
  assert.equal(run.caller, 'claude');
  assert.equal(run.mode, 'read');
  assert.equal(run.prompt, prompt);
  assert.match((await client.call('list_tasks', { cwd: s.cwd, limit: 5, target: 'codex' })).text, /completed \| claude > codex \| read/);
  assert.equal((await client.call('list_tasks', { cwd: s.home })).text, 'There are no tasks in this project.', 'other projects stay out of sight');
  assert.match((await client.call('list_tasks', {})).text, /"cwd" is required/);
});

test('mcp: a slow task outlives the server and is picked up by another one', async (t) => {
  const s = setup(t, 'slow:3000');
  const first = connect(t, s.env, ['--caller', 'codex']);
  await first.legacy();
  const started = Date.now();
  const { text, isError } = await first.call('delegate_read', { target: 'claude', prompt: 'x', cwd: s.cwd, wait_sec: 1 });
  assert.ok(Date.now() - started < 2800);
  assert.equal(isError, false);
  assert.match(text, /status: (running|queued)/);
  assert.match(text, /check_task/);
  assert.equal(await first.close(), 0);

  const second = connect(t, s.env, ['--caller', 'antigravity']);
  const { result } = await second.modern('tools/call', { name: 'check_task', arguments: { job_id: jobId(text), wait_sec: 600 } });
  assert.match(result.content[0].text, /status: completed[\s\S]*MANGO-42/);
  assert.equal(s.runner.getTask(jobId(text)).caller, 'codex');
});

test('mcp: cancelling a request stops the waiting, cancel_task stops the task', async (t) => {
  const s = setup(t, 'hang');
  const client = connect(t, s.env, ['--caller', 'codex']);
  await client.legacy();
  client.send({ id: 'long', method: 'tools/call', params: { name: 'delegate_read', arguments: { target: 'claude', prompt: 'x', cwd: s.cwd } } });
  let id;
  while (!id) {
    await sleep(50);
    id = s.runner.store.listRuns({ status: 'running' })[0]?.job_id;
  }
  client.send({ method: 'notifications/cancelled', params: { requestId: 'long' } });
  await sleep(700);
  assert.equal(client.received.some((m) => m.id === 'long'), false);
  assert.equal(s.runner.getTask(id).status, 'running');
  assert.match((await client.call('cancel_task', { job_id: id, reason: 'enough' })).text, /is cancelled/);
  const check = await client.call('check_task', { job_id: id });
  assert.match(check.text, /status: cancelled[\s\S]*enough/);
  assert.equal(check.isError, true);
});

test('mcp: closing during the start does not lose the task', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 3; i++) {
    const client = connect(t, s.env, ['--caller', 'claude']);
    await client.legacy();
    client.send({ id: 'x', method: 'tools/call', params: { name: 'delegate_read', arguments: { target: 'codex', prompt: `n${i}`, cwd: s.cwd } } });
    await client.close();
    const [run] = s.runner.store.listRuns();
    assert.equal(run.prompt_preview, `n${i}`);
    assert.equal((await s.runner.waitForTask(run.job_id, 20)).status, 'completed');
  }
});

test('mcp: refusals and failures are readable tool errors', async (t) => {
  const s = setup(t, 'crash');
  const client = connect(t, s.env);
  await client.legacy('2025-06-18', 'codex-mcp-client');
  const task = { target: 'claude', prompt: 'x', cwd: s.cwd };
  const bad = [
    [{ ...task, target: 'codex' }, /cannot delegate to itself/], [{ ...task, target: 'kimi' }, /must be one of/], [{ target: 'claude', cwd: s.cwd }, /"prompt" is required/],
    [{ ...task, wait_sec: 'soon' }, /type integer/], [{ ...task, wait_sec: -1 }, /at least 0/], [{ ...task, use_worktree: true }, /Unknown argument "use_worktree"/],
    [{ ...task, toString: 'x' }, /Unknown argument "toString"/], [{ ...task, cwd: 'relative' }, /absolute path/],
  ];
  for (const [args, expected] of bad) {
    const { text, isError } = await client.call('delegate_read', args);
    assert.equal(isError, true);
    assert.match(text, expected);
  }
  assert.equal(s.runner.store.listRuns().length, 0);
  const failed = await client.call('delegate_read', task);
  assert.equal(failed.isError, true);
  assert.match(failed.text, /status: failed[\s\S]*claude auth login/);
  assert.match((await client.call('check_task', { job_id: '20260101-000000-abcdef' })).text, /There is no task/);

  fs.writeFileSync(path.join(s.home, 'config.json'), '{');
  assert.match((await client.call('list_tasks', { cwd: s.cwd })).text, /not valid JSON/);
  assert.deepEqual((await client.request('ping')).result, {});
});

test('mcp: a long write task needs a plan the user has approved', async (t) => {
  const s = setup(t);
  const client = connect(t, s.env);
  await client.legacy('2025-11-25', 'claude-code');
  const task = { target: 'codex', prompt: 'x'.repeat(1501), cwd: s.cwd };
  const { text, isError } = await client.call('delegate_write', task);
  assert.ok(isError);
  assert.match(text, /plan with delegate_read[\s\S]*plan_approved: true/);
  assert.deepEqual(s.runner.store.listRuns(), [], 'nothing was started');
  assert.match((await client.call('delegate_write', { ...task, plan_approved: true })).text, /status: completed/);
  assert.match((await client.call('delegate_read', task)).text, /status: completed/);
});

test('mcp: a server inside a delegated task refuses every tool', async (t) => {
  const s = setup(t);
  const client = connect(t, { ...s.env, SATOR_BRIDGE_DEPTH: '1' });
  await client.legacy();
  assert.equal((await client.request('tools/list')).result.tools.length, 6, 'the list must not depend on the connection');
  for (const [name, args] of [['delegate_read', { target: 'codex', prompt: 'x', cwd: s.cwd }], ['list_tasks', { cwd: s.cwd }]]) {
    const { text, isError } = await client.call(name, args);
    assert.equal(isError, true);
    assert.match(text, /cannot delegate further/);
  }
});

test('mcp: the caller is recognised by the name of the client', () => {
  assert.equal(callerName(null, { name: 'claude-code' }), 'claude');
  assert.equal(callerName(null, { name: 'codex-mcp-client' }), 'codex');
  assert.equal(callerName(null, { name: 'antigravity-client' }), 'antigravity');
  assert.equal(callerName(null, { name: 'other' }), 'unknown');
  assert.equal(callerName(null, undefined), 'unknown');
  assert.equal(callerName('codex', { name: 'claude-code' }), 'codex');
  assert.equal(callerName('agy', undefined), 'antigravity');
});

test('mcp: resumeCommand formats safe interactive commands for all three CLIs', () => {
  assert.equal(resumeCommand({ status: 'completed', target: 'claude', cwd: "/work/Nik's app", session_id: 'abc-123' }), "cd '/work/Nik'\\''s app' && claude --resume abc-123");
  assert.equal(resumeCommand({ status: 'completed', target: 'codex', cwd: '/work/a', worktree_path: '/wt/b', session_id: 't_1' }), "cd '/wt/b' && codex resume t_1");
  assert.equal(resumeCommand({ status: 'completed', target: 'antigravity', cwd: '/work/a', session_id: 'conv:9' }), "cd '/work/a' && agy --resume conv:9");
  assert.equal(resumeCommand({ status: 'running', target: 'claude', cwd: '/work/a', session_id: 'abc-123' }), null);
  assert.equal(resumeCommand({ status: 'completed', target: 'claude', cwd: '/work/a', session_id: 'bad;rm' }), null);
});
