// Child process for lock tests: node store-racer.mjs <home> <startAt> <status> <id,id,...>
// Every racer tries to finish the same runs at the same moment, then to take the last free slot.
import { Store } from '../../src/store.mjs';

const [home, startAt, status, ids] = process.argv.slice(2);
const store = new Store({ home, maxStoredRuns: 1e6 });
while (Date.now() < Number(startAt)); // start together

const won = [];
for (const id of ids.split(',')) {
  const { changed } = await store.updateRun(id, { status });
  if (changed) won.push(id);
}
let created = 0;
for (let i = 0; i < 20; i++) {
  if (await store.createRun({ caller: 'claude', target: 'codex', cwd: '/work/probe', prompt: 'x' }, { maxActive: 3 })) created++;
}
process.stdout.write(JSON.stringify({ won, created }));
