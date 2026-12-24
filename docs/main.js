const $ = s => document.querySelector(s), NS = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const svg = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.append(e); return e; };

addEventListener('scroll', () => $('#nav').classList.toggle('off', scrollY > innerHeight * .55), { passive: true });

// ---- Savy's face ----
const face = $('#bot img');
const src = m => `img/moods/${m}.webp`;
['happy', 'love', 'shocked', 'thinking', 'reading', 'cool', 'wave'].forEach(m => { new Image().src = src(m); });
let turn = 0;
async function wear(mood, line) {
  const mine = ++turn, img = new Image(); img.src = src(mood);
  try { await img.decode(); } catch { return; }
  if (mine !== turn) return;
  face.src = img.src; $('#said').textContent = line;
  if (!still) face.animate([{ transform: 'translateY(4%) scale(1.05,.93)' }, { transform: 'translateY(-4%) scale(.98,1.03)', offset: .5 }, { transform: 'none' }], { duration: 320, easing: 'ease-out' });
}

// ---- the flow: tabs in, library out ----
const wide = innerWidth > 760, W = 1360, hub = { x: 580, y: 151 };
if (!wide) $('#flow').setAttribute('viewBox', '330 0 500 400');
const wires = Array.from({ length: 7 }, (_, i) => svg('path', { d: `M-60 ${14 + i * 54} C 220 ${14 + i * 54}, 300 ${hub.y - 24 + i * 8}, 472 ${hub.y - 24 + i * 8}` }, $('#wires')));
const cells = [];
if (wide) {
  for (let i = 0; i < 5; i++) svg('path', { d: `M690 ${hub.y - 16 + i * 8} C 740 ${hub.y - 16 + i * 8}, 740 ${54 + i * 48}, 800 ${54 + i * 48}` }, $('#wires'));
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) cells.push(svg('rect', { class: 'cell', x: 800 + c * 48, y: 36 + r * 48, width: 36, height: 36 }, $('#cells')));
}
const out = wide && svg('path', { d: `M1078 ${hub.y} H1232` }, $('#wires'));
if (wide) {
  svg('rect', { class: 'chat', x: 1232, y: hub.y - 38, width: 76, height: 76 }, $('#cells'));
  for (let i = 0; i < 3; i++) svg('rect', { x: 1249 + i * 16, y: hub.y - 4, width: 9, height: 9, fill: '#fff' }, $('#cells'));
}
const TABS = [['recipe', 'love', 'Dinner, sorted.'], ['40 min talk', 'reading', 'Read the transcript.'], ['lamp, 49 EUR', 'cool', 'Watching the price.'], ['job post', 'thinking', 'Filed under Jobs.'], ['report.pdf', 'happy', 'Kept the whole file.'], ['63 open tabs', 'shocked', 'Sixty-three?']];
let sent = 0, filled = wide ? [3, 7, 8, 14, 15, 16, 21, 22, 27] : [];
filled.forEach(i => cells[i].classList.add('on'));
function travel(node, path, ms, done) {
  const len = path.getTotalLength(), t0 = performance.now();
  (function step(now) {
    const t = Math.min(1, Math.max(0, now - t0) / ms), p = path.getPointAtLength(len * (t * t * (3 - 2 * t)));
    node.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${1 - Math.max(0, t - .8) * 3})`);
    if (t < 1) requestAnimationFrame(step); else { node.remove(); done(); }
  })(t0);
}
function send() {
  const [label, mood, line] = TABS[sent % TABS.length], path = wires[(sent * 3 + 1) % wires.length]; sent++;
  const g = svg('g', { class: 'pill' }, $('#tabs')), w = label.length * 7.4 + 24;
  svg('rect', { x: -w / 2, y: -14, width: w, height: 28 }, g); svg('text', {}, g).textContent = label;
  travel(g, path, 2300, () => {
    wear(mood, line);
    if (!wide) return;
    if (filled.length > 24) { filled.splice(0, 16).forEach(i => cells[i].classList.remove('on')); }
    const free = cells.map((_, i) => i).filter(i => !filled.includes(i)), i = free[(sent * 7) % free.length];
    filled.push(i); cells[i].classList.add('new', 'on'); setTimeout(() => cells[i].classList.remove('new'), 700);
    if (sent % 2 === 0) setTimeout(() => travel(svg('rect', { class: 'hop', x: -6, y: -6, width: 12, height: 12 }, $('#tabs')), out, 900, () => {}), 700);
  });
}
let timer = null;
if (!still) new IntersectionObserver(([e]) => {
  clearInterval(timer); timer = null;
  if (e.isIntersecting) { send(); timer = setInterval(() => document.hidden || send(), 2600); }
}).observe($('.flow'));
const POKES = [['wave', 'Hi.'], ['love', 'Close a tab. I dare you.'], ['cool', 'I remember everything.'], ['happy', 'That tickles.']];
let poke = 0;
$('#bot').onclick = () => wear(...POKES[poke++ % POKES.length]);

// ---- search demo: real results from a real library ----
const DEMO = [
  ['how to fall asleep', 'Found the words', 'Sleep hygiene', 'Trying purposefully to <mark>fall asleep</mark> may induce frustration that further prevents <mark>falling asleep</mark>…'],
  ['italian dinner', 'Close in meaning', 'Spaghetti alla puttanesca', 'Neither word was needed. Savy knew what you meant.'],
  ['spagheti', 'Read as “spaghetti”', 'Spaghetti alla puttanesca', 'One missing t. We have all been there.'],
];
const ask = $('.ask'), found = $('.found');
function show(i) {
  [...ask.children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
  found.innerHTML = `<small>${DEMO[i][1]}</small><b>${DEMO[i][2]}</b><p>${DEMO[i][3]}</p>`;
  if (!still) found.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
}
DEMO.forEach(([q], i) => { const b = document.createElement('button'); b.textContent = q; b.onclick = () => show(i); ask.append(b); });
show(0);

document.querySelectorAll('[data-copy]').forEach(b => { b.onclick = async () => { await navigator.clipboard.writeText(b.dataset.copy); b.lastElementChild.textContent = 'Copied'; setTimeout(() => { b.lastElementChild.textContent = 'Copy'; }, 1800); }; });
