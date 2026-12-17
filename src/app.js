import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  TIERS, MISS, ROUNDS, ROUND_SECONDS, UNIQUE_BONUS, COMBO_FROM, matchAnswer, scoreRounds, tierOf, shareText,
  encodeChallenge, decodeChallenge, rareExamples, localDate, dayNumber, dailySeed,
} from './game.js';
import { pickPrompts, countAllPrompts } from './prompts.js';
import { load, save as persist } from './store.js';
import { UNLOCKS, SHIPS, THEMES, levelFor, xpForLevel, recordGame, refreshUnlocks, currentStreak } from './unlocks.js';
import { createRoom, connect, lanAddresses, DEFAULT_PORT } from './net.js';
import * as ui from './ui.js';

const { accent, second, dim, col, B, R, frame, paint, box, center, padEnd, padStart, cut, visLen } = ui;
let S = load();
const saveNow = () => persist(S);

// ---------------------------------------------------------------- helpers
const shipOf = (id = S.equipped.ship) => SHIPS[id] || SHIPS.pod;
const titleName = () => UNLOCKS.find((u) => u.id === S.equipped.title)?.name || 'Cadet';
const W = () => ui.WIDTH();

function tierTag(t, withPts = false) {
  const tier = tierOf(t);
  return col(tier.color, B + tier.name + R) + (withPts ? dim(` +${tier.points}`) : '');
}

function statusLine() {
  const lvl = levelFor(S.xp);
  const lo = xpForLevel(lvl);
  const hi = xpForLevel(lvl + 1);
  const streak = currentStreak(S, localDate());
  return [
    second(`${titleName()} ${B}${S.name}${R}`),
    accent(`LV ${lvl}`) + ' ' + dim(ui.bar((S.xp - lo) / (hi - lo), 12, '■', '·')),
    streak ? col(208, `streak ${streak}`) : dim('no streak'),
  ].join(dim('  ·  '));
}

function header() {
  return [
    '',
    ...ui.LOGO.map((l) => center(accent(l))),
    center(dim('name the answer nobody else would')),
    '',
    center(statusLine()),
    '',
  ];
}

function legend() {
  return TIERS.map((t) => col(t.color, t.short) + dim(` ${t.points}`)).join(dim(' · '));
}

function copyToClipboard(text) {
  const tries = process.platform === 'darwin' ? [['pbcopy']] : process.platform === 'win32' ? [['clip']] : [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '-b']];
  for (const [cmd, ...args] of tries) {
    const r = spawnSync(cmd, args, { input: text });
    if (r.status === 0) return true;
  }
  return false;
}

// ---------------------------------------------------------------- launch animation
function sceneRows() { return Math.max(10, Math.min(22, ui.rows() - 12)); }

