import { dayNumber, normalize } from './game.js';

export const MAX_LEVEL = 50;
export const xpForLevel = (n) => 150 * n * (n - 1); // L2=300, L5=3000, L10=13500, L50=367500
export function levelFor(xp) {
  let n = 1;
  while (n < MAX_LEVEL && xp >= xpForLevel(n + 1)) n++;
  return n;
}
export const RANKS = [
  [1, 'Cadet', 250], [5, 'Pilot', 45], [10, 'Navigator', 42], [15, 'Captain', 39], [20, 'Commander', 220],
  [25, 'Commodore', 208], [30, 'Admiral', 202], [35, 'Star Marshal', 171], [40, 'Void Walker', 135], [45, 'Cosmic Sage', 201], [50, 'Galactic Legend', 226],
];
export function rankFor(level) { let r = RANKS[0]; for (const x of RANKS) if (level >= x[0]) r = x; return { name: r[1], color: r[2], from: r[0] }; }

export const SHIPS = {
  pod:       { art: ['  ^  ', ' (o) ', ' /_\\ '] },
  shuttle:   { art: ['  /\\  ', ' |==| ', '/|__|\\'] },
  saucer:    { art: ['  ___  ', '=(o o)=', "  '''  "] },
  starhawk:  { art: ['   |   ', '\\_/^\\_/', '  /_\\  '] },
  leviathan: { art: [' _/=\\_ ', '<[###]>', '  vvv  '] },
  comet:     { art: ['   *   ', '  (@)  ', " '';'' "], color: 220 },
  duck:      { art: ['  __  ', '<(o )__', ' (____/'], color: 226 },
  ufo:       { art: ['  .-.  ', '(=====)', " ' ' ' "], color: 48 },
  'ship:dart':      { art: ['  ^  ', ' /|\\ ', '/_|_\\'], rgb: [200, 230, 255] },
  'ship:barrel':    { art: [' ___ ', '|===|', '|___|'], rgb: [170, 170, 180] },
  'ship:lander':    { art: [' _n_ ', '[(o)]', '/   \\'], rgb: [230, 230, 210] },
  'ship:cat':       { art: [' /\\_/\\ ', '( o.o )', ' > ^ < '], rgb: [255, 180, 100] },
  'ship:ghost':     { art: [' .-. ', '(o o)', '|vvv|'], rgb: [235, 240, 255] },
  'ship:dragon':    { art: ['  __/>', '<(o )=', ' /\\/\\ '], rgb: [120, 255, 140] },
  'ship:crown':     { art: [' \\^^^/ ', ' |o o| ', '/_____\\'], rgb: [255, 215, 60] },
  'ship:blackhole': { art: ['  .-.  ', '-( @ )-', "  '-'  "], rgb: [190, 110, 255] },
};

// Theme = accent color, secondary color, dim color (xterm 256 codes)
export const THEMES = {
  mission:   { accent: 45,  second: 255, dim: 244, star: 250 },
  phosphor:  { accent: 46,  second: 120, dim: 28,  star: 34 },
  synthwave: { accent: 201, second: 51,  dim: 97,  star: 213 },
  solar:     { accent: 220, second: 208, dim: 136, star: 229 },
  void:      { accent: 255, second: 250, dim: 238, star: 245 },
  aurora:    { accent: 'rainbow', second: 159, dim: 66, star: 123 },
  'theme:mint':     { accent: 121, second: 194, dim: 30,  star: 158 },
  'theme:ember':    { accent: 202, second: 223, dim: 94,  star: 216 },
  'theme:ice':      { accent: 117, second: 195, dim: 67,  star: 153 },
  'theme:vapor':    { accent: 213, second: 123, dim: 61,  star: 219 },
  'theme:goldrush': { accent: 220, second: 229, dim: 136, star: 228 },
};

