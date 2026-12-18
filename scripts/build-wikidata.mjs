// Builds src/data/trivia.json.gz: generated "Name a ___" questions from Wikidata (CC0).
//
//   node scripts/build-wikidata.mjs                 full build (about an hour cold, a minute when cached)
//   node scripts/build-wikidata.mjs --sample        small slice of each dataset, prints questions, writes nothing
//   node scripts/build-wikidata.mjs --only a,b      just these families (prefix match: --only film,occ-)
//
// Query results are cached in $OUTLIER_WD_CACHE (default: <tmp>/outlier-wdcache), so a rebuild
// after tuning thresholds does not hit the Wikidata Query Service again.
//
// How it works: a few big "datasets" (famous people, films, TV shows, video games, bands) are
// pulled in date slices with their properties, then grouped locally into questions ("Name a rapper
// born in Atlanta", "Name a horror movie from 1999", "Name a PlayStation 2 game"). Smaller families
// query per subject ("Name a song by Michael Jackson"). Popularity = number of Wikipedia sitelinks.
// Every question needs >= 8 answers and >= 3 famous ones; answers are stored most famous first
// and split into the six tiers at runtime (src/trivia.js).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalize } from '../src/game.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'OutlierGameBuilder/1.0 (https://github.com/Clujkeebs/outlier)';
const CACHE = process.env.OUTLIER_WD_CACHE || path.join(os.tmpdir(), 'outlier-wdcache');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'trivia.json.gz');
const args = process.argv.slice(2);
const SAMPLE = args.includes('--sample');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const wanted = (key) => !ONLY || ONLY.some((p) => key.startsWith(p));
const wantsAny = (re) => !ONLY || ONLY.some((p) => re.test(p));
const PARALLEL = 3;
const MIN_ANSWERS = 8;
const MAX_ANSWERS = 120;
const FAMOUS_NEEDED = 3;
fs.mkdirSync(CACHE, { recursive: true });

// ---------------------------------------------------------------- SPARQL client

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let active = 0; const waiting = [];
async function slot() { if (active < PARALLEL) { active++; return; } await new Promise((r) => waiting.push(r)); active++; }
function release() { active--; const next = waiting.shift(); if (next) next(); }
let queries = 0; let cached = 0; let failed = 0;

async function sparql(query) {
  const key = crypto.createHash('sha1').update(query).digest('hex');
  const file = path.join(CACHE, `${key}.json.gz`);
  if (fs.existsSync(file)) { cached++; return JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); }
  await slot();
  try {
    for (let attempt = 0; ; attempt++) {
      let res = null; let text = '';
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ query }),
          signal: AbortSignal.timeout(150000),
        });
        if (res.ok) {
          const json = await res.json();
          const rows = json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
          fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(rows)));
          queries++;
          return rows;
        }
        text = await res.text().catch(() => '');
      } catch (e) {
        text = String(e && e.message);
        if (/JSON/.test(text)) text = `timeout (truncated response) ${text}`;
      }
      const status = res ? res.status : 0;
      const timeout = /TimeoutException|timed? ?out|aborted/i.test(text);
      if ((status && status < 500 && status !== 429) || (timeout && attempt >= 1) || attempt >= 5) {
        failed++;
        throw new Error(`WDQS ${status}${timeout ? ' timeout' : ''}: ${text.slice(0, 200)}`);
      }
      const wait = res ? Number(res.headers.get('retry-after')) || 0 : 0;
      await sleep(Math.max(wait * 1000, 5000 * (attempt + 1)));
    }
  } finally { release(); }
}
const qid = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
const values = (ids) => ids.map((i) => `wd:${i}`).join(' ');
const enLabel = (v, out) => `?${v} rdfs:label ?${out} . FILTER(LANG(?${out}) = "en")`;

// ---------------------------------------------------------------- vocabulary

const FILM = 'wd:Q11424 wd:Q202866 wd:Q24869 wd:Q1257444 wd:Q130232 wd:Q157394 wd:Q188473 wd:Q319221 wd:Q842256 wd:Q1054574 wd:Q2484376 wd:Q2973181 wd:Q20650540 wd:Q29168811';
const TV = 'wd:Q5398426 wd:Q581714 wd:Q1259759 wd:Q526877 wd:Q117467246 wd:Q15416 wd:Q1366112 wd:Q63952888';
const SONG = 'wd:Q7366 wd:Q134556 wd:Q105543609';
const ALBUM = 'wd:Q482994 wd:Q208569 wd:Q169930';
const BOOK = 'wd:Q7725634 wd:Q8261 wd:Q571 wd:Q47461344 wd:Q149537 wd:Q1279564 wd:Q12106333 wd:Q725377';
const GAME = 'wd:Q7889 wd:Q4393107';
const BAND = 'wd:Q215380 wd:Q5741069 wd:Q216337 wd:Q2088357 wd:Q9212979 wd:Q641066 wd:Q56816954 wd:Q281643';
const CAR = 'wd:Q3231690 wd:Q1420 wd:Q59773381';
const CITY = 'wd:Q515 wd:Q1549591 wd:Q5119 wd:Q1637706 wd:Q200250 wd:Q1093829 wd:Q7930989 wd:Q3957 wd:Q484170 wd:Q22865 wd:Q42744322 wd:Q747074 wd:Q12813115 wd:Q902814 wd:Q13218690 wd:Q15284';
const DISH = 'wd:Q746549 wd:Q19861951 wd:Q178359 wd:Q182940 wd:Q81799 wd:Q10943 wd:Q13360264 wd:Q7802 wd:Q41415 wd:Q9266 wd:Q131419 wd:Q477248';
const LANDMARK = 'wd:Q33506 wd:Q207694 wd:Q22698 wd:Q12280 wd:Q11303 wd:Q12518 wd:Q2977 wd:Q4989906 wd:Q174782 wd:Q483110 wd:Q16560 wd:Q23413 wd:Q570116 wd:Q194195 wd:Q43501 wd:Q2319498 wd:Q1200957';
const COMPANY = 'wd:Q4830453 wd:Q6881511 wd:Q891723 wd:Q786820 wd:Q431289 wd:Q46970 wd:Q210167 wd:Q18388277 wd:Q1137109';
const isType = (v, types) => `?${v} wdt:P31 ?${v}type . VALUES ?${v}type { ${types} }${types === FILM ? ` FILTER NOT EXISTS { ?${v} wdt:P31 wd:Q93204 }` : ''}`;
const article = (w) => (/^([aeiou]|x(?!i)|nes\b|snes|n64|mmorpg|f1\b|r&b|rpg|fps|8|11|18|80)/i.test(w) && !/^(uni|one|eu|use)/i.test(w) ? 'an' : 'a');

const ACTOR_OCC = ['Q33999', 'Q10800557', 'Q10798782', 'Q2405480', 'Q2259451'];
// [key, noun, occupations, answer sitelinks floor, check]: checks ask for real credits, since
// Wikidata gives "actor" or "singer" to plenty of people famous for something else.
const OCCUPATIONS = [
  ['actor', 'an actor', ACTOR_OCC, 20, 'credits'],
  ['singer', 'a singer', ['Q177220', 'Q488205'], 20, 'performer'],
  ['rapper', 'a rapper', ['Q2252262'], 15, 'performer2'],
  ['footballer', 'a soccer player', ['Q937857'], 25],
  ['basketball', 'a basketball player', ['Q3665646'], 15],
  ['tennis', 'a tennis player', ['Q10833314'], 25],
  ['f1', 'a Formula One driver', ['Q10841764'], 15],
  ['comedian', 'a comedian', ['Q245068', 'Q18545066'], 15, 'credits2'],
  ['director', 'a film director', ['Q2526255'], 20, 'directed'],
  ['writer', 'a writer', ['Q36180', 'Q6625963'], 25, 'author'],
  ['youtuber', 'a YouTuber', ['Q17125263'], 15],
  ['boxer', 'a boxer', ['Q11338576'], 15],
  ['mma', 'an MMA fighter', ['Q11607585'], 15],
  ['cricketer', 'a cricketer', ['Q12299841'], 15],
  ['golfer', 'a golfer', ['Q13156709'], 15],
  ['swimmer', 'a swimmer', ['Q10843402'], 20],
  ['sprinter', 'a track and field athlete', ['Q11513337', 'Q4009406'], 20],
  ['cyclist', 'a cyclist', ['Q2309784'], 20],
  ['hockey', 'a hockey player', ['Q11774891'], 15],
  ['baseball', 'a baseball player', ['Q10871364'], 15],
  ['nfl', 'an American football player', ['Q19204627'], 15],
  ['wrestler', 'a pro wrestler', ['Q13474373'], 15],
  ['astronaut', 'an astronaut', ['Q11631'], 15],
  ['skier', 'a skier', ['Q4144610'], 20],
  ['racing', 'a racing driver', ['Q378622'], 20],
  ['volleyball', 'a volleyball player', ['Q15117302'], 15],
  ['gymnast', 'a gymnast', ['Q16947675', 'Q13381572'], 15],
  ['skater', 'a figure skater', ['Q13219587'], 15],
  ['chess', 'a chess player', ['Q10873124'], 15],
];
// occupations that also get "born in <city / state>" and "who went to <school>" questions
const CITY_OCC = new Set(['actor', 'singer', 'rapper', 'footballer', 'basketball', 'nfl', 'baseball', 'hockey', 'comedian', 'writer', 'youtuber', 'tennis', 'boxer', 'director']);
const SCHOOL_OCC = new Set(['actor', 'basketball', 'nfl', 'baseball', 'hockey', 'writer', 'director', 'comedian', 'singer']);

