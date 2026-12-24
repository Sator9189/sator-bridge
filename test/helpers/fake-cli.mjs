#!/usr/bin/env node
// Stands in for a real CLI. FAKE_SCENARIO picks the behaviour, FAKE_LOG receives what the CLI was given.
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const [scenario, argument] = (process.env.FAKE_SCENARIO ?? '').split(':');
const args = process.argv.slice(2);

if (args[0] === 'sandbox') {
  console.log('plain-ok');
  if (scenario === 'leaky') console.log('probe-visible');
  console.log('finished');
  process.exit(0);
}

const log = { args, env: { ...process.env }, cwd: process.cwd(), stdin: fs.readFileSync(0, 'utf8') };
const save = () => {
  // Renamed into place: the test polls this file.
  fs.writeFileSync(`${process.env.FAKE_LOG}.part`, JSON.stringify(log));
  fs.renameSync(`${process.env.FAKE_LOG}.part`, process.env.FAKE_LOG);
};
const replay = (name) => process.stdout.write(fs.readFileSync(new URL(`../fixtures/${name}.jsonl`, import.meta.url)));

if (scenario === 'replay') {
  save();
  replay(argument);
} else if (scenario === 'write') {
  save();
  fs.writeFileSync('new file.txt', 'x');
  replay('claude-write');
} else if (scenario === 'worktree') {
  // Like the real one: works in a new copy with the given name, while other copies appear beside it.
  save();
  const name = args[args.indexOf('--worktree') + 1];
  await sleep(300);
  execFileSync('git', ['worktree', 'add', '-q', `.claude/worktrees/${name}`], { stdio: 'ignore' });
  fs.writeFileSync(`.claude/worktrees/${name}/${log.stdin.trim().split('\n').at(-1)}.txt`, 'x');
  await sleep(1500);
  replay('claude-write');
} else if (scenario === 'crash') {
  save();
  console.error('Not logged in. Please run /login');
  process.exitCode = 3;
} else if (scenario === 'slow') {
  save();
  await sleep(Number(argument));
  replay('claude-read');
} else if (scenario === 'hang' || scenario === 'stubborn') {
  if (scenario === 'stubborn') process.on('SIGTERM', () => {});
  const inGroup = spawn('/bin/sleep', ['300'], { stdio: 'inherit' });
  const ownGroup = spawn('/bin/sleep', ['300'], { stdio: 'ignore', detached: true });
  log.pids = [process.pid, inGroup.pid, ownGroup.pid];
  console.log(JSON.stringify({
    type: 'assistant',
    session_id: 's1',
    message: { id: 'm1', model: 'fake-model', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.txt' } }] },
  }));
  save();
  setInterval(() => {}, 1000);
} else if (scenario === 'leftover') {
  log.pids = [spawn('/bin/sleep', ['300'], { stdio: 'inherit' }).pid];
  save();
  replay('claude-read');
  setTimeout(() => process.exit(0), 100);
}
