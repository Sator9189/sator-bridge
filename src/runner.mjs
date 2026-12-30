// Creates tasks, waits for them and cancels them. Everything goes through files, so any chat can do it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ADAPTERS, withPreamble } from './adapters/index.mjs';
import { findBinary, loadConfig } from './config.mjs';
import { assertNotNested, assertNoWriter, assertTarget, GuardError, projectRoot, redactSecrets, resolveCwd } from './guards.mjs';
import { isSameProcess, pidExists, processStartedAt } from './locks.mjs';
import { killOrphan } from './process.mjs';
import { FINAL_STATUSES, isJobId, Store } from './store.mjs';
import { undoTask } from './undo.mjs';

const BIN = fileURLToPath(new URL('../bin/sator-bridge.mjs', import.meta.url));
const MAX_PROMPT_BYTES = 1_000_000;
const MODEL = /^[A-Za-z0-9][\w .:/()[\]@-]{0,99}$/;
const RECONCILE_EVERY_MS = 3000;
const CANCEL_WAIT_SEC = 12;

export const isFinished = (run) => FINAL_STATUSES.includes(run.status);

export function openStore(config) {
  const store = new Store({
    home: config.home,
    maxStoredRuns: config.maxStoredRuns,
    maxPromptPreviewChars: config.maxPromptPreviewChars,
    // Without its worker nobody would stop the CLI, and it could go on changing files.
    onLost: (run) => {
      killOrphan(run.cli_pid, run.cli_started_at);
      fs.rmSync(promptFile(store, run.job_id), { force: true });
    },
  });
  return store;
}

/** The original prompt for the worker. The record keeps only a copy with masked secrets. */
export const promptFile = (store, id) => path.join(store.runsDir, `${id}.prompt.tmp`);

export class Runner {
  constructor({ env = process.env, config = loadConfig({ env }) } = {}) {
    this.env = env;
    this.config = config;
    this.store = openStore(config);
  }

  /** Checks the request, stores the task and starts its worker. Returns the queued run. */
  async startTask({ caller = 'unknown', target, mode = 'read', prompt, cwd, model = null, timeout_sec, use_worktree = false }) {
    assertNotNested({ env: this.env });
    assertTarget(caller, target);
    if (mode !== 'read' && mode !== 'write') throw new GuardError('bad_input', 'Mode must be "read" or "write".');
    const settings = this.config.targets[target];
    if (!settings.enabled) throw new GuardError('disabled', `${target} is switched off in ${this.config.file}.`);
    if (typeof prompt !== 'string' || !prompt.trim()) throw new GuardError('bad_input', 'The prompt is empty.');
    if (prompt.includes('\0')) throw new GuardError('bad_input', 'The prompt contains a NUL character.');
    if (model !== null && !MODEL.test(model)) throw new GuardError('bad_input', 'This does not look like a model name.');
    const timeoutSec = timeout_sec ?? this.config.defaultTimeoutSec;
    if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > this.config.maxTimeoutSec) {
      throw new GuardError('bad_input', `"timeout_sec" must be an integer from 1 to ${this.config.maxTimeoutSec}.`);
    }

    const adapter = ADAPTERS[target];
    const realCwd = resolveCwd(cwd, mode, { env: this.env, bridgeDir: this.config.home });
    const project = projectRoot(realCwd);
    if (use_worktree) {
      if (mode !== 'write') throw new GuardError('bad_input', 'A worktree makes sense only for tasks that change files.');
      if (!adapter.supportsWorktree) throw new GuardError('bad_input', `${target} cannot create a worktree itself.`);
      if (!project.git) throw new GuardError('bad_input', `A worktree needs a git repository, and ${realCwd} is not in one.`);
    }
    const fullPrompt = withPreamble(prompt, { mode, target, useWorktree: use_worktree });
    const limit = adapter.maxPromptBytes ?? MAX_PROMPT_BYTES;
    if (Buffer.byteLength(fullPrompt) > limit) {
      throw new GuardError('bad_input', `The prompt is too long for ${target} (limit ${Math.floor(limit / 1000)} KB). Put the text into a file of the project and refer to it.`);
    }
    const binary = findBinary(target, { env: this.env, config: this.config });
    if (!binary.found) throw new GuardError('no_cli', `${binary.reason}. Install the CLI or set "targets.${target}.bin" in ${this.config.file}.`);

    await this.store.reconcile(); // frees the slots and locks of dead workers
    if (mode === 'write' && !use_worktree) assertNoWriter(this.store.locksDir, project); // the worker takes the lock itself

