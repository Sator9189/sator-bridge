import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, infoPlist, installDashboard } from '../src/app.mjs';
import { Store } from '../src/store.mjs';

const page = (name) => fs.readFileSync(new URL(`../dashboard/${name}`, import.meta.url), 'utf8');

test('dashboard: the page is copied next to the data and private', (t) => {
  const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sator app тест-')), 'home');
  t.after(() => fs.rmSync(path.dirname(home), { recursive: true, force: true }));
  assert.equal(installDashboard(home), path.join(home, 'dashboard.html'));
  installDashboard(home);
  assert.deepEqual(fs.readdirSync(home).sort(), ['app.js', 'dashboard.html', 'styles.css']);
  assert.equal(fs.statSync(path.join(home, 'app.js')).mode & 0o777, 0o600);
});

test('dashboard: works offline and never turns text of a model into HTML', () => {
  for (const name of ['index.html', 'app.js', 'styles.css']) {
    assert.doesNotMatch(page(name).replaceAll('http://www.w3.org/2000/svg', ''), /https?:|@import/, name);
  }
  assert.doesNotMatch(page('app.js'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b/);
  assert.match(page('index.html'), /default-src 'none'/);
});

test('dashboard: every known failure is explained in both languages', () => {
  const codes = [...page('app.js').matchAll(/why: \{([\s\S]*?)\n      \}/g)].map(([, block]) => [...block.matchAll(/(\w+): '/g)].map((m) => m[1]).sort());
  assert.equal(codes.length, 2);
  assert.ok(codes[0].length >= 11);
  assert.deepEqual(codes[0], codes[1]);
});

test('app: the settings of the bundle are escaped, another program is not overwritten', async (t) => {
  assert.match(infoPlist({ home: '/a&b<c', lang: 'ru' }), /<string>\/a&amp;b&lt;c<\/string>/);
  const plist = infoPlist({ home: '/h', lang: 'en', node: '/n/node' });
  assert.match(plist, /<key>BridgeNode<\/key><string>\/n\/node</);
  assert.ok(fs.existsSync(/<key>BridgeScript<\/key><string>([^<]+)</.exec(plist)[1]), 'the button Stop needs the bridge');
  await assert.rejects(buildApp({ home: '/x', lang: 'xx' }), /--lang|macOS only/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sator app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'SATOR BRIDGE.app'));
  await assert.rejects(buildApp({ home: path.join(dir, 'home'), dir }), /another program|macOS only|compiler is missing/);
  assert.equal(fs.existsSync(path.join(dir, 'home')), false);
});

test('app: state.js keeps the shape that the Mac app takes apart without running it', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sator app-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  await new Store({ home }).createRun({ caller: 'claude', target: 'codex', cwd: '/x', prompt: 'JSON.parse(")") </script>' });
  const text = fs.readFileSync(path.join(home, 'state.js'), 'utf8');
  const inner = JSON.parse(text.slice(text.indexOf('JSON.parse(') + 11, text.lastIndexOf(')')));
  const [run] = JSON.parse(inner).active;
  for (const key of ['job_id', 'target', 'status', 'prompt_preview', 'finished_at', 'duration_ms']) assert.ok(key in run, key);
});
