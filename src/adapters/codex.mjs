// Codex: codex exec with JSONL output and a permission profile that hides secrets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { isInside, projectRoot } from '../guards.mjs';
import { commandAct, createRemarks, diagnose, makeTokens, noResult, oneLine, parseJson, toolAct, toolSummary } from './common.mjs';
import { findSecretFiles, SECRET_MASKS, secretHomePaths } from './secret-files.mjs';

export const supportsWorktree = true;

/**
 * Codex itself reads key files even in read-only mode. The profile makes the system refuse it.
 * The -s flag must never be added: an explicit sandbox mode switches the profile off.
 */
export function profileArgs(mode, { root, home = os.homedir(), bridgeDir = null, platform = process.platform }) {
  const name = mode === 'write' ? 'sbwrite' : 'sbread';
  const base = mode === 'write' ? ':workspace' : ':read-only';
  const none = (list) => [...new Set(list)].map((p) => `${JSON.stringify(p)}="none"`).join(',');
  const outside = platform === 'darwin' ? masksFor([home, root]) : findSecretFiles(root).found;
  return [
    '-c', `permissions.${name}={extends="${base}",filesystem={":workspace_roots"={${none(SECRET_MASKS.map((m) => `**/${m}`))}},${none([...secretHomePaths(home, bridgeDir), ...outside])}}}`,
    '-c', `default_permissions="${name}"`,
  ];
}

/**
 * The start folder is not enough: the task may run in a subfolder or in a worktree, and other projects lie next to it.
 * Not the whole disk, because programs need the public certificates of the system. On Linux Codex has to look up
 * every file behind a mask, so there the files of the project are listed instead of masking the home folder.
 */
function masksFor(folders) {
  const roots = folders.filter((dir, i) => !folders.some((other, j) => i !== j && (dir === other ? j < i : isInside(other, dir))));
  return roots.flatMap((dir) => SECRET_MASKS.map((m) => `${dir.replace(/[*?[\]{}\\]/g, '?')}/**/${m}`));
}

export function buildCommand({ mode, cwd, model, prompt, useWorktree, home, bridgeDir }) {
  const args = ['exec', ...profileArgs(mode, { root: projectRoot(cwd).root, home, bridgeDir }), '-C', cwd, '--skip-git-repo-check', '--json'];
  // The command is needed too: Codex rejects a server entry that has only "enabled".
  args.push('-c', 'mcp_servers.sator_bridge.command="node"', '-c', 'mcp_servers.sator_bridge.enabled=false');
  if (useWorktree) args.push('--worktree');
  if (model) args.push('--model', model);
  args.push('-');
  return { args, input: prompt };
}

/**
 * Proves on throwaway files that this Codex build applies the profile. Uses no model.
 * Throws when it does not: working silently without the protection is not an option.
 */