const FILM_GENRES = [
  ['Q200092', 'horror movie'], ['Q157443', 'comedy movie'], ['Q188473', 'action movie'], ['Q471839', 'sci-fi movie'],
  ['Q1054574', 'romance movie'], ['Q2484376', 'thriller'], ['Q369747', 'war movie'], ['Q172980', 'western'],
  ['Q842256', 'musical'], ['Q157394', 'fantasy movie'], ['Q959790', 'crime movie'], ['Q1535153', 'superhero movie'],
  ['Q846544', 'disaster movie'], ['Q1339864', 'sports movie'], ['Q1146335', 'teen movie'], ['Q860626', 'romantic comedy'],
  ['Q319221', 'adventure movie'], ['Q1200678', 'mystery movie'], ['Q28026639', 'Christmas movie'], ['Q3072049', 'zombie movie'],
  ['Q853630', 'slasher movie'], ['Q1033891', 'martial arts movie'], ['Q496523', 'heist movie'], ['Q1361932', 'family movie'],
  ['Q2297927', 'spy movie'], ['Q1342372', 'monster movie'], ['Q102429885', 'coming-of-age movie'], ['Q202866', 'animated movie'],
  ['Q20650540', 'anime movie'],
];
const GAME_GENRES = [
  ['Q185029', 'first-person shooter'], ['Q744038', 'role-playing game'], ['Q828322', 'platformer'], ['Q860750', 'racing game'],
  ['Q846224', 'fighting game'], ['Q868217', 'sports game'], ['Q54767', 'puzzle game'], ['Q208189', 'real-time strategy game'],
  ['Q343568', 'action-adventure game'], ['Q1610017', 'simulation game'], ['Q175173', 'MMORPG'], ['Q380266', 'third-person shooter'],
  ['Q867123', 'open-world game'], ['Q2632782', 'rhythm game'], ['Q584105', 'music game'], ['Q858523', 'stealth game'],
  ['Q333967', 'survival horror game'], ['Q30607131', 'battle royale game'], ['Q1143132', 'roguelike'], ['Q1529437', 'tactical RPG'],
];
const MUSIC_GENRES = [
  ['Q11399', 'rock'], ['Q37073', 'pop'], ['Q11401', 'hip hop'], ['Q38848', 'heavy metal'], ['Q3071', 'punk'],
  ['Q83440', 'country'], ['Q8341', 'jazz'], ['Q850412', 'R&B'], ['Q9778', 'electronic'], ['Q9794', 'reggae'],
  ['Q213665', 'K-pop'], ['Q183504', 'indie rock'], ['Q11366', 'alternative rock'], ['Q11365', 'grunge'], ['Q131272', 'soul'],
  ['Q9759', 'blues'], ['Q58339', 'disco'], ['Q2913982', 'trap'], ['Q202930', 'reggaeton'], ['Q851213', 'EDM'],
  ['Q180268', 'gospel'], ['Q83270', 'hard rock'], ['Q484641', 'pop rock'], ['Q1298934', 'synth-pop'], ['Q20502', 'house'],
  ['Q170611', 'techno'], ['Q164444', 'funk'], ['Q183862', 'metalcore'], ['Q131578', 'J-pop'], ['Q43343', 'folk'], ['Q547137', 'Latin pop'],
];
// Awards people actually talk about.
const AWARD_OK = /\b(Academy Award|Grammy|Golden Globe|Emmy|BAFTA|Ballon d'Or|Most Valuable Player|MVP|Hall of Fame|Nobel|Pulitzer|Tony Award|MTV|Billboard|Brit Award|Kids' Choice|Teen Choice|American Music Award|Heisman|Cy Young|Rookie of the Year|Golden Boot|FIFA|Golden Raspberry|Laureus|Saturn Award|Screen Actors Guild|Critics' Choice|Juno Award|Hugo Award|Nebula Award|Booker Prize|Golden Ball|Golden Bear|Palme d'Or|César Award|Goya Award|Filmfare|Echo|Polar Music|Kennedy Center|Presidential Medal of Freedom|Annie Award|NAACP Image|BET Award|Soul Train|iHeartRadio|ESPY|Hart Memorial|Vezina|Art Ross|Conn Smythe|Calder|Sportsperson of the Year|World Player of the Year)/i;
const AWARD_BAD = /\b(Order of|Knight|Commander|Officer|Grand Cross|Medal for|Hero of|honorary|doctorate|Fellow|member of|Cross of|Legion|Star of|Merit|Decoration)/i;

// ---------------------------------------------------------------- label filters

