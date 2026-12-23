// Child process for concurrency tests: node store-writer.mjs <home> <count> [crash]
import { Store } from '../../src/store.mjs';
import { tryLock } from '../../src/locks.mjs';

const [home, count, crash] = process.argv.slice(2);
const store = new Store({ home, maxStoredRuns: 1e6 });

if (crash) {
  tryLock(store.lockFile);
  process.stdout.write('locked\n');
  process.kill(process.pid, 'SIGKILL');
}

for (let i = 0; i < Number(count); i++) {
  const run = await store.createRun({ caller: 'claude', target: 'codex', cwd: '/work/probe', prompt: `task ${i}` });
  await store.updateRun(run.job_id, {
    status: 'completed',
    steps: 1,
    tokens: { input_uncached: 1, cache_read: 2, cache_write: 0, output: 3, thinking: 1, total: 6 },
  });
}
