import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mac = process.platform === 'darwin', script = join(import.meta.dirname, '..', 'install.js');
test('installer connects, repairs, spares unreadable settings and uninstalls', () => {
  const home = mkdtempSync(join(tmpdir(), 'savy-install-')), base = join(home, mac ? 'Library/Application Support' : '.config');
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { HOME: home, PATH: join(home, 'bin'), SAVY_BROWSER_DIR: join(home, 'browser') } });
  const read = p => JSON.parse(readFileSync(p, 'utf8'));
  try {
    const bin = join(home, 'bin'), log = join(home, 'log'); mkdirSync(bin);
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 });
    for (const d of [join(base, 'Claude'), join(base, 'Code/User'), join(home, '.cursor'), join(home, 'dots')]) mkdirSync(d, { recursive: true });
    const desktop = join(base, 'Claude/claude_desktop_config.json'), code = join(base, 'Code/User/mcp.json'), cursor = join(home, '.cursor/mcp.json'), real = join(home, 'dots/mcp.json');
    writeFileSync(desktop, '{"theme":"dark","mcpServers":{"other":{"command":"x"}}}');
    writeFileSync(code, '{ // mine\n "servers": {} }');
    writeFileSync(real, ''); symlinkSync(real, cursor);

    const first = run(); assert.equal(first.status, 0, first.stderr);
    const c = read(desktop); assert.equal(c.theme, 'dark'); assert.equal(c.mcpServers.other.command, 'x');
    assert.ok(existsSync(c.mcpServers.savy.args.at(-1)));
    assert.deepEqual(Object.keys(read(`${desktop}.before-savy`).mcpServers), ['other']);
    assert.match(first.stdout, /✗ VS Code: .*left alone/); assert.match(readFileSync(code, 'utf8'), /mine/);
    assert.ok(lstatSync(cursor).isSymbolicLink()); assert.ok(read(real).mcpServers.savy);
    assert.match(readFileSync(log, 'utf8'), /mcp add --scope user savy -- /);
    assert.ok(!existsSync(join(home, '.gemini')), 'apps that are not there stay that way');

    assert.equal(run('--nope').status, 1);
    assert.equal(run('--uninstall').status, 0);
    assert.deepEqual(read(desktop), { theme: 'dark', mcpServers: { other: { command: 'x' } } });
    assert.ok(!existsSync(join(home, '.savy/app'))); assert.ok(!read(real).mcpServers.savy);
    const helper = run('--no-ai'); assert.equal(helper.status, 0); assert.ok(!read(desktop).mcpServers.savy);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
