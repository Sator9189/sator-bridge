#!/usr/bin/env node
// Command line entry point.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, installDashboard, openFile } from '../src/app.mjs';
import { bridgeHome, ConfigError } from '../src/config.mjs';
import { assertNotNested, GuardError } from '../src/guards.mjs';
import { serve } from '../src/mcp-server.mjs';
import { isFinished, Runner } from '../src/runner.mjs';
import { doctor, formatRows, setup, stableNodePath, uninstall } from '../src/setup.mjs';
import { runWorker } from '../src/worker.mjs';

const HELP = `Usage:
  sator-bridge doctor [--live] [--json]   check the agents, --live asks each one a short question
  sator-bridge setup [--dry-run] [--only <agents>]       connect the bridge to the agents
  sator-bridge uninstall [--dry-run] [--only <agents>]   remove it from them

  sator-bridge dashboard                 open the live dashboard in the browser
  sator-bridge app [--dir <folder>] [--lang <en|ru>]     build the dashboard as a Mac app
  sator-bridge run --target <claude|codex|agy> --prompt <text> [options]
  sator-bridge check <job_id> [--wait <sec>] [--json]
  sator-bridge list [--limit <n>] [--status <status>] [--target <name>] [--json]
  sator-bridge cancel <job_id> [--reason <text>]
  sator-bridge diff <job_id>              show what the task changed
  sator-bridge undo <job_id> [--redo]     take its changes back, or put them in again
  sator-bridge mcp [--caller <name>]      MCP server over stdio, started by the agents

<agents> is a list such as claude,codex

Options of run:
  --mode <read|write>   read is the default
  --cwd <folder>        project folder, the current one by default
  --model <name>        model of the target CLI
  --timeout <sec>       stop the task after this time
  --worktree            work in a separate git worktree (claude, codex)
  --prompt-file <file>  read the prompt from a file, "-" means standard input
  --background          print the job id and do not wait
  --json                print the whole record`;

const string = { type: 'string' };
const boolean = { type: 'boolean' };
const targetName = (name) => (name === 'agy' ? 'antigravity' : name);

function integer(value, name) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new GuardError('bad_input', `--${name} must be a whole number.`);
  return Number(value);
}

function readPrompt(source) {
  try {
    return fs.readFileSync(source === '-' ? 0 : source, 'utf8');
  } catch (err) {
    throw new GuardError('bad_input', `Cannot read the prompt file ${source}: ${err.code ?? err.message}`);
  }
}

function print(run, json) {
  if (json) {
    console.log(JSON.stringify(run, null, 2));
    return;
  }
  const parts = [run.job_id, run.target, run.status];
  if (run.duration_ms !== null) parts.push(`${(run.duration_ms / 1000).toFixed(1)} s`);
  parts.push(`steps ${run.steps}`);
  if (run.tokens) parts.push(`tokens ${run.tokens.total}${run.telemetry_partial ? '+' : ''}`);
  console.error(parts.join(' | '));
  for (const warning of run.warnings ?? []) console.error(`Warning: ${warning}`);
  if (run.worktree_path) console.error(`Worktree: ${run.worktree_path}`);
  if (run.changed_files?.length) console.error(`Changed: ${run.changed_files.join(', ')}`);
  if (run.error) console.error(`Error: ${run.error}`);
  if (run.response) console.log(run.response);
}