const BAD_LABEL = /^(Q\d+|L\d+|P\d+)$|^\d+$|\b(list of|discography|filmography|season \d)\b/i;
const BAD_RELEASE = /\b(remix(es)?|greatest hits|best of|the collection|collection|anthology|vol\.|volume \d|live (at|in|from)|edition|demos?|b-sides|essential|deluxe|hits|unplugged|box set|instrumentals?|karaoke|acoustic|mix\b|edit\b)/i;
const BAD_GAME = /\b(remaster(ed)?|hd|collection|bundle|edition|final mix|remix|trilogy|pack|demo|compilation|dlc|expansion)\b/i;
const BAD_CAR = /[()]|\bgeneration\b|\bgen\.|\b(type|mark) \w+$/i;
// Youth, reserve and B sides are not what anyone means by "played for".
const BAD_TEAM = /\bunder-\d|\bU-?\d\d\b|\byouth\b|\breserves?\b|\bII$| B$|\bamateur\b|\bolympic\b|\bacademy\b|\bschool\b|\bcollege\b|\buniversity\b/i;
function cleanLabel(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
const goodSubject = (s) => !!s && s.length <= 90 && !/^(Q\d+|L\d+|P\d+)$|\b(list of|discography|filmography)\b/i.test(s) && /[A-Za-z0-9]/.test(s);
function goodLabel(s) { return !!s && s.length <= 60 && !BAD_LABEL.test(s) && normalize(s).length >= 1 && /[A-Za-z0-9]/.test(s); }

// ---------------------------------------------------------------- question building

const entities = new Map(); // qid -> { label, sl, human }
function noteEntity(id, label, sl, human) {
  const e = entities.get(id);
  if (!e) entities.set(id, { label, sl, human: !!human });
  else { if (sl > e.sl) e.sl = sl; if (human) e.human = true; }
}
const FAMS = new Map(); // key -> { key, category, prompt }
const questions = [];   // { fam, subject, prompt, answers, weight }
const famCounts = {};

function addFamily(key, category, prompt) {
  if (!FAMS.has(key)) FAMS.set(key, { key, category, prompt });
  return FAMS.get(key);
}

// answers: iterable of { id, label, sl }. Returns true when the question was kept.
function addQuestion(famKey, subject, answersIn, { famous, human = false, weight = 0, famousNeeded = FAMOUS_NEEDED, minA = 0 }) {
  const fam = FAMS.get(famKey);
  if (!fam || !wanted(famKey) || !goodSubject(subject)) return false;
  const seen = new Set(); const out = [];
  const answers = [...answersIn].filter((a) => a.sl >= minA && goodLabel(a.label)).sort((x, y) => y.sl - x.sl || (x.id < y.id ? -1 : 1));
  const subjectKey = normalize(subject);
  for (const a of answers) {
    const k = normalize(a.label);
    if (!k || seen.has(k) || k === subjectKey) continue;
    seen.add(k); out.push(a);
    if (out.length >= MAX_ANSWERS) break;
  }
  if (out.length < MIN_ANSWERS) return false;
  if (out.filter((a) => a.sl >= famous).length < famousNeeded) return false;
  for (const a of out) noteEntity(a.id, a.label, a.sl, human);
  questions.push({ fam: famKey, subject, prompt: fam.prompt(subject), answers: out, weight });
  famCounts[famKey] = (famCounts[famKey] || 0) + 1;
  return true;
}

// groups: Map(subjectKey -> Map(answerId -> answer)); meta: Map(subjectKey -> { label, sl })
function addGrouped(famKey, groups, meta, opts) {
  if (!wanted(famKey)) return;
  for (const [sid, m] of groups) {
    const s = meta.get(sid);
    if (!s || s.sl < (opts.minSubject || 0) || !goodSubject(s.label)) continue;
    if (opts.subjectOk && !opts.subjectOk(s, sid)) continue;
    const text = opts.text ? opts.text(s, sid) : s.label;
    if (!text) continue;
    addQuestion(famKey, text, m.values(), { ...opts, weight: s.sl });
  }
}
function pushGroup(groups, key, a) {
  if (key == null) return;
  let m = groups.get(key); if (!m) groups.set(key, (m = new Map()));
  m.set(a.id, a);
}
const numberMeta = (keys) => new Map([...keys].map((k) => [k, { label: String(k), sl: 1 }]));

// ---------------------------------------------------------------- datasets

// Date slices so no single query returns too many rows: [from, to, step, min sitelinks].
function slices(spec) {
  const out = [];
  for (const [from, to, step, minSl] of spec) for (let y = from; y < to; y += step) out.push({ from: y, to: Math.min(y + step, to), minSl });
  return SAMPLE ? out.filter((_, i) => i % Math.max(1, Math.floor(out.length / 3)) === 1).slice(0, 3) : out;
}
const dt = (y) => `"${y < 0 ? '-' + String(-y).padStart(4, '0') : String(y).padStart(4, '0')}-01-01T00:00:00Z"^^xsd:dateTime`;

// Pulls items (?a) matching `where`, split by sitelink ranges, then their date and properties
// in batches. props: { P161: { meta: true } } -> values come with their own label + sitelinks.
async function loadDataset(name, { where, dateProp, splits, props }) {
  const t0 = Date.now();
  const items = new Map();
  const valueMeta = new Map();
  const parts = SAMPLE ? splits.slice(-1) : splits;
  await Promise.all(parts.map(async ([lo, hi]) => {
    let rows;
    try { rows = await sparql(`SELECT DISTINCT ?a ?sl ?label WHERE { ${where} ?a wikibase:sitelinks ?sl . FILTER(?sl >= ${lo}${hi ? ` && ?sl < ${hi}` : ''}) ${enLabel('a', 'label')} }`); } catch (e) { console.warn(`  ${name} ${lo}-${hi}: ${e.message.slice(0, 120)}`); return; }
    for (const r of rows) {
      const id = qid(r.a); const label = cleanLabel(r.label);
      if (!items.has(id) && goodLabel(label)) items.set(id, { id, label, sl: +r.sl, year: null, p: {} });
    }
  }));
  let ids = [...items.keys()].sort();
  if (SAMPLE) ids = ids.slice(0, 1200);
  const branch = ([p, opt]) => (opt.meta
    ? `{ ?a wdt:${p} ?v . ?v wikibase:sitelinks ?vsl . OPTIONAL { ?v rdfs:label ?vl . FILTER(LANG(?vl) = "en") } BIND("${p}" AS ?p) }`
    : `{ ?a wdt:${p} ?v . BIND("${p}" AS ?p) }`);
  const union = [...Object.entries(props).map(branch), `{ ?a ${dateProp} ?v . BIND("date" AS ?p) }`].join(' UNION ');
  await Promise.all(chunks(ids, 300).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT ?a ?p ?v ?vsl ?vl WHERE { VALUES ?a { ${values(group)} } ${union} }`); } catch (e) { console.warn(`  ${name} props: ${e.message.slice(0, 120)}`); return; }
    for (const r of rows) {
      const it = items.get(qid(r.a)); if (!it) continue;
      if (r.p === 'date') {
        const y = parseInt(String(r.v).replace(/^(-?\d+).*/, '$1'), 10);
        if (Number.isFinite(y) && (it.year == null || y < it.year)) it.year = y;
        continue;
      }
      if (!/^http/.test(r.v)) continue;
      const v = qid(r.v);
      (it.p[r.p] || (it.p[r.p] = [])).push(v);
      if (r.vsl != null && !valueMeta.has(v)) valueMeta.set(v, { label: cleanLabel(r.vl), sl: +r.vsl });
    }
  }));
  if (SAMPLE) for (const id of [...items.keys()]) if (!ids.includes(id)) items.delete(id);
  for (const it of items.values()) for (const p in it.p) it.p[p] = [...new Set(it.p[p])];
  console.log(`dataset ${name}: ${items.size} items (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  return { items, valueMeta };
}

const metaCache = new Map();
async function fetchMeta(ids) {
  const need = [...new Set(ids)].filter((i) => i && !metaCache.has(i));
  const run = async (group) => {
    try {
      const rows = await sparql(`SELECT ?v ?sl ?l WHERE { VALUES ?v { ${values(group)} } ?v wikibase:sitelinks ?sl . OPTIONAL { ?v rdfs:label ?l . FILTER(LANG(?l) = "en") } }`);
      for (const r of rows) metaCache.set(qid(r.v), { label: cleanLabel(r.l), sl: +r.sl });
    } catch (e) {
      if (group.length <= 25) { console.warn(`  meta: ${e.message.slice(0, 100)}`); return; }
      for (const h of chunks(group, Math.ceil(group.length / 4))) await run(h);
    }
  };
  await Promise.all(chunks(need, 200).map(run));
  return metaCache;
}
// ids whose P31 is one of `types`
async function ofType(ids, types) {
  const ok = new Set();
  await Promise.all(chunks([...new Set(ids)], 400).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT DISTINCT ?v WHERE { VALUES ?v { ${values(group)} } ?v wdt:P31 ?t . VALUES ?t { ${types} } }`); } catch { return; }
    for (const r of rows) ok.add(qid(r.v));
  }));
  return ok;
}
// Counts ?w linked to each id through `edge` (?w ... ?a).
async function linkCounts(ids, edge) {
  const out = new Map();
  await Promise.all(chunks([...new Set(ids)], 250).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT ?a (COUNT(DISTINCT ?w) AS ?n) WHERE { VALUES ?a { ${values(group)} } ${edge} } GROUP BY ?a`); } catch { return; }
    for (const r of rows) out.set(qid(r.a), +r.n);
  }));
  return out;
}

