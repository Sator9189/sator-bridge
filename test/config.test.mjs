import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bridgeHome, ConfigError, DEFAULTS, findBinary, loadConfig } from '../src/config.mjs';

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator bridge тест-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function executable(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  return file;
}

const writeConfig = (home, value) => fs.writeFileSync(
  path.join(home, 'config.json'), typeof value === 'string' ? value : JSON.stringify(value),
);

test('bridge home: default, override and ~', () => {
  assert.equal(bridgeHome({ HOME: '/h' }), '/h/.sator-bridge');
  assert.equal(bridgeHome({ HOME: '/h', SATOR_BRIDGE_HOME: '/x/y' }), '/x/y');
  assert.equal(bridgeHome({ HOME: '/h', SATOR_BRIDGE_HOME: '~/z' }), '/h/z');
  assert.throws(() => bridgeHome({ HOME: '/h', SATOR_BRIDGE_HOME: 'data' }), ConfigError);
});

test('config: defaults without a file', (t) => {
  const config = loadConfig({ home: tempDir(t) });
  for (const [key, value] of Object.entries(DEFAULTS)) assert.equal(config[key], value);
  assert.deepEqual(config.targets.claude, { enabled: true, bin: null, allowApiKey: false });
  assert.deepEqual(config.warnings, []);
});

test('config: overrides are merged, unknown keys only warn', (t) => {
  const home = tempDir(t);
  writeConfig(home, { maxStoredRuns: 10, typo: 1, targets: { codex: { enabled: false, bin: '~/c', x: 1 }, kimi: {} } });
  const config = loadConfig({ home, env: { HOME: '/h' } });
  assert.equal(config.maxStoredRuns, 10);
  assert.equal(config.maxConcurrentRuns, DEFAULTS.maxConcurrentRuns);
  assert.deepEqual(config.targets.codex, { enabled: false, bin: '/h/c', allowApiKey: false });
  assert.equal(config.warnings.length, 3);
});

test('config: a lower maximum also lowers the untouched default timeout', (t) => {
  const home = tempDir(t);
  writeConfig(home, { maxTimeoutSec: 600 });
  assert.equal(loadConfig({ home }).defaultTimeoutSec, 600);
});

test('config: bad values are rejected with the file name', (t) => {
  const home = tempDir(t);
  const bad = [
    '{', '[]', { maxStoredRuns: 0 }, { maxStoredRuns: '5' }, { defaultWaitSec: 46 }, { defaultTimeoutSec: 1.5 },
    { defaultTimeoutSec: 900, maxTimeoutSec: 60 }, { targets: [] }, { targets: { codex: true } },
    { targets: { codex: { enabled: 'no' } } }, { targets: { codex: { bin: 'codex' } } },
  ];
  for (const value of bad) {
    writeConfig(home, value);
    assert.throws(() => loadConfig({ home }), (e) => e instanceof ConfigError && e.message.includes('config.json'), JSON.stringify(value));
  }
});

test('binary: PATH wins over fallback directories, symlinks are kept', (t) => {
  const dir = tempDir(t);
  const real = executable(path.join(dir, 'Cellar', '1.0', 'claude'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.symlinkSync(real, path.join(dir, 'bin', 'claude'));
  executable(path.join(dir, 'fallback', 'claude'));
  const dirs = [path.join(dir, 'fallback')];
  assert.equal(findBinary('claude', { env: { PATH: path.join(dir, 'bin') }, dirs }).path, path.join(dir, 'bin', 'claude'));
  assert.equal(findBinary('claude', { env: { PATH: '' }, dirs }).path, path.join(dir, 'fallback', 'claude'));
});

test('binary: missing, non-executable and directory candidates', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'agy'), 'x', { mode: 0o644 });
  fs.mkdirSync(path.join(dir, 'claude'));
  for (const target of ['antigravity', 'claude']) {
    const result = findBinary(target, { env: { PATH: dir }, dirs: [], extra: [] });
    assert.equal(result.found, false);
    assert.match(result.reason, /was not found/);
  }
  assert.throws(() => findBinary('kimi'), ConfigError);
});

test('binary: a Codex build without its helper is skipped, or used with a warning', (t) => {
  const dir = tempDir(t);
  executable(path.join(dir, 'broken', 'codex'));
  const good = executable(path.join(dir, 'app', 'codex'));
  executable(path.join(dir, 'app', 'codex-code-mode-host'));
  const env = { PATH: path.join(dir, 'broken') };
  const picked = findBinary('codex', { env, dirs: [], extra: [good] });
  assert.equal(picked.path, good);
  assert.equal(picked.warning, null);
  const only = findBinary('codex', { env, dirs: [], extra: [] });
  assert.equal(only.found, true);
  assert.match(only.warning, /codex-code-mode-host/);
});

test('binary: the npm launcher of Codex gives no false warning', (t) => {
  const dir = tempDir(t);
  const launcher = executable(path.join(dir, 'pkg', 'bin', 'codex.js'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.symlinkSync(launcher, path.join(dir, 'bin', 'codex'));
  const result = findBinary('codex', { env: { PATH: path.join(dir, 'bin') }, dirs: [], extra: [] });
  assert.equal(result.path, path.join(dir, 'bin', 'codex'));
  assert.equal(result.warning, null);
});

test('binary: config override is used and never silently replaced', (t) => {
  const dir = tempDir(t);
  const custom = executable(path.join(dir, 'custom', 'my-agy'));
  executable(path.join(dir, 'bin', 'agy'));
  const env = { PATH: path.join(dir, 'bin') };
  assert.equal(findBinary('antigravity', { env, config: { targets: { antigravity: { bin: custom } } } }).path, custom);
  const gone = findBinary('antigravity', { env, config: { targets: { antigravity: { bin: path.join(dir, 'gone') } } } });
  assert.equal(gone.found, false);
  assert.match(gone.reason, /gone/);
});
