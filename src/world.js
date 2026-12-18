// World stats for the Daily Launch: a shared leaderboard and the real share of players
// who gave each answer. Off when no server is set (OUTLIER_SERVER, or WORLD_SERVER below).
// Sends only: your callsign, a random player id, the date, your score, tiers and answers.
import crypto from 'node:crypto';

export const WORLD_SERVER = 'https://outlier-world-production.up.railway.app';
export const serverUrl = () => (process.env.OUTLIER_OFFLINE ? null : process.env.OUTLIER_SERVER || WORLD_SERVER);

function playerId(save) { return (save.playerId ||= crypto.randomBytes(12).toString('hex')); }

export async function submitDaily(save, { date, score, tiers, answers }) {
  const base = serverUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/daily`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3500),
      body: JSON.stringify({ date, id: playerId(save), name: save.name, score, tiers, answers }),
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

export async function fetchDaily(save, date) {
  const base = serverUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/daily/${date}?id=${playerId(save)}`, { signal: AbortSignal.timeout(3500) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// Ask the server's AI judge about an answer that isn't on the built-in list.
// Returns { valid, tier, name, why } or null when offline.
export async function judgeAnswer(prompt, answer) {
  const base = serverUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/judge`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(7000),
      body: JSON.stringify({ prompt, answer }),
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// Fresh AI-made questions from the server's growing pool, skipping ones this player has seen.
export async function fetchFresh(save, n = 3, theme = '') {
  const base = serverUrl();
  if (!base) return [];
  try {
    const res = await fetch(`${base}/api/fresh`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ n, theme, skip: (save.aiSeen || []).slice(-20000), seen: (save.seenQ || []).slice(-20000) }),
    });
    return res.ok ? (await res.json()).questions || [] : [];
  } catch { return []; }
}

// Learned rarity for these prompts (only ones with enough real plays). { [prompt]: { n, tiers } }
export async function fetchRarity(prompts) {
  const base = serverUrl();
  if (!base) return {};
  try {
    const q = prompts.map((p) => 'p=' + encodeURIComponent(p)).join('&');
    const res = await fetch(`${base}/api/rarity?${q}`, { signal: AbortSignal.timeout(2000) });
    return res.ok ? await res.json() : {};
  } catch { return {}; }
}
// Count one accepted answer. Returns { n, said, pct, tier } or null.
export async function postPlay(prompt, answer) {
  const base = serverUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/play`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(2500), body: JSON.stringify({ prompt, answer }) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
