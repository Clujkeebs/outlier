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
  if (Math.abs(a.length - b.length) > 2) return 99;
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

function parseEntry([category, prompt, spec], id) {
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

export const PROMPTS = BANK.map(parseEntry);

// Returns { tier, display } or null when the answer is not on the board.
export function matchAnswer(prompt, input) {
  const n = normalize(input);
  if (!n) return null;
  const index = indexFor(prompt);
  if (prompt.exact) return index.get(n.replace(/ /g, '')) || null;
  const direct = index.get(n) || index.get(singular(n));
  if (direct) return direct;
  if (n.length < 4) return null;
  const allowed = n.length >= 9 ? 2 : 1;
  let best = null;
  let bestDist = allowed + 1;
  for (const [key, hit] of index) {
    if (key.length < 4) continue;
    const d = levenshtein(n, key);
    if (d < bestDist) { best = hit; bestDist = d; }
  }
  return best;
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
