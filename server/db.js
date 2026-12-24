import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { embed, passages, pack, closest, edits, known } from './meaning.js';
import { categorize, extractTags, summarize, isMixedDomain, CATEGORIES } from './analyze.js';

export const HOME = process.env.SAVY_HOME || join(homedir(), '.savy');
const DAY = 86400000;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf' };

mkdirSync(join(HOME, 'media'), { recursive: true, mode: 0o700 });
chmodSync(HOME, 0o700);
const db = new DatabaseSync(join(HOME, 'savy.db'), { timeout: 8000 });
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS saves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT UNIQUE NOT NULL, title TEXT NOT NULL, site TEXT, domain TEXT,
  description TEXT, summary TEXT, summary_by TEXT DEFAULT 'auto', category TEXT, category_by TEXT DEFAULT 'auto',
  kind TEXT, author TEXT, published TEXT, lang TEXT, favicon TEXT, text TEXT DEFAULT '', words INTEGER DEFAULT 0,
  headings TEXT DEFAULT '[]', facts TEXT DEFAULT '{}', note TEXT DEFAULT '', session TEXT, partial INTEGER DEFAULT 0,
  starred INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, remind_at INTEGER, deleted_at INTEGER,
  watch INTEGER DEFAULT 0, checked_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, opened_at INTEGER
);
CREATE INDEX IF NOT EXISTS saves_created ON saves(created_at);
CREATE TABLE IF NOT EXISTS tags (save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, tag TEXT, PRIMARY KEY (save_id, tag));
CREATE INDEX IF NOT EXISTS tags_tag ON tags(tag);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT, save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, type TEXT, url TEXT,
  title TEXT, width INTEGER, height INTEGER, poster TEXT, duration TEXT, position INTEGER, file TEXT, mime TEXT
);
CREATE INDEX IF NOT EXISTS media_save ON media(save_id);
CREATE TABLE IF NOT EXISTS links (save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, url TEXT, text TEXT, position INTEGER);
CREATE INDEX IF NOT EXISTS links_save ON links(save_id);
CREATE TABLE IF NOT EXISTS highlights (id INTEGER PRIMARY KEY AUTOINCREMENT, save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, text TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS collections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE, created_at INTEGER);
CREATE TABLE IF NOT EXISTS collection_saves (collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE, save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, added_at INTEGER, PRIMARY KEY (collection_id, save_id));
CREATE TABLE IF NOT EXISTS vectors (save_id INTEGER PRIMARY KEY REFERENCES saves(id) ON DELETE CASCADE, data BLOB);
CREATE TABLE IF NOT EXISTS changes (id INTEGER PRIMARY KEY AUTOINCREMENT, save_id INTEGER REFERENCES saves(id) ON DELETE CASCADE, at INTEGER, summary TEXT, added TEXT, removed TEXT, before TEXT, seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS changes_save ON changes(save_id);
CREATE TABLE IF NOT EXISTS queue (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT UNIQUE, source TEXT, extra TEXT DEFAULT '{}', state TEXT DEFAULT 'waiting', tries INTEGER DEFAULT 0, error TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, taken_at INTEGER, tabs TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(title, summary, tags, notes, site, text, tokenize = 'unicode61 remove_diacritics 2');
`);

const cache = new Map();
const q = sql => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
let depth = 0;
function tx(fn) {
  if (depth) return fn();
  db.exec('BEGIN IMMEDIATE'); depth++;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { depth--; }
}

export function normalizeUrl(raw) {
  try {
    const u = new URL(raw);
    if (!/^#(\/|!)/.test(u.hash)) u.hash = '';
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_\w+|fbclid|gclid|igshid|mc_[ce]id|msclkid|ref_src|_hsenc|_hsmi|si)$/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch { return raw; }
}
const domainOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const cleanTag = t => String(t).toLowerCase().trim().replace(/^#/, '').replace(/[\s,]+/g, '-').slice(0, 40);
const need = id => { const r = q('SELECT * FROM saves WHERE id = ?').get(Number(id)); if (!r) throw new Error(`No save with id ${id}`); return r; };

function reindex(id) {
  const s = need(id);
  const tags = q('SELECT tag FROM tags WHERE save_id = ?').all(id).map(t => t.tag).join(' ');
  const hl = q('SELECT text FROM highlights WHERE save_id = ?').all(id).map(h => h.text).join('\n');
  q('DELETE FROM fts WHERE rowid = ?').run(id);
  q('INSERT INTO fts(rowid, title, summary, tags, notes, site, text) VALUES (?,?,?,?,?,?,?)')
    .run(id, s.title, s.summary || '', `${tags} ${s.category}`, `${s.note}\n${hl}`, `${s.site} ${s.domain}`, s.text);
  // First vector describes the save as a whole; the rest are passages of its text.
  const all = [`${s.title}. ${s.summary || ''} ${tags} ${s.note}`, ...passages(s.text)].map(t => embed(t) || new Float32Array(256));
  q('INSERT OR REPLACE INTO vectors VALUES (?,?)').run(id, Buffer.concat(all.map(pack)));
}
function setTags(id, tags) {
  q('DELETE FROM tags WHERE save_id = ?').run(id);
  for (const t of new Set(tags.map(cleanTag).filter(Boolean))) q('INSERT INTO tags VALUES (?,?)').run(id, t);
}

export function save(p) {
  if (!p?.url) throw new Error('A save needs a url');
  return tx(() => {
    const url = normalizeUrl(p.url), domain = domainOf(url), now = Date.now();
    const old = q('SELECT * FROM saves WHERE url = ?').get(url);
    let text = p.text || '';
    // A login wall or error page must never wipe out a good copy saved earlier.
    const keepOld = !!old && (p.partial || text.length < old.text.length * 0.3);
    if (keepOld) text = old.text;
    const words = (text.match(/[\p{L}\p{N}]+/gu) || []).length;
    const base = { ...p, url, domain, text, words };
    const learned = !isMixedDomain(domain) &&
      q("SELECT category FROM saves WHERE domain = ? AND category_by != 'auto' ORDER BY updated_at DESC LIMIT 1").get(domain)?.category;
    const title = (keepOld && old.title) || p.title?.trim() || url;
    let id, change = null;
    if (old) {
      id = old.id;
      if (old.watch && !keepOld && !old.partial) change = compare(old, p.facts || {}, text);
      q(`UPDATE saves SET title=?, text=?, words=?, updated_at=?, deleted_at=NULL, archived=0,
         session=COALESCE(?, session), favicon=COALESCE(?, favicon) WHERE id=?`)
        .run(title, text, words, now, p.session ?? null, p.favicon ?? null, id);
      if (!keepOld) {
        q('UPDATE saves SET description=?, headings=?, facts=?, kind=?, author=?, published=?, partial=0 WHERE id=?')
          .run(p.description || '', JSON.stringify(p.headings || []), JSON.stringify(p.facts || {}), p.kind || 'page', p.author || null, p.published || null, id);
        if (old.summary_by === 'auto') q('UPDATE saves SET summary=? WHERE id=?').run(summarize(base), id);
        if (old.category_by === 'auto') q('UPDATE saves SET category=? WHERE id=?').run(learned || categorize(base), id);
        if (old.partial) setTags(id, [...q('SELECT tag FROM tags WHERE save_id=?').all(id).map(t => t.tag), ...extractTags(base)].slice(0, 8));
      }
    } else {
      id = Number(q(`INSERT INTO saves (url,title,site,domain,description,summary,category,kind,author,published,lang,favicon,text,words,headings,facts,session,partial,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(url, title, p.site || domain, domain, p.description || '', summarize(base),
        learned || categorize(base), p.kind || 'page', p.author || null, p.published || null, p.lang || null, p.favicon || null, text, words,
        JSON.stringify(p.headings || []), JSON.stringify(p.facts || {}), p.session || null, p.partial ? 1 : 0, p.saved_at || now, now).lastInsertRowid);
      setTags(id, [...(p.tags || []), ...(p.partial ? [] : extractTags(base))]);
    }
    if (!keepOld) {
      // Keep media already downloaded, even when the page has since dropped it.
      q("DELETE FROM media WHERE save_id=? AND file IS NULL").run(id);
      const have = new Set(q('SELECT url FROM media WHERE save_id=?').all(id).map(m => m.url));
      (p.media || []).slice(0, 400).forEach((m, i) => {
        if (!m.url || have.has(m.url)) return;
        have.add(m.url);
        q('INSERT INTO media (save_id,type,url,title,width,height,poster,duration,position) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, m.type, m.url, m.title || '', m.width || null, m.height || null, m.poster || null, m.duration || null, i);
      });
      q('DELETE FROM links WHERE save_id=?').run(id);
      (p.links || []).slice(0, 600).forEach((l, i) => q('INSERT INTO links VALUES (?,?,?,?)').run(id, l.url, l.text || '', i));
    }
    if (p.highlight) addHighlight(id, p.highlight);
    if (p.note) q("UPDATE saves SET note = CASE WHEN note = '' THEN ? ELSE note || char(10) || ? END WHERE id=?").run(p.note, p.note, id);
    if (p.collection) fileInto(p.collection, [id]);
    q('UPDATE saves SET checked_at=? WHERE id=?').run(now, id);
    if (p.remind_at) q('UPDATE saves SET remind_at=? WHERE id=?').run(p.remind_at, id);
    reindex(id);
    const wanted = q("SELECT id, url, type FROM media WHERE save_id=? AND file IS NULL AND type IN ('image','cover','file') ORDER BY type='file' DESC, type='cover' DESC, COALESCE(width*height,0) DESC LIMIT 24").all(id);
    return { save: brief(need(id)), existed: !!old, kept_old_copy: keepOld, wanted, change };
  });
}

