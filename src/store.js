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
    equipped: { ship: 'pod', theme: 'mission', title: 'cadet', trail: 'trail:fire' },
    stardust: 0,
    crates: 1,             // a starter crate
    cratePity: 0,
    owned: ['trail:fire'], // cosmetics found in crates
    powerups: { scan: 2, overtime: 1 },
    codex: {},
    quests: null,
    campaign: {},          // mission index -> stars (0-3)
    lastUpdateCheck: 0,
    recent: [],            // recently played question ids, so games don't repeat
  };
}

export function load() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const base = freshSave();
    // Old saves keep working after updates: missing fields come from the defaults.
    return { ...base, ...data, equipped: { ...base.equipped, ...(data.equipped || {}) }, powerups: { ...base.powerups, ...(data.powerups || {}) } };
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
