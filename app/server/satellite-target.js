import { ensureTicketTable, issueSeatTicket, bindSeatToEntry, convertSeatTicket, settleSeatTicket, seatTicketFor } from './typed-tickets.js';

function ensureReceipts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS satellite_target_receipts (
    source_tournament_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    ticket_reference TEXT NOT NULL,
    target_tournament_id TEXT NOT NULL,
    status TEXT NOT NULL,
    entry_id TEXT,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (source_tournament_id,user_id,ticket_reference)
  )`);
}

// A house satellite's public Play Money target that is running, finished or past its start.
// Its seat becomes a value ticket, which also pays for the target's next run. A full target is
// left to retryStuckSatelliteSeats, and an organizer's seat to cashOutStrandedSatelliteSeats
// (its one-off target has no next run). Disabled, private, chip-economy and special-format
// targets never convert.
function seatCanNoLongerBeTaken(db, source, targetId, userId) {
  if (source.owner_id != null) return null;
  const target = db.prepare(`SELECT * FROM tournaments WHERE id=? AND enabled=1 AND private=0
    AND chip_economy=0 AND play_money=1 AND COALESCE(ruleset,'')=''`).get(targetId);
  if (!target) return null;
  if (db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(targetId, userId)) return null;
  const closed = target.status !== 'registering';
  const started = Date.parse(target.start_at) <= Date.now();
  return closed || started ? target : null;
}

const result = row => ({ status: row.status, targetTournamentId: row.target_tournament_id });

// Consume a just-awarded legacy ticket into its explicitly bound target. The
// receipt is retryable while unavailable and immutable after registration.
// `runKey` (empty for a one-off satellite) scopes the ticket, the redemption and the target
// entry to one run of a recurring source event.
// `refundPriorEntry(target)` gives back an entry the winner had already paid for in the target
// and removes that registration, returning true when it did. The ticket then takes the seat, so
// the player is not left with both a paid entry and a ticket nothing else accepts.
export function registerSatelliteTarget(db, { userId, sourceTournamentId, runKey = '', transactionOwned = false, refundPriorEntry = null }) {
  ensureReceipts(db);
  const source = db.prepare('SELECT target_tournament_id,mode,owner_id,private,play_money FROM tournaments WHERE id=?').get(sourceTournamentId);
  const targetId = String(source?.target_tournament_id || '');
  if (!targetId || /^target_stack:\d+$/.test(targetId)) return { status: 'unbound', targetTournamentId: null };
  if (source.mode !== 'SATELLITE') throw new Error('Satellite target registration requires a satellite source.');
  const ticketReference = `satellite:ticket:${sourceTournamentId}${runKey}`;
  const redeemReference = `satellite:redeem:${sourceTournamentId}${runKey}`;
  const awarded = db.prepare(`SELECT 1 FROM transactions WHERE user_id=? AND tournament_id=?
    AND kind='satellite_win' AND currency='TICKET' AND amount=1 AND reference=?`).get(userId, sourceTournamentId, ticketReference);
  if (!awarded) return { status: 'ticket_unavailable', targetTournamentId: targetId };
  const prior = db.prepare(`SELECT * FROM satellite_target_receipts
    WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`).get(sourceTournamentId, userId, ticketReference);
  if (prior?.status === 'registered' || prior?.status === 'converted') return result(prior);

  if (!transactionOwned) db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO satellite_target_receipts
      (source_tournament_id,user_id,ticket_reference,target_tournament_id,status)
      VALUES(?,?,?,?,?) ON CONFLICT(source_tournament_id,user_id,ticket_reference)
      DO UPDATE SET target_tournament_id=excluded.target_tournament_id,updated_at=datetime('now')`)
      .run(sourceTournamentId, userId, ticketReference, targetId, 'target_unavailable');
    ensureTicketTable(db);
    const seat = issueSeatTicket(db, { userId, targetTournamentId: targetId, sourceReference: ticketReference });
    // The player may already have used this seat ticket elsewhere (normal registration, a payout or
    // expiry). The legacy redemption below only checks the wallet count, so it would spend an
    // unrelated ticket for a second entry: record the outcome and stop instead.
    if (seat && seat.state !== 'issued') {
      const used = seat.state === 'redeemed';
      db.prepare(`UPDATE satellite_target_receipts SET status=?,entry_id=?,detail=?,updated_at=datetime('now')
        WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`)
        .run(used ? 'registered' : 'ticket_unavailable', used ? seat.redeemed_entry_id : null,
          used ? 'Seat ticket was redeemed through normal registration.' : `Seat ticket is ${seat.state}; nothing to register.`,
          sourceTournamentId, userId, ticketReference);
      if (!transactionOwned) db.exec('COMMIT');
      return { status: used ? 'registered' : 'ticket_unavailable', targetTournamentId: targetId };
    }
    // A public target, or an organizer's own private event fed by that organizer's private satellite.
    // A house satellite priced like the older house events (not Play Money) feeds one of them.
    const olderHouse = source.owner_id == null && !Number(source.play_money);
    const target = db.prepare(`SELECT * FROM tournaments WHERE id=? AND enabled=1
      AND (private=0 OR (private=1 AND ?=1 AND owner_id IS NOT NULL AND owner_id=?))
      AND chip_economy=0 AND (play_money=1 OR (?=1 AND owner_id IS NULL AND COALESCE(play_money,0)=0)) AND COALESCE(ruleset,'')=''
      AND status='registering' AND datetime(start_at)>datetime('now')`).get(targetId, Number(source.private) ? 1 : 0, source.owner_id ?? null, olderHouse ? 1 : 0);
    let status = 'target_unavailable', detail = 'Target is not an available future Play Money tournament.', entryId = null;
    let registered = target ? db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(targetId, userId) : null;
    // A winner who already holds a seat in the target needs no free one, even when it is full.
    if (target && (registered || Number(target.entrants) < Number(target.max_players))) {
      // An entry another ticket paid for is not theirs to refund: swapping would only move the seat
      // from one ticket to the other and leave the first one marked used.
      const byTicket = registered && (String(registered.entry_id || '').startsWith('satellite:')
        || db.prepare("SELECT 1 FROM user_tickets WHERE user_id=? AND state='redeemed' AND redeemed_entry_id=?").get(userId, registered.entry_id));
      const paidForIt = registered && !byTicket;
      if (paidForIt && refundPriorEntry?.(target) === true) registered = null;
      // A house satellite's spare seat is worth its value at once: the player cannot sit twice, and
      // the ticket would be useless once this target has run. An organizer's is paid out instead.
      if (registered && source.owner_id == null && convertSeatTicket(db, { userId, sourceReference: ticketReference, tournament: target })) {
        status = 'converted'; detail = 'Winner already held a seat in the target; the spare seat became a value ticket.';
      } else if (registered && olderHouse) {
        // Its ticket never converts, but the target repeats: leave it for the retry.
        detail = 'Winner already holds a seat in this run; the ticket waits for the next one.';
      } else if (registered) {
        status = 'already_registered'; detail = 'Winner was already registered; awarded ticket remains issued.';
      } else {
        const wallet = db.prepare('SELECT tickets FROM users WHERE id=?').get(userId);
        const redeemed = db.prepare('SELECT 1 FROM transactions WHERE user_id=? AND reference=?').get(userId, redeemReference);
        if (redeemed) {
          status = 'ticket_unavailable'; detail = 'Ticket redemption exists without a target registration; reconcile manually.';
        } else if (Number(wallet?.tickets) >= 1) {
          entryId = `satellite:${sourceTournamentId}:${userId}${runKey}`;
          db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(targetId, userId, entryId);
          db.prepare(`INSERT INTO tourney_award_entries(tournament_id,user_id,entry_id) VALUES(?,?,?)
            ON CONFLICT(tournament_id,user_id) DO UPDATE SET entry_id=excluded.entry_id`).run(targetId, userId, entryId);
          db.prepare('UPDATE users SET tickets=tickets-1 WHERE id=?').run(userId);
          db.prepare(`INSERT INTO transactions
            (user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
            VALUES(?,?,?,?,?,?,?,?,?)`)
            .run(userId, 'satellite_target_redeem', 'TICKET', -1, wallet.tickets - 1,
              `Satellite entry: ${target.name}`, entryId, redeemReference, targetId);
          db.prepare('UPDATE tournaments SET entrants=entrants+1 WHERE id=?').run(targetId);
          bindSeatToEntry(db, { userId, sourceReference: ticketReference, entryId });
          status = 'registered'; detail = 'Ticket registered for target tournament.';
        } else {
          status = 'ticket_unavailable'; detail = 'Awarded ticket is not available to redeem.';
        }
      }
    } else {
      const closed = !registered && seatCanNoLongerBeTaken(db, source, targetId, userId);
      if (closed && convertSeatTicket(db, { userId, sourceReference: ticketReference, tournament: closed })) {
        status = 'converted'; detail = 'Target can no longer seat the winner; the seat became a value ticket.';
      }
    }
    db.prepare(`UPDATE satellite_target_receipts SET status=?,entry_id=?,detail=?,updated_at=datetime('now')
      WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`)
      .run(status, entryId, detail, sourceTournamentId, userId, ticketReference);
    if (!transactionOwned) db.exec('COMMIT');
    return { status, targetTournamentId: targetId };
  } catch (error) {
    if (!transactionOwned) db.exec('ROLLBACK');
    throw error;
  }
}

