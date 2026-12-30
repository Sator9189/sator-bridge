// Everything here happens in a temporary home folder. SATOR_BRIDGE_REAL_CLIS=1 repeats the main
// scenarios with the installed claude, codex and agy instead of the stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBinary } from '../src/config.mjs';
import { addToToml, doctor, probeServer, removeFromToml, setup, stableNodePath, uninstall } from '../src/setup.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-agents.mjs', import.meta.url));
const BIN = fileURLToPath(new URL('../bin/sator-bridge.mjs', import.meta.url));
const SKILL = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url));

const CODEX_CONFIG = `# my settings
model = "m" # keep

[mcp_servers.other]
command = "npx"
args = [
  "-y",
  "x",
]

[projects."/work/[a] b"]
trust_level = "trusted"
`;

function makeHome(t, { real = false } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator setup тест-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
    fs.writeFileSync(path.join(home, name), text, { mode: 0o600 });
  };
  const read = (name) => fs.readFileSync(path.join(home, name), 'utf8');
  const env = { ...process.env, HOME: home };
  for (const name of ['SATOR_BRIDGE_HOME', 'SATOR_BRIDGE_DEPTH', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR']) delete env[name];
  const targets = {};
  for (const [target, name] of [['claude', 'claude'], ['codex', 'codex'], ['antigravity', 'agy']]) {
    if (real) targets[target] = { bin: findBinary(target).path };
    else {
      fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
      fs.symlinkSync(FAKE, path.join(home, 'bin', name));
      targets[target] = { bin: path.join(home, 'bin', name) };
    }
  }
  write('.sator-bridge/config.json', JSON.stringify({ targets }));
  write('.claude.json', JSON.stringify({ numStartups: 3, mcpServers: { other: { type: 'stdio', command: 'npx', args: [], env: {} } } }));
  write('.codex/config.toml', CODEX_CONFIG);
  write('.gemini/config/mcp_config.json', JSON.stringify({ extra: 1, mcpServers: { other: { command: 'npx', args: ['-y'], env: { A: 'b' } } } }));
  const lines = [];
  return { home, env, write, read, json: (name) => JSON.parse(read(name)), options: { env, app: false, log: (l) => lines.push(l) }, output: () => lines.splice(0).join('\n') };
}

const rowsByName = async (options) => Object.fromEntries((await doctor(options)).map((r) => [r.name, r]));

for (const real of process.env.SATOR_BRIDGE_REAL_CLIS ? [false, true] : [false]) {
  const label = real ? 'setup with the real programs' : 'setup';

  test(`${label}: connects all agents, repeats without changes, uninstall restores everything`, async (t) => {
    const h = makeHome(t, { real });
    assert.equal(await setup({ ...h.options, dryRun: true }), true);
    assert.match(h.output(), /\+ \[mcp_servers\.sator_bridge\]/);
    assert.equal(h.read('.codex/config.toml'), CODEX_CONFIG);
    assert.equal(h.json('.claude.json').mcpServers['sator-bridge'], undefined);
    assert.equal(fs.existsSync(path.join(h.home, '.agents')), false);
    assert.equal(fs.existsSync(path.join(h.home, '.sator-bridge/backups')), false);

    assert.equal(await setup(h.options), true, h.output());
    h.output();
    const claude = h.json('.claude.json');
    const agy = h.json('.gemini/config/mcp_config.json');
    assert.deepEqual(claude.mcpServers['sator-bridge'].args, [BIN, 'mcp', '--caller', 'claude']);
    assert.deepEqual(agy.mcpServers['sator-bridge'].args, [BIN, 'mcp', '--caller', 'antigravity']);
    assert.equal(claude.mcpServers.other.command, 'npx');
    assert.equal(claude.numStartups, 3);
    assert.deepEqual(agy.mcpServers.other, { command: 'npx', args: ['-y'], env: { A: 'b' } });
    const toml = h.read('.codex/config.toml');
    assert.ok(toml.startsWith(CODEX_CONFIG), toml);
    assert.match(toml, /env_vars = \["SATOR_BRIDGE_DEPTH"\]\ntool_timeout_sec = 120\n$/);
    assert.equal(fs.statSync(path.join(h.home, '.codex/config.toml')).mode & 0o777, 0o600);
    assert.equal(h.read('.claude/skills/sator-bridge/SKILL.md'), fs.readFileSync(SKILL, 'utf8'));
    assert.ok(fs.lstatSync(path.join(h.home, '.claude/skills/sator-bridge')).isSymbolicLink());

    const [stamp] = fs.readdirSync(path.join(h.home, '.sator-bridge/backups'));
    const saved = path.join('.sator-bridge/backups', stamp);
    assert.deepEqual(fs.readdirSync(path.join(h.home, saved)).sort(), ['.claude.json', 'config.toml', 'mcp_config.json']);
    assert.equal(h.read(path.join(saved, 'config.toml')), CODEX_CONFIG);
    assert.equal(fs.statSync(path.join(h.home, saved, '.claude.json')).mode & 0o777, 0o600);

    const rows = await rowsByName({ env: h.env });
    for (const name of ['Claude Code bridge', 'Codex bridge', 'Antigravity bridge', 'Skill', 'Data folder']) assert.equal(rows[name].level, 'ok', JSON.stringify(rows[name]));

    assert.equal(await setup(h.options), true);
    assert.equal(h.output().match(/already connected/g).length, 3);
    assert.equal(fs.readdirSync(path.join(h.home, '.sator-bridge/backups')).length, 1, 'no needless backup');

    fs.mkdirSync(path.join(h.home, '.gemini/antigravity-cli/mcp/sator-bridge'), { recursive: true });
    fs.mkdirSync(path.join(h.home, '.gemini/antigravity-cli/mcp/other'), { recursive: true });
    assert.equal(await uninstall({ ...h.options, dryRun: true }), true);
    assert.equal(h.read('.codex/config.toml'), toml);
    assert.equal(await uninstall(h.options), true, h.output());
    assert.equal(h.read('.codex/config.toml'), CODEX_CONFIG);
    assert.deepEqual(Object.keys(h.json('.claude.json').mcpServers), ['other']);
    assert.deepEqual(h.json('.gemini/config/mcp_config.json'), { extra: 1, mcpServers: { other: { command: 'npx', args: ['-y'], env: { A: 'b' } } } });
    assert.deepEqual(fs.readdirSync(path.join(h.home, '.gemini/antigravity-cli/mcp')), ['other']);
    assert.equal(fs.existsSync(path.join(h.home, '.agents/skills/sator-bridge')), false);
    assert.equal(fs.lstatSync(path.join(h.home, '.claude/skills/sator-bridge'), { throwIfNoEntry: false }), undefined);
    assert.ok(fs.existsSync(path.join(h.home, '.sator-bridge/config.json')));
    assert.equal(await uninstall(h.options), true, 'a second time does no harm');
  });

  test(`${label}: an old entry is updated and keeps what the user added`, async (t) => {
    const h = makeHome(t, { real });
    h.write('.codex/config.toml', `[mcp_servers.sator_bridge]
command = "/old/node" # note
args = [
  "old",
]
enabled = false
tool_timeout_sec = 600
default_tools_approval_mode = "approve"

[mcp_servers.sator_bridge.tools.check_task]
approval_mode = "approve"

${CODEX_CONFIG.replace('# my settings\nmodel = "m" # keep\n\n', '')}`);
    if (!real) h.write('.codex/config.toml', h.read('.codex/config.toml').replace('[\n  "old",\n]', '["old"]').replace(' # note', '').replace('default_tools_approval_mode = "approve"', '# mine'));
    h.write('.claude.json', JSON.stringify({ mcpServers: { 'sator-bridge': { command: '/old/node', args: ['x'], env: { MINE: '1' } } } }));
    const env = { ...h.env, SATOR_BRIDGE_HOME: path.join(h.home, '.sator-bridge') };
    assert.equal(await setup({ ...h.options, env }), true, h.output());
    const toml = h.read('.codex/config.toml');
    assert.equal(toml.match(/\[mcp_servers\.sator_bridge\]/g).length, 1);
    assert.doesNotMatch(toml, /"\/?old|enabled/);
    assert.match(toml, /tool_timeout_sec = 600/);
    assert.match(toml, real ? /default_tools_approval_mode = "approve"/ : /# mine/);
    assert.match(toml, /tools\.check_task\]\napproval_mode = "approve"/);
    assert.match(toml, /\[mcp_servers\.other\]/);
    assert.ok(toml.includes(`env = { "SATOR_BRIDGE_HOME" = ${JSON.stringify(env.SATOR_BRIDGE_HOME)} }`));
    assert.deepEqual(h.json('.claude.json').mcpServers['sator-bridge'].env, { MINE: '1', SATOR_BRIDGE_HOME: env.SATOR_BRIDGE_HOME });
    assert.equal(h.json('.gemini/config/mcp_config.json').mcpServers['sator-bridge'].env.SATOR_BRIDGE_HOME, env.SATOR_BRIDGE_HOME);
  });
}

test('setup: one failing agent does not stop the others, --only touches nobody else', async (t) => {
  const h = makeHome(t);
  assert.equal(await setup({ ...h.options, env: { ...h.env, FAKE_BROKEN: 'claude' } }), false);
  assert.match(h.output(), /Claude Code: FAILED.*disk is full/);
  assert.ok(h.json('.gemini/config/mcp_config.json').mcpServers['sator-bridge']);

  const one = makeHome(t);
  assert.equal(await setup({ ...one.options, only: ['codex'] }), true);
  assert.equal(one.json('.claude.json').mcpServers['sator-bridge'], undefined);
  assert.match(one.read('.codex/config.toml'), /sator_bridge/);
  assert.equal(fs.existsSync(path.join(one.home, '.claude/skills')), false);
  await assert.rejects(setup({ ...one.options, only: ['kimi'] }), /Unknown agent/);
});

test('setup: a change that Codex does not accept is taken back', async (t) => {
  const h = makeHome(t);
  // The stand-in finds only a plain header, so this file looks as if the change had no effect.
  const odd = '[ mcp_servers . sator_bridge ]\ncommand = "/old"\n';
  h.write('.codex/config.toml', odd);
  const stubborn = path.join(h.home, 'codex-stubborn');
  fs.writeFileSync(stubborn, '#!/bin/sh\necho "Error: No MCP server named \'sator_bridge\' found." >&2\nexit 1\n', { mode: 0o755 });
  h.write('.sator-bridge/config.json', JSON.stringify({ targets: { codex: { bin: stubborn } } }));
  assert.equal(await setup({ ...h.options, only: ['codex'] }), false);
  assert.match(h.output(), /were put back/);
  assert.equal(h.read('.codex/config.toml'), odd);
});

test('setup: skills of the user are not touched', async (t) => {
  const h = makeHome(t);
  h.write('.agents/skills/sator-bridge/SKILL.md', '---\nname: something-else\n---\n');
  h.write('.claude/skills/sator-bridge/SKILL.md', 'mine');
  assert.equal(await setup(h.options), false);
  await uninstall(h.options);
  assert.equal(h.read('.agents/skills/sator-bridge/SKILL.md'), '---\nname: something-else\n---\n');
  assert.equal(h.read('.claude/skills/sator-bridge/SKILL.md'), 'mine');
});

test('setup: a symlinked config stays a symlink', async (t) => {
  const h = makeHome(t);
  h.write('dotfiles/codex.toml', CODEX_CONFIG);
  fs.rmSync(path.join(h.home, '.codex/config.toml'));
  fs.symlinkSync('../dotfiles/codex.toml', path.join(h.home, '.codex/config.toml'));
  assert.equal(await setup({ ...h.options, only: ['codex'] }), true);
  assert.ok(fs.lstatSync(path.join(h.home, '.codex/config.toml')).isSymbolicLink());
  assert.match(h.read('dotfiles/codex.toml'), /sator_bridge/);
});

test('config.toml: add and remove return the same text', () => {
  const entry = { command: '/n', args: ['a "b"', 'я'], env: {}, envVars: ['V'], timeoutSec: 120 };
  for (const text of [CODEX_CONFIG, '', 'a = 1\n', 'x = [\n  [1],\n]\n\n[t]\ny = """\ntext\n"""\n']) {
    assert.equal(removeFromToml(addToToml(text, entry)), text);
    assert.equal(removeFromToml(text), text);
  }
  const twice = addToToml(addToToml(CODEX_CONFIG, entry), entry);
  assert.equal(twice, addToToml(CODEX_CONFIG, entry));
  const middle = `a = 1\n\n[mcp_servers.sator_bridge]\ncommand = "x"\n\n[mcp_servers.sator_bridge.env]\nK = "v"\n\n[z]\nb = 2\n`;
  assert.equal(removeFromToml(middle), 'a = 1\n\n[z]\nb = 2\n');
  assert.equal(removeFromToml(addToToml(middle, entry)), 'a = 1\n\n[z]\nb = 2\n');
});

test('config.toml: brackets in names and strings of several lines do not hide where a section ends', () => {
  const entry = { command: '/n', args: [], env: {}, envVars: ['V'], timeoutSec: 120 };
  const before = 'note = """\nuse [ here\n[mcp_servers.sator_bridge]\nsay \\""" and go on\n"""\nraw = \'\'\'\n{ "\n\'\'\'\n';
  const after = '\n[projects."/work/[2026] site"]\ntrust_level = "trusted"\n\n[projects.\'/work/[slug]\'] # x\nb = 1\n';
  const whole = addToToml(before, entry) + after;
  assert.equal(removeFromToml(whole), before + after);
  assert.equal(addToToml(whole, entry), whole);
  assert.equal(removeFromToml(before), before);
});

test('uninstall --only: the link goes with Claude Code, the skill with the last agent', async (t) => {
  const h = makeHome(t);
  await setup(h.options);
  const link = () => fs.lstatSync(path.join(h.home, '.claude/skills/sator-bridge'), { throwIfNoEntry: false });
  const skill = path.join(h.home, '.agents/skills/sator-bridge/SKILL.md');
  await uninstall({ ...h.options, only: ['codex'] });
  assert.ok(link());
  await uninstall({ ...h.options, only: ['claude'], dryRun: true });
  assert.ok(link());
  await uninstall({ ...h.options, only: ['claude'] });
  assert.equal(link(), undefined);
  assert.ok(fs.existsSync(skill), 'Antigravity still uses it');
  await uninstall({ ...h.options, only: ['antigravity'] });
  assert.equal(fs.existsSync(skill), false);
});

test('setup and uninstall: manages the Mac app cleanly with --dry-run, --only and missing Swift', async (t) => {
  const h = makeHome(t);
  const bundle = path.join(h.home, 'Applications', 'SATOR BRIDGE.app');
  const fakeBuild = async ({ home, dir, lang, node }) => {
    const { infoPlist } = await import('../src/app.mjs');
    fs.mkdirSync(path.join(dir, 'SATOR BRIDGE.app/Contents/MacOS'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'SATOR BRIDGE.app/Contents/Info.plist'), infoPlist({ home, lang, node }));
    const bin = path.join(dir, 'SATOR BRIDGE.app/Contents/MacOS/dashboard');
    fs.writeFileSync(bin, 'bin');
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(bin, future, future);
    return path.join(dir, 'SATOR BRIDGE.app');
  };

  assert.equal(await setup({ ...h.options, app: true, findCompiler: async () => null, build: fakeBuild }), true);
  assert.match(h.output(), /Swift compiler not found[\s\S]*sator-bridge dashboard/);
  assert.equal(fs.existsSync(bundle), false);

  assert.equal(await setup({ ...h.options, app: true, dryRun: true, findCompiler: async () => '/usr/bin/swiftc', build: fakeBuild }), true);
  assert.match(h.output(), /Mac app: would be built/);
  assert.equal(fs.existsSync(bundle), false);

  assert.equal(await setup({ ...h.options, app: true, findCompiler: async () => '/usr/bin/swiftc', build: fakeBuild }), true);
  assert.match(h.output(), /Mac app: .*SATOR BRIDGE\.app/);
  assert.equal(fs.existsSync(bundle), true);

  assert.equal(await setup({ ...h.options, app: true, findCompiler: async () => '/usr/bin/swiftc', build: fakeBuild }), true);
  assert.match(h.output(), /Mac app: up to date/);

  await uninstall({ ...h.options, only: ['codex'] });
  assert.equal(fs.existsSync(bundle), true, 'other agents still use the app');

  await uninstall({ ...h.options, dryRun: true });
  assert.match(h.output(), /Mac app: would be removed/);
  assert.equal(fs.existsSync(bundle), true);

  await uninstall(h.options);
  assert.equal(fs.existsSync(bundle), false);
});

test('doctor: an old copy of the page is noticed, --live leaves no trace in the history', async (t) => {
  const h = makeHome(t);
  await setup(h.options);
  assert.equal((await rowsByName({ env: h.env })).Dashboard.level, 'ok');
  h.write('.sator-bridge/app.js', '// old');
  const list = () => fs.readdirSync(path.join(h.home, '.sator-bridge')).sort();
  const before = list();
  const rows = await rowsByName({ env: h.env, live: true });
  assert.equal(rows.Dashboard.level, 'warn');
  assert.ok(rows['Claude Code live']);
  assert.deepEqual(list(), before);
});

test('doctor: tells the state of every agent and changes nothing', async (t) => {
  const h = makeHome(t);
  const rows = await rowsByName({ env: h.env });
  assert.equal(rows['Claude Code login'].text, 'signed in, plan pro');
  assert.equal(rows['Codex login'].level, 'fail');
  assert.equal(rows['Codex secrets'].level, 'ok');
  assert.match(rows['Antigravity bridge'].text, /not connected/);
  assert.deepEqual(fs.readdirSync(path.join(h.home, '.sator-bridge')), ['config.json']);

  h.write('.claude.json', JSON.stringify({ mcpServers: { 'sator-bridge': { command: process.execPath, args: ['/gone.mjs'] } } }));
  h.write('.gemini/config/mcp_config.json', '{broken');
  fs.chmodSync(path.join(h.home, '.sator-bridge'), 0o755);
  const bad = await rowsByName({ env: h.env });
  assert.match(bad['Claude Code bridge'].text, /does not start/);
  assert.match(bad['Antigravity bridge'].text, /not valid JSON/);
  assert.equal(bad['Data folder'].level, 'warn');

  const out = spawnSync(process.execPath, [BIN, 'doctor'], { env: h.env, encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /FAIL {2}Codex login/);
});

test('setup: is refused inside a delegated task', (t) => {
  const h = makeHome(t);
  const out = spawnSync(process.execPath, [BIN, 'setup'], { env: { ...h.env, SATOR_BRIDGE_DEPTH: '1' }, encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /cannot delegate further|itself called/);
  assert.equal(h.read('.codex/config.toml'), CODEX_CONFIG);
});

test('setup helpers: the path of Node survives an upgrade, a dead server is noticed', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator node-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const real = path.join(dir, 'Cellar/node@22/22.1.0/bin/node');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '');
  assert.equal(stableNodePath({ env: { PATH: '' }, execPath: real }), real);
  fs.mkdirSync(path.join(dir, 'opt'));
  fs.symlinkSync('../Cellar/node@22/22.1.0', path.join(dir, 'opt/node@22'));
  assert.equal(stableNodePath({ env: { PATH: path.dirname(real) }, execPath: real }), path.join(dir, 'opt/node@22/bin/node'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.symlinkSync(real, path.join(dir, 'bin/node'));
  assert.equal(stableNodePath({ env: { PATH: `/nope:${dir}/bin` }, execPath: real }), path.join(dir, 'bin/node'));

  assert.equal(await probeServer({ command: process.execPath, args: [BIN, 'mcp'], env: {} }, process.env), null);
  assert.match(await probeServer({ command: '/no/such', args: [], env: {} }, process.env), /ENOENT/);
  assert.match(await probeServer({ command: '/bin/sleep', args: ['300'], env: {} }, process.env, 200), /in time/);
});

test('skill: the header is plain YAML that every agent can read', () => {
  const lines = fs.readFileSync(SKILL, 'utf8').split('\n');
  assert.ok(lines.length <= 80);
  assert.equal(lines[0], '---');
  const header = lines.slice(1, lines.indexOf('---', 1));
  assert.deepEqual(header.map((l) => l.split(':')[0]), ['name', 'description']);
  assert.equal(header[0], 'name: sator-bridge');
  const description = JSON.parse(header[1].slice('description: '.length)); // quoted, so colons inside are safe
  assert.ok(description.length <= 1024);
});
