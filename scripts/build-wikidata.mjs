// Builds src/data/trivia.json.gz: generated "Name a ___" questions from Wikidata (CC0).
//
//   node scripts/build-wikidata.mjs                 full build
//   node scripts/build-wikidata.mjs --sample        a few subjects per family, printed, nothing written
//   node scripts/build-wikidata.mjs --only a,b      just these families (with --sample, or merges into a full build)
//
// Query results are cached in $OUTLIER_WD_CACHE (default: <tmp>/outlier-wdcache), so a rebuild
// after tuning thresholds does not hit the Wikidata Query Service again.
//
// Popularity = number of Wikipedia sitelinks. Every question needs enough answers and enough
// famous answers; answers are stored most famous first and split into tiers at runtime.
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
const ONLY = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;
const PARALLEL = 3;
const MIN_ANSWERS = 8;
const MAX_ANSWERS = 120;
fs.mkdirSync(CACHE, { recursive: true });

// ---------------------------------------------------------------- SPARQL client

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let active = 0; const waiting = [];
async function slot() { if (active < PARALLEL) { active++; return; } await new Promise((r) => waiting.push(r)); active++; }
function release() { active--; const next = waiting.shift(); if (next) next(); }
let queries = 0; let cached = 0;

async function sparql(query) {
  const key = crypto.createHash('sha1').update(query).digest('hex');
  const file = path.join(CACHE, `${key}.json.gz`);
  if (fs.existsSync(file)) { cached++; return JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); }
  await slot();
  try {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ query }),
        });
      } catch (e) {
        if (attempt >= 6) throw e;
        await sleep(5000 * (attempt + 1)); continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const text = await res.text().catch(() => '');
        if (attempt >= 6) throw new Error(`WDQS ${res.status} after retries: ${text.slice(0, 300)}`);
        const wait = Number(res.headers.get('retry-after')) || 0;
        const timeout = /TimeoutException|timeout/i.test(text);
        if (timeout && attempt >= 2) throw new Error(`WDQS timeout: ${query.slice(0, 300)}`);
        await sleep(Math.max(wait * 1000, 4000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`WDQS ${res.status}: ${(await res.text()).slice(0, 500)}\n${query.slice(0, 500)}`);
      const json = await res.json();
      const rows = json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
      fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(rows)));
      queries++;
      return rows;
    }
  } finally { release(); }
}
const qid = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// ---------------------------------------------------------------- families

// Types used to check what an answer is.
const FILM = 'wd:Q11424 wd:Q202866 wd:Q24869 wd:Q1257444 wd:Q130232 wd:Q157394 wd:Q188473 wd:Q319221 wd:Q842256 wd:Q1054574 wd:Q2484376 wd:Q2973181 wd:Q20650540';
const TV = 'wd:Q5398426 wd:Q581714 wd:Q1259759 wd:Q526877 wd:Q117467246 wd:Q15416 wd:Q1366112 wd:Q63952888 wd:Q21191270';
const SONG = 'wd:Q7366 wd:Q134556 wd:Q105543609';
const ALBUM = 'wd:Q482994 wd:Q208569 wd:Q169930 wd:Q209939';
const BOOK = 'wd:Q7725634 wd:Q8261 wd:Q571 wd:Q47461344 wd:Q149537 wd:Q1279564 wd:Q12106333 wd:Q725377';
const GAME = 'wd:Q7889 wd:Q4393107';
const ACTOR_OCC = 'wd:Q33999 wd:Q10800557 wd:Q10798782 wd:Q2405480 wd:Q2259451';
const MUSICIAN_OCC = 'wd:Q177220 wd:Q2252262 wd:Q639669 wd:Q488205 wd:Q36834 wd:Q753110 wd:Q855091 wd:Q386854';
const BAND = 'wd:Q215380 wd:Q5741069 wd:Q216337 wd:Q2088357 wd:Q9212979 wd:Q641066 wd:Q56816954 wd:Q281643';
const CAR = 'wd:Q3231690 wd:Q1420 wd:Q17005461 wd:Q59773381';
const isType = (v, types) => `?${v} wdt:P31 ?${v}type . VALUES ?${v}type { ${types} }${types === FILM ? ` FILTER NOT EXISTS { ?${v} wdt:P31 wd:Q93204 }` : ''}`;
const enLabel = (v, out) => `?${v} rdfs:label ?${out} . FILTER(LANG(?${out}) = "en")`;
const year = (v) => `OPTIONAL { ?${v} wdt:P577 ?${v}date . }`;

