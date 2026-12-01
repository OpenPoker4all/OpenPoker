// Always-on demo tournaments. For every tournament game the lobby keeps one event
// registering, one in late registration and one running past late registration,
// all filled with bots, so a visitor can watch each phase and a tester can join
// each game at any time. Each event walks the normal lifecycle (registering →
// late reg → running → finished); the keeper only fills a phase that is empty.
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
  bots: 12, // two full six-seat flights
  maxPlayers: 60,
  startingStack: 10_000,
  blindMinutes: 10, // bots bust fast; ten-minute levels keep an event alive past late reg
  lateRegMinutes: 30,
  registerLeadMinutes: 30,
  gtd: 0, // no prize money: a demo must not be a free source of chips
  maxRunningPerFormat: 2,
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

/**
 * A new showcase row for one format and phase. `seq` makes the id and name unique.
 * A late or running event starts now; a running one has late registration already
 * closed, so the lobby shows it as Running from the first second.
 */
export function showcaseRow(fmt, phase, now, seq) {
  const rules = SHOWCASE_RULES;
  const startAt = phase === 'registering' ? (Math.floor(now / HALF_HOUR) + 1) * HALF_HOUR : now;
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
    late_reg: phase === 'running' ? 0 : rules.lateRegMinutes,
    mode: 'STANDARD',
  };
}

/**
 * What the keeper must do now.
 * - create: rows to insert; `startNow` rows are started with bots right away.
 * - start: registering showcase events whose start time has come.
 * - retire: the oldest running events beyond the per-format cap that no human plays or watches.
 *
 * @param {Array<object>} rows every showcase tournament row that is not finished
 * @param {number} now
 * @param {{ nextSeq: (fmt: object) => number, hasHumans?: (id: string) => boolean, isActive?: (row: object) => boolean }} deps
 *   hasHumans: true while a human is registered, seated or watching the event.
 */
export function planShowcase(rows, now, { nextSeq, hasHumans = () => false, isActive = () => true }) {
  const create = [];
  const start = [];
  const retire = [];
  for (const fmt of SHOWCASE_FORMATS) {
    const mine = rows.filter((t) => isShowcaseId(t.id) && formatOf(t) === fmt);
    const due = mine.filter((t) => t.status === 'registering' && Date.parse(t.start_at) <= now);
    start.push(...due.map((t) => t.id));
    // A registering event that is due becomes this format's late-reg event this tick.
    const phases = mine.map((t) => (due.includes(t) ? 'late'
      : t.status === 'running' && !isActive(t) ? 'done' : showcasePhase(t, now)));
    for (const phase of ['registering', 'late', 'running']) {
      if (phases.includes(phase)) continue;
      create.push({ row: showcaseRow(fmt, phase, now, nextSeq(fmt)), startNow: phase !== 'registering' });
    }
    const running = mine
      .filter((t, i) => phases[i] === 'running' && !hasHumans(t.id))
      .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    const extra = phases.filter((p) => p === 'running').length - SHOWCASE_RULES.maxRunningPerFormat;
    if (extra > 0) retire.push(...running.slice(0, extra).map((t) => t.id));
  }
  return { create, start, retire };
}

/** Bot names shown as registrants before a showcase event starts. Stable per event. */
export function showcaseRegistrants(t, count = SHOWCASE_RULES.bots) {
  if (!isShowcaseId(t?.id)) return [];
  let seed = 0;
  for (const ch of t.id) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const seen = new Set();
  const out = [];
  for (let i = 0; out.length < count && i < count * 8; i++) {
    const nick = botName(seed + i * 7);
    if (seen.has(nick)) continue;
    seen.add(nick);
    out.push({ id: `bot-reg-${t.id}-${out.length}`, nick, country: '', isBot: true });
  }
  return out;
}
