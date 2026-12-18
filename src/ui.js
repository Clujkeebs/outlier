// Terminal plumbing: colors, painting, keys, menus, timed input. Zero dependencies.
import readline from 'node:readline';
import { THEMES } from './unlocks.js';

const out = process.stdout;
export const fg = (n) => `\x1b[38;5;${n}m`;
export const B = '\x1b[1m';
export const D = '\x1b[2m';
export const R = '\x1b[0m';
export const INV = '\x1b[7m';

let theme = THEMES.mission;
export function setTheme(id) { theme = THEMES[id] || THEMES.mission; }
export function getTheme() { return theme; }

const RAINBOW = [196, 208, 226, 46, 51, 39, 129, 201];
export function accent(s) {
  if (theme.accent !== 'rainbow') return fg(theme.accent) + s + R;
  let i = 0;
  return [...s].map((ch) => (ch === ' ' ? ch : fg(RAINBOW[i++ % RAINBOW.length]) + ch)).join('') + R;
}
export const second = (s) => fg(theme.second) + s + R;
export const dim = (s) => fg(theme.dim) + s + R;
export const col = (n, s) => fg(n) + s + R;

// --- rich color: truecolor when the terminal supports it, nearest xterm-256 otherwise
export const TRUECOLOR = /truecolor|24bit/i.test(process.env.COLORTERM || '') || /iTerm|WezTerm|vscode|ghostty|WarpTerminal/i.test(process.env.TERM_PROGRAM || '');
const to6 = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
export function x256(r, g, b) {
  const gray = Math.abs(r - g) < 10 && Math.abs(g - b) < 10;
  if (gray) { if (r < 8) return 16; if (r > 238) return 231; return 232 + Math.round(((r - 8) / 247) * 24); }
  return 16 + 36 * to6(r) + 6 * to6(g) + to6(b);
}
export const rgb = ([r, g, b]) => (TRUECOLOR ? `\x1b[38;2;${r | 0};${g | 0};${b | 0}m` : fg(x256(r, g, b)));
export const rgbBg = ([r, g, b]) => (TRUECOLOR ? `\x1b[48;2;${r | 0};${g | 0};${b | 0}m` : `\x1b[48;5;${x256(r, g, b)}m`);
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));
// Color a string along a list of [r,g,b] stops. offset shifts the gradient (for shimmer).
export function gradient(text, stops, offset = 0) {
  const chars = [...text];
  const n = Math.max(1, chars.length - 1);
  return chars.map((ch, i) => {
    if (ch === ' ') return ch;
    let t = ((i / n) + offset) % 1;
    if (t < 0) t += 1;
    const seg = t * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(seg));
    return rgb(mix(stops[k], stops[k + 1], seg - k)) + ch;
  }).join('') + R;
}
export const PALETTES = {
  title: [[0, 229, 255], [120, 110, 255], [255, 70, 200], [255, 170, 60], [0, 229, 255]],
  fire: [[255, 240, 120], [255, 150, 40], [230, 40, 40]],
  gold: [[255, 250, 200], [255, 200, 40], [200, 120, 0]],
  rare: [[255, 90, 230], [160, 90, 255], [60, 200, 255]],
};

export const visLen = (s) => [...s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')].length;
export const padEnd = (s, n) => s + ' '.repeat(Math.max(0, n - visLen(s)));
export const padStart = (s, n) => ' '.repeat(Math.max(0, n - visLen(s))) + s;
export const cut = (s, n) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);
export const cols = () => out.columns || 80;
export const rows = () => out.rows || 24;
export const WIDTH = () => Math.min(cols() - 2, 74);

export function center(s, w = cols()) {
  return ' '.repeat(Math.max(0, Math.floor((w - visLen(s)) / 2))) + s;
}
// Left-align a block inside a centered frame of WIDTH().
export function frame(lines) {
  const left = ' '.repeat(Math.max(0, Math.floor((cols() - WIDTH()) / 2)));
  return lines.map((l) => left + l);
}

// Every screen sits on a full-window night-sky gradient (no bare terminal black), the way
// Mini Poker fills its table. Resets inside a line fall back to that row's background.
const PLAIN = process.env.OUTLIER_PLAIN === '1' || process.env.NO_COLOR != null;
export const SKY = { top: [22, 22, 48], bottom: [7, 8, 16] };
export const rowBg = (y, h) => rgbBg(mix(SKY.top, SKY.bottom, y / Math.max(1, h - 1)));
export function paint(lines) {
  const h = rows();
  const body = lines.slice(0, h - 1);
  if (PLAIN) { out.write('\x1b[H' + body.map((l) => l + R + '\x1b[K').join('\n') + '\n\x1b[J'); return; }
  const outRows = [];
  for (let y = 0; y < h - 1; y++) {
    const bg = rowBg(y, h);
    const l = body[y] ?? '';
    outRows.push(bg + l.split(R).join(R + bg) + bg + '\x1b[K');
  }
  out.write('\x1b[H' + outRows.join('\n') + R + '\n\x1b[K');
}
export const PANEL = [26, 30, 60];
export function clear() { out.write('\x1b[2J\x1b[H'); }