const TICKET_PREFIX = 'satellite:ticket:';

// Retry winners whose seat could not be registered when it was awarded (the target was full or
// not yet open). Only targets still registering and in the future are tried; a seat is never
// registered twice because registerSatelliteTarget returns early once a receipt is 'registered'.
// `refundPriorEntryFor(userId)` supplies the same refund hook the award path uses.
export function retryStuckSatelliteSeats(db, { transactionOwned = false, refundPriorEntryFor = () => null } = {}) {
  ensureReceipts(db);
  const stuck = db.prepare(`SELECT r.source_tournament_id, r.user_id, r.ticket_reference FROM satellite_target_receipts r
    JOIN tournaments t ON t.id=r.target_tournament_id
    WHERE r.status='target_unavailable' AND t.status='registering' AND datetime(t.start_at)>datetime('now')
    ORDER BY r.created_at`).all();
  const changed = [];
  for (const row of stuck) {
    const sourcePrefix = TICKET_PREFIX + row.source_tournament_id;
    if (!row.ticket_reference.startsWith(sourcePrefix)) continue;
    const outcome = registerSatelliteTarget(db, {
      userId: row.user_id, sourceTournamentId: row.source_tournament_id,
      runKey: row.ticket_reference.slice(sourcePrefix.length), transactionOwned,
      refundPriorEntry: refundPriorEntryFor(row.user_id),
    });
    if (outcome.status !== 'target_unavailable') {
      changed.push({ userId: row.user_id, sourceTournamentId: row.source_tournament_id, ...outcome });
    }
  }
  return changed;
}

