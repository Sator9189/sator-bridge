// Background process of one task: starts the CLI, records its steps and the result.
import fs from 'node:fs';
import { ADAPTERS } from './adapters/index.mjs';
import { findBinary, loadConfig } from './config.mjs';
import { changedFiles, listWorktrees, mergeBase, ownWorktree, snapshot } from './git.mjs';
import { acquireWriteLock, childEnv, projectRoot, redactSecrets } from './guards.mjs';
import { selfIdentity } from './locks.mjs';
import { runProcess } from './process.mjs';
import { openStore, promptFile } from './runner.mjs';
import { compareFiles, rememberFiles } from './undo.mjs';

const FLUSH_MS = 1000;
const LOOK_MS = 4000; // how often the list of changed files is renewed during the task
const MAX_EVENTS = 200;
const MAX_RESPONSE_CHARS = 2_000_000;

export async function runWorker(id, { env = process.env } = {}) {
  let proc = null;
  let cancelled = false;
  // Installed before the PID is stored, so a cancel request is never missed.
  const onStop = () => {
    cancelled = true;
    proc?.stop('cancelled');
  };
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, onStop);
  process.on('SIGHUP', () => {});

  const config = loadConfig({ env });
  const store = openStore(config);
  const self = selfIdentity();
  let prompt;
  try {
    prompt = fs.readFileSync(promptFile(store, id), 'utf8');
  } catch { /* reported below */ }
  fs.rmSync(promptFile(store, id), { force: true });

  const { run, changed } = await store.updateRun(id, { status: 'running', worker_pid: self.pid, worker_started_at: self.started_at });
  if (!changed) return;

  let writeLock = null;
  let flusher = null;
  let looking = null;
  try {
    if (prompt === undefined) throw new Error('The prompt of the task is missing.');
    const adapter = ADAPTERS[run.target];
    const project = projectRoot(run.cwd);
    if (run.mode === 'write' && !run.use_worktree) writeLock = await acquireWriteLock(store.locksDir, project, id);

    const binary = findBinary(run.target, { env, config });
    if (!binary.found) throw Object.assign(new Error(binary.reason), { code: 'no_cli' });
    const cleanEnv = childEnv({ env, caller: run.caller, target: run.target, allowApiKey: config.targets[run.target].allowApiKey });
    await adapter.preflight?.({ file: binary.path, mode: run.mode, env: cleanEnv });

    // Antigravity keeps its read-only promise itself, no system sandbox does it, so check afterwards.
    const watchFiles = project.git && (run.mode === 'write' || run.target === 'antigravity');
    const before = watchFiles ? await snapshot(project.root) : null;
    const worktreesBefore = run.use_worktree ? await listWorktrees(project.root) : [];

    const copy = before && run.mode === 'write' && !run.use_worktree ? await rememberFiles(store.home, id, project.root) : null;

    const memory = copy?.error ? null : copy;
    flusher = createFlusher(store, id);
    const parser = adapter.createParser({
      cwd: run.cwd,
      onEvent: (event) => flusher.add({ ts: new Date().toISOString(), kind: event.kind, summary: redactSecrets(event.summary), ...(event.act ? { act: event.act, on: redactSecrets(event.on) } : {}) }, parser.state),
    });

    const startWarnings = binary.warning ? [binary.warning] : [];
    let exit = { outcome: 'cancelled', exitCode: null, signal: null, stderr: '' };
    if (!cancelled) {
      const command = adapter.buildCommand({
        mode: run.mode, cwd: run.cwd, model: run.requested_model, prompt, timeoutSec: run.timeout_sec, useWorktree: run.use_worktree, jobId: id, home: cleanEnv.HOME, bridgeDir: config.home,
      });
      startWarnings.push(...(command.warnings ?? []));
      proc = runProcess({
        file: binary.path, args: command.args, cwd: run.cwd, env: cleanEnv, input: command.input, timeoutMs: run.timeout_sec * 1000, onLine: parser.onLine,
        // Stored before the CLI begins: if this worker is killed, others know whom to stop.
        onStart: async ({ pid, started_at }) => {
          const { changed: active } = await store.updateRun(id, { cli_pid: pid, cli_started_at: started_at });
          if (!active) throw new Error('The task was closed before its CLI started.');
        },
      });
      if (memory) looking = watchChanges(project.root, before, (changed_files) => flusher.note({ changed_files }));
      exit = await proc.done;
      await looking?.stop();
      if (exit.outcome === 'start_failed') throw exit.startError;
    }
    await flusher.stop();

    const result = exit.outcome === 'spawn_error'
      ? { warnings: [], error_code: 'no_cli', error: `Could not start ${binary.path}: ${exit.spawnError}` }
      : parser.finish(exit);
    const patch = { ...result, events: flusher.events, exit_code: exit.exitCode };
    patch.warnings = [...startWarnings, ...patch.warnings];

    if (exit.outcome === 'cancelled') {
      Object.assign(patch, { status: 'cancelled', error_code: null, error: store.readRun(id)?.cancel_reason ?? 'Cancelled.' });
    } else if (exit.outcome === 'timed_out') {
      Object.assign(patch, { status: 'timed_out', error_code: 'timeout', error: `Stopped after ${run.timeout_sec} seconds.` });
    } else patch.status = patch.error ? 'failed' : 'completed';

    await describeChanges({ store, run, project, before, memory, copyError: copy?.error, worktreesBefore, patch, env: cleanEnv });
    await store.updateRun(id, clean(patch));
  } catch (err) {
    await looking?.stop();
    await flusher?.stop();
    await store.updateRun(id, {
      status: cancelled ? 'cancelled' : 'failed', error_code: cancelled ? null : (err.code ?? 'internal'), error: redactSecrets(err.message),
    });
  } finally {
    writeLock?.release();
  }
}

