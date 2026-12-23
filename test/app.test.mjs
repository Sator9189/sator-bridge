import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, infoPlist, installDashboard } from '../src/app.mjs';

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

test('app: the settings of the bundle are escaped, another program is not overwritten', async (t) => {
  assert.match(infoPlist({ home: '/a&b<c', lang: 'ru' }), /<string>\/a&amp;b&lt;c<\/string>/);
  await assert.rejects(buildApp({ home: '/x', lang: 'xx' }), /--lang|macOS only/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sator app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'Sator Bridge.app'));
  await assert.rejects(buildApp({ home: path.join(dir, 'home'), dir }), /another program|macOS only|compiler is missing/);
  assert.equal(fs.existsSync(path.join(dir, 'home')), false);
});