// Each family: subjects() lists the things a question is about (?s ?sl ?label [?date]),
// edge links ?s to its answers ?a. minA: answer sitelinks floor. famous: sitelinks an answer
// needs to count as well known (each question needs FAMOUS_NEEDED of those).
const SPORT_TEAMS = [
  ['soccer', 'wd:Q476028 wd:Q103229495', 30],
  ['national', 'wd:Q6979593', 30],
  ['basketball', 'wd:Q13393265', 20],
  ['football', 'wd:Q17156793', 20],
  ['baseball', 'wd:Q13027888', 20],
  ['hockey', 'wd:Q4498974', 20],
];

const OCCUPATIONS = [
  // [key, noun, occupation ids, answer floor]
  ['actor', 'an actor', ACTOR_OCC, 25],
  ['singer', 'a singer', 'wd:Q177220 wd:Q488205 wd:Q2865819', 25],
  ['rapper', 'a rapper', 'wd:Q2252262', 15],
  ['footballer', 'a soccer player', 'wd:Q937857', 30],
  ['basketball', 'a basketball player', 'wd:Q3665646', 20],
  ['tennis', 'a tennis player', 'wd:Q10833314', 30],
  ['f1', 'a Formula One driver', 'wd:Q10841764', 20],
  ['comedian', 'a comedian', 'wd:Q245068 wd:Q18545066', 15],
  ['director', 'a film director', 'wd:Q2526255', 25],
  ['writer', 'a writer', 'wd:Q36180 wd:Q6625963 wd:Q49757', 30],
  ['painter', 'a painter', 'wd:Q1028181', 30],
  ['youtuber', 'a YouTuber', 'wd:Q17125263', 10],
  ['model', 'a model', 'wd:Q4610556', 20],
  ['boxer', 'a boxer', 'wd:Q11338576', 15],
  ['mma', 'an MMA fighter', 'wd:Q11607585', 10],
  ['cricketer', 'a cricketer', 'wd:Q12299841', 15],
  ['golfer', 'a golfer', 'wd:Q13156709', 15],
  ['swimmer', 'a swimmer', 'wd:Q10843402', 25],
  ['sprinter', 'a track and field athlete', 'wd:Q11513337 wd:Q4009406', 25],
  ['cyclist', 'a cyclist', 'wd:Q2309784', 20],
  ['hockey', 'a hockey player', 'wd:Q11774891', 15],
  ['baseball', 'a baseball player', 'wd:Q10871364', 15],
  ['nfl', 'an American football player', 'wd:Q19204627', 15],
  ['astronaut', 'an astronaut', 'wd:Q11631', 15],
  ['chef', 'a chef', 'wd:Q3499072', 10],
  ['wrestler', 'a pro wrestler', 'wd:Q13474373', 10],
  ['skier', 'a skier', 'wd:Q4144610 wd:Q13382576', 20],
  ['dj', 'a DJ', 'wd:Q130857 wd:Q183945', 15],
  ['scientist', 'a scientist', 'wd:Q901 wd:Q169470 wd:Q593644 wd:Q864503', 40],
  ['composer', 'a composer', 'wd:Q36834', 30],
  ['poet', 'a poet', 'wd:Q49757', 30],
  ['architect', 'an architect', 'wd:Q42973', 25],
  ['fashion', 'a fashion designer', 'wd:Q3501317', 15],
  ['racing', 'a racing driver', 'wd:Q378622', 25],
  ['volleyball', 'a volleyball player', 'wd:Q15117302', 15],
  ['gymnast', 'a gymnast', 'wd:Q16947675 wd:Q13381572', 20],
  ['skater', 'a figure skater', 'wd:Q13219587', 20],
  ['chess', 'a chess player', 'wd:Q10873124', 20],
];

