import { BANK2 } from './bank2.js';
import { BANK3 } from './bank3.js';
import { BANK4 } from './bank4.js';
import { BANK } from './bank.js';

export const ROUNDS = 7;
export const ROUND_SECONDS = 25;

// Six altitudes, from the answer everybody says to the one nobody does.
export const TIERS = [
  { name: 'Launchpad',    short: 'PAD',  points: 10,  color: 250, emoji: '⬜' },
  { name: 'Stratosphere', short: 'STR',  points: 25,  color: 39,  emoji: '🟦' },
  { name: 'Low Orbit',    short: 'ORB',  points: 45,  color: 42,  emoji: '🟩' },
  { name: 'The Moon',     short: 'MUN',  points: 65,  color: 220, emoji: '🟨' },
  { name: 'Deep Space',   short: 'DSP',  points: 85,  color: 208, emoji: '🟧' },
  { name: 'OUTLIER',      short: 'OUT',  points: 100, color: 201, emoji: '🟪' },
];
export const MISS = { name: 'Scrubbed', short: '---', points: 0, color: 240, emoji: '⬛' };
export const COMBO_FROM = 3;   // The Moon or higher keeps a combo going
export const COMBO_STEP = 10;  // +10, +20, +30... per round the combo lasts
export const UNIQUE_BONUS = 15;
// Quick answers earn up to +10: full bonus within 3s, nothing after 13s.
export function speedBonus(ms) { if (ms == null) return 0; const s = ms / 1000; return s <= 3 ? 10 : s >= 13 ? 0 : Math.round((10 * (13 - s)) / 10); }

