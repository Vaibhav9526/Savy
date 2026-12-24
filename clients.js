// Connects Savy's MCP server to the AI apps on this computer, and disconnects it again.
import { homedir, platform } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, realpathSync, statSync } from 'node:fs';

const home = homedir(), base = platform() === 'darwin' ? join(home, 'Library/Application Support') : join(home, '.config');
const onPath = cmd => (process.env.PATH || '').split(delimiter).some(d => d && existsSync(join(d, cmd)));

const cli = (name, cmd, scope = []) => ({
  name, found: () => onPath(cmd),
  add(server) {
    // Replace an older entry, so running the setup again also repairs a stale path.
    spawnSync(cmd, ['mcp', 'remove', ...scope, 'savy'], { encoding: 'utf8' });
    const r = spawnSync(cmd, ['mcp', 'add', ...scope, 'savy', '--', server.command, ...server.args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error((r.stderr || r.error?.message || 'the command failed').trim().split('\n')[0]);
  },
  remove() { return spawnSync(cmd, ['mcp', 'remove', ...scope, 'savy'], { encoding: 'utf8' }).status === 0; },
});

const file = (name, dir, path, key = 'mcpServers', extra = {}) => ({
  name, found: () => existsSync(dir),
  add(server) { edit(path, c => { (c[key] ??= {}).savy = { ...extra, ...server }; return true; }); },
  remove() { return existsSync(path) && edit(path, c => { if (!c[key]?.savy) return false; delete c[key].savy; return true; }); },
});
/** Changes one JSON settings file. Keeps a backup, and refuses files it cannot read without losing something. */
function edit(path, change) {
  const there = existsSync(path), text = there ? readFileSync(path, 'utf8') : '';
  let config = {};
  if (text.trim()) {
    try { config = JSON.parse(text); } catch { throw new Error(`${path} has comments or is not valid JSON, so it was left alone`); }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${path} is not a settings object, so it was left alone`);
  }
  const before = JSON.stringify(config);
  if (!change(config)) return false;
  if (JSON.stringify(config) === before) return true;
  mkdirSync(dirname(path), { recursive: true });
  const target = there ? realpathSync(path) : path; // settings are often links into a dotfiles folder
  if (there) copyFileSync(target, `${target}.before-savy`);
  writeFileSync(`${target}.savy-tmp`, JSON.stringify(config, null, 2) + '\n', { mode: there ? statSync(target).mode & 0o777 : 0o600 });
  renameSync(`${target}.savy-tmp`, target);
  return true;
}

export const clients = {
  claude: cli('Claude Code', 'claude', ['--scope', 'user']),
  codex: cli('Codex', 'codex'),
  'claude-desktop': file('Claude Desktop', join(base, 'Claude'), join(base, 'Claude/claude_desktop_config.json')),
  cursor: file('Cursor', join(home, '.cursor'), join(home, '.cursor/mcp.json')),
  windsurf: file('Windsurf', join(home, '.codeium/windsurf'), join(home, '.codeium/windsurf/mcp_config.json')),
  vscode: file('VS Code', join(base, 'Code/User'), join(base, 'Code/User/mcp.json'), 'servers', { type: 'stdio' }),
  gemini: file('Gemini CLI', join(home, '.gemini'), join(home, '.gemini/settings.json')),
};