export function addHighlight(id, text) {
  need(id);
  if (!q('SELECT 1 FROM highlights WHERE save_id=? AND text=?').get(id, text))
    q('INSERT INTO highlights (save_id,text,created_at) VALUES (?,?,?)').run(id, text, Date.now());
}

export function putAsset({ save_id, media_id, type, mime, data }) {
  const s = need(save_id), ext = EXT[mime];
  if (!ext) throw new Error(`Unsupported file type ${mime}`);
  let id = Number(media_id) || null;
  if (type === 'shot') {
    id = q("SELECT id FROM media WHERE save_id=? AND type='shot'").get(s.id)?.id
      ?? Number(q("INSERT INTO media (save_id,type,url,title,position) VALUES (?,'shot',?,'Screenshot',-1)").run(s.id, s.url).lastInsertRowid);
  } else if (!q('SELECT 1 FROM media WHERE id=? AND save_id=?').get(id, s.id)) throw new Error('No such media');
  const file = join('media', String(s.id), `${id}.${ext}`);
  mkdirSync(dirname(join(HOME, file)), { recursive: true });
  writeFileSync(join(HOME, file), Buffer.from(data, 'base64'));
  q('UPDATE media SET file=?, mime=? WHERE id=?').run(file, mime, id);
  return { id };
}
export function getAsset(id) {
  const m = q('SELECT * FROM media WHERE id=?').get(Number(id));
  if (!m?.file || !existsSync(join(HOME, m.file))) return null;
  return { mime: m.mime, path: join(HOME, m.file), title: m.title, data: readFileSync(join(HOME, m.file)).toString('base64') };
}

