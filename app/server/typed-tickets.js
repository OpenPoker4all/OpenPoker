// Typed tournament tickets. users.tickets stays the counted wallet the rest of the app reads;
// user_tickets says what each counted ticket is: a seat in one event, or a value ticket that
// buys any Play Money event with the same buy-in plus fee. Every change to the count writes a
// TICKET transaction with a stable reference, so retries never move the count twice.
// A value ticket's value is in wallet-balance units (what the entry would have charged), so a
// legacy and a GG-format Play Money event only match when they cost the same money.
import { entryWalletCost } from './play-wallet.js';

export function ensureTicketTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS user_tickets (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('seat','value')),
    target_tournament_id TEXT,
    original_target_tournament_id TEXT,
    value INTEGER,
    expires_at TEXT,
    state TEXT NOT NULL DEFAULT 'issued' CHECK (state IN ('issued','redeemed','expired','paid_out')),
    source_reference TEXT NOT NULL,
    redeemed_entry_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id,source_reference)
  );
  CREATE INDEX IF NOT EXISTS user_tickets_user_state ON user_tickets(user_id,state);`);
}

// SAVEPOINT nests inside a caller's transaction and also works on its own.
function atomic(db, work) {
  db.exec('SAVEPOINT typed_ticket');
  try {
    const out = work();
    db.exec('RELEASE typed_ticket');
    return out;
  } catch (error) {
    db.exec('ROLLBACK TO typed_ticket');
    db.exec('RELEASE typed_ticket');
    throw error;
  }
}

const orNull = row => row ?? null;
const nowIso = () => new Date().toISOString();
const isPlayMoney = t => Number(t?.play_money) === 1;
// Value tickets buy plain Play Money events only: no chip economy and no special format.
const takesValueTicket = t => isPlayMoney(t) && !Number(t?.chip_economy) && !String(t?.ruleset || '');

function moveCount(db, { userId, delta, kind, memo, reference, tournamentId = null, sessionId = null }) {
  db.prepare('UPDATE users SET tickets=tickets+? WHERE id=?').run(delta, userId);
  const after = db.prepare('SELECT tickets FROM users WHERE id=?').get(userId);
  db.prepare(`INSERT INTO transactions
    (user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(userId, kind, 'TICKET', delta, Number(after?.tickets ?? 0), memo, sessionId, reference, tournamentId);
}

// Records what an already-counted ticket is. The award itself (users.tickets+1) is written by
// whoever granted it, so issuing never changes the count.
export function issueSeatTicket(db, { userId, targetTournamentId, sourceReference, expiresAt = null }) {
  if (!userId || !targetTournamentId || !sourceReference) throw new Error('A seat ticket needs a user, a target and a source reference.');
  db.prepare(`INSERT INTO user_tickets
    (user_id,kind,target_tournament_id,original_target_tournament_id,expires_at,source_reference)
    VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,source_reference) DO NOTHING`)
    .run(userId, 'seat', targetTournamentId, targetTournamentId, expiresAt, sourceReference);
  return orNull(db.prepare('SELECT * FROM user_tickets WHERE user_id=? AND source_reference=?').get(userId, sourceReference));
}

// One ordered read for the whole lobby. Keep the same expiry priority for redemption.
export function ticketLookup(db, userId, now = nowIso()) {
  const tickets = userId ? db.prepare(`SELECT * FROM user_tickets
    WHERE user_id=? AND state='issued'
      AND (expires_at IS NULL OR datetime(expires_at) > datetime(?))
    ORDER BY expires_at IS NULL, datetime(expires_at), id`).all(userId, now) : [];
  return tournament => tickets.find(ticket =>
    ticket.kind === 'seat' ? ticket.target_tournament_id === tournament.id :
      ticket.kind === 'value' && takesValueTicket(tournament) && ticket.value === entryWalletCost(tournament)
  ) ?? null;
}

export function findUsableTicket(db, { userId, tournament, now = nowIso() }) {
  return tournament ? ticketLookup(db, userId, now)(tournament) : null;
}

// Uses a matching ticket for one entry. Calling again with the same entry returns the same
// ticket and changes nothing. Returns null when the player holds no matching ticket.
export function redeemTicketForEntry(db, { userId, tournament, entryId, now = nowIso() }) {
  if (!entryId) throw new Error('Redeeming a ticket needs an entry id.');
  return atomic(db, () => {
    const prior = db.prepare(`SELECT * FROM user_tickets WHERE user_id=? AND state='redeemed' AND redeemed_entry_id=?`).get(userId, entryId);
    if (prior) return prior;
    const ticket = findUsableTicket(db, { userId, tournament, now });
    if (!ticket) return null;
    db.prepare(`UPDATE user_tickets SET state='redeemed',redeemed_entry_id=?,updated_at=datetime('now') WHERE id=?`).run(entryId, ticket.id);
    moveCount(db, { userId, delta: -1, kind: 'ticket_redeem', memo: `Ticket entry: ${tournament.name || tournament.id}`,
      reference: `ticket:redeem:${entryId}`, tournamentId: tournament.id, sessionId: entryId });
    return db.prepare('SELECT * FROM user_tickets WHERE id=?').get(ticket.id);
  });
}

