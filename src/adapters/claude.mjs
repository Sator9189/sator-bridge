// Claude Code: claude -p with stream-json output.
import { createRemarks, diagnose, makeTokens, noResult, parseJson, sumTokens, toolAct, toolSummary } from './common.mjs';
import { SECRET_MASKS, secretHomePaths } from './secret-files.mjs';

export const supportsWorktree = true;

// Added to the rules of the user, for this run only. Covers the search tools too; "//" is the root of the disk.
// The address of a git remote may hold a token, so its settings are closed too.
const settings = (paths) => JSON.stringify({
  permissions: { deny: [...SECRET_MASKS, '.git/config'].map((m) => `Read(//**/${m})`).concat(paths.flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`])) },
});

/** A name of our own, so that the worktree of this task is known even when several tasks start one. */
export const worktreeName = (jobId) => `sator-${jobId}`;

export function buildCommand({ mode, model, prompt, useWorktree, jobId, home, bridgeDir }) {
  const args = ['-p'];
  if (mode === 'write') args.push('--permission-mode', 'acceptEdits', '--permission-prompts', 'none');
  else args.push('--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob');
  if (useWorktree) args.push('--worktree', worktreeName(jobId));
  // Without --mcp-config this means "no MCP servers at all", so the bridge is not available to the child.
  args.push('--strict-mcp-config', '--settings', settings(secretHomePaths(home, bridgeDir)), '--output-format', 'stream-json', '--verbose');
  if (model) args.push('--model', model);
  return { args, input: prompt };
}

const fromUsage = (u) => makeTokens({
  input_uncached: u?.input_tokens,
  cache_read: u?.cache_read_input_tokens,
  cache_write: u?.cache_creation_input_tokens,
  output: u?.output_tokens,
  thinking: u?.output_tokens_details?.thinking_tokens,
});

const fromModelUsage = (u) => makeTokens({
  input_uncached: u.inputTokens,
  cache_read: u.cacheReadInputTokens,
  cache_write: u.cacheCreationInputTokens,
  output: u.outputTokens,
  thinking: u.thinkingTokens,
});

export function createParser({ cwd, onEvent = () => {} } = {}) {
  const s = { session_id: null, actual_model: null, steps: 0 };
  const seenTools = new Set();
  const usageByMessage = new Map();
  const remarks = createRemarks(onEvent);
  let initModel = null;
  let result = null;
  let apiError = null;

  function onLine(line) {
    const e = parseJson(line);
    if (!e) return;
    if (e.session_id) s.session_id = e.session_id;
    if (e.type === 'system' && e.subtype === 'init') initModel = e.model ?? null;
    else if (e.type === 'result') result = e;
    else if (e.type === 'assistant' && e.message) {
      if (e.error) apiError = e.error;
      if (e.message.model && e.message.model !== '<synthetic>') {
        // Subagents may use another model, the main thread has no parent.
        if (!e.parent_tool_use_id) s.actual_model = e.message.model;
        if (e.message.id && e.message.usage) usageByMessage.set(e.message.id, e.message.usage);
      }
      for (const block of e.message.content ?? []) {
        if (block.type === 'text' && !e.parent_tool_use_id) remarks.hold(block.text);
        if (block.type !== 'tool_use' || seenTools.has(block.id)) continue;
        seenTools.add(block.id);
        s.steps++;
        remarks.release();
        onEvent({ kind: 'step', summary: toolSummary(block.name, block.input, cwd), ...toolAct(block.name, block.input) });
      }
    }
  }

  function finish(exit) {
    const base = { ...s, turns: null, response: null, tokens: null, usage_raw: null, telemetry_partial: true, warnings: [], error: null, error_code: null };
    if (!result) {
      // Usage of single messages is a lower bound: the output is counted before it is complete.
      if (usageByMessage.size) base.tokens = sumTokens([...usageByMessage.values()].map(fromUsage));
      return { ...base, ...noResult('claude', exit) };
    }
    const models = result.modelUsage ?? {};
    const perModel = Object.values(models);
    base.turns = result.num_turns ?? null;
    base.response = typeof result.result === 'string' ? result.result : null;
    base.tokens = perModel.length ? sumTokens(perModel.map(fromModelUsage)) : fromUsage(result.usage);
    base.usage_raw = { usage: result.usage ?? null, modelUsage: models };
    base.telemetry_partial = !result.usage;
    if (!base.actual_model && initModel in models) base.actual_model = initModel;
    const denied = [...new Set((result.permission_denials ?? []).map((d) => d.tool_name))];
    if (denied.length) base.warnings.push(`Claude was denied: ${denied.join(', ')}.`);

    if (result.is_error || (result.subtype && result.subtype !== 'success')) {
      const text = base.response || (result.errors ?? []).join(' ') || result.subtype;
      Object.assign(base, diagnose('claude', apiError ? `${text} (${apiError})` : text), { response: null });
    } else if (exit.exitCode !== 0) {
      Object.assign(base, diagnose('claude', `The CLI exited with code ${exit.exitCode}. ${exit.stderr ?? ''}`));
    } else if (!base.response?.trim()) {
      Object.assign(base, { error_code: 'empty', error: 'Claude finished without an answer.' });
    }
    return base;
  }

  return { onLine, finish, state: s };
}
