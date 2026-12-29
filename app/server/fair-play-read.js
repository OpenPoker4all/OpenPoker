// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Looks through the hands of the last days for play that deserves a second look. It proves nothing:
 * each signal says what was counted and names the hands, and a person decides.
 *
 *   chip_flow       chips between two players went almost only one way, or one kept folding after paying in a lot
 *   always_together two players are hardly ever at a table without each other
 *   long_play       one account played for many hours without a real pause
 *
 * It only reads, and runs on its own thread (database-files.js).
 */
import { IS_BOT } from './people.js';

export const WINDOW_DAYS = 7;
export const RULES = Object.freeze({
  flowHands: 8, flowShare: 0.9, flowBigBlinds: 100, // Hands with chips between them, the share that went one way, and how much.
  paidThenFoldedBigBlinds: 20, paidThenFoldedHands: 3,
  togetherHands: 100, togetherShare: 0.9, togetherTables: 3,
  longPlayMs: 16 * 3_600_000, pauseMs: 30 * 60_000,
});
const EVIDENCE = 10;
const parsedOr = (text, fallback) => { try { return JSON.parse(text) ?? fallback; } catch { return fallback; } };
const timeOf = (text) => Date.parse(String(text).includes('T') ? text : `${String(text).replace(' ', 'T')}Z`);
const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Chips each loser lost to each winner in one hand: a loss is shared out by what each winner gained. */
export function flowsOf(seats) {
  const nets = seats.map((seat) => ({ id: seat.id, folded: Boolean(seat.folded), paid: Number(seat.totalBet) || 0, net: (Number(seat.win) || 0) - (Number(seat.totalBet) || 0) }));
  const winners = nets.filter(({ net }) => net > 0);
  const gained = winners.reduce((sum, { net }) => sum + net, 0);
  return nets.filter(({ net }) => net < 0).flatMap((loser) => winners.map((winner) => ({ from: loser.id, to: winner.id, chips: -loser.net * (winner.net / gained), folded: loser.folded })));
}

const newPair = () => ({ hands: 0, tables: new Set(), there: 0, back: 0, flowHands: 0, paidThenFolded: 0, evidence: [] });

/** One cash hand, for every two people in it. `isOpen(kind, key)` is false when that signal of the pair was cleared after this hand. */
function addHand(pairs, hand, seats, people, isOpen) {
  const of = (key) => { if (!pairs.has(key)) pairs.set(key, newPair()); return pairs.get(key); };
  people.forEach((id, index) => people.slice(index + 1).forEach((other) => {
    const key = pairKey(id, other);
    if (!isOpen('always_together', key)) return;
    const pair = of(key);
    pair.hands += 1; pair.tables.add(hand.table_id);
  }));
  const bigBlind = Number(parsedOr(hand.meta, {})?.blinds?.bb);
  if (!(bigBlind > 0)) return; // Older hands did not record the blinds, so their chips cannot be compared.
  for (const { from, to, chips, folded } of flowsOf(seats)) {
    const key = pairKey(from, to);
    if (!people.includes(from) || !people.includes(to) || !isOpen('chip_flow', key)) continue;
    const pair = of(key), blinds = chips / bigBlind;
    if (from < to) pair.there += blinds; else pair.back += blinds;
    pair.flowHands += 1;
    if (folded && blinds >= RULES.paidThenFoldedBigBlinds) pair.paidThenFolded += 1;
    pair.evidence = [...pair.evidence, { hand: hand.hand_id ?? String(hand.id), from, blinds: Math.round(blinds) }].sort((x, y) => y.blinds - x.blinds).slice(0, EVIDENCE);
  }
}

function addPlay(people, id, at) {
  const own = people.get(id) ?? { hands: 0, since: at, last: at, longest: { ms: 0 } };
  const since = at - own.last > RULES.pauseMs ? at : own.since;
  people.set(id, { hands: own.hands + 1, since, last: at, longest: at - since > own.longest.ms ? { ms: at - since, from: since, to: at } : own.longest });
}

