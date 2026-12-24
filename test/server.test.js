import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = process.env.SAVY_HOME = mkdtempSync(join(tmpdir(), 'savy-'));
const db = await import('../server/db.js');
after(() => { db.close(); rmSync(HOME, { recursive: true, force: true }); });
const long = s => (s + ' ').repeat(40);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('saves, categorises and dedupes by clean URL', () => {
  const a = db.save({ url: 'https://react.dev/learn?utm_source=x#top', title: 'Learn React hooks', text: long('React hooks let a function component keep state.'), media: [{ type: 'image', url: 'https://react.dev/a.png' }] });
  const b = db.save({ url: 'https://react.dev/learn', title: 'Learn React hooks', text: long('React hooks let a function component keep state!') });
  assert.equal(a.save.id, b.save.id); assert.equal(b.existed, true); assert.equal(a.save.category, 'Code'); assert.equal(a.wanted.length, 1);
  assert.ok(a.save.tags.includes('hooks'));
});
test('a login wall never replaces a good copy', () => {
  const a = db.save({ url: 'https://news.example/story', title: 'Good story', text: long('The harbour bridge reopened after repairs.') });
  const b = db.save({ url: 'https://news.example/story', title: 'Please sign in', text: 'Sign in' });
  assert.equal(b.kept_old_copy, true); assert.match(db.get(a.save.id).text, /harbour/); assert.equal(b.save.title, 'Good story');
});
test('search: stems, prefixes, operators, loose fallback, hostile syntax', () => {
  const id = db.save({ url: 'https://shop.example/chair', title: 'Oak chair', text: long('Solid oak dining chairs.'), kind: 'product', facts: { price: '120 USD' }, media: [{ type: 'video', url: 'https://youtu.be/x' }] }).save.id;
  for (const q of ['chair', 'dini', 'site:shop.example', 'category:shopping oak', 'has:video', '"solid oak"', 'is:unread chairs'])
    assert.ok(db.search({ query: q }).items.some(i => i.id === id), q);
  assert.ok(db.search({ query: 'oak zeppelin' }).close.some(i => i.id === id));
  for (const q of ['"', 'a AND', 'NEAR(', '*', "x' OR 1=1 --", 'title:oak', '^(', '-']) assert.doesNotThrow(() => db.search({ query: q }), q);
});
test('corrections teach the category for that site, except on mixed sites', () => {
  const a = db.save({ url: 'https://studio.example/1', title: 'One' }); db.update(a.save.id, { category: 'design' });
  assert.equal(db.save({ url: 'https://studio.example/2', title: 'Two' }).save.category, 'Design');
  const g = db.save({ url: 'https://github.com/a/b', title: 'A' }); db.update(g.save.id, { category: 'Money' });
  assert.equal(db.save({ url: 'https://github.com/c/d', title: 'C' }).save.category, 'Code');
});
test('trash can be undone, purge removes files', () => {
  const { save, wanted } = db.save({ url: 'https://x.example/p', title: 'Purgeable', text: 'unique zanzibar', media: [{ type: 'image', url: 'https://x.example/i.png' }] });
  db.putAsset({ save_id: save.id, media_id: wanted[0].id, mime: 'image/png', data: PNG });
  const path = db.getAsset(wanted[0].id).path; assert.ok(existsSync(path));
  assert.equal(db.purge({ id: save.id }).purged, 0, 'only trashed saves can be purged');
  db.update(save.id, { deleted: true }); assert.equal(db.search({ query: 'zanzibar' }).total, 0);
  db.update(save.id, { deleted: false }); assert.equal(db.search({ query: 'zanzibar' }).total, 1);
  db.update(save.id, { deleted: true }); db.purge(); assert.ok(existsSync(path), 'recent trash is kept');
  db.purge({ all: true }); assert.ok(!existsSync(path));
});
test('huge text without punctuation is analysed quickly', () => {
  const t = Date.now(); db.save({ url: 'https://wall.example', title: 'Wall', text: 'word soup '.repeat(150000) }); assert.ok(Date.now() - t < 2000);
});
test('rough search: typos, meaning, and noise stays out', () => {
  const add = (n, title, text) => db.save({ url: `https://rough.example/${n}`, title, text }).save.id;
  const rest = add(1, 'Ten habits for deeper rest', long('Keep the bedroom cool, avoid caffeine and screens before bed at night.')), pasta = add(2, 'Weeknight spaghetti', long('Boil salted water, then toss with garlic and olive oil.'));
  const typo = db.search({ query: 'spagheti' }); assert.equal(typo.corrected, 'spaghetti'); assert.equal(typo.items[0].id, pasta);
  add(3, 'The old diner', long('A roadside diner with red stools and strong coffee.')); assert.equal(db.search({ query: 'italian dinner' }).corrected, null);
  assert.equal(db.search({ query: 'that thing about how to sleep better' }).close[0].id, rest);
  assert.equal(db.search({ query: 'quick italian dinner' }).close[0].id, pasta);
  assert.equal(db.search({ query: 'sleep better', category: 'Shopping' }).close.length, 0, 'filters still apply');
  assert.equal(db.search({ query: 'xqzv blorf' }).close.length, 0);
});
test('collections: create, filter, rename, delete keeps saves', () => {
  const a = db.save({ url: 'https://col.example/a', title: 'Kyoto guide', collection: 'Japan trip' }).save, b = db.save({ url: 'https://col.example/b', title: 'Rail pass' }).save;
  db.editCollection({ name: 'japan TRIP', add: [b.id] }); assert.equal(db.search({ collection: 'Japan trip' }).total, 2); assert.equal(db.search({ query: 'collection:"Japan trip" kyoto' }).total, 1);
  db.editCollection({ name: 'Japan trip', rename: 'Japan', remove: [b.id] }); assert.equal(db.collections()[0].name, 'Japan'); assert.equal(db.collections()[0].count, 1);
  db.editCollection({ name: 'Japan', delete: true }); assert.ok(db.get(a.id)); assert.throws(() => db.editCollection({ name: 'Nope', delete: true }));
});
test('watched pages: price, notice, no false alarm from numbers', () => {
  const page = (price, extra = '') => ({ url: 'https://w.example/lamp', title: 'Lamp', facts: { price }, text: long('A warm desk lamp for reading at night.') + `\nViewed by 5123 people in the last day ${price.length}\n` + extra });
  const id = db.save(page('49 EUR')).save.id; assert.equal(db.save(page('45 EUR')).change, null, 'not watched yet');
  db.update(id, { watch: true });
  assert.equal(db.save({ ...page('45 EUR'), text: page('45 EUR').text.replace('5123', '9') }).change, null);
  assert.match(db.save(page('39 EUR')).change, /dropped from 45 EUR to 39 EUR/); assert.match(db.save(page('39 EUR', 'Sorry, this lamp is sold out right now.')).change, /sold out/);
  assert.equal(db.search({ changed: true }).total, 1); db.update(id, { seen: true }); assert.equal(db.search({ changed: true }).total, 0);
});
test('queue: chat links go first, private addresses refused, bookmarks keep their date and fill in', () => {
  const at = Date.now() - 400 * 86400000, r = db.importLinks({ items: [{ url: 'https://bm.example/x', title: 'Old bookmark', at, collection: 'Recipes' }, { url: 'javascript:alert(1)', title: 'no' }, { url: 'https://react.dev/learn', title: 'dup' }] });
  assert.deepEqual(r, { added: 1, known: 1 });
  db.saveFromChat(['https://chat.example/a'], { note: 'why' });
  for (const u of ['http://localhost:3000', 'http://192.168.1.1/', 'http://[::1]/', 'file:///etc/passwd', 'http://router.local', 'https://a.com:8443/', 'http://2130706433/', 'nope']) assert.throws(() => db.saveFromChat([u]), u);
  const [c, b] = db.claim(); assert.equal(c.source, 'chat'); assert.equal(b.source, 'import'); assert.equal(db.claim().length, 0, 'work is not handed out twice');
  db.save({ url: b.url, title: 'Soup', text: long('A hearty lentil soup recipe with ingredients.') }); db.finish({ id: b.id });
  const s = db.findByUrl('https://bm.example/x'); assert.equal(s.created_at, at); assert.equal(s.partial, false); assert.deepEqual(s.collections, ['Recipes']); assert.equal(s.title, 'Soup');
  db.finish({ id: c.id, error: 'x' }); assert.equal(db.claim().length, 1); db.finish({ id: c.id, error: 'x' }); assert.equal(db.queueStatus().failed.length, 1);
});
test('recap counts this week', () => { const r = db.recap(); assert.ok(r.saved > 3); assert.ok(r.worth.length); assert.ok(r.changes.length); assert.ok(r.forgotten.length); });
test('due reminders fire once', () => {
  const id = db.save({ url: 'https://r.example', title: 'R', remind_at: Date.now() - 5 }).save.id;
  assert.deepEqual(db.dueReminders().map(r => r.id), [id]); assert.equal(db.dueReminders().length, 0);
});
test('library folder is private to the user', () => assert.equal(statSync(HOME).mode & 0o077, 0));

