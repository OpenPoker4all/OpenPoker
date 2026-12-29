/**
 * Bot fields for the seeded house tournaments.
 *
 * These events once advertised an entrant count nobody stood behind. Every advertised entry is
 * now a real registration: labelled bots enter ahead of the start with a sponsored Play Money
 * buy-in, and give up places as people register.
 */

const BIG_FIELD = 120;
const FIELD = 54;
const SATELLITE_FIELD = 6;
/** Bot accounts the events share; one bot may play several events. */
const BOT_POOL = BIG_FIELD;
/** Each event starts at another place in the pool, so standings are not the same names. */
const POOL_STEP = 11;

const BIG_EVENTS = Object.freeze(['t4', 't9', 'mbr-3', 'mbr-4', 'mbr-5']);
const SATELLITES = Object.freeze(['sat-sunday', 'sat-mid', 'sat-high']);

export const SEEDED_EVENT_IDS = Object.freeze([
  ...Array.from({ length: 12 }, (_, i) => `t${i + 1}`),
  'flip-go', 'wsop-express-2', ...SATELLITES,
  'mbr-1', 'mbr-2', 'mbr-3', 'mbr-4', 'mbr-5',
]);

/** How many bots enter this event while no people need the places (0: not one of these events). */
export function houseBotTarget(t) {
  if (!t || !SEEDED_EVENT_IDS.includes(t.id)) return 0;
  if (t.owner_id != null || Number(t.private) || Number(t.chip_economy) || t.ruleset) return 0;
  if (SATELLITES.includes(t.id)) return SATELLITE_FIELD;
  return BIG_EVENTS.includes(t.id) ? BIG_FIELD : FIELD;
}

/**
 * @param {{ seats: number, counts: (id: string) => { humans: number, bots: number },
 *   syncEntrants: (id: string) => void, botAt: (position: number) => number,
 *   isEntered: (id: string, userId: number) => boolean, enter: (userId: number, t: object) => void,
 *   lastBots: (id: string, n: number) => number[], withdraw: (userId: number, t: object) => void }} deps
 */
export function createHouseBots({ seats, counts, syncEntrants, botAt, isEntered, enter, lastBots, withdraw }) {
  /**
   * Bring one registering event to its bot field: `reserve` keeps places free for people about
   * to register, `limit` caps new entries per call. Returns how many bots entered.
   */
  function reconcile(t, { reserve = 0, limit = Infinity } = {}) {
    const target = houseBotTarget(t);
    if (!target) return 0;
    syncEntrants(t.id);
    const { humans, bots } = counts(t.id);
    const capacity = Math.min(Number(t.max_players) || seats, seats);
    const wanted = Math.max(0, Math.min(target, capacity - humans - reserve));
    if (bots > wanted) {
      for (const userId of lastBots(t.id, bots - wanted)) withdraw(userId, t);
      return 0;
    }
    const missing = Math.min(wanted - bots, limit);
    const first = SEEDED_EVENT_IDS.indexOf(t.id) * POOL_STEP;
    let entered = 0;
    for (let k = 0; k < BOT_POOL && entered < missing; k += 1) {
      const userId = botAt((first + k) % BOT_POOL);
      if (isEntered(t.id, userId)) continue;
      enter(userId, t);
      entered += 1;
    }
    return entered;
  }
  return Object.freeze({ reconcile });
}
