import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  TIERS, MISS, ROUNDS, ROUND_SECONDS, UNIQUE_BONUS, COMBO_FROM, PROMPTS, matchAnswer, scoreRounds, tierOf, shareText,
  encodeChallenge, decodeChallenge, rareExamples, parseEntry, setWordCheck, localDate, dayNumber, dailySeed, speedBonus, normalize,
} from './game.js';
import { pickPrompts, countAllPrompts, letterVariants } from './prompts.js';
import { dictionary } from './words.js';
import { load, save as persist } from './store.js';
import { UNLOCKS, SHIPS, levelFor, xpForLevel, recordGame, refreshUnlocks, currentStreak, rankFor, MAX_LEVEL } from './unlocks.js';
import { CRATE_ITEMS, RARITY, CRATE_COST, POWERUPS, rollCrate, todaysQuests, questDef, advanceQuests, discover, codexProgress, stardustFor, itemName } from './economy.js';
import { SECTORS, MISSIONS_PER_SECTOR, MISSION_ROUNDS, TOTAL_MISSIONS, mission, starsFor, isUnlocked, totalStars } from './campaign.js';
import { VERSION, autoUpdate, updateCommand } from './update.js';
import { serverUrl, submitDaily, fetchDaily, judgeAnswer, fetchFresh, fetchRarity, postPlay } from './world.js';
import { Scene, crateFrame } from './scene.js';
import { createRoom, connect, lanAddresses, DEFAULT_PORT } from './net.js';
import * as ui from './ui.js';
import { bigText } from './bigtext.js';

const { accent, second, dim, col, B, R, frame, paint, box, center, padEnd, padStart, cut, gradient, PALETTES, rgb } = ui;
let S = load();
let updateNote = null; // { installed } or { available } from the background update
const saveNow = () => persist(S);
const W = () => ui.WIDTH();
const today = () => localDate();

// ---------------------------------------------------------------- wildcards
const WILD_TIER = 1;
function logClaim(prompt, answer) {
  try {
    const dir = process.env.OUTLIER_HOME || path.join(os.homedir(), '.outlier');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'claims.txt'), `${prompt.prompt}\t${answer}\n`);
  } catch {}
}

// ---------------------------------------------------------------- fresh questions
// Picks a seed whose questions you have not seen lately. Prompts stay a pure function of the
// seed, so challenge codes still replay the exact same questions for a friend.
function freshSeed(kind = 'cats', count = ROUNDS) {
  const seen = new Set(S.recent || []);
  let best = null; let bestSeen = Infinity;
  for (let k = 0; k < 60 && bestSeen > 0; k++) {
    const seed = crypto.randomInt(2 ** 31);
    const n = pickPrompts(seed, count, kind).filter((p) => p.base != null && seen.has(p.base)).length;
    if (n < bestSeen) { best = seed; bestSeen = n; }
  }
  return best;
}
// ---------------------------------------------------------------- never the same question twice
// Every question you've ever been asked is remembered (S.seenQ). Games are built only from
// questions you haven't had: fresh AI-made ones first, then unseen built-in ones.
let LETTER_POOL = null;
const letterPool = () => (LETTER_POOL ||= PROMPTS.flatMap(letterVariants));
const shuffled = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
function markQ(prompts) {
  const set = new Set(S.seenQ || []);
  for (const p of prompts) if (p) set.add(p.prompt.toLowerCase());
  S.seenQ = [...set].slice(-50000);
}
async function freshPrompts(n, theme = '') {
  const out = [];
  if (n <= 0) return out;
  for (const q of await fetchFresh(S, n, theme)) {
    try { const p = parseEntry([q.category, q.prompt, q.spec], `ai:${q.id}`); p.id = `ai:${q.id}`; p.base = null; p.fresh = q.id; out.push(p); } catch {}
  }
  return out;
}
async function pickUnseen(n = ROUNDS, { filter = () => true, theme = '', ai = 3 } = {}) {
  const seen = new Set(S.seenQ || []);
  const fresh = (p) => filter(p) && !seen.has(p.prompt.toLowerCase());
  const cats = shuffled(PROMPTS.filter(fresh));
  const letters = shuffled(letterPool().filter(fresh));
  const wantAI = Math.min(n, Math.max(ai, n - cats.length - letters.length));
  const out = (await freshPrompts(wantAI + 2, theme)).filter(fresh).slice(0, wantAI);
  S.aiSeen = [...(S.aiSeen || []), ...out.map((p) => p.fresh)].slice(-20000);
  const bases = new Set();
  while (out.length < n && (cats.length || letters.length)) {
    const from = (Math.random() < 0.2 && letters.length) || !cats.length ? letters : cats;
    const p = from.shift();
    if (bases.has(p.base)) continue;
    bases.add(p.base); out.push(p);
  }
  // everything has been played: fall back to the questions you saw longest ago
  if (out.length < n) {
    const old = (S.seenQ || []).slice(0, 4000);
    for (const q of old) { if (out.length >= n) break; const p = PROMPTS.find((x) => x.prompt.toLowerCase() === q && filter(x)); if (p && !out.includes(p)) out.push(p); }
    S.seenQ = (S.seenQ || []).filter((q) => !out.some((p) => p.prompt.toLowerCase() === q));
  }
  return shuffled(out);
}
function markSeen(prompts) {
  const keep = Math.max(20, Math.floor(PROMPTS.length * 0.7));
  S.recent = [...(S.recent || []).filter((b) => !prompts.some((p) => p.base === b)), ...prompts.filter((p) => p.base != null).map((p) => p.base)].slice(-keep);
}

// ---------------------------------------------------------------- look & feel helpers
function shipOf(id = S.equipped.ship) {
  const s = SHIPS[id] || SHIPS.pod;
  const xterm = s.color != null ? s.color : null;
  return { ...s, rgb: s.rgb || (xterm != null ? x256rgb(xterm) : [245, 245, 255]) };
}
function x256rgb(n) {
  if (n >= 232) { const v = 8 + (n - 232) * 10; return [v, v, v]; }
  const i = n - 16; const lv = [0, 95, 135, 175, 215, 255];
  return [lv[Math.floor(i / 36) % 6], lv[Math.floor(i / 6) % 6], lv[i % 6]];
}
const allTitles = () => [...UNLOCKS.filter((u) => u.kind === 'title'), ...CRATE_ITEMS.filter((i) => i.kind === 'title')];
const titleName = () => allTitles().find((u) => u.id === S.equipped.title)?.name || 'Cadet';
const stardust = (n) => rgb([255, 215, 90]) + `✦ ${n.toLocaleString()}` + R;
const stars = (n, of = 3) => rgb([255, 210, 60]) + '★'.repeat(n) + R + dim('☆'.repeat(of - n));

function tierTag(t) { const tier = tierOf(t); return col(tier.color, B + tier.name + R); }
function legend() { return TIERS.map((t) => col(t.color, t.short) + dim(` ${t.points}`)).join(dim(' · ')); }

function statusLine() {
  const lvl = levelFor(S.xp);
  const rank = rankFor(lvl);
  const lo = xpForLevel(lvl);
  const hi = xpForLevel(lvl + 1);
  const frac = lvl >= MAX_LEVEL ? 1 : (S.xp - lo) / (hi - lo);
  const streak = currentStreak(S, today());
  const atRisk = streak > 0 && !S.daily[today()];
  const q = todaysQuests(S, today());
  return [
    col(rank.color, B + rank.name + R) + ' ' + second(`${S.name}`),
    accent(`LV ${lvl}`) + ' ' + gradient(ui.bar(frac, 10, '■', '·'), PALETTES.title),
    stardust(S.stardust),
    streak ? (atRisk ? col(196, B + `streak ${streak} at risk!` + R) : col(208, `streak ${streak}`)) : dim('no streak'),
    dim(`quests ${q.filter((x) => x.done).length}/3`),
  ].join(dim('  ·  '));
}

function header() {
  const t = Date.now() / 4000;
  const lines = [
    '',
    ...ui.LOGO.map((l, k) => center(gradient(l, PALETTES.title, t + k * 0.04))),
    center(dim('name the answer nobody else would') + dim(`  ·  v${VERSION}`)),
    '',
    center(statusLine()),
  ];
  if (updateNote?.installed) lines.push(center(rgb([120, 255, 160]) + B + `✚ updated to v${updateNote.installed} — restart outlier to play it` + R));
  else if (updateNote?.available) lines.push(center(rgb([255, 210, 90]) + `✚ v${updateNote.available} is out — run: outlier update` + R));
  lines.push('');
  return lines;
}

function copyToClipboard(text) {
  const tries = process.platform === 'darwin' ? [['pbcopy']] : process.platform === 'win32' ? [['clip']] : [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '-b']];
  for (const [cmd, ...args] of tries) { const r = spawnSync(cmd, args, { input: text }); if (r.status === 0) return true; }
  return false;
}

async function message(title, sub = '', wait = 0) {
  paint([...header(), ...frame([B + second(title) + R, dim(sub), '', dim('press any key')])]);
  await ui.anyKey(wait);
}

// ---------------------------------------------------------------- launch
const sceneRows = () => Math.max(10, Math.min(22, ui.rows() - 13));

async function launch(tier, top, pts = null) {
  const sc = new Scene({ H: sceneRows(), ship: shipOf(), trail: S.equipped.trail });
  const show = (extra = []) => paint([...top, ...frame(sc.render()), ...extra]);
  ui.animStart(); // any key skips to the end
  try {
    if (tier < 0) {
      sc.smoke = true;
      for (let f = 0; f < 10; f++) { sc.shake = f % 2 ? 1 : -1; sc.step(); show(); await ui.asleep(50); }
      sc.shake = 0;
      sc.highlight = -1;
      show();
      return sc;
    }
    for (let f = 0; f < 3; f++) { sc.shake = f % 2; sc.emit(); sc.step(); show(); await ui.asleep(45); }
    sc.shake = 0;
    const start = sc.groundY();
    const target = sc.bandRow(tier);
    const frames = 10 + tier * 2;
    for (let f = 0; f <= frames; f++) {
      const p = 1 - Math.pow(1 - f / frames, 3);
      sc.shipY = start + (target - start) * p;
      if (f < frames) sc.emit();
      sc.step();
      show();
      await ui.asleep(32);
    }
    sc.shipY = target;
    sc.highlight = tier;
    if (pts) sc.float(`+${pts}`, tier >= 4 ? [255, 120, 230] : [255, 230, 120]);
    if (tier >= 4) { sc.burst(tier === 5 ? 60 : 25); if (tier === 5) process.stdout.write('\x07'); }
    for (let f = 0; f < (tier >= 4 ? 16 : 6); f++) { sc.step(); show(); await ui.asleep(45); }
    return sc;
  } finally { ui.animEnd(); }
}

