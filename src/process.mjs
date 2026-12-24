// Runs a CLI in its own process group and guarantees that the whole tree is gone afterwards.
import { execFileSync, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as sleep } from 'node:timers/promises';
import { isSameProcess, processStartedAt, sameStart } from './locks.mjs';

const MAX_LINE_CHARS = 16 * 1024 * 1024;
const STDERR_TAIL_CHARS = 8000;
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/;

/** Map of pid -> { ppid, pgid, started_at, command }, or null when ps is not available. */
export function processTable() {
  let out;
  try {
    out = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,pgid=,lstart=,command='], {
      env: { TZ: 'UTC', LC_ALL: 'C' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
  const table = new Map();
  for (const line of out.split('\n')) {
    const m = PS_LINE.exec(line);
    if (m) table.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), started_at: m[4], command: m[5] });
  }
  return table;
}

/** The process, its group and all descendants, including those that moved to another group. */
function collectTree(rootPid, table = processTable()) {
  const found = new Map();
  if (!table) return found;
  const add = (pid) => {
    if (found.has(pid) || pid === process.pid || pid <= 1) return;
    found.set(pid, table.get(pid).started_at);
    for (const [child, info] of table) if (info.ppid === pid) add(child);
  };
  for (const [pid, info] of table) if (pid === rootPid || info.pgid === rootPid) add(pid);
  return found;
}

function send(pid, signal) {
  try {
    process.kill(pid, signal);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

const groupAlive = (pid) => send(-pid, 0);

/**
 * Pauses the tree and returns all its members. Without the pause a program could start one more
 * process between the snapshot and the signal, and nobody would know about it any more.
 */
function freezeTree(rootPid) {
  const known = new Map();
  send(-rootPid, 'SIGSTOP');
  for (let round = 0; round < 5; round++) {
    let grown = false;
    for (const [pid, startedAt] of collectTree(rootPid)) {
      if (known.has(pid)) continue;
      known.set(pid, startedAt);
      send(pid, 'SIGSTOP');
      grown = true;
    }
    if (!grown) break;
  }
  return known;
}

/** SIGTERM first, SIGKILL for whatever is left after the grace period. */
async function terminateTree(rootPid, graceMs) {
  const known = freezeTree(rootPid);
  for (const signal of ['SIGTERM', 'SIGCONT']) {
    send(-rootPid, signal);
    for (const pid of known.keys()) send(pid, signal);
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!groupAlive(rootPid) && ![...known.keys()].some((pid) => send(pid, 0))) return;
    await sleep(50);
  }
  killNow(rootPid, known);
}

function killNow(rootPid, known = new Map()) {
  const targets = new Map([...freezeTree(rootPid), ...known]); // the time seen first wins
  const table = processTable();
  send(-rootPid, 'SIGKILL');
  for (const [pid, startedAt] of targets) {
    // A PID seen earlier may already belong to someone else.
    const now = table?.get(pid)?.started_at;
    if (now && sameStart(now, startedAt)) send(pid, 'SIGKILL');
  }
}

/** Stops a CLI whose worker died. Does nothing when the PID now belongs to another process. */
export function killOrphan(pid, startedAt) {
  if (!pid || !startedAt || !isSameProcess(pid, startedAt)) return false;
  killNow(pid);
  return true;
}

/**
 * Splits a byte stream into non-empty lines. Only \n ends a line: readline also splits at U+2028,
 * which is allowed inside JSON strings.
 */
export function createLineReader(onLine) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let skipping = false;
  const feed = (text) => {
    let start = 0;
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', start)) {
      const line = buffer + text.slice(start, i);
      buffer = '';
      start = i + 1;
      if (!skipping && line.trim()) onLine(line);
      skipping = false;
    }
    if (skipping) return;
    buffer += text.slice(start);
    if (buffer.length > MAX_LINE_CHARS) {
      buffer = '';
      skipping = true;
    }
  };
  return {
    write: (chunk) => feed(decoder.write(chunk)),
    end() {
      feed(decoder.end());
      if (buffer.trim() && !skipping) onLine(buffer);
      buffer = '';
    },
  };
}

// Waits for a line on descriptor 3, then becomes the program: same PID, same start time.
// When the parent dies first, the descriptor closes and the program never starts.
const GATE = 'IFS= read -r go <&3 || exit 125; exec 3<&-; exec "$0" "$@"';

/**
 * Starts the program; its arguments never go through a shell as code. With onStart the program
 * begins to work only after onStart({ pid, started_at }) has finished. Returns { pid, started_at, stop(outcome), done }.
 * done resolves to { outcome, exitCode, signal, stderr, spawnError };
 * outcome is 'exited', 'spawn_error', 'start_failed' (onStart threw, see startError), 'timed_out' or whatever was passed to stop().
 */
export function runProcess({ file, args = [], cwd, env, input = null, timeoutMs = 0, graceMs = 5000, onLine = () => {}, onStart = null }) {
  const stdio = [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'];
  const child = onStart
    ? spawn('/bin/sh', ['-c', GATE, file, ...args], { cwd, env, detached: true, stdio: [...stdio, 'pipe'] })
    : spawn(file, args, { cwd, env, detached: true, stdio });
  const startedAt = child.pid ? processStartedAt(child.pid) : null;
  let startError = null;
  let outcome = null;
  let stopping = null;
  let timer = null;
  let stderr = '';

  const stop = (why) => {
    if (!child.pid || outcome) return stopping;
    outcome = why;
    stopping = terminateTree(child.pid, graceMs);
    return stopping;
  };

  const reader = createLineReader(onLine);
  child.stdout.on('data', (chunk) => reader.write(chunk));
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-STDERR_TAIL_CHARS); });
  if (input !== null) {
    child.stdin.on('error', () => {}); // the program may exit without reading its input
    child.stdin.end(input);
  }

  if (onStart && child.pid) {
    const gate = child.stdio[3];
    gate.on('error', () => {}); // stopped while waiting
    (async () => onStart({ pid: child.pid, started_at: startedAt }))().then(
      () => { if (!outcome) gate.end('go\n'); },
      (err) => {
        startError = err;
        stop('start_failed');
      },
    );
  }

  const done = new Promise((resolve) => {
    const closed = new Promise((r) => child.once('close', r));
    child.once('error', (err) => {
      if (child.pid) return; // a failed signal, not a failed start
      clearTimeout(timer);
      resolve({ outcome: 'spawn_error', exitCode: null, signal: null, stderr, spawnError: err.message });
    });
    child.once('exit', async (exitCode, signal) => {
      clearTimeout(timer);
      if (stopping) await stopping;
      else {
        // Decided here: a timeout or a cancel that comes later must not relabel a finished run.
        outcome = 'exited';
        if (groupAlive(child.pid)) await terminateTree(child.pid, Math.min(graceMs, 2000));
      }
      await Promise.race([closed, sleep(1000, null, { ref: false })]);
      reader.end();
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdio[3]?.destroy();
      resolve({ outcome, exitCode, signal, stderr, spawnError: null, startError });
    });
  });
  if (timeoutMs > 0) timer = setTimeout(() => stop('timed_out'), timeoutMs);

  return { pid: child.pid ?? null, started_at: startedAt, stop, done };
}
