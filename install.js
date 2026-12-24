#!/usr/bin/env node
// Sets up Savy: the helper your browser talks to, and the MCP server your AI apps talk to.
import { homedir, platform } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, cpSync, writeFileSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { clients } from './clients.js';

const root = dirname(realpathSync(fileURLToPath(import.meta.url))), flags = process.argv.slice(2);
const known = ['--uninstall', '--no-ai', '--help', ...Object.keys(clients).map(c => `--${c}`)], odd = flags.find(f => !known.includes(f));
if (flags.includes('--help') || odd) {
  if (odd) console.error(`Savy does not know ${odd}.\n`);
  console.log(`npx savy-mcp                 set up Savy and connect every AI app found here
npx savy-mcp --claude        connect only the apps you name:
                             ${Object.keys(clients).map(c => `--${c}`).join(' ')}
npx savy-mcp --no-ai         set up the browser helper only
npx savy-mcp --uninstall     disconnect everything, keep your saves`);
  process.exit(odd ? 1 : 0);
}
const home = process.env.SAVY_HOME || join(homedir(), '.savy'), app = join(home, 'app'), mcp = join(app, 'server', 'mcp.js');
const HOST = 'com.savy.host', FIREFOX_ID = 'savy@vaibhav9526.github.io';
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 16)) { console.error(`Savy needs Node 22.16 or newer. You have ${process.version}.`); process.exit(1); }

const mac = platform() === 'darwin', linux = platform() === 'linux';
if (!mac && !linux) { console.error('The installer supports macOS and Linux for now.'); process.exit(1); }
const base = mac ? join(homedir(), 'Library/Application Support') : join(homedir(), '.config');
const browsers = mac
  ? { Chrome: 'Google/Chrome', 'Chrome Beta': 'Google/Chrome Beta', Chromium: 'Chromium', Brave: 'BraveSoftware/Brave-Browser', Edge: 'Microsoft Edge', Arc: 'Arc/User Data', Vivaldi: 'Vivaldi' }
  : { Chrome: 'google-chrome', Chromium: 'chromium', Brave: 'BraveSoftware/Brave-Browser', Edge: 'microsoft-edge', Vivaldi: 'vivaldi' };
const dirs = process.env.SAVY_BROWSER_DIR ? { Test: process.env.SAVY_BROWSER_DIR }
  : Object.fromEntries(Object.entries(browsers).map(([n, d]) => [n, join(base, d)]).filter(([, d]) => existsSync(d)));

// Firefox keeps its list of helpers in its own place, and names the extension differently.
const fox = process.env.SAVY_FIREFOX_DIR || (process.env.SAVY_BROWSER_DIR ? null : mac
  ? (['Mozilla', 'Firefox'].some(d => existsSync(join(base, d))) || existsSync('/Applications/Firefox.app')) && join(base, 'Mozilla/NativeMessagingHosts')
  : existsSync(join(homedir(), '.mozilla')) && join(homedir(), '.mozilla/native-messaging-hosts'));

if (flags.includes('--uninstall')) {
  if (fox) rmSync(join(fox, `${HOST}.json`), { force: true });
  for (const d of Object.values(dirs)) rmSync(join(d, 'NativeMessagingHosts', `${HOST}.json`), { force: true });
  for (const c of Object.values(clients)) {
    if (!c.found()) continue;
    try { if (c.remove()) console.log(`✓ Disconnected from ${c.name}`); } catch (e) { console.log(`✗ ${c.name}: ${e.message}`); }
  }
  rmSync(app, { recursive: true, force: true });
  rmSync(join(home, 'extension'), { recursive: true, force: true });
  console.log(`Savy's helper is removed. Your saves are still in ${home}. Delete that folder yourself if you want them gone.`);
  process.exit(0);
}

// The helper runs from ~/.savy, because macOS can block Chrome from starting programs inside Documents.
rmSync(app, { recursive: true, force: true });
mkdirSync(app, { recursive: true, mode: 0o700 });
cpSync(join(root, 'server'), join(app, 'server'), { recursive: true });
writeFileSync(join(app, 'package.json'), '{"type":"module"}');
const sh = s => `'${s.replace(/'/g, `'\\''`)}'`;
const launcher = join(app, 'savy-host');
writeFileSync(launcher, `#!/bin/sh\nSAVY_HOME=${sh(home)} exec ${sh(process.execPath)} --no-warnings ${sh(join(app, 'server', 'host.js'))}\n`, { mode: 0o755 });

const { extensionId } = JSON.parse(readFileSync(join(root, 'extension-id.json'), 'utf8'));
for (const [name, d] of Object.entries(dirs)) {
  mkdirSync(join(d, 'NativeMessagingHosts'), { recursive: true });
  writeFileSync(join(d, 'NativeMessagingHosts', `${HOST}.json`), JSON.stringify({ name: HOST, description: 'Savy local library', path: launcher, type: 'stdio', allowed_origins: [`chrome-extension://${extensionId}/`] }, null, 2));
  console.log(`✓ Connected to ${name}`);
}
if (fox) {
  mkdirSync(fox, { recursive: true });
  writeFileSync(join(fox, `${HOST}.json`), JSON.stringify({ name: HOST, description: 'Savy local library', path: launcher, type: 'stdio', allowed_extensions: [FIREFOX_ID] }, null, 2));
  console.log('✓ Connected to Firefox');
}
if (!fox && !Object.keys(dirs).length) console.log('No supported browser found.');

const server = { command: process.execPath, args: ['--no-warnings', mcp] };
const named = Object.keys(clients).filter(c => flags.includes(`--${c}`));
const chosen = flags.includes('--no-ai') ? [] : named.length ? named : Object.keys(clients).filter(c => clients[c].found());
let connected = 0;
for (const c of chosen) {
  try { clients[c].add(server); connected++; console.log(`✓ Connected to ${clients[c].name}`); }
  catch (e) { console.log(`✗ ${clients[c].name}: ${e.message}`); }
}

// npx runs from a cache that gets cleared, so the extension needs a home that stays.
let extension = join(root, 'extension');
if (!existsSync(join(root, '.git'))) {
  extension = join(home, 'extension');
  rmSync(extension, { recursive: true, force: true });
  cpSync(join(root, 'extension'), extension, { recursive: true });
}
console.log(`
${connected ? 'Restart your AI app, then ask it about anything you saved.' : 'No AI app was connected.'}
For any other MCP app, add this to its settings:
  ${JSON.stringify({ mcpServers: { savy: server } })}

Chrome, Edge, Brave, Arc, Vivaldi: open chrome://extensions, turn on Developer mode, choose "Load unpacked" and pick
  ${extension}
`);
