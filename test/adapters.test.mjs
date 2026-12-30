import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ADAPTERS, withPreamble } from '../src/adapters/index.mjs';
import { commandAct, toolAct } from '../src/adapters/common.mjs';
import { profileArgs, sessionFolder } from '../src/adapters/codex.mjs';
import { findSecretFiles } from '../src/adapters/secret-files.mjs';

const OK = { outcome: 'exited', exitCode: 0, signal: null, stderr: '' };
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), 'utf8').split('\n');

function parse(target, source, exit = OK) {
  const lines = Array.isArray(source) ? source.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))) : fixture(source);
  const events = [];
  const parser = ADAPTERS[target].createParser({ cwd: '/work/probe', onEvent: (e) => events.push(e) });
  for (const line of lines) if (line) parser.onLine(line);
  const result = parser.finish(exit);
  return { ...result, events: events.filter((e) => e.kind === 'step'), remarks: events.filter((e) => e.kind === 'say').map((e) => e.summary) };
}
const command = (target, options) => ADAPTERS[target].buildCommand({
  mode: 'read', cwd: '/work/probe', model: null, prompt: 'PROMPT', timeoutSec: 60, useWorktree: false, ...options,
});

test('commands: no bypass flags, the bridge is off, the prompt is hidden where possible', () => {
  for (const target of Object.keys(ADAPTERS)) {
    for (const mode of ['read', 'write']) {
      const { args, input } = command(target, { mode, model: 'm1' });
      assert.equal(args.some((a) => /dangerous|bypass|yolo|skip-permissions/i.test(a)), false, target);
      assert.equal(args[args.indexOf('--model') + 1], 'm1');
      if (target === 'antigravity') assert.equal(args.at(-1), 'PROMPT');
      else {
        assert.equal(input, 'PROMPT');
        assert.equal(args.includes('PROMPT'), false);
      }
    }
  }
  const claude = command('claude').args;
  assert.ok(claude.includes('--strict-mcp-config') && claude.includes('Read,Grep,Glob'));
  const codex = command('codex', { mode: 'write' }).args;
  assert.ok(codex.includes('mcp_servers.sator_bridge.enabled=false') && codex.includes('default_permissions="sbwrite"'));
  assert.equal(codex.some((a) => a === '-s' || a === '--sandbox'), false, 'the flag would switch the secret protection off');
  assert.ok(codex.find((a) => a.startsWith('permissions.')).includes('"**/*.pem"="none"'));
  const agy = command('antigravity').args;
  assert.equal(agy.includes('--disable-slash-commands'), false, 'the flag would switch the plan mode off');
  assert.ok(agy.includes('--no-server') && agy.includes('plan') && agy.some((a) => a.includes('mcp(sator-bridge/*)')));
  assert.ok(command('claude', { mode: 'write', useWorktree: true, jobId: 'j1' }).args.join(' ').includes('--worktree sator-j1 '));
  assert.match(withPreamble('X', { mode: 'read' }), /read-only[\s\S]*Task:\nX$/);
  assert.match(withPreamble('X', { mode: 'write', target: 'antigravity' }), /terminal commands/);
  assert.doesNotMatch(withPreamble('X', { mode: 'write', target: 'codex' }), /terminal commands/);
});

test('commands: every CLI gets rules against reading secrets', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator secrets тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const sub of ['deep/er', 'node_modules/x', 'id_rsa_dir']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  for (const name of ['a.txt', 'environment.md', 'deep/er/Probe.PEM', 'deep/.env.local', 'node_modules/x/b.key', 'secrets.yml']) {
    fs.writeFileSync(path.join(dir, name), '');
  }
  const settings = (args) => JSON.parse(args[args.indexOf('--settings') + 1]).permissions.deny;

  for (const mode of ['read', 'write']) {
    const claude = settings(command('claude', { mode, home: '/h' }).args);
    assert.ok(claude.includes('Read(//**/*.pem)') && claude.includes('Read(//**/.env)') && claude.includes('Read(//h/.ssh/**)'));

    const agy = command('antigravity', { mode, cwd: dir, home: '/h' });
    const inside = settings(agy.args).filter((r) => r.includes(dir)).map((r) => r.slice(`read_file(${dir}/`.length, -1)).sort();
    assert.deepEqual(inside, ['.git/config', 'deep/.env.local', 'deep/er/Probe.PEM', 'id_rsa_dir', 'secrets.yml']);
    assert.ok(settings(agy.args).includes('read_file(/h/.ssh)'));
    assert.deepEqual(agy.warnings, []);
  }
  assert.equal(findSecretFiles(dir, { maxEntries: 2 }).complete, false);
});

