import test from 'node:test';
import assert from 'node:assert/strict';
import { PROMPTS, TIERS, matchAnswer, scoreRounds, encodeChallenge, decodeChallenge, dailySeed, dayNumber, normalize } from '../src/game.js';
import { pickPrompts, countAllPrompts, letterVariants } from '../src/prompts.js';
import { buildWordPrompt, dictionary } from '../src/words.js';
import { freshSave } from '../src/store.js';
import { recordGame, levelFor } from '../src/unlocks.js';

const fruit = PROMPTS.find((p) => p.prompt === 'Name a fruit');

test('every hand-written prompt has six tiers and answers', () => {
  assert.ok(PROMPTS.length >= 50);
  for (const p of PROMPTS) {
    assert.equal(p.tiers.length, TIERS.length, p.prompt);
    for (const t of p.tiers) assert.ok(t.length > 0, `${p.prompt} has an empty tier`);
  }
});

test('matching: exact, aliases, plurals, typos, articles', () => {
  assert.equal(matchAnswer(fruit, 'Apple').tier, 0);
  assert.equal(matchAnswer(fruit, 'apples').tier, 0);
  assert.equal(matchAnswer(fruit, 'the jabuticaba').tier, 5);
  assert.equal(matchAnswer(fruit, 'jabuticabba').tier, 5); // typo
  assert.equal(matchAnswer(fruit, 'starfruit').display, 'star fruit');
  assert.equal(matchAnswer(fruit, 'Lychée').tier, 4);
  assert.equal(matchAnswer(fruit, 'car'), null);
  assert.equal(matchAnswer(fruit, ''), null);
});

test('word puzzles accept dictionary words exactly and rank by commonness', () => {
  const p = buildWordPrompt('contains', 'ght');
  assert.equal(matchAnswer(p, 'light').tier, 0);
  assert.ok(matchAnswer(p, 'bight').tier >= 3);
  assert.equal(matchAnswer(p, 'lihgt'), null); // no fuzzy matching on word puzzles
  assert.equal(matchAnswer(p, 'apple'), null);
});

test('blocked words never appear in the dictionary', () => {
  const { byWord } = dictionary();
  for (const w of ['fuck', 'shit', 'cunt']) assert.equal(byWord.has(w), false, w);
  for (const w of ['cumin', 'analysis', 'spice', 'cockpit', 'scrap']) assert.equal(byWord.has(w), true, w);
});

test('over 100,000 distinct prompts are reachable', () => {
  const c = countAllPrompts();
  assert.ok(c.total >= 100000, `only ${c.total}`);
});

test('daily prompts are the same for everyone on a date and differ across dates', () => {
  const a = pickPrompts(dailySeed('2026-12-17')).map((p) => p.id);
  const b = pickPrompts(dailySeed('2026-12-17')).map((p) => p.id);
  const c = pickPrompts(dailySeed('2026-12-18')).map((p) => p.id);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(new Set(a).size, 7);
  assert.equal(dayNumber('2026-12-17'), 1);
  assert.equal(dayNumber('2027-01-01'), 16);
});

test('every generated game has seven answerable prompts', () => {
  for (let seed = 0; seed < 40; seed++) {
    for (const p of pickPrompts(seed)) {
      const any = p.tiers.flat()[0];
      assert.ok(any, p.prompt);
      assert.ok(matchAnswer(p, any.display), `${p.prompt}: ${any.display}`);
    }
  }
});

test('letter variants keep only matching answers', () => {
  for (const v of letterVariants(fruit)) {
    const letter = v.prompt.match(/"(.)"$/)[1].toLowerCase();
    for (const a of v.tiers.flat()) assert.equal(a.display[0].toLowerCase(), letter);
  }
});

test('scoring with combos', () => {
  const s = scoreRounds([3, 4, 5, -1, 5, 0, 5]);
  assert.deepEqual(s.map((r) => r.total), [65, 95, 120, 0, 100, 10, 100]);
});