// Marks a seat ticket used by an entry whose count move the caller already wrote (the satellite
// redemption writes its own TICKET -1). Changes nothing when the seat is not issued.
export function bindSeatToEntry(db, { userId, sourceReference, entryId }) {
  db.prepare(`UPDATE user_tickets SET state='redeemed',redeemed_entry_id=?,updated_at=datetime('now')
    WHERE user_id=? AND source_reference=? AND kind='seat' AND state='issued'`).run(entryId, userId, sourceReference);
}

// Gives the ticket back when a ticket-funded entry is withdrawn. True only the first time.
export function restoreTicketForEntry(db, { userId, entryId }) {
  return atomic(db, () => {
    const ticket = db.prepare(`SELECT * FROM user_tickets WHERE user_id=? AND state='redeemed' AND redeemed_entry_id=?`).get(userId, entryId);
    if (!ticket) return false;
    db.prepare(`UPDATE user_tickets SET state='issued',redeemed_entry_id=NULL,updated_at=datetime('now') WHERE id=?`).run(ticket.id);
    moveCount(db, { userId, delta: 1, kind: 'ticket_restore', memo: 'Ticket returned after withdrawal',
      reference: `ticket:restore:${entryId}`, tournamentId: ticket.target_tournament_id });
    return true;
  });
}

// Writes off every issued ticket past its expiry. Returns how many were written off.
export function expireTickets(db, userId, now = nowIso()) {
  return atomic(db, () => {
    const due = db.prepare(`SELECT * FROM user_tickets WHERE user_id=? AND state='issued'
      AND expires_at IS NOT NULL AND datetime(expires_at) <= datetime(?)`).all(userId, now);
    for (const ticket of due) {
      db.prepare(`UPDATE user_tickets SET state='expired',updated_at=datetime('now') WHERE id=?`).run(ticket.id);
      moveCount(db, { userId, delta: -1, kind: 'ticket_expire', memo: 'Ticket expired',
        reference: `ticket:expire:${ticket.id}`, tournamentId: ticket.target_tournament_id });
    }
    return due.length;
  });
}

// When a seat's Play Money target can no longer seat the player, the seat becomes a value
// ticket worth what the target's entry costs in the wallet. USD targets never convert.
export function convertSeatTicket(db, { userId, sourceReference, tournament }) {
  if (!takesValueTicket(tournament)) return false;
  const changed = db.prepare(`UPDATE user_tickets
    SET kind='value',value=?,target_tournament_id=NULL,updated_at=datetime('now')
    WHERE user_id=? AND source_reference=? AND kind='seat' AND state='issued' AND target_tournament_id=?`)
    .run(entryWalletCost(tournament), userId, sourceReference, tournament.id);
  return Number(changed.changes) === 1;
}

// A seat paid out at its value instead of being used (target cancelled, or the seat could not be
// placed). The caller wrote the money and any count move; this only stops the seat being usable
// or restorable. Match by the entry it paid for, or by the award it came from while unused.
export function settleSeatTicket(db, { userId, entryId = null, sourceReference = null }) {
  ensureTicketTable(db);
  const changed = entryId
    ? db.prepare(`UPDATE user_tickets SET state='paid_out',updated_at=datetime('now')
        WHERE user_id=? AND state='redeemed' AND redeemed_entry_id=?`).run(userId, entryId)
    : db.prepare(`UPDATE user_tickets SET state='paid_out',updated_at=datetime('now')
        WHERE user_id=? AND state='issued' AND source_reference=?`).run(userId, sourceReference);
  return Number(changed.changes) === 1;
}

// The typed ticket behind a satellite award, if one was recorded.
export function seatTicketFor(db, { userId, sourceReference }) {
  ensureTicketTable(db);
  return orNull(db.prepare('SELECT * FROM user_tickets WHERE user_id=? AND source_reference=?').get(userId, sourceReference));
}

export function listTickets(db, userId) {
  return db.prepare(`SELECT k.*,t.name AS target_name FROM user_tickets k
    LEFT JOIN tournaments t ON t.id=COALESCE(k.target_tournament_id,k.original_target_tournament_id)
    WHERE k.user_id=? ORDER BY k.id DESC`).all(userId).map(row => ({
    id: row.id,
    kind: row.kind,
    state: row.state,
    value: row.value,
    expiresAt: row.expires_at,
    sourceReference: row.source_reference,
    targetTournamentId: row.target_tournament_id,
    originalTargetTournamentId: row.original_target_tournament_id,
    targetName: row.target_name,
    createdAt: row.created_at,
  }));
}