/** `site:github.com tag:css is:unread "exact phrase" words` → structured filters */
export function parseQuery(input = '') {
  const f = {}, terms = [];
  for (const m of String(input).matchAll(/(\w+):"([^"]+)"|(\w+):([^\s"]+)|"([^"]+)"|(\S+)/g)) {
    const key = (m[1] || m[3])?.toLowerCase(), val = m[2] || m[4];
    if (key && ['category', 'collection', 'in', 'tag', 'site', 'kind', 'session'].includes(key)) f[key === 'in' ? 'collection' : key] = val;
    else if (key === 'is' && ['starred', 'unread', 'archived', 'trashed', 'reminder', 'changed', 'watched'].includes(val.toLowerCase())) f[val.toLowerCase()] = true;
    else if (key === 'has' && ['video', 'image', 'note', 'highlight', 'file'].includes(val.toLowerCase())) f.has = val.toLowerCase();
    else if (m[5]) terms.push({ phrase: m[5] });
    else terms.push(...(m[0].match(/[\p{L}\p{N}]+/gu) || []).map(word => ({ word })));
  }
  return { f, terms };
}
/** "chairs" also finds chair, "designing" also finds design. Every word matches as a prefix, so typing works mid-word. */
function variants(word) {
  const w = word.toLowerCase(), out = new Set([w]);
  if (/ies$/.test(w) && w.length > 5) out.add(w.slice(0, -3) + 'y');
  else for (const end of ['ing', 'ed', 'es', 's'])
    if (w.endsWith(end) && !w.endsWith('ss') && w.length - end.length >= 4) { out.add(w.slice(0, -end.length).replace(/([bdgmnprt])\1$/, '$1')); if (end === 'es') out.add(w.slice(0, -1)); break; }
  return `(${[...out].map(v => `"${v}"*`).join(' OR ')})`;
}
const NOISE = new Set('a an and are about can did do find for from give had has have i in is it me my of on or saved save show tab tabs that the this to was were what when where which with you'.split(' '));

