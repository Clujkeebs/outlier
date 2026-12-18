// World stats for the Daily Launch: a shared leaderboard and the real share of players
// who gave each answer. Off when no server is set (OUTLIER_SERVER, or WORLD_SERVER below).
// Sends only: your callsign, a random player id, the date, your score, tiers and answers.
import crypto from 'node:crypto';

export const WORLD_SERVER = null;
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