// panel: fill the inside with a solid color (an [r,g,b]) so it reads as a card, not an outline.
export function box(lines, w, color = null, panel = null) {
  const c = (s) => (color == null ? accent(s) : col(color, s));
  const inner = w - 2;
  const fill = panel && !PLAIN ? rgbBg(panel) : '';
  const body = (l) => (fill ? fill + padEnd(' ' + l.split(R).join(R + fill), inner) + R : padEnd(' ' + l, inner));
  return [
    c('╭' + '─'.repeat(inner) + '╮'),
    ...lines.map((l) => c('│') + body(l) + c('│')),
    c('╰' + '─'.repeat(inner) + '╯'),
  ];
}

export function bar(frac, w, on = '█', off = '░') {
  const n = Math.max(0, Math.min(w, Math.round(frac * w)));
  return on.repeat(n) + off.repeat(w - n);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Skippable animations: while one runs, any key fast-forwards it.
let skipping = false;
export function animStart() { skipping = false; handler = (s, k) => { if (k?.name !== '__resize') skipping = true; }; }
export function animEnd() { handler = null; const was = skipping; skipping = false; return was; }
export const asleep = (ms) => (skipping ? Promise.resolve() : sleep(ms));

// Shows render(secondsLeft) and moves on after ms, or at once on any key.
export function autoNext(render, ms) {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const draw = () => paint(render(Math.max(0, Math.ceil((end - Date.now()) / 1000))));
    const tick = setInterval(() => { if (Date.now() >= end) done({}); else draw(); }, 250);
    const done = (r) => { clearInterval(tick); if (handler === mine) handler = null; resolve(r); };
    const mine = (s, k) => { if (k?.name === '__resize') return draw(); done({ s, k }); };
    handler = mine;
    draw();
  });
}

// --- keys ------------------------------------------------------------------
let handler = null;
let started = false;
let onExit = null;
export function setExitHook(fn) { onExit = fn; }

export function startInput() {
  if (started) return;
  started = true;
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('keypress', (str, key = {}) => {
    if (key.ctrl && key.name === 'c') quit(0);
    if (handler) handler(str || '', key);
  });
  out.write('\x1b[?25l');
  process.on('exit', restore);
  out.on('resize', () => handler?.('', { name: '__resize' }));
}
function restore() { out.write(R + '\x1b[?25h'); try { process.stdin.setRawMode(false); } catch {} }
export function quit(code = 0, message = '') {
  restore();
  onExit?.();
  out.write('\n' + (message ? message + '\n' : ''));
  process.exit(code);
}
export function setKeyHandler(fn) { handler = fn; }

export function nextKey() {
  return new Promise((resolve) => {
    handler = (s, k) => { if (k.name === '__resize') return; handler = null; resolve({ s, k }); };
  });
}
export function anyKey(timeoutMs = 0) {
  return new Promise((resolve) => {
    let timer = null;
    const mine = (s, k) => {
      if (k.name === '__resize') return;
      clearTimeout(timer);
      if (handler === mine) handler = null;
      resolve({ s, k });
    };
    handler = mine;
    if (timeoutMs) timer = setTimeout(() => { if (handler === mine) handler = null; resolve({ s: '', k: {} }); }, timeoutMs);
  });
}

// Arrow-key menu. items: [{ label, hint, value, disabled }]. Returns the item or null.
export async function select(top, items, { footer = 'arrows/jk move · enter select · esc back', start = 0, animate = 0 } = {}) {
  let i = Math.min(start, items.length - 1);
  while (items[i]?.disabled) i = (i + 1) % items.length;
  const labelW = Math.max(...items.map((it) => visLen(it.label))) + 3;
  for (;;) {
    const menu = items.map((it, k) => {
      const sel = k === i;
      const mark = sel ? accent('❯ ') : '  ';
      const label = it.disabled ? dim(it.label) : sel ? B + accent(it.label) : it.label;
      return mark + padEnd(label, labelW) + (it.hint ? dim(it.hint) : '');
    });
    const draw = () => paint([...top(), ...frame(menu), '', ...frame([dim(footer)])]);
    draw();
    const ticker = animate ? setInterval(draw, animate) : null;
    const { s, k } = await nextKey();
    clearInterval(ticker);
    const move = (d) => { do { i = (i + d + items.length) % items.length; } while (items[i].disabled); };
    if (k.name === 'up' || s === 'k') move(-1);
    else if (k.name === 'down' || s === 'j' || k.name === 'tab') move(1);
    else if (k.name === 'return' || k.name === 'enter' || s === ' ') return items[i];
    else if (k.name === 'escape' || s === 'q') return null;
    else if (/^[1-9]$/.test(s) && items[Number(s) - 1] && !items[Number(s) - 1].disabled) return items[Number(s) - 1];
  }
}