function pairSignals(key, pair, handsOf, handsSince, connected) {
  const [a, b] = key.split(':').map(Number);
  const net = Math.abs(pair.there - pair.back), total = pair.there + pair.back;
  const [from, to] = pair.there >= pair.back ? [a, b] : [b, a];
  const isConnected = connected.has(key);
  const share = total ? net / total : 0;
  const isOneWay = pair.flowHands >= RULES.flowHands && share >= RULES.flowShare && net >= RULES.flowBigBlinds;
  const found = [];
  if (isOneWay || pair.paidThenFolded >= RULES.paidThenFoldedHands) {
    found.push({ kind: 'chip_flow', a, b, strength: 1 + Number(isOneWay && pair.paidThenFolded > 0) + Number(isConnected),
      facts: { from, to, blinds: Math.round(net), share: Math.round(share * 100), hands: pair.flowHands, paidThenFolded: pair.paidThenFolded, sameConnection: isConnected, evidence: pair.evidence } });
  }
  // A cleared pair starts again: its share is taken of the hands each played since then too.
  const own = handsSince.get(key) ?? handsOf;
  const most = Math.max(own.get(a), own.get(b));
  if (pair.hands >= RULES.togetherHands && pair.tables.size >= RULES.togetherTables && pair.hands / most >= RULES.togetherShare) {
    found.push({ kind: 'always_together', a, b, strength: 1 + Number(isConnected),
      facts: { hands: pair.hands, tables: pair.tables.size, share: Math.round((pair.hands / most) * 100), sameConnection: isConnected, evidence: pair.evidence } });
  }
  return found;
}

const longPlaySignals = (play) => [...play].filter(([, { longest }]) => longest.ms >= RULES.longPlayMs).map(([id, { hands, longest }]) => (
  { kind: 'long_play', a: id, b: 0, strength: 1, facts: { hours: Math.round(longest.ms / 3_600_000), hands, from: new Date(longest.from).toISOString(), to: new Date(longest.to).toISOString() } }));

/** `{ signals, hands, lastHand }`. Hands up to the one a signal was last cleared at are not counted for it again. */
export function readFairPlay(db, { now, days = WINDOW_DAYS }) {
  const since = new Date(now - days * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
  db.exec('BEGIN');
  try {
    const bots = new Set(db.prepare(`SELECT u.id FROM users u WHERE ${IS_BOT}`).all().map(({ id }) => id));
    const cleared = new Map(db.prepare('SELECT kind, user_a, user_b, MAX(up_to_hand) AS hand FROM fair_signals WHERE up_to_hand IS NOT NULL GROUP BY kind, user_a, user_b').all()
      .map((row) => [`${row.kind}:${row.user_a}:${row.user_b}`, row.hand]));
    const connected = new Set(db.prepare('SELECT user_a, user_b FROM shared_seats').all().map((row) => `${row.user_a}:${row.user_b}`));
    // Ids grow with time, so the older hands are passed over by id, not read.
    const first = Number(db.prepare('SELECT COALESCE((SELECT MIN(id) FROM hands WHERE created_at >= ?), (SELECT MAX(id) + 1 FROM hands), 1) AS id').get(since).id);
    const pairs = new Map(), handsOf = new Map(), play = new Map();
    const handsSince = new Map([...cleared.keys()].filter((name) => name.startsWith('always_together:')).map((name) => [name.slice('always_together:'.length), new Map()]));
    const clearedWith = new Map(); // player -> the cleared pairs they are in
    for (const key of handsSince.keys()) for (const id of key.split(':').map(Number)) clearedWith.set(id, [...(clearedWith.get(id) ?? []), key]);
    let hands = 0, lastHand = first - 1;
    for (const hand of db.prepare('SELECT id, hand_id, table_id, tournament_id, players, meta, created_at FROM hands WHERE id >= ? ORDER BY id').iterate(first)) {
      hands += 1; lastHand = hand.id;
      const isOpen = (kind, key) => hand.id > (cleared.get(`${kind}:${key}`) ?? 0);
      const list = parsedOr(hand.players, []);
      const seats = (Array.isArray(list) ? list : []).filter((seat) => seat && seat.inHand !== false);
      const people = seats.filter((seat) => Number.isSafeInteger(seat.id) && seat.id > 0 && !seat.isBot && !bots.has(seat.id)).map(({ id }) => id);
      for (const id of people) if (isOpen('long_play', `${id}:0`)) addPlay(play, id, timeOf(hand.created_at));
      if (hand.tournament_id) continue; // Seats and stacks at an event are given, not chosen.
      for (const id of people) {
        handsOf.set(id, (handsOf.get(id) ?? 0) + 1);
        for (const key of clearedWith.get(id) ?? []) if (isOpen('always_together', key)) handsSince.get(key).set(id, (handsSince.get(key).get(id) ?? 0) + 1);
      }
      if (people.length > 1) addHand(pairs, hand, seats, people, isOpen);
    }
    return { signals: [...[...pairs].flatMap(([key, pair]) => pairSignals(key, pair, handsOf, handsSince, connected)), ...longPlaySignals(play)], hands, lastHand };
  } finally { db.exec('ROLLBACK'); }
}
