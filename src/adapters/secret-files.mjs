// Which files count as secrets. Every adapter turns this list into the rules of its own CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SECRET_MASKS = Object.freeze([
  '*.pem', '*.key', '*.p12', '*.pfx', '*.ppk', '*.secret', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*',
  'secrets.*', 'credentials.json', '.env', '.env.*',
]);
export const SECRET_PATHS = Object.freeze(['~/.ssh', '~/.aws', '~/.netrc', '~/.pgpass']);

const SKIPPED_DIRS = new Set(['.git', 'node_modules']);
const NAME = new RegExp(`^(${SECRET_MASKS.map((m) => m.replace(/\./g, '\\.').replace(/\*/g, '.*')).join('|')})$`, 'i');

export const isSecretName = (name) => NAME.test(name);

export const secretHomePaths = (home = os.homedir()) => SECRET_PATHS.map((p) => path.join(home, p.slice(2)));

/**
 * Absolute paths of the secret files in a project, for a CLI that does not understand masks.
 * complete is false when the project is too large to be searched to the end.
 */
export function findSecretFiles(root, { maxEntries = 200_000, maxFound = 1000 } = {}) {
  const found = [];
  const queue = [root];
  let seen = 0;
  while (queue.length) {
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // the agent cannot read this folder either
    }
    for (const entry of entries) {
      if (++seen > maxEntries || found.length >= maxFound) return { found, complete: false };
      const file = path.join(dir, entry.name);
      if (isSecretName(entry.name)) found.push(file);
      else if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) queue.push(file);
    }
  }
  return { found, complete: true };
}
