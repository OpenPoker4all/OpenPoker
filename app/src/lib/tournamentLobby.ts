// Tournament lobby content (reference section 16). Every row and explainer mirrors
// what the server implements: tournament-lobby.js (structure, late reg, clock),
// table.js (bounty, mystery tiers, Quick Flip first hand) and tournament.js (payouts).
import { type TournamentDetail } from './api';
import { eventPlayMoney } from './tournamentMoney';
import { cashChips } from './organizer-chips-api';

const financial = (t: any, amount: number) => t.chip_economy ? cashChips(amount) : eventPlayMoney(t, amount);
import { ordinal } from './tournamentPrizes';

export type LobbyTheme = 'standard' | 'bounty' | 'mystery' | 'satellite' | 'flip' | 'shortdeck' | 'plo';
export type InfoRow = { label: string; value: string; explain?: Explainer };
export type Explainer = { title: string; body: string };

const startingBounty = (t: any) => t.bounty || Math.floor(t.buyin / 2);
/** Ladder names as tournament-lobby.js picks them from the level length. */
const ladderName = (minutes: number) => (minutes <= 3 ? 'Hyper' : minutes <= 6 ? 'Turbo' : 'Regular');

/** Starting depth in big blinds at level 1, or null before the structure is known. */
function startingDepth(t: any, d: TournamentDetail | null): number | null {
  const bb = d?.structure[0]?.bb;
  return bb ? Math.round(Number(t.starting_stack) / bb) : null;
}

export function lobbyTheme(t: any): LobbyTheme {
  if (t.mode === 'MYSTERY') return 'mystery';
  if (t.mode === 'BOUNTY') return 'bounty';
  if (t.mode === 'SATELLITE') return 'satellite';
  if (t.mode === 'FLIP') return 'flip';
  if (t.format === 'Short Deck') return 'shortdeck';
  if (t.format === 'PLO') return 'plo';
  return 'standard';
}

const GAME_NAME: Record<string, string> = { NLH: "No Limit Hold'em", PLO: 'Pot Limit Omaha', 'Short Deck': "Short Deck Hold'em" };
export const gameName = (t: any) => GAME_NAME[t.format] || "No Limit Hold'em";

const MODE_NAME: Record<string, string> = { BOUNTY: 'Bounty', MYSTERY: 'Mystery Bounty', SATELLITE: 'Satellite', FLIP: 'Quick Flip' };
export const flightRules = { title: 'Flip & Go', body: 'Choose 1–5 stacks per flight. In every Flip hand, discard one of three cards and play all-in. Three or more players run two boards; heads-up runs one.' };
export const modeName = (t: any) => t.ruleset === 'play_flip_go' ? flightRules.title : MODE_NAME[t.mode] || 'Freezeout';

export const timeOf = (ms: number | string) =>
  new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Mirrors breakSchedule() in tournament-clock.js: a cycle ends with its break. */
function breakCopy(t: any): string {
  const len = Number(t.break_len_min ?? 5);
  const play = Number(t.break_every_min ?? 60) - len;
  return `All tables take a ${len}-minute break after every ${play} minutes of play; the blind clock pauses during the break.`;
}

export function explainers(t: any, d: TournamentDetail | null): Record<string, Explainer> {
  const minutes = d?.structure[0]?.minutes ?? t.blind_speed;
  const lastLevel = d?.structure.length ?? 100;
  const depth = startingDepth(t, d);
  const hasBreaks = d?.breaks?.nextBreakAt != null || d?.breaks?.onBreak === true;
  const blindsBody = t.ruleset === 'play_flip_go' && !t.chip_economy
    ? 'In the Go stage, each player posts the ante shown for the level. The small blind and big blind post their blinds in addition to their own antes.'
    : [
    depth ? `Play starts ${depth} big blinds deep.` : '',
    `Blinds follow the ${ladderName(minutes)} ladder, rising every ${minutes} minutes up to level ${lastLevel}.`,
    'From level 2 the big blind also posts a big-blind ante (up to 1 BB) into the main pot.',
    hasBreaks ? breakCopy(t) : '',
  ].filter(Boolean).join(' ');
  return {
    bounty: {
      title: 'Bounty',
      body: `Each player starts with a ${financial(t, startingBounty(t))} bounty from their buy-in. Knock someone out to collect half their bounty and add the rest to yours. The champion collects their own bounty.`,
    },
    mystery: {
      title: 'Mystery Bounty',
      body: `After registration closes and the field reaches the money, each knockout draws one of the remaining envelopes. The champion collects any unopened envelopes.`,
    },
    flip: t.ruleset === 'play_flip_go' ? flightRules : {
      title: 'Quick Flip',
      body: 'The first hand at every table is dealt with everyone all-in, no decisions. From the second hand on it is a normal tournament.',
    },
    satellite: {
      title: 'Satellite',
      body: `There are no chip prizes. The winner gets a seat ticket${t.ticket ? ` to ${t.ticket}` : ''}, credited to their account.`,
    },
    lateReg: {
      title: 'Late Registration',
      body: d?.lateReg.endsAt
        ? `You can still register until ${timeOf(d.lateReg.endsAt)}${d.lateReg.closesAtLevel == null ? '' : `, during level ${d.lateReg.closesAtLevel}`}. Late entrants get the full starting stack.`
        : 'Late entrants get the full starting stack.',
    },
    blinds: {
      title: 'Blind Levels',
      body: blindsBody,
    },
    bubble: {
      title: 'Bubble',
      body: 'The bubble is the last player out before the prize places. Everyone from the bubble down finishes without a prize.',
    },
  };
}