test('codex: key files are hidden around the start folder too', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator codex root-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'app/.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'app/packages/web'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app/.env'), '');
  const root = path.join(dir, 'app');
  const mac = profileArgs('read', { root, home: '/h', platform: 'darwin' })[1];
  assert.ok(mac.includes('"/h/**/.env"="none"') && mac.includes(`"${root}/**/.env"="none"`) && mac.includes('"/h/.codex/auth.json"="none"'));
  const inside = profileArgs('read', { root, home: dir, platform: 'darwin' })[1];
  assert.ok(inside.includes(`"${dir}/**/.env"`) && !inside.includes(`"${root}/**/.env"`), 'a project inside the home folder needs no rules of its own');
  assert.ok(profileArgs('read', { root: '/w/[a]', home: '/h', platform: 'darwin' })[1].includes('"/w/?a?/**/.env"'));
  const linux = profileArgs('write', { root, home: '/h', platform: 'linux' })[1];
  assert.ok(linux.includes(`"${root}/.env"="none"`) && !linux.includes('"/h/**/'));
  // The task starts in a subfolder, the rules still come from the root of the repository.
  const { args } = command('codex', { cwd: path.join(root, 'packages/web'), home: '/h' });
  assert.ok(args.find((a) => a.startsWith('permissions.')).includes(`"${root}/`));
});

test('commands: a moved folder of the bridge is closed for every agent', () => {
  for (const target of Object.keys(ADAPTERS)) {
    const text = command(target, { home: '/h', bridgeDir: '/moved/bridge' }).args.join(' ');
    assert.ok(text.includes('/moved/bridge') && text.includes('/h/.sator-bridge') && text.includes('/h/.claude.json'), target);
  }
});

test('secret files: found from the root of the project and behind links', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator links-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const sub of ['repo/.git', 'repo/packages/web', 'outside/deep']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  for (const name of ['repo/.env', 'repo/packages/web/.envrc', 'outside/deep/x.key', 'outside/.env.live']) fs.writeFileSync(path.join(dir, name), '');
  fs.symlinkSync('../outside', path.join(dir, 'repo/link'));
  fs.symlinkSync('..', path.join(dir, 'repo/packages/loop'));
  fs.symlinkSync('../outside/.env.live', path.join(dir, 'repo/settings.txt'));
  fs.symlinkSync('nowhere', path.join(dir, 'repo/broken'));
  const { args, warnings } = command('antigravity', { cwd: path.join(dir, 'repo/packages/web'), home: '/h' });
  const { deny } = JSON.parse(args[args.indexOf('--settings') + 1]).permissions;
  for (const name of ['repo/.env', 'repo/packages/web/.envrc', 'repo/link/deep/x.key', 'outside/deep/x.key', 'repo/settings.txt', 'outside/.env.live']) {
    assert.ok(deny.includes(`read_file(${path.join(dir, name)})`), name);
  }
  assert.ok(deny.includes('read_file(/h/.sator-bridge)'));
  assert.deepEqual(warnings, []);
});

test('claude: read and write fixtures', () => {
  const read = parse('claude', 'claude-read');
  assert.equal(read.error, null);
  assert.match(read.response, /MANGO-42/);
  assert.equal(read.actual_model, 'claude-haiku-5-5');
  assert.ok(read.steps >= 1 && read.turns >= 1 && read.session_id);
  const write = parse('claude', 'claude-write');
  assert.deepEqual(write.tokens, { input_uncached: 6, cache_read: 65815, cache_write: 19799, output: 752, thinking: 526, total: 86372 });
  assert.equal(write.telemetry_partial, false);
  assert.deepEqual(write.events.map((e) => e.summary), ['Read sample.txt', 'Write result.txt']);
});

