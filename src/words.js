// Procedural word puzzles built from SCOWL (see src/data/SCOWL-LICENSE.txt).
// SCOWL sorts English words into size levels by how common they are; Outlier maps
// those levels onto its six altitude tiers, so "light" lands on the Launchpad
// while "bight" goes to Deep Space.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// OUTLIER (tier 5) is reserved for SCOWL's rarest level: genuinely obscure words.
const LEVEL_TIER = { 10: 0, 20: 1, 35: 2, 40: 3, 50: 3, 55: 4, 60: 4, 70: 4, 80: 5 };
export const CORE_MAX_LEVEL = 70;   // examples come from levels <= 70 (plus a few level-80 outliers)
export const SEED_MAX_LEVEL = 50;   // puzzles are seeded from reasonably known words

let cache = null;
export function dictionary() {
  if (cache) return cache;
  const file = fileURLToPath(new URL('./data/words.txt.gz', import.meta.url));
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
  const words = [];
  const seeds = [];
  let level = 10;
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (line[0] === '#') { level = Number(line.slice(1)); continue; }
    const entry = { w: line, level, tier: LEVEL_TIER[level] };
    words.push(entry);
    if (level <= SEED_MAX_LEVEL && line.length >= 4) seeds.push(entry);
  }
  const byWord = new Map(words.map((e) => [e.w, e]));
  cache = { words, seeds, byWord };
  return cache;
}

const q = (s) => `"${s.toUpperCase()}"`;
const an = (n) => ([8, 11, 18].includes(Number(n)) ? 'an' : 'a');

