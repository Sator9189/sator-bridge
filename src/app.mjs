// The dashboard: copies the page next to the data and builds a small Mac app around it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { GuardError } from './guards.mjs';
import { atomicWrite } from './store.mjs';

const exec = promisify(execFile);
const source = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const BUNDLE_ID = 'local.sator-bridge.dashboard';
const { version } = JSON.parse(fs.readFileSync(source('package.json'), 'utf8'));

const NAMES = { en: 'Sator Bridge', ru: 'Мост агентов' };

/** The page must lie beside state.js: a page opened from disk may load only scripts next to it. */
export function installDashboard(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const [from, to] of [['index.html', 'dashboard.html'], ['app.js', 'app.js'], ['styles.css', 'styles.css']]) {
    atomicWrite(path.join(home, to), fs.readFileSync(source(`dashboard/${from}`), 'utf8'));
  }
  return path.join(home, 'dashboard.html');
}

export async function openFile(file) {
  const command = { darwin: 'open', linux: 'xdg-open' }[process.platform];
  if (command) await exec(command, [file]).catch(() => {}); // the path is printed anyway
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function infoPlist({ home, lang }) {
  const values = {
    CFBundleIdentifier: BUNDLE_ID, CFBundleName: NAMES[lang], CFBundleDisplayName: NAMES[lang], CFBundleExecutable: 'dashboard', CFBundleIconFile: 'icon',
    CFBundlePackageType: 'APPL', CFBundleShortVersionString: version, CFBundleDevelopmentRegion: lang, LSMinimumSystemVersion: '12.0', BridgeHome: home, BridgeLanguage: lang,
  };
  const rows = Object.entries(values).map(([k, v]) => `  <key>${k}</key><string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${rows}
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`;
}

/** Builds the app on this Mac, so it needs no download and no developer signature. Returns its path. */
export async function buildApp({ home, dir = path.join(os.homedir(), 'Applications'), lang = 'en' }) {
  if (process.platform !== 'darwin') throw new GuardError('bad_input', 'The app is for macOS only. Use: sator-bridge dashboard');
  if (!NAMES[lang]) throw new GuardError('bad_input', `--lang must be one of: ${Object.keys(NAMES).join(', ')}.`);
  const compiler = await exec('/usr/bin/xcrun', ['--find', 'swiftc']).then((r) => r.stdout.trim(), () => null);
  if (!compiler) throw new GuardError('bad_input', 'The Swift compiler is missing. Install it with "xcode-select --install", or use: sator-bridge dashboard');

  const folder = path.resolve(dir);
  const target = path.join(folder, `${NAMES[lang]}.app`);
  if (fs.existsSync(target) && !readOr(path.join(target, 'Contents/Info.plist')).includes(BUNDLE_ID)) {
    throw new GuardError('bad_input', `${target} is another program, choose a different folder with --dir.`);
  }
  installDashboard(home);
  fs.mkdirSync(folder, { recursive: true });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sator-bridge-app-'));
  try {
    const bundle = path.join(temp, 'new.app');
    const contents = path.join(bundle, 'Contents');
    const binary = path.join(contents, 'MacOS', 'dashboard');
    const icons = path.join(temp, 'icon.iconset');
    for (const d of [path.dirname(binary), path.join(contents, 'Resources'), icons]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(contents, 'Info.plist'), infoPlist({ home, lang }));
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    await exec('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-O', '-target', `${arch}-apple-macosx12.0`, source('macapp/main.swift'), '-o', binary]);
    await exec(binary, ['--make-icon', icons]);
    await exec('/usr/bin/iconutil', ['-c', 'icns', icons, '-o', path.join(contents, 'Resources', 'icon.icns')]);
    await exec('/usr/bin/codesign', ['--force', '--sign', '-', bundle]);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(bundle, target, { recursive: true }); // a rename does not work between disks
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return target;
}

function readOr(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