// First-level regions (US states, provinces, ...) of the bigger countries.
const REGION_COUNTRIES = 'wd:Q30 wd:Q16 wd:Q408 wd:Q145 wd:Q183 wd:Q142 wd:Q38 wd:Q29 wd:Q17 wd:Q148 wd:Q668 wd:Q155 wd:Q96 wd:Q159 wd:Q414 wd:Q252 wd:Q884 wd:Q43 wd:Q55 wd:Q36 wd:Q45 wd:Q40 wd:Q39 wd:Q33 wd:Q34 wd:Q20 wd:Q35 wd:Q31 wd:Q258 wd:Q117 wd:Q115 wd:Q1033 wd:Q79 wd:Q928 wd:Q869 wd:Q843 wd:Q298 wd:Q739 wd:Q419 wd:Q717 wd:Q27 wd:Q664';
let regionList = null;
async function regions() {
  if (regionList) return regionList;
  const rows = await sparql(`SELECT DISTINCT ?s ?sl ?label WHERE { VALUES ?c { ${REGION_COUNTRIES} } ?c wdt:P150 ?s . ?s wikibase:sitelinks ?sl . FILTER(?sl >= 30) ${enLabel('s', 'label')} }`);
  regionList = new Map(rows.map((r) => [qid(r.s), { label: cleanLabel(r.label), sl: +r.sl }]));
  return regionList;
}
// place id -> region ids it lies in
async function regionOf(placeIds) {
  const reg = await regions();
  const out = new Map();
  await Promise.all(chunks([...new Set(placeIds)], 150).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT DISTINCT ?b ?r WHERE { VALUES ?b { ${values(group)} } ?b wdt:P131/wdt:P131?/wdt:P131? ?r . }`); } catch (e) { console.warn(`  regionOf: ${e.message.slice(0, 100)}`); return; }
    for (const r of rows) {
      const b = qid(r.b); const g = qid(r.r);
      if (!reg.has(g)) continue;
      if (!out.has(b)) out.set(b, new Set());
      out.get(b).add(g);
    }
  }));
  for (const id of reg.keys()) { if (!out.has(id)) out.set(id, new Set()); out.get(id).add(id); }
  return out;
}

// ---------------------------------------------------------------- people

let peopleGenres = [];
// Occupations that make someone "famous" for people questions: [occupation, sitelinks floor].
const FAME_OCC = [
  ...OCCUPATIONS.flatMap(([, , occ, floor]) => occ.map((o) => [o, Math.min(floor, 15)])),
  ['Q82955', 30], ['Q639669', 15], ['Q4610556', 15], ['Q947873', 15], ['Q1028181', 25], ['Q43845', 25], ['Q131524', 25],
  ['Q1930187', 30], ['Q3282637', 20], ['Q28389', 20], ['Q36834', 20], ['Q753110', 15], ['Q183945', 15], ['Q5716684', 15],
  ['Q49757', 25], ['Q214917', 20], ['Q169470', 30], ['Q205375', 25], ['Q4964182', 30], ['Q116', 30], ['Q189290', 40],
  ['Q2066131', 15], ['Q901', 30], ['Q855091', 15], ['Q386854', 15],
];
const PEOPLE_PROPS = ['P19', 'P27', 'P106', 'P69', 'P166', 'P54', 'P264', 'P136'];
// Humans by occupation (the P106 index is fast, unlike scanning every human by birth date),
// then their properties in batches.
async function loadPeople() {
  const t0 = Date.now();
  const floors = new Map();
  for (const [o, f] of FAME_OCC) floors.set(o, Math.min(floors.get(o) ?? 999, f));
  const items = new Map();
  let occs = [...floors];
  if (SAMPLE) occs = occs.filter(([o]) => ['Q2252262', 'Q33999', 'Q3665646'].includes(o));
  await Promise.all(occs.map(async ([o, floor]) => {
    let rows;
    try { rows = await sparql(`SELECT DISTINCT ?a ?sl ?label WHERE { ?a wdt:P106 wd:${o} . ?a wikibase:sitelinks ?sl . FILTER(?sl >= ${SAMPLE ? 40 : floor}) ${enLabel('a', 'label')} }`); } catch (e) { console.warn(`  people ${o}: ${e.message.slice(0, 120)}`); return; }
    for (const r of rows) {
      const id = qid(r.a); const label = cleanLabel(r.label);
      if (!items.has(id) && goodLabel(label)) items.set(id, { id, label, sl: +r.sl, year: null, p: {} });
    }
  }));
  const union = [...PEOPLE_PROPS.map((p) => `{ ?a wdt:${p} ?v . BIND("${p}" AS ?p) }`), '{ ?a wdt:P569 ?v . BIND("P569" AS ?p) }'].join(' UNION ');
  await Promise.all(chunks([...items.keys()].sort(), 600).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT ?a ?p ?v WHERE { VALUES ?a { ${values(group)} } ${union} }`); } catch (e) { console.warn(`  people props: ${e.message.slice(0, 120)}`); return; }
    for (const r of rows) {
      const it = items.get(qid(r.a)); if (!it) continue;
      if (r.p === 'P569') {
        const y = parseInt(String(r.v).replace(/^(-?\d+).*/, '$1'), 10);
        if (Number.isFinite(y) && (it.year == null || y < it.year)) it.year = y;
        continue;
      }
      if (!/^http/.test(r.v)) continue;
      (it.p[r.p] || (it.p[r.p] = [])).push(qid(r.v));
    }
  }));
  for (const it of items.values()) for (const p in it.p) it.p[p] = [...new Set(it.p[p])];
  console.log(`dataset people: ${items.size} items (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  return items;
}
async function people() {
  if (!wantsAny(/^(city-people|country-people|region-people|year-people|alumni|award|label-artists|team-players|occ-|genre-artists)/)) return;
  const items = await loadPeople();
  const P = [...items.values()];
  const ans = (x) => ({ id: x.id, label: x.label, sl: x.sl });
  const meta = await fetchMeta(P.flatMap((x) => [...(x.p.P19 || []), ...(x.p.P27 || []), ...(x.p.P69 || []), ...(x.p.P166 || []), ...(x.p.P54 || []), ...(x.p.P264 || [])]));
  const countries = await ofType(P.flatMap((x) => x.p.P27 || []), 'wd:Q6256 wd:Q3624078 wd:Q7275');
  const births = [...new Set(P.filter((x) => x.sl >= 15).flatMap((x) => x.p.P19 || []))];
  const regionMap = await regionOf(births);
  const reg = await regions();

  // occupation checks: real credits for people Wikidata calls actors, singers, ...
  const occOf = (x) => new Set(x.p.P106 || []);
  const EDGE = { credits: '?w wdt:P161 ?a .', credits2: '?w wdt:P161 ?a .', performer: '?w wdt:P175 ?a .', performer2: '?w wdt:P175 ?a .', directed: '?w wdt:P57 ?a .', author: '?w wdt:P50 ?a .' };
  const MIN = { credits: 6, credits2: 2, performer: 3, performer2: 2, directed: 3, author: 2 };
  const toCheck = {};
  for (const [, , occ, floor, check] of OCCUPATIONS) if (check) for (const x of P) if (x.sl >= floor && occ.some((o) => occOf(x).has(o))) (toCheck[EDGE[check]] || (toCheck[EDGE[check]] = new Set())).add(x.id);
  const counts = {};
  for (const [edge, ids] of Object.entries(toCheck)) counts[edge] = await linkCounts([...ids], edge);

  addFamily('city-people', 'people', (s) => `Name a famous person born in ${s}`);
  addFamily('country-people', 'people', (s) => `Name a famous person from ${s}`);
  addFamily('region-people', 'people', (s) => `Name a famous person born in ${s}`);
  addFamily('year-people', 'people', (s) => `Name a famous person born in ${s}`);
  addFamily('alumni', 'people', (s) => `Name a famous person who went to ${s}`);
  addFamily('award-winners', 'culture', (s) => `Name a winner of the ${s}`);
  addFamily('label-artists', 'music', (s) => `Name an artist signed to ${s}`);
  addFamily('team-players', 'sports', (s) => `Name a player who played for ${s}`);

  const city = new Map(); const country = new Map(); const region = new Map(); const year = new Map(); const school = new Map(); const award = new Map(); const label = new Map(); const team = new Map();
  for (const x of P) {
    const a = ans(x);
    if (x.sl >= 25) for (const b of x.p.P19 || []) { pushGroup(city, b, a); for (const r of regionMap.get(b) || []) pushGroup(region, r, a); }
    if (x.sl >= 40) for (const c of x.p.P27 || []) if (countries.has(c)) pushGroup(country, c, a);
    if (x.sl >= 60 && x.year >= 1900) pushGroup(year, x.year, a);
    if (x.sl >= 25) for (const s of x.p.P69 || []) pushGroup(school, s, a);
    for (const w of x.p.P166 || []) pushGroup(award, w, a);
    for (const l of x.p.P264 || []) pushGroup(label, l, a);
    for (const t of x.p.P54 || []) pushGroup(team, t, a);
  }
  addGrouped('city-people', city, meta, { minSubject: 40, famous: 70, human: true });
  addGrouped('country-people', country, meta, { minSubject: 100, famous: 150, human: true });
  addGrouped('region-people', region, reg, { famous: 70, human: true });
  addGrouped('year-people', year, numberMeta(year.keys()), { famous: 120, human: true });
  addGrouped('alumni', school, meta, { minSubject: 30, famous: 60, human: true });
  addGrouped('award-winners', award, meta, { minSubject: 10, famous: 40, human: true, subjectOk: (s) => AWARD_OK.test(s.label) && !AWARD_BAD.test(s.label) });
  addGrouped('label-artists', label, meta, { minSubject: 15, famous: 40, human: true });
  addGrouped('team-players', team, meta, { minSubject: 10, famous: 20, human: true, subjectOk: (s) => !BAD_TEAM.test(s.label), text: (s) => (/national|\bteam\b/i.test(s.label) ? `the ${s.label}` : s.label) });

  for (const [key, noun, occ, floor, check] of OCCUPATIONS) {
    const pass = (x) => x.sl >= floor && occ.some((o) => occOf(x).has(o)) && (!check || (counts[EDGE[check]].get(x.id) || 0) >= MIN[check]);
    const list = P.filter(pass);
    addFamily(`occ-country-${key}`, 'people', (s) => `Name ${noun} from ${s}`);
    addFamily(`occ-decade-${key}`, 'people', (s) => `Name ${noun} born in the ${s}s`);
    addFamily(`occ-city-${key}`, 'people', (s) => `Name ${noun} born in ${s}`);
    addFamily(`occ-region-${key}`, 'people', (s) => `Name ${noun} born in ${s}`);
    addFamily(`occ-school-${key}`, 'people', (s) => `Name ${noun} who went to ${s}`);
    const byC = new Map(); const byD = new Map(); const byCity = new Map(); const byR = new Map(); const byS = new Map();
    for (const x of list) {
      const a = ans(x);
      for (const c of x.p.P27 || []) if (countries.has(c)) pushGroup(byC, c, a);
      if (x.year >= 1900 && x.year < 2010) pushGroup(byD, Math.floor(x.year / 10) * 10, a);
      if (CITY_OCC.has(key)) for (const b of x.p.P19 || []) { pushGroup(byCity, b, a); for (const r of regionMap.get(b) || []) pushGroup(byR, r, a); }
      if (SCHOOL_OCC.has(key)) for (const s of x.p.P69 || []) pushGroup(byS, s, a);
    }
    const f = Math.round(floor * 1.4);
    addGrouped(`occ-country-${key}`, byC, meta, { minSubject: 50, famous: f, human: true });
    addGrouped(`occ-decade-${key}`, byD, numberMeta(byD.keys()), { famous: f, human: true });
    addGrouped(`occ-city-${key}`, byCity, meta, { minSubject: 60, famous: f, human: true });
    addGrouped(`occ-region-${key}`, byR, reg, { famous: f, human: true });
    addGrouped(`occ-school-${key}`, byS, meta, { minSubject: 25, famous: f, human: true });
  }
  // music genres of solo artists, used by music()
  peopleGenres = P.filter((x) => (x.p.P136 || []).length && x.sl >= 15).map((x) => ({ ...ans(x), genres: x.p.P136, countries: (x.p.P27 || []).filter((c) => countries.has(c)) }));
}

// ---------------------------------------------------------------- films + tv

async function films() {
  if (!wantsAny(/^(film|actor-films|actor-decade|director|composer|studio|setin-films|series-films|year-films|genre-year|genre-decade-films)/)) return;
  const { items, valueMeta } = await loadDataset('films', {
    where: isType('a', FILM),
    dateProp: 'wdt:P577',
    splits: [[6, 8], [8, 11], [11, 16], [16, 25], [25, 0]],
    props: { P161: { meta: true }, P57: {}, P86: {}, P272: {}, P840: {}, P136: {}, P179: {}, P31: {} },
  });
  const F = [...items.values()];
  const meta = await fetchMeta(F.flatMap((x) => [...(x.p.P57 || []), ...(x.p.P86 || []), ...(x.p.P272 || []), ...(x.p.P840 || []), ...(x.p.P179 || [])]));
  const ans = (x) => ({ id: x.id, label: x.label, sl: x.sl });
  addFamily('film-cast', 'movies', (s) => `Name an actor in ${s}`);
  addFamily('actor-films', 'movies', (s) => `Name a movie starring ${s}`);
  addFamily('actor-decade-films', 'movies', (s) => `Name a movie starring ${s}`);
  addFamily('director-films', 'movies', (s) => `Name a movie directed by ${s}`);
  addFamily('composer-films', 'movies', (s) => `Name a movie with music by ${s}`);
  addFamily('studio-films', 'movies', (s) => `Name a movie from ${s}`);
  addFamily('setin-films', 'movies', (s) => `Name a movie set in ${s}`);
  addFamily('series-films', 'movies', (s) => `Name a movie in the ${s} series`);
  addFamily('year-films', 'movies', (s) => `Name a movie released in ${s}`);
  addFamily('genre-year-films', 'movies', (s) => `Name ${s}`);
  addFamily('genre-decade-films', 'movies', (s) => `Name ${s}`);

  for (const x of F) {
    if (x.sl < 15 || !wanted('film-cast')) continue;
    const cast = (x.p.P161 || []).map((v) => ({ id: v, ...valueMeta.get(v) })).filter((a) => a.label);
    addQuestion('film-cast', x.year ? `${x.label} (${x.year})` : x.label, cast, { famous: 25, human: true, minA: 3, weight: x.sl });
  }
  const byActor = new Map(); const byActorDecade = new Map(); const byDir = new Map(); const byComp = new Map(); const byStudio = new Map(); const bySet = new Map(); const bySeries = new Map(); const byYear = new Map(); const byGY = new Map(); const byGD = new Map();
  const genreName = new Map(FILM_GENRES);
  for (const x of F) {
    const a = ans(x);
    for (const v of x.p.P161 || []) {
      pushGroup(byActor, v, a);
      if (x.year) pushGroup(byActorDecade, `${v}|${Math.floor(x.year / 10) * 10}`, a);
    }
    for (const v of x.p.P57 || []) pushGroup(byDir, v, a);
    for (const v of x.p.P86 || []) pushGroup(byComp, v, a);
    for (const v of x.p.P272 || []) pushGroup(byStudio, v, a);
    for (const v of x.p.P840 || []) pushGroup(bySet, v, a);
    for (const v of x.p.P179 || []) pushGroup(bySeries, v, a);
    if (x.year && x.sl >= 20) pushGroup(byYear, x.year, a);
    const genres = new Set([...(x.p.P136 || []), ...(x.p.P31 || [])].filter((g) => genreName.has(g)));
    if (x.year && x.sl >= 8) for (const g of genres) { pushGroup(byGY, `${g}|${x.year}`, a); pushGroup(byGD, `${g}|${Math.floor(x.year / 10) * 10}`, a); }
  }
  const actorMeta = new Map([...byActor.keys()].map((v) => [v, valueMeta.get(v)]).filter(([, m]) => m));
  addGrouped('actor-films', byActor, actorMeta, { minSubject: 20, famous: 30, minA: 6 });
  const adMeta = new Map([...byActorDecade.keys()].map((k) => { const [v, d] = k.split('|'); const m = valueMeta.get(v); return [k, m && { label: m.label, sl: m.sl, decade: d }]; }).filter(([, m]) => m));
  addGrouped('actor-decade-films', byActorDecade, adMeta, { minSubject: 40, famous: 30, minA: 6, text: (m) => `${m.label} from the ${m.decade}s` });
  addGrouped('director-films', byDir, meta, { minSubject: 15, famous: 25, minA: 6 });
  addGrouped('composer-films', byComp, meta, { minSubject: 30, famous: 30, minA: 6 });
  addGrouped('studio-films', byStudio, meta, { minSubject: 15, famous: 30, minA: 6 });
  addGrouped('setin-films', bySet, meta, { minSubject: 40, famous: 30, minA: 6 });
  addGrouped('series-films', bySeries, meta, { minSubject: 8, famous: 20, text: (s) => s.label.replace(/\s+(film )?(series|franchise)$/i, '') });
  addGrouped('year-films', byYear, numberMeta(byYear.keys()), { famous: 60 });
  const gm = (k) => { const [g, y] = k.split('|'); return [k, { label: `${article(genreName.get(g))} ${genreName.get(g)}`, y, sl: 1 }]; };
  addGrouped('genre-year-films', byGY, new Map([...byGY.keys()].map(gm)), { famous: 30, text: (m) => `${m.label} from ${m.y}` });
  addGrouped('genre-decade-films', byGD, new Map([...byGD.keys()].map(gm)), { famous: 40, text: (m) => `${m.label} from the ${m.y}s` });
}

async function tv() {
  if (!wantsAny(/^(tv-cast|actor-tv|network-tv|setin-tv|year-tv|decade-anime)/)) return;
  const { items, valueMeta } = await loadDataset('tv', {
    where: isType('a', TV),
    dateProp: 'wdt:P580|wdt:P577',
    splits: [[4, 7], [7, 12], [12, 0]],
    props: { P161: { meta: true }, P449: {}, P840: {}, P31: {} },
  });
  const T = [...items.values()];
  const meta = await fetchMeta(T.flatMap((x) => [...(x.p.P449 || []), ...(x.p.P840 || [])]));
  const ans = (x) => ({ id: x.id, label: x.label, sl: x.sl });
  addFamily('tv-cast', 'tv', (s) => `Name an actor in the TV show ${s}`);
  addFamily('actor-tv', 'tv', (s) => `Name a TV show with ${s}`);
  addFamily('network-tv', 'tv', (s) => `Name a TV show that aired on ${s}`);
  addFamily('setin-tv', 'tv', (s) => `Name a TV show set in ${s}`);
  addFamily('year-tv', 'tv', (s) => `Name a TV show that premiered in ${s}`);
  addFamily('decade-anime', 'anime', (s) => `Name an anime series from the ${s}s`);
  for (const x of T) {
    if (x.sl < 10 || !wanted('tv-cast')) continue;
    const cast = (x.p.P161 || []).map((v) => ({ id: v, ...valueMeta.get(v) })).filter((a) => a.label);
    addQuestion('tv-cast', x.label, cast, { famous: 25, human: true, minA: 3, weight: x.sl });
  }
  const byActor = new Map(); const byNet = new Map(); const bySet = new Map(); const byYear = new Map(); const byAnime = new Map();
  for (const x of T) {
    const a = ans(x);
    for (const v of x.p.P161 || []) pushGroup(byActor, v, a);
    for (const v of x.p.P449 || []) pushGroup(byNet, v, a);
    for (const v of x.p.P840 || []) pushGroup(bySet, v, a);
    if (x.year && x.sl >= 15) pushGroup(byYear, x.year, a);
    if (x.year && (x.p.P31 || []).includes('Q63952888')) pushGroup(byAnime, Math.floor(x.year / 10) * 10, a);
  }
  const actorMeta = new Map([...byActor.keys()].map((v) => [v, valueMeta.get(v)]).filter(([, m]) => m));
  addGrouped('actor-tv', byActor, actorMeta, { minSubject: 35, famous: 20, minA: 4 });
  addGrouped('network-tv', byNet, meta, { minSubject: 15, famous: 25, minA: 6 });
  addGrouped('setin-tv', bySet, meta, { minSubject: 40, famous: 25, minA: 6 });
  addGrouped('year-tv', byYear, numberMeta(byYear.keys()), { famous: 35 });
  addGrouped('decade-anime', byAnime, numberMeta(byAnime.keys()), { famous: 20, minA: 5 });
}

// ---------------------------------------------------------------- games

async function games() {
  if (!wantsAny(/^(platform|genre-decade-games|developer-games|series-games|year-games)/)) return;
  const { items } = await loadDataset('games', {
    where: isType('a', GAME),
    dateProp: 'wdt:P577',
    splits: [[3, 5], [5, 9], [9, 16], [16, 0]],
    props: { P400: {}, P136: {}, P178: {}, P123: {}, P179: {} },
  });
  const G = [...items.values()].filter((x) => !BAD_GAME.test(x.label));
  const meta = await fetchMeta(G.flatMap((x) => [...(x.p.P400 || []), ...(x.p.P178 || []), ...(x.p.P123 || []), ...(x.p.P179 || [])]));
  const ans = (x) => ({ id: x.id, label: x.label, sl: x.sl });
  const genreName = new Map(GAME_GENRES);
  addFamily('platform-games', 'games', (s) => `Name ${s} game`);
  addFamily('platform-genre-games', 'games', (s) => `Name ${s}`);
  addFamily('genre-decade-games', 'games', (s) => `Name ${s}`);
  addFamily('developer-games', 'games', (s) => `Name a video game made by ${s}`);
  addFamily('series-games', 'games', (s) => `Name a game in the ${s} series`);
  addFamily('year-games', 'games', (s) => `Name a video game released in ${s}`);
  const byP = new Map(); const byPG = new Map(); const byGD = new Map(); const byDev = new Map(); const bySeries = new Map(); const byYear = new Map();
  for (const x of G) {
    const a = ans(x);
    const genres = (x.p.P136 || []).filter((g) => genreName.has(g));
    for (const p of x.p.P400 || []) { pushGroup(byP, p, a); for (const g of genres) pushGroup(byPG, `${g}|${p}`, a); }
    if (x.year) for (const g of genres) pushGroup(byGD, `${g}|${Math.floor(x.year / 10) * 10}`, a);
    for (const d of new Set([...(x.p.P178 || []), ...(x.p.P123 || [])])) pushGroup(byDev, d, a);
    for (const s of x.p.P179 || []) pushGroup(bySeries, s, a);
    if (x.year && x.sl >= 10) pushGroup(byYear, x.year, a);
  }
  addGrouped('platform-games', byP, meta, { minSubject: 15, famous: 25, text: (s) => `${article(s.label)} ${s.label}` });
  const pgMeta = new Map([...byPG.keys()].map((k) => { const [g, p] = k.split('|'); const m = meta.get(p); return [k, m && { label: m.label, sl: m.sl, g: genreName.get(g) }]; }).filter(([, m]) => m && m.sl >= 15 && goodLabel(m.label)));
  addGrouped('platform-genre-games', byPG, pgMeta, { famous: 20, text: (m) => `${article(m.g)} ${m.g} on ${m.label}` });
  const gdMeta = new Map([...byGD.keys()].map((k) => { const [g, d] = k.split('|'); return [k, { label: `${article(genreName.get(g))} ${genreName.get(g)} from the ${d}s`, sl: 1 }]; }));
  addGrouped('genre-decade-games', byGD, gdMeta, { famous: 25 });
  addGrouped('developer-games', byDev, meta, { minSubject: 12, famous: 20 });
  addGrouped('series-games', bySeries, meta, { minSubject: 5, famous: 15, text: (s) => s.label.replace(/\s+(video game )?(series|franchise)$/i, '') });
  addGrouped('year-games', byYear, numberMeta(byYear.keys()), { famous: 40 });
}

// ---------------------------------------------------------------- music

async function music() {
  if (!wantsAny(/^(country-bands|genre-bands|genre-artists|genre-albums)/)) return;
  const { items: bandItems } = await loadDataset('bands', {
    where: isType('a', BAND),
    dateProp: 'wdt:P571',
    splits: [[8, 15], [15, 0]],
    props: { P495: {}, P136: {} },
  });
  const B = [...bandItems.values()];
  const countries = await ofType([...B.flatMap((x) => x.p.P495 || []), ...peopleGenres.flatMap((x) => x.countries)], 'wd:Q6256');
  await fetchMeta([...countries]);
  const genreName = new Map(MUSIC_GENRES);
  const gName = (g) => genreName.get(g);
  addFamily('country-bands', 'music', (s) => `Name a band from ${s}`);
  addFamily('genre-bands', 'music', (s) => `Name ${s}`);
  addFamily('genre-artists', 'music', (s) => `Name ${s}`);
  addFamily('genre-albums', 'music', (s) => `Name ${s}`);
  const byC = new Map(); const byG = new Map(); const byGC = new Map(); const byGD = new Map(); const byArtistG = new Map(); const byArtistGC = new Map();
  for (const x of B) {
    const a = { id: x.id, label: x.label, sl: x.sl };
    const genres = (x.p.P136 || []).filter((g) => genreName.has(g));
    for (const c of (x.p.P495 || []).filter((c) => countries.has(c))) { pushGroup(byC, c, a); for (const g of genres) pushGroup(byGC, `${g}|${c}`, a); }
    for (const g of genres) { pushGroup(byG, g, a); if (x.year) pushGroup(byGD, `${g}|${Math.floor(x.year / 10) * 10}`, a); }
  }
  for (const x of peopleGenres) {
    for (const g of x.genres.filter((g) => genreName.has(g))) {
      pushGroup(byArtistG, g, x);
      for (const c of x.countries) pushGroup(byArtistGC, `${g}|${c}`, x);
    }
  }
  const comboMeta = (groups, fmt) => new Map([...groups.keys()].map((k) => { const [g, c] = k.split('|'); const m = metaCache.get(c); return [k, m && m.label && { label: fmt(gName(g), m.label), sl: m.sl }]; }).filter(([, m]) => m));
  addGrouped('country-bands', byC, metaCache, { minSubject: 50, famous: 35 });
  addGrouped('genre-bands', byG, new Map([...byG.keys()].map((g) => [g, { label: `${article(gName(g))} ${gName(g)} band`, sl: 1 }])), { famous: 40 });
  addGrouped('genre-bands', byGC, comboMeta(byGC, (g, c) => `${article(g)} ${g} band from ${c}`), { famous: 25 });
  addGrouped('genre-bands', byGD, new Map([...byGD.keys()].map((k) => { const [g, d] = k.split('|'); return [k, { label: `${article(gName(g))} ${gName(g)} band formed in the ${d}s`, sl: 1 }]; })), { famous: 25 });
  addGrouped('genre-artists', byArtistG, new Map([...byArtistG.keys()].map((g) => [g, { label: `${article(gName(g))} ${gName(g)} singer or musician`, sl: 1 }])), { famous: 50, human: true });
  addGrouped('genre-artists', byArtistGC, comboMeta(byArtistGC, (g, c) => `${article(g)} ${g} singer or musician from ${c}`), { famous: 30, human: true });

  // albums by genre and decade
  const byAG = new Map();
  for (const [g, name] of MUSIC_GENRES) {
    if (!wanted('genre-albums') || (SAMPLE && byAG.size > 10)) break;
    let rows;
    try { rows = await sparql(`SELECT ?a ?sl ?label (MIN(?d) AS ?date) WHERE { ${isType('a', ALBUM)} ?a wdt:P136 wd:${g} . ?a wikibase:sitelinks ?sl . FILTER(?sl >= 4) ${enLabel('a', 'label')} ?a wdt:P577 ?d . } GROUP BY ?a ?sl ?label`); } catch (e) { console.warn(`  albums ${name}: ${e.message.slice(0, 80)}`); continue; }
    for (const r of rows) {
      const label = cleanLabel(r.label);
      if (!r.date || BAD_RELEASE.test(label)) continue;
      const d = Math.floor(parseInt(r.date, 10) / 10) * 10;
      pushGroup(byAG, `${g}|${d}`, { id: qid(r.a), label, sl: +r.sl });
    }
  }
  addGrouped('genre-albums', byAG, new Map([...byAG.keys()].map((k) => { const [g, d] = k.split('|'); return [k, { label: `${article(gName(g))} ${gName(g)} album from the ${d}s`, sl: 1 }]; })), { famous: 25 });
}

// ---------------------------------------------------------------- per-subject families

const SUBJECT_FAMILIES = [
  {
    key: 'artist-songs', category: 'music', prompt: (s) => `Name a song by ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?x wdt:P175 ?s . ${isType('x', SONG)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 20) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: `?a wdt:P175 ?s . ${isType('a', SONG)}`, minA: 2, famous: 15, bad: BAD_RELEASE,
  },
  {
    key: 'artist-albums', category: 'music', prompt: (s) => `Name an album by ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?x wdt:P175 ?s . ${isType('x', ALBUM)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: `?a wdt:P175 ?s . ${isType('a', ALBUM)}`, minA: 2, famous: 12, bad: BAD_RELEASE,
  },
  {
    key: 'album-tracks', category: 'music', prompt: (s) => `Name a song on the album ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?s wdt:P658 ?x . ${isType('s', ALBUM)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: '?s wdt:P658 ?a .', minA: 0, famous: 5, bad: BAD_RELEASE,
  },
  {
    key: 'band-members', category: 'music', prompt: (s) => `Name a member of ${s}`, human: true,
    subjects: `SELECT ?s ?sl ?label WHERE { ?x wdt:P463 ?s . ?s wdt:P31 ?t . VALUES ?t { ${BAND} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: '{ ?a wdt:P463 ?s } UNION { ?s wdt:P527 ?a . ?a wdt:P31 wd:Q5 }', minA: 3, famous: 15,
  },
  {
    key: 'author-books', category: 'books', prompt: (s) => `Name a book by ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?s wdt:P106 ?o . VALUES ?o { wd:Q36180 wd:Q6625963 wd:Q49757 wd:Q4853732 wd:Q214917 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P50 ?s . ${isType('a', BOOK)}`, minA: 2, famous: 15,
  },
  {
    key: 'work-characters', category: 'culture', prompt: (s) => `Name a character from ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { { ?x wdt:P1441 ?s } UNION { ?x wdt:P1080 ?s } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 15) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: '{ ?a wdt:P1441 ?s } UNION { ?a wdt:P1080 ?s } FILTER NOT EXISTS { ?a wdt:P31 wd:Q5 }', minA: 1, famous: 8,
  },
  {
    key: 'character-actors', category: 'movies', prompt: (s) => `Name an actor who has played ${s}`, human: true,
    subjects: `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 ?t . VALUES ?t { wd:Q15632617 wd:Q95074 wd:Q15773347 wd:Q1114461 wd:Q20085850 wd:Q15773317 wd:Q3658341 wd:Q20643955 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} }`,
    edge: '?w p:P161 ?st . ?st pq:P453 ?s ; ps:P161 ?a .', minA: 3, famous: 25, batch: 40,
  },
  {
    key: 'maker-cars', category: 'things', prompt: (s) => `Name a car made by ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?x wdt:P176 ?s . ${isType('x', CAR)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 15) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: `?a wdt:P176 ?s . ${isType('a', CAR)}`, minA: 2, famous: 12, bad: BAD_CAR,
  },
  {
    key: 'league-teams', category: 'sports', prompt: (s) => `Name a team in the ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?x wdt:P118 ?s . ?x wdt:P31 ?xt . VALUES ?xt { wd:Q476028 wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 wd:Q12973014 wd:Q847017 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 20) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: '?a wdt:P118 ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q476028 wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 wd:Q12973014 wd:Q847017 wd:Q103229495 }', minA: 5, famous: 25,
  },
  {
    key: 'continent-countries', category: 'places', prompt: (s) => `Name a country in ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { VALUES ?s { wd:Q15 wd:Q46 wd:Q48 wd:Q49 wd:Q18 wd:Q538 wd:Q27611 wd:Q7204 wd:Q4412 wd:Q27394 wd:Q27381 wd:Q12585 wd:Q27449 wd:Q27407 wd:Q771405 wd:Q27468 wd:Q11708 wd:Q2017699 } ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '{ ?a wdt:P30 ?s } UNION { ?a wdt:P361 ?s } ?a wdt:P31 wd:Q6256 .', minA: 50, famous: 200,
  },
  {
    key: 'city-landmarks', category: 'places', prompt: (s) => `Name a landmark in ${s}`,
    subjects: `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 ?t . VALUES ?t { wd:Q515 wd:Q1549591 wd:Q5119 wd:Q1637706 wd:Q200250 wd:Q1093829 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 80) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P131 ?s . ?a wdt:P31 ?at . VALUES ?at { ${LANDMARK} }`, minA: 8, famous: 30, batch: 30,
  },
];

// Cities and colleges grouped by state / province: one query for the places, then their region.
async function regionFamilies() {
  if (!wantsAny(/^(region-cities|state-colleges)/)) return;
  const reg = await regions();
  const run = async (key, category, prompt, query, opts) => {
    if (!wanted(key)) return;
    addFamily(key, category, prompt);
    let rows;
    try { rows = await sparql(query); } catch (e) { console.warn(`FAMILY ${key} failed: ${e.message.slice(0, 160)}`); return; }
    const places = new Map();
    for (const r of rows) { const label = cleanLabel(r.al); if (goodLabel(label)) places.set(qid(r.a), { id: qid(r.a), label, sl: +r.asl }); }
    const inRegion = await regionOf([...places.keys()]);
    const groups = new Map();
    for (const [id, a] of places) for (const g of inRegion.get(id) || []) if (g !== id) pushGroup(groups, g, a);
    addGrouped(key, groups, reg, opts);
    console.log(`${key}: ${famCounts[key] || 0} questions`);
  };
  await run('region-cities', 'places', (s) => `Name a city in ${s}`,
    `SELECT DISTINCT ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { ${CITY} wd:Q62049 } ?a wdt:P1082 ?pop . FILTER(?pop >= 10000) ?a wikibase:sitelinks ?asl . FILTER(?asl >= 10) ${enLabel('a', 'al')} }`,
    { minSubject: 40, famous: 60 });
  await run('state-colleges', 'places', (s) => `Name a college in ${s}`,
    `SELECT DISTINCT ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { wd:Q3918 wd:Q902104 wd:Q875538 wd:Q15936437 wd:Q189004 } ?a wdt:P17 wd:Q30 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 3) ${enLabel('a', 'al')} }`,
    { famous: 25, subjectOk: (s, id) => true });
}

// Grouped families from one query each: answers carry their country as ?s.
const GROUPED_FAMILIES = [
  { key: 'country-cities', category: 'places', prompt: (s) => `Name a city in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { ${CITY} } ?a wdt:P1082 ?pop . FILTER(?pop >= 30000) ?a wikibase:sitelinks ?asl . FILTER(?asl >= 15) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 50 },
  { key: 'country-dishes', category: 'food', prompt: (s) => `Name a food or dish from ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { { ?a wdt:P31 ?at } UNION { ?a wdt:P279 ?at } VALUES ?at { ${DISH} } ?a wikibase:sitelinks ?asl . FILTER(?asl >= 3) ?a wdt:P495 ?s . ${enLabel('a', 'al')} }`, famous: 25 },
  { key: 'country-universities', category: 'places', prompt: (s) => `Name a university in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { wd:Q3918 wd:Q902104 wd:Q875538 wd:Q15936437 } ?a wikibase:sitelinks ?asl . FILTER(?asl >= 20) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 50, minSubject: 100 },
  { key: 'country-landmarks', category: 'places', prompt: (s) => `Name a famous landmark in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { ${LANDMARK} } ?a wikibase:sitelinks ?asl . FILTER(?asl >= 25) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 50, minSubject: 100 },
  { key: 'country-companies', category: 'brands', prompt: (s) => `Name a company from ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 ?at . VALUES ?at { ${COMPANY} } ?a wikibase:sitelinks ?asl . FILTER(?asl >= 20) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 50, minSubject: 100 },
  { key: 'country-clubs', category: 'sports', prompt: (s) => `Name a soccer club from ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q476028 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 15) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 40, minSubject: 100, bad: BAD_TEAM },
  { key: 'country-rivers', category: 'nature', prompt: (s) => `Name a river in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q4022 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 25) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 60, minSubject: 100 },
  { key: 'country-mountains', category: 'nature', prompt: (s) => `Name a mountain in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q8502 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 20) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 40, minSubject: 100 },
  { key: 'country-islands', category: 'nature', prompt: (s) => `Name an island of ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q23442 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 20) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 40, minSubject: 100 },
  { key: 'country-lakes', category: 'nature', prompt: (s) => `Name a lake in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q23397 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 20) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 40, minSubject: 100 },
  { key: 'country-parks', category: 'nature', prompt: (s) => `Name a national park in ${s}`, query: `SELECT DISTINCT ?s ?a ?asl ?al WHERE { ?a wdt:P31 wd:Q46169 . ?a wikibase:sitelinks ?asl . FILTER(?asl >= 10) ?a wdt:P17 ?s . ${enLabel('a', 'al')} }`, famous: 25, minSubject: 100 },
];

