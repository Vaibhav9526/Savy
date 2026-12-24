#!/usr/bin/env node
// Packs extension/ for Firefox, ready for addons.mozilla.org. Usage: node build-firefox.js
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url)), out = join(root, 'dist'), dir = join(out, 'firefox');
const m = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8'));
delete m.key; delete m.minimum_chrome_version;
m.background = { scripts: ['background.js'], type: 'module' };
m.browser_specific_settings = { gecko: {
  id: 'savy@vaibhav9526.github.io', // must match install.js, and can never change once published
  strict_min_version: '140.0',
  // Mozilla counts Savy's own helper as "outside the browser", so what it stores has to be declared.
  data_collection_permissions: { required: ['browsingActivity', 'websiteContent'], optional: ['bookmarksInfo'] },
} };

rmSync(dir, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'extension'), dir, { recursive: true, filter: f => !f.endsWith('.DS_Store') });
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
const zip = join(out, `savy-firefox-${m.version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qrX', zip, '.'], { cwd: dir });
console.log(zip);
