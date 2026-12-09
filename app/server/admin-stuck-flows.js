// SuperAdmin "Stuck flows": Cash Chip and Spin states that hold chips and that nothing
// resolves automatically while the server keeps running (mapped 2026-12-06). Read-only: each
// row names the existing route or workflow that resolves it.

export const STUCK_AFTER_MS = 6 * 60 * 60 * 1000;
export const STUCK_ROW_LIMIT = 50;

const iso = (ms) => new Date(ms).toISOString();

const QUERIES = Object.freeze({
  // A restart left a round part-paid: resolved place by place through the admin spin route.
  disputedSpinRounds: `SELECT id, table_id, state, entry_total, created_at FROM organizer_chip_spin_rounds
    WHERE state = 'disputed' ORDER BY created_at LIMIT ?`,
  // A committed round older than the window: its table errored or vanished mid-game.
  committedSpinRounds: `SELECT id, table_id, state, entry_total, committed_at FROM organizer_chip_spin_rounds
    WHERE state = 'committed' AND committed_at < ? ORDER BY committed_at LIMIT ?`,
  // A payout failure paused the event: resolved through the admin tournament resolve route.
  pausedChipEvents: `SELECT id, name, owner_id, entrants, start_at FROM tournaments
    WHERE chip_economy = 1 AND status = 'paused' ORDER BY start_at LIMIT ?`,
  // Past its start with too few players: the scheduler waits for two. Cancel & refund.
  chipEventsPastStart: `SELECT id, name, owner_id, entrants, start_at FROM tournaments
    WHERE chip_economy = 1 AND status = 'registering' AND start_at < ? ORDER BY start_at LIMIT ?`,
  // Seats still holding chips long after they opened (the table usually hit a financial error).
  openChipSessions: `SELECT session_id, organizer_id, user_id, table_id, held, opened_at FROM organizer_chip_sessions
    WHERE status = 'open' AND opened_at < ? ORDER BY opened_at LIMIT ?`,
  // Buybacks the organizer never settled; chips sit in payout:<id>.
  waitingBuybacks: `SELECT id, organizer_id, requester_id, chips, state, updated_at FROM organizer_chip_buybacks
    WHERE state IN ('requested', 'reported', 'disputed') AND updated_at < ? ORDER BY updated_at LIMIT ?`,
  // Credit lines that lock the borrower's wallet until settled.
  openSessionCredits: `SELECT id, organizer_id, user_id, amount, state, updated_at FROM organizer_session_credits
    WHERE state IN ('active', 'awaiting_payment') AND updated_at < ? ORDER BY updated_at LIMIT ?`,
  // Funding offers whose checkout started; the ticket chips wait on provider clearance.
  offeredFunding: `SELECT id, organizer_id, user_id, amount, state, updated_at FROM organizer_funding_requests
    WHERE state = 'offered' AND checkout_started = 1 AND updated_at < ? ORDER BY updated_at LIMIT ?`,
});

const AGED = new Set(['committedSpinRounds', 'chipEventsPastStart', 'openChipSessions', 'waitingBuybacks', 'openSessionCredits', 'offeredFunding']);

/** Every stuck-flow group with its rows; a group whose table is missing is reported, not thrown. */
export function listStuckFlows(db, nowMs, { stuckAfterMs = STUCK_AFTER_MS, limit = STUCK_ROW_LIMIT } = {}) {
  if (!Number.isFinite(nowMs)) throw new TypeError('nowMs must be a finite timestamp');
  const cutoff = iso(nowMs - stuckAfterMs);
  const groups = {};
  const errors = {};
  for (const [name, sql] of Object.entries(QUERIES)) {
    const args = name === 'chipEventsPastStart' ? [iso(nowMs), limit] : AGED.has(name) ? [cutoff, limit] : [limit];
    try { groups[name] = db.prepare(sql).all(...args); }
    catch (error) { groups[name] = []; errors[name] = error.message; }
  }
  const total = Object.values(groups).reduce((sum, rows) => sum + rows.length, 0);
  return { checkedAt: iso(nowMs), stuckAfterHours: stuckAfterMs / 3600000, total, groups, errors };
}
