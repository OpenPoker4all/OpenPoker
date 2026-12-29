// SPDX-License-Identifier: AGPL-3.0-only
// One simulated player: a real account on a real WebSocket that thinks, acts and polls as the web client does.
import WebSocket from 'ws';
import { createStateReader } from '../../src/lib/tableStatePatch.ts';
import { chooseAction, turnFor } from './policy.mjs';

// The web client's own timers (app/src/lib/store.tsx).
const NOTIFICATIONS_MS = 15_000, LOBBY_MS = 20_000;
const STREAM_START_MS = 5000;
const LOST_ACTION_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const RELOAD_RETRY_MS = 3000;

export function createPlayer({ base, token, user, metrics, think, streamStartMs = STREAM_START_MS }) {
  let ws = null, tableId = null, seat = null, state = null, closing = false;
  let acting = null, pending = null, reloadAt = 0;
  const waiters = new Set(), timers = new Set(), streams = new AbortController();

  const send = (message) => ws.send(JSON.stringify(message));
  const waitFor = (match, ms = 15_000) => new Promise((resolve, reject) => {
    const waiter = { accepts: match, resolve: (m) => { clearTimeout(timer); waiters.delete(waiter); resolve(m); } };
    const timer = setTimeout(() => { waiters.delete(waiter); reject(new Error(`${user.nick}: no answer from the server`)); }, ms);
    waiters.add(waiter);
  });

  async function get(route) {
    const start = performance.now();
    try {
      const res = await fetch(base + route, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      await res.arrayBuffer();
      if (res.status !== 200) metrics.httpErrors.push(`${route} ${res.status}`);
      return performance.now() - start;
    } catch (error) {
      if (!closing) metrics.httpErrors.push(`${route} ${error.name}`);
      return null;
    }
  }

  function settlePending(message) {
    if (!pending) return;
    const moved = message.type === 'state' && message.state.id === pending.tableId
      && (message.state.handNo !== pending.handNo || message.state.turnNo !== pending.turnNo || message.state.street === 'ended');
    if (!moved && message.type !== 'error') return;
    clearTimeout(pending.timer);
    if (moved) metrics.actionMs.push(performance.now() - pending.sentAt);
    pending = null;
  }

  function act(turn) {
    acting = null;
    if (closing || ws?.readyState !== WebSocket.OPEN) return;
    const current = turnFor(state, user.id);
    if (!current || current.handNo !== turn.handNo || current.turnNo !== turn.turnNo) return;
    const sent = { tableId, handNo: turn.handNo, turnNo: turn.turnNo, sentAt: performance.now() };
    sent.timer = setTimeout(() => { if (pending === sent) { pending = null; metrics.lostActions++; } }, LOST_ACTION_MS);
    pending = sent;
    metrics.actions++;
    send({ type: 'action', tableId, handNo: turn.handNo, turnNo: turn.turnNo, ...chooseAction(state, current) });
  }

  function reloadIfBust() {
    const me = state.players.find((p) => p.id === user.id);
    if (!me || state.tournament || me.stack > 0 || (me.inHand && state.street !== 'ended') || Date.now() < reloadAt) return;
    reloadAt = Date.now() + RELOAD_RETRY_MS;
    metrics.reloads++;
    send({ type: 'rebuy', tableId, amount: state.minBuyin, idempotencyKey: crypto.randomUUID(), basePending: me.pendingTopUp || 0, topUpVersion: me.topUpVersion || 0 });
  }

  let readState = createStateReader();

  function onMessage(raw) {
    let message = JSON.parse(raw);
    if (message.type === 'state' || message.type === 'state_patch') message = { type: 'state', state: readState(message) };
    metrics.messages++; metrics.bytes += raw.length;
    for (const waiter of waiters) if (waiter.accepts(message)) waiter.resolve(message);
    settlePending(message);
    if (message.type === 'error') { metrics.socketErrors.push(message.error); return; }
    if (message.type === 'table_move' && message.tableId) {
      tableId = message.tableId;
      metrics.tableMoves++;
      send({ type: 'join_table', tableId, statePatches: true });
      return;
    }
    if (message.type !== 'state' || message.state.id !== tableId) return;
    state = message.state;
    seat = state.players.find((p) => p.id === user.id) ? state : null;
    reloadIfBust();
    const turn = turnFor(state, user.id);
    if (!turn || pending) return;
    if (acting?.handNo === turn.handNo && acting?.turnNo === turn.turnNo) return;
    if (acting) clearTimeout(acting.timer);
    acting = { handNo: turn.handNo, turnNo: turn.turnNo, timer: setTimeout(() => act(turn), think()) };
  }

  async function connect() {
    closing = false;
    ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { authorization: `Bearer ${token}` } });
    const own = ws;
    readState = createStateReader();
    own.on('message', onMessage);
    own.on('close', (code) => { if (own === ws && !closing) metrics.unexpectedCloses.push(code); });
    await new Promise((resolve, reject) => { own.once('open', resolve); own.once('error', reject); });
    own.on('error', () => { /* the close handler records it */ });
  }

  return {
    user, token, connect, get,
    isSeated: () => seat !== null,
    stack: () => state?.players.find((p) => p.id === user.id)?.stack ?? null,
    wasSatOut: () => !!state?.players.find((p) => p.id === user.id)?.sittingOut,
    botsAtTable: () => state?.players.filter((p) => p.isBot).length ?? 0,
    async watch(id) {
      tableId = id;
      const joined = waitFor((m) => m.type === 'joined' && m.tableId === id);
      send({ type: 'join_table', tableId: id, statePatches: true, observe: true });
      await joined;
    },
    async reserve(index) {
      const held = waitFor((m) => m.type === 'seat_reserved');
      send({ type: 'reserve_seat', tableId, seat: index });
      await held;
    },
    async sit(buyin, index) {
      const joined = waitFor((m) => m.type === 'joined' && m.seat !== null);
      send({ type: 'join_table', tableId, statePatches: true, buyin, seat: index });
      await joined;
    },
    /** Take a tournament seat, or come back to a held one. Resolves with how long the table took to arrive. */
    async join(id = tableId) {
      tableId = id;
      const start = performance.now();
      const joined = waitFor((m) => (m.type === 'joined' && m.tableId === id) || m.type === 'table_move', REQUEST_TIMEOUT_MS);
      send({ type: 'join_table', tableId: id, statePatches: true, rejoin: true });
      await joined;
      return performance.now() - start;
    },
    /** The background requests every open tab makes. Players start them at different moments. */
    startPolling() {
      const every = (route, ms, into) => {
        const tick = async () => { const took = await get(route); if (took !== null && !closing) metrics[into].push(took); };
        const first = setTimeout(() => { void tick(); timers.add(setInterval(tick, ms)); }, Math.random() * ms);
        timers.add(first);
      };
      every('/api/notifications', NOTIFICATIONS_MS, 'notificationsMs');
      every('/api/lobby/summary', LOBBY_MS, 'lobbyMs');
      const listen = () => fetch(`${base}/api/notifications/stream`, { headers: { authorization: `Bearer ${token}` }, signal: streams.signal })
        .then(async (res) => {
          if (res.status !== 200) metrics.httpErrors.push(`stream ${res.status}`);
          for await (const _ of res.body) { /* keep reading, as the client does */ }
          if (res.status === 200 && !closing) metrics.httpErrors.push('stream ended');
        })
        .catch((error) => { if (!closing) metrics.httpErrors.push(`stream ${error.name}`); });
      timers.add(setTimeout(listen, Math.random() * streamStartMs));
    },
    /** Lose the connection without saying goodbye, as a phone or a restarted server does. */
    drop() {
      closing = true;
      if (acting) clearTimeout(acting.timer);
      if (pending) clearTimeout(pending.timer);
      acting = null; pending = null; state = null; seat = null;
      ws.terminate();
    },
    stop() {
      closing = true;
      for (const timer of timers) { clearTimeout(timer); clearInterval(timer); }
      if (acting) clearTimeout(acting.timer);
      if (pending) clearTimeout(pending.timer);
      streams.abort();
      ws?.terminate();
    },
  };
}