const level = (s) => levelFor(s.xp);
export const UNLOCKS = [
  // ships
  { id: 'pod',       kind: 'ship',  name: 'Pod',          desc: 'Standard issue.', test: () => true },
  { id: 'shuttle',   kind: 'ship',  name: 'Shuttle',      desc: 'Reach level 2.', test: (s) => level(s) >= 2 },
  { id: 'saucer',    kind: 'ship',  name: 'Saucer',       desc: 'Reach level 4.', test: (s) => level(s) >= 4 },
  { id: 'starhawk',  kind: 'ship',  name: 'Starhawk',     desc: 'Reach level 7.', test: (s) => level(s) >= 7 },
  { id: 'leviathan', kind: 'ship',  name: 'Leviathan',    desc: 'Find 25 OUTLIER answers.', test: (s) => s.tierCounts[5] >= 25 },
  { id: 'comet',     kind: 'ship',  name: 'Golden Comet', desc: 'Score 700+ in one game.', test: (s) => s.best >= 700 },
  { id: 'duck',      kind: 'ship',  name: 'Rubber Duck',  desc: 'Win a challenge from a friend.', test: (s) => s.challengesWon >= 1 },
  { id: 'ufo',       kind: 'ship',  name: 'Party UFO',    desc: 'Play 3 games with friends.', test: (s) => s.partyGames + s.onlineGames >= 3 },
  // themes
  { id: 'mission',   kind: 'theme', name: 'Mission Control', desc: 'Default cyan.', test: () => true },
  { id: 'phosphor',  kind: 'theme', name: 'Phosphor',     desc: 'Reach level 3.', test: (s) => level(s) >= 3 },
  { id: 'synthwave', kind: 'theme', name: 'Synthwave',    desc: '3-day daily streak.', test: (s) => s.bestStreak >= 3 },
  { id: 'solar',     kind: 'theme', name: 'Solar Flare',  desc: 'Reach level 5.', test: (s) => level(s) >= 5 },
  { id: 'void',      kind: 'theme', name: 'The Void',     desc: 'Reach level 10.', test: (s) => level(s) >= 10 },
  { id: 'aurora',    kind: 'theme', name: 'Aurora',       desc: '7-day daily streak.', test: (s) => s.bestStreak >= 7 },
  // titles
  { id: 'cadet',      kind: 'title', name: 'Cadet',        desc: 'Everyone starts somewhere.', test: () => true },
  { id: 'navigator',  kind: 'title', name: 'Navigator',    desc: 'Reach level 3.', test: (s) => level(s) >= 3 },
  { id: 'oddball',    kind: 'title', name: 'Oddball',      desc: 'Find 75 OUTLIER answers.', test: (s) => s.tierCounts[5] >= 75 },
  { id: 'captain',    kind: 'title', name: 'Party Captain', desc: 'Host an online room.', test: (s) => s.hosted >= 1 },
  { id: 'devotee',    kind: 'title', name: 'Daily Devotee', desc: '7-day daily streak.', test: (s) => s.bestStreak >= 7 },
  { id: 'flawless',   kind: 'title', name: 'Flawless',     desc: 'Land all 7 rounds at The Moon or higher.', test: (s) => s.perfectGames >= 1 },
  { id: 'lexicon',    kind: 'title', name: 'Walking Lexicon', desc: 'Give 150 different answers.', test: (s) => s.answers.length >= 150 },
  { id: 'legend',     kind: 'title', name: 'Galactic Legend', desc: 'Reach level 50.', test: (s) => level(s) >= 50 },
  { id: 'cartographer', kind: 'title', name: 'Cartographer', desc: 'Earn 3 stars on every campaign mission in sector 1.', test: (s) => [...Array(10).keys()].every((i) => (s.campaign?.[i] || 0) >= 3) },
  { id: 'conqueror',  kind: 'title', name: 'Conqueror',    desc: 'Clear all 60 campaign missions.', test: (s) => Object.keys(s.campaign || {}).filter((k) => s.campaign[k] >= 1).length >= 60 },
];

export function refreshUnlocks(save) {
  const fresh = [];
  for (const u of UNLOCKS) {
    if (!save.unlocked.includes(u.id) && u.test(save)) { save.unlocked.push(u.id); fresh.push(u); }
  }
  return fresh;
}

export function isUnlocked(save, id) { return save.unlocked.includes(id) || UNLOCKS.find((u) => u.id === id)?.test(save); }

// mode: daily | unlimited | party | online | challenge
export function recordGame(save, { mode, date, tiers, answers, score, won = false, hosted = false }) {
  const before = levelFor(save.xp);
  let xp = score;
  if (mode === 'daily') xp += 100;
  if (mode === 'party' || mode === 'online') xp += 50;
  if (mode === 'campaign') xp += 30;
  save.xp += xp;
  save.games += 1;
  save.best = Math.max(save.best, score);
  for (const t of tiers) { if (t < 0) save.misses += 1; else save.tierCounts[t] += 1; }
  const known = new Set(save.answers);
  for (const a of answers) { if (a) { const k = normalize(a); if (!known.has(k)) { known.add(k); save.answers.push(k); } } }
  if (tiers.length === 7 && tiers.every((t) => t >= 3)) save.perfectGames += 1;
  if (mode === 'party') save.partyGames += 1;
  if (mode === 'online') save.onlineGames += 1;
  if (hosted) save.hosted += 1;
  if (mode === 'challenge' && won) save.challengesWon += 1;
  if (mode === 'daily' && date) {
    save.daily[date] = { score, tiers, answers };
    const prev = save.lastDaily;
    save.streak = prev && dayNumber(date) - dayNumber(prev) === 1 ? save.streak + 1 : (prev === date ? save.streak : 1);
    save.bestStreak = Math.max(save.bestStreak, save.streak);
    save.lastDaily = date;
  }
  const newUnlocks = refreshUnlocks(save);
  const after = levelFor(save.xp);
  let levelCrates = 0;
  for (let l = before + 1; l <= after; l++) { save.crates = (save.crates || 0) + 1; save.stardust = (save.stardust || 0) + 25 * l; levelCrates++; }
  return { xp, levelBefore: before, levelAfter: after, newUnlocks, levelCrates };
}

export function currentStreak(save, today) {
  if (!save.lastDaily) return 0;
  const gap = dayNumber(today) - dayNumber(save.lastDaily);
  return gap <= 1 ? save.streak : 0;
}
