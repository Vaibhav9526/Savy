import { call } from './native.js';

export const DEFAULTS = { images: true, shots: true, safety: true, recap: true, paused: false };
export const settings = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });
const wait = ms => new Promise(r => setTimeout(r, ms));
const limit = (p, ms) => Promise.race([p, wait(ms).then(() => { throw new Error('timeout'); })]);
export const savable = t => /^(https?|file|ftp):/.test(t.url || t.pendingUrl || '');

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
async function shrink(blob, max, quality) {
  const bmp = await createImageBitmap(blob), k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k))), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return c.convertToBlob({ type: 'image/jpeg', quality });
}
async function favicon(url) {
  if (!url) return null;
  try {
    if (url.startsWith('data:')) return url.length < 40000 ? url : null;
    const b = await (await fetch(url, { signal: AbortSignal.timeout(4000) })).blob();
    return b.type.startsWith('image/') && b.size < 30000 ? `data:${b.type};base64,${await base64(b)}` : null;
  } catch { return null; }
}
export function loaded(id, ms = 20000) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); resolve(); };
    const on = (tid, info) => { if (tid === id && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(id).then(tab => { if (tab.status === 'complete' && !tab.discarded) done(); }, done);
  });
}

async function capture(tab) {
  const bare = { url: tab.url || tab.pendingUrl, title: tab.title, partial: true };
  try {
    if (tab.discarded) { await chrome.tabs.reload(tab.id); await wait(300); await loaded(tab.id); }
    const [r] = await limit(chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['capture.js'] }), 15000);
    if (r?.result) {
      // Chrome shows PDFs inside its own viewer, so keep the file itself.
      const pdf = !r.result.text && await isPdf(bare.url);
      return pdf ? pdfPage(bare) : r.result;
    }
  } catch { /* browser pages, the Web Store and PDFs refuse scripts */ }
  return await isPdf(bare.url) ? pdfPage(bare) : bare;
}
const pdfPage = b => ({ ...b, partial: false, kind: 'pdf', title: b.title || decodeURIComponent(b.url.split('/').pop()), media: [{ type: 'file', url: b.url, title: 'PDF' }] });
async function isPdf(url) {
  if (!/^https?:/.test(url)) return false;
  if (/\.pdf($|[?#])/i.test(url)) return true;
  try { return (await fetch(url, { method: 'HEAD', credentials: 'include', signal: AbortSignal.timeout(5000) })).headers.get('content-type')?.includes('application/pdf') || false; } catch { return false; }
}

async function download(saveId, wanted, opts) {
  const jobs = wanted.filter(m => m.type === 'file' || m.type === 'cover' || opts.images);
  let ok = 0;
  const worker = async () => {
    for (let m; (m = jobs.shift());) {
      try {
        const res = await fetch(m.url, { credentials: 'include', signal: AbortSignal.timeout(20000) });
        if (!res.ok) continue;
        let blob = await res.blob(), mime = blob.type.split(';')[0];
        if (m.type === 'file') { if (!mime.includes('pdf') || blob.size > 40e6) continue; mime = 'application/pdf'; }
        else {
          if (!mime.startsWith('image/') || blob.size > 25e6) continue;
          if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'].includes(mime) || blob.size > 3.5e6) { blob = await shrink(blob, 2000, 0.86); mime = blob.type; }
        }
        await call('asset_put', { save_id: saveId, media_id: m.id, mime, data: await base64(blob) }); ok++;
      } catch { /* one missing image should not affect the rest; its URL is still saved */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return ok;
}

async function store(payload, shot) {
  const opts = await settings();
  const r = await call('save', payload);
  if (shot) await call('asset_put', { save_id: r.save.id, type: 'shot', mime: shot.type, data: await base64(shot) }).catch(() => {});
  const assets = download(r.save.id, r.wanted, opts).then(n => { chrome.runtime.sendMessage({ type: 'changed' }).catch(() => {}); return n; });
  return { ...r, assets };
}

/** Saves one tab. If the helper is not reachable, the capture waits in the outbox instead of being lost. */
export async function saveTab(tab, extra = {}, { background = false } = {}) {
  if (tab.incognito) throw new Error('Savy does not save private tabs');
  const opts = await settings();
  const [page, icon] = await Promise.all([capture(tab), favicon(tab.favIconUrl)]);
  if (background) {
    if (page.partial) throw new Error('The page could not be opened or read');
    const asked = new URL(extra.url), got = new URL(page.url || extra.url);
    if (/log-?in|sign-?in|auth|captcha/i.test(got.pathname) && !/log-?in|sign-?in|auth|captcha/i.test(asked.pathname)) throw new Error('The page asked for a sign-in');
    if (/^(just a moment|attention required|access denied|are you a robot|404\b|page not found)/i.test(page.title || '')) throw new Error(`The site answered with “${page.title}”`);
  }
  let shot = null;
  if (!background && opts.shots && tab.active) {
    try { shot = await shrink(await (await fetch(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 }))).blob(), 1280, 0.78); } catch { /* minimised window or protected page */ }
  }
  const payload = { ...page, ...extra, favicon: icon };
  try { return await store(payload, shot); }
  catch (e) {
    if (!e.offline || background) throw e;
    const { outbox = [] } = await chrome.storage.local.get('outbox');
    await chrome.storage.local.set({ outbox: [...outbox.filter(o => o.url !== payload.url), { ...payload, saved_at: Date.now() }] });
    return { queued: true, save: { title: page.title, url: page.url }, assets: Promise.resolve(0) };
  }
}
let flushing = false;
export async function flush() {
  if (flushing) return 0;
  flushing = true;
  let done = 0;
  try {
    for (;;) {
      const { outbox = [] } = await chrome.storage.local.get('outbox');
      if (!outbox.length) return done;
      await (await store(outbox[0])).assets;
      const now = (await chrome.storage.local.get('outbox')).outbox || [];
      await chrome.storage.local.set({ outbox: now.filter(o => !(o.url === outbox[0].url && o.saved_at === outbox[0].saved_at)) });
      done++;
    }
  } catch { return done; } finally { flushing = false; }
}