const FAMILIES = [
  {
    key: 'film-cast', category: 'movies', prompt: (s) => `Name an actor in ${s}`, human: true,
    subjects: () => `SELECT ?s ?sl ?label (MIN(?d) AS ?date) WHERE { ?s wdt:P31 ?t . VALUES ?t { ${FILM} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 35) ${enLabel('s', 'label')} OPTIONAL { ?s wdt:P577 ?d } } GROUP BY ?s ?sl ?label`,
    edge: '?s wdt:P161 ?a .', minA: 5, famous: 30, withYear: true,
  },
  {
    key: 'actor-films', category: 'movies', prompt: (s) => `Name a movie starring ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P106 ?o . VALUES ?o { ${ACTOR_OCC} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 40) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P161 ?s . ${isType('a', FILM)}`, minA: 5, famous: 30,
  },
  {
    key: 'director-films', category: 'movies', prompt: (s) => `Name a movie directed by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P106 wd:Q2526255 . ?s wikibase:sitelinks ?sl . FILTER(?sl >= 35) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P57 ?s . ${isType('a', FILM)}`, minA: 5, famous: 25,
  },
  {
    key: 'composer-films', category: 'movies', prompt: (s) => `Name a movie with music by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P106 wd:Q1415090 . ?s wikibase:sitelinks ?sl . FILTER(?sl >= 35) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P86 ?s . ${isType('a', FILM)}`, minA: 8, famous: 30,
  },
  {
    key: 'tv-cast', category: 'tv', prompt: (s) => `Name an actor in ${s}`, human: true,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 ?t . VALUES ?t { ${TV} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 20) ${enLabel('s', 'label')} }`,
    edge: '?s wdt:P161 ?a .', minA: 5, famous: 25, tvSuffix: true,
  },
  {
    key: 'actor-tv', category: 'tv', prompt: (s) => `Name a TV show with ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P106 ?o . VALUES ?o { ${ACTOR_OCC} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 40) ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P161 ?s . ${isType('a', TV)}`, minA: 5, famous: 20,
  },
  {
    key: 'network-tv', category: 'tv', prompt: (s) => `Name a TV show that aired on ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P449 ?s . ?s wikibase:sitelinks ?sl . FILTER(?sl >= 15) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 15)`,
    edge: `?a wdt:P449 ?s . ${isType('a', TV)}`, minA: 8, famous: 25,
  },
  {
    key: 'artist-songs', category: 'music', prompt: (s) => `Name a song by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P175 ?s . ${isType('x', SONG)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 20) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: `?a wdt:P175 ?s . ${isType('a', SONG)}`, minA: 2, famous: 15, release: true,
  },
  {
    key: 'artist-albums', category: 'music', prompt: (s) => `Name an album by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P175 ?s . ${isType('x', ALBUM)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: `?a wdt:P175 ?s . ${isType('a', ALBUM)}`, minA: 2, famous: 12, release: true,
  },
  {
    key: 'band-members', category: 'music', prompt: (s) => `Name a member of ${s}`, human: true,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P463 ?s . ?s wdt:P31 ?t . VALUES ?t { ${BAND} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: '{ ?a wdt:P463 ?s } UNION { ?s wdt:P527 ?a . ?a wdt:P31 wd:Q5 }', minA: 3, famous: 15,
  },
  {
    key: 'country-bands', category: 'music', prompt: (s) => `Name a band from ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 wd:Q6256 . ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: `{ ?a wdt:P495 ?s } UNION { ?a wdt:P17 ?s } ?a wdt:P31 ?at . VALUES ?at { ${BAND} }`, minA: 12, famous: 40,
  },
  ...SPORT_TEAMS.map(([sport, types, floor]) => ({
    key: `team-players-${sport}`, category: 'sports', human: true,
    prompt: (s) => (sport === 'national' ? `Name a player who played for the ${s}` : `Name a player who played for ${s}`),
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 ?t . VALUES ?t { ${types} } ?s wikibase:sitelinks ?sl . FILTER(?sl >= ${floor}) ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P54 ?s .', minA: sport === 'soccer' || sport === 'national' ? 8 : 5, famous: 25,
  })),
  {
    key: 'league-teams', category: 'sports', prompt: (s) => `Name a team in the ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P118 ?s . ?x wdt:P31 ?xt . VALUES ?xt { wd:Q476028 wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 wd:Q12973014 wd:Q847017 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 25) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: '?a wdt:P118 ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q476028 wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 wd:Q12973014 wd:Q847017 wd:Q103229495 }', minA: 5, famous: 25,
  },
  {
    key: 'country-cities', category: 'places', prompt: (s) => `Name a city in ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 wd:Q6256 . ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P17 ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q515 wd:Q1549591 wd:Q5119 wd:Q1637706 wd:Q200250 wd:Q1093829 wd:Q7930989 wd:Q3957 wd:Q484170 wd:Q22865 wd:Q42744322 wd:Q747074 wd:Q1767829 wd:Q15284 wd:Q11618417 wd:Q12813115 wd:Q902814 wd:Q1066984 wd:Q1115575 wd:Q13218690 wd:Q1956371 wd:Q11828004 wd:Q55488 } ?a wdt:P1082 ?pop . FILTER(?pop >= 30000)', minA: 15, famous: 50,
  },
  {
    key: 'region-cities', category: 'places', prompt: (s) => `Name a city in ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { VALUES ?c { wd:Q30 wd:Q16 wd:Q408 wd:Q145 wd:Q183 wd:Q142 wd:Q38 wd:Q29 wd:Q17 wd:Q148 wd:Q668 wd:Q155 wd:Q96 wd:Q159 wd:Q414 wd:Q252 wd:Q884 wd:Q43 wd:Q55 wd:Q36 wd:Q45 wd:Q40 wd:Q39 wd:Q33 wd:Q34 wd:Q20 wd:Q35 wd:Q31 wd:Q258 wd:Q117 wd:Q115 wd:Q1033 wd:Q79 wd:Q928 wd:Q869 wd:Q843 wd:Q298 wd:Q739 wd:Q419 wd:Q717 } ?c wdt:P150 ?s . ?s wikibase:sitelinks ?sl . FILTER(?sl >= 40) ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P131+ ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q515 wd:Q1549591 wd:Q5119 wd:Q1637706 wd:Q200250 wd:Q1093829 wd:Q7930989 wd:Q3957 wd:Q484170 wd:Q22865 wd:Q42744322 wd:Q747074 wd:Q1767829 wd:Q15284 wd:Q11618417 wd:Q12813115 wd:Q902814 wd:Q1066984 wd:Q1115575 wd:Q13218690 wd:Q1956371 wd:Q11828004 wd:Q55488 wd:Q62049 } ?a wdt:P1082 ?pop . FILTER(?pop >= 10000)', minA: 15, famous: 60, batch: 10,
  },
  {
    key: 'continent-countries', category: 'places', prompt: (s) => `Name a country in ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { VALUES ?s { wd:Q15 wd:Q46 wd:Q48 wd:Q49 wd:Q18 wd:Q538 wd:Q27611 wd:Q7204 wd:Q4412 wd:Q27394 wd:Q27381 wd:Q12585 wd:Q27449 wd:Q27407 wd:Q771405 wd:Q27468 wd:Q11708 wd:Q7204 wd:Q19060 wd:Q2017699 } ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '{ ?a wdt:P30 ?s } UNION { ?a wdt:P361 ?s } ?a wdt:P31 wd:Q6256 .', minA: 50, famous: 200,
  },
  {
    key: 'city-people', category: 'people', prompt: (s) => `Name a famous person born in ${s}`, human: true,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 ?t . VALUES ?t { wd:Q515 wd:Q1549591 wd:Q5119 wd:Q1637706 wd:Q200250 wd:Q1093829 } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 80) ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P19 ?s .', minA: 40, famous: 80,
  },
  ...OCCUPATIONS.map(([key, noun, occ, floor]) => ({
    key: `country-${key}`, category: 'people', prompt: (s) => `Name ${noun} from ${s}`, human: true,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 wd:Q6256 . ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: `?a wdt:P27 ?s . ?a wdt:P106 ?occ . VALUES ?occ { ${occ} }`, minA: floor, famous: floor * 2, batch: 4,
  })),
  {
    key: 'author-books', category: 'books', prompt: (s) => `Name a book by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P50 ?s . ${isType('x', BOOK)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 30) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(?x) >= 8)`,
    edge: `?a wdt:P50 ?s . ${isType('a', BOOK)}`, minA: 2, famous: 15,
  },
  {
    key: 'developer-games', category: 'games', prompt: (s) => `Name a video game made by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { { ?x wdt:P178 ?s } UNION { ?x wdt:P123 ?s } ${isType('x', GAME)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 12) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: `{ ?a wdt:P178 ?s } UNION { ?a wdt:P123 ?s } ${isType('a', GAME)}`, minA: 3, famous: 20,
  },
  {
    key: 'series-games', category: 'games', prompt: (s) => `Name a game in the ${s} series`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P179 ?s . ${isType('x', GAME)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 8) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: `?a wdt:P179 ?s . ${isType('a', GAME)}`, minA: 1, famous: 15,
  },
  {
    key: 'series-films', category: 'movies', prompt: (s) => `Name a movie in the ${s} series`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P179 ?s . ${isType('x', FILM)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 8) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: `?a wdt:P179 ?s . ${isType('a', FILM)}`, minA: 1, famous: 20,
  },
  {
    key: 'work-characters', category: 'culture', prompt: (s) => `Name a character from ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { { ?x wdt:P1441 ?s } UNION { ?x wdt:P1080 ?s } ?s wikibase:sitelinks ?sl . FILTER(?sl >= 20) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: '{ ?a wdt:P1441 ?s } UNION { ?a wdt:P1080 ?s } FILTER NOT EXISTS { ?a wdt:P31 wd:Q5 }', minA: 1, famous: 8, famousNeeded: 3,
  },
  {
    key: 'maker-cars', category: 'things', prompt: (s) => `Name a car made by ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?x wdt:P176 ?s . ${isType('x', CAR)} ?s wikibase:sitelinks ?sl . FILTER(?sl >= 15) ${enLabel('s', 'label')} } GROUP BY ?s ?sl ?label HAVING(COUNT(DISTINCT ?x) >= 8)`,
    edge: `?a wdt:P176 ?s . ${isType('a', CAR)}`, minA: 2, famous: 12,
  },
  {
    key: 'country-dishes', category: 'food', prompt: (s) => `Name a food or dish from ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { ?s wdt:P31 wd:Q6256 . ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '{ ?a wdt:P495 ?s } UNION { ?a wdt:P2012 ?c . ?c wdt:P17 ?s } { ?a wdt:P31 ?at } UNION { ?a wdt:P279 ?at } VALUES ?at { wd:Q746549 wd:Q2095 wd:Q19861951 wd:Q178359 wd:Q11004 wd:Q13360264 wd:Q1778821 wd:Q40050 wd:Q8148 wd:Q182940 wd:Q81799 wd:Q10943 wd:Q16917 wd:Q1440104 }', minA: 3, famous: 15,
  },
  {
    key: 'country-universities', category: 'places', prompt: (s) => `Name a university in ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { VALUES ?s { wd:Q30 wd:Q16 wd:Q145 wd:Q408 wd:Q183 wd:Q142 wd:Q38 wd:Q29 wd:Q17 wd:Q148 wd:Q668 wd:Q155 wd:Q96 wd:Q159 wd:Q884 wd:Q27 wd:Q664 wd:Q39 wd:Q55 wd:Q31 } ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P17 ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q3918 wd:Q902104 wd:Q875538 wd:Q15936437 }', minA: 25, famous: 60,
  },
  {
    key: 'state-universities', category: 'places', prompt: (s) => `Name a college in ${s}`,
    subjects: () => `SELECT ?s ?sl ?label WHERE { wd:Q30 wdt:P150 ?s . ?s wdt:P31 wd:Q35657 . ?s wikibase:sitelinks ?sl . ${enLabel('s', 'label')} }`,
    edge: '?a wdt:P131+ ?s . ?a wdt:P31 ?at . VALUES ?at { wd:Q3918 wd:Q902104 wd:Q875538 wd:Q15936437 wd:Q23002054 wd:Q189004 wd:Q1371037 }', minA: 8, famous: 25, batch: 10,
  },
];