// ---------------------------------------------------------------- big tier banner
const TIER_STOPS = [
  [[150, 150, 165], [235, 235, 245], [150, 150, 165]],
  [[70, 160, 255], [170, 230, 255], [70, 160, 255]],
  [[40, 210, 150], [180, 255, 210], [40, 210, 150]],
  [[255, 200, 60], [255, 250, 210], [255, 200, 60]],
  [[150, 80, 255], [255, 120, 230], [150, 80, 255]],
  [[255, 90, 230], [160, 90, 255], [60, 200, 255], [255, 90, 230]],
];
const BANNER = ['LAUNCHPAD', 'STRATOSPHERE', 'LOW ORBIT', 'THE MOON', 'DEEP SPACE', 'OUTLIER!'];
// rows: how many rows to show (slam-in), t: shimmer phase
function tierBanner(tier, { rows = 5, t = Date.now() / 900 } = {}) {
  const w = W();
  const text = tier < 0 ? 'SCRUBBED' : BANNER[tier];
  const stops = tier < 0 ? [[200, 40, 40], [255, 110, 80], [200, 40, 40]] : TIER_STOPS[tier];
  const big = bigText(text, w);
  return big.map((r, k) => (k < rows ? ui.center(gradient(r, stops, t + k * 0.04), w) : ''));
}
// The slam: banner drops in row by row with a flash, then the points count up.
async function stamp(tier, top, pts) {
  ui.animStart();
  try {
    const w = W();
    const line = (n) => (tier < 0 ? '' : ui.center(accent(B + `+${n}` + R) + dim(' points'), w));
    for (let r = 1; r <= 5; r++) { paint([...top, '', ...frame(tierBanner(tier, { rows: r })), '', line(0)]); await ui.asleep(28); }
    const steps = 10;
    for (let f = 1; f <= steps; f++) {
      const n = Math.round((pts * f) / steps);
      paint([...top, '', ...frame(tierBanner(tier, { t: f / 8 })), '', line(n)]);
      await ui.asleep(tier >= 4 ? 45 : 30);
    }
  } finally { ui.animEnd(); }
}

// ---------------------------------------------------------------- one round
const KIND_ICON = { places: '🌍', food: '🍕', animals: '🐾', music: '🎵', movies: '🎬', tv: '📺', sports: '🏀', games: '🎮', people: '⭐', things: '📦', science: '🔬', nature: '🌿', brands: '🏷️', letters: '🔤', culture: '🔥', misc: '✦', superheroes: '🦸', anime: '🍥', internet: '📱', tech: '💻', toys: '🧸', art: '🎨' };
const SPIN = ['◐', '◓', '◑', '◒'];
let shownScore = 0;
function roundScreen({ label, prompt, i, total, score, combo, state, seconds, playerName, powerups, rule }) {
  const w = W();
  const now = Date.now();
  const tot = seconds * 1000;
  const frac = Math.max(0, Math.min(1, state.left / tot));
  const secs = (state.left / 1000).toFixed(1);
  const urgent = state.left < 5000;
  const blink = urgent && (now >> 8) % 2;
  const kind = prompt.category.startsWith('word') ? 'word puzzle' : prompt.category;
  const icon = KIND_ICON[kind] || KIND_ICON[kind.split(' ')[0]] || '✦';
  // fuse
  const fuseW = w - 12;
  const lit = Math.round(frac * fuseW);
  const fuseColor = urgent ? (blink ? [255, 60, 60] : [255, 150, 60]) : ui.mix([230, 40, 40], [60, 230, 120], frac);
  const spark = (now >> 6) % 2 ? '✸' : '✶';
  const fuse = rgb(fuseColor) + '━'.repeat(lit) + R + rgb([255, 240, 150]) + B + (lit > 0 ? spark : ' ') + R + dim('┄'.repeat(Math.max(0, fuseW - lit)));
  const quick = speedBonus(state.elapsed);
  // round pips: one dot per round, filled up to this one
  const pips = Array.from({ length: total }, (_, k) => (k < i ? accent('●') : k === i ? rgb([255, 240, 150]) + B + '◉' + R : dim('○'))).join(' ');
  const ruleText = rule === 'noPad' ? col(196, 'Launchpad scores 0') : rule === 'elite' ? col(201, 'The Moon+ only') : rule === 'sudden' ? col(196, 'sudden death') : '';
  // the question, centered and bold inside a glowing box
  const shownChars = Math.floor(state.elapsed / 14); // typewriter intro
  const qText = shownChars >= prompt.prompt.length ? prompt.prompt : prompt.prompt.slice(0, shownChars) + '▌';
  const qLines = wrap(qText, w - 8);
  if (shownScore > score || i === 0 && state.elapsed < 100) shownScore = Math.min(shownScore, score);
  shownScore += Math.ceil((score - shownScore) / 3);
  const glow = urgent ? 196 : 45 + (Math.floor(now / 400) % 6);
  const qBox = box(['', ...qLines.map((l) => ui.center(B + l + R, w - 4)), ''], w, glow, urgent ? [60, 18, 30] : ui.PANEL);
  // input field
  const shakeIn = ' '.repeat(state.shake % 2 ? 2 : 0);
  const fieldW = w - 4;
  const caret = state.busy ? rgb([120, 220, 255]) + ' ' + SPIN[(now >> 7) % 4] + ' checking…' + R : accent((now >> 9) % 2 ? '▌' : ' ');
  const typed = state.buf ? B + state.buf + R : dim('type an answer, the rarer the better');
  const fieldColor = state.msg && !state.good ? 196 : state.good ? 46 : 244;
  const fieldFill = process.env.OUTLIER_PLAIN === '1' ? '' : ui.rgbBg(state.msg && !state.good && state.shake ? [70, 18, 26] : [14, 16, 32]);
  const field = [
    col(fieldColor, '┌' + '─'.repeat(fieldW) + '┐'),
    col(fieldColor, '│') + fieldFill + padEnd((' ' + accent('❯ ') + (state.buf ? typed + caret : (state.busy ? caret : accent('▌') + typed))).split(R).join(R + fieldFill), fieldW) + R + col(fieldColor, '│'),
    col(fieldColor, '└' + '─'.repeat(fieldW) + '┘'),
  ].map((l) => shakeIn + l);
  const feedback = state.msg
    ? shakeIn + (state.good ? col(46, '✓ ' + state.msg) : col(196, '✗ ' + state.msg) + dim('  · try another'))
    : state.hint ? rgb([120, 220, 255]) + '◎ ' + state.hint + R : '';
  const chips = TIERS.map((t) => col(t.color, '▮') + dim(` ${t.points}`)).join(' ');
  const pw = powerups ? rgb([120, 220, 255]) + `tab scan ×${S.powerups.scan || 0}` + R + dim(' · ') + rgb([255, 190, 90]) + `ctrl-o +time ×${S.powerups.overtime || 0}` + R + dim(' · ') : '';
  return frame([
    '',
    padEnd(gradient('OUTLIER', PALETTES.title, now / 3000) + dim('  ·  ') + second(label) + (ruleText ? dim('  ·  ') + ruleText : ''), w - 22) + padStart((shownScore < score ? rgb([255, 250, 170]) + B + `${shownScore}` + R : accent(B + `${score}` + R)) + dim(' pts'), 22),
    padEnd(pips, w - 22) + padStart(combo > 1 ? gradient(`🔥 combo ×${combo}`, PALETTES.fire) : dim(`round ${i + 1} of ${total}`), 22),
    '',
    (playerName ? col(213, B + playerName + R) + dim(' is up  ·  ') : '') + icon + ' ' + second(kind.toUpperCase()),
    ...qBox,
    '',
    rgb(fuseColor) + (blink ? B : '') + padStart(secs, 5) + 's ' + R + fuse,
    quick > 0 ? rgb([120, 255, 200]) + `   ⚡ +${quick} speed bonus` + R + dim(' · fades as the fuse burns') : dim('   ⚡ speed bonus gone · only rarity counts now'),
    '',
    ...field,
    feedback,
    '',
    chips + dim('   ·   ') + dim(combo > 1 ? `land ${TIERS[COMBO_FROM].name}+ to keep it burning` : `${TIERS[COMBO_FROM].name}+ twice = combo`),
    dim('enter submit · esc quit · ') + pw + dim('wrong answers cost nothing'),
  ]);
}

function wrap(text, w) {
  const out = []; let line = '';
  for (const word of text.split(' ')) { if ((line + ' ' + word).trim().length > w) { out.push(line); line = word; } else line = (line + ' ' + word).trim(); }
  if (line) out.push(line);
  return out;
}
const comboCount = (tiers) => { let c = 0; for (let k = tiers.length - 1; k >= 0 && tiers[k] >= COMBO_FROM; k--) c++; return c; };

function scannerHint(prompt, used) {
  const pool = [...prompt.tiers[5], ...prompt.tiers[4]].filter((a) => a.core !== false && !used.has(a.display));
  if (!pool.length) return null;
  const a = pool[Math.floor(Math.random() * pool.length)];
  used.add(a.display);
  const letters = a.display.replace(/[^a-z ]/gi, '');
  const shown = [...letters].map((c, k) => (k === 0 ? c.toUpperCase() : c === ' ' ? ' ' : '_')).join(' ');
  return `scanner: ${shown}  (${letters.replace(/ /g, '').length} letters)`;
}

