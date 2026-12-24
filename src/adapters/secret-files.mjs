// Which files count as secrets. Every adapter turns this list into the rules of its own CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SECRET_MASKS = Object.freeze([
  '*.pem', '*.key', '*.p12', '*.pfx', '*.ppk', '*.secret', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*',
  'secrets.*', 'credentials.json', '.env', '.env.*', '.envrc',
]);
export const SECRET_PATHS = Object.freeze([
  '~/.ssh', '~/.aws', '~/.gnupg', '~/.netrc', '~/.pgpass', '~/.npmrc', '~/.git-credentials', '~/.config/gh',
  '~/.sator-bridge', // its backups of the agent settings may hold keys
  // Logins of the agents and the settings where keys of MCP servers live. The CLIs themselves still read them.
  '~/.claude.json', '~/.claude/.credentials.json', '~/.codex/auth.json', '~/.codex/config.toml',
  '~/.gemini/config/mcp_config.json', '~/.gemini/oauth_creds.json',
]);

const SKIPPED_DIRS = new Set(['.git', 'node_modules']);
const NAME = new RegExp(`^(${SECRET_MASKS.map((m) => m.replace(/\./g, '\\.').replace(/\*/g, '.*')).join('|')})$`, 'i');

export const isSecretName = (name) => NAME.test(name);

/** Absolute paths. bridgeDir is the folder of the bridge, which SATOR_BRIDGE_HOME may have moved. */
export function secretHomePaths(home = os.homedir(), bridgeDir = null) {
  const paths = SECRET_PATHS.map((p) => path.join(home, p.slice(2)));
  return bridgeDir && !paths.includes(bridgeDir) ? [...paths, bridgeDir] : paths;
}

/**
 * Absolute paths of the secret files under the given folders, for a CLI that does not understand masks.
 * The first folder is searched first. Links are followed, a file behind one is listed under both paths.
 * complete is false when there is too much to be searched to the end.
 */
export function findSecretFiles(roots, { maxEntries = 200_000, maxFound = 1000 } = {}) {
  const found = new Set();
  const queue = [roots].flat();
  const linked = []; // folders behind links wait until the project itself is done
  const links = [];
  const visited = new Set();
  let seen = 0;
  let complete = true;
  while (complete && queue.length + linked.length) {
    const dir = queue.length ? queue.shift() : linked.shift();
    if (visited.has(dir)) continue;
    visited.add(dir);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // the agent cannot read this folder either
    }
    for (const entry of entries) {
      if (++seen > maxEntries || found.size >= maxFound) {
        complete = false;
        break;
      }
      const file = path.join(dir, entry.name);
      if (isSecretName(entry.name)) found.add(file);
      else if (SKIPPED_DIRS.has(entry.name)) continue;
      else if (entry.isDirectory()) queue.push(file);
      else if (entry.isSymbolicLink()) {
        const target = followLink(file);
        if (target?.folder) {
          links.push([file, target.real]);
          linked.push(target.real);
        } else if (target && isSecretName(path.basename(target.real))) found.add(file).add(target.real);
      }
    }
  }
  for (const [link, real] of links) {
    if (found.size >= maxFound) break; // agy checks the real path anyway, the second one is only a safety net
    for (const file of [...found]) if (file.startsWith(`${real}/`)) found.add(link + file.slice(real.length));
  }
  return { found: [...found], complete };
}

function followLink(file) {
  try {
    const real = fs.realpathSync(file);
    return { real, folder: fs.statSync(real).isDirectory() };
  } catch {
    return null; // it points nowhere
  }
}