/** The centre "Info" table. */
export function infoRows(t: any, d: TournamentDetail | null): InfoRow[] {
  const ex = explainers(t, d);
  const depth = startingDepth(t, d);
  const rows: InfoRow[] = [
    { label: 'Game Type', value: `${gameName(t)} · ${modeName(t)}` },
    { label: 'Buy-in', value: t.buyin === 0 && t.fee === 0 ? 'Freeroll' : `${financial(t, t.buyin)} + ${financial(t, t.fee)}` },
    { label: 'Starting Stack', value: `${Number(t.starting_stack).toLocaleString()} tournament chips${depth ? ` (${depth} BB)` : ''}` },
  ];
  if (t.mode === 'BOUNTY') rows.push({ label: 'Starting bounty', value: financial(t, startingBounty(t)), explain: ex.bounty });
  if (t.mode === 'MYSTERY') rows.push({ label: 'Mystery envelopes', value: d?.envelopesRemaining ? `${d.envelopesRemaining} left · largest ${financial(t, d.highestRemaining ?? 0)}` : t.status === 'completed' ? 'None remaining' : 'Set after registration closes', explain: ex.mystery });
  if (t.mode === 'SATELLITE') rows.push({ label: 'Prize', value: `${t.ticket || 'Seat'} ticket`, explain: ex.satellite });
  if (t.ruleset === 'play_flip_go') rows.push({ label: 'Flip stage', value: 'Every hand all-in', explain: ex.flip });
  else if (t.mode === 'FLIP') rows.push({ label: 'First Hand', value: 'Everyone all-in', explain: ex.flip });
  rows.push({ label: 'Starting Time', value: timeOf(t.start_at) });
  if (d) rows.push({ label: 'Late Reg.', value: d.lateReg.endsAt ? `Until ${timeOf(d.lateReg.endsAt)}${d.lateReg.closesAtLevel == null ? '' : ` (Level ${d.lateReg.closesAtLevel})`}` : 'None', explain: ex.lateReg });
  if (d) rows.push({ label: 'Blind Interval', value: `${d.structure[0]?.minutes ?? t.blind_speed} minutes`, explain: ex.blinds });
  const seats = d?.tables[0]?.seats;
  if (seats) rows.push({ label: 'Table Type', value: `${seats}-max` });
  rows.push({ label: 'Min ~ Max Players', value: `2 ~ ${Number(t.max_players).toLocaleString()}` });
  rows.push({ label: 'Entries', value: `${Number(t.entrants).toLocaleString()} · ${t.ruleset === 'play_flip_go' ? '1–5 stacks per flight' : 'one stack per registration'}` });
  if (d && d.payouts.length > 0 && t.mode !== 'SATELLITE') {
    rows.push({ label: 'Places Paid', value: `${d.placesPaid}` });
    if (d.bubble) rows.push({ label: 'Bubble', value: `${ordinal(d.bubble)} place`, explain: ex.bubble });
  }
  return rows;
}

/** Chips as big blinds at the current level (or the starting level before the start). */
export function bigBlinds(stack: number, d: TournamentDetail | null): string {
  const bb = d?.clock?.bb || d?.structure[0]?.bb || 0;
  return bb ? `${(stack / bb).toFixed(1)}` : '—';
}

export function statusLabel(t: any, d: TournamentDetail | null, now = Date.now()): string {
  if (t.status === 'completed') return 'Finished';
  if (t.status === 'running') return d?.lateReg.open ? 'Late Reg.' : 'Running';
  return Date.parse(t.start_at) > now ? 'Registering' : 'Starting';
}