async function main([command, ...args]) {
  if (command === 'worker') return runWorker(args[0]);
  if (command === 'mcp') {
    return serve({ caller: parseArgs({ args, options: { caller: string } }).values.caller ?? null });
  }
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP);
    return undefined;
  }
  if (command === '--version' || command === '-v') {
    console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return undefined;
  }
  const options = {
    run: { target: string, prompt: string, 'prompt-file': string, mode: string, cwd: string, model: string, timeout: string, worktree: boolean, background: boolean, json: boolean, caller: string },
    check: { wait: string, json: boolean },
    list: { limit: string, status: string, target: string, json: boolean },
    cancel: { reason: string, json: boolean },
    diff: {},
    undo: { redo: boolean },
    dashboard: {},
    app: { dir: string, lang: string },
    doctor: { live: boolean, json: boolean },
    setup: { 'dry-run': boolean, only: string },
    uninstall: { 'dry-run': boolean, only: string },
  }[command];
  if (!options) throw new GuardError('bad_input', `Unknown command "${command}".\n\n${HELP}`);
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  if (command === 'run' || command === 'setup' || command === 'uninstall') assertNotNested(); // before anything is created on disk
  if (command === 'dashboard') {
    const file = installDashboard(bridgeHome());
    console.log(file);
    return openFile(file);
  }
  if (command === 'app') {
    console.log(await buildApp({ home: bridgeHome(), dir: values.dir, lang: values.lang, node: stableNodePath() }));
    return undefined;
  }
  if (command === 'doctor') {
    const rows = await doctor({ live: values.live });
    console.log(values.json ? JSON.stringify(rows, null, 2) : formatRows(rows));
    if (rows.some((r) => r.level === 'fail')) process.exitCode = 1;
    return undefined;
  }
  if (command === 'setup' || command === 'uninstall') {
    const only = values.only?.split(',').map((name) => targetName(name.trim())).filter(Boolean);
    if (only && !only.length) throw new GuardError('bad_input', '--only needs the name of an agent.');
    const ok = await (command === 'setup' ? setup : uninstall)({ dryRun: values['dry-run'] ?? false, only });
    if (!ok) process.exitCode = 1;
    return undefined;
  }
  const runner = new Runner();
  for (const warning of runner.config.warnings) console.error(`Warning: ${warning}`);

  if (command === 'run') {
    const source = values['prompt-file'];
    const run = await runner.startTask({
      caller: targetName(values.caller) ?? 'user',
      target: targetName(values.target),
      mode: values.mode,
      prompt: source ? readPrompt(source) : values.prompt,
      cwd: path.resolve(values.cwd ?? '.'),
      model: values.model ?? null,
      timeout_sec: integer(values.timeout, 'timeout'),
      use_worktree: values.worktree ?? false,
    });
    if (values.background) {
      console.log(run.job_id);
      return undefined;
    }
    const last = await runner.waitForTask(run.job_id, 7 * 86400);
    print(last, values.json);
    process.exitCode = last.status === 'completed' ? 0 : 1;
  } else if (command === 'check') {
    print(await runner.waitForTask(positionals[0], integer(values.wait, 'wait') ?? 0), values.json);
  } else if (command === 'list') {
    const runs = await runner.listTasks({ limit: integer(values.limit, 'limit'), status: values.status, target: targetName(values.target) });
    if (values.json) console.log(JSON.stringify(runs, null, 2));
    else for (const r of runs) console.log([r.job_id, r.status, `${r.caller} > ${r.target}`, r.mode, r.project_name, r.prompt_preview.replace(/\s+/g, ' ').slice(0, 60)].join(' | '));
  } else if (command === 'diff') {
    console.log(runner.getTask(positionals[0]).diff ?? 'No changes are recorded for this task.');
  } else if (command === 'undo') {
    const files = await runner.undoTask(positionals[0], { redo: values.redo });
    console.log(`${values.redo ? 'Put in again' : 'Taken back'}: ${files.join(', ')}`);
  } else if (command === 'cancel') {
    const { run, cancelled } = await runner.cancelTask(positionals[0], values.reason);
    console.log(cancelled ? `${run.job_id} is cancelled.` : `${run.job_id} was not cancelled, its status is ${run.status}.`);
    if (!cancelled && !isFinished(run)) process.exitCode = 1;
  }
  return undefined;
}

main(process.argv.slice(2)).catch((err) => {
  const expected = err instanceof GuardError || err instanceof ConfigError || err.code?.startsWith?.('ERR_PARSE_ARGS');
  console.error(expected ? `Error: ${err.message}` : err);
  process.exitCode = 1;
});
