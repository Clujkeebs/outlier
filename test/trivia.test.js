import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, matchAnswer, rng } from '../src/game.js';
import { countTrivia, triviaPrompt, randomTriviaPrompt, tierEnds } from '../src/trivia.js';

test('trivia bank has at least 100k generated questions', () => {
  assert.ok(countTrivia() >= 100000, `only ${countTrivia()} trivia questions`);
});

test('tier split: every tier gets at least one answer, top ~10%, bottom ~15%', () => {
  for (let n = 8; n <= 120; n++) {
    const ends = tierEnds(n);
    assert.equal(ends.length, TIERS.length);
    assert.equal(ends[5], n);
    for (let i = 0; i < 6; i++) assert.ok(ends[i] > (i ? ends[i - 1] : 0), `n=${n}`);
  }
  assert.deepEqual(tierEnds(100), [10, 27, 46, 66, 85, 100]);
});

test('200 random trivia prompts are well formed and answerable', () => {
  const r = rng(12345);
  const used = new Set();
  for (let i = 0; i < 200; i++) {
    const p = randomTriviaPrompt(r, used);
    used.add(p.id);
    assert.match(p.id, /^t:\d+$/);
    assert.match(p.prompt, /^Name /);
    assert.ok(p.category);
    assert.equal(p.tiers.length, TIERS.length, p.prompt);
    for (const t of p.tiers) assert.ok(t.length > 0, `${p.prompt} has an empty tier`);
    const answers = p.tiers.flat();
    assert.ok(answers.length >= 8, `${p.prompt} has ${answers.length} answers`);
    const first = p.tiers[0][0];
    const hit = matchAnswer(p, first.display);
    assert.ok(hit, `${p.prompt}: "${first.display}" not accepted`);
    assert.equal(hit.tier, 0);
    const deep = p.tiers[5][p.tiers[5].length - 1];
    assert.equal(matchAnswer(p, deep.display).tier, 5, `${p.prompt}: ${deep.display}`);
    assert.equal(matchAnswer(p, 'zzqx not an answer'), null);
  }
});

test('same seed gives the same trivia prompts', () => {
  const a = randomTriviaPrompt(rng(7)); const b = randomTriviaPrompt(rng(7));
  assert.equal(a.id, b.id);
  assert.deepEqual(triviaPrompt(0).tiers, triviaPrompt(0).tiers);
});