export async function preflight({ file, mode, env }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sator-bridge-check-')));
  try {
    // One test key in the start folder and one above it, where the rest of the project would be.
    const start = path.join(dir, 'start');
    fs.mkdirSync(start);
    fs.writeFileSync(path.join(start, 'plain.txt'), 'plain-ok\n');
    for (const folder of [start, dir]) fs.writeFileSync(path.join(folder, 'probe.pem'), 'probe-visible\n');
    const script = 'cat plain.txt; cat probe.pem; cat ../probe.pem; echo finished';
    const out = await new Promise((resolve) => {
      execFile(file, ['sandbox', ...profileArgs(mode, { root: dir, home: env.HOME }), '--', '/bin/sh', '-c', script], {
        cwd: start, env, timeout: 20000, killSignal: 'SIGKILL', encoding: 'utf8',
      }, (err, stdout, stderr) => resolve({ stdout, stderr, err }));
    });
    const works = out.stdout.includes('plain-ok') && out.stdout.includes('finished') && !out.stdout.includes('probe-visible');
    if (!works) {
      const detail = oneLine(out.stderr || out.err?.message || 'the test key was readable', 300);
      throw Object.assign(new Error(`Codex did not apply the protection of secret files, the task was not started: ${detail}`), { code: 'no_protection' });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The folder where a session really worked, from the record that Codex keeps of it, or null. It tells worktrees apart. */
export function sessionFolder(sessionId, env) {
  if (!/^[\w-]{8,}$/.test(sessionId ?? '')) return null;
  const root = path.join(env.CODEX_HOME || path.join(env.HOME || os.homedir(), '.codex'), 'sessions');
  try {
    const name = fs.readdirSync(root, { recursive: true }).find((f) => f.endsWith(`${sessionId}.jsonl`));
    const [first] = fs.readFileSync(path.join(root, name), 'utf8').split('\n', 1);
    return JSON.parse(first).payload.cwd ?? null;
  } catch {
    return null; // no record, or another version of Codex
  }
}

const NOT_STEPS = new Set(['agent_message', 'reasoning', 'error', 'todo_list', 'plan']);
const TOOLS_BROKEN = /(unavailable|fail closed|disabled)/i;

function itemSummary(item, cwd) {
  switch (item.type) {
    case 'command_execution': return oneLine(`$ ${String(item.command ?? '').replace(/^\S*sh -l?c\s+/, '')}`);
    case 'mcp_tool_call': return oneLine(`${item.server}/${item.tool}`);
    case 'file_change': return oneLine(`Edit ${(item.changes ?? []).map((c) => (cwd && c.path?.startsWith(`${cwd}/`) ? c.path.slice(cwd.length + 1) : c.path)).join(', ')}`);
    default: return toolSummary(item.tool ?? item.type, item, cwd);
  }
}

function itemAct(item) {
  if (item.type === 'command_execution') return commandAct(item.command);
  if (item.type === 'file_change') return { act: 'edit', on: (item.changes ?? []).map((c) => path.basename(c.path ?? '')).filter(Boolean).join(', ') || null };
  return item.type === 'web_search' ? { act: 'web', on: null } : toolAct(item.tool ?? item.type, item);
}

export function createParser({ cwd, onEvent = () => {} } = {}) {
  // The CLI does not report the model, so actual_model stays null.
  const s = { session_id: null, actual_model: null, steps: 0 };
  const wrappers = new Map();
  const remarks = createRemarks(onEvent);
  let usage = null;
  let answer = null;
  let lastMessage = null;
  let failure = null;
  let toolsBroken = null;
  const warnings = [];

  function onLine(line) {
    const e = parseJson(line);
    if (!e) return;
    const item = e.item;
    if (e.type === 'thread.started') s.session_id = e.thread_id ?? null;
    else if (e.type === 'turn.completed') usage = e.usage ?? null;
    else if (e.type === 'turn.failed') failure = e.error?.message ?? 'The turn failed.';
    else if (e.type === 'error') failure ??= e.message ?? null;
    else if (e.type === 'item.started' && item?.type === 'tool_call') wrappers.set(item.id, s.steps);
    else if (e.type === 'item.completed' && item) {
      if (item.type === 'agent_message') {
        lastMessage = item.text ?? '';
        if (item.phase === 'final_answer') answer = lastMessage;
        else if (item.phase) remarks.say(lastMessage);
        else remarks.hold(lastMessage);
      } else if (item.type === 'error') {
        if (TOOLS_BROKEN.test(item.message)) toolsBroken = item.message;
        else warnings.push(oneLine(item.message));
      } else if (!NOT_STEPS.has(item.type)) {
        // "exec" is an envelope: skip it when the real calls inside were already counted.
        if (item.type === 'tool_call' && wrappers.has(item.id) && s.steps > wrappers.get(item.id)) return;
        s.steps++;
        remarks.release();
        onEvent({ kind: 'step', summary: itemSummary(item, cwd), ...itemAct(item) });
      }
    }
  }

  function finish(exit) {
    const cached = usage?.cached_input_tokens ?? 0;
    const written = usage?.cache_write_input_tokens ?? 0;
    const base = {
      ...s,
      turns: null,
      response: answer ?? lastMessage,
      // input_tokens of Codex already includes the cache.
      tokens: usage && makeTokens({
        input_uncached: (usage.input_tokens ?? 0) - cached - written,
        cache_read: cached,
        cache_write: written,
        output: usage.output_tokens,
        thinking: usage.reasoning_output_tokens,
      }),
      usage_raw: usage,
      telemetry_partial: !usage,
      warnings,
      error: null,
      error_code: null,
    };
    if (failure && !usage) Object.assign(base, diagnose('codex', failure));
    else if (toolsBroken) Object.assign(base, { error_code: 'tools', error: `Codex worked without its tools: ${oneLine(toolsBroken, 500)}` });
    else if (!usage) Object.assign(base, noResult('codex', exit));
    else if (exit.exitCode !== 0) Object.assign(base, diagnose('codex', `The CLI exited with code ${exit.exitCode}. ${exit.stderr ?? ''}`));
    else if (!base.response?.trim()) Object.assign(base, { error_code: 'empty', error: 'Codex finished without an answer.' });
    return base;
  }

  return { onLine, finish, state: s };
}