// Each family turns a seed word into a constraint. key: string id; test: predicate.
export const FAMILIES = {
  contains: {
    weight: 3,
    fromSeed(w, r) {
      const len = r() < 0.75 ? 3 : r() < 0.5 ? 2 : 4;
      if (w.length < len) return null;
      const i = Math.floor(r() * (w.length - len + 1));
      return w.slice(i, i + len);
    },
    keys: (w) => { const out = new Set(); for (let n = 2; n <= 4; n++) for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n)); return out; },
    test: (s) => (w) => w.includes(s),
    text: (s) => `Name a word containing ${q(s)}`,
  },
  startEnd: {
    weight: 4,
    fromSeed(w, r) {
      const a = w.slice(0, r() < 0.65 ? 2 : 3);
      const b = w.slice(-(r() < 0.6 ? 2 : 3));
      return w.length >= a.length + b.length + 1 ? `${a}.${b}` : null;
    },
    keys: (w) => { const out = new Set(); for (const n of [2, 3]) for (const m of [2, 3]) if (w.length >= n + m + 1) out.add(`${w.slice(0, n)}.${w.slice(-m)}`); return out; },
    test: (k) => { const [a, b] = k.split('.'); return (w) => w.length >= a.length + b.length + 1 && w.startsWith(a) && w.endsWith(b); },
    text: (k) => { const [a, b] = k.split('.'); return `Name a word that starts with ${q(a)} and ends with ${q(b)}`; },
  },
  startLen: {
    weight: 3,
    fromSeed(w, r) { const n = r() < 0.5 ? 2 : r() < 0.6 ? 3 : 4; return w.length >= n + 2 ? `${w.slice(0, n)}.${w.length}` : null; },
    keys: (w) => new Set([2, 3, 4].filter((n) => w.length >= n + 2).map((n) => `${w.slice(0, n)}.${w.length}`)),
    test: (k) => { const [a, n] = k.split('.'); return (w) => w.length === Number(n) && w.startsWith(a); },
    text: (k) => { const [a, n] = k.split('.'); return `Name ${an(n)} ${n}-letter word that starts with ${q(a)}`; },
  },
  endLen: {
    weight: 3,
    fromSeed(w, r) { const n = r() < 0.5 ? 2 : r() < 0.6 ? 3 : 4; return w.length >= n + 2 ? `${w.slice(-n)}.${w.length}` : null; },
    keys: (w) => new Set([2, 3, 4].filter((n) => w.length >= n + 2).map((n) => `${w.slice(-n)}.${w.length}`)),
    test: (k) => { const [a, n] = k.split('.'); return (w) => w.length === Number(n) && w.endsWith(a); },
    text: (k) => { const [a, n] = k.split('.'); return `Name ${an(n)} ${n}-letter word that ends with ${q(a)}`; },
  },
  containsLen: {
    weight: 2,
    fromSeed(w, r) { const n = r() < 0.65 ? 3 : 4; if (w.length < n + 2) return null; const i = 1 + Math.floor(r() * (w.length - n - 1)); return `${w.slice(i, i + n)}.${w.length}`; },
    keys: (w) => { const out = new Set(); for (const n of [3, 4]) for (let i = 0; i + n <= w.length; i++) out.add(`${w.slice(i, i + n)}.${w.length}`); return out; },
    test: (k) => { const [a, n] = k.split('.'); return (w) => w.length === Number(n) && w.includes(a); },
    text: (k) => { const [a, n] = k.split('.'); return `Name ${an(n)} ${n}-letter word containing ${q(a)}`; },
  },
  letterSuffix: {
    weight: 2,
    fromSeed(w, r) { const n = r() < 0.34 ? 2 : r() < 0.5 ? 3 : 4; return w.length >= n + 2 ? `${w[0]}.${w.slice(-n)}` : null; },
    keys: (w) => new Set([2, 3, 4].filter((n) => w.length >= n + 2).map((n) => `${w[0]}.${w.slice(-n)}`)),
    test: (k) => { const [a, b] = k.split('.'); return (w) => w.length >= b.length + 2 && w[0] === a && w.endsWith(b); },
    text: (k) => { const [a, b] = k.split('.'); return `Name a word that starts with ${q(a)} and ends with ${q(b)}`; },
  },
  startContains: {
    weight: 3,
    fromSeed(w, r) { const n = r() < 0.6 ? 2 : 3; if (w.length < n + 4) return null; const i = n + Math.floor(r() * (w.length - n - 2)); return `${w.slice(0, n)}.${w.slice(i, i + 3)}`; },
    keys: (w) => { const out = new Set(); for (const n of [2, 3]) for (let i = n; i + 3 <= w.length; i++) out.add(`${w.slice(0, n)}.${w.slice(i, i + 3)}`); return out; },
    test: (k) => { const [a, b] = k.split('.'); return (w) => w.startsWith(a) && w.indexOf(b, a.length) >= a.length; },
    text: (k) => { const [a, b] = k.split('.'); return `Name a word that starts with ${q(a)} and contains ${q(b)}`; },
  },
  containsEnd: {
    weight: 3,
    fromSeed(w, r) { const m = r() < 0.6 ? 2 : 3; if (w.length < m + 4) return null; const i = Math.floor(r() * (w.length - m - 2)); return `${w.slice(i, i + 3)}.${w.slice(-m)}`; },
    keys: (w) => { const out = new Set(); for (const m of [2, 3]) for (let i = 0; i + 3 <= w.length - m; i++) out.add(`${w.slice(i, i + 3)}.${w.slice(-m)}`); return out; },
    test: (k) => { const [a, b] = k.split('.'); return (w) => w.endsWith(b) && w.slice(0, -b.length).includes(a); },
    text: (k) => { const [a, b] = k.split('.'); return `Name a word containing ${q(a)} that ends with ${q(b)}`; },
  },
  startEndLen: {
    weight: 2,
    fromSeed(w, r) { const n = r() < 0.6 ? 1 : 2; const m = r() < 0.6 ? 2 : 3; return w.length >= n + m + 1 ? `${w.slice(0, n)}.${w.slice(-m)}.${w.length}` : null; },
    keys: (w) => { const out = new Set(); for (const n of [1, 2]) for (const m of [2, 3]) if (w.length >= n + m + 1) out.add(`${w.slice(0, n)}.${w.slice(-m)}.${w.length}`); return out; },
    test: (k) => { const [a, b, n] = k.split('.'); return (w) => w.length === Number(n) && w.startsWith(a) && w.endsWith(b); },
    text: (k) => { const [a, b, n] = k.split('.'); return `Name ${an(n)} ${n}-letter word that starts with ${q(a)} and ends with ${q(b)}`; },
  },
  containsBoth: {
    weight: 3,
    fromSeed(w, r) {
      if (w.length < 7) return null;
      const i = Math.floor(r() * (w.length - 5));
      const j = i + 3 + Math.floor(r() * (w.length - i - 5));
      const a = w.slice(i, i + 3); const b = w.slice(j, j + 3);
      return a === b ? null : [a, b].sort().join('.');
    },
    keys: (w) => {
      const out = new Set();
      for (let i = 0; i + 6 <= w.length; i++) for (let j = i + 3; j + 3 <= w.length; j++) {
        const a = w.slice(i, i + 3); const b = w.slice(j, j + 3);
        if (a !== b) out.add([a, b].sort().join('.'));
      }
      return out;
    },
    test: (k) => { const [a, b] = k.split('.'); return (w) => { const i = w.indexOf(a); const j = w.indexOf(b); if (i < 0 || j < 0) return false; return Math.abs(i - j) >= 3 || w.indexOf(a, i + 1) >= 0 || w.indexOf(b, j + 1) >= 0; }; },
    text: (k) => { const [a, b] = k.split('.'); return `Name a word containing both ${q(a)} and ${q(b)}`; },
  },
};

