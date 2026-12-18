// Updates for every kind of install: the one-line installer, npm -g, and npx.
// The game checks GitHub on launch and installs a newer version in the background;
// your save file (~/.outlier/save.json) is never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = 'Clujkeebs/outlier';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const TARBALL = `https://codeload.github.com/${REPO}/tar.gz/refs/heads/main`;

export function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// 'git' (a developer checkout: never self-update), 'npx' (always fresh), or 'files' (replace in place)
export function installKind() {
  if (fs.existsSync(path.join(ROOT, '.git'))) return 'git';
  if (/[\\/]_npx[\\/]/.test(ROOT)) return 'npx';
  return 'files';
}

export async function latestVersion(timeoutMs = 2500) {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${REPO}/main/package.json?t=${Date.now()}`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()).version || null;
  } catch { return null; }
}

// Downloads the newest code and swaps it in. Returns { ok, version, msg }.
export async function installLatest({ timeoutMs = 60000 } = {}) {
  const kind = installKind();
  if (kind === 'git') return { ok: false, msg: 'this is a git checkout: run git pull' };
  if (kind === 'npx') return { ok: false, msg: 'npx always fetches the newest version: run npx --yes github:Clujkeebs/outlier' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outlier-update-'));
  try {
    const res = await fetch(TARBALL, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, msg: `download failed (${res.status})` };
    const tgz = path.join(tmp, 'outlier.tgz');
    fs.writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
    const out = path.join(tmp, 'x');
    fs.mkdirSync(out);
    const t = spawnSync('tar', ['-xzf', tgz, '-C', out, '--strip-components=1'], { stdio: 'ignore' });
    if (t.status !== 0) return { ok: false, msg: 'could not unpack the download (is tar installed?)' };
    const pkg = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'));
    for (const item of ['src', 'bin', 'server', 'scripts', 'package.json', 'README.md', 'LICENSE', 'install.sh', 'install.ps1']) {
      const from = path.join(out, item);
      if (!fs.existsSync(from)) continue;
      const to = path.join(ROOT, item);
      const staged = to + '.new';
      fs.rmSync(staged, { recursive: true, force: true });
      fs.cpSync(from, staged, { recursive: true });
      fs.rmSync(to, { recursive: true, force: true });
      fs.renameSync(staged, to);
    }
    return { ok: true, version: pkg.version };
  } catch (e) {
    return { ok: false, msg: e.code === 'EACCES' || e.code === 'EPERM' ? 'no permission to update this install folder' : e.message };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Called on launch. Never blocks the game: finds and installs updates in the background.
// Returns a promise of { installed: version } | { available: version } | null.
export async function autoUpdate(save) {
  if (process.env.OUTLIER_NO_UPDATE) return null;
  const latest = await latestVersion();
  save.lastUpdateCheck = Date.now();
  if (!latest || !newer(latest, VERSION)) return null;
  if (installKind() !== 'files') return { available: latest };
  const r = await installLatest();
  return r.ok ? { installed: r.version } : { available: latest, error: r.msg };
}

// `outlier update`
export async function updateCommand() {
  const latest = await latestVersion(8000);
  if (!latest) { console.log('Could not reach GitHub. Check your internet and try again.'); return 1; }
  if (!newer(latest, VERSION)) { console.log(`Outlier ${VERSION} is the newest version.`); return 0; }
  console.log(`Updating Outlier ${VERSION} → ${latest} …`);
  const r = await installLatest();
  if (r.ok) { console.log(`Updated to ${r.version}. Run outlier to play. Your progress is kept.`); return 0; }
  console.log(`Update failed: ${r.msg}`);
  if (installKind() === 'files') console.log('Reinstall with the one-line installer in the README; your progress is kept.');
  return 1;
}