export function search(o = {}) {
  const { f, terms } = parseQuery(o.query);
  const w = [], args = [];
  const F = { ...f, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
  w.push(F.trashed ? 's.deleted_at IS NOT NULL' : 's.deleted_at IS NULL');
  const on = (cond, sql, ...a) => { if (cond) { w.push(sql); args.push(...a); } };
  on(F.category, 's.category = ? COLLATE NOCASE', F.category);
  on(F.site, "(s.domain = ? OR s.domain LIKE '%.' || ?)", F.site, F.site);
  on(F.kind, 's.kind = ?', F.kind);
  on(F.session, 's.session = ?', F.session);
  on(F.tag, 'EXISTS (SELECT 1 FROM tags t WHERE t.save_id = s.id AND t.tag = ?)', cleanTag(F.tag || ''));
  on(F.starred, 's.starred = 1');
  on(F.unread, 's.opened_at IS NULL');
  on(F.reminder, 's.remind_at IS NOT NULL');
  on(F.watched, 's.watch = 1');
  on(F.changed, 'EXISTS (SELECT 1 FROM changes c WHERE c.save_id = s.id AND c.seen = 0)');
  on(F.collection, 'EXISTS (SELECT 1 FROM collection_saves cs JOIN collections c ON c.id = cs.collection_id WHERE cs.save_id = s.id AND c.name = ?)', F.collection);
  on(F.has === 'note', "s.note != ''");
  on(F.has === 'highlight', 'EXISTS (SELECT 1 FROM highlights h WHERE h.save_id = s.id)');
  on(['video', 'image', 'file'].includes(F.has), 'EXISTS (SELECT 1 FROM media m WHERE m.save_id = s.id AND m.type = ?)', F.has);
  on(F.since, 's.created_at >= ?', Number(F.since));
  on(F.until, 's.created_at <= ?', Number(F.until));
  if (!F.trashed) on(F.archived !== 'any', 's.archived = ?', F.archived ? 1 : 0);
  const limit = Math.min(Number(o.limit) || 60, 200), offset = Number(o.offset) || 0;
  const order = { oldest: 's.created_at ASC', title: 's.title COLLATE NOCASE ASC', newest: 's.created_at DESC' }[o.sort];

  const run = match => {
    const from = match ? 'fts JOIN saves s ON s.id = fts.rowid' : 'saves s';
    const where = [...(match ? ['fts MATCH ?'] : []), ...w].join(' AND ');
    const a = [...(match ? [match] : []), ...args];
    const total = db.prepare(`SELECT COUNT(*) n FROM ${from} WHERE ${where}`).get(...a).n;
    const rows = db.prepare(`SELECT s.*${match ? ", snippet(fts, -1, char(2), char(3), '…', 26) AS snip" : ''} FROM ${from} WHERE ${where}
      ORDER BY ${order || (match ? 'bm25(fts, 10, 5, 6, 6, 4, 1)' : 's.created_at DESC')} LIMIT ? OFFSET ?`).all(...a, limit, offset);
    return { total, items: rows.map(r => ({ ...brief(r), snippet: r.snip })) };
  };
  if (!terms.length) return run(null);
  const expr = t => t.phrase ? `"${t.phrase.replace(/"/g, '""')}"` : variants(t.word);
  let found = run(terms.map(expr).join(' AND ')), used = terms, corrected = null;
  const fixed = terms.map(t => t.word ? { word: fixTypo(t.word) } : t);
  if (fixed.some((t, i) => t.word !== terms[i].word)) {
    used = fixed; corrected = fixed.map(t => t.word || t.phrase).join(' ');
    if (!found.total) found = run(fixed.map(expr).join(' AND '));
  }
  if (offset || o.rough === false) return { ...found, corrected, close: [] };
  return { ...found, corrected, close: roughly(used, new Set(found.items.map(i => i.id)), w, args, o.query) };
}

db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.words USING fts5vocab('main', 'fts', 'row')");
function fixTypo(word) {
  const w = word.toLowerCase();
  if (w.length < 4 || /\d/.test(w) || NOISE.has(w) || known(w) || q('SELECT 1 FROM fts WHERE fts MATCH ? LIMIT 1').get(variants(w))) return word;
  const max = w.length < 7 ? 1 : 2;
  let best = word, cost = max + 1, uses = 0;
  for (const { term, doc } of q('SELECT term, doc FROM words WHERE length(term) BETWEEN ? AND ?').all(w.length - max, w.length + max)) {
    const e = edits(w, term, max);
    if (e < cost || (e === cost && e <= max && doc > uses)) { best = term; cost = e; uses = doc; }
  }
  return best;
}
/** Turns "that chair thing from last week" into a period to favour. */
function period(text) {
  const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), m = text.toLowerCase();
  if (/\btoday\b/.test(m)) return [midnight, Infinity];
  if (/\byesterday\b/.test(m)) return [midnight - DAY, midnight];
  if (/\bthis week\b|\brecent(ly)?\b/.test(m)) return [midnight - 7 * DAY, Infinity];
  if (/\blast week\b/.test(m)) return [midnight - 14 * DAY, midnight - 3 * DAY];
  if (/\blast month\b/.test(m)) return [midnight - 62 * DAY, midnight - 14 * DAY];
}
/** Saves that fit the idea of a query: by meaning first, then by shared words, site, type and time. */
function roughly(terms, skip, w, args, raw) {
  const useful = terms.map(t => (t.phrase || t.word).toLowerCase()).filter(t => !NOISE.has(t));
  const vec = useful.join('').length > 2 && embed(useful.join(' '));
  if (!vec) return [];
  const hits = new Map(), when = period(raw);
  for (const t of useful) for (const r of q('SELECT rowid FROM fts WHERE fts MATCH ?').all(t.includes(' ') ? `"${t.replace(/"/g, '""')}"` : variants(t.replace(/[^\p{L}\p{N}]/gu, '') || t))) hits.set(r.rowid, (hits.get(r.rowid) || 0) + 1);
  const scored = [];
  for (const r of db.prepare(`SELECT s.id, s.kind, s.domain, s.created_at, v.data FROM saves s JOIN vectors v ON v.save_id = s.id WHERE ${w.join(' AND ')}`).all(...args)) {
    const near = closest(vec, r.data), share = (hits.get(r.id) || 0) / useful.length;
    if (near.score < 0.27 && !(share >= 0.5 && near.score > 0.12)) continue;
    const named = useful.some(t => t.length > 3 && (r.kind === t || r.kind + 's' === t || r.domain.split('.').includes(t)));
    scored.push({ id: r.id, at: near.at, score: near.score + share * 0.25 + (named ? 0.12 : 0) + (when && r.created_at >= when[0] && r.created_at < when[1] ? 0.15 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  // Exact matches set the bar too, so a weak neighbour never sits next to a strong hit.
  return scored.filter(x => !skip.has(x.id) && x.score > scored[0].score * 0.7).slice(0, 8).map(x => {
    const s = need(x.id), text = x.at ? passages(s.text)[x.at - 1] : s.summary;
    return { ...brief(s), snippet: (text || s.summary || '').replace(/\[[\d:]+\]\s?/g, '').slice(0, 260).replace(/\s\S*$/, '…'), score: +x.score.toFixed(2) };
  });
}

// ---- collections ----
function fileInto(name, ids) {
  const clean = String(name).trim().slice(0, 60);
  if (!clean) throw new Error('A collection needs a name');
  q('INSERT OR IGNORE INTO collections (name, created_at) VALUES (?,?)').run(clean, Date.now());
  const c = q('SELECT id FROM collections WHERE name = ?').get(clean);
  for (const id of ids) { need(id); q('INSERT OR IGNORE INTO collection_saves VALUES (?,?,?)').run(c.id, Number(id), Date.now()); }
}
export function collections() {
  return q(`SELECT c.id, c.name, COUNT(s.id) count, MAX(COALESCE(cs.added_at, c.created_at)) at FROM collections c LEFT JOIN collection_saves cs ON cs.collection_id = c.id
    LEFT JOIN saves s ON s.id = cs.save_id AND s.deleted_at IS NULL AND s.archived = 0 GROUP BY c.id ORDER BY at DESC`).all().map(c => ({ ...c,
    top: q('SELECT s.* FROM saves s JOIN collection_saves cs ON cs.save_id = s.id WHERE cs.collection_id = ? AND s.deleted_at IS NULL AND s.archived = 0 ORDER BY cs.added_at DESC LIMIT 3').all(c.id).map(brief) }));
}
export function editCollection({ name, add = [], remove = [], rename, delete: gone }) {
  return tx(() => {
    if (add.length || !(remove.length || rename || gone)) fileInto(name, add);
    const c = q('SELECT id FROM collections WHERE name = ?').get(String(name).trim());
    if (!c) throw new Error(`No collection called "${name}"`);
    for (const id of remove) q('DELETE FROM collection_saves WHERE collection_id=? AND save_id=?').run(c.id, Number(id));
    if (rename?.trim()) {
      if (q('SELECT 1 FROM collections WHERE name=? AND id!=?').get(rename.trim(), c.id)) throw new Error(`"${rename.trim()}" already exists`);
      q('UPDATE collections SET name=? WHERE id=?').run(rename.trim().slice(0, 60), c.id);
    }
    if (gone) q('DELETE FROM collections WHERE id=?').run(c.id);
    return { ok: true };
  });
}

// ---- watching pages ----
const NOTICE = /no longer accepting applications|position has been filled|job (?:has )?expired|sold out|out of stock|currently unavailable|discontinued|registration (?:is )?closed/i;
function compare(old, facts, text) {
  const before = JSON.parse(old.facts || '{}');
  const lines = t => new Map(t.split('\n').map(l => l.trim()).filter(l => l.length >= 25).map(l => [l.toLowerCase().replace(/\d+/g, '0'), l]));
  const a = lines(old.text), b = lines(text), added = [...b].filter(([k]) => !a.has(k)).map(x => x[1]), removed = [...a].filter(([k]) => !b.has(k)).map(x => x[1]);
  const was = old.text.match(NOTICE)?.[0], now = text.match(NOTICE)?.[0], notes = [];
  if (before.price && facts.price && before.price !== facts.price) {
    const [x, y] = [before.price, facts.price].map(v => parseFloat(v));
    notes.push(`Price ${y < x ? 'dropped' : y > x ? 'rose' : 'changed'} from ${before.price} to ${facts.price}`);
  }
  if (now && !was) notes.push(`Now says “${now.toLowerCase()}”`);
  if (was && !now) notes.push(`No longer says “${was.toLowerCase()}”`);
  if (!notes.length && added.length + removed.length) notes.push([added.length && `${added.length} new`, removed.length && `${removed.length} removed`].filter(Boolean).join(', ') + (added.length + removed.length === 1 ? ' line' : ' lines'));
  return notes.length ? recordChange(old, notes.join('. '), added, removed) : null;
}
function recordChange(s, summary, added = [], removed = []) {
  q('INSERT INTO changes (save_id,at,summary,added,removed,before) VALUES (?,?,?,?,?,?)').run(s.id, Date.now(), summary, JSON.stringify(added.slice(0, 40)), JSON.stringify(removed.slice(0, 40)), s.text);
  q('DELETE FROM changes WHERE save_id=? AND id NOT IN (SELECT id FROM changes WHERE save_id=? ORDER BY id DESC LIMIT 20)').run(s.id, s.id);
  return summary;
}

// ---- pages to read in the background: from chat, imported bookmarks, and watched pages ----
function publicUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error(`Not a valid link: ${raw}`); }
  const host = u.hostname;
  if (!/^https?:$/.test(u.protocol) || u.username || u.port || !host.includes('.') || /\.(local|internal|lan|home|arpa|localhost)$/.test(host) || /^[\d.]+$/.test(host) || host.startsWith('['))
    throw new Error(`Savy only saves public web links from chat: ${raw}`);
  return normalizeUrl(u.href);
}
function enqueue(url, source, extra = {}) {
  q("INSERT INTO queue (url,source,extra,updated_at) VALUES (?,?,?,?) ON CONFLICT(url) DO UPDATE SET source=excluded.source, extra=excluded.extra, state='waiting', tries=0, error=NULL, updated_at=excluded.updated_at WHERE state != 'working'").run(url, source, JSON.stringify(extra), Date.now());
}
export function saveFromChat(urls, extra) {
  const clean = urls.map(publicUrl);
  tx(() => clean.forEach(u => enqueue(u, 'chat', extra)));
  return clean;
}
export function importLinks({ items }) {
  return tx(() => {
    let added = 0, known = 0;
    for (const i of items.slice(0, 10000)) {
      if (!/^https?:/.test(i.url)) continue;
      const have = q('SELECT id FROM saves WHERE url=?').get(normalizeUrl(i.url));
      if (have) { known++; if (i.collection) fileInto(i.collection, [have.id]); continue; }
      save({ url: i.url, title: i.title, collection: i.collection, saved_at: i.at, partial: true }); added++;
      enqueue(normalizeUrl(i.url), 'import');
    }
    return { added, known };
  });
}
export function claim({ limit = 3 } = {}) {
  return tx(() => {
    const now = Date.now();
    q("UPDATE queue SET state='waiting' WHERE state='working' AND updated_at < ?").run(now - 3 * 60000);
    for (const s of q('SELECT url FROM saves WHERE watch=1 AND deleted_at IS NULL AND COALESCE(checked_at,0) < ? LIMIT 20').all(now - 20 * 3600000)) if (!q('SELECT 1 FROM queue WHERE url=?').get(s.url)) enqueue(s.url, 'watch');
    // Links from chat go first, because someone is waiting for them.
    const rows = q("SELECT * FROM queue WHERE state='waiting' ORDER BY source='chat' DESC, source='watch' DESC, id LIMIT ?").all(limit);
    rows.forEach(r => q("UPDATE queue SET state='working', tries=tries+1, updated_at=? WHERE id=?").run(now, r.id));
    return rows.map(r => ({ id: r.id, url: r.url, source: r.source, extra: JSON.parse(r.extra) }));
  });
}
export function finish({ id, error, moved }) {
  return tx(() => {
    const r = q('SELECT * FROM queue WHERE id=?').get(id);
    if (!r) return { ok: true };
    const s = q('SELECT * FROM saves WHERE url=?').get(r.url);
    let change = null;
    if (s) q('UPDATE saves SET checked_at=? WHERE id=?').run(Date.now(), s.id);
    if (moved && r.source === 'watch' && s) {
      const text = `The link now leads to ${moved}`;
      if (q('SELECT summary FROM changes WHERE save_id=? ORDER BY id DESC LIMIT 1').get(s.id)?.summary !== text) change = recordChange(s, text);
    }
    if (!error || r.source === 'watch') q('DELETE FROM queue WHERE id=?').run(id);
    else q('UPDATE queue SET state=?, error=?, updated_at=? WHERE id=?').run(r.tries < 2 && r.source === 'chat' ? 'waiting' : 'failed', String(error).slice(0, 200), Date.now(), id);
    return { ok: true, change, save: s && brief(s) };
  });
}
export function queueStatus() {
  const n = s => q('SELECT COUNT(*) n FROM queue WHERE state=?').get(s).n;
  return { waiting: n('waiting') + n('working'), failed: q("SELECT url, error FROM queue WHERE state='failed' ORDER BY id DESC LIMIT 100").all() };
}

export function recap() {
  const now = Date.now(), week = now - 7 * DAY, live = 'deleted_at IS NULL AND archived=0', rows = (w, ...a) => db.prepare(`SELECT * FROM saves WHERE ${live} AND ${w}`).all(...a).map(brief);
  return {
    saved: db.prepare(`SELECT COUNT(*) n FROM saves WHERE ${live} AND created_at >= ?`).get(week).n,
    before: db.prepare(`SELECT COUNT(*) n FROM saves WHERE ${live} AND created_at >= ? AND created_at < ?`).get(week - 7 * DAY, week).n,
    opened: db.prepare(`SELECT COUNT(*) n FROM saves WHERE ${live} AND opened_at >= ?`).get(week).n,
    categories: db.prepare(`SELECT category name, COUNT(*) count FROM saves WHERE ${live} AND created_at >= ? GROUP BY category ORDER BY count DESC`).all(week),
    worth: rows("created_at >= ? AND opened_at IS NULL AND partial=0 ORDER BY starred*3 + (note!='')*2 + (id IN (SELECT save_id FROM highlights))*2 + (id IN (SELECT save_id FROM collection_saves)) + (words BETWEEN 400 AND 6000) DESC, created_at DESC LIMIT 5", week),
    forgotten: rows('created_at < ? AND opened_at IS NULL ORDER BY starred DESC, created_at LIMIT 3', now - 30 * DAY),
    coming: rows('remind_at BETWEEN ? AND ? ORDER BY remind_at LIMIT 5', now, now + 7 * DAY),
    changes: q('SELECT c.id, c.save_id, c.at, c.summary, s.title FROM changes c JOIN saves s ON s.id=c.save_id WHERE c.at >= ? AND s.deleted_at IS NULL ORDER BY c.id DESC LIMIT 10').all(week),
  };
}

function brief(s) {
  const n = Object.fromEntries(q('SELECT type, COUNT(*) n FROM media WHERE save_id=? GROUP BY type').all(s.id).map(r => [r.type, r.n]));
  const cover = q("SELECT id, url, file, type FROM media WHERE save_id=? AND ((type='cover') OR (type='shot' AND file IS NOT NULL) OR (type='image' AND file IS NOT NULL AND width >= 300 AND height >= 150)) ORDER BY file IS NULL, type='cover' DESC, type='shot' DESC, position LIMIT 1").get(s.id);
  return {
    id: s.id, url: s.url, title: s.title, site: s.site, domain: s.domain, summary: s.summary, category: s.category, kind: s.kind,
    author: s.author, published: s.published, favicon: s.favicon, words: s.words, note: s.note, session: s.session,
    partial: !!s.partial, watch: !!s.watch, checked_at: s.checked_at,
    changed: q('SELECT summary FROM changes WHERE save_id=? AND seen=0 ORDER BY id DESC LIMIT 1').get(s.id)?.summary || null,
    collections: q('SELECT c.name FROM collections c JOIN collection_saves cs ON cs.collection_id=c.id WHERE cs.save_id=? ORDER BY c.name').all(s.id).map(c => c.name),
    starred: !!s.starred, archived: !!s.archived, remind_at: s.remind_at, deleted_at: s.deleted_at,
    created_at: s.created_at, updated_at: s.updated_at, opened_at: s.opened_at, facts: JSON.parse(s.facts || '{}'),
    tags: q('SELECT tag FROM tags WHERE save_id=? ORDER BY rowid').all(s.id).map(t => t.tag),
    images: n.image || 0, videos: n.video || 0, files: n.file || 0,
    cover: cover ? { id: cover.id, local: !!cover.file, url: cover.url, shot: cover.type === 'shot' } : null,
  };
}

export function get(id) {
  const s = need(id);
  return {
    ...brief(s), description: s.description, lang: s.lang, text: s.text, headings: JSON.parse(s.headings),
    media: q('SELECT * FROM media WHERE save_id=? ORDER BY position').all(s.id).map(m => ({ ...m, path: m.file ? join(HOME, m.file) : null })),
    links: q('SELECT url, text FROM links WHERE save_id=? ORDER BY position').all(s.id),
    highlights: q('SELECT id, text, created_at FROM highlights WHERE save_id=? ORDER BY id').all(s.id),
    changes: q('SELECT id, at, summary, added, removed, seen FROM changes WHERE save_id=? ORDER BY id DESC').all(s.id).map(c => ({ ...c, added: JSON.parse(c.added), removed: JSON.parse(c.removed) })),
    related: related(s.id),
  };
}
export function related(id, limit = 4) {
  const own = q('SELECT data FROM vectors WHERE save_id=?').get(Number(id))?.data;
  if (own) {
    const v = Float32Array.from({ length: 256 }, (_, i) => ((own[i] << 24) >> 24) / 254);
    return q('SELECT v.save_id id, substr(v.data, 1, 256) data FROM vectors v JOIN saves s ON s.id=v.save_id WHERE s.deleted_at IS NULL AND s.archived=0 AND v.save_id != ?').all(Number(id))
      .map(r => ({ id: r.id, score: closest(v, r.data).score })).filter(r => r.score > 0.35).sort((a, b) => b.score - a.score).slice(0, limit).map(r => brief(need(r.id)));
  }
  return [];
}
export function findByUrl(url) {
  const s = q('SELECT * FROM saves WHERE url=? AND deleted_at IS NULL').get(normalizeUrl(url));
  return s ? brief(s) : null;
}

export function update(id, patch, by = 'user') {
  return tx(() => {
    const s = need(id), set = (col, v) => db.prepare(`UPDATE saves SET ${col}=? WHERE id=?`).run(v, s.id);
    if (patch.title?.trim()) set('title', patch.title.trim());
    if (patch.category?.trim()) {
      const wanted = patch.category.trim().slice(0, 30);
      const known = [...CATEGORIES, ...q('SELECT DISTINCT category c FROM saves').all().map(r => r.c)].find(c => c?.toLowerCase() === wanted.toLowerCase());
      set('category', known || wanted); set('category_by', by);
    }
    if (typeof patch.summary === 'string') { set('summary', patch.summary.trim()); set('summary_by', by); }
    if (typeof patch.note === 'string') set('note', patch.note);
    if (patch.append_note?.trim()) set('note', s.note ? `${s.note}\n${patch.append_note.trim()}` : patch.append_note.trim());
    if (Array.isArray(patch.tags)) setTags(s.id, patch.tags);
    if (Array.isArray(patch.add_tags)) setTags(s.id, [...q('SELECT tag FROM tags WHERE save_id=?').all(s.id).map(t => t.tag), ...patch.add_tags]);
    if ('starred' in patch) set('starred', patch.starred ? 1 : 0);
    if ('archived' in patch) set('archived', patch.archived ? 1 : 0);
    if ('remind_at' in patch) set('remind_at', patch.remind_at || null);
    if ('deleted' in patch) set('deleted_at', patch.deleted ? Date.now() : null);
    if ('watch' in patch) set('watch', patch.watch ? 1 : 0);
    if (patch.seen) q('UPDATE changes SET seen=1 WHERE save_id=?').run(s.id);
    if (patch.opened) set('opened_at', Date.now());
    if (patch.highlight) addHighlight(s.id, patch.highlight);
    if (patch.remove_highlight) q('DELETE FROM highlights WHERE id=? AND save_id=?').run(patch.remove_highlight, s.id);
    if (!patch.opened && !patch.seen) { set('updated_at', Date.now()); reindex(s.id); }
    return brief(need(s.id));
  });
}
/** Permanently removes trash: one item, everything, or only what has sat there for 30 days. */
export function purge({ id, all } = {}) {
  const rows = id ? q('SELECT id FROM saves WHERE id=? AND deleted_at IS NOT NULL').all(Number(id))
    : q('SELECT id FROM saves WHERE deleted_at < ?').all(all ? Date.now() + 1 : Date.now() - 30 * DAY);
  tx(() => rows.forEach(r => { q('DELETE FROM fts WHERE rowid=?').run(r.id); q('DELETE FROM saves WHERE id=?').run(r.id); }));
  rows.forEach(r => rmSync(join(HOME, 'media', String(r.id)), { recursive: true, force: true }));
  return { purged: rows.length };
}

export function overview() {
  const live = 'deleted_at IS NULL AND archived = 0';
  const n = sql => db.prepare(`SELECT COUNT(*) n FROM saves WHERE ${sql}`).get().n;
  return {
    total: n(live), starred: n(`${live} AND starred=1`), unread: n(`${live} AND opened_at IS NULL`), archived: n('deleted_at IS NULL AND archived=1'),
    trashed: n('deleted_at IS NOT NULL'), changed: n(`${live} AND id IN (SELECT save_id FROM changes WHERE seen=0)`), collections: q('SELECT name FROM collections ORDER BY name').all().map(c => c.name), queue: queueStatus(),
    reminders: n(`${live} AND remind_at IS NOT NULL`),
    words: db.prepare(`SELECT COALESCE(SUM(words),0) n FROM saves WHERE ${live}`).get().n,
    categories: db.prepare(`SELECT category name, COUNT(*) count FROM saves WHERE ${live} GROUP BY category ORDER BY count DESC`).all(),
    tags: db.prepare(`SELECT tag name, COUNT(*) count FROM tags JOIN saves s ON s.id = save_id WHERE ${live} GROUP BY tag ORDER BY count DESC, tag LIMIT 60`).all(),
    sites: db.prepare(`SELECT domain name, COUNT(*) count FROM saves WHERE ${live} GROUP BY domain ORDER BY count DESC LIMIT 20`).all(),
    sessions: db.prepare(`SELECT session name, COUNT(*) count, MAX(created_at) at FROM saves WHERE ${live} AND session IS NOT NULL GROUP BY session ORDER BY at DESC LIMIT 40`).all(),
    all_categories: CATEGORIES, home: HOME,
  };
}
export function resurface() {
  const rows = q('SELECT * FROM saves WHERE deleted_at IS NULL AND archived=0 AND opened_at IS NULL AND created_at < ? ORDER BY starred DESC, created_at LIMIT 30').all(Date.now() - 3 * DAY);
  return rows.length ? brief(rows[Math.floor(Date.now() / DAY) % rows.length]) : null;
}
export function dueReminders() {
  return tx(() => {
    const rows = q('SELECT * FROM saves WHERE remind_at <= ? AND deleted_at IS NULL').all(Date.now());
    rows.forEach(r => q('UPDATE saves SET remind_at=NULL WHERE id=?').run(r.id));
    return rows.map(brief);
  });
}
/** Saves whose category and summary are still Savy's own guess. */
export function unreviewed(limit = 10) {
  const w = "deleted_at IS NULL AND category_by='auto' AND summary_by='auto'";
  return { total: db.prepare(`SELECT COUNT(*) n FROM saves WHERE ${w}`).get().n,
    items: db.prepare(`SELECT * FROM saves WHERE ${w} ORDER BY created_at DESC LIMIT ?`).all(limit).map(r => ({ ...brief(r), excerpt: r.text.slice(0, 700) })) };
}

export function snapshot(tabs) {
  const json = JSON.stringify(tabs), last = q('SELECT tabs FROM snapshots ORDER BY id DESC LIMIT 1').get();
  if (!tabs.length || last?.tabs === json) return { stored: false };
  q('INSERT INTO snapshots (taken_at,tabs) VALUES (?,?)').run(Date.now(), json);
  q('DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT 80)').run();
  return { stored: true };
}
export const snapshots = (limit = 40) => q('SELECT * FROM snapshots ORDER BY id DESC LIMIT ?').all(limit).map(s => ({ ...s, tabs: JSON.parse(s.tabs) }));

export function exportAll(format = 'json') {
  const items = q('SELECT id FROM saves WHERE deleted_at IS NULL ORDER BY id').all().map(r => get(r.id));
  if (format === 'json') return JSON.stringify(items.map(({ related, favicon, ...i }) => i), null, 1);
  return items.map(i => `# ${i.title}\n\n${i.url}\n\nSaved ${new Date(i.created_at).toISOString().slice(0, 10)} in ${i.category}. Tags: ${i.tags.join(', ') || 'none'}\n\n${i.summary || ''}\n${i.note ? `\nNote: ${i.note}\n` : ''}${i.highlights.map(h => `\n> ${h.text.replace(/\n/g, '\n> ')}\n`).join('')}\n${i.text}\n`).join('\n---\n\n');
}
export const close = () => db.close();
