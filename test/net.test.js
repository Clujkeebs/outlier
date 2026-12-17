import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, connect } from '../src/net.js';
import { pickPrompts } from '../src/prompts.js';

test('online room plays a full game with two players', async () => {
  const room = createRoom({ port: 0, host: '127.0.0.1', seed: 99, roundMs: 1500, revealMs: 50 });
  const port = await room.listen();
  const prompts = pickPrompts(99);
  const host = await connect(`127.0.0.1:${port}`, { name: 'Host', token: room.hostToken });
  const guest = await connect(`127.0.0.1:${port}`, { name: 'Host' });
  assert.equal((await host.waitFor('welcome')).host, true);
  const gw = await guest.waitFor('welcome');
  assert.equal(gw.host, false);
  assert.equal(gw.name, 'Host2'); // duplicate names get a number
  guest.send({ t: 'start' }); // guests cannot launch
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(room.state, 'lobby');
  host.send({ t: 'start' });

  for (let i = 0; i < 7; i++) {
    const r1 = await host.waitFor('round');
    await guest.waitFor('round');
    assert.equal(r1.prompt, prompts[i].prompt);
    const answer = prompts[i].tiers.flat()[0].display;
    host.send({ t: 'answer', i, text: 'zzqqxx' });
    assert.equal((await host.waitFor('answer')).ok, false);
    host.send({ t: 'answer', i, text: answer });
    assert.equal((await host.waitFor('answer')).ok, true);
    if (i % 2 === 0) guest.send({ t: 'answer', i, text: answer }); // same answer: no unique bonus
    const rv = await host.waitFor('reveal');
    assert.equal(rv.rows.length, 2);
    if (i % 2 === 0) assert.ok(rv.rows.every((r) => r.unique === 0));
    await guest.waitFor('reveal');
  }
  const end = await host.waitFor('end');
  assert.equal(end.standings[0].name, 'Host');
  assert.ok(end.standings[0].score > end.standings[1].score);
  room.close();
  await room.finished;
});

test('late joiners are turned away and dedicated rooms pick a host', async () => {
  const room = createRoom({ port: 0, host: '127.0.0.1', firstIsHost: true, roundMs: 300, revealMs: 10 });
  const port = await room.listen();
  const a = await connect(`127.0.0.1:${port}`, { name: 'A' });
  assert.equal((await a.waitFor('welcome')).host, true);
  a.send({ t: 'start' });
  await a.waitFor('round');
  const late = await connect(`127.0.0.1:${port}`, { name: 'Late' });
  assert.match((await late.waitFor('error')).msg, /already launched/);
  room.close();
  await room.finished;
});
