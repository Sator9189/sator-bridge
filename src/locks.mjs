// Cross-process lock files with owner identity (PID + start time) and safe takeover.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

/** Start time of a process as printed by ps, or null when it does not exist. */
export function processStartedAt(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const out = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      // Fixed zone and locale: the value is compared between processes.
      env: { TZ: 'UTC', LC_ALL: 'C' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function pidExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** True when the PID is alive and still belongs to the same process (PIDs are reused). */
export function isSameProcess(pid, startedAt) {
  if (!pidExists(pid)) return false;
  if (!startedAt) return true;
  const actual = processStartedAt(pid);
  // ps may be unavailable in a sandbox: an existing PID then counts as the same process.
  return actual === null ? pidExists(pid) : sameStart(actual, startedAt);
}

/** On Linux ps derives the start time from the uptime, so it may shift by a second. */
export function sameStart(a, b) {
  return a === b || Math.abs(Date.parse(`${a} UTC`) - Date.parse(`${b} UTC`)) <= 2000;
}

let self;
export function selfIdentity() {
  self ??= { pid: process.pid, started_at: processStartedAt(process.pid) };
  return self;
}

function readLock(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return { token: null, pid: null }; // unreadable content: nobody can own it
  }
}

/** Creates the file with its content in one step; false when it already exists. */
function createExclusive(file, data) {
  const tmp = `${file}.${data.token}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const STEAL_GUARD_MAX_AGE_MS = 5000;
const FRESH_LOCK_MS = 2000;

function isHeld(holder) {
  // A PID cannot realistically be reused this fast, so skip the slower ps check while waiting.
  if (Date.now() - Date.parse(holder.created_at) < FRESH_LOCK_MS) return pidExists(holder.pid);
  return isSameProcess(holder.pid, holder.started_at);
}

/** The content of the lock when its owner is alive, otherwise null. */
export function liveHolder(file) {
  const holder = readLock(file);
  return holder && isHeld(holder) ? holder : null;
}

/** Removes a lock whose owner is gone. Takeovers are serialized, so a fresh lock is never removed. */
function removeStale(file, seenToken) {
  const guard = `${file}.steal`;
  try {
    fs.closeSync(fs.openSync(guard, 'wx', 0o600));
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    try {
      if (Date.now() - fs.statSync(guard).mtimeMs > STEAL_GUARD_MAX_AGE_MS) fs.rmSync(guard, { force: true });
    } catch { /* another process removed it */ }
    return;
  }
  try {
    const now = readLock(file);
    if (now && now.token === seenToken) fs.rmSync(file, { force: true });
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

/**
 * One attempt. Returns { ok: true, release } or { ok: false, holder }.
 * `owner` lets one process take a lock on behalf of another.
 */
export function tryLock(file, { owner = selfIdentity(), info = {} } = {}) {
  const token = randomBytes(8).toString('hex');
  const data = { ...info, token, pid: owner.pid, started_at: owner.started_at, created_at: new Date().toISOString() };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (createExclusive(file, data)) {
      return {
        ok: true,
        release() {
          if (readLock(file)?.token === token) fs.rmSync(file, { force: true });
        },
      };
    }
    const holder = readLock(file);
    if (!holder) continue;
    if (isHeld(holder)) return { ok: false, holder };
    removeStale(file, holder.token);
  }
  return { ok: false, holder: readLock(file) };
}

/** Runs fn while holding a short-lived lock; waits for other holders up to timeoutMs. */
export async function withLock(file, fn, { timeoutMs = 10000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lock = tryLock(file);
  while (!lock.ok) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${path.basename(file)} (held by PID ${lock.holder?.pid ?? 'unknown'})`);
    }
    await sleep(5 + Math.random() * 20);
    lock = tryLock(file);
  }
  try {
    return await fn();
  } finally {
    lock.release();
  }
}