// Plain text input. Returns the string, or null on esc.
export function ask(top, label, { initial = '', max = 24, allow = /[\w .:\-[\]~+/=]/ } = {}) {
  return new Promise((resolve) => {
    let buf = initial;
    let blink = true;
    const draw = () => paint([...top(), ...frame([label, accent('❯ ') + buf + (blink ? accent('▌') : ' '), '', dim('enter confirm · esc back')])]);
    const t = setInterval(() => { blink = !blink; draw(); }, 500);
    handler = (s, k) => {
      if (k.name === 'return' || k.name === 'enter') { clearInterval(t); handler = null; resolve(buf.trim()); return; }
      if (k.name === 'escape') { clearInterval(t); handler = null; resolve(null); return; }
      if (k.name === 'backspace') buf = buf.slice(0, -1);
      else if (k.ctrl && k.name === 'u') buf = '';
      else if (s && s.length === 1 && allow.test(s) && !k.ctrl && !k.meta && buf.length < max) buf += s;
      blink = true;
      draw();
    };
    draw();
  });
}

// Timed answer input. render({ buf, msg, left, busy, shake }) -> lines.
// validate(text) -> { ok: true, ... } | { ok: false, msg }  (may be async)
// Resolves { text, result } | { timedOut: true } | { quit: true }
export function timedInput({ render, deadline, validate, extraKey = null }) {
  return new Promise((resolve) => {
    let buf = '';
    let msg = '';
    let good = false;
    let hint = '';
    let busy = false;
    let shake = 0;
    let done = false;
    let end = deadline;
    const started = Date.now();
    const api = { addTime: (ms) => { end += ms; }, setHint: (h) => { hint = h; }, setMsg: (m) => { msg = m; } };
    const draw = () => paint(render({ buf, msg, good, hint, left: Math.max(0, end - Date.now()), elapsed: Date.now() - started, busy, shake }));
    const finish = (r) => { if (done) return; done = true; clearInterval(tick); handler = null; resolve({ ...r, ms: Date.now() - started }); };
    const tick = setInterval(() => {
      if (shake > 0) shake--;
      if (Date.now() >= end && !busy) finish({ timedOut: true });
      else draw();
    }, 70);
    handler = async (s, k) => {
      if (done || busy) return;
      if (extraKey && extraKey(s, k, api)) { draw(); return; }
      if (k.name === 'return' || k.name === 'enter') {
        const text = buf.trim();
        if (!text) return;
        busy = true; draw();
        let r;
        try { r = await validate(text); } catch (e) { r = { ok: false, msg: e.message, fatal: true }; }
        busy = false;
        if (done) return;
        if (r.fatal) return finish({ quit: true, error: r.msg });
        if (r.ok) return finish({ text, result: r });
        if (r.keep) { msg = r.msg || ''; good = true; buf = ''; return draw(); }
        good = false;
        msg = r.msg || `"${text}" is not on the board`;
        buf = ''; shake = 6;
        out.write('\x07');
        return draw();
      }
      if (k.name === 'escape') return finish({ quit: true });
      if (k.name === 'backspace') buf = buf.slice(0, -1);
      else if (k.ctrl && k.name === 'u') buf = '';
      else if (k.ctrl && k.name === 'w') buf = buf.replace(/\S+\s*$/, '');
      else if (s && s.length === 1 && s >= ' ' && !k.ctrl && !k.meta && buf.length < 40) { buf += s; if (!good) msg = ''; }
      draw();
    };
    draw();
  });
}

export const LOGO = [
  '  ___  _   _ _____ _     ___ _____ ____  ',
  ' / _ \\| | | |_   _| |   |_ _| ____|  _ \\ ',
  '| | | | | | | | | | |    | ||  _| | |_) |',
  '| |_| | |_| | | | | |___ | || |___|  _ < ',
  ' \\___/ \\___/  |_| |_____|___|_____|_| \\_\\',
];
