import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  acquireWriteLock, assertNotNested, assertTarget, childEnv, findWriter, projectRoot, redactSecrets, resolveCwd,
} from '../src/guards.mjs';
import { snapshot } from '../src/git.mjs';
import { processTable } from '../src/process.mjs';

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator guards тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const mkdir = (...parts) => {
  const dir = path.join(...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const code = (value) => (err) => err.code === value;

test('loops: the marker and the process chain both stop a nested call', () => {
  const chain = (command) => new Map([
    [50, { ppid: 40, command: 'node server.mjs' }], [40, { ppid: 30, command: 'codex exec' }], [30, { ppid: 1, command }],
  ]);
  const worker = '/opt/node /x y/bin/sator-bridge.mjs worker 20261223-101010-abcdef';
  assert.throws(() => assertNotNested({ env: { SATOR_BRIDGE_DEPTH: '1' }, table: null }), code('nested'));
  assert.throws(() => assertNotNested({ env: {}, table: chain(worker), pid: 50 }), code('nested'));
  assertNotNested({ env: {}, table: chain('node /x/bin/sator-bridge.mjs mcp'), pid: 50 });
  assertNotNested({ env: { SATOR_BRIDGE_DEPTH: '0' }, table: null });
  assertNotNested({ env: {}, table: new Map([[5, { ppid: 6, command: 'a' }], [6, { ppid: 5, command: 'b' }]]), pid: 5 });
});

test('loops: a real process below a worker is recognised without the marker', async (t) => {
  const dir = tempDir(t);
  const script = path.join(dir, 'sator-bridge.mjs');
  fs.writeFileSync(script, `
    import { spawn } from 'node:child_process';
    const c = spawn('/bin/sh', ['-c', '/bin/sleep 30 & echo $!; wait'], { stdio: ['ignore', 'inherit', 'ignore'] });
    process.on('SIGTERM', () => { c.kill(); process.exit(); });`);
  const child = spawn(process.execPath, [script, 'worker', '20261223-101010-abcdef'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = Number(String((await once(child.stdout, 'data'))[0]).trim());
  t.after(() => {
    for (const p of [pid, child.pid]) {
      try {
        process.kill(p);
      } catch { /* gone */ }
    }
  });
  assert.throws(() => assertNotNested({ env: {}, pid }), code('nested'));
  assertNotNested({ env: {} });
  assert.equal(processTable().get(process.pid).ppid, process.ppid);
});

test('targets: self calls and unknown names are refused', () => {
  assertTarget('claude', 'codex');
  assert.throws(() => assertTarget('codex', 'codex'), code('self_call'));
  assert.throws(() => assertTarget('claude', 'kimi'), code('bad_target'));
});

test('environment: paid keys and session variables are removed', () => {
  const env = {
    HOME: '/h', PATH: '/x:/usr/bin', LANG: 'en', ANTHROPIC_API_KEY: '1', ANTHROPIC_BASE_URL: '1', OPENAI_API_KEY: '1', GEMINI_API_KEY: '1',
    CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: '1', CLAUDE_CONFIG_DIR: '/c', CODEX_HOME: '/d', CODEX_THREAD_ID: '1', SATOR_BRIDGE_HOME: '/b',
  };
  const result = childEnv({ env, caller: 'codex', target: 'claude' });
  assert.deepEqual(Object.keys(result).sort(), ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'HOME', 'LANG', 'PATH', 'SATOR_BRIDGE_CALLER', 'SATOR_BRIDGE_DEPTH']);
  assert.equal(result.SATOR_BRIDGE_DEPTH, '1');
  assert.ok(result.PATH.startsWith('/x:/usr/bin:/h/.local/bin:'));
  const allowed = childEnv({ env, caller: 'codex', target: 'claude', allowApiKey: true });
  assert.equal(allowed.ANTHROPIC_API_KEY, '1');
  assert.equal(allowed.OPENAI_API_KEY, undefined);
});

test('cwd: must exist, is resolved, dangerous roots are refused for writing', (t) => {
  const home = tempDir(t);
  const env = { HOME: home };
  const project = mkdir(home, 'Documents', 'Мой проект');
  const link = path.join(home, 'link');
  fs.symlinkSync(project, link);
  fs.writeFileSync(path.join(home, 'file'), '');
  mkdir(home, '.ssh', 'x');
  mkdir(home, '.codex', 'worktrees', 'a');
  mkdir(home, '.sator-bridge', 'runs');
  assert.equal(resolveCwd(link, 'write', { env }), project);
  for (const bad of ['relative', '', null, path.join(home, 'missing'), path.join(home, 'file'), '/tmp\0x']) {
    assert.throws(() => resolveCwd(bad, 'read', { env }), code('bad_cwd'), String(bad));
  }
  const options = { env, bridgeDir: path.join(home, '.sator-bridge') };
  const service = [
    'Library/LaunchAgents', '.claude/skills/x', '.claude/hooks', '.gemini/config', '.agents/skills', '.codex/skills', '.aws', '.gnupg', '.config/gh',
  ].map((dir) => mkdir(home, dir));
  const places = [
    '.codex/worktrees/a', '.gemini/antigravity/scratch/a', 'Library/Mobile Documents/com~apple~CloudDocs/a', 'Library/CloudStorage/Disk/a', '.config/nvim',
  ].map((dir) => mkdir(home, dir));
  const refused = [
    ...service, path.join(home, '.codex/worktrees'), path.join(home, 'Library/CloudStorage'),
    '/', '/etc', '/usr/bin', '/tmp', home, path.dirname(home), path.join(home, 'Documents'), path.join(home, '.codex'),
    path.join(home, '.ssh', 'x'), path.join(home, '.sator-bridge', 'runs'),
  ];
  for (const bad of refused) assert.throws(() => resolveCwd(bad, 'write', options), code('bad_cwd'), bad);
  assert.equal(resolveCwd(home, 'read', { env }), home);
  for (const good of places) assert.equal(resolveCwd(good, 'write', options), good);
});

test('write lock: same, parent and nested folders conflict, neighbours and worktrees do not', async (t) => {
  const dir = tempDir(t);
  const locks = mkdir(dir, 'locks');
  const repo = mkdir(dir, 'repo');
  mkdir(repo, '.git');
  const nested = mkdir(repo, 'packages', 'a');
  const inner = mkdir(repo, 'inner');
  mkdir(inner, '.git');
  const worktree = mkdir(repo, '.claude', 'worktrees', 'x');
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${repo}/.git/worktrees/x\n`);
  const plain = mkdir(dir, 'repo-2');

  assert.deepEqual(projectRoot(nested), { root: repo, git: true, linked: false });
  assert.deepEqual(projectRoot(plain), { root: plain, git: false, linked: false });
  assert.equal(projectRoot(worktree).linked, true);

  const lock = await acquireWriteLock(locks, projectRoot(repo), 'job-1');
  for (const busy of [repo, nested, inner]) {
    await assert.rejects(acquireWriteLock(locks, projectRoot(busy), 'job-2'), (e) => e.code === 'busy' && e.message.includes('job-1'), busy);
  }
  (await acquireWriteLock(locks, projectRoot(plain), 'job-3')).release();
  (await acquireWriteLock(locks, projectRoot(worktree), 'job-4')).release();
  lock.release();
  const child = await acquireWriteLock(locks, projectRoot(inner), 'job-5');
  await assert.rejects(acquireWriteLock(locks, projectRoot(repo), 'job-6'), code('busy'));
  child.release();
  assert.equal(findWriter(locks, projectRoot(repo)), null);
});

test('write lock: a lock of a dead process is taken over', async (t) => {
  const dir = tempDir(t);
  const project = projectRoot(mkdir(dir, 'p'));
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { acquireWriteLock } from ${JSON.stringify(new URL('../src/guards.mjs', import.meta.url).href)};
    await acquireWriteLock(${JSON.stringify(dir)}, ${JSON.stringify(project)}, 'dead');
    process.kill(process.pid, 'SIGKILL');`], { stdio: 'inherit' });
  assert.equal((await once(child, 'exit'))[1], 'SIGKILL');
  assert.ok(fs.readdirSync(dir).some((f) => /^write-[0-9a-f]+\.lock$/.test(f)));
  (await acquireWriteLock(dir, project, 'next')).release();
});

test('secrets: known formats are masked, ordinary text is not', () => {
  // Built from parts, so that scanners do not take this file for a leak.
  const fakes = [
    ['sk-', 'ant-api03-', 'a1'.repeat(20)], ['ghp_', 'A1b2'.repeat(9)], ['github_pat_', 'A1b2'.repeat(9)], ['AIza', 'Sy1b'.repeat(9)],
    ['xoxb-', '1234567890-abc'], ['AKIA', 'ABCDEFGH12345678'], ['eyJ', 'hbGciOiJIUzI1NiJ9', '.eyJ', 'zdWIiOiIxMj', '.c2lnbmF0dXJl'],
  ].map((parts) => parts.join(''));
  for (const fake of fakes) assert.equal(redactSecrets(`key=${fake} end`), 'key=[REDACTED] end', fake.slice(0, 6));
  assert.equal(redactSecrets(`Authorization: Bearer ${'ab12'.repeat(8)}`), 'Authorization: Bearer [REDACTED]');
  const block = ['-----BEGIN RSA ', 'PRIVATE KEY-----\nMIIabc\n-----END RSA ', 'PRIVATE KEY-----'].join('');
  assert.equal(redactSecrets(`a\n${block}\nb`), 'a\n[REDACTED]\nb');
  for (const text of ['task-management-system-with-long-name', 'risk-2026-adjusted-return-on-capital', 'Bearer of good news', 'sk-learn', '']) {
    assert.equal(redactSecrets(text), text);
  }
  assert.equal(redactSecrets(null), null);
});

test('git: variables of a surrounding git hook do not redirect the bridge to another repository', async (t) => {
  const dir = tempDir(t);
  const [mine, other] = ['mine', 'other'].map((name) => mkdir(dir, name));
  for (const cwd of [mine, other]) execFileSync('git', ['init', '-q'], { cwd });
  fs.writeFileSync(path.join(mine, 'a.txt'), '');
  process.env.GIT_DIR = path.join(other, '.git');
  process.env.GIT_WORK_TREE = other;
  t.after(() => {
    delete process.env.GIT_DIR;
    delete process.env.GIT_WORK_TREE;
  });
  assert.deepEqual([...(await snapshot(mine)).files.keys()], ['a.txt']);
  const env = childEnv({ env: { GIT_DIR: 'x', GIT_WORK_TREE: 'x', GIT_AUTHOR_NAME: 'n' }, caller: 'codex', target: 'claude' });
  assert.equal(env.GIT_DIR ?? env.GIT_WORK_TREE, undefined);
  assert.equal(env.GIT_AUTHOR_NAME, 'n');
});