// Year/decade families: no subject entity, the subject is a number.
const YEAR_FAMILIES = [
  { key: 'year-films', category: 'movies', prompt: (y) => `Name a movie released in ${y}`, from: 1930, to: 2025, types: FILM, prop: 'P577', minA: 25, famous: 60 },
  { key: 'year-songs', category: 'music', prompt: (y) => `Name a song released in ${y}`, from: 1955, to: 2025, types: SONG, prop: 'P577', minA: 10, famous: 30, release: true },
  { key: 'year-albums', category: 'music', prompt: (y) => `Name an album released in ${y}`, from: 1960, to: 2025, types: ALBUM, prop: 'P577', minA: 15, famous: 35, release: true },
  { key: 'year-games', category: 'games', prompt: (y) => `Name a video game released in ${y}`, from: 1980, to: 2025, types: GAME, prop: 'P577', minA: 15, famous: 35 },
  { key: 'year-tv', category: 'tv', prompt: (y) => `Name a TV show that premiered in ${y}`, from: 1950, to: 2025, types: TV, prop: 'P580', minA: 15, famous: 35 },
  { key: 'year-people', category: 'people', prompt: (y) => `Name a famous person born in ${y}`, from: 1900, to: 2005, types: 'wd:Q5', prop: 'P569', minA: 70, famous: 120, human: true },
];
const DECADE_FAMILIES = OCCUPATIONS.slice(0, 26).map(([key, noun, occ, floor]) => ({
  key: `decade-${key}`, category: 'people', prompt: (d) => `Name ${noun} born in the ${d}s`, from: 1900, to: 2000, step: 10,
  types: 'wd:Q5', prop: 'P569', occ, minA: floor, famous: floor * 2, human: true,
}));

