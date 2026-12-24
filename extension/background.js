import { call } from './lib/native.js';
import { saveTab, flush, savable, settings, loaded } from './lib/save.js';

const LIBRARY = chrome.runtime.getURL('library.html');
const changed = () => chrome.runtime.sendMessage({ type: 'changed' }).catch(() => {});
export async function openLibrary(hash = '') {
  const [tab] = await chrome.tabs.query({ url: LIBRARY + '*' });
  if (tab && !tab.incognito) { await chrome.tabs.update(tab.id, { active: true, ...(hash && { url: LIBRARY + hash }) }); return chrome.windows.update(tab.windowId, { focused: true }); }
  return chrome.tabs.create({ url: LIBRARY + hash });
}
async function badge(text, color = '#141414') {
  await chrome.action.setBadgeBackgroundColor({ color }); await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text });
  if (text && text !== '…') setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
}
async function toast(tabId, title, detail) {
  const png = await (await fetch(chrome.runtime.getURL('icons/128.png'))).arrayBuffer();
  const icon = `data:image/png;base64,${btoa(String.fromCharCode(...new Uint8Array(png)))}`;
  await chrome.scripting.executeScript({
    target: { tabId }, args: [title, detail, icon],
    func: (title, detail, icon) => {
      document.getElementById('savy-toast')?.remove();
      const host = document.createElement('div'); host.id = 'savy-toast';
      host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:16px;right:16px';
      // Inline styles, because Firefox does not let extensions share style sheets with a page.
      const root = host.attachShadow({ mode: 'closed' });
      const el = (t, css, props) => { const e = Object.assign(document.createElement(t), props); e.style.cssText = css; return e; };
      const box = el('div', 'display:flex;align-items:center;gap:12px;padding:12px 20px 12px 12px;background:#5db7ff;color:#0d0d0f;font:14px/1.4 ui-monospace,Menlo,monospace;max-width:340px;box-sizing:border-box', { role: 'status' });
      const text = el('section', 'min-width:0', {}), pic = el('img', 'width:44px;height:44px;flex:none', { alt: '', onerror() { this.remove(); } });
      pic.src = icon;
      text.append(el('b', 'display:block', { textContent: title }), el('span', 'overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical', { textContent: detail }));
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) box.animate([{ transform: 'translateY(-20px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.2,.8,.3,1)' });
      box.append(pic, text); root.append(box); document.documentElement.append(host);
      setTimeout(() => host.remove(), 3200);
    },
  }).catch(() => {});
}

/** Saves tabs one after another. Tabs are only closed once the helper confirms a full copy is on disk. */
async function saveMany(tabs, { close = false, session, ...extra } = {}) {
  const list = tabs.filter(savable), results = [], closable = [];
  badge('…');
  for (const [i, tab] of list.entries()) {
    chrome.runtime.sendMessage({ type: 'progress', done: i, total: list.length }).catch(() => {});
    try {
      const r = await saveTab(tab, { ...extra, ...(session && { session }) });
      results.push({ id: tab.id, save: r.save, existed: r.existed, queued: !!r.queued, partial: !!r.save.partial });
      if (close && !r.queued && !r.save.partial && !tab.pinned) closable.push({ tab, assets: r.assets });
    } catch (e) { results.push({ id: tab.id, error: e.message }); }
  }
  if (closable.length) {
    const win = closable[0].tab.windowId, open = await chrome.tabs.query({ windowId: win });
    if (open.length === closable.filter(c => c.tab.windowId === win).length) await chrome.tabs.create({ windowId: win, url: LIBRARY });
    // Images are fetched by the extension, not the page, so they keep downloading after the tab closes.
    await chrome.tabs.remove(closable.map(c => c.tab.id)).catch(() => {});
  }
  const good = results.filter(r => r.save).length;
  badge(good === results.length && good ? '✓' : '!', good === results.length && good ? '#141414' : '#b3261e');
  changed();
  return { results, closed: closable.length, skipped: tabs.length - list.length };
}
async function quickSave(close, extra) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;
  if (!savable(tab)) return badge('!', '#b3261e');
  const { results: [r], closed } = await saveMany([tab], { close, ...extra });
  if (closed) return;
  if (r.error) return toast(tab.id, 'Could not save this tab', r.error);
  if (r.queued) return toast(tab.id, 'Waiting for setup', 'Kept in your browser for now. Open Savy to finish setup.');
  if (r.partial) return toast(tab.id, 'Link saved', 'This page does not let extensions read it.');
  toast(tab.id, r.existed ? 'Copy refreshed' : `Saved to ${r.save.category}`, r.save.title);
}
async function saveLink(url) {
  badge('…');
  const tab = await chrome.tabs.create({ url, active: false });
  await loaded(tab.id); await new Promise(r => setTimeout(r, 800));
  try { const r = await saveTab(await chrome.tabs.get(tab.id)); await r.assets; badge('✓'); }
  catch { badge('!', '#b3261e'); }
  finally { chrome.tabs.remove(tab.id).catch(() => {}); changed(); }
}