function drawScene({ y, tier, H, frameNo, shake = 0, flame = false, sparkle = false, smoke = false, highlight = -1 }) {
  const theme = ui.getTheme();
  const ship = shipOf();
  const art = ship.art;
  const sw = Math.max(...art.map((l) => l.length));
  const areaW = 24;
  const x0 = Math.floor((areaW - sw) / 2) + shake;
  const bandRow = (t) => H - 4 - Math.round((t * (H - 5)) / 5);
  const lines = [];
  for (let row = 0; row < H; row++) {
    const cells = Array.from({ length: areaW }, (_, x) => {
      const h = (row * 31 + x * 17 + 7) % 53;
      if (row < H - 3 && h === 0) return col(theme.star, frameNo % 6 === (x % 6) ? '*' : '.');
      if (row < H * 0.5 && h === 11) return col(theme.star, '·');
      return ' ';
    });
    if (row === H - 1) {
      lines.push(dim('▀'.repeat(areaW)) + '  ' + dim('ground control'));
      continue;
    }
    const sr = row - Math.round(y);
    if (sr >= 0 && sr < art.length) {
      [...art[sr]].forEach((ch, k) => { if (ch !== ' ' && cells[x0 + k] !== undefined) cells[x0 + k] = col(ship.color ?? theme.second, B + ch + R); });
    }
    if (flame && sr >= art.length && sr < art.length + 2) {
      const f = sr === art.length ? (frameNo % 2 ? "'^'" : '^"^') : (frameNo % 2 ? ' . ' : " ' ");
      const fx = x0 + Math.floor(sw / 2) - 1;
      [...f].forEach((ch, k) => { if (ch !== ' ' && cells[fx + k] !== undefined) cells[fx + k] = col(sr === art.length ? 208 : 196, ch); });
    }
    if (smoke && sr >= -2 && sr < 0) {
      const s = frameNo % 2 ? ' ~ ~ ~ ' : '~ ~ ~ ~';
      [...s].forEach((ch, k) => { if (ch !== ' ' && cells[x0 + k - 1] !== undefined) cells[x0 + k - 1] = col(244, ch); });
    }
    if (sparkle) {
      const near = Math.abs(row - (y + 1)) <= 2;
      if (near) for (let x = 0; x < areaW; x++) if ((x * 7 + row * 13 + frameNo * 5) % 9 === 0 && cells[x] === ' ') cells[x] = col(frameNo % 2 ? 201 : 213, '✦');
    }
    let label = '';
    for (let t = 0; t < TIERS.length; t++) {
      if (row === bandRow(t) + 1) {
        const hit = t === highlight;
        label = col(TIERS[t].color, (hit ? B + '◀ ' : '─ ') + TIERS[t].name + R) + dim(` ${TIERS[t].points}`);
      }
    }
    lines.push(cells.join('') + '  ' + label);
  }
  return { lines, bandRow };
}

async function launch(tier, top = []) {
  const H = sceneRows();
  const start = H - 4;
  const bandRow = (t) => H - 4 - Math.round((t * (H - 5)) / 5);
  const show = (opts, extra = []) => paint([...top, ...frame(drawScene({ H, ...opts }).lines), ...extra]);
  if (tier < 0) {
    for (let f = 0; f < 10; f++) { show({ y: start, frameNo: f, shake: f % 2 ? 1 : -1, smoke: f > 2 }); await ui.sleep(70); }
    show({ y: start, frameNo: 11, smoke: true }, frame([col(MISS.color, B + 'SCRUBBED' + R + dim(' · no points this round'))]));
    return;
  }
  const target = bandRow(tier);
  const frames = 10 + tier * 3;
  for (let f = 0; f <= frames; f++) {
    const p = 1 - Math.pow(1 - f / frames, 3);
    show({ y: start + (target - start) * p, frameNo: f, flame: f < frames });
    await ui.sleep(45);
  }
  if (tier === 5) {
    process.stdout.write('\x07');
    for (let f = 0; f < 8; f++) { show({ y: target, frameNo: f, sparkle: true, highlight: tier }); await ui.sleep(80); }
  }
  show({ y: target, frameNo: 0, highlight: tier });
}

// ---------------------------------------------------------------- one round
function roundScreen({ label, prompt, i, total, score, combo, state, playerName }) {
  const w = W();
  const tot = ROUND_SECONDS * 1000;
  const secs = (state.left / 1000).toFixed(1);
  const frac = state.left / tot;
  const timerColor = state.left > 10000 ? 42 : state.left > 5000 ? 220 : 196;
  const kind = prompt.category.startsWith('word') ? 'word puzzle' : prompt.category;
  const wrapped = wrap(prompt.prompt, w - 6);
  const lines = [
    '',
    padEnd(accent(B + 'OUTLIER' + R) + dim('  ·  ') + second(label), w - 24) + padStart(dim(`round ${i + 1}/${total}  ·  `) + accent(`${score} pts`), 24),
    dim('─'.repeat(w)),
    '',
    (playerName ? col(213, B + playerName + R) + dim(' is up  ·  ') : '') + dim(kind),
    ...box(wrapped.map((l) => B + l + R), w),
    '',
    col(timerColor, '⏱ ' + ui.bar(frac, w - 12)) + ' ' + col(timerColor, padStart(secs + 's', 6)),
    '',
    ' '.repeat(state.shake % 2 ? 2 : 0) + accent('❯ ') + B + state.buf + R + (state.busy ? dim(' …') : accent('▌')),
    state.msg ? ' '.repeat(state.shake % 2 ? 2 : 0) + col(196, '✗ ' + state.msg) + dim('  · keep trying') : '',
    '',
    legend(),
    combo > 1 ? col(208, `combo ×${combo}`) + dim(` · land ${TIERS[COMBO_FROM].name} or higher to keep it`) : dim(`land ${TIERS[COMBO_FROM].name}+ twice in a row to start a combo`),
    '',
    dim('enter submit · wrong answers can be retried · ctrl-u clear · esc quit'),
  ];
  return frame(lines);
}