/** Fills changed_files, worktree_path and the related warnings. */
async function describeChanges({ store, run, project, before, memory, copyError, worktreesBefore, patch, env }) {
  if (run.use_worktree) {
    const added = (await listWorktrees(project.root)).filter((dir) => !worktreesBefore.includes(dir));
    const { worktreeName, sessionFolder } = ADAPTERS[run.target];
    const own = ownWorktree(added, { target: run.target, name: worktreeName?.(run.job_id), folder: sessionFolder?.(patch.session_id, env) });
    if (!own) {
      patch.warnings.push(added.length && run.target !== 'claude' ? 'Several worktrees appeared, the one of this task is unknown.' : 'No new worktree was found: the CLI may have removed it because nothing changed.');
      return;
    }
    patch.worktree_path = own;
    const base = { head: await mergeBase(project.root, own), files: new Map() };
    patch.changed_files = await changedFiles(own, base, await snapshot(own));
    return;
  }
  if (!before) {
    if (run.mode === 'write') patch.warnings.push('The list of changed files is not available: the folder is not under git.');
    return;
  }
  const after = await snapshot(project.root);
  const files = await changedFiles(project.root, before, after);
  if (run.mode === 'write') {
    patch.changed_files = files;
    if (memory) Object.assign(patch, await compareFiles(store.home, memory, { committed: after?.head !== before.head }));
    else if (copyError) patch.warnings.push(`No copy of the files could be made before the task, so its changes cannot be taken back. ${redactSecrets(copyError)}`);
  }
  else if (files?.length) {
    patch.changed_files = files;
    patch.warnings.push('Files changed during a read-only task. Check whether it was the agent or someone else.');
  }
}

function clean(patch) {
  const result = { ...patch, error: redactSecrets(patch.error), warnings: patch.warnings.map(redactSecrets) };
  if (typeof result.response === 'string') {
    result.response = redactSecrets(result.response);
    if (result.response.length > MAX_RESPONSE_CHARS) {
      result.response = result.response.slice(0, MAX_RESPONSE_CHARS);
      result.warnings.push('The answer was too long and was cut.');
    }
  }
  return result;
}

/** Reports the changed files while the agent works. */
function watchChanges(root, before, report) {
  let timer = null;
  let stopped = false;
  let work = Promise.resolve();
  let known = '';
  const look = async () => {
    const files = await changedFiles(root, before, await snapshot(root));
    if (files && files.join('\0') !== known) {
      known = files.join('\0');
      report(files);
    }
    if (!stopped) next();
  };
  const next = () => { timer = setTimeout(() => { work = look().catch(() => {}); }, LOOK_MS); };
  next();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await work;
    },
  };
}

/** Collects events and writes them at most once per second. */
function createFlusher(store, id) {
  const events = [];
  let pending = null;
  let timer = null;
  let writing = Promise.resolve();
  const write = () => {
    timer = null;
    const patch = { ...pending, events: [...events] };
    pending = null;
    // A failed progress update is not worth losing the task: the final record is written separately.
    writing = writing.then(() => store.updateRun(id, patch)).catch(() => {});
  };
  const schedule = (values) => {
    pending = { ...pending, ...values };
    timer ??= setTimeout(write, FLUSH_MS);
  };
  return {
    events,
    note: schedule,
    add(event, state) {
      events.push(event);
      if (events.length > MAX_EVENTS) events.shift();
      schedule({ ...state });
    },
    async stop() {
      clearTimeout(timer);
      timer = null;
      await writing;
    },
  };
}
