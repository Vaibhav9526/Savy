// Injected into the page on save. Returns text as markdown, media, links and structured facts.
(async () => {
  const abs = u => { try { const r = new URL(u, document.baseURI); return /^https?:$/.test(r.protocol) ? r.href : null; } catch { return null; } };
  const meta = (...names) => {
    for (const n of names) {
      const v = document.querySelector(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`)?.content?.trim();
      if (v) return v;
    }
    return '';
  };
  const tidy = s => (s || '').replace(/\s+/g, ' ').trim();
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'OBJECT']);
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'UL', 'OL', 'TABLE', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'FORM', 'DETAILS', 'SUMMARY', 'ADDRESS', 'HR', 'NAV']);
  const visible = el => !el.checkVisibility || el.checkVisibility() || !!el.closest('details:not([open])') || getComputedStyle(el).display === 'contents';

  // ---- text ----
  function toMarkdown(root, dropChrome) {
    const out = [];
    let budget = 1_500_000;
    const push = s => { if (budget > 0) { out.push(s); budget -= s.length; } };
    const kids = n => { for (const c of (n.shadowRoot || n).childNodes) walk(c); };
    const inner = n => { const at = out.length; kids(n); return tidy(out.splice(at).join('')); };
    function walk(n) {
      if (budget <= 0) return;
      if (n.nodeType === 3) return push(n.data.replace(/\s+/g, ' '));
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toUpperCase();
      if (SKIP.has(tag) || n.getAttribute('aria-hidden') === 'true' || !visible(n)) return;
      if (dropChrome && (tag === 'NAV' || tag === 'FOOTER' || n.getAttribute('role') === 'navigation')) return;
      if (tag === 'SLOT') return n.assignedNodes().length ? n.assignedNodes().forEach(walk) : kids(n);
      if (/^H[1-6]$/.test(tag)) { const t = inner(n); if (t) push(`\n\n${'#'.repeat(+tag[1])} ${t}\n\n`); return; }
      if (tag === 'PRE') { const t = n.innerText.replace(/\n+$/, ''); if (t.trim()) push(`\n\n\`\`\`\n${t}\n\`\`\`\n\n`); return; }
      if (tag === 'BR') return push('\n');
      if (tag === 'LI') { push(`\n${n.parentElement?.tagName === 'OL' ? `${[...n.parentElement.children].indexOf(n) + 1}.` : '-'} `); return kids(n); }
      if (tag === 'BLOCKQUOTE') { const t = inner(n); if (t) push(`\n\n> ${t}\n\n`); return; }
      if (tag === 'TR') { push(`\n| ${[...n.cells].map(c => inner(c).replace(/\|/g, '/')).join(' | ')} |`); return; }
      if (tag === 'CODE') { const t = tidy(n.textContent); return push(t ? `\`${t}\`` : ''); }
      const block = BLOCK.has(tag);
      if (block) push('\n\n');
      kids(n);
      if (block) push('\n\n');
    }
    walk(root);
    // Trim around line breaks everywhere except inside code blocks.
    return out.join('').split(/(```\n[\s\S]*?\n```)/).map((s, i) => i % 2 ? s : s.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n- \n+/g, '\n- ').replace(/\n{3,}/g, '\n\n')).join('').trim();
  }
  const whole = document.body ? toMarkdown(document.body, true) : '';
  let text = whole;
  for (const el of document.querySelectorAll('article, main, [role=main]')) {
    if ((el.innerText || '').length < whole.length * 0.5) continue;
    const t = toMarkdown(el, true);
    if (t.length >= whole.length * 0.5) { text = t; break; }
  }

  // ---- structured data ----
  const nodes = [];
  const collect = x => { if (Array.isArray(x)) x.forEach(collect); else if (x && typeof x === 'object') { nodes.push(x); if (x['@graph']) collect(x['@graph']); } };
  document.querySelectorAll('script[type="application/ld+json"]').forEach(s => { try { collect(JSON.parse(s.textContent)); } catch { /* broken markup is common */ } });
  const typed = (...t) => nodes.find(n => [].concat(n['@type'] || []).some(x => t.includes(x)));
  const name = x => [].concat(x || []).map(y => typeof y === 'string' ? y : y?.name).filter(Boolean).join(', ');
  const facts = {}, fact = (k, v) => { const s = Array.isArray(v) ? v : tidy(String(v ?? '')); if (s.length) facts[k] = s; };
  const product = typed('Product', 'ProductGroup'), recipe = typed('Recipe'), event = typed('Event', 'MusicEvent', 'SportsEvent', 'BusinessEvent'), job = typed('JobPosting'), video = typed('VideoObject'), article = typed('Article', 'NewsArticle', 'BlogPosting', 'TechArticle');
  const offer = [].concat(product?.offers || [])[0];
  const price = offer?.price ?? offer?.lowPrice ?? (meta('product:price:amount', 'og:price:amount') || null);
  if (price !== null && price !== undefined) fact('price', `${price} ${offer?.priceCurrency || meta('product:price:currency', 'og:price:currency')}`);
  if (product) { fact('brand', name(product.brand)); fact('rating', product.aggregateRating?.ratingValue); }
  if (recipe) { fact('ingredients', [].concat(recipe.recipeIngredient || []).map(tidy)); fact('serves', [].concat(recipe.recipeYield || [])[0]); fact('time', String(recipe.totalTime || '').replace(/^P(?:0D)?T?/, '').toLowerCase()); }
  if (event) { fact('starts', event.startDate); fact('place', name(event.location)); }
  if (job) { fact('company', name(job.hiringOrganization)); fact('closes', job.validThrough); }

  // ---- media ----
  const media = [], seen = new Set();
  const add = m => { if (m.url && !seen.has(m.type + m.url)) { seen.add(m.type + m.url); media.push(m); } };
  const widest = set => (set || '').split(/,\s+/).map(s => s.trim().split(/\s+/)).sort((a, b) => (parseFloat(b[1]) || 0) - (parseFloat(a[1]) || 0))[0]?.[0];
  add({ type: 'cover', url: abs(meta('og:image:secure_url', 'og:image', 'twitter:image') || 'data:'), title: 'Cover' });
  const everything = [];
  (function gather(root) { for (const el of root.querySelectorAll('*')) { everything.push(el); if (el.shadowRoot) gather(el.shadowRoot); } })(document);
  const embed = u => {
    let m;
    if ((m = u.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|shorts\/|live\/|watch\?(?:[^#]*&)?v=)|youtu\.be\/)([\w-]{11})/))) return { url: `https://www.youtube.com/watch?v=${m[1]}`, poster: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` };
    if ((m = u.match(/vimeo\.com\/(?:video\/)?(\d{6,})/))) return { url: `https://vimeo.com/${m[1]}` };
    if ((m = u.match(/loom\.com\/(?:embed|share)\/(\w+)/))) return { url: `https://www.loom.com/share/${m[1]}` };
    if (/(?:fast\.wistia\.(?:net|com)\/embed|dailymotion\.com\/embed|embed\.ted\.com|player\.twitch\.tv)/.test(u)) return { url: u };
  };
  const here = embed(location.href);
  if (here) add({ type: 'video', ...here, title: tidy(meta('og:title') || document.title.replace(/ - YouTube$/, '')) });
  if (video) add({ type: 'video', url: here?.url || abs(video.contentUrl || video.embedUrl || video.url || 'data:'), title: name(video), poster: abs([].concat(video.thumbnailUrl || [])[0] || 'data:'), duration: String(video.duration || '').replace(/^PT/, '').toLowerCase() });
  const og = abs(meta('og:video:secure_url', 'og:video:url', 'og:video') || 'data:');
  if (og) add({ type: 'video', ...(embed(og) || { url: og }), title: tidy(meta('og:title')) });
  let backgrounds = 0;
  for (const el of everything) {
    const tag = el.tagName;
    if (tag === 'IMG') {
      const w = el.naturalWidth || el.width, h = el.naturalHeight || el.height;
      if (w && h && (w < 64 || h < 64)) continue;
      add({ type: 'image', url: abs(widest(el.srcset || el.dataset.srcset) || el.dataset.src || el.currentSrc || el.src || 'data:'), title: tidy(el.alt || el.closest('figure')?.querySelector('figcaption')?.innerText).slice(0, 200), width: w, height: h });
    } else if (tag === 'VIDEO') {
      if (here) continue;
      const src = abs(el.currentSrc || el.src || el.querySelector('source')?.src || 'data:');
      const length = Number.isFinite(el.duration) ? `${Math.floor(el.duration / 60)}m${Math.round(el.duration % 60)}s` : null;
      if (src || el.poster) add({ type: 'video', url: src || location.href, poster: el.poster ? abs(el.poster) : null, title: tidy(el.title || el.getAttribute('aria-label')), width: el.videoWidth, height: el.videoHeight, duration: length });
    } else if (tag === 'AUDIO') add({ type: 'audio', url: abs(el.currentSrc || el.src || el.querySelector('source')?.src || 'data:'), title: tidy(el.title) });
    else if (tag === 'IFRAME') { const e = embed(el.src || el.dataset.src || ''); if (e) add({ type: 'video', ...e, title: tidy(el.title) }); }
    else if (backgrounds < 40 && el.offsetWidth > 160 && el.offsetHeight > 100) {
      const bg = getComputedStyle(el).backgroundImage.match(/url\("?(https?:[^")]+)"?\)/)?.[1];
      if (bg) { backgrounds++; add({ type: 'image', url: bg, title: '', width: el.offsetWidth, height: el.offsetHeight }); }
    }
  }

  // ---- links ----
  const links = [], known = new Set();
  for (const a of everything) {
    if (a.tagName !== 'A' || !a.href) continue;
    const url = abs(a.href), label = tidy(a.innerText || a.title || a.getAttribute('aria-label')).slice(0, 160);
    if (!url || known.has(url) || url.split('#')[0] === location.href.split('#')[0]) continue;
    known.add(url); links.push({ url, text: label });
    const e = embed(url);
    if (e) add({ type: 'video', ...e, title: label });
  }

  // ---- transcripts ----
  const clock = s => { const n = Math.floor(s), h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60; return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(n % 60).padStart(2, '0')}`; };
  const seconds = t => t.split(':').reduce((n, x) => n * 60 + parseFloat(x.replace(',', '.')), 0);
  /** Joins short captions into passages of about 30 seconds, each marked with its start time. */
  function passages(cues) {
    const out = [];
    let start = null, words = [], last = '';
    for (const c of cues) {
      if (!c.text || c.text === last) continue;
      last = c.text;
      if (start === null || c.at - start >= 30) { if (words.length) out.push(`[${clock(start)}] ${words.join(' ')}`); start = c.at; words = []; }
      words.push(c.text);
    }
    if (words.length) out.push(`[${clock(start)}] ${words.join(' ')}`);
    return out.join('\n\n');
  }
  async function youtubeTranscript() {
    const read = () => [...document.querySelectorAll('transcript-segment-view-model, ytd-transcript-segment-renderer')].map(s => {
      const time = s.querySelector('[class*="SegmentViewModelTimestamp"]:not([class*="A11y"]), .segment-timestamp')?.textContent.trim();
      return time && { at: seconds(time), text: tidy(s.querySelector('[role=text], .segment-text')?.textContent) };
    }).filter(Boolean);
    let cues = read();
    if (cues.length) return passages(cues);
    const open = () => new Set([...document.querySelectorAll('ytd-engagement-panel-section-list-renderer[visibility$="EXPANDED"]')]), before = open();
    const button = document.querySelector('ytd-video-description-transcript-section-renderer button');
    if (!button) return '';
    button.click();
    for (let i = 0; i < 40 && !cues.length; i++) { await new Promise(r => setTimeout(r, 150)); cues = read(); }
    // Leave the page the way it was.
    for (const p of open()) if (!before.has(p)) (p.querySelector('#visibility-button button') || p.querySelector('button[aria-label*="lose"]'))?.click();
    return passages(cues);
  }
  async function trackTranscript() {
    const track = document.querySelector('video track[kind=captions][src], video track[kind=subtitles][src], video track:not([kind])[src]');
    if (!track) return '';
    const vtt = await (await fetch(track.src, { signal: AbortSignal.timeout(5000) })).text();
    return passages(vtt.replace(/\r/g, '').split('\n\n').map(b => {
      const m = b.match(/((?:\d+:)?\d+:\d+[.,]\d+)\s+-->[^\n]*\n([\s\S]+)/);
      return m && { at: seconds(m[1]), text: tidy(m[2].replace(/<[^>]+>/g, '')) };
    }).filter(Boolean));
  }
  try {
    const spoken = /(^|\.)youtube\.com$/.test(location.hostname) && here ? await youtubeTranscript() : await trackTranscript();
    if (spoken) text = `## Transcript\n\n${spoken}\n\n## Page\n\n${text}`;
  } catch { /* the rest of the page is still worth saving */ }

  const kind = here || (video && /video/.test(meta('og:type'))) ? 'video' : recipe ? 'recipe' : product || meta('og:type') === 'product' ? 'product' : job ? 'job' : event ? 'event'
    : /^https:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(location.href) ? 'repo' : article || /article/.test(meta('og:type')) ? 'article' : 'page';
  const heads = [...document.querySelectorAll('h1,h2,h3')].filter(visible).map(h => ({ level: +h.tagName[1], text: tidy(h.innerText).slice(0, 200) })).filter(h => h.text).slice(0, 150);
  return {
    url: location.href, title: tidy(document.title || meta('og:title') || heads[0]?.text), site: meta('og:site_name', 'application-name') || location.hostname.replace(/^www\./, ''),
    description: tidy(meta('og:description', 'description', 'twitter:description')), author: tidy(meta('author', 'article:author') || name(article?.author) || name(video?.author)).replace(/^https?:\/\/\S+$/, '') || null,
    published: meta('article:published_time') || article?.datePublished || video?.uploadDate || null, lang: document.documentElement.lang || null,
    keywords: meta('keywords').split(',').map(tidy).filter(Boolean), headings: heads, facts, kind, text, media, links, partial: false,
  };
})();
