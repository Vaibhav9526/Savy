import { call } from './lib/native.js';
import { settings } from './lib/save.js';
import { h, icon, ago, when, favicon, picture, later, plural, ask, SETUP, toneOf, mood, still, firefox } from './lib/ui.js';

const $ = id => document.getElementById(id);
const sheet = $('sheet'), panel = $('panel'), PAGE = 48;
const state = { view: 'saves', category: '', query: '', filter: '', sort: '', session: '', collection: '', count: PAGE };
let picked = null;
let info = null, turn = 0;
$('glass').append(icon('search'));

const snackBox = $('snack');
let snackTimer;
function snack(text, action, run) {
  const s = snackBox, host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  clearTimeout(snackTimer); host.append(s); s.hidden = false;
  s.replaceChildren(h('span', {}, text), ...(action ? [h('button', { onclick: () => { s.hidden = true; run(); } }, action)] : []));
  snackTimer = setTimeout(() => { s.hidden = true; }, action ? 7000 : 3000);
}
const copy = (text, done) => navigator.clipboard.writeText(text).then(() => snack(done));
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { e.offline ? setup() : snack(e.message); } };
const patch = (id, p) => call('update', { id, patch: p });

// ---- the bot ----
// Savy sits in the sidebar. At rest it reports what is going on; it reacts briefly to what you do.
const face = $('bot').firstElementChild;
let botTimer, botTurn = 0;
async function wear(name, line, mine = ++botTurn) {
  const next = new Image(); next.src = mood(name);
  const ready = await next.decode().then(() => true, () => false);
  if (mine !== botTurn) return;
  $('line').textContent = line;
  if (!ready || face.src === next.src) return;
  face.src = next.src;
  if (!still.matches) face.animate([{ transform: 'translateY(5px) scale(1.04,.94)' }, { transform: 'translateY(-5px) scale(.98,1.03)', offset: .5 }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
}
function rest() {
  if (!info) return wear('wave', 'Hi. One step left.');
  const { waiting } = info.queue;
  if (waiting) return wear('reading', `Reading ${plural(waiting, 'page')}. Carry on.`);
  if (info.changed) return wear('shocked', `${plural(info.changed, 'page')} changed. Look.`);
  if (!info.total) return wear('mascot', 'Hands free. Feed me a tab.');
  wear('mascot', `${plural(info.total, 'tab')}. All safe.`);
}
function react(name, line) {
  clearTimeout(botTimer);
  botTimer = setTimeout(() => { botTimer = null; rest(); }, 3200);
  wear(name, line);
}
const HELLO = [['wave', 'Hi.'], ['cool', 'I remember everything.'], ['thinking', 'You have opened this one before.'], ['love', 'Close a tab. I dare you.'], ['happy', 'That tickles.'], ['sleep', 'Five more minutes.']];
let hello = 0;
$('bot').onclick = () => react(...HELLO[hello++ % HELLO.length]);

// ---- sidebar ----
const go = place => { Object.assign(state, { view: 'saves', category: '', collection: '', session: '', filter: '', count: PAGE }, place); render(); };
const square = name => h('span.dot', { style: `--own:${toneOf(name)}`, title: name });
function folders() {
  $('folders').replaceChildren(...info.categories.map(c => h('button.folder', { 'aria-pressed': String(state.view === 'saves' && !state.collection && state.category === c.name), onclick: () => go({ category: c.name }) }, square(c.name), c.name, h('span', {}, c.count))));
  $('nav-saves').setAttribute('aria-pressed', String(state.view === 'saves' && !state.collection && !state.category));
  for (const view of ['history', 'collections', 'recap']) $(`nav-${view}`).setAttribute('aria-pressed', String(state.view === view || (view === 'collections' && !!state.collection)));
  if (!botTimer) rest();
}

// ---- list ----
function cover(s) {
  const box = h('div.cover'), fallback = () => box.replaceChildren(favicon(s));
  s.cover ? box.append(picture(s.cover, '', fallback)) : fallback();
  if (s.cover?.shot) box.classList.add('shot');
  return box;
}
const meta = s => h('div.meta', {}, favicon(s), h('span', {}, `${(s.site || s.domain).replace(/^en\./, '')}, ${ago(s.created_at, 'narrow')}`), square(s.category));
function marked(snip) {
  return snip.replace(/(^|\s)(#{1,6}|\||```|>)(?=\s)/g, '$1').split(/(\u0002[^\u0003]*\u0003)/).map(p => p[0] === '\u0002' ? h('mark', {}, p.slice(1, -1)) : p.replace(/[\u0002\u0003]/g, ''));
}
const starButton = s => h('button.btn.icon.star', { 'aria-pressed': String(s.starred), 'aria-label': `Star ${s.title}`, onclick: guard(async e => {
  const b = e.currentTarget; s.starred = !s.starred; if (s.starred) react('love', 'Good taste.'); await patch(s.id, { starred: s.starred }); b.setAttribute('aria-pressed', String(s.starred)); }) }, icon('star'));
const flag = s => s.changed ? h('span.flag', {}, s.changed) : null;
function choose(e, s) {
  if (!picked) return show(s.id);
  picked.has(s.id) ? picked.delete(s.id) : picked.add(s.id);
  e.currentTarget.setAttribute('aria-pressed', String(picked.has(s.id))); pickBar();
}
const pressed = s => picked ? String(picked.has(s.id)) : null;
const card = s => h('article.card', {}, h('button.open', { 'aria-pressed': pressed(s), onclick: e => choose(e, s) }, cover(s), h('div.body', {}, h('h2', {}, s.title), flag(s), meta(s))), picked ? null : starButton(s));
const row = s => h('article.row', {}, h('button.open', { 'aria-pressed': pressed(s), onclick: e => choose(e, s) }, cover(s), h('div', {}, h('h2', {}, s.title), meta(s), flag(s), h('p', {}, s.snippet ? marked(s.snippet) : s.summary || ''))));

const FILTERS = { '': null, unread: ['Not opened', { unread: true }], starred: ['Starred', { starred: true }], video: ['Videos', { has: 'video' }], changed: ['Changed', { changed: true }],
  pdf: ['PDFs', { has: 'file' }], note: ['With a note', { has: 'note' }], highlight: ['With highlights', { has: 'highlight' }], reminder: ['With a reminder', { reminder: true }], watched: ['Watched pages', { watched: true }], archived: ['Archived', { archived: true }], trashed: ['Trash', { trashed: true }] };
const MAIN = ['unread', 'starred', 'video', 'changed'];
function tools(total) {
  const setFilter = k => { state.filter = k; state.count = PAGE; render(); };
  return h('div.tools', {},
    MAIN.map(k => h('button.btn', { 'aria-pressed': String(state.filter === k), onclick: () => setFilter(state.filter === k ? '' : k) }, FILTERS[k][0], k === 'changed' && info.changed ? ` ${info.changed}` : null)),
    h('select.field', { 'aria-label': 'More filters', onchange: e => setFilter(e.target.value) }, h('option', { value: '', selected: MAIN.includes(state.filter) || !state.filter }, 'More filters'), Object.entries(FILTERS).filter(([k]) => k && !MAIN.includes(k)).map(([k, [label]]) => h('option', { value: k, selected: k === state.filter }, label))),
    info.sessions.length ? h('select.field', { 'aria-label': 'Saved window', onchange: e => { state.session = e.target.value; render(); } }, h('option', { value: '' }, 'Saved windows'), info.sessions.map(s => h('option', { value: s.name, selected: state.session === s.name }, `${s.name} (${s.count})`))) : null,
    h('select.field', { 'aria-label': 'Sort', onchange: e => { state.sort = e.target.value; render(); } }, [['', state.query ? 'Best match' : 'Newest'], ...(state.query ? [['newest', 'Newest']] : []), ['oldest', 'Oldest'], ['title', 'Title']].map(([v, t]) => h('option', { value: v, selected: v === state.sort }, t))),
    h('span.total', {}, plural(total, 'tab')), h('button.btn', { 'aria-pressed': String(!!picked), onclick: () => { picked = picked ? null : new Set(); pickBar(); render(); } }, picked ? 'Stop selecting' : 'Select'));
}

// ---- selecting several ----
function pickBar() {
  const bar = $('picked'), n = picked?.size || 0, all = fn => guard(async () => { for (const id of picked) await patch(id, fn); picked = null; pickBar(); render(); });
  bar.hidden = !n;
  if (n) bar.replaceChildren(h('b', {}, `${n} selected`), h('button.btn.main', { onclick: () => addTo([...picked], () => { picked = null; pickBar(); render(); }) }, 'Add to collection'), h('button.btn', { onclick: all({ archived: true }) }, 'Archive'), h('button.btn', { onclick: all({ deleted: true }) }, 'Move to trash'));
}
function modal(title, ...content) {
  const d = $('modal');
  d.setAttribute('aria-label', title);
  d.replaceChildren(h('div.head', {}, h('h2', {}, title), h('button.btn.icon', { 'aria-label': 'Close', onclick: () => d.close() }, icon('close'))), ...content);
  if (!d.open) d.showModal();
  return d;
}
const addTo = guard(async (ids, done) => {
  const list = await call('collections');
  const put = guard(async name => { await call('collection', { name, add: ids }); $('modal').close(); snack(`Added to ${name}`); react('happy', 'Filed.'); done(); });
  modal('Add to collection', h('form.line', { onsubmit: e => { e.preventDefault(); const v = e.target.name.value.trim(); if (v) put(v); } }, h('input.field', { name: 'name', placeholder: 'New collection, such as Japan trip', 'aria-label': 'New collection name', autocomplete: 'off', maxLength: 60 }), h('button.btn.main', {}, 'Create')),
    h('div.pick', {}, list.map(c => h('button', { onclick: () => put(c.name) }, h('b', {}, c.name), h('span.soft', {}, plural(c.count, 'tab'))))));
});

// ---- collections ----
const openCollection = name => { Object.assign(state, { view: 'saves', category: '', query: '', filter: '', session: '', collection: name, count: PAGE }); $('q').value = ''; render(); };
async function collections(mine) {
  const list = await call('collections');
  if (mine !== turn) return;
  sheet.replaceChildren(...(list.length ? [h('div.title', {}, h('h1', {}, 'Collections')), h('div.stacks', {}, list.map(c => h('button.stack', { onclick: () => openCollection(c.name) },
    h('div.fan', {}, c.top.length ? c.top.map(cover) : h('div.cover')), h('div.body', {}, h('h2', {}, c.name), h('span.soft', {}, plural(c.count, 'tab'))))))]
    : [empty('thinking', 'Group tabs that belong together', 'A trip, a purchase, some research. Then ask Claude to compare or sum up the whole group.', h('button.btn.main', { onclick: () => { state.view = 'saves'; picked = new Set(); render(); } }, 'Pick some tabs'))]));
}
function collectionHead(total) {
  const name = state.collection;
  let sure = false;
  return h('div.title', {}, h('h1', {}, name), h('div.line', {},
    h('button.btn.main', { disabled: !total, onclick: () => copy(`Use Savy to read my collection "${name}", then `, 'Prompt copied. Paste it into your chat.') }, icon('chat'), 'Ask in chat'),
    h('button.btn', { onclick: () => modal('Rename collection', h('form.line', { onsubmit: guard(async e => { e.preventDefault(); const v = e.target.name.value.trim(); if (!v) return; await call('collection', { name, rename: v }); $('modal').close(); openCollection(v); }) }, h('input.field', { name: 'name', value: name, 'aria-label': 'Name', maxLength: 60 }), h('button.btn.main', {}, 'Rename'))) }, 'Rename'),
    h('button.btn', { title: 'The tabs stay in your library', onclick: guard(async e => { if (!sure) { sure = true; e.currentTarget.textContent = 'Delete, keep the tabs'; return; } await call('collection', { name, delete: true }); state.collection = ''; state.view = 'collections'; render(); }) }, 'Delete')));
}

// ---- recap ----
async function recap(mine) {
  const r = await call('recap');
  if (mine !== turn) return;
  const small = s => h('button.item', { onclick: () => show(s.id) }, cover(s), h('span', {}, h('b', {}, s.title), h('span.soft', {}, `${s.site || s.domain}, ${ago(s.created_at)}`)));
  const part = (title, kids) => kids.length ? h('section', {}, h('h3', {}, title), h('div.items', {}, kids)) : null;
  const diff = r.saved - r.before;
  sheet.replaceChildren(h('div.recap', {}, h('p.headline', {}, r.saved ? `You saved ${plural(r.saved, 'tab')} this week${r.categories[1] ? `, mostly ${r.categories[0].name}` : ''}.` : 'You have not saved anything this week.'),
    h('p.soft', {}, [r.before && (diff ? `${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than the week before.` : 'Same as the week before.'), r.opened ? `You went back to ${plural(r.opened, 'saved tab')}.` : 'You have not gone back to any yet.'].filter(Boolean).join(' ')),
    part('Worth reading', r.worth.map(small)), part('Pages that changed', r.changes.map(c => h('button.item.text', { onclick: () => show(c.save_id) }, h('span', {}, h('b', {}, c.summary), h('span.soft', {}, `${c.title}, ${ago(c.at)}`))))),
    part('Coming back soon', r.coming.map(s => h('button.item.text', { onclick: () => show(s.id) }, h('span', {}, h('b', {}, s.title), h('span.soft', {}, when(s.remind_at)))))),
    part('Saved long ago, never opened', r.forgotten.map(small))));
}

// ---- bookmarks ----
const importBookmarks = guard(async () => {
  if (!await chrome.permissions.request({ permissions: ['bookmarks'], ...(firefox && { data_collection: ['bookmarksInfo'] }) })) return snack('Savy needs that permission to see your bookmarks.');
  if (!chrome.bookmarks) return snack('Permission granted. Reload this page, then import again.');
  const groups = [];
  (function walk(nodes, name) {
    for (const n of nodes) if (n.children) { const items = n.children.filter(c => /^https?:/.test(c.url || '')); if (items.length) groups.push({ name: n.title || 'Bookmarks', items }); walk(n.children); }
  })(await chrome.bookmarks.getTree());
  if (!groups.length) return snack('There are no bookmarks in this browser profile.');
  const on = new Set(groups), group = h('input', { type: 'checkbox', role: 'switch', checked: true }), go = h('button.btn.main', {});
  const count = () => { const n = [...on].reduce((t, g) => t + g.items.length, 0); go.textContent = `Import ${plural(n, 'bookmark')}`; go.disabled = !n; };
  go.onclick = guard(async () => {
    go.disabled = true;
    const r = await call('import_links', { items: [...on].flatMap(g => g.items.map(b => ({ url: b.url, title: b.title || b.url, at: b.dateAdded, collection: group.checked ? g.name : undefined }))) });
    $('modal').close(); $('settings').close(); snack(`${plural(r.added, 'bookmark')} added${r.known ? `, ${r.known} already here` : ''}`); ask({ type: 'work' }); clear();
  });
  modal('Import bookmarks', h('p.soft', {}, 'They show up right away. Savy then reads each page in a minimized window, three at a time, so you can search inside them.'),
    h('div.checks', {}, groups.map(g => h('label', {}, h('input', { type: 'checkbox', checked: true, onchange: e => { e.target.checked ? on.add(g) : on.delete(g); count(); } }), h('b', {}, g.name), h('span.soft', {}, g.items.length)))),
    h('label.switch', {}, h('span', {}, h('b', {}, 'Make a collection from each folder')), group), h('div.line', {}, go));
  count();
});
const progress = guard(async () => {
  const { waiting } = info.queue, now = await settings();
  return waiting ? h('div.again', {}, h('p', {}, now.paused ? `Paused with ${plural(waiting, 'page')} left to read.` : `Reading ${plural(waiting, 'page')} in the background.`), h('button.btn', { onclick: async () => { await chrome.storage.local.set({ settings: { ...now, paused: !now.paused } }); if (now.paused) ask({ type: 'work' }); render(); } }, now.paused ? 'Resume' : 'Pause')) : null;
});
function empty(img, title, text, ...more) { return h('div.empty', {}, h('img', { src: mood(img), alt: '' }), h('h2', {}, title), h('p.soft', {}, text), ...more); }

const render = guard(async () => {
  const mine = ++turn;
  info = await call('overview');
  if (mine !== turn) return;
  document.title = 'Savy';
  folders();
  if (state.view !== 'saves') { if (picked) { picked = null; pickBar(); } await { history, collections, recap }[state.view](mine); if (mine === turn) { if (lastPlace !== state.view && state.view === 'recap') react('cool', 'Your week. I took notes.'); arrive(state.view); } return; }
  const args = { query: state.query, category: state.category, session: state.session, collection: state.collection, sort: state.sort, limit: state.count, ...FILTERS[state.filter]?.[1] };
  const plain = !state.query && !state.filter && !state.category && !state.session && !state.collection;
  const [r, again] = await Promise.all([call('search', args), plain && info.total > 5 ? call('resurface') : null]);
  const bar = await progress();
  if (mine !== turn) return;
  const out = [], close = r.close || [];
  out.push(state.collection ? collectionHead(r.total) : h('div.title', {}, h('h1', {}, state.query ? 'Search' : state.category || 'Library')));
  if (info.total + info.archived + info.trashed) out.push(tools(r.total));
  if (bar) out.push(bar);
  if (r.corrected) out.push(h('p.fixed', {}, 'Showing results for ', h('b', {}, r.corrected)));
  if (state.session && r.total) out.push(h('div.again', {}, h('p', {}, h('b', {}, state.session)), h('button.btn.main', { onclick: guard(async () => { const all = await call('search', { session: state.session, limit: 200 }); reopen(all.items.map(s => s.url)); }) }, `Reopen ${plural(r.total, 'tab')}`)));
  if (state.filter === 'trashed' && r.total) out.push(h('div.again', {}, h('p', {}, 'Tabs stay here for 30 days, then they are deleted for good.'), h('button.btn', { onclick: e => { const b = e.currentTarget; if (b.dataset.sure) return guard(async () => { await call('purge', { all: true }); render(); })(); b.dataset.sure = 1; b.textContent = `Delete ${r.total} for good`; } }, 'Empty trash')));
  if (again) out.push(h('div.again', {}, h('p', {}, `Saved ${ago(again.created_at)} and not opened since: `, h('b', {}, again.title)), h('button.btn', { onclick: () => patch(again.id, { archived: true }).then(render) }, 'Archive'), h('button.btn.main', { onclick: () => show(again.id) }, 'Read it')));
  if (r.items.length) {
    out.push(h(state.query ? 'div.rows' : 'div.grid', {}, r.items.map(state.query ? row : card)));
    if (r.total > r.items.length && state.count < 200) out.push(h('div.more', {}, h('button.btn', { onclick: () => { state.count = Math.min(200, state.count + PAGE); render(); } }, 'Show more')));
    else if (r.total > r.items.length) out.push(h('p.soft.more', {}, 'Showing the first 200. Search or pick a category to narrow this down.'));
  } else if (close.length) { /* the rough matches below say it all */ }
  else if (state.collection && !state.filter && !state.query) out.push(empty('sleep', 'Nothing in here yet', 'Choose Select above any list of tabs, then add them to this collection.'));
  else if (plain) out.push(empty('mascot', 'Give Savy a tab', 'Click the Savy button on any page, or press Alt+S. Or start with the bookmarks you already have.', h('button.btn.main', { onclick: importBookmarks }, 'Import bookmarks')));
  else out.push(empty(state.query ? 'shocked' : 'sleep', state.query ? 'No saved tab says that' : 'Nothing here yet', state.query ? 'Try fewer words, or part of the site name.' : 'Tabs show up here as you save and sort them.', h('button.btn', { onclick: clear }, 'Show all tabs')));
  if (close.length) out.push(h('section.close', {}, h('h2', {}, r.items.length ? 'Also close to that' : 'Nothing says exactly that. These come close.'), h('div.rows', {}, close.map(row))));
  sheet.replaceChildren(...out);
  arrive([state.category, state.collection, state.filter, state.session].join('|'));
  if (state.query && !r.items.length) close.length ? react('thinking', 'Not exact. Close, though.') : react('shocked', 'Never seen it.');
});
let lastPlace = null;
/** Cards rise in when you go somewhere new, not on every refresh. */
function arrive(place) {
  if (place === lastPlace) return;
  lastPlace = place;
  if (still.matches) return;
  sheet.querySelectorAll('.card, .row, .stack, .recap > *, .history details').forEach((el, i) => i < 16 && el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: i * 28, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }));
}
function clear() { Object.assign(state, { view: 'saves', category: '', query: '', filter: '', session: '', collection: '', sort: '', count: PAGE }); $('q').value = ''; render(); }
const reopen = list => { const safe = list.filter(u => /^https?:/.test(u)); if (safe.length) chrome.windows.create({ url: safe }); };

// ---- tab history ----
async function history(mine) {
  const list = await call('snapshots');
  if (mine !== turn) return;
  sheet.replaceChildren(h('section.history', {}, h('h1', {}, 'Tab history'),
    h('p.soft', {}, 'Every five minutes Savy notes which tabs are open, so a crash or a closed window costs you nothing. Private windows are never included.'),
    list.length ? list.map((s, i) => h('details', { open: i === 0 }, h('summary', {}, h('b', {}, when(s.taken_at)), h('span.soft', {}, plural(s.tabs.length, 'tab')), h('button.btn', { onclick: e => { e.preventDefault(); reopen(s.tabs.map(t => t.url)); } }, 'Reopen all')),
      h('ul', {}, s.tabs.map(t => h('li', {}, h('a', { href: safeUrl(t.url), target: '_blank', rel: 'noreferrer' }, t.title)))))) : empty('sleep', 'No history yet', 'The first snapshot arrives within a few minutes.')));
}
const safeUrl = u => /^https?:/.test(u) ? u : undefined;

// ---- one save ----
const seconds = t => t.split(':').reduce((n, x) => n * 60 + +x, 0);
function reader(text, url) {
  const film = /^https:\/\/www\.youtube\.com\/watch\?/.test(url) ? url : null;
  const out = h('div.reader');
  const inline = t => t.split(/(`[^`]+`)/).map(p => /^`.+`$/.test(p) ? h('code', {}, p.slice(1, -1)) : p);
  text.slice(0, 250000).split(/(```\n[\s\S]*?\n```)/).forEach((part, i) => {
    if (i % 2) return out.append(h('pre', {}, h('code', {}, part.slice(4, -4))));
    for (const block of part.split(/\n{2,}/)) {
      const b = block.trim(), lines = b.split('\n');
      if (!b) continue;
      const head = b.match(/^(#{1,6}) (.+)/);
      if (head) out.append(h(head[1].length < 3 ? 'h3' : 'h4', {}, inline(head[2])));
      else if (/^\[[\d:]+\] /.test(b)) { const [, t, said] = b.match(/^\[([\d:]+)\] ([\s\S]*)/); out.append(h('p.said', {}, film ? h('a', { href: `${film}&t=${seconds(t)}s`, target: '_blank', rel: 'noreferrer' }, t) : h('span', {}, t), h('span', {}, said))); }
      else if (b.startsWith('> ')) out.append(h('blockquote', {}, inline(b.slice(2))));
      else if (lines.every(l => l.startsWith('|'))) out.append(h('div.table', {}, h('table', {}, lines.map(l => h('tr', {}, l.slice(1, -1).split('|').map(c => h('td', {}, inline(c.trim()))))))));
      else if (lines.every(l => /^(-|\d+\.) /.test(l))) out.append(h('ul', {}, lines.map(l => h('li', {}, inline(l.replace(/^- /, ''))))));
      else out.append(h('p', {}, lines.flatMap((l, n) => n ? [h('br'), ...inline(l)] : inline(l))));
    }
  });
  return out;
}
const show = guard(async id => {
  const s = await call('get', { id });
  if (!s.opened_at) patch(id, { opened: true });
  window.history.replaceState(null, '', `#save=${id}`);
  const change = (p, done) => guard(async () => { await patch(id, p); if (done) snack(done); render(); })();
  const leave = (p, text, undo) => guard(async () => { await patch(id, p); panel.close(); render(); if (p.deleted) react('sad', 'Gone. You have 30 days.'); snack(text, 'Undo', () => patch(id, undo).then(render)); })();
  const images = s.media.filter(m => ['shot', 'cover', 'image'].includes(m.type)), videos = s.media.filter(m => m.type === 'video'), audio = s.media.filter(m => m.type === 'audio');
  const views = {
    ...(s.changes.length && { [`Changes ${s.changes.length}`]: () => h('div.changes', {}, s.changes.map(c => h('section', {}, h('h3', {}, c.summary), h('p.soft', {}, when(c.at)), c.added.length ? h('ul.new', {}, c.added.slice(0, 12).map(l => h('li', {}, l))) : null, c.removed.length ? h('ul.gone', {}, c.removed.slice(0, 12).map(l => h('li', {}, h('del', {}, l)))) : null))) }),
    Read: () => s.text ? reader(s.text, s.url) : h('p.soft', {}, s.kind === 'pdf' ? 'The PDF file is saved. Ask about it in chat, or open the original above.' : 'Only the link was saved, because this page does not let extensions read it.'),
    ...(images.length && { [`Images ${images.length}`]: () => h('div.shots', {}, images.map(m => h('a', { href: safeUrl(m.url), target: '_blank', rel: 'noreferrer', title: m.title }, picture({ id: m.id, local: !!m.file, url: m.url }, m.title, i => i.closest('a')?.remove())))) }),
    ...(videos.length && { [`Videos ${videos.length}`]: () => h('div.films', {}, videos.map(m => { const box = h('div.cover', {}, icon('play')); if (m.poster) box.replaceChildren(picture({ url: m.poster }, '', () => box.replaceChildren(icon('play')))); return h('a', { href: safeUrl(m.url), target: '_blank', rel: 'noreferrer' }, box, h('b', {}, m.title || m.url), m.duration ? h('span.soft', {}, m.duration) : null); })) }),
    ...(audio.length && { [`Audio ${audio.length}`]: () => h('div.links', {}, audio.map(m => h('a', { href: safeUrl(m.url), target: '_blank', rel: 'noreferrer' }, m.title || m.url))) }),
    ...(s.links.length && { [`Links ${s.links.length}`]: () => h('div.links', {}, s.links.map(l => h('a', { href: safeUrl(l.url), target: '_blank', rel: 'noreferrer', title: l.url }, l.text || l.url))) }),
    ...(s.highlights.length && { [`Highlights ${s.highlights.length}`]: () => h('div.quotes', {}, s.highlights.map(q => { const d = h('div', {}, h('p', {}, q.text), h('button.btn.icon', { 'aria-label': 'Remove highlight', onclick: () => { d.remove(); change({ remove_highlight: q.id }); } }, icon('close'))); return d; })) }),
  };
  const body = h('div'), tabs = h('div.tabs', { role: 'group', 'aria-label': 'Saved content' });
  const pick = name => { body.replaceChildren(views[name]()); tabs.replaceChildren(...Object.keys(views).map(n => h('button.btn', { 'aria-pressed': String(n === name), onclick: () => pick(n) }, n))); };
  pick(s.changed ? Object.keys(views)[0] : 'Read');
  if (s.changed) patch(id, { seen: true });
  const local = s.remind_at ? new Date(s.remind_at - new Date(s.remind_at).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  const facts = Object.entries(s.facts);
  panel.replaceChildren(
    h('div.top', {},
      s.deleted_at ? h('button.btn.main', { onclick: () => leave({ deleted: false }, 'Restored', { deleted: true }) }, 'Restore') : h('a.btn.main', { href: safeUrl(s.url), target: '_blank', rel: 'noreferrer' }, 'Open page'),
      h('button.btn', { title: 'Copy a prompt for Claude or any MCP client', onclick: () => copy(`Use Savy to read save #${s.id} ("${s.title}"), then help me with it: `, 'Prompt copied. Paste it into your chat.') }, icon('chat'), 'Ask in chat'),
      starButton(s),
      h('button.btn.icon', { 'aria-label': s.archived ? 'Move out of archive' : 'Archive', title: s.archived ? 'Move out of archive' : 'Archive', 'aria-pressed': String(s.archived), onclick: () => leave({ archived: !s.archived }, s.archived ? 'Back in your library' : 'Archived', { archived: s.archived }) }, icon('archive')),
      s.deleted_at ? null : h('button.btn.icon', { 'aria-label': 'Move to trash', title: 'Move to trash', onclick: () => leave({ deleted: true }, 'Moved to trash', { deleted: false }) }, icon('trash')),
      h('button.btn.icon', { 'aria-label': 'Close', onclick: () => panel.close() }, icon('close'))),
    h('div.in', {}, h('h2.big', {}, s.title),
      h('div.meta', {}, favicon(s), h('span', {}, [s.site, s.author !== s.site && s.author, s.words > 200 && s.kind !== 'video' && `${Math.max(1, Math.round(s.words / 230))} min read`, `saved ${ago(s.created_at)}`].filter(Boolean).join(', '))),
      s.summary ? h('p.lead', {}, s.summary) : null,
      facts.length ? h('dl.facts', {}, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, Array.isArray(v) ? v.join(', ') : v)])) : null,
      h('div.form', {},
        h('label.wide', {}, 'Note', h('textarea.field', { rows: 2, value: s.note, placeholder: 'Why did you save this?', onchange: e => change({ note: e.target.value }, 'Note saved') })),
        h('label', {}, 'Category', h('input.field', { value: s.category, list: 'cats', onchange: e => change({ category: e.target.value }, 'Moved') }), h('datalist', { id: 'cats' }, info.all_categories.map(c => h('option', { value: c })))),
        h('label', {}, 'Tags, separated by commas', h('input.field', { value: s.tags.join(', '), onchange: e => change({ tags: e.target.value.split(',') }, 'Tags saved') })),
        h('label', {}, 'Bring it back', h('input.field', { type: 'datetime-local', value: local, onchange: e => change({ remind_at: e.target.value ? new Date(e.target.value).getTime() : null }, e.target.value ? 'Reminder set' : 'Reminder cleared') })),
        h('label.switch', {}, h('span', {}, h('b', {}, 'Watch for changes'), h('span.soft', {}, s.watch && s.checked_at ? `Checked ${ago(s.checked_at)}` : 'Checks daily: price, stock, text')), h('input', { type: 'checkbox', role: 'switch', checked: s.watch, onchange: e => change({ watch: e.target.checked }, e.target.checked ? 'Savy will tell you when it changes' : 'Stopped watching') })),
        h('div.wide.chips', {}, h('span', {}, 'Collections'), s.collections.map(c => { const el = h('span.chip', {}, h('button', { onclick: () => { panel.close(); openCollection(c); } }, c), h('button', { 'aria-label': `Take out of ${c}`, onclick: guard(async () => { await call('collection', { name: c, remove: [id] }); el.remove(); render(); }) }, icon('close'))); return el; }), h('button.btn', { onclick: () => addTo([id], () => show(id)) }, 'Add'))),
      tabs, body,
      s.related.length ? h('div.related', {}, h('h3', {}, 'Related'), s.related.map(r => h('button', { onclick: () => show(r.id) }, favicon(r), h('span', {}, r.title)))) : null));
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
});
panel.onclose = () => window.history.replaceState(null, '', location.pathname);
for (const d of [panel, $('settings'), $('modal')]) d.addEventListener('click', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } });

