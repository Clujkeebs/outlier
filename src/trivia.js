// Generated "Name a ___" questions built from Wikidata (see scripts/build-wikidata.mjs).
// The data file holds a shared entity table (labels + aliases, most famous first) and
// questions as [family, subject text, delta-encoded entity indices]. Prompts come out in
// the same shape as game.js PROMPTS entries; answers are split into tiers by fame.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { normalize, TIERS } from './game.js';

let data = null;
export function loadTrivia() {
  if (data) return data;
  const file = fileURLToPath(new URL('./data/trivia.json.gz', import.meta.url));
  let raw;
  try { raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')); } catch {
    data = { families: [], labels: [], aliases: [], human: new Set(), q: [] };
    return data;
  }
  const human = new Set(); let h = 0;
  for (const d of raw.humans || []) { h += d; human.add(h); }
  data = { families: raw.families, labels: raw.labels, aliases: raw.aliases || [], human, q: raw.q };
  return data;
}

export function countTrivia() { return loadTrivia().q.length; }

// Share of answers that ends each tier: top ~10% are tier 0, the last ~15% tier 5.
const CUM = [0.10, 0.27, 0.46, 0.66, 0.85, 1];
export function tierEnds(n) {
  const ends = CUM.map((c) => Math.round(n * c));
  for (let i = 0; i < ends.length; i++) ends[i] = Math.max(ends[i], i + 1, i ? ends[i - 1] + 1 : 1);
  for (let i = ends.length - 1; i >= 0; i--) ends[i] = Math.min(ends[i], n - (ends.length - 1 - i));
  return ends;
}

// Extra keys for a label: the part after a colon ("Breath of the Wild"), the part before it,
// the name without a club suffix ("Liverpool" for "Liverpool F.C."), without the subject in
// front ("Corolla" for "Toyota Corolla"), and for people their surname ("Curry").
// Only used when exactly one answer would claim them.
const CLUB = /^(fc|cf|fk|sc|ac|as|ss|sv|afc|cd|ca|sk|bk|if|ik) | (fc|afc|cf|sc|bc|fk|sk|bk|ac|if|ik|cd|ssc)$/;
function extraKeys(label, human, subject) {
  const out = [];
  const colon = label.indexOf(':');
  if (colon > 0) {
    const before = normalize(label.slice(0, colon)); const after = normalize(label.slice(colon + 1));
    if (after.length >= 4) out.push(after);
    if (before.length >= 4) out.push(before);
  }
  const k = normalize(label);
  const club = k.replace(CLUB, '').trim();
  if (club !== k && club.length >= 4) out.push(club);
  if (subject && k.startsWith(subject + ' ') && k.length - subject.length > 3) out.push(k.slice(subject.length + 1));
  if (human) {
    const words = normalize(label.replace(/\s*\([^)]*\)\s*/g, ' ')).split(' ').filter((w) => !/^(jr|sr|ii|iii|iv)$/.test(w));
    const last = words[words.length - 1];
    if (words.length >= 2 && last && last.length >= 4) out.push(last);
  }
  return out;
}

export function triviaPrompt(index) {
  const d = loadTrivia();
  const row = d.q[index];
  if (!row) return null;
  const [famIdx, subject, deltas] = row;
  const fam = d.families[famIdx];
  const ids = []; let at = 0;
  for (const x of deltas) { at += x; ids.push(at); }
  const answers = ids.map((i) => ({ display: d.labels[i], human: d.human.has(i), names: [d.labels[i], ...(d.aliases[i] ? d.aliases[i].split('|') : [])] }));
  // every label claims its own key first, then aliases fill in (more famous answer wins a clash)
  const seen = new Set();
  const list = answers.map((a) => {
    const k = normalize(a.display);
    const keys = k && !seen.has(k) ? [k] : [];
    keys.forEach((x) => seen.add(x));
    return { display: a.display, keys, human: a.human, names: a.names };
  });
  for (const a of list) {
    for (const k of a.names.slice(1).map(normalize)) if (k && !seen.has(k)) { seen.add(k); a.keys.push(k); }
  }
  // extra keys only when exactly one answer would claim them
  const claims = new Map();
  const subj = normalize(subject);
  list.forEach((a, i) => extraKeys(a.display, a.human, subj).forEach((k) => { if (!seen.has(k)) claims.set(k, claims.has(k) && claims.get(k) !== i ? -1 : i); }));
  for (const [k, i] of claims) if (i >= 0) list[i].keys.push(k);
  const ends = tierEnds(list.length);
  const tiers = ends.map((end, t) => list.slice(t ? ends[t - 1] : 0, end).filter((a) => a.keys.length).map(({ display, keys }) => ({ display, keys })));
  if (tiers.length !== TIERS.length) throw new Error('tier mismatch');
  return { id: `t:${index}`, base: `t:${index}`, category: fam.category, family: fam.key, prompt: fam.template.replace('{}', () => subject), tiers };
}

// r: a seeded rng from game.js rng(); avoid: ids already used.
export function randomTriviaPrompt(r, avoid = new Set()) {
  const n = countTrivia();
  if (!n) return null;
  for (let tries = 0; tries < 50; tries++) {
    const i = Math.floor(r() * n);
    if (!avoid.has(`t:${i}`)) return triviaPrompt(i);
  }
  return triviaPrompt(Math.floor(r() * n));
}
