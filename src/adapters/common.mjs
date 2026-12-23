// Helpers shared by the adapters.
import path from 'node:path';

const MAX_SUMMARY = 200;

export function oneLine(text, max = MAX_SUMMARY) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const ARG_KEYS = ['file_path', 'path', 'Path', 'notebook_path', 'pattern', 'Pattern', 'command', 'Command', 'query', 'Query', 'url', 'Url', 'description'];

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