// ---------------------------------------------------------------- collection

const FAMOUS_NEEDED = 3;
const BAD_LABEL = /^(Q\d+|L\d+|P\d+)$|^\d+$|\b(list of|discography|filmography|season \d)\b/i;
// Compilations, remixes and reissues are not what anyone means by "an album by".
const BAD_RELEASE = /\b(remix(es)?|greatest hits|best of|the collection|collection|anthology|vol\.|volume \d|live (at|in|from)|edition|demos?|b-sides|essential|deluxe|hits|unplugged|box set|instrumentals?|karaoke|acoustic|mix\b|edit\b)/i;
function cleanLabel(s) { return s.replace(/\s+/g, ' ').trim(); }
function goodLabel(s) { return s && s.length <= 60 && !BAD_LABEL.test(s) && normalize(s).length >= 1 && /[A-Za-z0-9]/.test(s); }

const entities = new Map(); // qid -> { label, sl, human }
function noteEntity(id, label, sl, human) {
  const e = entities.get(id);
  if (!e) entities.set(id, { label, sl, human: !!human });
  else { if (sl > e.sl) e.sl = sl; if (human) e.human = true; }
}

// Turns raw answers into an ordered, de-duplicated, filtered list or null.
function finishQuestion(fam, answers) {
  const seen = new Set(); const out = [];
  answers.sort((x, y) => y.sl - x.sl || (x.id < y.id ? -1 : 1));
  for (const a of answers) {
    const k = normalize(a.label);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(a);
    if (out.length >= MAX_ANSWERS) break;
  }
  if (out.length < MIN_ANSWERS) return null;
  if (out.filter((a) => a.sl >= fam.famous).length < (fam.famousNeeded || FAMOUS_NEEDED)) return null;
  return out;
}

