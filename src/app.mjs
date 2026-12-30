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
const packageVersion = () => JSON.parse(fs.readFileSync(source('package.json'), 'utf8')).version;

const NAME = 'SATOR BRIDGE';
export const APP_BUNDLE = `${NAME}.app`;
const LANGUAGES = ['en', 'ru'];
const SWIFT_SOURCES = ['macapp/main.swift', 'macapp/notch.swift'];

const PAGE_FILES = [['index.html', 'dashboard.html'], ['app.js', 'app.js'], ['styles.css', 'styles.css']];
const pageFile = (name) => fs.readFileSync(source(`dashboard/${name}`), 'utf8');

/** The page must lie beside state.js: a page opened from disk may load only scripts next to it. */
export function installDashboard(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const [from, to] of PAGE_FILES) atomicWrite(path.join(home, to), pageFile(from));
  return path.join(home, 'dashboard.html');
}

/** Whether the installed page is the one of this version: 'current', 'old' or 'missing'. */
export function dashboardState(home) {
  if (!fs.existsSync(path.join(home, 'dashboard.html'))) return 'missing';
  return PAGE_FILES.every(([from, to]) => fs.existsSync(path.join(home, to)) && fs.readFileSync(path.join(home, to), 'utf8') === pageFile(from)) ? 'current' : 'old';
}

export async function openFile(file) {
  const command = { darwin: 'open', linux: 'xdg-open' }[process.platform];
  if (command) await exec(command, [file]).catch(() => {}); // the path is printed anyway
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function infoPlist({ home, lang, node = process.execPath }) {
  const values = {
    CFBundleIdentifier: BUNDLE_ID, CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleExecutable: 'dashboard', CFBundleIconFile: 'icon',
    CFBundlePackageType: 'APPL', CFBundleShortVersionString: packageVersion(), CFBundleDevelopmentRegion: lang, LSMinimumSystemVersion: '12.0',
    NSHumanReadableCopyright: 'Copyright © 2026 SATOR (github.com/Sator9189)', BridgeHome: home, BridgeLanguage: lang,
    BridgeNode: node, BridgeScript: source('bin/sator-bridge.mjs'), // the button Stop runs "cancel"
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

export const findSwiftCompiler = () => exec('/usr/bin/xcrun', ['--find', 'swiftc']).then((r) => r.stdout.trim() || null, () => null);

export function appLanguage(env = process.env) {
  const tag = String(env.LC_ALL || env.LC_MESSAGES || env.LANG || '').toLowerCase();
  return tag.startsWith('ru') ? 'ru' : 'en';
}

/** Whether dir holds our current Mac app: 'missing', 'foreign', 'old' or 'current'. */
export function appState({ home, dir = path.join(os.homedir(), 'Applications'), lang = 'en', node = process.execPath }) {
  const target = path.join(path.resolve(dir), APP_BUNDLE);
  if (!fs.existsSync(target)) return { state: 'missing', target };
  const plist = readOr(path.join(target, 'Contents/Info.plist'));
  if (!plist.includes(BUNDLE_ID)) return { state: 'foreign', target };
  const binary = path.join(target, 'Contents/MacOS/dashboard');
  if (plist !== infoPlist({ home, lang, node }) || !fs.existsSync(binary)) return { state: 'old', target };
  const builtAt = fs.statSync(binary).mtimeMs;
  const newestSource = Math.max(...SWIFT_SOURCES.map((f) => fs.statSync(source(f)).mtimeMs));
  return { state: builtAt >= newestSource ? 'current' : 'old', target };
}

/** Builds the app on this Mac, so it needs no download and no developer signature. Returns its path. */
export async function buildApp({ home, dir = path.join(os.homedir(), 'Applications'), lang = 'en', node = process.execPath, compiler } = {}) {
  if (process.platform !== 'darwin') throw new GuardError('bad_input', 'The app is for macOS only. Use: sator-bridge dashboard');
  if (!LANGUAGES.includes(lang)) throw new GuardError('bad_input', `--lang must be one of: ${LANGUAGES.join(', ')}.`);
  const swiftc = compiler === undefined ? await findSwiftCompiler() : compiler;
  if (!swiftc) throw new GuardError('bad_input', 'The Swift compiler is missing. Install it with "xcode-select --install", or use: sator-bridge dashboard');

  const folder = path.resolve(dir);
  const target = path.join(folder, APP_BUNDLE);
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
    fs.writeFileSync(path.join(contents, 'Info.plist'), infoPlist({ home, lang, node }));
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    await exec('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-O', '-target', `${arch}-apple-macosx12.0`, ...SWIFT_SOURCES.map(source), '-o', binary]);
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
