// Stardust, supply crates, daily quests, power-ups and the codex.
// Everything here is earned by playing. There is nothing to buy with real money.
import { hash, rng, TIERS, normalize } from './game.js';

export const RARITY = {
  common:    { name: 'Common',    color: 250, weight: 60, dupe: 15 },
  rare:      { name: 'Rare',      color: 39,  weight: 28, dupe: 35 },
  epic:      { name: 'Epic',      color: 135, weight: 10, dupe: 80 },
  legendary: { name: 'Legendary', color: 214, weight: 2,  dupe: 200 },
};

// Cosmetics found in crates (the achievement unlocks live in unlocks.js).
export const CRATE_ITEMS = [
  // exhaust trails
  { id: 'trail:fire',      kind: 'trail', name: 'Afterburner',  rarity: 'common' },
  { id: 'trail:smoke',     kind: 'trail', name: 'Old Smokey',   rarity: 'common' },
  { id: 'trail:plasma',    kind: 'trail', name: 'Plasma Wake',  rarity: 'rare' },
  { id: 'trail:bubbles',   kind: 'trail', name: 'Bubble Jet',   rarity: 'rare' },
  { id: 'trail:sparkle',   kind: 'trail', name: 'Stardust Trail', rarity: 'epic' },
  { id: 'trail:matrix',    kind: 'trail', name: 'Green Rain',   rarity: 'epic' },
  { id: 'trail:rainbow',   kind: 'trail', name: 'Rainbow Road', rarity: 'legendary' },
  { id: 'trail:hearts',    kind: 'trail', name: 'Love Boost',   rarity: 'legendary' },
  // ships
  { id: 'ship:dart',       kind: 'ship',  name: 'Dart',         rarity: 'common' },
  { id: 'ship:barrel',     kind: 'ship',  name: 'Trash Barrel', rarity: 'common' },
  { id: 'ship:lander',     kind: 'ship',  name: 'Lunar Lander', rarity: 'rare' },
  { id: 'ship:cat',        kind: 'ship',  name: 'Space Cat',    rarity: 'rare' },
  { id: 'ship:ghost',      kind: 'ship',  name: 'Ghost',        rarity: 'epic' },
  { id: 'ship:dragon',     kind: 'ship',  name: 'Star Dragon',  rarity: 'epic' },
  { id: 'ship:crown',      kind: 'ship',  name: 'Royal Barge',  rarity: 'legendary' },
  { id: 'ship:blackhole',  kind: 'ship',  name: 'Singularity',  rarity: 'legendary' },
  // themes
  { id: 'theme:mint',      kind: 'theme', name: 'Mint',         rarity: 'common' },
  { id: 'theme:ember',     kind: 'theme', name: 'Ember',        rarity: 'rare' },
  { id: 'theme:ice',       kind: 'theme', name: 'Glacier',      rarity: 'rare' },
  { id: 'theme:vapor',     kind: 'theme', name: 'Vaporwave',    rarity: 'epic' },
  { id: 'theme:goldrush',  kind: 'theme', name: 'Gold Rush',    rarity: 'legendary' },
  // titles
  { id: 'title:wordsmith', kind: 'title', name: 'Wordsmith',    rarity: 'common' },
  { id: 'title:stargazer', kind: 'title', name: 'Stargazer',    rarity: 'common' },
  { id: 'title:hipster',   kind: 'title', name: 'Hipster',      rarity: 'rare' },
  { id: 'title:obscurist', kind: 'title', name: 'Obscurist',    rarity: 'epic' },
  { id: 'title:galaxybrain', kind: 'title', name: 'Galaxy Brain', rarity: 'legendary' },
];

export const POWERUPS = {
  scan:     { name: 'Scanner',  key: 'tab',    desc: 'reveals a rare answer\'s first letter and length' },
  overtime: { name: 'Overtime', key: 'ctrl-o', desc: '+10 seconds on the clock' },
};

export const CRATE_COST = 120;

export function itemName(id) { return CRATE_ITEMS.find((i) => i.id === id)?.name || id; }

// Roll a crate. Returns { item, dupe, stardust, powerup }
export function rollCrate(save, r = Math.random) {
  const pityKey = 'cratePity';
  save[pityKey] = (save[pityKey] || 0) + 1;
  // one in five crates is a power-up bundle or a stardust pile instead of a cosmetic
  const roll = r();
  if (roll < 0.12) { const kind = r() < 0.5 ? 'scan' : 'overtime'; const n = 2; save.powerups[kind] = (save.powerups[kind] || 0) + n; return { powerup: kind, count: n }; }
  if (roll < 0.2) { const amt = 60 + Math.floor(r() * 90); save.stardust += amt; return { stardust: amt }; }
  // guarantee an epic or better every 10 crates
  const pool = Object.entries(RARITY);
  let rarity;
  if (save[pityKey] >= 10) rarity = r() < 0.15 ? 'legendary' : 'epic';
  else {
    let x = r() * pool.reduce((a, [, v]) => a + v.weight, 0);
    for (const [k, v] of pool) { x -= v.weight; if (x < 0) { rarity = k; break; } }
  }
  if (rarity === 'epic' || rarity === 'legendary') save[pityKey] = 0;
  const choices = CRATE_ITEMS.filter((i) => i.rarity === rarity);
  const item = choices[Math.floor(r() * choices.length)];
  const dupe = save.owned.includes(item.id);
  if (dupe) save.stardust += RARITY[rarity].dupe; else save.owned.push(item.id);
  return { item, dupe, stardust: dupe ? RARITY[rarity].dupe : 0 };
}

