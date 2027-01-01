// The final result of a finished tournament, kept for as long as the event is listed.
//
// A retired room has no standings, and rebuilding them needs records that do not last: bot-only
// hands are deleted after a day, demo bots have no accounts and so no receipts, and a satellite
// that ends with several seats won has no single winner. The room knows all of it when it closes,
// so the result is written down once then. This is a record for display: it never moves money, and
// failing to write it never stops an event from being settled.

import { completedBounties, completedTargetStackResults } from './completed-tournament-results.js';
import { roomBlinds } from './tournament-lobby.js';
import { mttDealAward } from './mtt-deal.js';

const DAY = 24 * 60 * 60 * 1000;
/** Results of events no person entered are kept this long. A person's results are never deleted. */
export const BOT_STANDINGS_RETENTION_MS = 30 * DAY;
const PRUNE_BATCH = 200;

export function ensureFinalStandings(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS tournament_final_standings (
    tournament_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    result TEXT NOT NULL,
    bots_only INTEGER NOT NULL DEFAULT 0,
    finished_at INTEGER NOT NULL,
    PRIMARY KEY (tournament_id, run_id)
  );
  CREATE INDEX IF NOT EXISTS tournament_final_standings_age ON tournament_final_standings(bots_only, finished_at);`);
}

const isAccount = (id) => typeof id === 'number' && id > 0;

// A table vote pays the split immediately. Only the title reserve is paid
// at the final hand. Combine them for display, never for a wallet write.
export function finishAmount(room, id, amount) {
  const share = room.deal?.status === 'made' ? room.deal.shares.find(s => s.id === id)?.amount : 0;
  return Math.max(0, Number(amount) || 0) + (share || 0);
}

/**
 * Everyone's result as the closing room holds it: the winners first, then each knockout by place.
 * `winners` are those the event ended with: one champion, or every seat or Day 2 qualifier,
 * who share no order and so are listed as qualified instead of being given a made-up place.
 */
export function standingsOf(room, winners = []) {
  const payouts = room.payouts();
  const ticketAt = (place) => payouts.find((row) => row.place === place)?.ticket;
  const champion = winners.length === 1 && winners[0].place === 1;
  const seen = new Set();
  const rows = [];
  const add = ({ id, nick }, row) => {
    if (id == null || seen.has(id)) return;
    seen.add(id);
    rows.push({ id, nick, ...row });
  };
  for (const winner of winners) {
    const ticket = winner.ticket ?? (champion ? ticketAt(1) : undefined);
    add(winner, { rank: champion ? 1 : null, ...(champion ? {} : { finish: 'Qualified' }),
      ...(winner.carriedStack ? { carriedStack: winner.carriedStack } : {}),
      payout: finishAmount(room, winner.id, winner.prize), ...(ticket ? { ticket } : {}) });
  }
  for (const finish of [...(room.finished || [])].sort((a, b) => a.place - b.place)) {
    const ticket = ticketAt(finish.place);
    add(finish, { rank: finish.place, payout: finishAmount(room, finish.id, finish.payout), ...(ticket ? { ticket } : {}) });
  }
  return rows;
}

/** Write a finished run's result. Writing it again (a retried close) replaces the same record. */
export function saveFinalStandings(db, room, { winners = [], isBot = () => false, now = Date.now() } = {}) {
  const t = db.prepare('SELECT * FROM tournaments WHERE id=?').get(room.id);
  if (!t || t.status !== 'completed') return false;
  // A target-stack event ranks its field from its hands: the room does not see who qualified.
  const players = (/^target_stack:\d+$/.test(String(t.ticket || '')) && completedTargetStackResults(db, t))
    || standingsOf(room, winners);
  const bounties = ['BOUNTY', 'MYSTERY'].includes(t.mode) && !t.chip_economy ? completedBounties(db, t) : null;
  if (!players.length) return false;
  const deal = !!(room.deal?.status === 'made' || room.goDeal?.completed
    || players.some((player) => mttDealAward(room.mttDeal, player.id) != null));
  const result = {
    players: players.map(({ id, nick, rank, finish, payout, ticket, carriedStack }) => ({ id, nick, rank, payout,
      ...(carriedStack ? { carriedStack } : {}),
      ...(bounties ? { bounty: bounties.get(id) ?? 0 } : {}),
      ...(finish ? { finish } : {}), ...(ticket ? { ticket } : {}) })),
    payouts: room.deal?.status === 'made'
      ? players.filter(p => p.payout > 0).map(p => ({ place: p.rank, amount: p.payout }))
      : room.payouts(),
    deal, blinds: roomBlinds(room, t),
  };
  db.prepare(`INSERT INTO tournament_final_standings (tournament_id,run_id,result,bots_only,finished_at) VALUES (?,?,?,?,?)
    ON CONFLICT(tournament_id,run_id) DO UPDATE SET result=excluded.result, bots_only=excluded.bots_only`)
    .run(t.id, t.run_id, JSON.stringify(result), players.every((p) => !isAccount(p.id) || isBot(p.id)) ? 1 : 0, now);
  db.prepare(`DELETE FROM tournament_final_standings WHERE rowid IN (
    SELECT rowid FROM tournament_final_standings WHERE bots_only=1 AND finished_at<? LIMIT ?)`)
    .run(now - BOT_STANDINGS_RETENTION_MS, PRUNE_BATCH);
  return true;
}

/**
 * The saved result of a completed event's current run, or null. Names come from the account, so a
 * renamed player is shown under today's name; demo bots keep the name they played under.
 */
export function finalStandings(db, t) {
  if (t?.status !== 'completed') return null;
  const row = db.prepare('SELECT result FROM tournament_final_standings WHERE tournament_id=? AND run_id=?').get(t.id, t.run_id);
  if (!row) return null;
  const saved = JSON.parse(row.result);
  const nickOf = db.prepare('SELECT nick FROM users WHERE id=?');
  const bounties = ['BOUNTY', 'MYSTERY'].includes(t.mode) && !t.chip_economy ? completedBounties(db, t) : null;
  return { ...saved, players: saved.players.map((p) => ({
    ...p, nick: (isAccount(p.id) && nickOf.get(p.id)?.nick) || p.nick,
    stack: 0, table: null, isBot: !isAccount(p.id), finished: true,
    ...(bounties ? { bounty: bounties.get(p.id) ?? 0 } : {}),
  })) };
}

const LAST_RESULT_PLACES = 20;

/**
 * Who was paid the last time a repeated event finished, or null. A daily event reopens under the same
 * id for its next run, so its page would otherwise lose the winner. Shows the paid places and the
 * viewer's own; a completed event shows its own full result instead.
 */
export function lastResult(db, t, viewerId) {
  if (!['registering', 'running'].includes(t?.status)) return null;
  const row = db.prepare(`SELECT result,finished_at FROM tournament_final_standings WHERE tournament_id=? AND run_id<>?
    ORDER BY finished_at DESC, rowid DESC LIMIT 1`).get(t.id, t.run_id);
  if (!row) return null;
  const saved = JSON.parse(row.result);
  const nickOf = db.prepare('SELECT nick FROM users WHERE id=?');
  const paid = saved.players.filter((p) => p.rank === 1 || p.payout > 0 || p.ticket).slice(0, LAST_RESULT_PLACES);
  const own = isAccount(viewerId) && saved.players.find((p) => p.id === viewerId);
  if (own && !paid.includes(own)) paid.push(own);
  return { finishedAt: row.finished_at, entrants: saved.players.length, players: paid.map((p) => ({
    ...p, nick: (isAccount(p.id) && nickOf.get(p.id)?.nick) || p.nick, isBot: !isAccount(p.id),
  })) };
}

/** Make a room write its result as soon as any of the ways it can close has settled the event. */
export function keepFinalStandings(db, room, options = {}) {
  const winnersFor = {
    persistWinner: ({ playerId, nick, prize }) => [{ id: playerId, nick, prize, place: 1 }],
    persistSatelliteWinners: ({ winners }) => winners.map(({ id, nick, prize, ticket }) => ({ id, nick, prize, ticket })),
    onDay1Conclude: ({ qualifiers }) => (qualifiers || []).map(({ id, nick, stack }) => ({ id, nick, carriedStack: stack })),
    closeTargetSatellite: () => [],
    closeAbandoned: () => [],
  };
  for (const [name, winners] of Object.entries(winnersFor)) {
    const settle = room.ops[name];
    if (typeof settle !== 'function') continue;
    room.ops[name] = (args, ...rest) => {
      const outcome = settle(args, ...rest);
      if (outcome !== false) recordStandings(db, room, { ...options, winners: winners(args || {}) });
      return outcome;
    };
  }
  return room;
}

/** saveFinalStandings for a caller that has just settled money: a failure is logged, never thrown. */
export function recordStandings(db, room, options) {
  try { return saveFinalStandings(db, room, options); } catch (error) {
    console.error('final standings', room?.id, error);
    return false;
  }
}