// Plays rounds for one player. opts: { seconds, powerups, rule }
async function playRounds({ label, prompts, seconds = ROUND_SECONDS, powerups = false, rule = 'mix' }) {
  const tiers = []; const answers = []; const times = []; const fresh = [];
  let score = 0;
  let wildUsed = false;
  markQ(prompts); saveNow();
  const learnedTiers = await fetchRarity(prompts.map((p) => p.prompt));
  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i];
    const combo = comboCount(tiers);
    const scanned = new Set();
    let pendingWild = null;
    const res = await ui.timedInput({
      deadline: Date.now() + seconds * 1000,
      render: (state) => roundScreen({ label, prompt, i, total: prompts.length, score, combo, state, seconds, powerups, rule }),
      validate: async (text) => {
        let hit = matchAnswer(prompt, text);
        if (hit?.partial) {
          const j = await judgeAnswer(prompt.prompt, normalize(text));
          if (j && j.valid && j.tier > hit.tier) hit = { tier: j.tier, display: j.name.toLowerCase(), ai: true, why: j.why };
        }
        if (!hit) {
          // Not on our list: ask the AI judge (Wikipedia-grounded) whether it's a real answer.
          const clean0 = normalize(text);
          if (clean0.length >= 2) {
            const j = await judgeAnswer(prompt.prompt, clean0);
            if (j && j.valid) {
              if (rule === 'elite' && j.tier < 3) return { ok: false, msg: `"${j.name}" is ${TIERS[j.tier].name} — too common here, go rarer` };
              logClaim(prompt, clean0);
              return { ok: true, tier: j.tier, display: j.name.toLowerCase(), ai: true, why: j.why };
            }
            if (j && !j.valid) return { ok: false, msg: `"${text}" doesn't count${j.why ? ' · ' + j.why.toLowerCase() : ''}` };
          }
          // Wildcard: our lists can't hold every answer. Press enter twice to play an unlisted one.
          const clean = normalize(text);
          if (!wildUsed && rule !== 'elite' && /^[a-z][a-z ]{2,}$/.test(clean)) {
            if (pendingWild === clean) { wildUsed = true; logClaim(prompt, clean); return { ok: true, tier: WILD_TIER, display: clean, wild: true }; }
            pendingWild = clean;
            return { ok: false, msg: `"${text}" isn't on our list · enter again to play it as a WILDCARD (+${TIERS[WILD_TIER].points}, once per game)` };
          }
          return { ok: false, msg: `"${text}" is not on the board` + (wildUsed ? ' · wildcard already used' : '') };
        }
        if (rule === 'elite' && hit.tier < 3) return { ok: false, msg: `"${hit.display}" is ${TIERS[hit.tier].name} — too common here, go rarer` };
        return { ok: true, ...hit };
      },
      extraKey: powerups ? (s, k, api) => {
        if (k.name === 'tab') {
          if (!(S.powerups.scan > 0)) { api.setMsg('no scanners left · find more in supply crates'); return true; }
          const h = scannerHint(prompt, scanned);
          if (!h) { api.setMsg('the scanner found nothing new'); return true; }
          S.powerups.scan--; saveNow(); api.setHint(h); return true;
        }
        if (k.ctrl && k.name === 'o') {
          if (!(S.powerups.overtime > 0)) { api.setMsg('no overtime left · find more in supply crates'); return true; }
          S.powerups.overtime--; saveNow(); api.addTime(10000); api.setHint('overtime: +10 seconds'); return true;
        }
        return false;
      } : null,
    });
    if (res.quit) return null;
    // real-player rarity beats the built-in guess once a question has enough plays
    const L = learnedTiers[prompt.prompt];
    const key = res.result ? normalize(res.result.display) : null;
    if (res.result && L && L.tiers[key] != null && rule !== 'elite') res.result.tier = L.tiers[key];
    else if (res.result && L && L.n >= 40 && L.tiers[key] == null) res.result.tier = Math.max(res.result.tier, 4); // nobody has said it yet
    const playP = res.result ? postPlay(prompt.prompt, key) : null;
    let tier = res.result ? res.result.tier : -1;
    tiers.push(tier);
    answers.push(res.result ? res.result.display : null);
    const typed = res.result?.ai ? '__ai' : res.result?.wild ? '__wild' : res.result?.corrected ? res.text : null;
    times.push(res.result ? res.ms : null);
    const isNew = res.result ? discover(S, prompt, res.result.display) : false;
    fresh.push(isNew);
    let pts = scoreRounds(tiers, times)[i];
    if (rule === 'noPad' && tier === 0) pts = { ...pts, base: 0, total: pts.total - TIERS[0].points };
    score += pts.total;
    const top = frame(['', gradient('OUTLIER', PALETTES.title) + dim('  ·  ') + second(label) + dim(`  ·  round ${i + 1}/${prompts.length}`), dim(cut(prompt.prompt, W())), '']);
    await launch(tier, top, pts.total);
    await stamp(tier, top, pts.total);
    const play = playP ? await playP : null;
    const realLine = play && play.n >= 5 ? [frame([rgb([120, 220, 255]) + `   👥 ${play.pct}% of ${play.n} players said this` + R + (L ? dim('  ·  rarity set by real players') : dim('  ·  rarity is learning from every game'))])[0]] : [];
    const last = i === prompts.length - 1;
    await ui.autoNext((secs) => [...top, ...frame(tierBanner(tier)), ...answerBoard(prompt, tier, answers[i]), ...realLine, ...revealLines(prompt, tier, answers[i], pts, isNew, typed, last ? `results in ${secs}s` : `next question in ${secs}s`)], tier >= 4 ? 5000 : 4000);
    if (rule === 'sudden' && tier < 0) { prompts = prompts.slice(0, i + 1); break; }
  }
  return { tiers, answers, times, fresh, score, prompts };
}

// The answer board: every tier with a few of its answers, yours highlighted in place.
function answerBoard(prompt, tier, display) {
  const w = W();
  const rows = [];
  for (let t = TIERS.length - 1; t >= 0; t--) {
    const list = prompt.tiers[t].filter((a) => a.core !== false);
    const pick = [];
    if (t === tier && display) pick.push(display);
    for (const a of list) { if (pick.length >= 5) break; if (a.display !== display) pick.push(a.display); }
    const label = t === tier ? `\x1b[48;5;${TIERS[t].color}m\x1b[38;5;16m${B} ${padEnd(TIERS[t].name, 12)} ${R}` : ' ' + col(TIERS[t].color, padEnd(TIERS[t].name, 12)) + ' ';
    let line = '';
    for (const name of pick) {
      const cell = name === display && t === tier ? B + '\x1b[7m' + ` ${name} ` + R : second(name);
      if (ui.visLen(line + cell) + 30 > w) break;
      line += (line ? dim(' · ') : '') + cell;
    }
    const more = list.length > pick.length ? dim(`  +${list.length - pick.length}`) : '';
    rows.push(label + dim(padStart(`+${TIERS[t].points}`, 5)) + '  ' + line + more);
  }
  return frame(box([gradient('THE BOARD', PALETTES.title) + dim(`  ·  ${prompt.tiers.reduce((n, t) => n + t.length, 0)} answers`), ...rows], w, 238, ui.PANEL));
}

function revealLines(prompt, tier, display, pts, isNew, typed = null, footer = 'press any key') {
  const total = prompt.tiers.reduce((n, t) => n + t.filter((a) => a.core !== false).length, 0);
  const parts = [];
  if (pts.combo) parts.push(gradient(`combo +${pts.combo}`, PALETTES.fire));
  if (pts.speed) parts.push(rgb([120, 255, 200]) + `quick +${pts.speed}` + R);
  const ex = rareExamples(prompt, 3);
  let nearMiss = '';
  if (tier >= 0 && tier < 5) {
    const better = prompt.tiers[5].find((a) => a.core !== false) || prompt.tiers[5][0];
    if (better) nearMiss = dim('an OUTLIER like ') + col(201, better.display) + dim(` would have scored +${TIERS[5].points - TIERS[tier].points} more`);
  }
  return frame([
    tier < 0
      ? col(MISS.color, B + 'SCRUBBED' + R) + dim(' · the clock ran out')
      : B + second(display.toUpperCase()) + R + dim('  →  ') + tierTag(tier) + '  ' + accent(B + `+${pts.total}` + R) + (parts.length ? dim('  (') + parts.join(dim(', ')) + dim(')') : '')
        + (isNew ? '  ' + gradient(' NEW! ', PALETTES.rare) + dim(' added to codex') : '')
        + (typed === '__ai' ? '  ' + col(51, B + 'VERIFIED' + R) + dim(' · not on our list, checked live') : typed === '__wild' ? '  ' + col(214, B + 'WILDCARD' + R) + dim(' · sent to your claims list') : typed ? dim(`  · autocorrected from "${cut(typed, 20)}"`) : ''),
    nearMiss || (tier === 5 ? gradient('you found an OUTLIER. almost nobody says that.', PALETTES.rare) : dim('rare ones: ') + col(201, ex.join(', '))),
    '',
    dim(footer) + dim('  ·  any key to skip'),
  ]);
}

// ---------------------------------------------------------------- results
async function animateBar(label, from, to, w, colorStops, extraFn) {
  for (let f = 0; f <= 12; f++) {
    const v = from + ((to - from) * f) / 12;
    paint([...extraFn(label + ' ' + gradient(ui.bar(v, w, '█', '░'), colorStops))]);
    await ui.sleep(30);
  }
}

