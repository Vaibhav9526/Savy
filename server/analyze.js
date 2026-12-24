// Local, offline analysis: category, tags and summary. No API key and no network.
// The MCP client can later improve any of these through savy_update.

const RULES = [
  ['Jobs', ['greenhouse.io', 'lever.co', 'wellfound.com', 'indeed.com', 'naukri.com', 'ashbyhq.com'], ['job description', 'apply now', 'responsibilities', 'years of experience', 'salary range', 'we are hiring']],
  ['Shopping', ['amazon.', 'flipkart.com', 'ebay.', 'etsy.com', 'myntra.com', 'aliexpress.', 'ikea.com', 'walmart.com', 'bestbuy.com'], ['add to cart', 'add to bag', 'buy now', 'free shipping', 'in stock', 'free delivery']],
  ['AI', ['openai.com', 'anthropic.com', 'claude.ai', 'claude.com', 'huggingface.co', 'chatgpt.com', 'replicate.com', 'deepmind.google', 'perplexity.ai', 'modelcontextprotocol.io'], ['llm', 'language model', 'machine learning', 'neural network', 'artificial intelligence', 'ai agent', 'agents', 'prompt', 'embeddings', 'mcp']],
  ['Design', ['dribbble.com', 'behance.net', 'figma.com', 'awwwards.com', 'mobbin.com', 'fonts.google.com', 'land-book.com', 'godly.website', 'savee.it', 'cosmos.so', 'pinterest.'], ['typography', 'typeface', 'ui design', 'ux design', 'branding', 'design system', 'color palette', 'illustration', 'logo design']],
  ['Code', ['github.com', 'gitlab.com', 'stackoverflow.com', 'npmjs.com', 'pypi.org', 'developer.mozilla.org', 'dev.to', 'crates.io', 'vercel.com', 'react.dev', 'nodejs.org', 'readthedocs.io', 'docs.rs'], ['npm install', 'api reference', 'javascript', 'typescript', 'python', 'function', 'repository', 'framework', 'library', 'developer', 'open source', 'compiler', 'database']],
  ['Learning', ['coursera.org', 'udemy.com', 'khanacademy.org', 'edx.org', 'arxiv.org', 'wikipedia.org', 'brilliant.org', 'freecodecamp.org'], ['course', 'lesson', 'tutorial', 'lecture', 'curriculum', 'beginner guide', 'abstract']],
  ['Money', ['bloomberg.com', 'tradingview.com', 'moneycontrol.com', 'zerodha.com', 'groww.in', 'coinbase.com', 'investopedia.com', 'finance.yahoo.com', 'stripe.com'], ['invest', 'stock price', 'mutual fund', 'tax', 'interest rate', 'portfolio', 'dividend', 'mortgage']],
  ['Travel', ['booking.com', 'airbnb.', 'tripadvisor.', 'skyscanner.', 'makemytrip.com', 'expedia.', 'agoda.com', 'lonelyplanet.com', 'google.com/maps'], ['itinerary', 'hotel', 'flights', 'things to do', 'check-in', 'visa', 'travel guide']],
  ['Food', ['allrecipes.com', 'seriouseats.com', 'bbcgoodfood.com', 'zomato.com', 'swiggy.com', 'food52.com', 'bonappetit.com'], ['recipe', 'ingredients', 'tablespoon', 'preheat', 'servings', 'restaurant']],
  ['Health', ['webmd.com', 'healthline.com', 'mayoclinic.org', 'nih.gov', 'examine.com', 'strava.com'], ['symptoms', 'workout', 'exercise', 'protein', 'nutrition', 'treatment', 'sleep quality']],
  ['Work', ['notion.so', 'notion.site', 'docs.google.com', 'linear.app', 'atlassian.net', 'slack.com', 'airtable.com', 'trello.com', 'asana.com', 'miro.com'], ['meeting notes', 'roadmap', 'okr', 'stakeholders', 'sprint']],
  ['News', ['nytimes.com', 'bbc.', 'theguardian.com', 'reuters.com', 'cnn.com', 'ndtv.com', 'thehindu.com', 'techcrunch.com', 'theverge.com', 'washingtonpost.com', 'news.ycombinator.com'], ['breaking news', 'reported on', 'correspondent', 'press release']],
  ['Social', ['twitter.com', 'x.com', 'reddit.com', 'linkedin.com', 'instagram.com', 'facebook.com', 'threads.net', 'threads.com', 'bsky.app', 'producthunt.com'], []],
  ['Video', ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv', 'ted.com', 'loom.com', 'netflix.com', 'dailymotion.com'], []],
];
export const CATEGORIES = [...RULES.map(r => r[0]), 'Reading', 'Other'];

// Sites that host every kind of content, so one correction says nothing about the next save.
const MIXED = ['youtube.com', 'youtu.be', 'github.com', 'medium.com', 'reddit.com', 'x.com', 'twitter.com', 'docs.google.com', 'google.com', 'substack.com', 'wikipedia.org', 'news.ycombinator.com', 'localhost'];
export const isMixedDomain = d => MIXED.some(m => d === m || d.endsWith('.' + m));

const STOP = new Set(`a about above after again all also am an and any are as at be because been before being below best between both but by can could did do does doing down during each every few for from further get got had has have having he her here hers him his home how i if in into is it its just let like ll login log make many may me menu might more most much must my need new no nor not now of off on once one only open or other our out over own page re read s same search see she should sign so some still such t take than that the their them then there these they this those through to too two under up us use used using ve very via want was way we were what when where which while who why will with would you your yours click cookie cookies skip content share follow subscribe view privacy terms com www http https org html official site website free online github youtube reddit medium amazon twitter linkedin wikipedia ago points point hours hour minutes days comments comment login javascript-disabled`.split(' '));

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function countPhrase(hay, phrase) {
  return Math.min(4, (hay.match(new RegExp(`\\b${escape(phrase)}`, 'g')) || []).length);
}
function matchesDomain(rule, domain, url) {
  if (rule.includes('/')) return url.includes(rule);
  if (rule.endsWith('.')) return new RegExp(`(^|\\.)${escape(rule)}`).test(domain);
  return domain === rule || domain.endsWith('.' + rule);
}

export function categorize({ url = '', domain = '', title = '', description = '', text = '', kind = '', words = 0 }) {
  if (kind === 'product') return 'Shopping';
  if (kind === 'recipe') return 'Food';
  if (kind === 'job') return 'Jobs';
  const head = `${title} ${description}`.toLowerCase();
  const body = text.slice(0, 12000).toLowerCase();
  let best = null, top = 0;
  for (const [name, domains, phrases] of RULES) {
    let score = domains.some(d => matchesDomain(d, domain, url)) ? 14 : 0;
    for (const p of phrases) score += countPhrase(head, p) * 4 + countPhrase(body, p);
    if (score > top) { top = score; best = name; }
  }
  if (top >= 5) return best;
  if (kind === 'video') return 'Video';
  return words > 250 ? 'Reading' : 'Other';
}

export function extractTags({ title = '', description = '', keywords = [], headings = [], text = '' }) {
  const score = new Map();
  const add = (s, w) => {
    for (const raw of s.toLowerCase().match(/[\p{L}][\p{L}\p{N}+#-]{2,23}/gu) || []) {
      const t = raw.replace(/-+$/, '');
      if (t.length < 3 || STOP.has(t)) continue;
      score.set(t, (score.get(t) || 0) + w);
    }
  };
  add(title, 6);
  add(description, 2);
  headings.slice(0, 25).forEach(h => add(h.text || String(h), 1.5));
  add(text.slice(0, 15000), 0.4);
  // Sites often declare the same generic keywords everywhere, so keep only those the page really uses.
  const hay = `${title} ${description} ${text.slice(0, 15000)}`.toLowerCase();
  const declared = keywords.map(k => k.toLowerCase().trim())
    .filter(k => k.length > 2 && k.length < 26 && !STOP.has(k) && hay.includes(k) && k.split(' ').length <= 3).slice(0, 3);
  const found = [...score].filter(([, s]) => s >= 4).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const out = [];
  for (const t of [...declared, ...found]) {
    if (out.length === 5) break;
    if (!out.some(o => o === t || o + 's' === t || t + 's' === o)) out.push(t);
  }
  return out;
}

export function summarize({ title = '', description = '', text = '' }) {
  const clean = description.replace(/\s+/g, ' ').trim();
  if (clean.length >= 90) return clean.slice(0, 400);
  const paragraphs = text.replace(/```[\s\S]*?```/g, '').split(/\n+/)
    .filter(l => !/^\s*(#|[-*>|]|\d+\.)/.test(l) && l.length > 60);
  // Split rather than match: a sentence regex goes quadratic on long text without punctuation.
  const sentences = paragraphs.slice(0, 40).join(' ').slice(0, 30000).split(/(?<=[.!?。])\s+/).map(s => s.trim())
    .filter(s => s.length > 40 && s.length < 320).slice(0, 60);
  if (!sentences.length) return clean || (paragraphs[0] || '').slice(0, 280);
  const freq = new Map();
  const words = s => (s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []).filter(w => !STOP.has(w));
  sentences.forEach(s => words(s).forEach(w => freq.set(w, (freq.get(w) || 0) + 1)));
  const inTitle = new Set(words(title));
  const picked = sentences.map((s, i) => {
    const w = words(s);
    const base = w.reduce((n, x) => n + freq.get(x) + (inTitle.has(x) ? 3 : 0), 0) / Math.sqrt(w.length + 1);
    return { s, i, score: base * (i < 4 ? 1.5 : 1) };
  }).sort((a, b) => b.score - a.score).slice(0, 2).sort((a, b) => a.i - b.i).map(x => x.s);
  return [clean, ...picked].filter(Boolean).join(' ').slice(0, 480);
}
