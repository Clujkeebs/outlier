// Online rooms: one player hosts a tiny TCP server, friends join by address.
// Protocol: one JSON object per line.
import net from 'node:net';
import os from 'node:os';
import crypto from 'node:crypto';
import { pickPrompts } from './prompts.js';
import { dictionary } from './words.js';
import { setWordCheck } from './game.js';

// Same autocorrect rule as solo play: real words are never rewritten into other answers.
setWordCheck((w) => { const e = dictionary().byWord.get(w); return !!e && e.level <= 50; });
import { judgeAnswer } from './world.js';
import { matchAnswer, normalize, scoreRounds, ROUNDS, ROUND_SECONDS, UNIQUE_BONUS, rareExamples } from './game.js';

export const DEFAULT_PORT = 7777;
const MAX_PLAYERS = 12;
const MAX_LINE = 4096;

function lineReader(socket, onMsg) {
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buf += chunk;
    if (buf.length > MAX_LINE * 4) { socket.destroy(); return; }
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim() || line.length > MAX_LINE) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg && typeof msg.t === 'string') onMsg(msg);
    }
  });
}
const send = (socket, msg) => { if (!socket.destroyed) socket.write(JSON.stringify(msg) + '\n'); };

export function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

// --- server -----------------------------------------------------------------
export function createRoom({ port = DEFAULT_PORT, host = '0.0.0.0', seed = crypto.randomInt(2 ** 31), roundMs = ROUND_SECONDS * 1000, revealMs = 7000, firstIsHost = false, recycleMs = 0 } = {}) {
  dictionary(); // load the word list before the first round, not during it
  let resolveFinished;
  const finished = new Promise((r) => { resolveFinished = r; });
  const hostToken = crypto.randomBytes(12).toString('hex');
  const prompts = pickPrompts(seed);
  const players = new Map(); // id -> player
  let nextId = 1;
  let state = 'lobby';
  let round = -1;
  let roundTimer = null;
  let endRoundNow = null;
  let roundStart = 0;

  const sockets = new Set();
  const server = net.createServer((socket) => {
    socket.setNoDelay(true);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let me = null;
    lineReader(socket, (msg) => {
      if (msg.t === 'hello' && !me) {
        if (state !== 'lobby') { send(socket, { t: 'error', msg: 'That game already launched. Ask the host to start a new room.' }); socket.end(); return; }
        if (players.size >= MAX_PLAYERS) { send(socket, { t: 'error', msg: 'Room is full.' }); socket.end(); return; }
        let name = String(msg.name || 'Pilot').replace(/[^\w .-]/g, '').trim().slice(0, 16) || 'Pilot';
        const taken = new Set([...players.values()].map((p) => p.name.toLowerCase()));
        for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${name.replace(/\d+$/, '')}${k}`;
        me = { id: nextId++, times: [], name, socket, host: msg.token === hostToken || (firstIsHost && ![...players.values()].some((p) => p.host)), tiers: [], answers: [], points: [], score: 0, answered: false, gone: false };
        players.set(me.id, me);
        send(socket, { t: 'welcome', id: me.id, name: me.name, host: me.host, rounds: ROUNDS });
        broadcastLobby();
        return;
      }
      if (!me) return;
      if (msg.t === 'start' && me.host && state === 'lobby') runGame();
      if (msg.t === 'answer') handleAnswer(me, msg);
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (!me) return;
      if (state === 'lobby') players.delete(me.id); else me.gone = true;
      if (me.host && !firstIsHost) shutdown('The host left the room.');
      else if (me.host && state === 'lobby') { const next = [...players.values()].find((p) => !p.gone); if (next) { next.host = true; send(next.socket, { t: 'welcome', id: next.id, name: next.name, host: true, rounds: ROUNDS }); } broadcastLobby(); }
      else if (firstIsHost && [...players.values()].every((p) => p.gone) && state !== 'lobby') shutdown('Everyone left.');
      else { broadcastLobby(); maybeEndRound(); }
    });
  });

  function broadcast(msg) { for (const p of players.values()) if (!p.gone) send(p.socket, msg); }
  function broadcastLobby() {
    if (state !== 'lobby') return;
    broadcast({ t: 'lobby', players: [...players.values()].map((p) => ({ name: p.name, host: p.host })) });
  }

  async function handleAnswer(p, msg) {
    if (state !== 'round' || p.answered || p.checking || msg.i !== round) return;
    const text = String(msg.text || '').slice(0, 60);
    let hit = matchAnswer(prompts[round], text);
    if (hit?.partial) {
      // "zimbabwe dollar" matched "dollar": let the AI rate the specific answer, keep the better tier
      const r = round; p.checking = true;
      const j = await judgeAnswer(prompts[r].prompt, normalize(text)).catch(() => null);
      p.checking = false;
      if (state !== 'round' || round !== r || p.answered) return;
      if (j && j.valid && j.tier > hit.tier) hit = { tier: j.tier, display: j.name.toLowerCase() };
    }
    if (!hit) {
      // not on our list: same AI check as solo play (niche, memes, misspellings)
      const r = round;
      p.checking = true;
      const j = await judgeAnswer(prompts[r].prompt, normalize(text)).catch(() => null);
      p.checking = false;
      if (state !== 'round' || round !== r || p.answered) return;
      if (j && j.valid) hit = { tier: j.tier, display: j.name.toLowerCase() };
      else return send(p.socket, { t: 'answer', ok: false, msg: j ? `"${text}" doesn't count${j.why ? ' · ' + j.why.toLowerCase() : ''}` : `"${text}" is not on the board` });
    }
    p.answered = true;
    p.times[round] = Date.now() - roundStart;
    p.tiers[round] = hit.tier;
    p.answers[round] = hit.display;
    send(p.socket, { t: 'answer', ok: true, tier: hit.tier, display: hit.display });
    maybeEndRound();
  }

  function maybeEndRound() {
    if (state !== 'round') return;
    const live = [...players.values()].filter((p) => !p.gone);
    if (live.length === 0 || live.every((p) => p.answered)) endRoundNow?.();
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function runGame() {
    for (round = 0; round < ROUNDS; round++) {
      if (state === 'closed') return;
      state = 'round';
      for (const p of players.values()) { p.answered = false; p.tiers[round] = -1; p.answers[round] = null; p.times[round] = null; }
      roundStart = Date.now();
      broadcast({ t: 'round', i: round, prompt: prompts[round].prompt, category: prompts[round].category, base: prompts[round].base ?? null, remaining: roundMs });
      await new Promise((resolve) => {
        endRoundNow = () => { clearTimeout(roundTimer); endRoundNow = null; resolve(); };
        roundTimer = setTimeout(() => endRoundNow?.(), roundMs + 400);
      });
      if (state === 'closed') return;
      state = 'reveal';
      // unique bonus: valid answer nobody else in the room gave
      const counts = new Map();
      for (const p of players.values()) if (p.answers[round]) counts.set(p.answers[round], (counts.get(p.answers[round]) || 0) + 1);
      const validCount = [...players.values()].filter((p) => p.answers[round]).length;
      const rows = [];
      for (const p of players.values()) {
        const scored = scoreRounds(p.tiers.slice(0, round + 1), p.times)[round];
        const unique = validCount >= 2 && p.answers[round] && counts.get(p.answers[round]) === 1 ? UNIQUE_BONUS : 0;
        const pts = scored.total + unique;
        p.points[round] = pts;
        p.score += pts;
        rows.push({ name: p.name, answer: p.answers[round], tier: p.tiers[round], points: pts, combo: scored.combo, speed: scored.speed, unique, gone: p.gone });
      }
      broadcast({ t: 'reveal', i: round, prompt: prompts[round].prompt, rows, standings: standings(), examples: rareExamples(prompts[round]) });
      await wait(revealMs);
    }
    state = 'over';
    broadcast({ t: 'end', standings: standings(), seed });
    if (recycleMs) setTimeout(() => shutdown('Game over. The room is resetting.'), recycleMs);
  }

  function standings() {
    return [...players.values()].map((p) => ({ name: p.name, score: p.score, tiers: p.tiers.slice(), host: p.host, gone: p.gone }))
      .sort((a, b) => b.score - a.score);
  }

  function shutdown(reason) {
    if (state === 'closed') return;
    state = 'closed';
    clearTimeout(roundTimer);
    endRoundNow?.();
    for (const p of players.values()) { send(p.socket, { t: 'error', msg: reason }); p.socket.end(); }
    server.close(() => resolveFinished());
    setTimeout(() => { for (const so of sockets) so.destroy(); }, 300).unref();
  }

  return {
    hostToken,
    seed,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.off('error', reject); resolve(server.address().port); });
    }),
    close: () => shutdown('Room closed.'),
    finished,
    get state() { return state; },
  };
}