/**
 * House seats left over from before a spare seat became a value ticket at once: the winner already
 * sat in a target that has since run, so the seat buys nothing. Returns the seats converted.
 */
export function convertSpareHouseSeats(db) {
  ensureReceipts(db);
  ensureTicketTable(db);
  const spare = db.prepare(`SELECT r.source_tournament_id, r.user_id, r.ticket_reference, r.target_tournament_id
    FROM satellite_target_receipts r
    JOIN tournaments s ON s.id=r.source_tournament_id AND s.owner_id IS NULL
    WHERE r.status='already_registered' ORDER BY r.created_at`).all();
  const converted = [];
  for (const row of spare) {
    const tournament = db.prepare('SELECT * FROM tournaments WHERE id=?').get(row.target_tournament_id);
    if (!convertSeatTicket(db, { userId: row.user_id, sourceReference: row.ticket_reference, tournament })) continue;
    db.prepare(`UPDATE satellite_target_receipts SET status='converted', detail=?, updated_at=datetime('now')
      WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`)
      .run('Winner already held a seat in the target; the spare seat became a value ticket.',
        row.source_tournament_id, row.user_id, row.ticket_reference);
    converted.push({ userId: row.user_id, sourceTournamentId: row.source_tournament_id, status: 'converted' });
  }
  return converted;
}

/**
 * A cancelled target refunds every ticket entry the seat's value (the target's buy-in + fee),
 * the way a paid entry gets its buy-in back; a ticket nothing else accepts would be worthless.
 * A ticket entrant who already cashed in this run keeps the prize instead. `pay(userId, amount,
 * reference, memo)` writes the refund once per reference and returns whether it did; it runs
 * inside the caller's transaction. Returns the seats refunded.
 */
export function refundSatelliteSeats(db, targetTournamentId, pay) {
  ensureReceipts(db);
  const target = db.prepare('SELECT name, buyin, fee FROM tournaments WHERE id=?').get(targetTournamentId);
  const value = Math.max(0, Number(target?.buyin) || 0) + Math.max(0, Number(target?.fee) || 0);
  if (!target || value <= 0) return 0;
  const entries = db.prepare(`SELECT user_id, entry_id FROM tourney_regs WHERE tournament_id=? AND entry_id LIKE 'satellite:%'
    UNION SELECT user_id, entry_id FROM tourney_award_entries WHERE tournament_id=? AND entry_id LIKE 'satellite:%'`)
    .all(targetTournamentId, targetTournamentId);
  const redeemed = db.prepare(`SELECT id FROM transactions WHERE user_id=? AND tournament_id=? AND session_id=?
    AND kind='satellite_target_redeem'`);
  const cashed = db.prepare(`SELECT 1 FROM transactions WHERE user_id=? AND tournament_id=? AND id>?
    AND kind IN ('tourney_payout','tourney_win','tourney_deal') AND amount>0`);
  let refunded = 0;
  for (const { user_id: userId, entry_id: entryId } of entries) {
    const redeem = redeemed.get(userId, targetTournamentId, entryId);
    if (!redeem || cashed.get(userId, targetTournamentId, redeem.id)) continue;
    if (!pay(userId, value, `withdraw:${entryId}`, `Cancelled ${target.name}: satellite seat refunded`, targetTournamentId)) continue;
    db.prepare(`UPDATE satellite_target_receipts SET status='refunded', detail=?, updated_at=datetime('now')
      WHERE user_id=? AND entry_id=?`).run('Target cancelled; seat value refunded.', userId, entryId);
    settleSeatTicket(db, { userId, entryId });
    refunded += 1;
  }
  return refunded;
}