export function normalize(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’`".,!?()]/g, '')
    .replace(/[-_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

function singular(s) {
  if (s.length > 4 && s.endsWith('ies')) return s.slice(0, -3) + 'y';
  if (s.length > 4 && /(ches|shes|xes|ses|oes)$/.test(s)) return s.slice(0, -2);
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
  return s;
}

// Optimal string alignment distance: a swapped pair of letters counts as one typo.
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function parseEntry([category, prompt, spec], id) {
  const seen = new Set();
  const tiers = spec.split(' / ').map((chunk) =>
    chunk.split(',').map((a) => a.trim()).filter(Boolean).map((a) => {
      const names = a.split('|').map((n) => n.trim());
      const keys = [...new Set(names.map(normalize))].filter((k) => k && !seen.has(k));
      keys.forEach((k) => seen.add(k));
      return { display: names[0], keys };
    }).filter((a) => a.keys.length),
  );
  if (tiers.length !== TIERS.length) throw new Error(`Prompt "${prompt}" needs ${TIERS.length} tiers, has ${tiers.length}`);
  return { id: `c:${id}`, base: id, category, prompt, tiers };
}

export function indexFor(prompt) {
  if (prompt.index) return prompt.index;
  const index = new Map();
  prompt.tiers.forEach((list, tier) => list.forEach((answer) => answer.keys.forEach((k) => {
    if (!index.has(k)) index.set(k, { tier, display: answer.display });
    if (prompt.exact) return;
    const s = singular(k);
    if (!index.has(s)) index.set(s, { tier, display: answer.display });
  })));
  Object.defineProperty(prompt, 'index', { value: index, enumerable: false });
  return index;
}

// Prompts kept in the file for history but left out of play: too niche for a party game.
const RETIRED = new Set(['Name a Unix command', 'Name a git command', 'Name a programming language', 'Name a Shakespeare play', 'Name a constellation', 'Name a moon in our solar system', 'Name a word that rhymes with "cat"',
  // covered by the pop culture bank
  'Name a toy', 'Name a music genre', 'Name a famous landmark', 'Name a candy']);
export const PROMPTS = [...BANK, ...BANK2, ...BANK3, ...BANK4].filter((e) => !RETIRED.has(e[1])).map(parseEntry);

// Sound-alike key: catches spelling mistakes that edit distance alone misses
// ("nite" ~ "night", "foto" ~ "photo", "brocolli" ~ "broccoli").
export function soundKey(s) {
  return s.replace(/ /g, '')
    .replace(/ph/g, 'f').replace(/gh/g, '').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/c([eiy])/g, 's$1').replace(/c/g, 'k')
    .replace(/x/g, 'ks').replace(/z/g, 's').replace(/wh/g, 'w').replace(/y/g, 'i').replace(/ee|ea|ie/g, 'i').replace(/oo|ou/g, 'u')
    .replace(/(.)\1+/g, '$1')
    .replace(/(?!^)[aeiou]/g, '');
}
const typoBudget = (len) => (len <= 3 ? 0 : len <= 5 ? 1 : len <= 8 ? 2 : len <= 12 ? 3 : 4);

function soundIndexFor(prompt) {
  if (prompt.soundIndex) return prompt.soundIndex;
  const m = new Map();
  for (const [key, hit] of indexFor(prompt)) {
    if (key.length < 4) continue;
    const k = soundKey(key);
    if (!m.has(k)) m.set(k, hit);
    else if (m.get(k) && m.get(k).display !== hit.display) m.set(k, null); // two answers sound alike: ambiguous
  }
  Object.defineProperty(prompt, 'soundIndex', { value: m, enumerable: false });
  return m;
}

// Optional real-word check (set by the app from the dictionary): a correctly spelled real
// word is never autocorrected into a different answer ("apple" must not become "apply").
let isRealWord = () => false;
export function setWordCheck(fn) { isRealWord = fn; }

// Returns { tier, display, corrected? } or null when the answer is not on the board.
// Tries the answer as typed, then forgiving variants: filler words dropped, the prompt's own
// words dropped ("peanut butter cookie" for a cookie prompt), then any answer named inside it
// ("lamb chops" -> lamb), then per-word spelling fixes ("brake dancing" -> breakdancing).
const FILLER = new Set(['a', 'an', 'the', 'some', 'my', 'of', 'type', 'kind']);
export function matchAnswer(prompt, input) {
  const n = normalize(input);
  if (!n) return null;
  const first = matchCore(prompt, n);
  if (first || prompt.exact) return first;
  const promptWords = new Set(normalize(prompt.prompt || '').split(' ').flatMap((w) => [w, singular(w)]));
  const words = n.split(' ');
  const variants = [
    words.filter((w) => !FILLER.has(w)).join(' '),
    words.filter((w) => !FILLER.has(w) && !promptWords.has(w) && !promptWords.has(singular(w))).join(' '),
  ];
  for (const v of variants) if (v && v !== n) { const h = matchCore(prompt, v); if (h) return { ...h, corrected: true }; }
  if (words.length > 1) {
    // an answer named inside the input, longest first
    const index = indexFor(prompt);
    for (let len = words.length - 1; len >= 1; len--) {
      for (let i = 0; i + len <= words.length; i++) {
        const sub = words.slice(i, i + len).join(' ');
        if (sub.replace(/ /g, '').length < 4 || FILLER.has(sub)) continue;
        const h = index.get(sub) || index.get(singular(sub));
        if (h) return { ...h, corrected: true, partial: true };
      }
    }
    // fix each word on its own, then retry ("brake dancing" -> "break dancing" -> breakdancing)
    const vocab = new Set();
    for (const key of index.keys()) for (const w of key.split(' ')) if (w.length >= 3) vocab.add(w);
    const fixed = words.map((w) => {
      if (vocab.has(w) || w.length < 4) return w;
      let best = w; let bd = typoBudget(w.length) + 1;
      for (const v of vocab) { if (Math.abs(v.length - w.length) > 2) continue; const d = levenshtein(w, v); if (d < bd || (d === bd && v[0] === w[0] && best[0] !== w[0])) { bd = d; best = v; } }
      return bd <= Math.max(1, typoBudget(w.length)) ? best : w;
    }).join(' ');
    if (fixed !== n) { const h = matchCore(prompt, fixed, true); if (h) return { ...h, corrected: true }; }
  }
  return null;
}

function matchCore(prompt, n, skipRealWord = false) {
  if (!n) return null;
  const index = indexFor(prompt);
  const squashed = n.replace(/ /g, '');
  const direct = index.get(n) || index.get(squashed) || (prompt.exact ? null : index.get(singular(n)));
  if (direct) return direct;
  if (prompt.exact || squashed.length < 4) return null;
  const realWord = !skipRealWord && !n.includes(' ') && isRealWord(n) && isRealWord(singular(n));
  // 1. spacing ("ice cream" vs "icecream")
  for (const [key, hit] of index) if (key.replace(/ /g, '') === squashed) return { ...hit, corrected: true };
  // 2. closest spelling within a budget that grows with word length; ties go to the same first letter
  const allowed = typoBudget(squashed.length);
  let best = null; let bestScore = Infinity; let tie = false;
  for (const [key, hit] of index) {
    if (key.length < 4) continue;
    const d = levenshtein(n, key);
    if (d > allowed) continue;
    const score = d * 2 + (key[0] === n[0] ? 0 : 1);
    if (score < bestScore) { best = hit; bestScore = score; tie = false; }
    else if (score === bestScore && best && hit.display !== best.display) tie = true;
  }
  if (realWord) return null;
  if (best && !tie) return { ...best, corrected: true };
  // 3. sounds the same
  const snd = soundIndexFor(prompt).get(soundKey(squashed));
  if (snd) return { ...snd, corrected: true };
  // 4. a unique start of a long answer ("tyrannosa" -> tyrannosaurus rex)
  if (!prompt.exact && squashed.length >= 5) {
    let only = null;
    for (const [key, hit] of index) {
      if (key.replace(/ /g, '').startsWith(squashed)) { if (only && only.display !== hit.display) { only = null; break; } only = hit; }
    }
    if (only) return { ...only, corrected: true };
  }
  return null;
}

// --- seeded randomness -----------------------------------------------------
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- daily -----------------------------------------------------------------
export const EPOCH = '2026-12-17';
export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function dayNumber(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [ey, em, ed] = EPOCH.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ey, em - 1, ed)) / 86400000) + 1;
}
export function dailySeed(dateStr) { return hash(`outlier-daily-${dateStr}`); }

// --- scoring -----------------------------------------------------------------
// rounds: array of tier indexes (-1 = miss). Returns per-round points with combo.
export function scoreRounds(tiers, times = []) {
  let combo = 0;
  return tiers.map((t, i) => {
    if (t < 0) { combo = 0; return { base: 0, combo: 0, speed: 0, total: 0 }; }
    const base = TIERS[t].points;
    let bonus = 0;
    if (t >= COMBO_FROM) { combo += 1; bonus = combo > 1 ? (combo - 1) * COMBO_STEP : 0; } else combo = 0;
    const speed = speedBonus(times[i]);
    return { base, combo: bonus, speed, total: base + bonus + speed };
  });
}

export function tierOf(t) { return t < 0 ? MISS : TIERS[t]; }

export function shareText({ label, tiers, score }) {
  const grid = tiers.map((t) => tierOf(t).emoji).join('');
  return `${label} · ${score} pts\n${grid}\nplay: npx github:Clujkeebs/outlier`;
}

// Challenge codes: share a seed + your score so a friend plays the same seven prompts.
export function encodeChallenge({ seed, name, score, tiers }) {
  const body = [seed.toString(36), name.replace(/[~]/g, ''), score, tiers.map((t) => (t < 0 ? 'x' : t)).join('')].join('~');
  return 'OUT-' + Buffer.from(body, 'utf8').toString('base64url');
}
export function decodeChallenge(code) {
  try {
    const raw = Buffer.from(String(code).trim().replace(/^OUT-/i, ''), 'base64url').toString('utf8');
    const [s, name, score, t] = raw.split('~');
    const seed = parseInt(s, 36);
    if (!Number.isFinite(seed) || !name || !t || t.length !== ROUNDS) return null;
    return { seed, name, score: Number(score), tiers: [...t].map((c) => (c === 'x' ? -1 : Number(c))) };
  } catch { return null; }
}

// A few answers the player could have given from the rarest tiers.
export function rareExamples(prompt, count = 3, r = Math.random) {
  const pool = [...prompt.tiers[5], ...prompt.tiers[4]].filter((a) => a.core !== false).map((a) => a.display);
  const out = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return out;
}
