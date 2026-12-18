// Outlier daily server: world leaderboard and real answer stats for the Daily Launch.
// Zero dependencies. Run: node server/index.js  (PORT, DATA_DIR env vars)
// Stores per day: each player's score and the answers given to each of the 7 questions.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT) || 8787;
const DATA_DIR = process.env.DATA_DIR || (fs.existsSync('/data') ? '/data' : path.join(process.cwd(), 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

const days = new Map(); // date -> { players: { id: entry }, counts: [ {answer: n} x7 ] }
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
function load(date) {
  if (days.has(date)) return days.get(date);
  let day = { players: {}, counts: Array.from({ length: 7 }, () => ({})) };
  try { day = JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${date}.json`), 'utf8')); } catch {}
  days.set(date, day);
  if (days.size > 10) days.delete(days.keys().next().value);
  return day;
}
const dirty = new Set();
setInterval(() => { for (const d of dirty) { try { fs.writeFileSync(path.join(DATA_DIR, `${d}.json`), JSON.stringify(days.get(d))); } catch {} } dirty.clear(); }, 5000).unref();

// Dates near the server's own clock only (time zones span about ±14h).
function dateOk(date) {
  if (!isDate(date)) return false;
  const diff = Math.abs(Date.parse(date + 'T12:00:00Z') - Date.now());
  return diff < 40 * 3600 * 1000;
}

const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
const limited = (ip) => { const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); return n > 40; };

function board(day, id) {
  const all = Object.values(day.players).sort((a, b) => b.score - a.score || a.at - b.at);
  const me = id ? day.players[id] : null;
  const total = all.length;
  return {
    players: total,
    rank: me ? all.indexOf(me) + 1 : null,
    top: all.slice(0, 15).map((p) => ({ name: p.name, score: p.score, tiers: p.tiers, me: p === me })),
    questions: day.counts.map((c, i) => {
      const said = Object.values(c).reduce((a, b) => a + b, 0);
      const mine = me?.answers?.[i] ?? null;
      return {
        answered: said,
        mine,
        minePct: mine && said ? Math.round((1000 * (c[mine] || 0)) / said) / 10 : null,
        top: Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a, n]) => ({ answer: a, pct: Math.round((1000 * n) / said) / 10 })),
      };
    }),
  };
}

const clean = (s, n) => String(s ?? '').toLowerCase().replace(/[^\w '&.-]/g, '').trim().slice(0, n);

function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/health') return send(res, 200, { ok: true, game: 'outlier' });
  if (limited(ip)) return send(res, 429, { error: 'slow down' });
  const m = url.pathname.match(/^\/api\/daily\/(\d{4}-\d{2}-\d{2})$/);
  if (m && req.method === 'GET') {
    if (!isDate(m[1])) return send(res, 400, { error: 'bad date' });
    return send(res, 200, board(load(m[1]), clean(url.searchParams.get('id'), 40)));
  }
  if (url.pathname === '/api/daily' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let d;
      try { d = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
      if (!dateOk(d.date)) return send(res, 400, { error: 'that daily is closed' });
      const id = clean(d.id, 40);
      const name = String(d.name ?? '').replace(/[^\w .-]/g, '').trim().slice(0, 14) || 'pilot';
      const tiers = Array.isArray(d.tiers) ? d.tiers.slice(0, 7).map((t) => (Number.isInteger(t) && t >= -1 && t <= 5 ? t : -1)) : [];
      const answers = Array.isArray(d.answers) ? d.answers.slice(0, 7).map((a) => (a ? clean(a, 40) : null)) : [];
      const score = Math.max(0, Math.min(1000, Math.round(Number(d.score) || 0)));
      if (id.length < 8 || tiers.length !== 7) return send(res, 400, { error: 'bad entry' });
      const day = load(d.date);
      if (!day.players[id]) { // first launch of the day counts; replays don't
        day.players[id] = { name, score, tiers, answers, at: Date.now() };
        answers.forEach((a, i) => { if (a) day.counts[i][a] = (day.counts[i][a] || 0) + 1; });
        dirty.add(d.date);
      }
      send(res, 200, board(day, id));
    });
    return;
  }
  send(res, 404, { error: 'not found' });
});
server.listen(PORT, () => console.log(`outlier daily server on :${PORT}, data in ${DATA_DIR}`));