// ---- setup and settings ----
const command = text => h('div.cmd', {}, h('code', {}, text), h('button.btn', { onclick: () => copy(text, 'Copied') }, 'Copy'));
async function setup() {
  const { outbox = [] } = await chrome.storage.local.get('outbox');
  $('folders').replaceChildren();
  rest();
  sheet.replaceChildren(h('section.setup', {}, h('h1', {}, 'One command to finish'),
    h('p', {}, 'Savy keeps your library on this computer, not in a cloud account. A small helper writes it to disk, and that same library is what your AI chat reads.'),
    h('ol', {}, h('li', {}, 'Install Node 22.16 or newer, then run this in a terminal. It also connects the AI apps on this computer, such as Claude, Codex and Cursor.', command(SETUP)), h('li', {}, 'Come back here and check the connection.')),
    h('button.btn.main', { onclick: guard(async () => { await call('ping'); await ask({ type: 'flush' }); await start(); }) }, 'Check connection'),
    outbox.length ? h('p.soft', { style: 'margin-top:16px' }, `${plural(outbox.length, 'tab')} waiting in your browser. They move into your library as soon as the helper is connected.`) : null));
}
$('nav-settings').onclick = async () => {
  const d = $('settings'), now = await settings();
  const toggle = (key, title, text) => h('label.switch', {}, h('span', {}, h('b', {}, title), h('span.soft', {}, text)), h('input', { type: 'checkbox', role: 'switch', checked: now[key], onchange: async e => { now[key] = e.target.checked; await chrome.storage.local.set({ settings: now }); } }));
  const save = (format, ext) => guard(async () => { const text = await call('export', { format }); const a = h('a', { href: URL.createObjectURL(new Blob([text])), download: `savy-${new Date().toISOString().slice(0, 10)}.${ext}` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
  d.replaceChildren(h('div.head', {}, h('h2', {}, 'Settings'), h('button.btn.icon', { 'aria-label': 'Close', onclick: () => d.close() }, icon('close'))),
    toggle('images', 'Keep images offline', 'Up to 24 per page, so they survive if the site goes away.'), toggle('shots', 'Take a screenshot', 'Of the visible part of the tab you are on.'), toggle('safety', 'Tab history', 'Note which tabs are open every five minutes.'), toggle('recap', 'Weekly recap', 'A notification on Monday morning.'),
    h('h3', {}, 'Bookmarks'), h('div.line', {}, h('button.btn', { onclick: importBookmarks }, 'Import from this browser')),
    h('h3', {}, 'Chat with your saves'), h('p.soft', {}, 'Run this once in a terminal, restart your AI app, then ask it about anything you saved.'), command(SETUP),
    h('h3', {}, 'Search from the address bar'), h('p.soft', {}, `Type savy, press ${firefox ? 'Space' : 'Tab'}, then type what you remember.`),
    h('h3', {}, 'Your data'), h('p.soft', {}, info ? `Everything is in ${info.home}` : 'The helper is not connected yet.'),
    h('div.line', {}, h('button.btn', { onclick: save('md', 'md') }, 'Export Markdown'), h('button.btn', { onclick: save('json', 'json') }, 'Export JSON'), h('button.btn', { onclick: () => firefox ? chrome.commands.openShortcutSettings() : chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) }, 'Change shortcuts')));
  d.showModal();
};
$('nav-saves').onclick = () => { $('q').value = ''; go({ query: '' }); };
for (const view of ['history', 'collections', 'recap']) $(`nav-${view}`).onclick = () => { $('q').value = ''; go({ view, query: '' }); };

let typing;
$('q').oninput = e => { clearTimeout(typing); typing = setTimeout(() => { Object.assign(state, { view: 'saves', query: e.target.value.trim(), count: PAGE }); render(); }, 130); };
$('find').onsubmit = e => e.preventDefault();
addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.closest('input, textarea, select, dialog')) { e.preventDefault(); $('q').focus(); $('q').select(); }
  if (e.key === 'Escape' && e.target === $('q')) { if (state.query) clear(); else $('q').blur(); }
});
let refresh;
chrome.runtime.onMessage.addListener(m => { if (m.type !== 'changed' || refresh) return; refresh = setTimeout(() => { refresh = null; if (!document.querySelector('dialog[open]') && !picked) render(); }, 600); });
function route() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.has('q')) { Object.assign(state, { view: 'saves', query: p.get('q') }); $('q').value = state.query; render(); }
  if (p.has('recap')) { state.view = 'recap'; render(); }
  if (p.has('save')) show(+p.get('save'));
}
addEventListener('hashchange', route);
async function start() {
  await render();
  if (info) route();
}
start();
