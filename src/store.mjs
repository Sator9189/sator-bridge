// Run history on disk: runs/<id>.json, a script wrapper for the dashboard, index.json and state.js.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { TARGETS } from './config.mjs';
import { isSameProcess, withLock } from './locks.mjs';

export const SCHEMA_VERSION = 1;
export const ACTIVE_STATUSES = Object.freeze(['queued', 'running']);
export const FINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled', 'timed_out', 'lost']);
export const TOKEN_KEYS = Object.freeze(['input_uncached', 'cache_read', 'cache_write', 'output', 'thinking', 'total']);

const RECENT_IN_STATE = 100;
const DAYS_IN_STATE = 90;
const QUEUED_MAX_AGE_MS = 60_000;
const TEMP_MAX_AGE_MS = 60_000;
const JOB_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const IMMUTABLE = ['schema_version', 'job_id', 'caller', 'target', 'mode', 'cwd', 'started_at'];

const isFinal = (status) => FINAL_STATUSES.includes(status);

export function isJobId(id) {
  return typeof id === 'string' && JOB_ID.test(id);
}

export function newJobId(now = new Date()) {
  const digits = now.toISOString().replace(/\D/g, '');
  return `${digits.slice(0, 8)}-${digits.slice(8, 14)}-${randomBytes(3).toString('hex')}`;
}

