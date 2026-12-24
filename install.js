#!/usr/bin/env node
// Sets up Savy's local helper. Usage: node install.js [--claude] [--codex] [--uninstall]
import { homedir, platform } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, cpSync, writeFileSync, rmSync, readFileSync } from 'node:fs';

const root = dirname(fileURLToPath(import.meta.url)), flags = process.argv.slice(2);
const home = process.env.SAVY_HOME || join(homedir(), '.savy'), app = join(home, 'app'), mcp = join(app, 'server', 'mcp.js');
const HOST = 'com.savy.host';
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

if (flags.includes('--uninstall')) {
  for (const d of Object.values(dirs)) rmSync(join(d, 'NativeMessagingHosts', `${HOST}.json`), { force: true });
  rmSync(app, { recursive: true, force: true });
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
if (!Object.keys(dirs).length) console.log('No supported browser found.');

const clients = { claude: ['mcp', 'add', '--scope', 'user', 'savy', '--', process.execPath, '--no-warnings', mcp], codex: ['mcp', 'add', 'savy', '--', process.execPath, '--no-warnings', mcp] };
for (const [cli, args] of Object.entries(clients)) {
  if (!flags.includes(`--${cli}`)) continue;
  const r = spawnSync(cli, args, { encoding: 'utf8' });
  if (r.status === 0) console.log(`✓ Added to ${cli}`);
  else if (/already exists/i.test(r.stderr + r.stdout)) console.log(`✓ Already in ${cli}`);
  else console.log(`✗ Could not add to ${cli}: ${(r.stderr || r.error?.message || '').trim()}`);
}
console.log(`
Load the extension: open chrome://extensions, turn on Developer mode, choose "Load unpacked" and pick
  ${join(root, 'extension')}

Chat with your saves:
  Claude Code     claude mcp add --scope user savy -- "${process.execPath}" --no-warnings "${mcp}"
  Codex           codex mcp add savy -- "${process.execPath}" --no-warnings "${mcp}"
  Other clients   ${JSON.stringify({ mcpServers: { savy: { command: process.execPath, args: ['--no-warnings', mcp] } } })}
`);
