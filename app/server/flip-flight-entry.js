import { randomUUID } from 'node:crypto';

const MAX_FLIGHTS = 8;
const MAX_STACKS = 5;

export function installFlipFlightEntrySchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS flip_play_entries (
    id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    flight INTEGER NOT NULL CHECK (flight BETWEEN 1 AND 8), stack_no INTEGER NOT NULL CHECK (stack_no BETWEEN 1 AND 5),
    amount INTEGER NOT NULL CHECK (amount > 0), status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid','refunded','consumed')),
    reference TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS flip_active_stack ON flip_play_entries(tournament_id,user_id,flight,stack_no) WHERE status<>'refunded';
  CREATE INDEX IF NOT EXISTS idx_flip_play_entries_player ON flip_play_entries(tournament_id,user_id,flight,status);`);
}

const fail = (message) => { throw Object.assign(new Error(message), { status: 409 }); };

// Dormant primitive: callers must explicitly provide wallet charge/refund hooks.
// No server route imports or invokes this module until gameplay integration lands.
export function createFlipFlightEntryStore(db, { charge, refund, now = () => Date.now() }) {
  installFlipFlightEntrySchema(db);
  function purchase({ tournamentId, userId, flight, stacks, amount, closesAt, isOpen = true }) {
    if (!Number.isInteger(flight) || flight < 1 || flight > MAX_FLIGHTS) fail('Flight must be between 1 and 8');
    if (!Number.isInteger(stacks) || stacks < 1 || stacks > MAX_STACKS) fail('Stacks must be between 1 and 5');
    if (!isOpen || now() >= closesAt) fail('This flight is closed');
    if (!Number.isSafeInteger(amount) || amount <= 0) fail('Invalid entry amount');
    db.exec('BEGIN IMMEDIATE');
    try {
      const exists = db.prepare("SELECT 1 FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND flight=? AND status<>'refunded'").get(tournamentId,userId,flight);
      if (exists) fail('Already registered for this flight');
      charge({ userId, tournamentId, amount: amount * stacks, reference: `flip-entry:${tournamentId}:${userId}:${flight}` });
      for (let stackNo = 1; stackNo <= stacks; stackNo++) {
        const id = randomUUID();
        db.prepare('INSERT INTO flip_play_entries(id,tournament_id,user_id,flight,stack_no,amount,reference) VALUES(?,?,?,?,?,?,?)')
          .run(id,tournamentId,userId,flight,stackNo,amount,`entry:${id}`);
      }
      db.exec('COMMIT');
      return { ok: true, flight, stacks, amount: amount * stacks };
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  }
  function retryableRefund({ tournamentId, userId, flight, closesAt }) {
    if (now() >= closesAt) fail('Unregistration closed');
    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = db.prepare("SELECT * FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND flight=? AND status='paid'").all(tournamentId,userId,flight);
      if (!rows.length) { db.exec('COMMIT'); return { refunded: 0, amount: 0 }; }
      const amount = rows.reduce((sum,row) => sum + row.amount, 0);
      refund({ userId, tournamentId, amount, reference: `flip-refund:${tournamentId}:${userId}:${flight}` });
      db.prepare("UPDATE flip_play_entries SET status='refunded' WHERE tournament_id=? AND user_id=? AND flight=? AND status='paid'").run(tournamentId,userId,flight);
      db.exec('COMMIT');
      return { refunded: rows.length, amount };
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  }
  return { purchase, retryableRefund };
}