/** Local calendar day: "today" on the dashboard means the user's day. */
function dayKey(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Readers see either the old file or the new one, never a partial write. */
export function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * A script-safe expression that yields the value. Data travels as a JSON string,
 * so text from a model can neither close the script tag nor run as code.
 */
export function toScriptExpression(value) {
  const literal = JSON.stringify(JSON.stringify(value))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `JSON.parse(${literal})`;
}

function emptyAggregate() {
  return {
    runs: 0,
    by_status: {},
    duration_ms: 0,
    steps: 0,
    runs_without_tokens: 0,
    tokens: Object.fromEntries(TOKEN_KEYS.map((k) => [k, 0])),
  };
}

function emptyIndex() {
  return {
    schema_version: SCHEMA_VERSION,
    totals_partial: false,
    totals: { all: emptyAggregate(), by_target: {}, by_pair: {}, by_day: {} },
    runs: {},
  };
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

function addTo(aggregate, run) {
  aggregate.runs += 1;
  aggregate.by_status[run.status] = (aggregate.by_status[run.status] ?? 0) + 1;
  aggregate.duration_ms += num(run.duration_ms);
  aggregate.steps += num(run.steps);
  if (run.tokens) for (const k of TOKEN_KEYS) aggregate.tokens[k] += num(run.tokens[k]);
  else aggregate.runs_without_tokens += 1;
}

function addToTotals(totals, run) {
  addTo(totals.all, run);
  addTo((totals.by_target[run.target] ??= emptyAggregate()), run);
  addTo((totals.by_pair[`${run.caller}>${run.target}`] ??= emptyAggregate()), run);
  const day = (totals.by_day[dayKey(run.finished_at)] ??= { all: emptyAggregate(), by_target: {} });
  addTo(day.all, run);
  addTo((day.by_target[run.target] ??= emptyAggregate()), run);
}

export class Store {
  /** onLost(run) is called when the worker of an unfinished run turns out to be dead. */
  constructor({ home, maxStoredRuns = 500, maxPromptPreviewChars = 240, onLost = () => {} }) {
    this.onLost = onLost;
    this.home = home;
    this.maxStoredRuns = maxStoredRuns;
    this.maxPromptPreviewChars = maxPromptPreviewChars;
    this.runsDir = path.join(home, 'runs');
    this.locksDir = path.join(home, 'locks');
    this.indexFile = path.join(home, 'index.json');
    this.stateFile = path.join(home, 'state.js');
    this.lockFile = path.join(this.locksDir, 'store.lock');
    this.#ensureDirs();
  }

  #ensureDirs() {
    for (const dir of [this.home, this.runsDir, this.locksDir]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.chmodSync(dir, 0o700); // the directory may have existed with wider permissions
    }
  }

  #runFile(id, ext = 'json') {
    if (!isJobId(id)) throw new Error(`Invalid job id: ${JSON.stringify(id)}`);
    return path.join(this.runsDir, `${id}.${ext}`);
  }

  recordFile(id) {
    return this.#runFile(id);
  }

  /** Full record, or null when there is no such run. */
  readRun(id) {
    try {
      return JSON.parse(fs.readFileSync(this.#runFile(id), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  /** Summaries, newest first. */
  listRuns({ limit = 20, status, target, match = () => true } = {}) {
    return this.#sorted(this.#readIndex())
      .filter((r) => (!status || r.status === status) && (!target || r.target === target) && match(r))
      .slice(0, limit);
  }

  countActive() {
    return Object.values(this.#readIndex().runs).filter((r) => !isFinal(r.status)).length;
  }

  totals() {
    return this.#readIndex().totals;
  }

  /**
   * Adds a queued run. With maxActive the limit is checked under the same lock,
   * so parallel callers cannot exceed it; returns null when the limit is reached.
   */
  async createRun(task, { maxActive = Infinity } = {}) {
    const { caller, target, mode = 'read', cwd, prompt, requested_model = null, timeout_sec = null, use_worktree = false } = task;
    if (!TARGETS.includes(target)) throw new Error(`Unknown target: ${target}`);
    if (mode !== 'read' && mode !== 'write') throw new Error(`Unknown mode: ${mode}`);
    return this.#locked((index) => {
      this.#markLost(index);
      if (Object.values(index.runs).filter((r) => !isFinal(r.status)).length >= maxActive) return null;
      const now = new Date();
      let id = newJobId(now);
      while (index.runs[id]) id = newJobId(now);
      const run = {
        schema_version: SCHEMA_VERSION,
        job_id: id,
        caller: caller ?? 'unknown',
        target,
        mode,
        cwd,
        project_name: path.basename(cwd),
        worker_pid: null,
        worker_started_at: null,
        cli_pid: null,
        cli_started_at: null,
        requested_model,
        actual_model: null,
        timeout_sec,
        use_worktree,
        worktree_path: null,
        status: 'queued',
        started_at: now.toISOString(),
        updated_at: now.toISOString(),
        finished_at: null,
        duration_ms: null,
        turns: null,
        steps: 0,
        tokens: null,
        usage_raw: null,
        telemetry_partial: false,
        changed_files: null,
        diff: null,
        diff_stat: null,
        undo: null,
        undone_at: null,
        prompt,
        events: [],
        response: null,
        warnings: [],
        error: null,
        error_code: null,
        cancel_requested_at: null,
        cancel_reason: null,
        exit_code: null,
        session_id: null,
      };
      this.#save(index, run);
      return run;
    });
  }

  /**
   * Merges a patch (object or function of the current record). The first final status wins:
   * a finished run is never changed, so a late cancel cannot rewrite a result.
   */
  async updateRun(id, patch) {
    this.#runFile(id);
    return this.#locked((index) => {
      const run = this.readRun(id);
      if (!run) throw new Error(`No such run: ${id}`);
      if (isFinal(run.status)) return { run, changed: false };
      const values = typeof patch === 'function' ? patch(run) : patch;
      return { run: this.#apply(index, run, values), changed: true };
    });
  }

  /** The only later change of a finished run: whether its edits are in place or were taken back. */
  async noteUndo(id, undoneAt) {
    return this.#locked((index) => {
      const run = { ...this.readRun(id), undone_at: undoneAt, updated_at: new Date().toISOString() };
      this.#save(index, run);
      return run;
    });
  }

  /** Marks runs whose worker is gone as lost and returns their ids. Also removes leftovers of killed writers. */
  async reconcile() {
    return this.#locked((index) => {
      this.#removeOldTempFiles();
      return this.#markLost(index);
    });
  }

  #removeOldTempFiles() {
    for (const dir of [this.home, this.runsDir, this.locksDir]) {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.tmp')) continue;
        const file = path.join(dir, name);
        try {
          if (Date.now() - fs.statSync(file).mtimeMs > TEMP_MAX_AGE_MS) fs.rmSync(file, { force: true });
        } catch { /* its writer has just finished with it */ }
      }
    }
  }

  #apply(index, run, values) {
    for (const key of IMMUTABLE) {
      if (key in values && values[key] !== run[key]) throw new Error(`Field "${key}" cannot be changed`);
    }
    if ('status' in values && ![...ACTIVE_STATUSES, ...FINAL_STATUSES].includes(values.status)) {
      throw new Error(`Unknown status: ${values.status}`);
    }
    const now = new Date();
    const next = { ...run, ...values, updated_at: now.toISOString() };
    if (isFinal(next.status)) {
      next.finished_at = now.toISOString();
      next.duration_ms ??= Math.max(0, now - Date.parse(next.started_at));
    }
    this.#save(index, next);
    return next;
  }

  #markLost(index) {
    const lost = [];
    for (const summary of Object.values(index.runs)) {
      if (isFinal(summary.status)) continue;
      const alive = summary.worker_pid
        ? isSameProcess(summary.worker_pid, summary.worker_started_at)
        : Date.now() - Date.parse(summary.started_at) < QUEUED_MAX_AGE_MS;
      if (alive) continue;
      const run = this.#readOrRestore(summary);
      if (!run) {
        delete index.runs[summary.job_id];
        continue;
      }
      this.onLost(run);
      this.#apply(index, run, run.cancel_requested_at
        ? { status: 'cancelled', error: run.cancel_reason ?? 'Cancelled.' }
        : { status: 'lost', error_code: 'lost', error: 'The worker process disappeared before the task finished.' });
      lost.push(run.job_id);
    }
    return lost;
  }

  /** A damaged record is set aside and replaced by what the index knows, so it cannot block other runs. */
  #readOrRestore(summary) {
    try {
      return this.readRun(summary.job_id);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      const file = this.#runFile(summary.job_id);
      fs.renameSync(file, `${file}.damaged`);
      const { counted, prompt_preview, last_event, now, said, changed_count, ...known } = summary;
      return { ...known, usage_raw: null, changed_files: null, warnings: [], prompt: prompt_preview, events: [], response: null };
    }
  }

  #save(index, run) {
    // The record goes first: if the process dies here, the next writer counts it from disk.
    atomicWrite(this.#runFile(run.job_id), `${JSON.stringify(run, null, 2)}\n`);
    atomicWrite(
      this.#runFile(run.job_id, 'js'),
      `(window.__SATOR_BRIDGE_RUNS__ ??= {})["${run.job_id}"] = ${toScriptExpression(run)};\n`,
    );
    this.#register(index, run);
  }

  #register(index, run) {
    const counted = index.runs[run.job_id]?.counted ?? false;
    index.runs[run.job_id] = { ...this.#summary(run), counted };
    if (isFinal(run.status) && !counted) {
      addToTotals(index.totals, run);
      index.runs[run.job_id].counted = true;
    }
  }

  #summary(run) {
    const { prompt, events, response, usage_raw, changed_files, diff, diff_stat, warnings, error, ...rest } = run;
    const text = typeof prompt === 'string' ? prompt : '';
    const step = events?.findLast((e) => e.kind === 'step');
    const chars = [...text.slice(0, this.maxPromptPreviewChars * 2 + 2)];
    const cut = chars.length > this.maxPromptPreviewChars;
    return {
      ...rest,
      prompt_preview: chars.slice(0, this.maxPromptPreviewChars).join('') + (cut ? '…' : ''),
      last_event: events?.at(-1)?.summary ?? null,
      now: step?.act ? { act: step.act, on: step.on ?? null } : null,
      said: events?.findLast((e) => e.kind === 'say')?.summary ?? null,
      changed_count: changed_files?.length ?? null,
      error: error ? String(error).slice(0, 300) : null,
    };
  }

  #sorted(index) {
    return Object.values(index.runs).sort((a, b) => (
      a.started_at === b.started_at ? b.job_id.localeCompare(a.job_id) : b.started_at.localeCompare(a.started_at)
    ));
  }

  /**
   * Returns { index } or { missing } or { damaged }. Any other problem is thrown: rebuilding after
   * a temporary read error, or over a newer format, would destroy the totals.
   */
  #parseIndex() {
    let text;
    try {
      text = fs.readFileSync(this.indexFile, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return { missing: true };
      throw err;
    }
    let index;
    try {
      index = JSON.parse(text);
    } catch {
      return { damaged: true };
    }
    if (index?.schema_version > SCHEMA_VERSION) {
      throw new Error(`${this.indexFile} was written by a newer version of sator-bridge. Please update.`);
    }
    return index?.schema_version === SCHEMA_VERSION && index.runs && index.totals ? { index } : { damaged: true };
  }

  /** Read-only view for callers outside the lock. */
  #readIndex() {
    return this.#parseIndex().index ?? this.#rebuildIndex();
  }

  #loadIndexForWrite() {
    const { index, damaged } = this.#parseIndex();
    if (damaged) fs.renameSync(this.indexFile, `${this.indexFile}.damaged-${Date.now()}`);
    if (!index) return this.#rebuildIndex();
    // Catch up with a writer that died between the record and the index.
    const ids = this.#idsOnDisk();
    for (const id of ids) {
      const known = index.runs[id];
      if (!known) this.#registerFromDisk(index, id);
    }
    for (const id of Object.keys(index.runs)) if (!ids.has(id)) delete index.runs[id];
    for (const r of Object.values(index.runs)) if (!isFinal(r.status)) this.#registerFromDisk(index, r.job_id);
    return index;
  }

  #idsOnDisk() {
    return new Set(
      fs.readdirSync(this.runsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter(isJobId),
    );
  }

  #registerFromDisk(index, id) {
    try {
      const run = this.readRun(id);
      if (run) this.#register(index, run);
    } catch { /* a damaged record must not block the others */ }
  }

  #rebuildIndex() {
    const index = emptyIndex();
    const ids = this.#idsOnDisk();
    index.totals_partial = ids.size > 0; // runs rotated earlier can no longer be counted
    for (const id of ids) this.#registerFromDisk(index, id);
    return index;
  }

  /** Deletes the oldest finished runs. Their numbers stay in the totals. */
  #rotate(index) {
    const finished = this.#sorted(index).filter((r) => isFinal(r.status));
    const excess = Object.keys(index.runs).length - this.maxStoredRuns;
    return excess > 0 ? finished.slice(-Math.min(excess, finished.length)).map((r) => r.job_id) : [];
  }

  #writeState(index) {
    const strip = ({ counted, ...summary }) => summary;
    const all = this.#sorted(index);
    const days = Object.keys(index.totals.by_day).sort().slice(-DAYS_IN_STATE);
    atomicWrite(this.stateFile, `window.__SATOR_BRIDGE_STATE__ = ${toScriptExpression({
      schema_version: SCHEMA_VERSION,
      generated_at: new Date().toISOString(),
      active: all.filter((r) => !isFinal(r.status)).map(strip),
      recent: all.filter((r) => isFinal(r.status)).slice(0, RECENT_IN_STATE).map(strip),
      totals: { ...index.totals, by_day: Object.fromEntries(days.map((d) => [d, index.totals.by_day[d]])) },
      totals_partial: index.totals_partial,
    })};\n`);
  }

  async #locked(fn) {
    return withLock(this.lockFile, () => {
      const index = this.#loadIndexForWrite();
      const result = fn(index);
      const expired = this.#rotate(index);
      // The index is saved with the totals before files are deleted: a crash cannot lose or repeat a run.
      atomicWrite(this.indexFile, JSON.stringify(index));
      for (const id of expired) {
        fs.rmSync(this.#runFile(id, 'js'), { force: true });
        fs.rmSync(this.#runFile(id), { force: true });
        delete index.runs[id];
      }
      if (expired.length) atomicWrite(this.indexFile, JSON.stringify(index));
      this.#writeState(index);
      return result;
    });
  }
}