test('challenge codes round-trip', () => {
  const code = encodeChallenge({ seed: 123456, name: 'Ana', score: 410, tiers: [0, 1, 2, -1, 4, 5, 3] });
  assert.match(code, /^OUT-/);
  assert.deepEqual(decodeChallenge(code), { seed: 123456, name: 'Ana', score: 410, tiers: [0, 1, 2, -1, 4, 5, 3] });
  assert.equal(decodeChallenge('OUT-garbage'), null);
});

test('progress: xp, streaks and unlocks', () => {
  const s = freshSave();
  const r1 = recordGame(s, { mode: 'daily', date: '2026-12-17', tiers: [5, 5, 5, 5, 5, 5, 5], answers: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], score: 910 });
  assert.equal(s.streak, 1);
  assert.ok(r1.newUnlocks.some((u) => u.id === 'comet'));
  assert.ok(r1.newUnlocks.some((u) => u.id === 'flawless'));
  recordGame(s, { mode: 'daily', date: '2026-12-18', tiers: [0, 0, 0, 0, 0, 0, 0], answers: [], score: 70 });
  recordGame(s, { mode: 'daily', date: '2026-12-19', tiers: [0, 0, 0, 0, 0, 0, 0], answers: [], score: 70 });
  assert.equal(s.streak, 3);
  assert.ok(s.unlocked.includes('synthwave'));
  recordGame(s, { mode: 'daily', date: '2026-12-21', tiers: [0, 0, 0, 0, 0, 0, 0], answers: [], score: 70 });
  assert.equal(s.streak, 1);
  assert.equal(levelFor(0), 1);
  assert.equal(levelFor(500), 2);
  assert.equal(normalize("  The Durian's! "), 'durians');
});

test('autocorrect fixes common misspellings but not wrong answers', async () => {
  const { PROMPTS: P } = await import('../src/game.js');
  const veg = P.find((p) => p.prompt === 'Name a vegetable');
  assert.equal(matchAnswer(veg, 'brocolli').display, 'broccoli');
  assert.equal(matchAnswer(veg, 'zuchini').display, 'zucchini');
  assert.equal(matchAnswer(fruit, 'pinapple').display, 'pineapple');
  assert.equal(matchAnswer(fruit, 'watermellon').display, 'watermelon');
  assert.equal(matchAnswer(fruit, 'stawberry').display, 'strawberry');
  assert.ok(matchAnswer(fruit, 'pinapple').corrected);
  assert.equal(matchAnswer(fruit, 'table'), null);
});

test('normal games are all "Name a ___" questions; spelling puzzles only in Word Lab', () => {
  for (let seed = 0; seed < 60; seed++) {
    for (const p of pickPrompts(seed)) assert.ok(!p.category.startsWith('word'), p.prompt);
  }
  assert.ok(pickPrompts(1, 7, 'words').every((p) => p.category.startsWith('word')));
});

test('recently seen questions are avoided', () => {
  const first = pickPrompts(5).map((p) => p.base);
  const next = pickPrompts(6, 7, 'cats', new Set(first)).map((p) => p.base);
  assert.equal(next.filter((b) => first.includes(b)).length, 0);
});

test('speed bonus rewards quick answers', async () => {
  const { speedBonus } = await import('../src/game.js');
  assert.equal(speedBonus(2000), 10);
  assert.equal(speedBonus(20000), 0);
  assert.deepEqual(scoreRounds([0], [1000]).map((r) => r.total), [20]);
});

test('update version compare', async () => {
  const { newer } = await import('../src/update.js');
  assert.ok(newer('2.1.0', '2.0.9'));
  assert.ok(!newer('2.0.0', '2.0.0'));
  assert.ok(!newer('1.9.9', '2.0.0'));
});

test('wrong answers never crash matching on any prompt', () => {
  for (const p of PROMPTS) for (const w of ['zzqqxx', 'blorptastic', 'aaaa', 'the thing']) matchAnswer(p, w);
});
