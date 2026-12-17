import { dayNumber, normalize } from './game.js';

export const xpForLevel = (n) => 250 * n * (n - 1); // L1=0, L2=500, L3=1500, L4=3000...
export function levelFor(xp) {
  let n = 1;
  while (xp >= xpForLevel(n + 1)) n++;
  return n;
}

export const SHIPS = {
  pod:       { art: ['  ^  ', ' (o) ', ' /_\\ '] },
  shuttle:   { art: ['  /\\  ', ' |==| ', '/|__|\\'] },
  saucer:    { art: ['  ___  ', '=(o o)=', "  '''  "] },
  starhawk:  { art: ['   |   ', '\\_/^\\_/', '  /_\\  '] },
  leviathan: { art: [' _/=\\_ ', '<[###]>', '  vvv  '] },
  comet:     { art: ['   *   ', '  (@)  ', " '';'' "], color: 220 },
  duck:      { art: ['  __  ', '<(o )__', ' (____/'], color: 226 },
  ufo:       { art: ['  .-.  ', '(=====)', " ' ' ' "], color: 48 },
};

// Theme = accent color, secondary color, dim color (xterm 256 codes)
export const THEMES = {
  mission:   { accent: 45,  second: 255, dim: 244, star: 250 },
  phosphor:  { accent: 46,  second: 120, dim: 28,  star: 34 },
  synthwave: { accent: 201, second: 51,  dim: 97,  star: 213 },
  solar:     { accent: 220, second: 208, dim: 136, star: 229 },
  void:      { accent: 255, second: 250, dim: 238, star: 245 },
  aurora:    { accent: 'rainbow', second: 159, dim: 66, star: 123 },
};

const level = (s) => levelFor(s.xp);
export const UNLOCKS = [
  // ships
  { id: 'pod',       kind: 'ship',  name: 'Pod',          desc: 'Standard issue.', test: () => true },
  { id: 'shuttle',   kind: 'ship',  name: 'Shuttle',      desc: 'Reach level 2.', test: (s) => level(s) >= 2 },
  { id: 'saucer',    kind: 'ship',  name: 'Saucer',       desc: 'Reach level 4.', test: (s) => level(s) >= 4 },
  { id: 'starhawk',  kind: 'ship',  name: 'Starhawk',     desc: 'Reach level 7.', test: (s) => level(s) >= 7 },
  { id: 'leviathan', kind: 'ship',  name: 'Leviathan',    desc: 'Find 10 OUTLIER answers.', test: (s) => s.tierCounts[5] >= 10 },
  { id: 'comet',     kind: 'ship',  name: 'Golden Comet', desc: 'Score 550+ in one game.', test: (s) => s.best >= 550 },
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
  { id: 'oddball',    kind: 'title', name: 'Oddball',      desc: 'Find 25 OUTLIER answers.', test: (s) => s.tierCounts[5] >= 25 },
  { id: 'captain',    kind: 'title', name: 'Party Captain', desc: 'Host an online room.', test: (s) => s.hosted >= 1 },
  { id: 'devotee',    kind: 'title', name: 'Daily Devotee', desc: '7-day daily streak.', test: (s) => s.bestStreak >= 7 },
  { id: 'flawless',   kind: 'title', name: 'Flawless',     desc: 'Land all 7 rounds at The Moon or higher.', test: (s) => s.perfectGames >= 1 },
  { id: 'lexicon',    kind: 'title', name: 'Walking Lexicon', desc: 'Give 150 different answers.', test: (s) => s.answers.length >= 150 },
  { id: 'commander',  kind: 'title', name: 'Commander',    desc: 'Reach level 15.', test: (s) => level(s) >= 15 },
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
  return { xp, levelBefore: before, levelAfter: levelFor(save.xp), newUnlocks };
}

export function currentStreak(save, today) {
  if (!save.lastDaily) return 0;
  const gap = dayNumber(today) - dayNumber(save.lastDaily);
  return gap <= 1 ? save.streak : 0;
}