// ---- background reading: links from chat, imported bookmarks and watched pages ----
let working = false;
async function readers() {
  const { readerWindow } = await chrome.storage.session.get('readerWindow');
  if (readerWindow && await chrome.windows.get(readerWindow).catch(() => null)) return readerWindow;
  const w = await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized' });
  await chrome.storage.session.set({ readerWindow: w.id });
  return w.id;
}
const samePlace = (a, b) => { const f = u => { const x = new URL(u); return x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/$/, ''); }; try { return f(a) === f(b); } catch { return true; } };
async function readOne(job, windowId) {
  let tab;
  try {
    tab = await chrome.tabs.create({ windowId, url: job.url, active: false });
    chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
    await loaded(tab.id); await new Promise(r => setTimeout(r, 1200));
    tab = await chrome.tabs.get(tab.id);
    if (job.source === 'watch' && !samePlace(tab.url, job.url)) {
      const r = await call('finish', { id: job.id, moved: tab.url });
      if (r.change) alertChange(r.save, r.change);
      return;
    }
    const r = await saveTab(tab, { ...job.extra, url: job.url }, { background: true });
    await r.assets; await call('finish', { id: job.id });
    if (r.change) alertChange(r.save, r.change);
  } catch (e) {
    if (e.offline) throw e;
    if (job.source === 'chat') await call('save', { ...job.extra, url: job.url, title: tab?.title || job.url, partial: true }).catch(() => {});
    await call('finish', { id: job.id, error: e.message });
  } finally { if (tab) chrome.tabs.remove(tab.id).catch(() => {}); changed(); }
}
const alertChange = (s, text) => chrome.notifications.create(`change:${s.id}`, { type: 'basic', iconUrl: 'icons/128.png', title: text, message: s.title, contextMessage: s.site });
async function work() {
  if (working || (await settings()).paused) return;
  working = true;
  let windowId = null;
  try {
    const lane = async () => {
      while (!(await settings()).paused) {
        const [job] = await call('claim', { limit: 1 });
        if (!job) return;
        windowId ??= readers();
        await readOne(job, await windowId);
      }
    };
    await Promise.all([lane(), lane(), lane()]);
  } catch { /* helper not reachable; the queue is on disk and picks up next minute */ }
  finally {
    working = false;
    if (windowId) { await chrome.windows.remove(await windowId).catch(() => {}); await chrome.storage.session.remove('readerWindow'); changed(); }
  }
}

async function weekly() {
  const now = new Date();
  if (now.getDay() !== 1 || now.getHours() < 9 || !(await settings()).recap) return;
  const key = now.toDateString();
  if ((await chrome.storage.local.get('recapSent')).recapSent === key) return;
  await chrome.storage.local.set({ recapSent: key });
  const r = await call('recap');
  if (r.saved + r.changes.length) chrome.notifications.create('recap', { type: 'basic', iconUrl: 'icons/128.png', title: `Your week: ${r.saved} saved, ${r.opened} reopened`, message: r.worth[0] ? `Worth reading: ${r.worth[0].title}` : 'Open your recap' });
}