async function runSubjectFamily(fam) {
  if (!wanted(fam.key)) return;
  addFamily(fam.key, fam.category, fam.prompt);
  const t0 = Date.now();
  let subjects;
  try { subjects = (await sparql(fam.subjects)).map((r) => ({ id: qid(r.s), sl: +r.sl, label: cleanLabel(r.label) })); } catch (e) { console.warn(`FAMILY ${fam.key} subjects failed: ${e.message.slice(0, 160)}`); return; }
  const dedup = new Map(); for (const s of subjects) if (!dedup.has(s.id)) dedup.set(s.id, s);
  subjects = [...dedup.values()].filter((s) => goodLabel(s.label)).sort((a, b) => b.sl - a.sl);
  if (SAMPLE) subjects = subjects.filter((_, i) => i % Math.max(1, Math.floor(subjects.length / 8)) === 0).slice(0, 8);
  const edges = new Map();
  const batch = fam.batch || 150;
  const run = async (group) => {
    const q = `SELECT DISTINCT ?s ?a ?asl ?al WHERE { VALUES ?s { ${values(group.map((s) => s.id))} } ${fam.edge} ?a wikibase:sitelinks ?asl . FILTER(?asl >= ${fam.minA}) ${enLabel('a', 'al')} }`;
    try { return await sparql(q); } catch (e) {
      if (group.length === 1 || Date.now() > deadline) { console.warn(`  ${fam.key} skip ${group[0].label}: ${e.message.slice(0, 80)}`); return []; }
      const out = [];
      for (const h of chunks(group, Math.ceil(group.length / 4))) out.push(...await run(h));
      return out;
    }
  };
  const deadline = Date.now() + (fam.budget || 900) * 1000;
  await Promise.all(chunks(subjects, batch).map(async (group) => {
    if (Date.now() > deadline) return;
    for (const r of await run(group)) {
      const s = qid(r.s); const a = qid(r.a); const label = cleanLabel(r.al);
      if (s === a || !goodLabel(label) || (fam.bad && fam.bad.test(label))) continue;
      if (!edges.has(s)) edges.set(s, new Map());
      edges.get(s).set(a, { id: a, label, sl: +r.asl });
    }
  }));
  for (const s of subjects) {
    const m = edges.get(s.id); if (!m) continue;
    addQuestion(fam.key, s.label, m.values(), { famous: fam.famous, human: fam.human, weight: s.sl });
  }
  console.log(`${fam.key}: ${subjects.length} subjects -> ${famCounts[fam.key] || 0} questions (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

async function runGroupedFamily(fam) {
  if (!wanted(fam.key)) return;
  addFamily(fam.key, fam.category, fam.prompt);
  let rows;
  try { rows = await sparql(fam.query); } catch (e) { console.warn(`FAMILY ${fam.key} failed: ${e.message.slice(0, 160)}`); return; }
  const groups = new Map();
  for (const r of rows) {
    const label = cleanLabel(r.al);
    if (!goodLabel(label) || (fam.bad && fam.bad.test(label))) continue;
    pushGroup(groups, qid(r.s), { id: qid(r.a), label, sl: +r.asl });
  }
  await fetchMeta([...groups.keys()]);
  const countries = await ofType([...groups.keys()], 'wd:Q6256');
  addGrouped(fam.key, groups, metaCache, { famous: fam.famous, minSubject: fam.minSubject || 0, subjectOk: (s, id) => countries.has(id) });
  console.log(`${fam.key}: ${famCounts[fam.key] || 0} questions`);
}

// Year families for songs and albums (small, one query per year).
const YEAR_FAMILIES = [
  { key: 'year-songs', category: 'music', prompt: (y) => `Name a song released in ${y}`, from: 1955, to: 2026, types: SONG, minA: 10, famous: 30 },
  { key: 'year-albums', category: 'music', prompt: (y) => `Name an album released in ${y}`, from: 1960, to: 2026, types: ALBUM, minA: 15, famous: 35 },
];
async function runYearFamily(fam) {
  if (!wanted(fam.key)) return;
  addFamily(fam.key, fam.category, fam.prompt);
  let years = []; for (let y = fam.from; y < fam.to; y++) years.push(y);
  if (SAMPLE) years = years.filter((_, i) => i % 20 === 0);
  await Promise.all(years.map(async (y) => {
    const q = `SELECT ?a ?asl ?al (MIN(?d2) AS ?first) WHERE { ?a wdt:P577 ?d . FILTER(?d >= ${dt(y)} && ?d < ${dt(y + 1)}) ?a wikibase:sitelinks ?asl . FILTER(?asl >= ${fam.minA}) ${isType('a', fam.types)} ${enLabel('a', 'al')} ?a wdt:P577 ?d2 . } GROUP BY ?a ?asl ?al`;
    let rows;
    try { rows = await sparql(q); } catch (e) { console.warn(`  ${fam.key} ${y}: ${e.message.slice(0, 80)}`); return; }
    const list = rows.filter((r) => r.first && parseInt(r.first, 10) === y).map((r) => ({ id: qid(r.a), label: cleanLabel(r.al), sl: +r.asl })).filter((a) => !BAD_RELEASE.test(a.label));
    addQuestion(fam.key, String(y), list, { famous: fam.famous, weight: 1 });
  }));
  console.log(`${fam.key}: ${famCounts[fam.key] || 0} questions`);
}

// ---------------------------------------------------------------- aliases + output

const ALIAS_MAX = 3;
function goodAlias(alias, label) {
  if (!alias || alias.length > 32 || alias.length < 2) return false;
  if (/[()[\]:;@#]|^\d+$|^Q\d+$/.test(alias)) return false;
  if (alias.split(' ').length > 5) return false;
  const k = normalize(alias);
  return k.length >= 3 && k !== normalize(label);
}
async function fetchAliases(ids) {
  const out = new Map();
  await Promise.all(chunks(ids, 400).map(async (group) => {
    let rows;
    try { rows = await sparql(`SELECT ?a ?alias WHERE { VALUES ?a { ${values(group)} } ?a skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }`); } catch (e) { console.warn(`  aliases: ${e.message.slice(0, 80)}`); return; }
    for (const r of rows) {
      const id = qid(r.a); const e = entities.get(id);
      const alias = cleanLabel(r.alias);
      if (!e || !goodAlias(alias, e.label)) continue;
      if (!out.has(id)) out.set(id, []);
      const list = out.get(id);
      if (list.length < ALIAS_MAX && !list.some((x) => normalize(x) === normalize(alias))) list.push(alias);
    }
  }));
  return out;
}

function tierEnds(n) {
  const cum = [0.10, 0.27, 0.46, 0.66, 0.85, 1];
  const ends = cum.map((c) => Math.round(n * c));
  for (let i = 0; i < 6; i++) ends[i] = Math.max(ends[i], i + 1, i ? ends[i - 1] + 1 : 1);
  for (let i = 5; i >= 0; i--) ends[i] = Math.min(ends[i], n - (5 - i));
  return ends;
}

async function main() {
  const t0 = Date.now();
  await people();
  await films();
  await tv();
  await games();
  await music();
  for (const f of SUBJECT_FAMILIES) await runSubjectFamily(f);
  await regionFamilies();
  for (const f of GROUPED_FAMILIES) await runGroupedFamily(f);
  for (const f of YEAR_FAMILIES) await runYearFamily(f);

  // Same prompt from two families (or two places with one name): keep the better-known subject.
  const byPrompt = new Map();
  for (const q of questions) {
    const k = q.prompt.toLowerCase(); const o = byPrompt.get(k);
    if (!o || q.weight > o.weight || (q.weight === o.weight && q.answers.length > o.answers.length)) byPrompt.set(k, q);
  }
  const final = [...byPrompt.values()].sort((a, b) => (a.fam < b.fam ? -1 : a.fam > b.fam ? 1 : a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0));
  const per = {}; for (const x of final) per[x.fam] = (per[x.fam] || 0) + 1;
  console.log(Object.entries(per).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('\n'));
  console.log(`TOTAL ${final.length} questions`);

  if (SAMPLE) {
    const pick = new Map();
    for (const q of final) { const l = pick.get(q.fam) || []; if (l.length < 4) l.push(q); pick.set(q.fam, l); }
    for (const q of [...pick.values()].flat()) {
      const ends = tierEnds(q.answers.length);
      console.log(`  [${q.answers.length}] ${q.prompt}\n      top: ${q.answers.slice(0, ends[0]).slice(0, 4).map((a) => a.label).join(', ')}\n      deep: ${q.answers.slice(ends[4]).slice(-4).map((a) => a.label).join(', ')}`);
    }
    console.log(`queries ${queries}, cached ${cached}, failed ${failed}`);
    return;
  }

  const used = new Set(); for (const q of final) for (const a of q.answers) used.add(a.id);
  const ids = [...used].sort((a, b) => entities.get(b).sl - entities.get(a).sl || (a < b ? -1 : 1));
  console.log(`fetching aliases for ${ids.length} entities...`);
  const aliases = await fetchAliases(ids);
  const index = new Map(ids.map((id, i) => [id, i]));
  const labels = ids.map((id) => entities.get(id).label);
  const alias = ids.map((id) => (aliases.get(id) || []).join('|'));
  while (alias.length && !alias[alias.length - 1]) alias.pop();
  const humanIdx = ids.map((id, i) => (entities.get(id).human ? i : -1)).filter((i) => i >= 0);
  const delta = (arr) => arr.map((v, i) => (i ? v - arr[i - 1] : v));
  const famKeys = [...new Set(final.map((q) => q.fam))];
  const families = famKeys.map((k) => { const f = FAMS.get(k); return { key: k, category: f.category, template: f.prompt('{}') }; });
  const famIndex = new Map(famKeys.map((k, i) => [k, i]));
  const q = final.map((x) => [famIndex.get(x.fam), x.subject, delta(x.answers.map((a) => index.get(a.id)).sort((a, b) => a - b))]);
  const data = { v: 1, source: 'Wikidata (CC0); popularity = Wikipedia sitelinks', built: new Date().toISOString().slice(0, 10), families, labels, aliases: alias, humans: delta(humanIdx), q };
  const buf = zlib.gzipSync(JSON.stringify(data), { level: 9 });
  fs.writeFileSync(OUT, buf);
  console.log(`${final.length} questions, ${ids.length} entities, ${(buf.length / 1e6).toFixed(2)} MB -> ${OUT}`);
  console.log(`queries ${queries}, cached ${cached}, failed ${failed}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