test('claude: failures', () => {
  const model = parse('claude', 'claude-error-model');
  assert.equal(model.error_code, 'model');
  assert.equal(model.response, null);
  assert.equal(model.actual_model, null);
  assert.equal(parse('claude', 'claude-error-account').error_code, 'account');
  const denied = parse('claude', 'claude-read-denied');
  assert.equal(denied.error, null);
  assert.match(denied.warnings[0], /denied: Read/);
  const limit = parse('claude', [{ type: 'result', subtype: 'success', is_error: true, result: "You've hit your usage limit" }]);
  assert.equal(limit.error_code, 'rate_limit');
  const auth = parse('claude', ['plain text'], { ...OK, exitCode: 1, stderr: 'Not logged in. Please run /login' });
  assert.equal(auth.error_code, 'auth');
  assert.match(auth.error, /claude auth login/);
  assert.equal(parse('claude', [{ type: 'result', subtype: 'success', result: ' ', usage: {} }]).error_code, 'empty');
  assert.match(parse('claude', [{ type: 'result', subtype: 'error_max_turns', is_error: false, usage: {} }]).error, /error_max_turns/);
});

test('claude: an interrupted run keeps partial numbers', () => {
  const lines = fixture('claude-write').filter((l) => l && JSON.parse(l).type !== 'result');
  const run = parse('claude', lines, { ...OK, exitCode: null, signal: 'SIGTERM' });
  assert.equal(run.steps, 2);
  assert.equal(run.telemetry_partial, true);
  assert.equal(run.tokens.cache_read, 9074 + 28047 + 28694);
  assert.match(run.error, /SIGTERM/);
});

test('codex: read, write and MCP fixtures', () => {
  const read = parse('codex', 'codex-read');
  assert.equal(read.error, null);
  assert.equal(read.response, 'MANGO-42, CANNOT-WRITE');
  assert.deepEqual(read.tokens, { input_uncached: 8695, cache_read: 34667, cache_write: 0, output: 75, thinking: 0, total: 43437 });
  assert.equal(read.steps, 1, 'the envelope is not counted twice');
  assert.match(read.events[0].summary, /^\$ 'cat sample\.txt/);
  assert.equal(read.actual_model, null);
  assert.equal(parse('codex', 'codex-write').steps, 2);
  const mcp = parse('codex', 'codex-mcp-call');
  assert.equal(mcp.steps, 2);
  assert.equal(mcp.response, 'PROBE-CODE-77');
});

test('codex: the folder of a session comes from its record', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sator codex-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const day = path.join(home, '.codex/sessions/2026/01/02');
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, 'rollout-x-0000-aaaa.jsonl'), '{"type":"session_meta","payload":{"cwd":"/w/мой"}}\n{"more":1}\n');
  fs.writeFileSync(path.join(day, 'rollout-x-0000-bbbb.jsonl'), 'broken');
  assert.equal(sessionFolder('0000-aaaa', { HOME: home }), '/w/мой');
  assert.equal(sessionFolder('0000-aaaa', { CODEX_HOME: path.join(home, '.codex') }), '/w/мой');
  for (const id of ['0000-bbbb', '0000-cccc', '../x', null]) assert.equal(sessionFolder(id, { HOME: home }), null);
  assert.equal(sessionFolder('0000-aaaa', { HOME: '/none' }), null);
});

test('codex: failures', () => {
  assert.equal(parse('codex', 'codex-error-model', { ...OK, exitCode: 1 }).error_code, 'model');
  assert.equal(parse('codex', 'codex-error-tools-unavailable').error_code, 'tools');
  const auth = parse('codex', [{
    type: 'error', message: 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.',
  }], { ...OK, exitCode: 1 });
  assert.equal(auth.error_code, 'auth');
  assert.match(auth.error, /codex login/);
  assert.equal(parse('codex', [{ type: 'turn.failed', error: { message: "You've hit your usage limit." } }]).error_code, 'rate_limit');
  assert.match(parse('codex', [], { ...OK, exitCode: 2, stderr: 'bad config' }).error, /code 2.*bad config/);
  const recovered = parse('codex', [
    { type: 'error', message: 'Reconnecting... 1/5' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'OK' } },
    { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
  ]);
  assert.equal(recovered.error, null);
  assert.equal(recovered.response, 'OK');
});

