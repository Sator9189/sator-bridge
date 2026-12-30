// Antigravity: agy -p with stream-json output.
import path from 'node:path';
import { projectRoot } from '../guards.mjs';
import { createRemarks, diagnose, makeTokens, noResult, parseJson, sumTokens, toolAct, toolSummary } from './common.mjs';
import { findSecretFiles, secretHomePaths } from './secret-files.mjs';

export const supportsWorktree = false;

// The prompt is a command line argument here, and Linux limits one argument to 128 KiB.
export const maxPromptBytes = 100_000;

export function buildCommand({ mode, cwd, model, prompt, timeoutSec, home, bridgeDir }) {
  // agy understands exact paths and folders but no masks, so the files are looked up before the start.
  const { root } = projectRoot(cwd);
  const secrets = findSecretFiles([cwd, root]);
  const gitConfig = path.join(root, '.git', 'config'); // the address of a remote may hold a token
  const deny = ['mcp(sator-bridge/*)', ...[...secretHomePaths(home, bridgeDir), gitConfig, ...secrets.found].map((p) => `read_file(${p})`)];
  // Never add --disable-slash-commands: it switches --mode off, and with it the read-only promise.
  // A task cannot start with a slash anyway, the preamble comes first.
  const args = [
    '--mode', mode === 'write' ? 'accept-edits' : 'plan',
    '--no-server', // a shared server would break the chain of parent processes
    '--settings', JSON.stringify({ permissions: { deny } }),
    '--output-format', 'stream-json',
    '--print-timeout', `${timeoutSec + 30}s`, // a fallback: the worker stops the task earlier
  ];
  if (model) args.push('--model', model);
  args.push('-p', prompt);
  const warnings = secrets.complete ? [] : ['The project is too large to find all its secret files, so some of them were not hidden from Antigravity.'];
  return { args, input: null, warnings };
}

const fromUsage = (u) => makeTokens({
  input_uncached: u?.input_tokens, cache_read: u?.cache_read_tokens, output: u?.output_tokens, thinking: u?.thinking_tokens,
});

export function createParser({ cwd, onEvent = () => {} } = {}) {
  // The CLI does not report the model, so actual_model stays null.
  const s = { session_id: null, actual_model: null, steps: 0 };
  const seenSteps = new Set();
  const usageBySteps = new Map();
  const remarks = createRemarks(onEvent);
  let text = '';
  const refused = []; // what exactly was refused: the result names only the kind of action
  let result = null;

  function onLine(line) {
    const e = parseJson(line);
    if (!e) return;
    if (e.conversation_id) s.session_id = e.conversation_id;
    if (e.event === 'result') result = e.result ?? null;
    else if (e.event === 'step_update' && e.step_update) {
      const u = e.step_update;
      if (u.state === 'ERROR' && /permission check failed|denied permission/i.test(u.tool_info?.error?.message ?? '')) {
        const p = u.tool_info.parameters;
        refused.push(p?.ToolName ? `${p.ServerName}/${p.ToolName}` : toolSummary(u.tool_name, p, cwd));
      }
      if (u.step_type === 'agent_response') {
        text += u.text_delta ?? '';
        if (u.state === 'DONE') {
          remarks.hold(text);
          text = '';
        }
      }
      if (u.usage) usageBySteps.set(u.step_index, u.usage);
      if (u.step_type === 'tool' && !seenSteps.has(u.step_index)) {
        seenSteps.add(u.step_index);
        s.steps++;
        remarks.release();
        onEvent({ kind: 'step', summary: toolSummary(u.tool_name, u.tool_info?.parameters, cwd), ...toolAct(u.tool_name, u.tool_info?.parameters) });
      }
    }
  }

  function finish(exit) {
    const base = { ...s, turns: null, response: null, tokens: null, usage_raw: null, telemetry_partial: true, warnings: [], error: null, error_code: null };
    if (!result) {
      if (usageBySteps.size) base.tokens = sumTokens([...usageBySteps.values()].map(fromUsage));
      return { ...base, ...noResult('antigravity', exit) };
    }
    if (result.conversation_id) base.session_id = result.conversation_id;
    base.turns = result.num_turns ?? null;
    base.response = result.response || null;
    if (result.usage) {
      base.tokens = fromUsage(result.usage);
      base.usage_raw = result.usage;
      base.telemetry_partial = false;
    }
    const denied = [...new Set((result.denied_actions ?? []).map((d) => d.display_name ?? d.action))];
    const what = [...new Set(refused)].join('; ') || denied.join(', ');
    // Without a window nobody can confirm, so agy answers its own question with "no".
    const why = 'In the background nobody can confirm an action, so Antigravity refuses everything its settings do not allow in advance.';
    if (denied.length) base.warnings.push(`Antigravity was denied: ${what}. ${why}`);

    if (result.status !== 'SUCCESS') {
      Object.assign(base, diagnose('antigravity', result.error || `Antigravity ended with status ${result.status}.`));
    } else if (exit.exitCode !== 0) {
      Object.assign(base, diagnose('antigravity', `The CLI exited with code ${exit.exitCode}. ${exit.stderr ?? ''}`));
    } else if (!base.response?.trim()) {
      // agy reports SUCCESS even when a denied action ended the task without an answer.
      Object.assign(base, denied.length
        ? { error_code: 'denied', error: `Antigravity stopped without an answer after a denied action: ${what}. ${why} If the task needs terminal commands, give it to Codex or run them yourself.` }
        : { error_code: 'empty', error: 'Antigravity finished without an answer.' });
    }
    return base;
  }

  return { onLine, finish, state: s };
}
