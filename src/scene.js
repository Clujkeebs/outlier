// The launch scene: a sky that fades from blue to deep space, with clouds, the moon,
// a ringed planet and a galaxy, plus exhaust trails, confetti and floating score text.
import { TIERS } from './game.js';
import { rgb, rgbBg, mix, R, B, fg, gradient, PALETTES } from './ui.js';

export const AREA_W = 32;

const SKY = [
  [0, [125, 185, 255]],
  [0.22, [70, 120, 220]],
  [0.42, [24, 46, 120]],
  [0.62, [10, 14, 50]],
  [0.82, [6, 4, 24]],
  [1, [18, 2, 34]],
];
function skyAt(a) {
  for (let i = 1; i < SKY.length; i++) {
    if (a <= SKY[i][0]) return mix(SKY[i - 1][1], SKY[i][1], (a - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0]));
  }
  return SKY[SKY.length - 1][1];
}

export const TRAILS = {
  'trail:fire':    { chars: ['█', '▓', '▒', '░', '·'], color: (age) => mix([255, 240, 140], [200, 30, 20], age / 6) },
  'trail:smoke':   { chars: ['@', 'O', 'o', '°', '.'], color: (age) => mix([230, 230, 230], [90, 90, 100], age / 6) },
  'trail:plasma':  { chars: ['≈', '≈', '~', '-', '·'], color: (age) => mix([150, 255, 255], [40, 60, 255], age / 6) },
  'trail:bubbles': { chars: ['O', 'o', 'o', '°', '.'], color: (age) => mix([200, 240, 255], [80, 140, 255], age / 6) },
  'trail:sparkle': { chars: ['✦', '✧', '*', '+', '·'], color: (age) => mix([255, 255, 220], [255, 170, 40], age / 6) },
  'trail:matrix':  { chars: null, color: (age) => mix([200, 255, 200], [0, 90, 20], age / 6) },
  'trail:rainbow': { chars: ['█', '▓', '▒', '░', '·'], color: (age, id) => mix(RAINBOW[id % RAINBOW.length], [40, 20, 60], age / 8) },
  'trail:hearts':  { chars: ['♥', '♥', '♡', '·', '.'], color: (age) => mix([255, 120, 180], [140, 20, 60], age / 6) },
};
const RAINBOW = [[255, 60, 60], [255, 160, 40], [255, 240, 60], [60, 230, 90], [60, 180, 255], [150, 90, 255]];

// Static decorations by tier band: [art lines, x, color]
function decorations(bandRow) {
  return [
    { art: [' .-~~~-. ', '(  ~~   )', " '-...-' "], x: 0, y: bandRow(1) - 1, color: [245, 248, 255], drift: true },
    { art: ['.-~-.', "'-~-'"], x: 24, y: bandRow(1) + 1, color: [230, 238, 255], drift: true },
    { art: [' ▄▄▄ ', '█▓░▓█', ' ▀▀▀ '], x: 25, y: bandRow(3), color: [225, 222, 200] },
    { art: [' ▄██▄ ', '=████=', ' ▀██▀ '], x: 0, y: bandRow(4), color: [235, 140, 70], ring: [250, 215, 150] },
    { art: [' .:*:. ', '*:(@):*', " ':*:' "], x: 24, y: bandRow(5) - 1, color: [255, 110, 230], galaxy: true },
  ];
}

export class Scene {
  constructor({ H, ship, trail = 'trail:fire', star = [220, 220, 255] }) {
    this.H = H;
    this.ship = ship;
    this.trail = TRAILS[trail] || TRAILS['trail:fire'];
    this.particles = [];
    this.confetti = [];
    this.floaters = [];
    this.frame = 0;
    this.shipY = this.groundY();
    this.shake = 0;
    this.highlight = -1;
    this.smoke = false;
    this.pid = 0;
  }

  groundY() { return this.H - 4; }
  bandRow(t) { return this.H - 4 - Math.round((t * (this.H - 5)) / 5); }
  shipX() { const sw = Math.max(...this.ship.art.map((l) => l.length)); return Math.floor((AREA_W - sw) / 2) + this.shake; }

  emit() {
    const sw = Math.max(...this.ship.art.map((l) => l.length));
    const cx = this.shipX() + Math.floor(sw / 2);
    for (let k = 0; k < 2; k++) {
      this.particles.push({ x: cx + (k ? (this.frame % 3) - 1 : 0), y: Math.round(this.shipY) + this.ship.art.length + k * 0.5, age: 0, id: this.pid++, vx: (Math.random() - 0.5) * 0.6, vy: 0.25 + Math.random() * 0.3 });
    }
  }

