import { call } from './lib/native.js';
import { savable } from './lib/save.js';
import { h, icon, ago, favicon, later, plural, ask, mood } from './lib/ui.js';

const $ = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const all = (await chrome.tabs.query({ currentWindow: true })).filter(t => savable(t) && !t.incognito);
const picked = all.filter(t => t.highlighted);
let current = null, online = true;

$('title').textContent = tab?.title || 'This tab';
try { $('where').textContent = new URL(tab.url).hostname.replace(/^www\./, ''); } catch { /* new tab */ }
$('library').onclick = () => ask({ type: 'library' }).then(() => close());

function say(text, bad) { $('status').hidden = !text; $('status').textContent = text; $('status').classList.toggle('bad', !!bad); }
/** Savy shows how it went. */
async function face(name) {
  const img = new Image(); img.src = mood(name);
  try { await img.decode(); } catch { return; }
  const b = $('bot'); b.src = img.src; b.classList.remove('happy'); void b.offsetWidth; b.classList.add('happy');
}
function busy(on) { document.querySelectorAll('#action button, #more button').forEach(b => { b.disabled = on; }); }
function actions() {
  const can = tab && savable(tab) && !tab.incognito;
  $('action').replaceChildren(
    h('button.btn.main', { disabled: !can, onclick: () => save([tab.id]) }, current ? 'Refresh copy' : 'Save tab'),
    h('button.btn', { disabled: !can, onclick: () => save([tab.id], { close: true }) }, 'Save and close'));
  $('more').replaceChildren(...(all.length > 1 ? [
    h('button.btn', { onclick: () => session(false) }, `Save ${picked.length > 1 ? picked.length + ' selected' : `all ${all.length}`} tabs`),
    h('button.btn', { onclick: () => session(true) }, 'Save them and close')] : []));
  if (!can) face('shocked');
  if (!can) say(tab?.incognito ? 'Savy does not save private tabs.' : 'Browser pages cannot be saved.');
}
const session = close => save((picked.length > 1 ? picked : all).map(t => t.id), {
  close, session: `Window, ${new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` });

chrome.runtime.onMessage.addListener(m => { if (m.type === 'progress' && m.total > 1) say(`Saving ${m.done + 1} of ${m.total}`); });
async function save(ids, options = {}) {
  busy(true); face('thinking'); say(ids.length > 1 ? `Saving ${plural(ids.length, 'tab')}` : 'Saving everything on this page');
  try {
    const { results, closed } = await ask({ type: 'save', ids, options });
    const failed = results.filter(r => r.error), queued = results.some(r => r.queued), links = results.filter(r => r.partial && !r.queued).length;
    if (failed.length) say(`${plural(failed.length, 'tab')} could not be saved: ${failed[0].error}`, true);
    else if (queued) say('Kept in your browser for now. Open the library to finish setup.');
    else if (ids.length > 1) say(`${plural(results.length, 'tab')} saved${closed ? `, ${closed} closed` : ''}.${links ? ` ${links} as links only, because those pages cannot be read.` : ''}`);
    else say(links ? "Link saved. This page does not let extensions read it." : `Filed under ${results[0].save.category}.`);
    face(failed.length ? 'sad' : queued ? 'sleep' : 'happy');
    if (ids.length === 1 && results[0].save && !queued) { current = results[0].save; await details(); }
    await list();
  } catch (e) { say(e.message, true); face('sad'); }
  actions();
}

async function details() {
  const { all_categories, categories, collections } = await call('overview');
  const names = [...new Set([current.category, ...all_categories, ...categories.map(c => c.name)])];
  const patch = p => call('update', { id: current.id, patch: p }).then(s => { current = s; }, e => say(e.message, true));
  $('details').hidden = false;
  $('details').replaceChildren(
    h('select.field', { 'aria-label': 'Category', onchange: e => patch({ category: e.target.value }) }, names.map(n => h('option', { value: n, selected: n === current.category }, n))),
    h('select.field', { 'aria-label': 'Remind me', onchange: e => patch({ remind_at: e.target.value ? later(e.target.value) : null }) },
      [['', 'No reminder'], ['tonight', 'Tonight'], ['tomorrow', 'Tomorrow'], ['week', 'Next week'], ['month', 'Next month']].map(([v, t]) => h('option', { value: v }, v === '' && current.remind_at ? 'Reminder set' : t))),
    h('input.field', { list: 'groups', placeholder: current.collections.length ? `In ${current.collections.join(', ')}` : 'Add to a collection', 'aria-label': 'Add to a collection', style: 'grid-column:1/-1', onchange: async e => { const name = e.target.value.trim(); if (!name) return; await call('collection', { name, add: [current.id] }); e.target.value = ''; e.target.placeholder = `Added to ${name}`; } }), h('datalist', { id: 'groups' }, collections.map(c => h('option', { value: c }))),
    h('textarea.field', { rows: 2, placeholder: 'Why did you save this?', 'aria-label': 'Note', value: current.note, onchange: e => patch({ note: e.target.value }) }));
}
$('details').onsubmit = e => e.preventDefault();

let turn = 0;
async function list(query = '') {
  if (!online) return;
  const mine = ++turn;
  // Chrome limits popups to 600px, so recent saves give way to the details of this one.
  if (!query && current) return $('results').replaceChildren();
  const r = await call('search', { query, limit: query ? 6 : 3 });
  if (mine !== turn) return;
  const items = [...r.items, ...(query ? r.close || [] : [])].slice(0, 6);
  $('results').replaceChildren(...(items.length ? items.map(s => h('li', {}, h('button', { title: s.title, onclick: () => ask({ type: 'library', hash: `#save=${s.id}` }).then(() => close()) }, favicon(s), h('b', {}, s.title), h('small', {}, ago(s.created_at))))) : query ? [h('li', {}, h('p', {}, 'Nothing saved matches that.'))] : []));
}
$('find').q.oninput = e => list(e.target.value);
$('find').onsubmit = e => { e.preventDefault(); ask({ type: 'library', hash: `#q=${encodeURIComponent(e.target.q.value)}` }).then(() => close()); };

actions();
try {
  const o = await call('overview');
  $('count').textContent = plural(o.total, 'saved tab');
  if (tab?.url) current = await call('find', { url: tab.url });
  if (current) { face('cool'); say(`Saved ${ago(current.updated_at)} in ${current.category}.`); await details(); actions(); }
  await list();
} catch {
  online = false; $('find').hidden = true; $('count').textContent = 'Setup not finished';
  if (tab && savable(tab)) say('Savy’s helper is not connected yet. Tabs you save now wait in your browser until it is.');
}