// tierCounts over core words only. Good puzzles have easy answers, rare answers, and are not huge.
export function isGoodPuzzle(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  const low = counts[0] + counts[1] + counts[2];
  const common = total - counts[5];
  return common >= 10 && common <= 2500 && low >= 2 && counts[3] + counts[4] >= 3 && counts[5] >= 1;
}

export function buildWordPrompt(family, key) {
  const fam = FAMILIES[family];
  const test = fam.test(key);
  const { words } = dictionary();
  const tiers = [[], [], [], [], [], []];
  const counts = [0, 0, 0, 0, 0, 0];
  for (const e of words) {
    if (!test(e.w)) continue;
    tiers[e.tier].push({ display: e.w, keys: [e.w], core: e.level <= CORE_MAX_LEVEL });
    counts[e.tier]++;
  }
  return { id: `w:${family}:${key}`, category: `word:${family}`, prompt: fam.text(key), tiers, counts, exact: true };
}

function weightedFamily(r) {
  const list = Object.entries(FAMILIES);
  const total = list.reduce((a, [, f]) => a + f.weight, 0);
  let x = r() * total;
  for (const [name, f] of list) { x -= f.weight; if (x < 0) return name; }
  return list[0][0];
}

export function randomWordPrompt(r, avoid = new Set()) {
  const { seeds } = dictionary();
  for (let tries = 0; tries < 200; tries++) {
    const family = weightedFamily(r);
    const seed = seeds[Math.floor(r() * seeds.length)].w;
    const key = FAMILIES[family].fromSeed(seed, r);
    if (!key || avoid.has(`w:${family}:${key}`)) continue;
    if (tries < 150 && [...avoid].some((id) => id.startsWith(`w:${family}:`))) continue;
    const p = buildWordPrompt(family, key);
    if (isGoodPuzzle(p.counts)) return p;
  }
  return buildWordPrompt('contains', 'ght');
}

// Exhaustively count every distinct puzzle the generator can produce.
export function countWordPuzzles() {
  const { words } = dictionary();
  const result = {};
  for (const [family, fam] of Object.entries(FAMILIES)) {
    const counts = new Map();
    for (const e of words) {
      for (const k of fam.keys(e.w)) {
        if (!fam.test(k)(e.w)) continue;
        let c = counts.get(k);
        if (!c) counts.set(k, (c = [0, 0, 0, 0, 0, 0]));
        c[e.tier]++;
      }
    }
    let good = 0;
    for (const c of counts.values()) if (isGoodPuzzle(c)) good++;
    result[family] = good;
  }
  return result;
}