function wrap(text, w) {
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    if ((line + ' ' + word).trim().length > w) { out.push(line); line = word; } else line = (line + ' ' + word).trim();
  }
  if (line) out.push(line);
  return out;
}

function comboCount(tiers) {
  let c = 0;
  for (let k = tiers.length - 1; k >= 0 && tiers[k] >= COMBO_FROM; k--) c++;
  return c;
}

function revealLines(prompt, tier, display, pts, extra = '') {
  const total = prompt.tiers.reduce((n, t) => n + t.filter((a) => a.core !== false).length, 0);
  const ex = rareExamples(prompt);
  return frame([
    tier < 0
      ? col(MISS.color, B + 'SCRUBBED' + R) + dim(' · time ran out')
      : B + second(display.toUpperCase()) + R + dim('  →  ') + tierTag(tier) + accent(`  +${pts.total}`) + (pts.combo ? col(208, ` (combo +${pts.combo})`) : '') + extra,
    dim(`${total.toLocaleString()} answers on the board · rare ones: `) + col(201, ex.join(', ')),
    '',
    dim('press any key'),
  ]);
}

// Plays the seven rounds for one player. Returns { tiers, answers, score, points } or null if quit.
async function playRounds({ label, prompts }) {
  const tiers = [];
  const answers = [];
  let score = 0;
  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i];
    const deadline = Date.now() + ROUND_SECONDS * 1000;
    const combo = comboCount(tiers);
    const res = await ui.timedInput({
      deadline,
      render: (state) => roundScreen({ label, prompt, i, total: prompts.length, score, combo, state }),
      validate: (text) => { const hit = matchAnswer(prompt, text); return hit ? { ok: true, ...hit } : { ok: false, msg: `"${text}" is not on the board` }; },
    });
    if (res.quit) return null;
    const tier = res.result ? res.result.tier : -1;
    tiers.push(tier);
    answers.push(res.result ? res.result.display : null);
    const pts = scoreRounds(tiers)[i];
    score += pts.total;
    const top = frame(['', accent(B + 'OUTLIER' + R) + dim('  ·  ') + second(label) + dim(`  ·  round ${i + 1}/${prompts.length}`), dim(cut(prompt.prompt, W())), '']);
    await launch(tier, top);
    const H = sceneRows();
    paint([...top, ...frame(drawScene({ H, y: tier < 0 ? H - 4 : H - 4 - Math.round((tier * (H - 5)) / 5), frameNo: 0, highlight: tier, smoke: tier < 0 }).lines), '', ...revealLines(prompt, tier, answers[i], pts)]);
    await ui.anyKey(9000);
  }
  return { tiers, answers, score };
}

