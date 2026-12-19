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
const limited = (ip) => { const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); return n > 150; };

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
// Free-tier requests-per-minute budget per model. Background work (question factory, sweeps)
// may only use half, so live answer checks from players always have room.
const RPM = { 'openai/gpt-oss-120b': 10, 'openai/gpt-oss-20b': 30, 'qwen/qwen3.8-27b': 30 };
const calls = new Map();
let cooldownUntil = 0;
// Free tier also caps requests per DAY (100 per model). Background work gets at most 20 a day
// per model; the rest is kept for players' answer checks.
const RPD = Number(process.env.GROQ_RPD) || 100;
const BG_RPD = Number(process.env.GROQ_BG_RPD) || 20;
const dayCalls = new Map(); // model -> [{t, bg}]
const blockedUntil = new Map(); // model -> time a 429 says to wait until
function budget(model, background) {
  const now = Date.now();
  if ((blockedUntil.get(model) || 0) > now) return false;
  const list = (calls.get(model) || []).filter((t) => now - t < 60000);
  calls.set(model, list);
  const day = (dayCalls.get(model) || []).filter((c) => now - c.t < 86400000);
  dayCalls.set(model, day);
  if (background && now < cooldownUntil) return false;
  const cap = RPM[model] || (model.startsWith('kilo:') ? 20 : 10);
  if (list.length >= (background ? Math.floor(cap / 2) : cap)) return false;
  const kilo = model.startsWith('kilo:');
  if (day.length >= (kilo ? 3000 : RPD - 2)) return false;
  if (background && day.filter((c) => c.bg).length >= (kilo ? 400 : BG_RPD)) return false;
  list.push(now); day.push({ t: now, bg: background });
  return true;
}
function note429(model, text) {
  const m = /try again in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)?s?/.exec(text || '');
  const ms = m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 60000;
  blockedUntil.set(model, Date.now() + Math.max(ms, 30000));
}
function hit429(background) { if (!background) cooldownUntil = Date.now() + 60000; }
const MODELS = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'kilo:kilo-auto/free', 'kilo:nvidia/nemotron-3.5-super-vl:free'];
// models are tried in order; one out of quota is skipped instantly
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