// --- client -------------------------------------------------------------------
export function connect(address, { name, token } = {}) {
  let hostname = address || '127.0.0.1';
  let port = DEFAULT_PORT;
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(hostname);
  if (m) { hostname = m[1]; if (m[2]) port = Number(m[2]); }

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: hostname, port });
    socket.setNoDelay(true);
    const queue = [];
    const waiters = [];
    let closed = false;
    let closeReason = 'Connection lost.';
    const listeners = new Set();

    const timeout = setTimeout(() => { socket.destroy(); reject(new Error(`Could not reach ${hostname}:${port}`)); }, 8000);
    socket.once('connect', () => {
      clearTimeout(timeout);
      send(socket, { t: 'hello', name, token });
      resolve(client);
    });
    socket.on('error', (e) => { clearTimeout(timeout); if (!closed) closeReason = e.code === 'ECONNREFUSED' ? `Nobody is hosting at ${hostname}:${port}` : e.message; });
    socket.on('close', () => {
      closed = true;
      clearTimeout(timeout);
      reject(new Error(closeReason));
      for (const w of waiters.splice(0)) w.reject(new Error(closeReason));
      for (const fn of listeners) fn({ t: 'closed', msg: closeReason });
    });
    lineReader(socket, (msg) => {
      if (msg.t === 'error') closeReason = msg.msg;
      for (const fn of listeners) fn(msg);
      const w = waiters.findIndex((x) => x.types.includes(msg.t));
      if (w >= 0) waiters.splice(w, 1)[0].resolve(msg);
      else queue.push(msg);
    });

    const client = {
      send: (msg) => send(socket, msg),
      // Resolve with the next message of one of these types (buffered ones first).
      waitFor(...types) {
        const timeout = typeof types[types.length - 1] === 'number' ? types.pop() : 0;
        const k = queue.findIndex((x) => types.includes(x.t));
        if (k >= 0) return Promise.resolve(queue.splice(0, k + 1).pop());
        if (closed) return Promise.reject(new Error(closeReason));
        return new Promise((res, rej) => {
          const w = { types, resolve: (m) => { clearTimeout(w.timer); res(m); }, reject: rej };
          if (timeout) w.timer = setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); res(null); }, timeout);
          waiters.push(w);
        });
      },
      onMessage(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      close: () => socket.end(),
      get closed() { return closed; },
      get reason() { return closeReason; },
    };
  });
}
