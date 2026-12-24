// Search by meaning, fully offline. A small static embedding model: every word piece has a vector,
// and a text's vector is the average of its pieces. Rough, but instant and dependency-free.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIM = 256;
const file = n => fileURLToPath(new URL(`./model/${n}`, import.meta.url));
let model;
function load() {
  if (model) return model;
  const words = readFileSync(file('vocab.txt'), 'utf8').split('\n'), raw = readFileSync(file('vectors.bin'));
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  return model = { vocab: new Map(words.map((w, i) => [w, i])), scale: new Float32Array(buf, 0, words.length), vec: new Int8Array(buf, words.length * 4) };
}
function* pieces(text, vocab) {
  const plain = text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  for (const [w] of plain.matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)) {
    if (w.length > 60) continue;
    const ids = [];
    let at = 0;
    while (at < w.length) {
      let end = w.length, id;
      for (; end > at; end--) if ((id = vocab.get((at ? '##' : '') + w.slice(at, end))) !== undefined) break;
      if (id === undefined) { ids.length = 0; break; }
      ids.push(id); at = end;
    }
    yield* ids;
  }
}
/** True for real words, so they are never treated as typos. */
export const known = word => load().vocab.has(word);
/** Unit-length vector, or null when nothing in the text is known. */
export function embed(text) {
  const { vocab, scale, vec } = load(), out = new Float32Array(DIM);
  let n = 0;
  for (const id of pieces(text, vocab)) { const s = scale[id], o = id * DIM; for (let d = 0; d < DIM; d++) out[d] += vec[o + d] * s; n++; }
  const len = Math.hypot(...out);
  if (!n || !len) return null;
  for (let d = 0; d < DIM; d++) out[d] /= len;
  return out;
}
/** Passages of roughly 110 words, evenly sampled when a page is very long. */
export function passages(text, max = 40) {
  const words = text.replace(/[#|`>*_]+/g, ' ').split(/\s+/).filter(Boolean), size = 110, all = [];
  for (let i = 0; i < words.length; i += size) all.push(words.slice(i, i + size).join(' '));
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, i) => all[Math.floor(i * all.length / max)]);
}
export const pack = v => Buffer.from(Int8Array.from(v, x => Math.round(Math.max(-1, Math.min(1, x * 2)) * 127)).buffer);
/** Cosine similarity of a query vector with each packed vector in a blob. Returns the best and its index. */
export function closest(query, blob) {
  let best = -1, at = 0;
  for (let i = 0; i * DIM < blob.length; i++) {
    let dot = 0;
    for (let d = 0, o = i * DIM; d < DIM; d++) dot += query[d] * ((blob[o + d] << 24) >> 24);
    if (dot > best) { best = dot; at = i; }
  }
  return { score: best / 254, at };
}

/** Edits needed to turn a into b, counting a swap of neighbours as one. Gives up above max. */
export function edits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], prev2[j - 2] + 1);
      low = Math.min(low, row[j]);
    }
    if (low > max) return max + 1;
    prev2 = prev; prev = row;
  }
  return prev[b.length];
}
