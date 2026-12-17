import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function saveDir() {
  return process.env.OUTLIER_HOME || path.join(os.homedir(), '.outlier');
}
const file = () => path.join(saveDir(), 'save.json');

export function freshSave() {
  return {
    version: 1,
    name: '',
    xp: 0,
    games: 0,
    best: 0,
    tierCounts: [0, 0, 0, 0, 0, 0],
    misses: 0,
    answers: [],          // distinct answers ever given (normalized display)
    daily: {},            // date -> { score, tiers, answers }
    streak: 0,
    bestStreak: 0,
    lastDaily: null,
    partyGames: 0,
    onlineGames: 0,
    hosted: 0,
    challengesWon: 0,
    perfectGames: 0,
    unlocked: [],
    equipped: { ship: 'pod', theme: 'mission', title: 'cadet' },
  };
}

export function load() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const base = freshSave();
    return { ...base, ...data, equipped: { ...base.equipped, ...(data.equipped || {}) } };
  } catch {
    return freshSave();
  }
}

export function save(data) {
  fs.mkdirSync(saveDir(), { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file());
}