  burst(n = 40) {
    const sw = Math.max(...this.ship.art.map((l) => l.length));
    const cx = this.shipX() + sw / 2;
    const cy = this.shipY + 1;
    const palette = [[255, 80, 200], [255, 220, 60], [80, 220, 255], [120, 255, 120], [255, 140, 60], [190, 120, 255]];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.6 + Math.random() * 1.6;
      this.confetti.push({ x: cx, y: cy, vx: Math.cos(a) * sp * 1.8, vy: Math.sin(a) * sp - 0.6, life: 14 + Math.random() * 10, ch: '*✦•▪+'[i % 5], color: palette[i % palette.length] });
    }
  }

  float(text, color) { this.floaters.push({ text, color, x: this.shipX() + 9, y: this.shipY + 1, life: 14 }); }

  step() {
    this.frame++;
    for (const p of this.particles) { p.age++; p.x += p.vx; p.y += p.vy; }
    this.particles = this.particles.filter((p) => p.age < 7 && p.y < this.H - 1);
    for (const c of this.confetti) { c.x += c.vx; c.y += c.vy; c.vy += 0.12; c.vx *= 0.94; c.life--; }
    this.confetti = this.confetti.filter((c) => c.life > 0 && c.y < this.H - 1 && c.y >= 0);
    for (const f of this.floaters) { f.y -= 0.35; f.life--; }
    this.floaters = this.floaters.filter((f) => f.life > 0);
  }

  render() {
    const H = this.H;
    const grid = Array.from({ length: H }, (_, row) => {
      const a = 1 - row / (H - 1);
      const bg = skyAt(a);
      return Array.from({ length: AREA_W }, (_, x) => {
        const h = (row * 31 + x * 17 + 7) % 61;
        let ch = ' ';
        let color = null;
        if (a > 0.35 && (h === 0 || h === 29)) {
          ch = (this.frame + x) % 9 === 0 ? '+' : h === 0 ? '.' : '·';
          color = mix([150, 150, 200], [255, 255, 255], a);
        }
        return { ch, color, bg, bold: false };
      });
    });
    const put = (x, y, ch, color, bold = false) => {
      x = Math.round(x); y = Math.round(y);
      if (y < 0 || y >= H || x < 0 || x >= AREA_W || ch === ' ') return;
      grid[y][x].ch = ch; grid[y][x].color = color; grid[y][x].bold = bold;
    };
    // ground
    for (let x = 0; x < AREA_W; x++) {
      grid[H - 1][x] = { ch: x % 7 === 3 ? '▲' : '▀', color: [70, 150, 80], bg: [24, 58, 32], bold: false };
    }
    const padX = this.shipX() - 3;
    ['╔╦╗'].forEach(() => { put(padX, H - 2, '╠', [150, 150, 160]); put(padX, H - 3, '║', [150, 150, 160]); put(padX, H - 4, '╦', [150, 150, 160]); });
    // decorations
    for (const d of decorations((t) => this.bandRow(t))) {
      const drift = d.drift ? Math.floor(this.frame / 6) % 3 : 0;
      d.art.forEach((line, dy) => [...line].forEach((ch, dx) => {
        if (ch === ' ') return;
        let color = d.color;
        if (d.ring && (ch === '=')) color = d.ring;
        if (d.galaxy) color = mix([255, 110, 230], [110, 170, 255], ((dx + this.frame) % 7) / 6);
        put(d.x + dx + drift, d.y + dy, ch, color, ch === '@');
      }));
    }
    // trail
    for (const p of this.particles) {
      const t = this.trail;
      const ch = t.chars ? t.chars[Math.min(t.chars.length - 1, p.age)] : String.fromCharCode(0x30a0 + ((p.id * 7) % 90));
      put(p.x, p.y, ch, t.color(p.age, p.id));
    }
    // smoke for aborted launches
    if (this.smoke) {
      const sx = this.shipX();
      for (let k = 0; k < 9; k++) put(sx - 1 + k, Math.round(this.shipY) - 1 - ((k + this.frame) % 2), (k + this.frame) % 3 ? '░' : '▒', [150, 150, 150]);
    }
    // ship
    const shipColor = this.ship.rgb || [245, 245, 255];
    this.ship.art.forEach((line, dy) => [...line].forEach((ch, dx) => put(this.shipX() + dx, this.shipY + dy, ch, shipColor, true)));
    // confetti & floaters
    for (const c of this.confetti) put(c.x, c.y, c.ch, c.color, true);
    for (const f of this.floaters) [...f.text].forEach((ch, k) => put(f.x + k, f.y, ch, f.color, true));

    const lines = grid.map((row) => row.map((c) => rgbBg(c.bg) + (c.color ? rgb(c.color) : '') + (c.bold ? B : '') + c.ch + (c.bold ? '\x1b[22m' : '')).join('') + R);
    // labels
    return lines.map((line, row) => {
      let label = '';
      for (let t = 0; t < TIERS.length; t++) {
        if (row === this.bandRow(t) + 1) {
          const hit = t === this.highlight;
          label = hit
            ? `\x1b[48;5;${TIERS[t].color}m\x1b[38;5;16m${B} ◀ ${TIERS[t].name.toUpperCase()} ${R}` + fg(TIERS[t].color) + ` +${TIERS[t].points}` + R
            : fg(TIERS[t].color) + '─ ' + TIERS[t].name + R + fg(240) + ` ${TIERS[t].points}` + R;
        }
      }
      if (row === H - 1) label = fg(240) + 'ground control' + R;
      return line + '  ' + label;
    });
  }
}

// ---------------------------------------------------------------- crate art
export const CRATE = [
  '┌───────────────┐',
  '│ ░▒▓ SUPPLY ▓▒░ │',
  '│ ═══  ✦✦✦  ═══ │',
  '│ ░▒▓ CRATE  ▓▒░ │',
  '└───────────────┘',
];
export function crateFrame(shake = 0, open = 0, glow = [255, 200, 60]) {
  const pad = ' '.repeat(Math.max(0, 6 + shake));
  const lid = open ? ' '.repeat(open) : '';
  const rays = open
    ? [gradient('  \\  |  /  \\  |  /', [glow, [255, 255, 255], glow]), '']
    : ['', ''];
  return [
    ...rays,
    pad + lid + rgb([200, 150, 80]) + CRATE[0] + R,
    pad + rgb([200, 150, 80]) + CRATE[1].replace('SUPPLY', gradient('SUPPLY', PALETTES.gold)) + R,
    pad + rgb([200, 150, 80]) + CRATE[2] + R,
    pad + rgb([200, 150, 80]) + CRATE[3].replace('CRATE', gradient('CRATE', PALETTES.gold)) + R,
    pad + rgb([200, 150, 80]) + CRATE[4] + R,
  ];
}