async function results({ label, run, mode, date, seed, extraLines = [], recordOpts = {}, campaignInfo = null }) {
  const worldP = mode === 'daily' ? submitDaily(S, { date, score: run.score, tiers: run.tiers, answers: run.answers }) : null;
  const prevBest = S.best;
  const lvlBefore = levelFor(S.xp);
  const xpBefore = S.xp;
  markSeen(run.prompts);
  const rec = recordGame(S, { mode, date, tiers: run.tiers, answers: run.answers, score: run.score, ...recordOpts });
  const dust = stardustFor(run.score, run.tiers) + (mode === 'daily' ? 25 : 0);
  S.stardust += dust;
  const quests = advanceQuests(S, today(), { mode, score: run.score, rounds: run.tiers.map((t, k) => ({ tier: t, answer: run.answers[k], ms: run.times?.[k] })) });
  if (rec.levelAfter > rec.levelBefore) refreshUnlocks(S);
  saveNow();
  const pts = scoreRounds(run.tiers, run.times || []);
  const share = shareText({ label: `OUTLIER ${label}`, tiers: run.tiers, score: run.score });
  const code = seed != null ? encodeChallenge({ seed, name: S.name, score: run.score, tiers: run.tiers.concat(Array(Math.max(0, ROUNDS - run.tiers.length)).fill(-1)).slice(0, ROUNDS) }) : null;
  const w = W();
  const rowsOut = run.prompts.map((p, k) => {
    const t = run.tiers[k];
    return padEnd(dim(`${k + 1} `) + cut(p.prompt, 33), 36) + padEnd(run.answers[k] ? second(cut(run.answers[k], 15)) + (run.fresh?.[k] ? col(201, '*') : '') : dim('—'), 18) + padEnd(tierTag(t), 14) + padStart(accent(String(pts[k]?.total ?? 0)), 5);
  });
  const newBest = run.score > prevBest && prevBest > 0;
  const top = (n, scoreShown) => frame([
    '',
    gradient('MISSION REPORT', PALETTES.title) + dim('  ·  ') + second(label),
    gradient('─'.repeat(w), PALETTES.title),
    ...rowsOut.slice(0, n),
    ...Array(Math.max(0, run.prompts.length - n)).fill(''),
    gradient('─'.repeat(w), PALETTES.title),
    padEnd(B + 'TOTAL' + R, w - 10) + padStart(gradient(String(scoreShown), PALETTES.gold), 10),
    run.tiers.map((t) => col(tierOf(t).color, '██')).join(' ') + dim(`   best ever ${S.best}`) + (newBest && scoreShown === run.score ? '   ' + gradient(' NEW PERSONAL BEST ', PALETTES.gold) : ''),
  ]);
  // rows appear one by one, then the total counts up
  for (let n = 1; n <= run.prompts.length; n++) { paint(top(n, 0)); await ui.sleep(110); }
  for (let f = 1; f <= 16; f++) { paint(top(run.prompts.length, Math.round((run.score * f) / 16))); await ui.sleep(35); }
  // xp bar fill
  const lvl = rec.levelAfter;
  const lo = xpForLevel(lvl); const hi = xpForLevel(lvl + 1);
  const fracAfter = lvl >= MAX_LEVEL ? 1 : (S.xp - lo) / (hi - lo);
  const fracBefore = rec.levelAfter > lvlBefore ? 0 : Math.max(0, (xpBefore - lo) / (hi - lo));
  const rank = rankFor(lvl);
  await animateBar(accent(`+${rec.xp} XP`) + dim(`  LV ${lvl} ${rank.name}`), fracBefore, fracAfter, 24, PALETTES.title, (barLine) => [...top(run.prompts.length, run.score), '', barLine]);
  const xpLine = accent(`+${rec.xp} XP`) + dim(`  LV ${lvl} `) + col(rank.color, rank.name) + ' ' + gradient(ui.bar(fracAfter, 24, '█', '░'), PALETTES.title)
    + (rec.levelAfter > lvlBefore ? '  ' + gradient(` LEVEL UP! +${rec.levelCrates} crate${rec.levelCrates > 1 ? 's' : ''} `, PALETTES.gold) : '');
  const world = worldP ? await worldP : null;
  const worldLines = world ? worldSummary(world, run) : [];
  let copied = '';
  for (;;) {
    paint([
      ...top(run.prompts.length, run.score),
      ...worldLines,
      ...frame([
        '',
        xpLine,
        stardust(S.stardust) + dim(`  (+${dust}${quests.length ? ` +${quests.reduce((a, q) => a + q.reward, 0)} quests` : ''})`) + dim('   crates ') + rgb([255, 200, 90]) + B + (S.crates || 0) + R,
        ...quests.map((q) => rgb([120, 255, 160]) + `✔ QUEST DONE: ${q.text}` + R + dim(` +${q.reward} ✦`)),
        ...rec.newUnlocks.map((u) => gradient(`★ UNLOCKED ${u.kind.toUpperCase()}: ${u.name}`, PALETTES.gold) + dim(` — ${u.desc}`)),
        ...(campaignInfo || []),
        ...extraLines,
        '',
        dim('share: ') + share.split('\n').slice(0, 2).join('  '),
        ...(code ? [dim('challenge a friend: ') + second(`outlier challenge ${code}`)] : []),
        '',
        dim('c copy share text · enter continue') + (copied ? '  ' + col(46, copied) : ''),
      ]),
    ]);
    const { s, k } = await ui.nextKey();
    if (s === 'c') { copied = copyToClipboard(share + (code ? `\nbeat me: outlier challenge ${code}` : '')) ? 'copied!' : 'no clipboard tool found'; continue; }
    if (k.name === 'return' || k.name === 'escape' || s === 'q' || s === ' ') return;
  }
}

// ---------------------------------------------------------------- world
function worldSummary(w, run) {
  const pct = (q, k) => (q.minePct == null ? dim('—') : q.minePct <= 5 ? col(201, B + `${q.minePct}%` + R) : q.minePct <= 20 ? col(208, `${q.minePct}%`) : dim(`${q.minePct}%`));
  return frame([
    '',
    gradient('🌍 WORLD', PALETTES.title) + dim('  ·  ') + B + `#${w.rank}` + R + dim(` of ${w.players} pilots today`) + (w.rank === 1 ? '  ' + gradient(' TOP OF THE WORLD ', PALETTES.gold) : ''),
    dim('players who said your answer: ') + w.questions.map((q, k) => pct(q, k)).join(dim(' · ')),
  ]);
}

