import { call } from './native.js';

/** h('button.big', { onclick }, 'Save') */
export function h(spec, props = {}, ...kids) {
  const [tag, ...cls] = spec.split('.'), el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') || k in el && !k.startsWith('aria') && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
const PATHS = {
  star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z', open: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', close: 'M6 6l12 12M18 6L6 18', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4.5 4.5',
  chat: 'M4 5h16v11H10l-5 4v-4H4z', archive: 'M4 4h16v5H4zM5.5 9v11h13V9M10 13h4', play: 'M8 5l11 7-11 7z', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', PATHS[name]); s.append(p);
  return s;
}
export function ago(ms, style = 'long') {
  const s = (Date.now() - ms) / 1000;
  for (const [n, u] of [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']])
    if (s >= n) return new Intl.RelativeTimeFormat('en', { numeric: 'auto', style }).format(-Math.floor(s / n), u);
  return 'just now';
}
export const when = ms => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
export function later(choice) {
  const d = new Date();
  if (choice === 'tonight') { d.setHours(20, 0, 0, 0); if (d < Date.now()) d.setDate(d.getDate() + 1); }
  else { d.setHours(9, 0, 0, 0); d.setDate(d.getDate() + { tomorrow: 1, week: 7, month: 30 }[choice]); }
  return d.getTime();
}
export function favicon(s) {
  if (s.favicon?.startsWith('data:image/')) return h('img.fav', { src: s.favicon, alt: '' });
  return h('span.fav.letter', {}, (s.domain || s.title || '?')[0].toUpperCase());
}
const urls = new Map();
export function asset(id) {
  if (!urls.has(id)) urls.set(id, call('asset_get', { id }).then(async a => a && URL.createObjectURL(await (await fetch(`data:${a.mime};base64,${a.data}`)).blob())).catch(() => { urls.delete(id); return null; }));
  return urls.get(id);
}
const seen = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return;
  seen.unobserve(e.target);
  const { local, remote } = e.target.dataset, src = (local && await asset(+local)) || remote;
  if (src) e.target.src = src; else e.target.dispatchEvent(new Event('error'));
}), { rootMargin: '300px' });
/** Loads the offline copy when it scrolls into view, or the original URL when there is none. */
export function picture({ id, local, url }, alt = '', onfail) {
  const img = h('img', { alt, referrerPolicy: 'no-referrer', onerror: () => onfail ? onfail(img) : img.remove() });
  if (local) img.dataset.local = id;
  if (/^https?:/.test(url)) img.dataset.remote = url;
  seen.observe(img);
  return img;
}
export async function ask(message) {
  const r = await chrome.runtime.sendMessage(message);
  if (r?.error) throw new Error(r.error);
  return r?.ok;
}
export const firefox = 'getBrowserInfo' in chrome.runtime;
export const SETUP = 'npx savy-mcp';

// ---- colour ----
const TONES = { Code: '#35d6a4', AI: '#b49bff', Design: '#ff8ac4', Video: '#ff7f70', Learning: '#ffc93c', Travel: '#ff9f45', Food: '#ff9166', Shopping: '#b9e34f', Money: '#62d983', Health: '#4bd9d4', News: '#f7a8a0', Reading: '#8fb4ff', Work: '#e6c65c', Social: '#7fd0ff', Jobs: '#e5a1ff', Other: '#b4c3d3' };
const SPARE = ['#ff8ac4', '#35d6a4', '#ffc93c', '#b49bff', '#ff9f45', '#4bd9d4', '#b9e34f', '#ff7f70'];
/** The colour of a category. Ones the user made up always get the same spare colour. */
export const toneOf = name => !name ? '#5db7ff' : TONES[name] || SPARE[[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % SPARE.length];
export const mood = name => `img/${['mascot', 'search', 'sleep'].includes(name) ? `${name}.png` : `moods/${name}.webp`}`;
export const still = matchMedia('(prefers-reduced-motion: reduce)');