// One place that talks to a model. "kilo:<id>" models go to Kilo's free gateway (no key needed),
// everything else to Groq. Kilo is the backup when Groq is out of quota or has no key.
const KILO_URL = process.env.KILO_URL || 'https://api.kilo.ai/api/openrouter/chat/completions';
const KILO = 'kilo:kilo-auto/free';
const KILO_SLOW = 'kilo:nvidia/nemotron-3.5-super-vl:free';
const KILO_GEN = 'kilo:upstage/solar-mini-4-5-free';
const isKilo = (m) => m.startsWith('kilo:');
const usable = (m) => isKilo(m) || !!GROQ;
function parseJSON(text) {
  try { const o = JSON.parse(text); if (o && typeof o === 'object') return o; } catch {}
  const t = String(text || '').replace(/```(json)?/g, '');
  const m = /\{[\s\S]*\}/.exec(t);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  // cut-off reply: salvage the fields we need
  const v = /"verdict"\s*:\s*"(yes|maybe|no)"/.exec(t);
  if (!v) throw new Error('no json');
  const r = /"rarity"\s*:\s*(\d)/.exec(t), n = /"name"\s*:\s*"([^"]+)"/.exec(t), w = /"why"\s*:\s*"([^"]+)"/.exec(t);
  return { verdict: v[1], rarity: r ? +r[1] : 2, name: n ? n[1] : undefined, why: w ? w[1] : '' };
}
async function llm(model, { sys, user, temperature = 0, maxTokens = 600, timeout = 6000, background = false, effort = null }) {
  if (!usable(model)) throw new Error('no key');
  if (!budget(model, background)) throw new Error('budget');
  const kilo = isKilo(model);
  const body = { model: kilo ? model.slice(5) : model, temperature, max_tokens: kilo ? Math.max(maxTokens, 4000) : maxTokens, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] };
  if (!kilo) { body.response_format = { type: 'json_object' }; if (effort) body.reasoning_effort = effort; }
  const r = await fetch(kilo ? KILO_URL : 'https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(kilo ? (background ? timeout * 2.5 : timeout + 9000) : timeout),
    headers: { 'content-type': 'application/json', ...(kilo ? {} : { authorization: `Bearer ${GROQ}` }) },
    body: JSON.stringify(body),
  });
  if (!r.ok) { const t = await r.text(); if (r.status === 429) { if (!background && !kilo) hit429(false); note429(model, t); } console.log('llm', model, r.status, t.slice(0, 160)); throw new Error(`model ${r.status}`); }
  const j = await r.json();
  try { return parseJSON(j.choices?.[0]?.message?.content); } catch (e) { console.log('llm', model, 'unparsable', j.choices?.[0]?.finish_reason); throw e; }
}
const askModel = (model, user, sys = JUDGE_SYS) => llm(model, { sys, user });

// ---- Wikipedia fast path: no AI call. Accepts an answer when Wikipedia has a page whose
// title matches it (typos allowed) and whose short description fits the question's topic.
const STOP = new Set('name a an the famous popular type types of kind some something that is are past present or and in on for you your from with who which one'.split(' '));
const TOPIC = {
  creature: ['fish', 'species', 'marine', 'shark', 'crab', 'whale', 'mollusc', 'octopus', 'animal', 'jellyfish'],
  animal: ['species', 'mammal', 'bird', 'fish', 'reptile', 'animal', 'insect', 'amphibian', 'breed'],
  singer: ['singer', 'musician', 'rapper', 'songwriter', 'band', 'vocalist'], rapper: ['rapper', 'hip hop', 'hip-hop'],
  city: ['city', 'town', 'capital', 'municipality', 'metropolis'], country: ['country', 'sovereign', 'nation'],
  show: ['television', 'series', 'sitcom', 'show'], tv: ['television', 'series'], movie: ['film'], film: ['film'],
  game: ['video game', 'game'], profession: ['occupation', 'profession', 'job', 'person who'], job: ['occupation', 'profession', 'job'],
  color: ['color', 'colour', 'shade', 'hue'], fruit: ['fruit', 'berry', 'citrus'], vegetable: ['vegetable'],
  dance: ['dance'], meme: ['meme', 'internet', 'viral', 'phenomenon'], car: ['automobile', 'car', 'automaker', 'manufacturer'],
  brand: ['brand', 'company', 'manufacturer', 'corporation'], youtuber: ['youtuber', 'youtube'], candy: ['candy', 'confection', 'chocolate', 'sweet', 'lollipop'],
  instrument: ['instrument'], seasoning: ['spice', 'seasoning', 'herb', 'condiment', 'blend'], spice: ['spice', 'herb', 'seasoning', 'condiment'],
  herb: ['herb', 'spice'], player: ['player', 'basketball', 'footballer', 'athlete', 'baseball', 'quarterback'], athlete: ['athlete', 'player', 'olympic', 'boxer', 'racing driver'],
  team: ['team', 'club', 'franchise'], superhero: ['superhero', 'character', 'comics'], hero: ['superhero', 'character'], villain: ['villain', 'character', 'supervillain'],
  character: ['character', 'fictional'], chain: ['restaurant', 'chain', 'fast food', 'company'], restaurant: ['restaurant', 'chain'], sport: ['sport', 'game'],
  breed: ['breed'], dog: ['dog'], cat: ['cat'], nba: ['basketball'], nfl: ['american football'], mlb: ['baseball'], nhl: ['ice hockey'], marvel: ['marvel'], dc: ['dc comics'], disney: ['disney'], pixar: ['pixar'], anime: ['anime', 'manga'], food: ['food', 'dish', 'cuisine'], dish: ['dish', 'food', 'cuisine'],
  drink: ['drink', 'beverage', 'soft drink', 'cocktail', 'soda'], artist: ['artist', 'painter', 'sculptor', 'singer', 'rapper', 'musician'], actor: ['actor', 'actress'],
  band: ['band', 'group'], song: ['song', 'single'], album: ['album'], book: ['novel', 'book'], author: ['author', 'writer', 'novelist'], anime: ['anime', 'manga'],
  topping: ['fruit', 'vegetable', 'cheese', 'meat', 'food', 'sausage', 'mushroom', 'spread', 'sauce'], app: ['app', 'application', 'software', 'service', 'platform'],
  website: ['website', 'platform', 'service'], pokemon: ['pokémon', 'pokemon'], wrestler: ['wrestler'], driver: ['racing driver', 'driver'], tree: ['tree', 'species'], flower: ['flower', 'plant', 'species'],
};
// Each topic word of the prompt is a group of acceptable description words. "NBA player" needs
// both groups (basketball AND player); "spice or seasoning" needs either.
function topicGroups(prompt) {
  const words = normWord(prompt).split(' ').filter((w) => w && !STOP.has(w));
  const groups = [];
  for (const w of words) {
    const sg = w.replace(/ies$/, 'y').replace(/(?<!s)s$/, '');
    const g = TOPIC[sg] || TOPIC[w];
    if (g) groups.push([...new Set([...g, sg])]);
  }
  if (!groups.length) groups.push(words.filter((w) => w.length >= 3));
  return { groups, any: / or /i.test(prompt) };
}
const skeleton = (s) => s.replace(/[aeiouy ]/g, '').replace(/(.)\1+/g, '$1');
function titleClose(t, a) {
  if (t === a) return true;
  if (lev(t, a) <= Math.max(1, Math.floor(a.length / 5))) return true;
  if (a.length >= 4 && t.startsWith(a) && t.length - a.length <= 3) return true; // rickroll -> rickrolling
  if (a.length >= 4 && (t.endsWith(' ' + a) || t.startsWith(a + ' '))) return true; // corgi -> welsh corgi
  const st = skeleton(t), sa = skeleton(a); // sound-alike: billy eyelash -> billie eilish, giraf -> giraffe
  return sa.length >= 3 && st === sa && lev(t, a) <= Math.max(2, Math.floor(a.length / 3));
}
const normWord = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
async function wikiFast(prompt, answer) {
  try {
    const u = `https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=4&gsrsearch=${encodeURIComponent(answer)}&prop=description|pageviews&pvipdays=30`;
    const j = await (await fetch(u, { headers: UA, signal: AbortSignal.timeout(2500) })).json();
    const pages = Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index);
    const { groups, any } = topicGroups(prompt);
    const a = normWord(answer).replace(/^the /, '');
    for (const pg of pages) {
      const t = normWord(pg.title).replace(/^the /, '');
      if (!titleClose(t, a)) continue;
      const desc = normWord(pg.description || '');
      if (!desc || /same term|disambiguation|^list of/.test(desc)) continue;
      const hit = (g) => g.some((k) => new RegExp(`\\b${k}`).test(desc));
      if (!(any ? groups.some(hit) : groups.every(hit))) continue;
      const views = Object.values(pg.pageviews || {}).reduce((x, y) => x + (y || 0), 0);
      const tier = views > 250000 ? 1 : views > 60000 ? 2 : views > 15000 ? 3 : views > 3000 ? 4 : 5;
      return { valid: true, tier, name: pg.title.replace(/ \(.*\)$/, ''), why: String(pg.description).slice(0, 60), via: 'wiki' };
    }
  } catch {}
  return null;
}

const inflight = new Map();
async function judge(prompt, answer) {
  const key = `v2|${prompt.toLowerCase()}|${answer}`;
  if (verdicts[key]) return { ...verdicts[key], cached: true };
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const fast = await wikiFast(prompt, answer);
    if (fast) { verdicts[key] = fast; verdictsDirty = true; return fast; }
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
          for (const m2 of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'kilo:nvidia/nemotron-3.5-super-vl:free', 'kilo:kilo-auto/free']) {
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

// ---------------------------------------------------------------- AI question factory
// Keeps generating fresh "Name a ___" questions with tiered answers and stores them, so the
// pool grows every hour. Players fetch a handful each game.
const AIQ_FILE = path.join(DATA_DIR, 'aiq.json');
let aiq = [];
try { aiq = JSON.parse(fs.readFileSync(AIQ_FILE, 'utf8')); } catch {}
const aiqKeys = new Set(aiq.map((q) => q.prompt.toLowerCase()));
const THEMES = ['TikTok and internet culture', 'memes', 'video games', 'Nintendo', 'Pokémon', 'Marvel and DC', 'Star Wars', 'Disney and Pixar', 'anime', 'cartoons', 'Netflix shows', 'reality TV', 'sitcoms', '2000s nostalgia', '90s nostalgia', 'rappers and hip hop', 'pop stars', 'rock bands', 'K-pop', 'country music', 'movies', 'horror movies', 'NBA', 'NFL', 'soccer', 'MLB', 'Olympics', 'WWE', 'fast food', 'snacks and candy', 'drinks and soda', 'breakfast', 'desserts', 'cooking and kitchen', 'grocery store', 'cars and car brands', 'fashion and clothing brands', 'sneakers', 'makeup and beauty', 'tech and gadgets', 'apps and websites', 'YouTubers and streamers', 'celebrities', 'school life', 'jobs', 'household items', 'holidays', 'Christmas', 'Halloween', 'sports equipment', 'board games and toys', 'animals', 'pets', 'ocean life', 'bugs', 'dinosaurs', 'space', 'weather', 'body and health', 'US states and cities', 'countries', 'landmarks and travel', 'languages', 'history', 'mythology', 'superpowers and fantasy', 'Harry Potter', 'Minecraft', 'Fortnite', 'Roblox', 'emoji', 'slang', 'things that are a color', 'things at a party', 'things in a backpack', 'things at the beach', 'things in a bathroom', 'gym and fitness', 'music instruments', 'dance', 'art', 'books', 'money and shopping'];
const SPORTS = ['NBA', 'NFL', 'soccer and the Premier League', 'MLB', 'NHL', 'college football', 'March Madness and college basketball', 'tennis', 'golf', 'Formula 1 and NASCAR', 'UFC and boxing', 'WWE', 'Olympics', 'World Cup', 'sports video games like 2K FIFA and Madden', 'sports equipment', 'sports teams and mascots', 'famous athletes', 'sports nicknames and slang', 'skateboarding and extreme sports', 'sneakers and athlete shoes', 'sports moments and records'];
const SPORT_SET = new Set(SPORTS);
const SPORTY = /\b(nba|nfl|mlb|nhl|soccer|football|basketball|baseball|hockey|sport|athlete|olympic|team|player|tennis|golf|boxing|ufc|wwe|wrestl|f1|nascar)/i;
THEMES.push(...SPORTS.filter((t) => !THEMES.includes(t)));
const GEN_SYS = `You write questions for a party game. Each question is "Name a ___" (or "Name something ___") that anyone aged 13-30 could answer, with MANY valid answers. Players score more for rarer valid answers.
For each question give the answers split into exactly 6 tiers by how many players would say them: tier 1 the 3-6 most obvious answers, tier 2 next 5-8, tier 3 next 6-10, tier 4 next 8-12, tier 5 next 8-15 rare-but-recognisable answers, tier 6 deep cuts (8-20). Only real, verifiable answers. 45+ answers per question. Short answers (1-4 words), no commas inside an answer; give alternate spellings or nicknames with "|" (e.g. "lebron james|lebron").
Avoid questions that need spelling or letter tricks, and avoid specialist trivia most people can't answer (e.g. Olympic mascots, obscure records). Mainstream, fun, varied: the tier 1 answers must be things almost everyone knows.
Reply ONLY with JSON: {"questions":[{"category":"one word theme","prompt":"Name a ...","tiers":[["a","b"],["..."],["..."],["..."],["..."],["..."]]}]}`;
const tidy = (a) => String(a).toLowerCase().replace(/[,/]/g, ' ').replace(/[^\w '&.|-]/g, '').replace(/\s+/g, ' ').trim();
// For questions about named things (movies, songs, players...), drop rarer answers with no
// Wikipedia page: that removes invented titles. Real answers missing here still pass the judge.
const NAMED = /\b(movie|film|show|series|song|album|band|singer|rapper|artist|player|athlete|team|game|character|book|novel|author|actor|actress|youtuber|streamer|celebrity|brand|company|city|cities|anime|cartoon|villain|hero|superhero|painting|sculpture|meme|poem|rapper|musician|pokemon|car)/i;
async function wikiExists(names) {
  const found = new Set();
  const variants = (a) => { const t = a.split('|')[0]; const title = t.replace(/\b\w/g, (c) => c.toUpperCase()); const sent = t[0].toUpperCase() + t.slice(1); return [...new Set([title, sent])]; };
  for (let i = 0; i < names.length; i += 20) {
    const chunk = names.slice(i, i + 20);
    const titles = chunk.flatMap(variants);
    try {
      const u = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`;
      const j = await (await fetch(u, { headers: UA, signal: AbortSignal.timeout(5000) })).json();
      const ok = new Set();
      for (const pg of Object.values(j.query?.pages || {})) if (!('missing' in pg)) ok.add(pg.title.toLowerCase());
      for (const n of j.query?.normalized || []) if (ok.has(n.to.toLowerCase())) ok.add(n.from.toLowerCase());
      for (const r of j.query?.redirects || []) if (ok.has(r.to.toLowerCase())) ok.add(r.from.toLowerCase());
      for (const a of chunk) if (variants(a).some((v) => ok.has(v.toLowerCase()))) found.add(a);
    } catch { chunk.forEach((a) => found.add(a)); }
  }
  return found;
}
// Quality gate: a second model scores each question; only easy-to-answer, fun ones are kept.
const GATE_SYS = `Rate party-game questions. For each, score 1-10: could a typical 16-25 year old name 3 valid answers within 10 seconds, and is it fun? 10 = "Name an NBA team", 2 = "Name an Olympic mascot" or anything needing specialist knowledge, oddly specific wording or unclear answers. Reply ONLY JSON: {"scores":[n,...]} in the same order.`;
async function gate(prompts) {
  for (const model of ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', KILO_SLOW, KILO]) {
    try {
      const sc = (await llm(model, { sys: GATE_SYS, user: prompts.map((p, i) => `${i + 1}. ${p}`).join('\n'), maxTokens: 1500, timeout: 30000, background: true, effort: 'low' })).scores;
      if (Array.isArray(sc) && sc.length === prompts.length) return sc.map(Number);
    } catch {}
  }
  return null;
}
// Re-check questions made before the gate existed, a few at a time.
async function sweep() {
  const todo = aiq.filter((q) => q.score == null).slice(0, 12);
  if (!todo.length) return;
  const sc = await gate(todo.map((q) => q.prompt));
  if (!sc) return;
  todo.forEach((q, i) => { q.score = sc[i]; });
  const before = aiq.length;
  aiq = aiq.filter((q) => q.score == null || q.score >= 7);
  if (aiq.length !== before || todo.length) fs.writeFile(AIQ_FILE, JSON.stringify(aiq), () => {});
}
if (!process.env.NO_FACTORY) setInterval(sweep, 120000).unref();