// ---------------------------------------------------------------- quests
// Each quest reads a finished game: { mode, rounds: [{ tier, answer, ms }], score }
export const QUESTS = [
  { id: 'moon3',   text: 'Land 3 answers at The Moon or higher', goal: 3, reward: 60, step: (g) => g.rounds.filter((x) => x.tier >= 3).length },
  { id: 'outlier', text: 'Find an OUTLIER answer',                 goal: 1, reward: 70, step: (g) => g.rounds.filter((x) => x.tier === 5).length },
  { id: 'score350', text: 'Score 350+ in one launch',               goal: 1, reward: 60, step: (g) => (g.score >= 350 ? 1 : 0) },
  { id: 'daily',   text: 'Play the Daily Launch',                  goal: 1, reward: 40, step: (g) => (g.mode === 'daily' ? 1 : 0) },
  { id: 'quick3',  text: 'Answer within 5 seconds, 3 times',       goal: 3, reward: 50, step: (g) => g.rounds.filter((x) => x.tier >= 0 && x.ms <= 5000).length },
  { id: 'combo3',  text: 'Hit a ×3 combo',                         goal: 1, reward: 70, step: (g) => (maxCombo(g.rounds) >= 3 ? 1 : 0) },
  { id: 'games2',  text: 'Play 2 launches',                        goal: 2, reward: 40, step: () => 1 },
  { id: 'long5',   text: 'Give 5 answers with 8+ letters',         goal: 5, reward: 50, step: (g) => g.rounds.filter((x) => x.answer && normalize(x.answer).replace(/ /g, '').length >= 8).length },
  { id: 'friends', text: 'Play with friends (party or online)',    goal: 1, reward: 80, step: (g) => (g.mode === 'party' || g.mode === 'online' ? 1 : 0) },
  { id: 'clean',   text: 'Finish a launch with no Scrubbed rounds', goal: 1, reward: 50, step: (g) => (g.rounds.every((x) => x.tier >= 0) ? 1 : 0) },
  { id: 'deep4',   text: 'Reach Deep Space or higher 4 times',     goal: 4, reward: 70, step: (g) => g.rounds.filter((x) => x.tier >= 4).length },
];
function maxCombo(rounds) { let c = 0; let m = 0; for (const x of rounds) { c = x.tier >= 3 ? c + 1 : 0; m = Math.max(m, c); } return m; }

export function todaysQuests(save, date) {
  if (save.quests?.date === date) return save.quests.list;
  const r = rng(hash(`quests-${date}`));
  const pool = QUESTS.slice();
  const list = [];
  while (list.length < 3) list.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  save.quests = { date, list: list.map((q) => ({ id: q.id, progress: 0, done: false })) };
  return save.quests.list;
}
export const questDef = (id) => QUESTS.find((q) => q.id === id);

// Advance quests from a finished game; returns the quests completed by it.
export function advanceQuests(save, date, game) {
  const list = todaysQuests(save, date);
  const finished = [];
  for (const q of list) {
    if (q.done) continue;
    const def = questDef(q.id);
    q.progress = Math.min(def.goal, q.progress + def.step(game));
    if (q.progress >= def.goal) {
      q.done = true;
      save.stardust += def.reward;
      save.xp += def.reward;
      finished.push(def);
    }
  }
  if (finished.length && list.every((q) => q.done)) save.crates += 1; // all three: bonus crate
  return finished;
}

// ---------------------------------------------------------------- codex
// Tracks every answer ever found for the hand-written categories, plus word puzzle words.
export function discover(save, prompt, display) {
  if (!display) return false;
  const key = prompt.base != null ? `c${prompt.base}` : 'words';
  const list = (save.codex[key] ||= []);
  const k = normalize(display);
  if (list.includes(k)) return false;
  list.push(k);
  return true;
}

export function codexProgress(save, PROMPTS) {
  return PROMPTS.map((p) => {
    const total = p.tiers.reduce((n, t) => n + t.length, 0);
    const found = (save.codex[`c${p.base}`] || []).length;
    return { prompt: p.prompt, found, total };
  });
}

// ---------------------------------------------------------------- rewards
export function stardustFor(score, tiers) {
  return Math.round(score / 8) + tiers.filter((t) => t === TIERS.length - 1).length * 5;
}