test('antigravity: read and write fixtures', () => {
  const read = parse('antigravity', 'agy-read');
  assert.equal(read.error, null);
  assert.match(read.response, /MANGO-42/);
  assert.deepEqual(read.tokens, { input_uncached: 24587, cache_read: 19741, cache_write: 0, output: 11593, thinking: 11491, total: 55921 });
  assert.equal(read.steps, 1);
  assert.equal(read.turns, 1);
  assert.deepEqual(parse('antigravity', 'agy-write').events.map((e) => e.summary), ['read_file sample.txt', 'write_file result.txt']);
});

test('antigravity: failures', () => {
  assert.equal(parse('antigravity', 'agy-error-model', { ...OK, exitCode: 1 }).error_code, 'model');
  const denied = parse('antigravity', 'agy-error-mcp-denied-empty');
  assert.equal(denied.error_code, 'denied');
  assert.match(denied.error, /stub_server\/probe_ping[\s\S]*nobody can confirm/);
  const step = { step_index: 7, step_type: 'tool', tool_name: 'run_command', state: 'ERROR', tool_info: { parameters: { CommandLine: 'git status --short' }, error: { message: 'permission check failed for unsandboxed "git status --short": user denied permission to run command' } } };
  const command = parse('antigravity', [{ event: 'step_update', step_update: step }, { event: 'result', result: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] } }]);
  assert.equal(command.error_code, 'denied');
  assert.match(command.error, /run_command git status --short/);
  assert.equal(command.events[0].summary, 'run_command git status --short');
  const answered = parse('antigravity', [{ event: 'result', result: { status: 'SUCCESS', response: 'done', denied_actions: [{ action: 'command' }] } }]);
  assert.equal(answered.error, null);
  assert.match(answered.warnings[0], /command/);
  assert.equal(parse('antigravity', [{ event: 'result', result: { status: 'WAITING', response: 'x' } }]).error_code, 'cli_error');
  assert.equal(parse('antigravity', [], { ...OK, exitCode: 1, stderr: 'You are not signed in' }).error_code, 'auth');
});

test('parsers ignore noise and unexpected shapes', () => {
  const noise = [
    '', 'text', '[]', 'null', '{"type":"assistant"}', '{"event":"step_update"}', '{"type":"item.completed"}', '{"type":"assistant","message":{}}',
    '{"event":"result"}', '{"type":"item.completed","item":{"type":"file_change"}}',
  ];
  for (const target of Object.keys(ADAPTERS)) assert.ok(parse(target, noise).error, target);
});

test('steps in plain words: what a command or a tool does', () => {
  const act = (command) => Object.values(commandAct(command)).filter(Boolean).join(' ');
  assert.equal(act(`/bin/zsh -lc "sed -n '137,333p' internal/guard/guard.go"`), 'read guard.go');
  assert.equal(act("/bin/zsh -lc 'cat na-proverku/PRIEMKA-0.3.4.md b.go'"), 'read PRIEMKA-0.3.4.md');
  assert.equal(act('rg -n "func .*Step" internal'), 'search');
  assert.equal(act('export GOCACHE=/tmp/x; go test -race ./... | tail -5'), 'test');
  assert.equal(act('node --test scripts/test-panel.mjs'), 'test');
  assert.equal(act('CGO_ENABLED=0 go build -o /dev/null ./cmd'), 'build');
  assert.equal(act('git diff --stat; git status --short'), 'diff');
  assert.equal(act('mkdir -p out'), 'run');
  assert.deepEqual(toolAct('write_file', { Path: '/work/src/a.js' }), { act: 'edit', on: 'a.js' });
  assert.deepEqual(toolAct('run_command', { CommandLine: 'npm test' }), { act: 'test', on: null });
  assert.equal(toolAct('wait', { cell_id: 1 }).act, 'wait');
  assert.deepEqual(toolAct(undefined, null), { act: 'tool', on: null });
});

test('remarks of the agent are shown, its answer is not repeated among them', () => {
  assert.deepEqual(parse('codex', 'codex-write').remarks, ['Проверю файлы и запишу результат.']);
  assert.deepEqual(parse('claude', 'claude-write').remarks, []);
  assert.deepEqual(parse('antigravity', 'agy-write').remarks, []);
  const text = (id, ...content) => ({ type: 'assistant', message: { id, content } });
  const read = { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.js' } };
  assert.deepEqual(parse('claude', [text('m1', { type: 'text', text: 'Сначала прочитаю a.js.' }), text('m2', read), text('m3', { type: 'text', text: 'Готово' })]).remarks, ['Сначала прочитаю a.js.']);
});
