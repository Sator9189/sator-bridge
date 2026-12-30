// Helpers shared by the adapters.
import path from 'node:path';

const MAX_SUMMARY = 200;
const MAX_REMARK = 400;

export function oneLine(text, max = MAX_SUMMARY) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const ARG_KEYS = ['file_path', 'path', 'Path', 'notebook_path', 'pattern', 'Pattern', 'command', 'Command', 'CommandLine', 'query', 'Query', 'url', 'Url', 'description'];

const TOOL_ACTS = [
  ['edit', /^(edit|multiedit|write|notebookedit|write_file|edit_file|replace_file_content|multi_replace_file_content|write_to_file)$/i],
  ['read', /^(read|read_file|view_file|view_image)$/i],
  ['search', /^(grep|glob|ls|list_dir|find_by_name|grep_search|codebase_search|search)$/i],
  ['web', /web|browser|url/i],
  ['wait', /^wait$/i],
  ['run', /^exec$/i],
];
// The order matters: "npm test | tail" is a test, "git diff | cat" looks at changes.
const COMMAND_ACTS = [
  ['test', /\b(go test|cargo test|swift test|(npm|pnpm|yarn|bun)( run)? test|node --test|pytest|unittest|vitest|jest|playwright test|rspec|phpunit|make test)\b/],
  ['build', /\b(go (build|vet)|gofmt|cargo (build|check|clippy)|swiftc|swift build|xcodebuild|tsc|eslint|prettier|ruff|(npm|pnpm|yarn|bun) run (build|lint|check)|make)\b/],
  ['diff', /\bgit\b.*\b(diff|status|log|show|blame)\b/],
  ['web', /\b(curl|wget)\b/],
  ['search', /^\W*(rg|grep|find|fd|ls|tree)\b/],
  ['read', /^\W*(cat|sed -n|head|tail|nl|less|wc|jq)\b/],
];
const FILE_NAME = /[^\s'"`;|&<>(){}[\]$*?:=,/]+\.[A-Za-z][A-Za-z0-9]{0,7}(?=$|[\s'"`;|&<>)])/;

/** What a terminal command does, in one word for people, and the file it is about. */
export function commandAct(command) {
  const line = oneLine(String(command ?? '').replace(/^\S*sh -l?c\s+/, ''), 2000);
  const act = COMMAND_ACTS.find(([, pattern]) => pattern.test(line))?.[0] ?? 'run';
  return { act, on: act === 'read' ? FILE_NAME.exec(line)?.[0] ?? null : null };
}

/** The same for a tool of the agent. */
export function toolAct(name, args) {
  const command = args?.command ?? args?.CommandLine;
  if (typeof command === 'string') return commandAct(command);
  const act = TOOL_ACTS.find(([, pattern]) => pattern.test(name ?? ''))?.[0] ?? 'tool';
  const file = ['file_path', 'notebook_path', 'path', 'Path', 'TargetFile', 'AbsolutePath'].map((k) => args?.[k]).find((v) => typeof v === 'string');
  return { act, on: (act === 'read' || act === 'edit') && file ? path.basename(file) : null };
}

/**
 * Remarks of the agent between its steps. The last message is the answer itself, and only the next step shows
 * that a message was not the last one, so it waits for that.
 */
export function createRemarks(onEvent) {
  let waiting = null;
  const say = (text) => { if (text?.trim()) onEvent({ kind: 'say', summary: oneLine(text, MAX_REMARK) }); };
  return {
    say,
    hold(text) { waiting = text; },
    release() {
      say(waiting);
      waiting = null;
    },
  };
}

/** "Read src/a.mjs": the tool name and its main argument, relative to the project. */
export function toolSummary(name, args, cwd) {
  const key = ARG_KEYS.find((k) => typeof args?.[k] === 'string');
  let value = key ? args[key] : '';
  if (cwd && path.isAbsolute(value) && value.startsWith(`${cwd}/`)) value = path.relative(cwd, value);
  return oneLine(`${name ?? 'tool'} ${value}`);
}

export function parseJson(line) {
  try {
    const value = JSON.parse(line);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null; // CLIs may print plain text between events
  }
}

export const count = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export function makeTokens({ input_uncached = 0, cache_read = 0, cache_write = 0, output = 0, thinking = 0 }) {
  const t = {
    input_uncached: count(input_uncached), cache_read: count(cache_read), cache_write: count(cache_write), output: count(output), thinking: count(thinking),
  };
  return { ...t, total: t.input_uncached + t.cache_read + t.cache_write + t.output };
}

export function sumTokens(list) {
  const sum = {};
  for (const t of list) for (const [k, v] of Object.entries(t)) sum[k] = (sum[k] ?? 0) + v;
  return makeTokens(sum);
}

const LOGIN = { claude: 'claude auth login', codex: 'codex login', antigravity: 'agy login' };

const DIAGNOSES = [
  ['account', /account[^.]*(on hold|suspended|disabled)|can't use claude code|account_on_hold/i, () => 'The account cannot use this CLI. Check it on the website of the provider.'],
  ['model', /model_not_found|invalid model|issue with the selected model|model\b.{0,80}(not (found|exist|supported|recognized)|does not exist)/i, () => 'Choose another model or leave "model" empty.'],
  ['rate_limit', /usage limit|rate.?limit|limit (reached|exceeded)|hit your .*limit|quota|too many requests|\b429\b/i, () => 'The plan limit is used up. Wait for the reset or choose another agent.'],
  ['auth', /not (logged|signed) in|log ?in again|sign ?in again|please (run|log|sign).{0,30}(login|log in|sign in|in\b)|unauthorized|authentication|invalid api key|oauth|(token|session|login).{0,30}expired|\b401\b/i, (t) => `Sign in again: ${LOGIN[t]}`],
];

/** Finds the kind of a known problem in the text of an error. */
export function diagnose(target, message) {
  const text = oneLine(message, 2000) || 'The CLI failed without a message.';
  for (const [code, pattern, hint] of DIAGNOSES) {
    if (pattern.test(text)) return { error_code: code, error: `${text} ${hint(target)}` };
  }
  return { error_code: 'cli_error', error: text };
}

/** Common tail for a CLI that ended without its final event. */
export function noResult(target, { exitCode, signal, stderr }) {
  const how = signal ? `was stopped by ${signal}` : `exited with code ${exitCode}`;
  return diagnose(target, `The CLI ${how} without a result.${stderr?.trim() ? ` ${stderr.trim().slice(-1500)}` : ''}`);
}
