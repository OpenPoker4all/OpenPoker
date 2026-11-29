/**
 * Play Money reloads and trophies.
 *
 * A player can reload free Play Money only up to RELOAD_CEILING (10,000 Play Money). Anything above
 * the ceiling was won at the tables, and only that profit can buy trophies. Trophies are kept for good
 * and rank the Play Money leaderboard, so a player stays on it after losing or reloading.
 * Amounts are in cents, like `users.balance`.
 */

export const RELOAD_CEILING = 1_000_000;

/**
 * The Trophy Store, priced like GGPoker's GEM Store ladder but in Play Money: 5,000 for a classic
 * trophy, 9,500 for a special one, up to 62,000,000 for the Grand Trophy. A trophy's points equal its
 * Play Money price, so the leaderboard ranks players by the value of the trophies they hold.
 */
const LADDER = [
  ['classic', 'Classic Trophy', 5_000],
  ['special', 'Special Trophy', 9_500],
  ['silver', 'Silver Trophy', 23_000],
  ['gold', 'Gold Trophy', 45_500],
  ['emerald', 'Emerald Trophy', 90_000],
  ['sapphire', 'Sapphire Trophy', 220_000],
  ['ruby', 'Ruby Trophy', 420_000],
  ['platinum', 'Platinum Trophy', 800_000],
  ['diamond', 'Diamond Trophy', 1_950_000],
  ['royal-flush', 'Royal Flush Trophy', 3_800_000],
  ['champion', 'Champion Trophy', 7_500_000],
  ['legend', 'Legend Trophy', 18_000_000],
  ['crown', 'Crown Trophy', 33_000_000],
  ['grand', 'DanGG Grand Trophy', 62_000_000],
];

/** GEMs a trophy costs per Play Money of its price: a 5,000 Play Money trophy costs 5,000 GEMs. */
export const GEMS_PER_PLAY_MONEY = 1;

export const TROPHIES = Object.freeze(LADDER.map(([id, name, playMoney], rank) =>
  Object.freeze({ id, name, rank, playMoney, cost: playMoney * 100, gems: playMoney * GEMS_PER_PLAY_MONEY, points: playMoney })));

const cents = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0);

/** Play Money a player may still reload: up to the ceiling, never below zero. */
export function reloadRoom(balance) {
  return Math.max(0, RELOAD_CEILING - cents(balance));
}

/** Profit above the ceiling, the only Play Money that can buy trophies. */
export function trophyFunds(balance) {
  return Math.max(0, cents(balance) - RELOAD_CEILING);
}

export function trophyById(id) {
  return TROPHIES.find((t) => t.id === String(id ?? '')) ?? null;
}

/** @returns {{ ok: true } | { ok: false, status: number, error: string }} */
export function checkReload(amount, balance) {
  const room = reloadRoom(balance);
  if (room === 0) return { ok: false, status: 409, error: 'You can reload up to 10,000 Play Money. Your balance is already at or above 10,000.' };
  if (amount > room) return { ok: false, status: 400, error: `You can reload up to 10,000 Play Money: ${(room / 100).toLocaleString('en-US')} Play Money left to reload.` };
  return { ok: true };
}

/** @returns {{ ok: true } | { ok: false, status: number, error: string }} */
export function checkTrophyBuy(trophy, balance) {
  if (!trophy) return { ok: false, status: 400, error: 'Unknown trophy' };
  const funds = trophyFunds(balance);
  if (funds < trophy.cost) {
    return { ok: false, status: 400, error: `Trophies are bought with Play Money above 10,000. You have ${(funds / 100).toLocaleString('en-US')} Play Money of profit.` };
  }
  return { ok: true };
}

/** @returns {{ ok: true } | { ok: false, status: number, error: string }} for a GEM purchase. */
export function checkTrophyGemBuy(trophy, gems) {
  if (!trophy) return { ok: false, status: 400, error: 'Unknown trophy' };
  const have = Math.max(0, cents(gems));
  if (have < trophy.gems) {
    return { ok: false, status: 400, error: `${trophy.name} costs ${trophy.gems.toLocaleString('en-US')} GEMs. You have ${have.toLocaleString('en-US')} GEMs.` };
  }
  return { ok: true };
}

/**
 * Trophy Forge: trade trophies up the ladder. A trophy is made from two of the trophy two steps
 * below it plus one of the trophy just below (2 x 5,000 + 1 x 9,500 = the 23,000 Silver Trophy);
 * the Special Trophy, with nothing two steps below, is made from two Classic Trophies.
 * Returns the ingredients, or null when the trophy cannot be forged.
 */
export function forgeRecipe(id) {
  const target = trophyById(id);
  if (!target || target.rank === 0) return null;
  if (target.rank === 1) return Object.freeze([Object.freeze({ kind: TROPHIES[0].id, count: 2 })]);
  return Object.freeze([
    Object.freeze({ kind: TROPHIES[target.rank - 2].id, count: 2 }),
    Object.freeze({ kind: TROPHIES[target.rank - 1].id, count: 1 }),
  ]);
}

/** @returns {{ ok: true } | { ok: false, status: number, error: string }} for `owned` = [{ kind, count }]. */
export function checkForge(id, owned) {
  const recipe = forgeRecipe(id);
  if (!recipe) return { ok: false, status: 400, error: 'This trophy cannot be forged' };
  const have = new Map((owned || []).map((o) => [o.kind, Number(o.count) || 0]));
  const missing = recipe.filter((r) => (have.get(r.kind) ?? 0) < r.count);
  if (missing.length) {
    const list = missing.map((r) => `${r.count} x ${trophyById(r.kind).name}`).join(' and ');
    return { ok: false, status: 400, error: `To forge it you need ${list}.` };
  }
  return { ok: true };
}
