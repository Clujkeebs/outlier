// Campaign: 60 missions across 6 sectors. Each sector has its own rule and a shorter clock.
import { hash } from './game.js';

export const SECTORS = [
  { name: 'Low Earth Orbit', rule: 'cats',   seconds: 25, color: [120, 200, 255], desc: 'Warm-up: classic "Name a ___" questions.' },
  { name: 'Lunar Belt',      rule: 'letters', seconds: 22, color: [220, 220, 200], desc: 'Every question comes with a starting letter.' },
  { name: 'Red Frontier',    rule: 'noPad',  seconds: 20, color: [255, 110, 80],  desc: 'Launchpad answers score nothing. Think past the obvious.' },
  { name: 'Ring World',      rule: 'blitz',  seconds: 12, color: [240, 170, 80],  desc: 'Blitz: 12 seconds a question. Type fast.' },
  { name: 'The Deep',        rule: 'sudden', seconds: 16, color: [90, 110, 255],  desc: 'Sudden death: one Scrubbed round ends the mission.' },
  { name: 'Outlier Nebula',  rule: 'elite',  seconds: 15, color: [255, 90, 230],  desc: 'Only The Moon or higher is accepted. Common answers bounce.' },
];
export const MISSIONS_PER_SECTOR = 10;
export const MISSION_ROUNDS = 5;
export const TOTAL_MISSIONS = SECTORS.length * MISSIONS_PER_SECTOR;

export function mission(i) {
  const sector = SECTORS[Math.floor(i / MISSIONS_PER_SECTOR)];
  const n = i % MISSIONS_PER_SECTOR;
  const one = Math.round((100 + i * 3) / 5) * 5;
  return {
    index: i,
    code: `${Math.floor(i / MISSIONS_PER_SECTOR) + 1}-${n + 1}`,
    sector,
    seed: hash(`outlier-campaign-${i}`),
    targets: [one, Math.round((one * 1.35) / 5) * 5, Math.round((one * 1.7) / 5) * 5],
  };
}
export const starsFor = (m, score) => m.targets.filter((t) => score >= t).length;
export const isUnlocked = (save, i) => i === 0 || (save.campaign?.[i - 1] || 0) >= 1;
export const totalStars = (save) => Object.values(save.campaign || {}).reduce((a, b) => a + b, 0);
