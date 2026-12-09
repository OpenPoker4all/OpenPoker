import { MAX_TOURNAMENT_LEVEL } from './tournament-blinds.js';

export function reloadRules(input) {
  const number = (key, max, cap = false) => {
    const value = input[key] === undefined ? 0 : input[key];
    if (cap && (value === 'unlimited' || value === -1)) return -1;
    if (!Number.isSafeInteger(value) || value < 0 || value > max)
      throw Object.assign(new Error('Invalid ' + key), {status:400});
    return value;
  };
  const rules = {
    reentry_max: number('reentry_max', 1_000_000, true),
    rebuy_max: number('rebuy_max', 1_000_000, true),
    rebuy_until_level: number('rebuy_until_level', MAX_TOURNAMENT_LEVEL),
    addon_chips: number('addon_chips', 9_000_000_000),
    addon_fee: number('addon_fee', 9_000_000_000),
  };
  if ((!rules.rebuy_until_level && (rules.rebuy_max || rules.addon_chips)) ||
      (rules.addon_fee && !rules.addon_chips) || (rules.addon_chips && rules.rebuy_until_level === MAX_TOURNAMENT_LEVEL))
    throw Object.assign(new Error('Invalid rebuy period or add-on configuration'), {status:400});
  return rules;
}

export function addonBreak(t, now = Date.now()) {
  return !!t?.addon_chips && now < t.addonBreakUntil;
}

/**
 * Older formats stop once for a 60-second add-on break of their own when the rebuy period is
 * over. A GG event has no such break: its add-on is offered in the synchronized break.
 */
export function usesLegacyAddonBreak(t) {
  return !!t?.addon_chips && t.payoutCurve !== 'gg' && t.level > t.rebuy_until_level;
}

/** Whether the add-on can be bought now. A GG event answers from its synchronized offer alone. */
export function addonPurchasable(t, now = Date.now()) {
  // The room clears addonOpen on its sweep after the break: until then the break's own end
  // decides, so an add-on is never sold after the countdown reached zero.
  if (t?.payoutCurve === 'gg') return !!t.addonOpen && !(Number(t.activeBreak?.endAt) > 0 && now >= Number(t.activeBreak.endAt));
  return !!t?.addonOpen || addonBreak(t, now);
}

export function reloadOffer(t, kind, level, stack, used, inBreak) {
  if (kind === 'rebuy' && level <= t.rebuy_until_level && stack <= t.starting_stack && (t.rebuy_max === -1 || used < t.rebuy_max))
    return {chips:t.starting_stack, price:t.buyin};
  if (kind === 'addon' && inBreak && stack > 0 && t.addon_chips && !used)
    return {chips:t.addon_chips, price:t.addon_fee};
  return null;
}

/**
 * GG-curve events price rebuys and add-ons with rebuy_cost / addon_cost and buy them through the
 * HTTP tournament controls; every other managed event uses the table socket and reloadOffer().
 * Exactly one transport serves an event, so neither price can be bypassed through the other.
 */
export const usesGgReloadControls = t => t?.payout_curve === 'gg';

/**
 * A paid rebuy or add-on is one unit: the chips at the table (`apply`), the charge with its pool
 * and counter rows (`charge`), and the saved room (`save`, true when it was written). The
 * database part is one transaction. If the charge fails or the room cannot be saved, it is
 * rolled back and the player's seat is put back as it was, so a restart can never find a player
 * charged for chips the saved room does not hold.
 */
export function commitReload(db, { player, room, apply, charge, save }) {
  const before = { stack: player.stack, pendingChips: player.pendingChips, rebuysUsed: player.rebuysUsed, addonTaken: player.addonTaken };
  const poolBefore = room.tournament.prizePool;
  // The write lock comes first: if it cannot be taken, the seat has not been touched yet.
  db.exec('BEGIN IMMEDIATE');
  // SQLite may already have rolled the transaction back (a constraint with automatic rollback):
  // a second ROLLBACK would throw and skip the restore, leaving chips at the table uncharged.
  const undo = () => {
    try { if (db.isTransaction) db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    Object.assign(player, before);
    room.tournament.prizePool = poolBefore;
  };
  try {
    const applied = apply();
    if (!applied.ok) { undo(); return applied; }
    charge(applied);
    if (!save()) throw Object.assign(new Error('The purchase could not be saved, so nothing was charged. Please try again.'), { status: 503 });
    db.exec('COMMIT');
    return applied;
  } catch (error) {
    undo();
    throw error;
  }
}

/**
 * How a tournament's rebuy/add-on is bought and in which currency, for the table to show: GG
 * events use the tournament routes, which charge Play Money or USD cents (`usesPlayWallet` is
 * the same rule those routes use); older formats reload through the table socket.
 */
export function reloadDescriptor(t, usesPlayWallet) {
  return { reloadVia: usesGgReloadControls(t) ? 'tournament' : 'socket', reloadCurrency: usesPlayWallet(t) ? 'PLAY' : 'USD' };
}