/**
 * Pay out, at its value (the target's buy-in + fee), every organizer satellite seat that can no longer be placed: the target was deleted,
 * has started or closed while the seat waited, or the winner already held a seat that could not
 * be refunded. The unused ticket is spent (-1 TICKET 'satellite_seat_cashout') and `pay(userId,
 * amount, reference, memo)` credits the seat value once. Seats still waiting for a future
 * target are left to retryStuckSatelliteSeats. Returns the seats paid out.
 */
export function cashOutStrandedSatelliteSeats(db, pay) {
  ensureReceipts(db);
  // Organizer satellites only: their targets never recur, so a seat that missed its target is
  // lost for good. A house target recurs, and the retry places the seat in its next run.
  const stranded = db.prepare(`SELECT r.source_tournament_id, r.user_id, r.ticket_reference, r.target_tournament_id,
      COALESCE(t.buyin + t.fee, s.target_buyin) seat_value, s.name source_name
    FROM satellite_target_receipts r
    JOIN tournaments s ON s.id=r.source_tournament_id AND s.owner_id IS NOT NULL
    LEFT JOIN tournaments t ON t.id=r.target_tournament_id
    WHERE r.status='already_registered'
      OR (r.status='target_unavailable' AND (t.id IS NULL OR t.status<>'registering' OR datetime(t.start_at)<=datetime('now')))
    ORDER BY r.created_at`).all();
  const awarded = db.prepare(`SELECT 1 FROM transactions WHERE user_id=? AND reference=? AND currency='TICKET' AND amount>0`);
  const paidOut = [];
  for (const row of stranded) {
    const value = Number(row.seat_value) || 0;
    const wallet = db.prepare('SELECT tickets FROM users WHERE id=?').get(row.user_id);
    // Only this seat's own awarded ticket is spent, never another ticket the player holds.
    if (value <= 0 || !(Number(wallet?.tickets) >= 1) || !awarded.get(row.user_id, row.ticket_reference)) continue;
    // A seat ticket already used for an entry (or settled) has nothing left to pay out.
    const typed = seatTicketFor(db, { userId: row.user_id, sourceReference: row.ticket_reference });
    if (typed && typed.state !== 'issued') continue;
    const reference = `satellite-cashout:${row.ticket_reference}`;
    if (!pay(row.user_id, value, reference, `${row.source_name}: seat paid at its value`, row.source_tournament_id)) continue;
    db.prepare('UPDATE users SET tickets=tickets-1 WHERE id=?').run(row.user_id);
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
      VALUES(?,?,?,?,?,?,?,?)`).run(row.user_id, 'satellite_seat_cashout', 'TICKET', -1, wallet.tickets - 1,
      `${row.source_name}: seat paid at its value`, `${reference}:ticket`, row.source_tournament_id);
    db.prepare(`UPDATE satellite_target_receipts SET status='paid_out', detail=?, updated_at=datetime('now')
      WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`)
      .run('Seat could not be placed; paid at its value.', row.source_tournament_id, row.user_id, row.ticket_reference);
    settleSeatTicket(db, { userId: row.user_id, sourceReference: row.ticket_reference });
    paidOut.push({ userId: row.user_id, sourceTournamentId: row.source_tournament_id, amount: value });
  }
  return paidOut;
}

/**
 * True when the player holds (or held, before busting) a seat in the target won through a
 * satellite. That admission counts as an entry, so a private event's re-entry needs no invite.
 */
export function admittedBySatellite(db, targetTournamentId, userId) {
  ensureReceipts(db);
  return !!db.prepare(`SELECT 1 FROM satellite_target_receipts WHERE target_tournament_id=? AND user_id=?
    AND status='registered'`).get(targetTournamentId, userId);
}
