// Mixes hand-written category prompts with generated word puzzles.
import { PROMPTS, ROUNDS, rng } from './game.js';
import { randomWordPrompt, countWordPuzzles } from './words.js';

const MIN_LETTER_ANSWERS = 5;

// "Name a fruit" -> "Name a fruit that starts with "P""
export function letterPrompt(base, letter) {
  const tiers = base.tiers.map((list) => list.filter((a) => a.display.toLowerCase().startsWith(letter)));
  return { id: `l:${base.base}:${letter}`, base: base.base, category: base.category, prompt: `${base.prompt} that starts with "${letter.toUpperCase()}"`, tiers };
}
function goodLetterPrompt(p) {
  const n = p.tiers.map((t) => t.length);
  const total = n.reduce((a, b) => a + b, 0);
  return total >= MIN_LETTER_ANSWERS && n[0] + n[1] + n[2] >= 1 && n[3] + n[4] + n[5] >= 2;
}
export function letterVariants(base) {
  const letters = new Set(base.tiers.flat().map((a) => a.display[0].toLowerCase()).filter((c) => /[a-z]/.test(c)));
  return [...letters].sort().map((l) => letterPrompt(base, l)).filter(goodLetterPrompt);
}

function categoryPrompt(r, used) {
  for (let tries = 0; tries < 50; tries++) {
    const base = PROMPTS[Math.floor(r() * PROMPTS.length)];
    if (used.has(base.id)) continue;
    used.add(base.id);
    if (r() < 0.45) return base;
    const variants = letterVariants(base);
    if (variants.length) return variants[Math.floor(r() * variants.length)];
    return base;
  }
  return PROMPTS[0];
}

// Rounds alternate: category, word, category, word... (word puzzles on 2, 4, 6)
// kind: 'mix' (default), 'words' or 'cats'
export function pickPrompts(seed, count = ROUNDS, kind = 'mix') {
  const r = rng(seed);
  const used = new Set();
  const out = [];
  for (let i = 0; i < count; i++) {
    const word = kind === 'words' || (kind === 'mix' && i % 2 === 1);
    out.push(word ? randomWordPrompt(r, used) : categoryPrompt(r, used));
    used.add(out[i].id);
  }
  return out;
}

export function countAllPrompts() {
  const words = countWordPuzzles();
  const categories = PROMPTS.length;
  const letters = PROMPTS.reduce((n, p) => n + letterVariants(p).length, 0);
  const wordTotal = Object.values(words).reduce((a, b) => a + b, 0);
  return { categories, letters, words, wordTotal, total: categories + letters + wordTotal };
}