// ---------------------------------------------------------------- results
async function results({ label, prompts, run, mode, date, seed, extraLines = [], recordOpts = {} }) {
  const rec = recordGame(S, { mode, date, tiers: run.tiers, answers: run.answers, score: run.score, ...recordOpts });
  saveNow();
  const pts = scoreRounds(run.tiers);
  const share = shareText({ label: `OUTLIER ${label}`, tiers: run.tiers, score: run.score });
  const code = seed != null ? encodeChallenge({ seed, name: S.name, score: run.score, tiers: run.tiers }) : null;
  const w = W();
  const rowsOut = prompts.map((p, k) => {
    const t = run.tiers[k];
    return padEnd(dim(`${k + 1} `) + cut(p.prompt, 34), 37) + padEnd(run.answers[k] ? second(cut(run.answers[k], 16)) : dim('—'), 18) + padEnd(tierTag(t), 14) + padStart(accent(String(pts[k].total)), 4);
  });
  const lvlLine = rec.levelAfter > rec.levelBefore ? col(46, B + `LEVEL UP → ${rec.levelAfter}` + R) : dim(`level ${rec.levelAfter}`);
  let copied = '';
  for (;;) {
    paint(frame([
      '',
      accent(B + 'MISSION REPORT' + R) + dim('  ·  ') + second(label),
      dim('─'.repeat(w)),
      ...rowsOut,
      dim('─'.repeat(w)),
      padEnd(B + 'TOTAL' + R, w - 8) + padStart(accent(B + run.score + R), 8),
      run.tiers.map((t) => col(tierOf(t).color, '██')).join(' ') + dim(`   best ever ${S.best}`),
      '',
      accent(`+${rec.xp} XP`) + dim('  ·  ') + lvlLine,
      ...rec.newUnlocks.map((u) => col(220, `★ UNLOCKED ${u.kind.toUpperCase()}: `) + B + u.name + R + dim(` — ${u.desc}`)),
      ...extraLines,
      '',
      dim('share:'),
      ...share.split('\n').map((l) => '  ' + l),
      ...(code ? ['', dim('challenge a friend:  ') + second(`outlier challenge ${code}`)] : []),
      '',
      dim('c copy share text · enter menu') + (copied ? '  ' + col(46, copied) : ''),
    ]));
    const { s, k } = await ui.nextKey();
    if (s === 'c') { copied = copyToClipboard(share + (code ? `\nbeat me: outlier challenge ${code}` : '')) ? 'copied!' : 'no clipboard tool found'; continue; }
    if (k.name === 'return' || k.name === 'escape' || s === 'q' || s === ' ') return;
  }
}

// ---------------------------------------------------------------- modes
async function daily() {
  const today = localDate();
  const label = `Daily #${dayNumber(today)}`;
  const done = S.daily[today];
  if (done) {
    const msLeft = new Date(new Date().setHours(24, 0, 0, 0)) - Date.now();
    const h = Math.floor(msLeft / 3600000);
    const m = Math.floor((msLeft % 3600000) / 60000);
    const pick = await ui.select(() => [...header(), ...frame([
      accent(B + label + R) + dim('  ·  already launched today'),
      '',
      done.tiers.map((t) => col(tierOf(t).color, '██')).join(' ') + '  ' + accent(B + done.score + ' pts' + R),
      dim(`next daily in ${h}h ${m}m · streak ${currentStreak(S, today)}`),
      '',
    ])], [
      { label: 'Play Unlimited', value: 'unlimited' },
      { label: 'Copy today\'s share text', value: 'copy' },
      { label: 'Back', value: 'back' },
    ]);
    if (pick?.value === 'unlimited') return unlimited();
    if (pick?.value === 'copy') copyToClipboard(shareText({ label: `OUTLIER ${label}`, tiers: done.tiers, score: done.score }));
    return;
  }
  const prompts = pickPrompts(dailySeed(today));
  const run = await playRounds({ label, prompts });
  if (!run) return;
  await results({ label, prompts, run, mode: 'daily', date: today, seed: null });
}

async function unlimited(seedIn = null, challenge = null) {
  const seed = seedIn ?? crypto.randomInt(2 ** 31);
  const label = challenge ? `vs ${challenge.name}` : 'Unlimited';
  const prompts = pickPrompts(seed);
  const run = await playRounds({ label, prompts });
  if (!run) return;
  let extraLines = [];
  let won = false;
  if (challenge) {
    won = run.score > challenge.score;
    const verdict = run.score > challenge.score ? col(46, B + 'YOU WIN' + R) : run.score === challenge.score ? col(220, B + 'TIE' + R) : col(196, B + `${challenge.name.toUpperCase()} WINS` + R);
    extraLines = ['', verdict + dim(`  ·  you ${run.score} vs ${challenge.name} ${challenge.score}`),
      dim(`${challenge.name}: `) + challenge.tiers.map((t) => col(tierOf(t).color, '██')).join(' ')];
  }
  await results({ label, prompts, run, mode: challenge ? 'challenge' : 'unlimited', seed, extraLines, recordOpts: { won } });
}