function pickSample(list, n) {
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, i) => list[Math.floor((i * (list.length - 1)) / (n - 1))]);
}

async function runFamily(fam) {
  const t0 = Date.now();
  let subjects = (await sparql(fam.subjects())).map((r) => ({ id: qid(r.s), sl: +r.sl, label: cleanLabel(r.label), date: r.date }));
  const dedup = new Map(); for (const s of subjects) if (!dedup.has(s.id)) dedup.set(s.id, s);
  subjects = [...dedup.values()].filter((s) => goodLabel(s.label)).sort((a, b) => b.sl - a.sl);
  if (SAMPLE) subjects = pickSample(subjects, 10);
  const edges = new Map(); // subject -> Map(answer -> {id,label,sl})
  const batch = fam.batch || 150;
  await Promise.all(chunks(subjects, batch).map(async (group) => {
    const q = `SELECT DISTINCT ?s ?a ?asl ?al WHERE { VALUES ?s { ${group.map((s) => `wd:${s.id}`).join(' ')} } ${fam.edge} ?a wikibase:sitelinks ?asl . FILTER(?asl >= ${fam.minA}) ${enLabel('a', 'al')} }`;
    let rows;
    try { rows = await sparql(q); } catch (e) {
      if (group.length === 1) { console.warn(`  skip ${group[0].label}: ${e.message.slice(0, 80)}`); return; }
      // split and retry smaller
      const halves = chunks(group, Math.ceil(group.length / 4));
      rows = [];
      for (const h of halves) {
        const qq = q.replace(/VALUES \?s \{[^}]*\}/, `VALUES ?s { ${h.map((s) => `wd:${s.id}`).join(' ')} }`);
        try { rows.push(...await sparql(qq)); } catch (e2) { console.warn(`  skip batch of ${h.length}: ${e2.message.slice(0, 80)}`); }
      }
    }
    for (const r of rows) {
      const s = qid(r.s); const a = qid(r.a); const label = cleanLabel(r.al);
      if (s === a || !goodLabel(label) || (fam.release && BAD_RELEASE.test(label))) continue;
      if (!edges.has(s)) edges.set(s, new Map());
      edges.get(s).set(a, { id: a, label, sl: +r.asl });
    }
  }));
  const questions = [];
  for (const s of subjects) {
    const m = edges.get(s.id); if (!m) continue;
    const answers = finishQuestion(fam, [...m.values()]);
    if (!answers) continue;
    let text = s.label;
    if (fam.withYear && s.date) text = `${s.label} (${s.date.slice(0, 4)})`;
    if (fam.tvSuffix) text = `the TV show ${s.label}`;
    for (const a of answers) noteEntity(a.id, a.label, a.sl, fam.human);
    questions.push({ fam: fam.key, subject: text, prompt: fam.prompt(text), answers });
  }
  console.log(`${fam.key}: ${subjects.length} subjects -> ${questions.length} questions (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  return questions;
}

async function runYearFamily(fam) {
  const t0 = Date.now();
  const step = fam.step || 1;
  let years = []; for (let y = fam.from; y <= fam.to; y += step) years.push(y);
  if (SAMPLE) years = pickSample(years, 6);
  const questions = [];
  await Promise.all(years.map(async (y) => {
    const end = y + step;
    const occ = fam.occ ? `?a wdt:P106 ?occ . VALUES ?occ { ${fam.occ} }` : '';
    const q = `SELECT DISTINCT ?a ?asl ?al WHERE { ?a wdt:${fam.prop} ?d . FILTER(?d >= "${y}-01-01T00:00:00Z"^^xsd:dateTime && ?d < "${end}-01-01T00:00:00Z"^^xsd:dateTime) ?a wikibase:sitelinks ?asl . FILTER(?asl >= ${fam.minA}) ?a wdt:P31 ?at . VALUES ?at { ${fam.types} } ${occ} ${enLabel('a', 'al')} }`;
    let rows;
    try { rows = await sparql(q); } catch (e) { console.warn(`  skip ${fam.key} ${y}: ${e.message.slice(0, 80)}`); return; }
    const m = new Map();
    for (const r of rows) { const a = qid(r.a); const label = cleanLabel(r.al); if (goodLabel(label) && !(fam.release && BAD_RELEASE.test(label))) m.set(a, { id: a, label, sl: +r.asl }); }
    const answers = finishQuestion(fam, [...m.values()]);
    if (!answers) return;
    for (const a of answers) noteEntity(a.id, a.label, a.sl, fam.human);
    questions.push({ fam: fam.key, subject: String(y), prompt: fam.prompt(y), answers });
  }));
  console.log(`${fam.key}: ${years.length} periods -> ${questions.length} questions (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  return questions;
}

// ---------------------------------------------------------------- aliases

const ALIAS_MAX = 3;
function goodAlias(alias, label) {
  if (!alias || alias.length > 32 || alias.length < 2) return false;
  if (/[()\[\]:;@#]|^\d+$|^Q\d+$/.test(alias)) return false;
  if (alias.split(' ').length > 5) return false;
  const k = normalize(alias);
  if (k.length < 3 || k === normalize(label)) return false;
  return true;
}
async function fetchAliases(ids) {
  const out = new Map();
  await Promise.all(chunks(ids, 400).map(async (group) => {
    const rows = await sparql(`SELECT ?a ?alias WHERE { VALUES ?a { ${group.map((i) => `wd:${i}`).join(' ')} } ?a skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }`);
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

// ---------------------------------------------------------------- main

function tiersOf(n) {
  const cum = [0.10, 0.27, 0.46, 0.66, 0.85, 1];
  const ends = cum.map((c) => Math.round(n * c));
  for (let i = 0; i < 6; i++) ends[i] = Math.max(ends[i], i + 1, i ? ends[i - 1] + 1 : 1);
  for (let i = 5; i >= 0; i--) ends[i] = Math.min(ends[i], n - (5 - i));
  return ends;
}

async function main() {
  const t0 = Date.now();
  const fams = FAMILIES.filter((f) => !ONLY || ONLY.has(f.key));
  const yfams = [...YEAR_FAMILIES, ...DECADE_FAMILIES].filter((f) => !ONLY || ONLY.has(f.key));
  const all = [];
  for (const f of fams) {
    try { all.push(...await runFamily(f)); } catch (e) { console.warn(`FAMILY ${f.key} FAILED: ${e.message.slice(0, 300)}`); }
  }
  for (const f of yfams) {
    try { all.push(...await runYearFamily(f)); } catch (e) { console.warn(`FAMILY ${f.key} FAILED: ${e.message.slice(0, 300)}`); }
  }
  if (SAMPLE) {
    for (const q of all) {
      const ends = tiersOf(q.answers.length);
      const t0s = q.answers.slice(0, ends[0]).map((a) => a.label).slice(0, 4).join(', ');
      const t5s = q.answers.slice(ends[4]).map((a) => a.label).slice(-4).join(', ');
      console.log(`  [${q.answers.length}] ${q.prompt}\n      top: ${t0s}\n      deep: ${t5s}`);
    }
    console.log(`queries ${queries}, cached ${cached}`);
    return;
  }
  // Dedup questions with identical prompts (keep the one with more answers).
  const byPrompt = new Map();
  for (const q of all) { const k = q.prompt.toLowerCase(); const o = byPrompt.get(k); if (!o || q.answers.length > o.answers.length) byPrompt.set(k, q); }
  const questions = [...byPrompt.values()].sort((a, b) => (a.fam < b.fam ? -1 : a.fam > b.fam ? 1 : a.subject < b.subject ? -1 : 1));

  const used = new Set(); for (const q of questions) for (const a of q.answers) used.add(a.id);
  const ids = [...used].sort((a, b) => entities.get(b).sl - entities.get(a).sl || (a < b ? -1 : 1));
  console.log(`fetching aliases for ${ids.length} entities...`);
  const aliases = await fetchAliases(ids);
  const index = new Map(ids.map((id, i) => [id, i]));
  const labels = ids.map((id) => entities.get(id).label);
  const alias = ids.map((id) => (aliases.get(id) || []).join('|'));
  // humans: delta-encoded sorted indices
  const humanIdx = ids.map((id, i) => (entities.get(id).human ? i : -1)).filter((i) => i >= 0);
  const delta = (arr) => arr.map((v, i) => (i ? v - arr[i - 1] : v));
  const famKeys = [...new Set(questions.map((q) => q.fam))];
  const famDefs = [...FAMILIES, ...YEAR_FAMILIES, ...DECADE_FAMILIES];
  const families = famKeys.map((k) => { const f = famDefs.find((x) => x.key === k); return { key: k, category: f.category, template: f.prompt('{}') }; });
  const famIndex = new Map(famKeys.map((k, i) => [k, i]));
  const q = questions.map((x) => [famIndex.get(x.fam), x.subject, delta(x.answers.map((a) => index.get(a.id)).sort((a, b) => a - b))]);
  // trim trailing empty aliases
  while (alias.length && !alias[alias.length - 1]) alias.pop();
  const data = { v: 1, source: 'Wikidata (CC0), popularity by Wikipedia sitelinks', built: new Date().toISOString().slice(0, 10), families, labels, aliases: alias, humans: delta(humanIdx), q };
  const buf = zlib.gzipSync(JSON.stringify(data), { level: 9 });
  fs.writeFileSync(OUT, buf);
  const per = {}; for (const x of questions) per[x.fam] = (per[x.fam] || 0) + 1;
  console.log(per);
  console.log(`${questions.length} questions, ${ids.length} entities, ${(buf.length / 1e6).toFixed(2)} MB -> ${OUT}`);
  console.log(`queries ${queries}, cached ${cached}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