async function worldBoard() {
  const d = today();
  paint([...header(), ...frame([dim('loading today\'s world board…')])]);
  const w = await fetchDaily(S, d);
  if (!w) return message('Could not reach the world server.', 'check your internet and try again');
  const prompts = pickPrompts(dailySeed(d));
  const played = !!S.daily[d];
  paint([...header(), ...frame([
    gradient(`WORLD · DAILY #${dayNumber(d)}`, PALETTES.title) + dim(`  ·  ${w.players} pilots`) + (w.rank ? dim('  ·  you are ') + B + `#${w.rank}` + R : ''),
    '',
    ...w.top.map((p, k) => (p.me ? B + accent(padEnd(`${k + 1}. ${p.name}`, 20)) + R : padEnd(`${k + 1}. ${p.name}`, 20)) + padStart(accent(String(p.score)), 6) + '  ' + p.tiers.map((t) => col(tierOf(t).color, '█')).join('')),
    '',
    ...(played ? [dim('most said today:'), ...w.questions.map((q, k) => dim(`${k + 1} `) + padEnd(second(cut(prompts[k].prompt, 34)), 36) + q.top.slice(0, 3).map((a) => `${a.answer} ${dim(a.pct + '%')}`).join(dim(' · ')))] : [dim('play today\'s daily to see what everyone said')]),
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

// ---------------------------------------------------------------- modes
async function daily() {
  const d = today();
  const label = `Daily #${dayNumber(d)}`;
  const done = S.daily[d];
  if (done) {
    const msLeft = new Date(new Date().setHours(24, 0, 0, 0)) - Date.now();
    const pick = await ui.select(() => [...header(), ...frame([
      gradient(label, PALETTES.title) + dim('  ·  already launched today'),
      '',
      done.tiers.map((t) => col(tierOf(t).color, '██')).join(' ') + '  ' + accent(B + done.score + ' pts' + R),
      dim(`next daily in ${Math.floor(msLeft / 3600000)}h ${Math.floor((msLeft % 3600000) / 60000)}m · streak ${currentStreak(S, d)}`),
      '',
    ])], [
      { label: 'Play Unlimited', value: 'unlimited' },
      { label: 'Campaign', value: 'campaign' },
      { label: 'Copy today\'s share text', value: 'copy' },
      { label: 'Back', value: 'back' },
    ], { animate: 120 });
    if (pick?.value === 'unlimited') return unlimited();
    if (pick?.value === 'campaign') return campaign();
    if (pick?.value === 'copy') copyToClipboard(shareText({ label: `OUTLIER ${label}`, tiers: done.tiers, score: done.score }));
    return;
  }
  const prompts = pickPrompts(dailySeed(d));
  const run = await playRounds({ label, prompts });
  if (!run) return;
  await results({ label, run, mode: 'daily', date: d, seed: null });
}

async function unlimited(seedIn = null, challenge = null) {
  const seed = seedIn ?? freshSeed();
  const label = challenge ? `vs ${challenge.name}` : 'Unlimited';
  const run = await playRounds({ label, prompts: challenge ? pickPrompts(seed) : await pickUnseen(), powerups: !challenge });
  if (!run) return;
  let extraLines = [];
  let won = false;
  if (challenge) {
    won = run.score > challenge.score;
    const verdict = run.score > challenge.score ? gradient(' YOU WIN ', PALETTES.gold) : run.score === challenge.score ? col(220, B + 'TIE' + R) : col(196, B + `${challenge.name.toUpperCase()} WINS` + R);
    extraLines = ['', verdict + dim(`  ·  you ${run.score} vs ${challenge.name} ${challenge.score}`)];
  }
  await results({ label, run, mode: challenge ? 'challenge' : 'unlimited', seed: run.prompts.some((p) => p.fresh) ? null : seed, extraLines, recordOpts: { won } });
}


// ---------------------------------------------------------------- sports
// Sports only: hand-written sports questions plus fresh AI-made ones (NBA, NFL, soccer, F1, UFC...).
async function sportsMode() {
  const prompts = await pickUnseen(ROUNDS, { filter: (p) => p.category === 'sports' || !!p.fresh, theme: 'sports', ai: 4 });
  const run = await playRounds({ label: '🏆 Sports', prompts, powerups: true });
  if (!run) return;
  await results({ label: 'Sports', run, mode: 'sports', seed: null });
}

// ---------------------------------------------------------------- rapid fire
// One category, 45 seconds, name as many as you can. Every answer scores its rarity.
const RAPID_SECONDS = 45;
async function rapidFire() {
  const prompt = (await pickUnseen(1, { ai: 0, filter: (p) => !p.id.startsWith('l:') }))[0];
  markSeen([prompt]); markQ([prompt]);
  const got = []; // { display, tier }
  const have = new Set();
  let score = 0;
  let streak = 0;
  const res = await ui.timedInput({
    deadline: Date.now() + RAPID_SECONDS * 1000,
    render: (state) => {
      const w = W();
      const frac = Math.max(0, state.left / (RAPID_SECONDS * 1000));
      const lit = Math.round(frac * (w - 14));
      const fuseColor = ui.mix([230, 40, 40], [60, 230, 120], frac);
      const cols3 = [];
      const shown = got.slice(-18);
      for (let k = 0; k < shown.length; k += 3) cols3.push(shown.slice(k, k + 3).map((a) => padEnd(col(TIERS[a.tier].color, cut(a.display, 20)), 24)).join(''));
      return frame([
        '',
        padEnd(gradient('RAPID FIRE', PALETTES.fire, Date.now() / 2000), w - 20) + padStart(accent(B + `${score} pts` + R), 20),
        gradient('─'.repeat(w), PALETTES.fire, Date.now() / 4000),
        '',
        ...box([B + prompt.prompt + R + dim('  · as many as you can')], w),
        '',
        rgb(fuseColor) + '⏱ ' + '━'.repeat(lit) + R + dim('┄'.repeat(Math.max(0, w - 14 - lit))) + ' ' + rgb(fuseColor) + B + (state.left / 1000).toFixed(1) + 's' + R,
        '',
        accent('❯ ') + B + state.buf + R + accent('▌'),
        state.msg ? (state.good ? rgb([120, 255, 160]) + '✓ ' + state.msg + R : col(196, '✗ ' + state.msg)) : '',
        streak >= 3 ? gradient(`🔥 ${streak} in a row · +${streak * 2} each`, PALETTES.fire) : dim('3 in a row starts a hot streak'),
        '',
        dim(`${got.length} answers`) + (got.length > 18 ? dim(` (showing last 18)`) : ''),
        ...cols3,
        '',
        dim('enter submit · esc quit'),
      ]);
    },
    validate: (text) => {
      const hit = matchAnswer(prompt, text);
      if (!hit) { streak = 0; return { ok: false, msg: `"${text}" is not on the board` }; }
      if (have.has(hit.display)) return { ok: false, msg: `already got ${hit.display}` };
      have.add(hit.display);
      streak += 1;
      const pts = TIERS[hit.tier].points + (streak >= 3 ? streak * 2 : 0);
      score += pts;
      got.push(hit);
      discover(S, prompt, hit.display);
      return { keep: true, msg: `${hit.display} · ${TIERS[hit.tier].name} +${pts}` };
    },
  });
  if (res.quit && !got.length) return;
  const prev = S.rapidBest || 0;
  S.rapidBest = Math.max(prev, score);
  const tiers = got.map((a) => a.tier);
  recordGame(S, { mode: 'rapid', tiers: tiers.slice(0, 7), answers: got.map((a) => a.display), score: Math.round(score / 3) });
  S.stardust += Math.round(score / 15);
  saveNow();
  const counts = TIERS.map((t, k) => tiers.filter((x) => x === k).length);
  paint([...header(), ...frame([
    gradient('RAPID FIRE · TIME', PALETTES.fire) + dim('  ·  ' + prompt.prompt),
    '',
    `${B}${got.length}${R} answers   ` + gradient(`${score} pts`, PALETTES.gold) + (score > prev && prev > 0 ? '  ' + gradient(' NEW BEST ', PALETTES.gold) : dim(`   best ${S.rapidBest}`)),
    TIERS.map((t, k) => col(t.color, `${t.short} ${counts[k]}`)).join(dim('  ')),
    '',
    dim('missed rare ones: ') + col(201, rareExamples(prompt, 5).filter((x) => !have.has(x)).join(', ')),
    '',
    stardust(S.stardust) + dim(`  (+${Math.round(score / 15)})`),
    '',
    dim('press any key'),
  ])]);
  await ui.anyKey();
}

// ---------------------------------------------------------------- survival
// Endless questions with 3 lives. The clock shrinks each round; a Scrubbed round costs a life.
async function survival() {
  let lives = 3; let round = 0; let score = 0; const tiers = [];
  const used = new Set();
  for (;;) {
    let prompt;
    prompt = (await pickUnseen(1, { ai: round % 3 === 2 && round < 8 ? 1 : 0, filter: (p) => !used.has(p.prompt) && (round >= 8 ? p.id.startsWith('l:') : !p.id.startsWith('l:')) }))[0];
    used.add(prompt.prompt); markQ([prompt]);
    const seconds = Math.max(8, 25 - round);
    const res = await ui.timedInput({
      deadline: Date.now() + seconds * 1000,
      render: (state) => roundScreen({ label: `Survival · ${col(196, '♥'.repeat(lives)) + dim('♡'.repeat(3 - lives))}`, prompt, i: round, total: '∞', score, combo: comboCount(tiers), state, seconds }),
      validate: (text) => { const hit = matchAnswer(prompt, text); return hit ? { ok: true, ...hit } : { ok: false, msg: `"${text}" is not on the board` }; },
    });
    if (res.quit) break;
    const tier = res.result ? res.result.tier : -1;
    tiers.push(tier);
    const pts = scoreRounds(tiers, tiers.map(() => null))[round].total + round * 2;
    score += tier < 0 ? 0 : pts;
    if (res.result) discover(S, prompt, res.result.display);
    if (tier < 0) lives -= 1;
    const top = frame(['', gradient('SURVIVAL', PALETTES.fire) + dim(`  ·  round ${round + 1}  ·  `) + col(196, '♥'.repeat(Math.max(0, lives))) + dim('♡'.repeat(3 - Math.max(0, lives))), dim(cut(prompt.prompt, W())), '']);
    await launch(tier, top, tier < 0 ? null : pts);
    await ui.autoNext((secs) => [...top, ...answerBoard(prompt, tier, res.result?.display), ...frame([
      tier < 0 ? col(196, B + 'SCRUBBED · -1 life' + R) : B + second(res.result.display.toUpperCase()) + R + dim('  →  ') + tierTag(tier) + '  ' + accent(`+${pts}`) + dim(round ? `  (survival +${round * 2})` : ''),
      dim(`next clock: ${Math.max(8, 25 - round - 1)}s`) + (round + 1 === 8 ? col(214, '  · letters unlocked: it gets harder') : ''),
      dim(lives <= 0 ? `game over in ${secs}s` : `next in ${secs}s · any key to skip`),
    ])], 3500);
    round += 1;
    if (lives <= 0) break;
  }
  if (!round) return;
  const prev = S.survivalBest || 0;
  S.survivalBest = Math.max(prev, round);
  recordGame(S, { mode: 'survival', tiers: tiers.slice(-7), answers: [], score: Math.round(score / 3) });
  S.stardust += round * 4;
  saveNow();
  paint([...header(), ...frame([
    gradient('SURVIVAL · GAME OVER', PALETTES.fire),
    '',
    `you lasted ${B}${round}${R} rounds   ` + gradient(`${score} pts`, PALETTES.gold) + (round > prev && prev > 0 ? '  ' + gradient(' NEW BEST ', PALETTES.gold) : dim(`   best ${S.survivalBest} rounds`)),
    tiers.map((t) => col(tierOf(t).color, '█')).join(''),
    '',
    stardust(S.stardust) + dim(`  (+${round * 4})`),
    '',
    dim('press any key'),
  ])]);
  await ui.anyKey();
}

async function wordLab() {
  const seed = crypto.randomInt(2 ** 31);
  const run = await playRounds({ label: 'Word Lab', prompts: pickPrompts(seed, ROUNDS, 'words'), powerups: true });
  if (!run) return;
  await results({ label: 'Word Lab', run, mode: 'wordlab', seed: null });
}

async function challengeMenu(codeArg) {
  const code = codeArg || await ui.ask(header, 'Paste a challenge code (OUT-…):', { max: 120 });
  if (!code) return;
  const ch = decodeChallenge(code);
  if (!ch) return message('That code does not look right.', 'Codes start with OUT- and come from a friend\'s results screen.');
  await message(`${ch.name} scored ${ch.score}. Same seven prompts. Beat it.`, 'no power-ups in challenges');
  await unlimited(ch.seed, ch);
}

// ---------------------------------------------------------------- campaign
async function campaign() {
  let sectorStart = 0;
  for (;;) {
    const items = SECTORS.map((sec, k) => {
      const first = k * MISSIONS_PER_SECTOR;
      const open = isUnlocked(S, first);
      const got = [...Array(MISSIONS_PER_SECTOR).keys()].reduce((a, n) => a + (S.campaign[first + n] || 0), 0);
      return { label: `${k + 1}. ${sec.name}`, hint: open ? `★ ${got}/30 · ${sec.seconds}s · ${sec.desc}` : 'locked · clear the previous sector', value: k, disabled: !open };
    });
    const pick = await ui.select(() => [...header(), ...frame([
      gradient('CAMPAIGN', PALETTES.title) + dim(`  ·  ${TOTAL_MISSIONS} missions  ·  `) + stars(Math.min(3, 3)).slice(0, 0) + rgb([255, 210, 60]) + `★ ${totalStars(S)}/${TOTAL_MISSIONS * 3}` + R,
      dim('earn 1 star to unlock the next mission · each sector has its own rule'),
      '',
    ])], items, { start: sectorStart, animate: 150 });
    if (!pick) return;
    sectorStart = pick.value;
    await sectorMenu(pick.value);
  }
}

async function sectorMenu(k) {
  const sec = SECTORS[k];
  let start = 0;
  for (;;) {
    const items = [...Array(MISSIONS_PER_SECTOR).keys()].map((n) => {
      const i = k * MISSIONS_PER_SECTOR + n;
      const m = mission(i);
      const open = isUnlocked(S, i);
      const got = S.campaign[i] || 0;
      return { label: `Mission ${m.code}`, hint: open ? `${stars(got)}  ${dim(`targets ${m.targets.join(' / ')}`)}` : 'locked', value: i, disabled: !open };
    });
    const firstOpen = items.findIndex((it) => !it.disabled && !(S.campaign[it.value] >= 3));
    const pick = await ui.select(() => [...header(), ...frame([
      rgb(sec.color) + B + sec.name.toUpperCase() + R + dim(`  ·  ${sec.seconds}s per round  ·  ${MISSION_ROUNDS} rounds`),
      dim(sec.desc),
      '',
    ])], items, { start: start || Math.max(0, firstOpen) });
    if (!pick) return;
    start = items.indexOf(pick);
    await playMission(pick.value);
  }
}

async function playMission(i) {
  const m = mission(i);
  const rule = m.sector.rule;
  paint([...header(), ...frame([
    rgb(m.sector.color) + B + `MISSION ${m.code}` + R + dim(`  ·  ${m.sector.name}`),
    '',
    second(m.sector.desc),
    dim(`${MISSION_ROUNDS} rounds · ${m.sector.seconds}s each · power-ups allowed`),
    '',
    `${stars(1)}  ${m.targets[0]} pts`,
    `${stars(2)}  ${m.targets[1]} pts`,
    `${stars(3)}  ${m.targets[2]} pts`,
    '',
    accent('press enter to launch') + dim(' · esc back'),
  ])]);
  for (;;) { const { k } = await ui.nextKey(); if (k.name === 'escape') return; if (k.name === 'return' || k.name === 'enter') break; }
  const kind = rule === 'letters' ? 'letters' : 'cats';
  const run = await playRounds({ label: `Mission ${m.code}`, prompts: pickPrompts(m.seed, MISSION_ROUNDS, kind), seconds: m.sector.seconds, powerups: true, rule });
  if (!run) return;
  const got = starsFor(m, run.score);
  const before = S.campaign[i] || 0;
  if (got > before) { S.campaign[i] = got; S.stardust += (got - before) * 20; }
  const info = ['', `${stars(got)}  ` + (got ? (got > before ? gradient(` +${(got - before) * 20} ✦ for new stars `, PALETTES.gold) : dim('no new stars')) : col(196, `need ${m.targets[0]} for a star`))
    + (got >= 1 && i + 1 < TOTAL_MISSIONS && before === 0 ? dim('  ·  ') + rgb([120, 255, 160]) + `mission ${mission(i + 1).code} unlocked` + R : '')];
  await results({ label: `Mission ${m.code}`, run, mode: 'campaign', campaignInfo: info });
}

// ---------------------------------------------------------------- crates, quests, codex
async function openCrate() {
  S.crates -= 1;
  const result = rollCrate(S);
  saveNow();
  const base = () => header();
  for (let f = 0; f < 16; f++) {
    paint([...base(), ...frame(['', dim('opening supply crate…'), ...crateFrame(f % 2 ? Math.min(3, f / 4) : -Math.min(3, f / 4))])]);
    await ui.sleep(60 + f * 6);
  }
  const finalLabel = result.item ? result.item.name : result.powerup ? `${POWERUPS[result.powerup].name} ×${result.count}` : `${result.stardust} stardust`;
  const finalColor = result.item ? RARITY[result.item.rarity].color : 220;
  // Reel: a strip of items scrolls past the marker, slows down and stops on what you won.
  const randomCell = () => { const it = CRATE_ITEMS[Math.floor(Math.random() * CRATE_ITEMS.length)]; return { label: it.name, color: RARITY[it.rarity].color }; };
  const STOP = 38;
  const strip = Array.from({ length: STOP + 3 }, randomCell);
  strip[STOP] = { label: finalLabel, color: finalColor };
  const CELL = 14;
  const cellText = (c, mid) => { const t = cut(c.label, CELL - 2); const pad = CELL - 2 - [...t].length; const l = ' '.repeat(Math.floor(pad / 2)); const r = ' '.repeat(pad - l.length); return mid ? `\x1b[48;5;${c.color}m\x1b[38;5;16m${B} ${l}${t}${r} ${R}` : col(c.color, ` ${l}${t}${r} `); };
  const reel = (pos) => {
    const i = Math.floor(pos);
    const cells = [-2, -1, 0, 1, 2].map((d) => cellText(strip[Math.max(0, i + d)], d === 0)).join(dim('│'));
    const marker = ' '.repeat(CELL * 2 + 2 + Math.floor(CELL / 2)) + accent('▼');
    return ['', marker, dim('─'.repeat(CELL * 5 + 4)), cells, dim('─'.repeat(CELL * 5 + 4)), marker.replace('▼', '▲')];
  };
  const FRAMES = 46;
  for (let f = 0; f <= FRAMES; f++) {
    const t = f / FRAMES;
    const pos = 2 + (STOP - 2) * (1 - Math.pow(1 - t, 3)); // ease out: fast, then a slow crawl
    paint([...base(), ...frame([gradient('SUPPLY CRATE', PALETTES.gold), ...reel(pos)])]);
    await ui.sleep(28 + Math.round(170 * t * t));
  }
  const big = result.item && (result.item.rarity === 'epic' || result.item.rarity === 'legendary');
  for (let f = 0; f < (big ? 14 : 6); f++) {
    const glow = big ? [[255, 80, 220], [255, 220, 60], [80, 220, 255]][f % 3] : [255, 230, 150];
    paint([...base(), ...frame([
      '',
      ...crateFrame(0, 4, glow),
      '',
      '      ' + col(finalColor, B + `» ${finalLabel} «` + R),
      result.item ? '      ' + col(RARITY[result.item.rarity].color, RARITY[result.item.rarity].name.toUpperCase()) + dim(` ${result.item.kind}`) : '',
      result.dupe ? '      ' + dim(`duplicate · converted to `) + stardust(result.stardust) : '',
      big && f % 2 ? '      ' + gradient('✦ ✧ ✦ ✧ ✦ ✧ ✦ ✧ ✦', PALETTES.rare, f / 10) : '',
    ])]);
    await ui.sleep(90);
  }
  if (big) process.stdout.write('\x07');
  paint([...base(), ...frame([
    '',
    ...crateFrame(0, 4),
    '',
    '      ' + col(finalColor, B + `» ${finalLabel} «` + R),
    result.item ? '      ' + col(RARITY[result.item.rarity].color, RARITY[result.item.rarity].name.toUpperCase()) + dim(` ${result.item.kind}`) + (result.dupe ? dim(' · duplicate → ') + stardust(result.stardust) : rgb([120, 255, 160]) + '  NEW · equip it in the Hangar' + R) : '',
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

async function crates() {
  for (;;) {
    const items = [
      { label: `Open a crate`, hint: S.crates > 0 ? `${S.crates} waiting` : 'none left', value: 'open', disabled: !(S.crates > 0) },
      { label: `Buy a crate`, hint: `${CRATE_COST} ✦ · you have ${S.stardust}`, value: 'buy', disabled: S.stardust < CRATE_COST },
      { label: 'Back', value: null },
    ];
    const owned = CRATE_ITEMS.filter((x) => S.owned.includes(x.id)).length;
    const pick = await ui.select(() => [...header(), ...frame([
      gradient('SUPPLY CRATES', PALETTES.gold) + dim(`  ·  collection ${owned}/${CRATE_ITEMS.length}`),
      dim('ships, exhaust trails, themes, titles and power-ups · an Epic or better at least every 10 crates'),
      dim('earn crates by levelling up and finishing all 3 daily quests · buy them with stardust ✦'),
      '',
      ...crateFrame(0),
      '',
    ])], items.filter((x) => !x.disabled || x.value), { animate: 0 });
    if (!pick || !pick.value) return;
    if (pick.value === 'buy') { S.stardust -= CRATE_COST; S.crates += 1; saveNow(); }
    if (pick.value === 'open' || pick.value === 'buy') await openCrate();
  }
}

async function questsScreen() {
  const list = todaysQuests(S, today());
  saveNow();
  const msLeft = new Date(new Date().setHours(24, 0, 0, 0)) - Date.now();
  paint([...header(), ...frame([
    gradient('DAILY QUESTS', PALETTES.title) + dim(`  ·  new quests in ${Math.floor(msLeft / 3600000)}h ${Math.floor((msLeft % 3600000) / 60000)}m`),
    '',
    ...list.map((q) => {
      const d = questDef(q.id);
      return (q.done ? rgb([120, 255, 160]) + '✔ ' : dim('○ ')) + padEnd(q.done ? dim(d.text) : second(d.text), 44) + gradient(ui.bar(q.progress / d.goal, 10, '█', '░'), PALETTES.title) + dim(` ${q.progress}/${d.goal}  `) + stardust(d.reward) + R;
    }),
    '',
    dim('finish all three for a bonus supply crate'),
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

async function codex() {
  const prog = codexProgress(S, PROMPTS).sort((a, b) => b.found / b.total - a.found / a.total);
  const found = prog.reduce((a, p) => a + p.found, 0);
  const total = prog.reduce((a, p) => a + p.total, 0);
  const words = (S.codex.words || []).length;
  let off = 0;
  const per = Math.max(5, ui.rows() - 20);
  for (;;) {
    paint([...header(), ...frame([
      gradient('CODEX', PALETTES.rare) + dim(`  ·  ${found}/${total} category answers discovered  ·  ${words} puzzle words`),
      '',
      ...prog.slice(off, off + per).map((p) => padEnd(second(cut(p.prompt.replace(/^Name (a|an) /, ''), 30)), 32) + gradient(ui.bar(p.found / p.total, 24, '█', '░'), PALETTES.rare) + dim(` ${p.found}/${p.total}`)),
      '',
      dim(`↑↓ scroll (${off + 1}-${Math.min(prog.length, off + per)} of ${prog.length}) · esc back`),
    ])]);
    const { s, k } = await ui.nextKey();
    if (k.name === 'down' || s === 'j') off = Math.min(prog.length - per, off + 1);
    else if (k.name === 'up' || s === 'k') off = Math.max(0, off - 1);
    else if (k.name === 'escape' || k.name === 'return' || s === 'q') return;
  }
}

// ---------------------------------------------------------------- party (same keyboard)
async function party() {
  const names = [];
  for (;;) {
    const n = await ui.ask(() => [...header(), ...frame([
      gradient('PARTY MODE', PALETTES.rare) + dim('  ·  same keyboard, 2–8 players, pass it around'),
      '',
      ...names.map((x, k) => second(`${k + 1}. ${x}`)),
      '',
    ])], names.length >= 2 ? `Player ${names.length + 1} name (blank to start):` : `Player ${names.length + 1} name:`, { initial: names.length === 0 ? S.name : '', max: 14, allow: /[\w .-]/ });
    if (n === null) return;
    if (!n) { if (names.length >= 2) break; continue; }
    if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
    if (names.length >= 8) break;
  }
  const prompts = await pickUnseen();
  markSeen(prompts); markQ(prompts);
  const players = names.map((name) => ({ name, tiers: [], answers: [], times: [], points: [], score: 0 }));
  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i];
    for (const p of players) {
      paint([...header(), ...frame([
        gradient(`ROUND ${i + 1}/${prompts.length}`, PALETTES.title),
        '',
        col(213, B + `${p.name.toUpperCase()}, YOU'RE UP` + R),
        dim('everyone else: look away'),
        '',
        dim('press enter when ready'),
      ])]);
      for (;;) { const { k } = await ui.nextKey(); if (k.name === 'return' || k.name === 'enter') break; if (k.name === 'escape') return; }
      const res = await ui.timedInput({
        deadline: Date.now() + ROUND_SECONDS * 1000,
        render: (state) => roundScreen({ label: 'Party', prompt, i, total: prompts.length, score: p.score, combo: comboCount(p.tiers), state, seconds: ROUND_SECONDS, playerName: p.name }),
        validate: (text) => { const hit = matchAnswer(prompt, text); return hit ? { ok: true, ...hit } : { ok: false, msg: `"${text}" is not on the board` }; },
      });
      if (res.quit) return;
      p.tiers[i] = res.result ? res.result.tier : -1;
      p.answers[i] = res.result ? res.result.display : null;
      p.times[i] = res.result ? res.ms : null;
      await launch(p.tiers[i], frame(['', col(213, B + p.name + R) + dim(' locked in — the answer stays secret until the reveal'), '']));
      await ui.sleep(300);
    }
    const counts = new Map();
    for (const p of players) if (p.answers[i]) counts.set(p.answers[i], (counts.get(p.answers[i]) || 0) + 1);
    const valid = players.filter((p) => p.answers[i]).length;
    const rows = players.map((p) => {
      const sc = scoreRounds(p.tiers, p.times)[i];
      const unique = valid >= 2 && p.answers[i] && counts.get(p.answers[i]) === 1 ? UNIQUE_BONUS : 0;
      p.points[i] = sc.total + unique;
      p.score += p.points[i];
      return { p, sc, unique };
    });
    const standings = players.slice().sort((a, b) => b.score - a.score);
    paint([...header(), ...frame([
      gradient(`REVEAL · ROUND ${i + 1}`, PALETTES.title) + dim('  ·  ' + cut(prompt.prompt, 46)),
      dim('─'.repeat(W())),
      ...rows.map(({ p, sc, unique }) => revealRow(p.name, p.answers[i], p.tiers[i], p.points[i], { unique, combo: sc.combo, speed: sc.speed })),
      '',
      dim('rare ones: ') + col(201, rareExamples(prompt).join(', ')),
      '',
      dim('standings: ') + standings.map((p, k) => `${k === 0 ? col(220, '♛ ') : ''}${p.name} ${accent(String(p.score))}`).join(dim('  ·  ')),
      '',
      dim('press any key'),
    ])]);
    await ui.anyKey();
  }
  await podium(players.slice().sort((a, b) => b.score - a.score), 'Party');
  const me = players[0];
  const g = { mode: 'party', score: me.score, rounds: me.tiers.map((t, k) => ({ tier: t, answer: me.answers[k], ms: me.times[k] })) };
  recordGame(S, { mode: 'party', tiers: me.tiers, answers: me.answers, score: me.score });
  S.stardust += stardustFor(me.score, me.tiers);
  advanceQuests(S, today(), g);
  saveNow();
}

function revealRow(name, answer, tier, points, { unique = 0, combo = 0, speed = 0, me = false, gone = false } = {}) {
  return padEnd(me ? B + accent(cut(name, 12)) + R : second(cut(name, 12)), 14) + padEnd(answer ? B + cut(answer, 18) + R : dim(gone ? 'left' : '—'), 20) + padEnd(tierTag(tier), 14)
    + accent(padStart(`+${points}`, 5)) + (unique ? col(46, ` only one +${unique}`) : '') + (combo ? col(208, ` combo +${combo}`) : '') + (speed ? rgb([120, 255, 200]) + ` quick +${speed}` + R : '');
}

async function podium(standings, label) {
  const medals = [[255, 210, 60], [210, 215, 230], [215, 140, 80]];
  for (let n = standings.length; n >= 0; n--) {
    paint([...header(), ...frame([
      gradient('FINAL STANDINGS', PALETTES.gold) + dim('  ·  ' + label),
      dim('─'.repeat(W())),
      ...standings.map((p, k) => (k >= n ? rgb(medals[k] || [150, 150, 150]) + B + padEnd(`${k + 1}. ${p.name}`, 18) + R + padStart(accent(String(p.score)), 6) + '  ' + p.tiers.map((t) => col(tierOf(t).color, '██')).join('') + (p.gone ? dim(' (left)') : '') : '')),
      '',
      n === 0 && standings[0] ? gradient(`♛ ${standings[0].name} takes the crown ♛`, PALETTES.gold) : '',
      '',
      n === 0 ? dim('press any key') : '',
    ])]);
    await ui.sleep(n === 0 ? 0 : 350);
  }
  await ui.nextKey();
}

// ---------------------------------------------------------------- online rooms
async function hostRoom() {
  const portIn = await ui.ask(header, `Port to host on (enter for ${DEFAULT_PORT}):`, { max: 5, allow: /\d/ });
  if (portIn === null) return;
  const room = createRoom({ port: Number(portIn) || DEFAULT_PORT });
  let port;
  try { port = await room.listen(); } catch (e) { return message(`Could not open the room: ${e.code === 'EADDRINUSE' ? 'that port is busy' : e.message}`, 'try another port'); }
  try {
    const conn = await connect(`127.0.0.1:${port}`, { name: S.name, token: room.hostToken });
    await onlineSession(conn, { isHost: true, port });
  } catch (e) { await message('Room error: ' + e.message); }
  room.close();
}

async function joinRoom(addrArg) {
  const addr = addrArg || await ui.ask(header, 'Host address (e.g. 192.168.1.20 or 192.168.1.20:7777):', { initial: S.lastJoin || '', max: 60 });
  if (!addr) return;
  S.lastJoin = addr; saveNow();
  paint([...header(), ...frame([dim(`connecting to ${addr}…`)])]);
  let conn;
  try { conn = await connect(addr, { name: S.name }); } catch (e) { return message('Could not connect: ' + e.message, 'check the address, and that you are on the same network as the host'); }
  try { await onlineSession(conn, { isHost: false }); } catch (e) { await message('Disconnected: ' + e.message); }
}

async function onlineSession(conn, { isHost, port }) {
  const hello = await conn.waitFor('welcome', 'error');
  if (hello.t === 'error') { conn.close(); return message(hello.msg); }
  const myName = hello.name;
  let lobby = [];
  const firstLobby = await conn.waitFor('lobby', 1500);
  if (firstLobby) lobby = firstLobby.players;
  const addrs = lanAddresses();
  const drawLobby = () => paint([...header(), ...frame([
    gradient(isHost ? 'YOUR ROOM IS OPEN' : 'IN THE LOBBY', PALETTES.title),
    '',
    ...(isHost ? [
      dim('friends on your wifi run:'),
      ...(addrs.length ? addrs.map((a) => '  ' + second(`outlier join ${a}${port !== DEFAULT_PORT ? ':' + port : ''}`)) : ['  ' + dim('(no network found — try connecting to wifi)')]),
      dim('over the internet: share your port with tailscale, ngrok tcp or a forwarded port'),
      '',
    ] : []),
    dim(`crew (${lobby.length}):`),
    ...lobby.map((p) => '  ' + (p.host ? col(220, '♛ ') : '  ') + (p.name === myName ? B + accent(p.name) + R : p.name)),
    '',
    isHost ? (lobby.length >= 1 ? accent('enter to launch') + dim(' · esc to close the room') : dim('waiting for players…')) : dim('waiting for the host to launch… · esc to leave'),
  ])]);
  const outcome = await new Promise((resolve) => {
    const off = conn.onMessage((m) => {
      if (m.t === 'lobby') { lobby = m.players; drawLobby(); }
      if (m.t === 'round' || m.t === 'error' || m.t === 'closed') { off(); ui.setKeyHandler(null); clearInterval(anim); resolve(m); }
    });
    const anim = setInterval(drawLobby, 200);
    ui.setKeyHandler((s, k) => {
      if (isHost && (k.name === 'return' || k.name === 'enter')) conn.send({ t: 'start' });
      if (k.name === 'escape' || s === 'q') { off(); clearInterval(anim); ui.setKeyHandler(null); conn.close(); resolve({ t: 'quit' }); }
    });
    drawLobby();
  });
  if (outcome.t === 'quit') return;
  if (outcome.t !== 'round') return message(outcome.msg || 'Room closed.');

  const tiers = []; const answers = []; const times = [];
  let score = 0;
  for (;;) {
    const m = await conn.waitFor('round', 'end', 'error');
    if (m.t === 'error') return message(m.msg);
    if (m.t === 'end') {
      await podium(m.standings, 'Online room');
      const mine = m.standings.find((p) => p.name === myName);
      const finalScore = mine?.score ?? score;
      recordGame(S, { mode: 'online', tiers: mine?.tiers ?? tiers, answers, score: finalScore, hosted: isHost });
      S.stardust += stardustFor(finalScore, tiers);
      advanceQuests(S, today(), { mode: 'online', score: finalScore, rounds: tiers.map((t, k) => ({ tier: t, answer: answers[k], ms: times[k] })) });
      saveNow();
      conn.close();
      return;
    }
    const prompt = { prompt: m.prompt, category: m.category, base: m.base ?? undefined };
    const res = await ui.timedInput({
      deadline: Date.now() + m.remaining,
      render: (state) => roundScreen({ label: 'Online', prompt, i: m.i, total: ROUNDS, score, combo: comboCount(tiers), state, seconds: ROUND_SECONDS }),
      validate: async (text) => {
        conn.send({ t: 'answer', i: m.i, text });
        const a = await conn.waitFor('answer', 3000);
        if (!a) return { ok: false, msg: 'no reply from host' };
        return a.ok ? { ok: true, tier: a.tier, display: a.display } : { ok: false, msg: a.msg };
      },
    });
    if (res.quit) { conn.close(); return; }
    const tier = res.result ? res.result.tier : -1;
    tiers[m.i] = tier;
    answers[m.i] = res.result ? res.result.display : null;
    times[m.i] = res.result ? res.ms : null;
    if (res.result && prompt.base != null) discover(S, prompt, res.result.display);
    const top = frame(['', gradient('OUTLIER', PALETTES.title) + dim('  ·  online  ·  ') + dim(cut(m.prompt, 50)), '']);
    await launch(tier, top);
    paint([...top, ...frame(['', dim('locked in · waiting for the rest of the crew…')])]);
    const rv = await conn.waitFor('reveal', 'error');
    if (rv.t === 'error') return message(rv.msg);
    score = rv.standings.find((p) => p.name === myName)?.score ?? score;
    paint([...header(), ...frame([
      gradient(`REVEAL · ROUND ${rv.i + 1}/${ROUNDS}`, PALETTES.title) + dim('  ·  ' + cut(rv.prompt, 46)),
      dim('─'.repeat(W())),
      ...rv.rows.map((r) => revealRow(r.name, r.answer, r.tier, r.points, { unique: r.unique, combo: r.combo, speed: r.speed, me: r.name === myName, gone: r.gone })),
      '',
      dim('rare ones: ') + col(201, rv.examples.join(', ')),
      '',
      dim('standings: ') + rv.standings.map((p, k) => `${k === 0 ? col(220, '♛ ') : ''}${p.name} ${accent(String(p.score))}`).join(dim('  ·  ')),
      '',
      dim('next round starts automatically'),
    ])]);
  }
}

// ---------------------------------------------------------------- hangar & stats
const KINDS = ['ship', 'trail', 'theme', 'title'];
async function hangar() {
  let kindIx = 0;
  let start = 0;
  for (;;) {
    const kind = KINDS[kindIx];
    const ach = UNLOCKS.filter((u) => u.kind === kind).map((u) => ({ id: u.id, name: u.name, owned: S.unlocked.includes(u.id) || u.test(S), how: u.desc, rarity: null }));
    const crate = CRATE_ITEMS.filter((c) => c.kind === kind).map((c) => ({ id: c.id, name: c.name, owned: S.owned.includes(c.id), how: `found in supply crates (${RARITY[c.rarity].name})`, rarity: c.rarity }));
    const list = [...ach, ...crate];
    const items = list.map((it) => ({
      label: (it.owned ? (it.rarity ? col(RARITY[it.rarity].color, it.name) : it.name) : dim('??? ' + it.name.replace(/[A-Za-z]/g, '·'))) + (S.equipped[kind] === it.id ? rgb([120, 255, 160]) + '  ✓' + R : ''),
      hint: it.owned ? (S.equipped[kind] === it.id ? 'equipped' : 'enter to equip') : it.how,
      value: it,
    }));
    items.push({ label: dim(`◀ ▶  switch tab (${KINDS.map((k, n) => (n === kindIx ? k.toUpperCase() : k)).join(' · ')})`), value: '__tab' });
    const preview = shipOf();
    const pick = await ui.select(() => [...header(), ...frame([
      gradient('HANGAR', PALETTES.title) + dim(`  ·  ${kind}s  ·  ${list.filter((x) => x.owned).length}/${list.length} owned`),
      '',
      ...preview.art.map((l) => '   ' + rgb(preview.rgb) + B + l + R),
      '',
    ])], items, { start, footer: 'arrows move · enter equip · tab / ◀ ▶ switch category · esc back' });
    if (!pick) return;
    if (pick.value === '__tab') { kindIx = (kindIx + 1) % KINDS.length; start = 0; continue; }
    start = items.indexOf(pick);
    if (!pick.value.owned) continue;
    S.equipped[kind] = pick.value.id;
    if (kind === 'theme') ui.setTheme(pick.value.id);
    saveNow();
  }
}

async function stats() {
  const lvl = levelFor(S.xp);
  const max = Math.max(1, ...S.tierCounts, S.misses);
  paint([...header(), ...frame([
    gradient('FLIGHT LOG', PALETTES.title),
    '',
    `games ${B}${S.games}${R}   best ${B}${S.best}${R}   level ${B}${lvl}${R} ${col(rankFor(lvl).color, rankFor(lvl).name)} ${dim(`(${S.xp} xp${lvl < MAX_LEVEL ? `, next at ${xpForLevel(lvl + 1)}` : ''})`)}`,
    `daily streak ${B}${currentStreak(S, today())}${R}   best streak ${B}${S.bestStreak}${R}   dailies ${B}${Object.keys(S.daily).length}${R}   campaign ${rgb([255, 210, 60])}★ ${totalStars(S)}${R}`,
    `friends games ${B}${S.partyGames + S.onlineGames}${R}   challenges won ${B}${S.challengesWon}${R}   different answers ${B}${S.answers.length}${R}`,
    '',
    ...TIERS.map((t, k) => padEnd(col(t.color, t.name), 14) + col(t.color, ui.bar(S.tierCounts[k] / max, 30, '█', ' ')) + ' ' + S.tierCounts[k]).reverse(),
    padEnd(col(MISS.color, MISS.name), 14) + col(MISS.color, ui.bar(S.misses / max, 30, '█', ' ')) + ' ' + S.misses,
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

async function howTo() {
  const c = countAllPrompts.cached ??= countAllPrompts();
  paint([...header(), ...frame([
    gradient('HOW TO PLAY', PALETTES.title),
    '',
    `Each launch is ${B}7 prompts${R}, ${B}${ROUND_SECONDS} seconds${R} each. Type any correct answer — the rarer, the higher you fly:`,
    TIERS.map((t) => col(t.color, B + t.name + R) + dim(` +${t.points}`)).join(dim('  ')),
    '',
    `${rgb([120, 255, 200])}⚡ quick bonus${R} up to +10 for answering fast  ·  ${gradient('combo', PALETTES.fire)} for The Moon+ in a row`,
    `Wrong answers cost nothing. With friends, an answer nobody else gave earns +${UNIQUE_BONUS}.`,
    `${rgb([120, 220, 255])}Scanner${R} (tab) hints a rare answer · ${rgb([255, 190, 90])}Overtime${R} (ctrl-o) adds 10s · Unlimited & Campaign only`,
    '',
    `${B}Campaign${R}: ${TOTAL_MISSIONS} missions in ${SECTORS.length} sectors, each with its own rule. Earn up to 3 stars per mission.`,
    `${B}Progress${R}: ${MAX_LEVEL} levels and 11 ranks · ${stardust(0).replace(' 0', '')} stardust buys supply crates · 3 daily quests · the codex logs every answer you find.`,
    '',
    dim(`${c.total.toLocaleString()} different prompts (${c.wordTotal.toLocaleString()} word puzzles from the SCOWL word lists) · v${VERSION}`),
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

// ---------------------------------------------------------------- main
async function ensureName(argName) {
  if (argName) { S.name = argName.slice(0, 14); saveNow(); }
  while (!S.name) {
    const n = await ui.ask(() => [...header(), ...frame([gradient('WELCOME, PILOT', PALETTES.title), dim('your callsign is shown to friends and on challenge codes'), ''])], 'Pick a callsign:', { max: 14, allow: /[\w.-]/ });
    if (n === null) ui.quit(0);
    if (n) { S.name = n; saveNow(); }
  }
}

export async function main(argv) {
  const args = argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const nameArg = flag('--name');
  const cmd = (args[0] || '').toLowerCase();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') return printHelp();
  if (cmd === 'version' || cmd === '--version' || cmd === '-v') return console.log(VERSION);
  if (cmd === 'update') { process.exitCode = await updateCommand(); return; }
  if (cmd === 'count') {
    const c = countAllPrompts();
    console.log(`${c.total.toLocaleString()} prompts: ${c.categories} categories, ${c.letters} letter variants, ${c.wordTotal.toLocaleString()} word puzzles`);
    for (const [k, v] of Object.entries(c.words)) console.log(`  ${k.padEnd(14)} ${v.toLocaleString()}`);
    return;
  }
  if (cmd === 'serve') {
    const port = Number(args[1]) || DEFAULT_PORT;
    console.log(`outlier room server on :${port} — players join with: outlier join <this-host>:${port}`);
    console.log('the first player in the lobby can launch; the room resets after each game. ctrl-c to stop.');
    for (let game = 1; ; game++) {
      const room = createRoom({ port, firstIsHost: true, recycleMs: 15000 });
      await room.listen();
      console.log(`[${new Date().toLocaleTimeString()}] room #${game} open`);
      await room.finished;
    }
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('outlier needs an interactive terminal. Try running it directly in your terminal.');
    process.exitCode = 1;
    return;
  }
  setWordCheck((w) => { const e = dictionary().byWord.get(w); return !!e && e.level <= 50; });
  setTimeout(() => dictionary(), 50); // warm the word list while the menu shows
  refreshUnlocks(S);
  todaysQuests(S, today());
  ui.setTheme(S.equipped.theme);
  autoUpdate(S).then((u) => { updateNote = u; }).catch(() => {});
  ui.startInput();
  ui.clear();
  await ensureName(nameArg);

  const direct = { sports: sportsMode, world: worldBoard, rapid: rapidFire, survival, wordlab: wordLab, daily, play: () => unlimited(), unlimited: () => unlimited(), campaign, party, host: hostRoom, join: () => joinRoom(args[1]), challenge: () => challengeMenu(args[1]), hangar, stats, crates, quests: questsScreen, codex };
  if (direct[cmd]) await direct[cmd]();

  let start = 0;
  for (;;) {
    const d = today();
    const dailyDone = S.daily[d];
    const q = todaysQuests(S, d);
    const items = [
      { label: 'Daily Launch', hint: dailyDone ? `#${dayNumber(d)} · ${dailyDone.score} pts · done` : `#${dayNumber(d)} · same prompts for everyone · +25 ✦`, value: daily },
      ...(serverUrl() ? [{ label: 'World board', hint: 'today\'s leaderboard and what everyone said', value: worldBoard }] : []),
      { label: 'Campaign', hint: `★ ${totalStars(S)}/${TOTAL_MISSIONS * 3} · ${TOTAL_MISSIONS} missions, 6 sectors`, value: campaign },
      { label: 'Unlimited', hint: 'endless launches · power-ups on', value: () => unlimited() },
      { label: 'Sports', hint: 'NBA, NFL, soccer, F1, UFC… new AI questions every game', value: sportsMode },
      { label: 'Rapid Fire', hint: `45s, one category, name everything · best ${S.rapidBest || 0}`, value: rapidFire },
      { label: 'Survival', hint: `endless, 3 lives, clock shrinks · best ${S.survivalBest || 0} rounds`, value: survival },
      { label: 'Word Lab', hint: 'optional spelling puzzles · 109k of them', value: wordLab },
      { label: 'Party', hint: 'friends on one keyboard', value: party },
      { label: 'Host online room', hint: 'friends join from their terminal', value: hostRoom },
      { label: 'Join online room', hint: S.lastJoin ? `last: ${S.lastJoin}` : 'enter a host address', value: () => joinRoom() },
      { label: 'Challenge code', hint: 'play a friend\'s exact prompts', value: () => challengeMenu() },
      { label: 'Supply crates', hint: S.crates > 0 ? `${S.crates} ready to open!` : `${CRATE_COST} ✦ each`, value: crates },
      { label: 'Daily quests', hint: `${q.filter((x) => x.done).length}/3 done`, value: questsScreen },
      { label: 'Hangar', hint: 'ships, trails, themes, titles', value: hangar },
      { label: 'Codex', hint: 'every answer you\'ve discovered', value: codex },
      { label: 'Flight log', hint: 'your stats', value: stats },
      { label: 'How to play', value: howTo },
      { label: 'Quit', value: null },
    ];
    const pick = await ui.select(header, items, { start, animate: 120 });
    if (!pick || !pick.value) break;
    start = items.indexOf(pick);
    await pick.value();
  }
  ui.quit(0, dim('see you in orbit. ') + accent('outlier') + dim(' · daily resets at midnight'));
}

function printHelp() {
  console.log(`
  outlier ${VERSION} — name the answer nobody else would

  outlier                  open the menu
  outlier daily            today's launch (same 7 prompts for everyone)
  outlier campaign         60 missions across 6 sectors
  outlier play             unlimited random launch
  outlier party            friends on one keyboard
  outlier host             host an online room (friends: outlier join <ip>)
  outlier join <ip[:port]> join a friend's room
  outlier serve [port]     run a dedicated room server (no player)
  outlier challenge <code> play a friend's exact prompts and try to beat them
  outlier crates           open supply crates
  outlier quests           today's quests
  outlier sports           sports-only game
  outlier hangar           ships, trails, themes and titles
  outlier codex            every answer you've discovered
  outlier stats            your flight log
  outlier update           update to the newest version (progress is kept)
  outlier count            how many prompts exist

  --name <callsign>        set your callsign
  save file: ~/.outlier/save.json (set OUTLIER_HOME to move it)
`);
}
export { pickUnseen as _pickUnseen, markQ as _markQ };