async function challengeMenu(codeArg) {
  let code = codeArg;
  if (!code) code = await ui.ask(header, 'Paste a challenge code (OUT-…):', { max: 120 });
  if (!code) return;
  const ch = decodeChallenge(code);
  if (!ch) { await message('That code does not look right.', 'Codes start with OUT- and come from a friend\'s results screen.'); return; }
  await message(`${ch.name} scored ${ch.score}. Same seven prompts. Beat it.`, 'press any key to launch', 0);
  await unlimited(ch.seed, ch);
}

async function message(title, sub = '', wait = 0) {
  paint([...header(), ...frame([B + second(title) + R, dim(sub)])]);
  await ui.anyKey(wait);
}

// ---------------------------------------------------------------- party (same keyboard)
async function party() {
  const names = [];
  for (;;) {
    const n = await ui.ask(() => [...header(), ...frame([
      accent(B + 'PARTY MODE' + R) + dim('  ·  same keyboard, 2–8 players, pass it around'),
      '',
      ...names.map((x, k) => second(`${k + 1}. ${x}`)),
      '',
    ])], names.length >= 2 ? `Player ${names.length + 1} name (blank to start):` : `Player ${names.length + 1} name:`, { initial: names.length === 0 ? S.name : '', max: 14, allow: /[\w .-]/ });
    if (n === null) return;
    if (!n) { if (names.length >= 2) break; continue; }
    if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
    if (names.length >= 8) break;
  }
  const prompts = pickPrompts(crypto.randomInt(2 ** 31));
  const players = names.map((name) => ({ name, tiers: [], answers: [], points: [], score: 0 }));
  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i];
    for (const p of players) {
      paint([...header(), ...frame([
        accent(B + `ROUND ${i + 1}/${prompts.length}` + R),
        '',
        col(213, B + `${p.name.toUpperCase()}, YOU'RE UP` + R),
        dim('everyone else: look away'),
        '',
        dim('press enter when ready'),
      ])]);
      for (;;) { const { k } = await ui.nextKey(); if (k.name === 'return' || k.name === 'enter') break; if (k.name === 'escape') return; }
      const combo = comboCount(p.tiers);
      const res = await ui.timedInput({
        deadline: Date.now() + ROUND_SECONDS * 1000,
        render: (state) => roundScreen({ label: 'Party', prompt, i, total: prompts.length, score: p.score, combo, state, playerName: p.name }),
        validate: (text) => { const hit = matchAnswer(prompt, text); return hit ? { ok: true, ...hit } : { ok: false, msg: `"${text}" is not on the board` }; },
      });
      if (res.quit) return;
      p.tiers[i] = res.result ? res.result.tier : -1;
      p.answers[i] = res.result ? res.result.display : null;
      await launch(p.tiers[i], frame(['', col(213, B + p.name + R) + dim(' locked in — answer stays secret until the reveal'), '']));
      await ui.sleep(500);
    }
    // reveal
    const counts = new Map();
    for (const p of players) if (p.answers[i]) counts.set(p.answers[i], (counts.get(p.answers[i]) || 0) + 1);
    const valid = players.filter((p) => p.answers[i]).length;
    const rows = players.map((p) => {
      const sc = scoreRounds(p.tiers)[i];
      const unique = valid >= 2 && p.answers[i] && counts.get(p.answers[i]) === 1 ? UNIQUE_BONUS : 0;
      p.points[i] = sc.total + unique;
      p.score += p.points[i];
      return { p, sc, unique };
    });
    const standings = players.slice().sort((a, b) => b.score - a.score);
    paint([...header(), ...frame([
      accent(B + `REVEAL · ROUND ${i + 1}` + R) + dim('  ·  ' + prompt.prompt),
      dim('─'.repeat(W())),
      ...rows.map(({ p, sc, unique }) => padEnd(second(cut(p.name, 12)), 14) + padEnd(p.answers[i] ? B + cut(p.answers[i], 18) + R : dim('—'), 20) + padEnd(tierTag(p.tiers[i]), 14)
        + accent(padStart(`+${p.points[i]}`, 5)) + (unique ? col(46, ` only you +${unique}`) : '') + (sc.combo ? col(208, ` combo +${sc.combo}`) : '')),
      '',
      dim('rare ones: ') + col(201, rareExamples(prompt).join(', ')),
      '',
      dim('standings: ') + standings.map((p, k) => `${k === 0 ? col(220, '♛ ') : ''}${p.name} ${accent(String(p.score))}`).join(dim('  ·  ')),
      '',
      dim('press any key'),
    ])]);
    await ui.anyKey();
  }
  const standings = players.slice().sort((a, b) => b.score - a.score);
  await podium(standings.map((p) => ({ name: p.name, score: p.score, tiers: p.tiers })), 'Party');
  const me = players[0];
  recordGame(S, { mode: 'party', tiers: me.tiers, answers: me.answers, score: me.score });
  saveNow();
}

