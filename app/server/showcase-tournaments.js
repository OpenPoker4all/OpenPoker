// Always-on demo tournaments (David's rule, 2026-12-05): one bot-filled tournament starts every
// half hour, on :00 and :30, the game rotating Hold'em → Omaha → Short Deck by slot. Each one is
// open to join for its first 30 minutes and runs to its last hand, so the lobby always has a
// running tournament anyone can watch. The keeper lists the next slot's event while it registers;
// only when nothing is running at all (a deploy, or every event finished early) does it start one
// at once, with registration open. It never makes a running event whose registration is closed.
//
// Everything here is a pure function over tournament rows; index.js applies the plan.

import { botName } from './table.js';

const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;

export const SHOWCASE_PREFIX = 'showcase-';

/** The games the demo covers, in lobby order. `game` matches tournamentGame(). */
export const SHOWCASE_FORMATS = Object.freeze([
  Object.freeze({ key: 'nlh', format: 'NLH', game: 'holdem', label: "Hold'em" }),
  Object.freeze({ key: 'plo', format: 'PLO', game: 'omaha', label: 'Omaha' }),
  Object.freeze({ key: 'sd', format: 'Short Deck', game: 'shortdeck', label: 'Short Deck' }),
]);

export const SHOWCASE_RULES = Object.freeze({
  // David's rule (2026-12-06): the bots play every half-hour event, nine full six-seat flights.
  // One table's worth of the 60 seats stays free, and a human joining a full flight takes a
  // bot's seat, so the event stays open to join for its first 30 minutes.
  bots: 54,
  maxPlayers: 60,
  startingStack: 10_000,
  blindMinutes: 10, // bots bust fast; ten-minute levels keep an event alive past late reg
  lateRegMinutes: 30,
  registerLeadMinutes: 30,
  gtd: 0, // no prize money: a demo must not be a free source of chips
  coverageMaxAgeMinutes: 90, // an empty old row is history, not active coverage
});

export function isShowcaseId(id) {
  return typeof id === 'string' && id.startsWith(SHOWCASE_PREFIX);
}

/** registering | late | running | done, by the same rule as the phone lobby's eventClock. */
export function showcasePhase(t, now) {
  if (t.status === 'registering') return 'registering';
  if (t.status !== 'running') return 'done';
  const start = Date.parse(t.start_at);
  const lateEnd = start + (Number(t.late_reg) || 0) * MINUTE;
  return Number.isFinite(start) && now < lateEnd ? 'late' : 'running';
}

function formatOf(t) {
  return SHOWCASE_FORMATS.find((f) => t.id.startsWith(`${SHOWCASE_PREFIX}${f.key}-`)) || null;
}

/** The half-hour slot `ms` falls in. */
export const showcaseSlot = (ms) => Math.floor(ms / HALF_HOUR);

/** The game a slot's tournament plays: Hold'em, Omaha, Short Deck, Hold'em, ... */
export function showcaseFormatForSlot(slot) {
  const n = SHOWCASE_FORMATS.length;
  return SHOWCASE_FORMATS[((slot % n) + n) % n];
}

/**
 * A new showcase row. `seq` makes the id and name unique. A registering row starts at the next
 * :00 or :30; a 'late' row starts now with late registration open for its first 30 minutes.
 */
export function showcaseRow(fmt, phase, now, seq) {
  const rules = SHOWCASE_RULES;
  const startAt = phase === 'registering' ? (showcaseSlot(now) + 1) * HALF_HOUR : now;
  return {
    id: `${SHOWCASE_PREFIX}${fmt.key}-${seq}`,
    name: `${fmt.label} · Play Money #${seq}`,
    game: fmt.game,
    format: fmt.format,
    buyin: 0,
    fee: 0,
    gtd: rules.gtd,
    start_at: new Date(startAt).toISOString(),
    status: 'registering',
    max_players: rules.maxPlayers,
    entrants: rules.bots,
    starting_stack: rules.startingStack,
    blind_speed: rules.blindMinutes,
    late_reg: rules.lateRegMinutes,
    mode: 'STANDARD',
  };
}

/**
 * What the keeper must do now.
 * - start: registering showcase events whose start time has come.
 * - create: the next slot's registering event when it is missing, and, only when no showcase
 *   event is running or starting, one for the current slot started now (`startNow`).
 * - retire: registering events that are not the next slot's and have no human registered
 *   (leftovers of an older schedule). Running events always play to their last hand.
 *
 * @param {Array<object>} rows every showcase tournament row that is not finished
 * @param {number} now
 * @param {{ nextSeq: (fmt: object) => number, hasHumans?: (id: string) => boolean, isActive?: (row: object) => boolean }} deps
 *   hasHumans: true while a human is registered, seated or watching the event.
 *   isActive: false for an old running row that no longer counts as live coverage.
 */
export function planShowcase(rows, now, { nextSeq, hasHumans = () => false, isActive = () => true }) {
  const mine = rows.filter((t) => isShowcaseId(t.id) && formatOf(t));
  const due = mine.filter((t) => t.status === 'registering' && Date.parse(t.start_at) <= now);
  // After an outage an event can be due so long ago that its late registration has already
  // closed; starting it would open a tournament nobody can join. It is retired and replaced,
  // unless a player registered for it.
  const lateRegOpen = (t) => Date.parse(t.start_at) + (Number(t.late_reg) || 0) * MINUTE > now;
  const joinable = due.filter(lateRegOpen);
  const overdue = due.filter((t) => !lateRegOpen(t));
  const start = [...joinable, ...overdue.filter((t) => hasHumans(t.id))].map((t) => t.id);
  const create = [];
  const retire = overdue.filter((t) => !hasHumans(t.id)).map((t) => t.id);

  const nextSlot = showcaseSlot(now) + 1;
  const nextFmt = showcaseFormatForSlot(nextSlot);
  const nextStartMs = nextSlot * HALF_HOUR;
  const waiting = mine.filter((t) => t.status === 'registering' && !due.includes(t));
  const listed = waiting.find((t) => formatOf(t) === nextFmt && Date.parse(t.start_at) === nextStartMs);
  for (const t of waiting) if (t !== listed && !hasHumans(t.id)) retire.push(t.id);
  if (!listed) create.push({ row: showcaseRow(nextFmt, 'registering', now, nextSeq(nextFmt)), startNow: false });

  const running = mine.some((t) => t.status === 'running' && isActive(t));
  if (!running && !joinable.length) {
    const fmt = showcaseFormatForSlot(showcaseSlot(now));
    create.push({ row: showcaseRow(fmt, 'late', now, nextSeq(fmt)), startNow: true });
  }
  return { create, start, retire };
}

/** Bot names shown as registrants before a showcase event starts. Stable per event. */
export function showcaseRegistrants(t, count = SHOWCASE_RULES.bots) {
  if (!isShowcaseId(t?.id)) return [];
  let seed = 0;
  for (const ch of t.id) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  // The bot name pool is smaller than the field: a name's second use is "NitWizard2", and so on.
  const uses = new Map();
  const out = [];
  for (let i = 0; out.length < count; i++) {
    const base = botName(seed + i * 7);
    const n = (uses.get(base) || 0) + 1;
    uses.set(base, n);
    out.push({ id: `bot-reg-${t.id}-${out.length}`, nick: n === 1 ? base : `${base}${n}`, country: '', isBot: true });
  }
  return out;
}