    const run = await this.store.createRun({
      caller, target, mode, cwd: realCwd, prompt: redactSecrets(prompt), requested_model: model, timeout_sec: timeoutSec, use_worktree,
    }, { maxActive: this.config.maxConcurrentRuns });
    if (!run) {
      throw new GuardError('limit', `${this.config.maxConcurrentRuns} tasks are already running. Wait for one of them or cancel it.`);
    }
    let pid;
    try {
      fs.writeFileSync(promptFile(this.store, run.job_id), fullPrompt, { mode: 0o600, flag: 'wx' });
      pid = await this.#spawnWorker(run.job_id);
    } catch (err) {
      fs.rmSync(promptFile(this.store, run.job_id), { force: true });
      await this.store.updateRun(run.job_id, { status: 'failed', error_code: 'internal', error: `Could not start the worker: ${err.message}` });
      throw err;
    }
    try {
      return (await this.store.updateRun(run.job_id, { worker_pid: pid, worker_started_at: processStartedAt(pid) })).run;
    } catch {
      return run; // from here on the task belongs to the worker, and it stores its PID itself
    }
  }

  async #spawnWorker(id) {
    const child = spawn(process.execPath, [BIN, 'worker', id], {
      cwd: this.config.home, env: { ...this.env, SATOR_BRIDGE_HOME: this.config.home }, detached: true, stdio: 'ignore',
    });
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
    child.unref();
    return child.pid;
  }

  getTask(id) {
    if (!isJobId(id)) throw new GuardError('bad_input', 'This is not a valid job_id.');
    const run = this.store.readRun(id);
    if (!run) throw new GuardError('not_found', `There is no task ${id}. It may have been removed as one of the oldest.`);
    return run;
  }

  /** Returns the run as soon as it is finished, or its current state after waitSec or an abort. */
  async waitForTask(id, waitSec = this.config.defaultWaitSec, { signal } = {}) {
    const deadline = Date.now() + waitSec * 1000;
    let nextReconcile = 0;
    for (let pause = 50; ; pause = Math.min(pause * 1.5, 500)) {
      const run = this.getTask(id);
      if (isFinished(run)) return run;
      if (run.worker_pid) {
        let alive = pidExists(run.worker_pid);
        if (alive && Date.now() >= nextReconcile) { // the slower check for a reused PID
          nextReconcile = Date.now() + RECONCILE_EVERY_MS;
          alive = isSameProcess(run.worker_pid, run.worker_started_at);
        }
        if (!alive) {
          await this.store.reconcile();
          return this.getTask(id);
        }
      } else if (Date.now() >= nextReconcile) { // a worker that never reported gives up its place after a minute
        nextReconcile = Date.now() + RECONCILE_EVERY_MS;
        await this.store.reconcile();
      }
      const left = deadline - Date.now();
      if (left <= 0 || signal?.aborted) return run;
      await sleep(Math.min(pause, left), null, { signal }).catch(() => {});
    }
  }

  /** With cwd only the tasks of the same project: an agent must not come across the work of others by accident. */
  async listTasks({ cwd, ...filter } = {}) {
    await this.store.reconcile();
    if (cwd === undefined) return this.store.listRuns(filter);
    const { root } = projectRoot(resolveCwd(cwd, 'read', { env: this.env }));
    return this.store.listRuns({ ...filter, match: (run) => projectRoot(run.cwd).root === root });
  }

  /** Takes the edits of a finished task back, or with redo puts them in again. Returns the files. */
  async undoTask(id, { redo = false } = {}) {
    assertNotNested({ env: this.env });
    await this.store.reconcile();
    return undoTask(this.store, this.getTask(id), { redo });
  }

  /** Asks the worker to stop and waits until the whole process tree is gone. */
  async cancelTask(id, reason = null) {
    if (isFinished(this.getTask(id))) return { run: this.getTask(id), cancelled: false };
    const text = reason ? `Cancelled: ${redactSecrets(String(reason)).slice(0, 500)}` : 'Cancelled.';
    const { run, changed } = await this.store.updateRun(id, (r) => ({
      cancel_requested_at: new Date().toISOString(),
      cancel_reason: text,
      // Not started yet: a worker that starts now sees the final status and leaves.
      ...(r.worker_pid ? {} : { status: 'cancelled', error: text }),
    }));
    if (!changed || isFinished(run)) return { run, cancelled: changed };
    if (isSameProcess(run.worker_pid, run.worker_started_at)) {
      try {
        process.kill(run.worker_pid, 'SIGTERM');
      } catch { /* it has just exited */ }
    } else await this.store.reconcile();
    const last = await this.waitForTask(id, CANCEL_WAIT_SEC);
    return { run: last, cancelled: last.status === 'cancelled' };
  }
}