async function podium(standings, label) {
  const medals = [220, 250, 172];
  paint([...header(), ...frame([
    accent(B + 'FINAL STANDINGS' + R) + dim('  ·  ' + label),
    dim('─'.repeat(W())),
    ...standings.map((p, k) => col(medals[k] ?? 244, B + padEnd(`${k + 1}. ${p.name}`, 18) + R) + padStart(accent(String(p.score)), 6) + '  ' + p.tiers.map((t) => col(tierOf(t).color, '██')).join('') + (p.gone ? dim(' (left)') : '')),
    '',
    standings[0] ? col(220, B + `${standings[0].name} takes the crown.` + R) : '',
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

// ---------------------------------------------------------------- online rooms
async function hostRoom() {
  const portIn = await ui.ask(header, `Port to host on (enter for ${DEFAULT_PORT}):`, { max: 5, allow: /\d/ });
  if (portIn === null) return;
  const room = createRoom({ port: Number(portIn) || DEFAULT_PORT });
  let port;
  try { port = await room.listen(); } catch (e) {
    await message(`Could not open the room: ${e.code === 'EADDRINUSE' ? 'that port is busy' : e.message}`, 'try another port'); return;
  }
  try {
    const conn = await connect(`127.0.0.1:${port}`, { name: S.name, token: room.hostToken });
    await onlineSession(conn, { isHost: true, port });
  } catch (e) { await message('Room error: ' + e.message); }
  room.close();
}

async function joinRoom() {
  const addr = await ui.ask(header, 'Host address (e.g. 192.168.1.20 or 192.168.1.20:7777):', { initial: S.lastJoin || '', max: 60 });
  if (!addr) return;
  S.lastJoin = addr; saveNow();
  paint([...header(), ...frame([dim(`connecting to ${addr}…`)])]);
  let conn;
  try { conn = await connect(addr, { name: S.name }); } catch (e) { await message('Could not connect: ' + e.message, 'check the address, and that you are on the same network as the host'); return; }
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
    accent(B + (isHost ? 'YOUR ROOM IS OPEN' : 'IN THE LOBBY') + R),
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
      if (m.t === 'round' || m.t === 'error' || m.t === 'closed') { off(); ui.setKeyHandler(null); resolve(m); }
    });
    ui.setKeyHandler((s, k) => {
      if (isHost && (k.name === 'return' || k.name === 'enter')) conn.send({ t: 'start' });
      if (k.name === 'escape' || s === 'q') { off(); ui.setKeyHandler(null); conn.close(); resolve({ t: 'quit' }); }
    });
    drawLobby();
  });
  if (outcome.t === 'quit') return;
  if (outcome.t !== 'round') return message(outcome.msg || 'Room closed.');

  const tiers = [];
  const answers = [];
  let score = 0;
  let total = ROUNDS;
  for (;;) {
    const m = await conn.waitFor('round', 'end', 'error');
    if (m.t === 'error') return message(m.msg);
    if (m.t === 'end') {
      await podium(m.standings, 'Online room');
      const mine = m.standings.find((p) => p.name === myName);
      recordGame(S, { mode: 'online', tiers: mine?.tiers ?? tiers, answers, score: mine?.score ?? score, hosted: isHost });
      saveNow();
      conn.close();
      return;
    }
    const prompt = { prompt: m.prompt, category: m.category };
    const combo = comboCount(tiers);
    const res = await ui.timedInput({
      deadline: Date.now() + m.remaining,
      render: (state) => roundScreen({ label: 'Online', prompt, i: m.i, total, score, combo, state }),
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
    const top = frame(['', accent(B + 'OUTLIER' + R) + dim('  ·  online  ·  ') + dim(cut(m.prompt, 50)), '']);
    await launch(tier, top);
    paint([...top, ...frame(['', dim('locked in · waiting for the rest of the crew…')])]);
    const rv = await conn.waitFor('reveal', 'error');
    if (rv.t === 'error') return message(rv.msg);
    const mine = rv.rows.find((r) => r.name === myName);
    score = rv.standings.find((p) => p.name === myName)?.score ?? score;
    paint([...header(), ...frame([
      accent(B + `REVEAL · ROUND ${rv.i + 1}/${total}` + R) + dim('  ·  ' + cut(rv.prompt, 46)),
      dim('─'.repeat(W())),
      ...rv.rows.map((r) => padEnd(r.name === myName ? B + accent(cut(r.name, 12)) + R : second(cut(r.name, 12)), 14) + padEnd(r.answer ? B + cut(r.answer, 18) + R : dim(r.gone ? 'left' : '—'), 20) + padEnd(tierTag(r.tier), 14)
        + accent(padStart(`+${r.points}`, 5)) + (r.unique ? col(46, ` only one +${r.unique}`) : '') + (r.combo ? col(208, ` combo +${r.combo}`) : '')),
      '',
      dim('rare ones: ') + col(201, rv.examples.join(', ')),
      '',
      dim('standings: ') + rv.standings.map((p, k) => `${k === 0 ? col(220, '♛ ') : ''}${p.name} ${accent(String(p.score))}`).join(dim('  ·  ')),
      '',
      dim(mine ? 'next round starts automatically' : ''),
    ])]);
  }
}

// ---------------------------------------------------------------- hangar & stats
async function hangar() {
  let start = 0;
  for (;;) {
    const items = UNLOCKS.map((u) => {
      const owned = S.unlocked.includes(u.id) || u.test(S);
      const equipped = S.equipped[u.kind] === u.id;
      return {
        label: `${u.kind.padEnd(5)}  ${owned ? u.name : '??? ' + u.name.replace(/[A-Za-z]/g, '·')}${equipped ? '  ✓' : ''}`,
        hint: owned ? (equipped ? 'equipped' : 'enter to equip') : `locked · ${u.desc}`,
        value: u, disabled: false, owned,
      };
    });
    const ship = shipOf();
    const pick = await ui.select(() => [...header(), ...frame([
      accent(B + 'HANGAR' + R) + dim(`  ·  ${S.unlocked.length}/${UNLOCKS.length} unlocked`),
      '',
      ...ship.art.map((l) => '   ' + col(ship.color ?? ui.getTheme().second, B + l + R)),
      '',
    ])], items, { start });
    if (!pick) return;
    start = items.indexOf(pick);
    if (!pick.owned) continue;
    S.equipped[pick.value.kind] = pick.value.id;
    if (pick.value.kind === 'theme') ui.setTheme(pick.value.id);
    saveNow();
  }
}

async function stats() {
  const lvl = levelFor(S.xp);
  const max = Math.max(1, ...S.tierCounts, S.misses);
  paint([...header(), ...frame([
    accent(B + 'FLIGHT LOG' + R),
    '',
    `games ${B}${S.games}${R}   best ${B}${S.best}${R}   level ${B}${lvl}${R} ${dim(`(${S.xp} xp, next at ${xpForLevel(lvl + 1)})`)}`,
    `daily streak ${B}${currentStreak(S, localDate())}${R}   best streak ${B}${S.bestStreak}${R}   dailies ${B}${Object.keys(S.daily).length}${R}`,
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
    accent(B + 'HOW TO PLAY' + R),
    '',
    `Each launch is ${B}7 prompts${R}, ${B}${ROUND_SECONDS} seconds${R} each. Type any correct answer.`,
    'The rarer your answer, the higher your ship flies:',
    '',
    ...TIERS.map((t) => '  ' + padEnd(col(t.color, B + t.name + R), 16) + dim(`+${t.points}`)),
    '',
    `Wrong answers don't cost anything — keep guessing until time runs out.`,
    `Land ${TIERS[COMBO_FROM].name} or higher in a row for combo bonuses (+10, +20, +30…).`,
    `With friends, an answer nobody else gave earns +${UNIQUE_BONUS}.`,
    '',
    dim(`Daily: everyone gets the same 7 prompts each day. Unlimited: endless random launches.`),
    dim(`${c.total.toLocaleString()} different prompts (${c.wordTotal.toLocaleString()} word puzzles from the SCOWL word lists).`),
    '',
    dim('press any key'),
  ])]);
  await ui.nextKey();
}

// ---------------------------------------------------------------- main
async function ensureName(argName) {
  if (argName) { S.name = argName.slice(0, 14); saveNow(); }
  while (!S.name) {
    const n = await ui.ask(() => [...header(), ...frame([accent(B + 'WELCOME, PILOT' + R), dim('your callsign is shown to friends and on challenge codes'), ''])], 'Pick a callsign:', { max: 14, allow: /[\w.-]/ });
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
  refreshUnlocks(S);
  ui.setTheme(S.equipped.theme);
  ui.startInput();
  ui.clear();
  await ensureName(nameArg);

  const direct = { daily, play: () => unlimited(), unlimited: () => unlimited(), party, host: hostRoom, join: () => joinDirect(args[1]), challenge: () => challengeMenu(args[1]), hangar, stats };
  if (direct[cmd]) await direct[cmd]();

  let start = 0;
  for (;;) {
    const today = localDate();
    const dailyDone = S.daily[today];
    const items = [
      { label: 'Daily Launch', hint: dailyDone ? `#${dayNumber(today)} · ${dailyDone.score} pts · done` : `#${dayNumber(today)} · same prompts for everyone`, value: daily },
      { label: 'Unlimited', hint: 'endless random launches', value: () => unlimited() },
      { label: 'Party', hint: 'friends on one keyboard', value: party },
      { label: 'Host online room', hint: 'friends join from their terminal', value: hostRoom },
      { label: 'Join online room', hint: S.lastJoin ? `last: ${S.lastJoin}` : 'enter a host address', value: joinRoom },
      { label: 'Challenge code', hint: 'play a friend\'s exact prompts', value: () => challengeMenu() },
      { label: 'Hangar', hint: `${S.unlocked.length}/${UNLOCKS.length} unlockables`, value: hangar },
      { label: 'Flight log', hint: 'your stats', value: stats },
      { label: 'How to play', value: howTo },
      { label: 'Quit', value: null },
    ];
    const pick = await ui.select(header, items, { start });
    if (!pick || !pick.value) break;
    start = items.indexOf(pick);
    await pick.value();
  }
  ui.quit(0, dim('see you in orbit. ') + accent('outlier') + dim(' · daily resets at midnight'));
}

async function joinDirect(addr) {
  if (!addr) return joinRoom();
  S.lastJoin = addr; saveNow();
  let conn;
  try { conn = await connect(addr, { name: S.name }); } catch (e) { return message('Could not connect: ' + e.message); }
  try { await onlineSession(conn, { isHost: false }); } catch (e) { await message('Disconnected: ' + e.message); }
}

function printHelp() {
  console.log(`
  outlier — name the answer nobody else would

  outlier                  open the menu
  outlier daily            today's launch (same 7 prompts for everyone)
  outlier play             unlimited random launch
  outlier party            friends on one keyboard
  outlier host             host an online room (friends: outlier join <ip>)
  outlier join <ip[:port]> join a friend's room
  outlier serve [port]     run a dedicated room server (no player)
  outlier challenge <code> play a friend's exact prompts and try to beat them
  outlier hangar           ships, themes and titles you've unlocked
  outlier stats            your flight log
  outlier count            how many prompts exist

  --name <callsign>        set your callsign
  save file: ~/.outlier/save.json (set OUTLIER_HOME to move it)
`);
}
