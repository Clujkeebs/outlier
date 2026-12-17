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

export function paint(lines) {
  const h = rows();
  const body = lines.slice(0, h - 1);
  out.write('\x1b[H' + body.map((l) => l + R + '\x1b[K').join('\n') + '\n\x1b[J');
}
export function clear() { out.write('\x1b[2J\x1b[H'); }

export function box(lines, w, color = null) {
  const c = (s) => (color == null ? accent(s) : col(color, s));
  const inner = w - 2;
  return [
    c('╭' + '─'.repeat(inner) + '╮'),
    ...lines.map((l) => c('│') + padEnd(' ' + l, inner) + c('│')),
    c('╰' + '─'.repeat(inner) + '╯'),
  ];
}

export function bar(frac, w, on = '█', off = '░') {
  const n = Math.max(0, Math.min(w, Math.round(frac * w)));
  return on.repeat(n) + off.repeat(w - n);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
export async function select(top, items, { footer = 'arrows/jk move · enter select · esc back', start = 0 } = {}) {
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
    paint([...top(), ...frame(menu), '', ...frame([dim(footer)])]);
    const { s, k } = await nextKey();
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
export function timedInput({ render, deadline, validate }) {
  return new Promise((resolve) => {
    let buf = '';
    let msg = '';
    let busy = false;
    let shake = 0;
    let done = false;
    const draw = () => paint(render({ buf, msg, left: Math.max(0, deadline - Date.now()), busy, shake }));
    const finish = (r) => { if (done) return; done = true; clearInterval(tick); handler = null; resolve(r); };
    const tick = setInterval(() => {
      if (shake > 0) shake--;
      if (Date.now() >= deadline && !busy) finish({ timedOut: true });
      else draw();
    }, 80);
    handler = async (s, k) => {
      if (done || busy) return;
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
        msg = r.msg || `"${text}" is not on the board`;
        buf = ''; shake = 6;
        out.write('\x07');
        return draw();
      }
      if (k.name === 'escape') return finish({ quit: true });
      if (k.name === 'backspace') buf = buf.slice(0, -1);
      else if (k.ctrl && k.name === 'u') buf = '';
      else if (k.ctrl && k.name === 'w') buf = buf.replace(/\S+\s*$/, '');
      else if (s && s.length === 1 && s >= ' ' && !k.ctrl && !k.meta && buf.length < 40) { buf += s; msg = ''; }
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