test('native host: split input frames and replies above 1 MB', async () => {
  const p = spawn(process.execPath, ['--no-warnings', 'server/host.js'], { env: { ...process.env, SAVY_HOME: HOME } });
  const text = 'long passage of words '.repeat(80000), got = new Map(), parts = [];
  let buf = Buffer.alloc(0), finish; const done = new Promise(r => { finish = r; });
  p.stdout.on('data', c => { buf = Buffer.concat([buf, c]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) { const n = buf.readUInt32LE(0); assert.ok(n < 1024 * 1024); const m = JSON.parse(buf.subarray(4, 4 + n)); buf = buf.subarray(4 + n);
      if (m.chunk) { parts.push(Buffer.from(m.chunk, 'base64')); if (parts.length === m.of) got.set(m.id, JSON.parse(Buffer.concat(parts))); } else got.set(m.id, m);
      if (got.size === 3) finish(); } });
  const enc = o => { const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
  const id = db.save({ url: 'https://big.example', title: 'Big' }).save.id;
  const all = Buffer.concat([enc({ id: 1, op: 'save', args: { url: 'https://big.example', title: 'Big', text } }), enc({ id: 2, op: 'get', args: { id } }), enc({ id: 3, op: 'constructor' })]);
  for (let i = 0; i < all.length; i += 65537) p.stdin.write(all.subarray(i, i + 65537));
  await done; p.stdin.end();
  assert.equal(got.get(2).result.text.length, text.length); assert.match(got.get(3).error, /Unknown operation/);
  assert.equal(await new Promise(r => p.on('exit', r)), 0);
});

test('MCP: handshake, tools, paging, images and errors', async () => {
  const p = spawn(process.execPath, ['--no-warnings', 'server/mcp.js'], { env: { ...process.env, SAVY_HOME: HOME } });
  let n = 0, rest = ''; const wait = new Map();
  p.stdout.on('data', d => { const l = (rest + d).split('\n'); rest = l.pop(); l.forEach(x => { const m = JSON.parse(x); wait.get(m.id)(m); }); });
  const rpc = (method, params) => new Promise(r => { wait.set(++n, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await rpc('tools/list')).result.tools.length, 13);
  const found = await tool('savy_search', { query: 'react hooks' }); assert.match(found.content[0].text, /react\.dev\/learn/);
  const big = db.findByUrl('https://big.example').id, page = await tool('savy_read', { id: big, max_chars: 1000 });
  assert.match(page.content[0].text, /next_offset: 1000/);
  const s = db.save({ url: 'https://img.example', title: 'Img' }).save; db.putAsset({ save_id: s.id, type: 'shot', mime: 'image/png', data: PNG });
  assert.equal((await tool('savy_view_image', { id: s.id })).content[0].type, 'image');
  assert.match((await tool('savy_update', { id: s.id, category: 'Design', add_tags: ['Moody Light'] })).content[0].text, /moody-light/);
  assert.match((await tool('savy_save', { urls: ['https://later.example/p'], collection: 'Later' })).content[0].text, /Queued 1/); assert.equal((await tool('savy_save', { urls: ['http://127.0.0.1/'] })).isError, true); assert.equal((await tool('savy_save', { urls: [5] })).isError, true);
  await tool('savy_edit_collection', { name: 'Compare', add: [s.id, big] }); assert.match((await tool('savy_read_collection', { name: 'compare' })).content[0].text, /2 saves[\s\S]*more characters/);
  assert.match((await tool('savy_recap', {})).content[0].text, /Saved \d+ this week/);
  assert.equal((await tool('savy_read', { id: 99999 })).isError, true); assert.equal((await tool('savy_read', { id: 'x' })).isError, true);
  assert.equal((await rpc('tools/call', { name: 'nope' })).error.code, -32602); assert.equal((await rpc('nope')).error.code, -32601);
  p.stdin.end();
});