async function snapshot() {
  if (!(await settings()).safety) return;
  const { readerWindow } = await chrome.storage.session.get('readerWindow');
  const tabs = (await chrome.tabs.query({})).filter(t => !t.incognito && t.windowId !== readerWindow && savable(t)).map(t => ({ title: t.title || t.url, url: t.url, window: t.windowId }));
  const key = JSON.stringify(tabs), { lastSnap } = await chrome.storage.session.get('lastSnap');
  if (!tabs.length || key === lastSnap) return;
  await call('snapshot', { tabs }); await chrome.storage.session.set({ lastSnap: key });
}
async function reminders() {
  for (const s of await call('due')) {
    chrome.notifications.create(`save:${s.id}`, { type: 'basic', iconUrl: 'icons/128.png', title: s.title, message: s.note || 'You asked Savy to bring this back.', contextMessage: s.site });
  }
}
async function tick() { try { await flush(); await snapshot(); await reminders(); await weekly(); } catch { /* helper not set up yet */ } }

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'page', title: 'Save this tab', contexts: ['page', 'image', 'video'] });
    chrome.contextMenus.create({ id: 'link', title: 'Save this link', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'quote', title: 'Save tab and highlight “%s”', contexts: ['selection'] });
  });
  if (reason === 'install') openLibrary();
});
const arm = async () => { if (!await chrome.alarms.get('tick')) chrome.alarms.create('tick', { delayInMinutes: 0.5, periodInMinutes: 5 }); if (!await chrome.alarms.get('work')) chrome.alarms.create('work', { delayInMinutes: 0.5, periodInMinutes: 1 }); };
arm();
chrome.runtime.onStartup.addListener(tick);
chrome.alarms.onAlarm.addListener(a => a.name === 'work' ? work() : tick());
chrome.notifications.onClicked.addListener(async id => {
  chrome.notifications.clear(id);
  if (id === 'recap') return openLibrary('#recap');
  if (id.startsWith('change:')) return openLibrary(`#save=${id.split(':')[1]}`);
  const s = await call('get', { id: +id.split(':')[1] });
  await chrome.tabs.create({ url: s.url }); call('update', { id: s.id, patch: { opened: true } });
});
chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId === 'link') saveLink(info.linkUrl);
  else quickSave(false, info.menuItemId === 'quote' ? { highlight: info.selectionText } : {});
});
chrome.commands.onCommand.addListener(c => c === 'open-library' ? openLibrary() : quickSave(c === 'save-close'));

const xml = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u001f]/g, ' ');
// Chrome reads suggestions as markup, Firefox shows them as they are.
const firefox = 'getBrowserInfo' in chrome.runtime;
const hint = s => firefox ? `${s.title} · ${s.domain || ''}` : `${xml(s.title)} <dim>${xml(s.domain || '')}</dim>`;
chrome.omnibox.setDefaultSuggestion({ description: firefox ? 'Search your saved tabs' : 'Search your saved tabs for “%s”' });
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  try { suggest((await call('search', { query: text, limit: 6 })).items.map(s => ({ content: s.url, description: hint(s) }))); } catch { suggest([]); }
});
chrome.omnibox.onInputEntered.addListener((text, where) => {
  const url = /^(https?|file):/.test(text) ? text : `${LIBRARY}#q=${encodeURIComponent(text)}`;
  where === 'currentTab' ? chrome.tabs.update({ url }) : chrome.tabs.create({ url, active: where === 'newForegroundTab' });
});
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  const run = {
    save: async () => saveMany(await Promise.all(m.ids.map(id => chrome.tabs.get(id))), m.options),
    library: () => openLibrary(m.hash).then(() => true),
    flush: () => flush(),
    work: async () => { work(); return true; },
  }[m.type];
  if (!run) return;
  run().then(r => respond({ ok: r }), e => respond({ error: e.message }));
  return true;
});