let genTurn = 0;
async function generateBatch() {
  if (aiq.length >= 20000) return;
  const sportsCount = aiq.filter((q) => q.sport).length;
  const pool = sportsCount < 400 && Math.random() < 0.5 ? SPORTS : THEMES;
  const theme = pool[Math.floor(Math.random() * pool.length)];
  const avoid = aiq.filter((q) => q.theme === theme).map((q) => q.prompt).slice(-40);
  const user = `Theme: ${theme}. Write 4 new questions.${avoid.length ? ' Do not repeat these:\n' + avoid.join('\n') : ''}`;
  genTurn++;
  for (const model of genTurn % 2 ? ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', KILO_GEN, KILO] : ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', KILO_GEN, KILO]) {
    try {
      // free Kilo models are slow on long replies: ask them for one question at a time
      const out = await llm(model, { sys: GEN_SYS, user: isKilo(model) ? user.replace('Write 4 new questions', 'Write 1 new question') : user, temperature: 0.9, maxTokens: isKilo(model) ? 2500 : 8000, timeout: 60000, background: true, effort: 'low' });
      let added = 0;
      const cands = [];
      for (const q of out.questions || []) {
        const prompt = String(q.prompt || '').trim().replace(/\?$/, '');
        if (!/^name /i.test(prompt) || prompt.length > 90 || aiqKeys.has(prompt.toLowerCase())) continue;
        if (!Array.isArray(q.tiers) || q.tiers.length !== 6) continue;
        const seen = new Set();
        const tiers = q.tiers.map((t) => (Array.isArray(t) ? t : []).map(tidy).filter((a) => { const k = a.split('|')[0]; if (!k || k.length > 40 || seen.has(k)) return false; seen.add(k); return true; }));
        if (NAMED.test(prompt)) {
          const rare = [...tiers[3], ...tiers[4], ...tiers[5]];
          const ok = await wikiExists(rare);
          for (const k of [3, 4, 5]) tiers[k] = tiers[k].filter((a) => ok.has(a));
        }
        if (tiers.some((t) => t.length < 2) || tiers.flat().length < 30) { console.log('gen drop', model, prompt, tiers.map((t) => t.length).join('/')); continue; }
        cands.push({ id: `ai${Date.now().toString(36)}${added}`, theme, sport: SPORT_SET.has(theme), category: tidy(q.category || theme).split(' ')[0] || 'misc', prompt, spec: tiers.map((t) => t.join(', ')).join(' / '), at: Date.now() });
        added++;
      }
      const sc = cands.length ? await gate(cands.map((c) => c.prompt)) : null;
      if (cands.length) console.log('gen gate', model, JSON.stringify(sc), cands.map((c) => c.prompt).join(' | '));
      added = 0;
      cands.forEach((c, i) => { if (sc && sc[i] >= 7) { c.score = sc[i]; aiq.push(c); aiqKeys.add(c.prompt.toLowerCase()); added++; } });
      if (added) fs.writeFile(AIQ_FILE, JSON.stringify(aiq), () => {});
      return added;
    } catch (e) { if (e.message !== 'no key') console.log('gen error', model, e.message); }
  }
}
if (!process.env.NO_FACTORY) { setTimeout(generateBatch, 3000); setInterval(generateBatch, 300000).unref(); }
export { generateBatch };

