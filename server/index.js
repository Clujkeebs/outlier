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

// ---------------------------------------------------------------- AI judge
// Answers missing from the built-in lists get checked here: a Wikipedia search grounds the
// check (so real but obscure things pass), then a small free model decides fit and rarity.
// Verdicts are cached forever, so each (question, answer) pair costs one model call total.
const GROQ = process.env.GROQ_API_KEY;
const MODELS = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'];
const JUDGE_FILE = path.join(DATA_DIR, 'judge.json');
let verdicts = {};
try { verdicts = JSON.parse(fs.readFileSync(JUDGE_FILE, 'utf8')); } catch {}
let verdictsDirty = false;
setInterval(() => { if (verdictsDirty) { verdictsDirty = false; try { fs.writeFileSync(JUDGE_FILE, JSON.stringify(verdicts)); } catch {} } }, 5000).unref();

const UA = { 'user-agent': 'OutlierGame/1.0 (https://github.com/Clujkeebs/outlier)' };
async function wikiContext(q) {
  try {
    const u = `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&srprop=snippet&format=json&srsearch=${encodeURIComponent(q)}`;
    const j = await (await fetch(u, { headers: UA, signal: AbortSignal.timeout(2500) })).json();
    return (j.query?.search || []).map((h) => `${h.title}: ${h.snippet.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&')}`);
  } catch { return []; }
}

const JUDGE_SYS = `You are the generous judge of a party game where players name RARE, NICHE answers to prompts like "Name a famous artist". Obscure-but-real answers are the point and must be accepted.
verdict "yes": it fits the prompt in everyday speech. Count brands, products, blends, slang, nicknames, and fictional things where people would say them (a portal is a mode of transportation; Spike is a seasoning; Nutella is a pizza topping; rainbow is a color). Misspellings and sound-alikes of a valid answer count ("brake dancing" = breakdancing, "lamb chops" is meat, a cut counts as a type of meat). When in doubt, say yes: wrongly rejecting a real answer is much worse than accepting a stretch. Use the Wikipedia results: if they show a real thing with this name that fits, say yes.
verdict "maybe": could plausibly be a real niche thing that fits but you can't confirm it.
verdict "no": ONLY when it clearly does not fit: gibberish, wrong kind of thing ("car" for a fruit), a private person ("my uncle steve"), an insult, or obviously made up.
rarity, how few players would think of it: 0 everyone says it ... 5 deep cut.
Reply ONLY with JSON: {"verdict":"yes"|"maybe"|"no","rarity":0-5,"name":"correctly spelled answer","why":"max 6 words"}`;

const APPEAL_SYS = `A party game judge rejected a player's answer. You hear the appeal. Players get credit for real things, internet culture (memes, viral moments, parody nicknames like "Melon Musk", TikTok trends, slang), brands, misspellings and loose-but-fair readings of the prompt. Overturn the rejection if a meaningful group of people would recognise the answer as fitting the prompt, even if it is niche or not on Wikipedia. Uphold it only for gibberish, the wrong kind of thing, private people, or obvious inventions.
Reply ONLY with JSON: {"verdict":"yes"|"no","rarity":0-5,"name":"correctly spelled answer","why":"max 6 words"}`;

async function askModel(model, user, sys = JUDGE_SYS) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(6000),
    headers: { authorization: `Bearer ${GROQ}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 600, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }),
  });
  if (!r.ok) throw new Error(`model ${r.status}`);
  const j = await r.json();
  return JSON.parse(j.choices[0].message.content);
}

const inflight = new Map();
async function judge(prompt, answer) {
  const key = `v2|${prompt.toLowerCase()}|${answer}`;
  if (verdicts[key]) return { ...verdicts[key], cached: true };
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    if (!GROQ) return null;
    const topic = prompt.replace(/^name (a|an|the|some)?\s*/i, '').replace(/\b(famous|popular|well[- ]known|type of|kind of)\b/gi, '').trim();
    const [a, b] = await Promise.all([wikiContext(`${answer} ${topic}`), wikiContext(answer)]);
    const wiki = [...new Set([...a, ...b])].slice(0, 5);
    const user = `Prompt: ${prompt}\nAnswer: ${answer}\nWikipedia search results for the answer (may be unrelated):\n${wiki.map((w) => '- ' + w.slice(0, 220)).join('\n') || '- none'}`;
    for (const model of MODELS) {
      try {
        const v = await askModel(model, user);
        if (!['yes', 'maybe', 'no'].includes(v.verdict)) continue;
        if (v.verdict === 'no') {
          // appeal: a second, bigger model gets the final say on every rejection
          for (const m2 of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']) {
            try { const a = await askModel(m2, user, APPEAL_SYS); if (a.verdict === 'yes') { Object.assign(v, a); } if (['yes', 'no'].includes(a.verdict)) break; } catch {}
          }
        }
        const out = { valid: v.verdict !== 'no', tier: Math.max(0, Math.min(5, Math.round(Number(v.rarity) || 0))), name: String(v.name || answer).slice(0, 40), why: String(v.why || '').slice(0, 60) };
        verdicts[key] = out; verdictsDirty = true;
        return out;
      } catch {}
    }
    return null;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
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
  if (url.pathname === '/api/judge' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', async () => {
      let d;
      try { d = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
      const prompt = String(d.prompt ?? '').slice(0, 120).trim();
      const answer = clean(d.answer, 40);
      if (!prompt || answer.length < 2) return send(res, 400, { error: 'bad entry' });
      const v = await judge(prompt, answer);
      if (!v) return send(res, 503, { error: 'judge unavailable' });
      send(res, 200, v);
    });
    return;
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
