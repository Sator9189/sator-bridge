#!/usr/bin/env node
// Stands in for claude, codex and agy in the setup tests. The name of the symlink picks the role.
// Copies the behaviour seen with the real programs, including the refusal of Claude to overwrite an entry.
import fs from 'node:fs';
import path from 'node:path';

const role = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const home = process.env.HOME;
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
const line = args.join(' ');

if (line === '--version') console.log(`${role} 1.0.0`);
else if (role === 'claude' && line === 'auth status --json') console.log(JSON.stringify({ loggedIn: true, subscriptionType: 'pro' }));
else if (role === 'codex' && line === 'login status') fail('Not logged in');
else if (role === 'codex' && args[0] === 'sandbox') console.log('plain-ok\nfinished');
else if (role === 'codex' && args[1] === 'get') {
  const text = fs.existsSync(`${home}/.codex/config.toml`) ? fs.readFileSync(`${home}/.codex/config.toml`, 'utf8') : '';
  const lines = text.split('\n');
  const start = lines.indexOf('[mcp_servers.sator_bridge]');
  if (start === -1) fail("Error: No MCP server named 'sator_bridge' found.");
  const values = {};
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith('[')) break;
    const m = /^(\w+) = (.*)$/.exec(l);
    if (m) values[m[1]] = m[1] === 'env' ? JSON.parse(m[2].replaceAll('" = "', '": "')) : JSON.parse(m[2]);
  }
  console.log(JSON.stringify({
    enabled: values.enabled ?? true,
    transport: { command: values.command, args: values.args, env: values.env ?? null, env_vars: values.env_vars ?? [] },
    tool_timeout_sec: values.tool_timeout_sec ?? null,
  }));
} else if (role !== 'codex' && args[0] === 'mcp') {
  const file = role === 'claude' ? `${home}/.claude.json` : `${home}/.gemini/config/mcp_config.json`;
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  data.mcpServers ??= {};
  if (process.env.FAKE_BROKEN === role) fail('disk is full');
  if (args[1] === 'remove') {
    if (!data.mcpServers['sator-bridge']) fail('not found');
    delete data.mcpServers['sator-bridge'];
  } else {
    if (role === 'claude' && data.mcpServers['sator-bridge']) fail('MCP server sator-bridge already exists in user config');
    const split = args.indexOf('--');
    const env = {};
    args.slice(0, split).forEach((a, i) => {
      if (a !== '-e' && a !== '--env') return;
      const [k, ...v] = args[i + 1].split('=');
      env[k] = v.join('=');
    });
    data.mcpServers['sator-bridge'] = { command: args[split + 1], args: args.slice(split + 2), env };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
} else fail(`unexpected: ${role} ${line}`);