// ---------------------------------------------------------------- real-player rarity
// Every accepted answer from every mode is counted. Once a question has enough plays, tiers
// come from what real players actually say, not from a guess.
const PLAYS_FILE = path.join(DATA_DIR, 'plays.json');
let plays = {};
try { plays = JSON.parse(fs.readFileSync(PLAYS_FILE, 'utf8')); } catch {}
let playsDirty = false;
setInterval(() => { if (playsDirty) { playsDirty = false; fs.writeFile(PLAYS_FILE, JSON.stringify(plays), () => {}); } }, 10000).unref();
const LEARN_MIN = 15;
const shareTier = (f) => (f >= 0.2 ? 0 : f >= 0.1 ? 1 : f >= 0.05 ? 2 : f >= 0.02 ? 3 : f >= 0.008 ? 4 : 5);
function learned(prompt) {
  const e = plays[prompt.toLowerCase()];
  if (!e || e.n < LEARN_MIN) return null;
  const tiers = {};
  for (const [a, c] of Object.entries(e.a)) tiers[a] = shareTier(c / e.n);
  return { n: e.n, tiers };
}

const clean = (s, n) => String(s ?? '').toLowerCase().replace(/[^\w '&.-]/g, '').trim().slice(0, n);

function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const url = new URL(req.url, 'http://x');
  // Short install links: no npm or Node needed, the installer brings its own.
  if (url.pathname === '/install' || url.pathname === '/install.sh') { res.writeHead(302, { location: 'https://raw.githubusercontent.com/Clujkeebs/outlier/main/install.sh' }); return res.end(); }
  if (url.pathname === '/win' || url.pathname === '/install.ps1') { res.writeHead(302, { location: 'https://raw.githubusercontent.com/Clujkeebs/outlier/main/install.ps1' }); return res.end(); }
  if (url.pathname === '/' || url.pathname === '/health') {
    const now = Date.now();
    const ai = Object.fromEntries([...Object.keys(RPM), KILO, KILO_SLOW, KILO_GEN].map((m) => [m, { today: (dayCalls.get(m) || []).filter((c) => now - c.t < 86400000).length, blockedMin: Math.max(0, Math.round(((blockedUntil.get(m) || 0) - now) / 60000)) }]));
    return send(res, 200, { ok: true, game: 'outlier', questions: aiq.length, judged: Object.keys(verdicts).length, ai });
  }
  if (limited(ip)) return send(res, 429, { error: 'slow down' });
  const m = url.pathname.match(/^\/api\/daily\/(\d{4}-\d{2}-\d{2})$/);
  if (m && req.method === 'GET') {
    if (!isDate(m[1])) return send(res, 400, { error: 'bad date' });
    return send(res, 200, board(load(m[1]), clean(url.searchParams.get('id'), 40)));
  }
  if (url.pathname === '/api/rarity' && req.method === 'GET') {
    const out = {};
    for (const p of url.searchParams.getAll('p').slice(0, 10)) { const l = learned(p); if (l) out[p] = l; }
    return send(res, 200, out);
  }
  if (url.pathname === '/api/play' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      let d;
      try { d = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
      const prompt = String(d.prompt ?? '').slice(0, 120).trim().toLowerCase();
      const answer = clean(d.answer, 40);
      if (!prompt || !answer) return send(res, 400, { error: 'bad entry' });
      const e = (plays[prompt] ||= { n: 0, a: {} });
      e.n++; e.a[answer] = (e.a[answer] || 0) + 1; playsDirty = true;
      const said = e.a[answer];
      send(res, 200, { n: e.n, said, pct: Math.round((1000 * said) / e.n) / 10, tier: e.n >= LEARN_MIN ? shareTier(said / e.n) : null });
    });
    return;
  }
  if (url.pathname === '/api/fresh' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2_000_000) req.destroy(); });
    req.on('end', () => {
      let d;
      try { d = JSON.parse(body || '{}'); } catch { return send(res, 400, { error: 'bad json' }); }
      const n = Math.max(1, Math.min(20, Number(d.n) || 7));
      const skip = new Set([...(Array.isArray(d.skip) ? d.skip : []), ...(Array.isArray(d.seen) ? d.seen : [])].slice(0, 60000).map(String));
      const sportOnly = d.theme === 'sports';
      const pool = aiq.filter((q) => !skip.has(q.id) && !skip.has(q.prompt.toLowerCase()) && (q.score == null || q.score >= 7) && (!sportOnly || q.sport || SPORTY.test(q.prompt)));
      const pick = [];
      while (pick.length < n && pool.length) pick.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      send(res, 200, { total: aiq.length, unseen: pool.length + pick.length, questions: pick.map(({ id, category, prompt, spec }) => ({ id, category, prompt, spec })) });
    });
    return;
  }
  if (url.pathname === '/api/fresh' && req.method === 'GET') {
    const n = Math.max(1, Math.min(20, Number(url.searchParams.get('n')) || 7));
    const skip = new Set(String(url.searchParams.get('skip') || '').split(',').slice(0, 2000));
    const sportOnly = url.searchParams.get('theme') === 'sports';
    const pool = aiq.filter((q) => !skip.has(q.id) && (q.score == null || q.score >= 7) && (!sportOnly || q.sport || SPORTY.test(q.prompt)));
    const pick = [];
    while (pick.length < n && pool.length) pick.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    return send(res, 200, { total: aiq.length, sports: aiq.filter((q) => q.sport).length, questions: pick.map(({ id, category, prompt, spec }) => ({ id, category, prompt, spec })) });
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
