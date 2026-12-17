// Builds src/data/words.txt.gz from a SCOWL release (http://wordlist.aspell.net/).
// usage: node scripts/build-words.mjs /path/to/scowl-2020.12.07
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-words.mjs <scowl dir>'); process.exit(1); }
const LEVELS = [10, 20, 35, 40, 50, 55, 60, 70, 80];
// Slurs and sexual terms never appear as prompts, answers or examples.
const BLOCK_PREFIX = /^(nigg|nigr|faggot|kike|wetback|trann|retard|cunt|twat|whore|slut|rapist|dildo|jizz|masturb|porn|fuck|shit|wank|pedophil|paedophil|molest|raghead|towelhead|beaner|darkie)/;
const BLOCK_WORDS = new Set('fag fags dyke dykes spic spics chink chinks gook gooks cock cocks dick dicks pussy pussies penis penises vagina vaginas clit clitoris cum semen sperm orgasm orgasms bitch bitches bitchy bastard bastards piss pissed pissing tits titties boob boobs negro negroes coon coons honky paki kraut krauts polack wop wops dago dagos jap japs homo homos queer queers lesbo sodomy sodomite anal anus scrotum testicle testicles horny nipple nipples incest nazi nazis hitler rape raped rapes raping erection erections crap'.split(' '));
const BLOCK = { test: (w) => BLOCK_PREFIX.test(w) || BLOCK_WORDS.has(w) };
const seen = new Set();
const sections = [];
for (const lvl of LEVELS) {
  const words = [];
  for (const f of [`english-words.${lvl}`, `american-words.${lvl}`]) {
    const p = path.join(dir, 'final', f);
    if (!fs.existsSync(p)) continue;
    for (const w of fs.readFileSync(p, 'latin1').split('\n')) {
      if (!/^[a-z]{3,15}$/.test(w) || seen.has(w) || BLOCK.test(w)) continue;
      seen.add(w); words.push(w);
    }
  }
  words.sort();
  sections.push(`#${lvl}\n${words.join('\n')}`);
  console.log(lvl, words.length);
}
const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'data', 'words.txt.gz');
fs.writeFileSync(out, zlib.gzipSync(sections.join('\n') + '\n', { level: 9 }));
fs.copyFileSync(path.join(dir, 'Copyright'), path.join(path.dirname(out), 'SCOWL-LICENSE.txt'));
console.log('wrote', out, fs.statSync(out).size, 'bytes,', seen.size, 'words');
