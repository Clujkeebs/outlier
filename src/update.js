// Update checks: compares this install with the latest version on GitHub.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = 'Clujkeebs/outlier';
export const VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version;

export function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// Checks at most every 6 hours; never blocks the game for more than 2.5s.
export async function checkForUpdate(save, { force = false } = {}) {
  if (process.env.OUTLIER_NO_UPDATE_CHECK) return null;
  const fresh = Date.now() - (save.lastUpdateCheck || 0) < 6 * 3600 * 1000;
  if (!force && fresh) return save.latestVersion && newer(save.latestVersion, VERSION) ? save.latestVersion : null;
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${REPO}/main/package.json`, { signal: AbortSignal.timeout(2500), cache: 'no-store' });
    if (!res.ok) return null;
    const latest = (await res.json()).version;
    save.lastUpdateCheck = Date.now();
    save.latestVersion = latest;
    return newer(latest, VERSION) ? latest : null;
  } catch { return null; }
}

export const viaNpx = () => /[\\/]_npx[\\/]/.test(fileURLToPath(import.meta.url));

// Reinstalls from GitHub. Your save file (~/.outlier) is untouched.
export function runUpdate() {
  if (viaNpx()) {
    console.log('\nYou are playing through npx. Run this to get the newest version:\n\n  npx --yes github:Clujkeebs/outlier@main\n\nOr install it for good:  npm install -g github:Clujkeebs/outlier\n');
    return 0;
  }
  console.log(`\nUpdating Outlier from github.com/${REPO} …\n`);
  const r = spawnSync('npm', ['install', '-g', `github:${REPO}`], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status === 0) console.log('\nUpdated. Run `outlier` to play the new version. Your progress is kept.\n');
  else console.log('\nThe update did not finish. If npm says EACCES, see the README section "Install errors".\n');
  return r.status ?? 1;
}
