// Tournament lobby content (reference section 16). Every row and explainer mirrors
// what the server implements: tournament-lobby.js (structure, late reg, clock),
// table.js (bounty, mystery tiers, Quick Flip first hand) and tournament.js (payouts).
import { type TournamentDetail } from './api';
import { eventPlayMoney } from './tournamentMoney';
import { cashChips } from './organizer-chips-api';
import { appLocale } from './appLocale';
import { fieldLabel } from './fieldCount';
import { bubbleProtectionText } from './tournamentBadges';
import { scheduleLabel } from './tournamentFilters';
import { lateRegistrationValue } from './lateRegistration';

const financial = (t: any, amount: number) => t.chip_economy ? cashChips(amount) : eventPlayMoney(t, amount);
import { formatSatelliteTicket, ordinal } from './tournamentPrizes';
import { mysteryEnvelopeValue, pkoBountyRows } from './pkoLobby';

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
  if (t.ruleset === 'play_flip_go') return 'flip';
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

const MODE_NAME: Record<string, string> = {
  BOUNTY: 'Bounty',
  MYSTERY: 'Mystery Bounty',
  SATELLITE: 'Satellite',
  FLIP: 'Quick Flip',
  FLIPOUT: 'Flipout',
  SHOOTOUT: 'Shootout',
};
export const flightRules = { title: 'Flip & Go', body: 'Choose 1–5 stacks per flight. In every Flip hand, discard one of three cards and play all-in. Three or more players run two boards; heads-up runs one.' };
export const modeName = (t: any) => {
  const byRuleset = ({
    play_flip_go: flightRules.title,
    play_mystery_battle: 'Mystery Battle Royale',
    play_target_satellite: 'Target Stack Satellite',
  } as Record<string, string>)[t.ruleset];
  if (byRuleset) return byRuleset;
  if (t.bounty_variant === 'ocean_ko') return 'Ocean KO · Multiplier PKO';
  if (t.bounty_variant === 'pko') return 'Progressive KO';
  if (t.bounty_variant === 'itm_only') return 'ITM Bounty';
  if (t.structure_type === 'aof_step') return 'AoF Step Shootout';
  if (t.phase_type === 'day1') return 'Phased · Day 1 Flight';
  if (t.phase_type === 'final') return 'Phased · Final Phase';
  if (Number(t.n_stacks) > 1) return `${t.n_stacks}-Stack Hold'em`;
  if (Number(t.rebuy_max) !== 0) return Number(t.addon_chips) > 0 ? 'Rebuy & Add-On' : 'Rebuy';
  if (t.time_limit_min > 0) return 'Time-Limited Survival';
  if (Number(t.reentry_max) < 0) return 'Unlimited Re-Entry';
  if (Number(t.reentry_max) > 0) return `Re-Entry (${t.reentry_max}×)`;
  return MODE_NAME[t.mode] || 'Freezeout';
};

export const timeOf = (ms: number | string) =>
  new Date(ms).toLocaleString(appLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** GG synchronizes hourly breaks to the clock, independent of the start time. */
export function synchronizedMinute(t: any): number | null {
  const every = t.break_every_min ?? 60;
  if (t.payout_curve !== 'gg' || (t.break_len_min ?? 5) <= 0 || every <= 0) return null;
  return t.break_sync_min ?? (every === 60 ? 55 : null);
}

function breakCopy(t: any, next?: number | null): string {
  const len = Number(t.break_len_min ?? 5);
  const minute = synchronizedMinute(t);
  if (minute != null) {
    const first = next && t.status === 'registering' ? ` The first break starts at ${timeOf(next)}.` : '';
    return `Tables break for ${len} minutes hourly at :${String(minute).padStart(2, '0')} UTC.${first}`;
  }
  const play = Number(t.break_every_min ?? 60) - (t.payout_curve === 'gg' ? 0 : len);
  return `All tables take a ${len}-minute break after every ${play} minutes of play.`;
}

// A daily house satellite can run after the currently advertised edition of its target.
export function laterEdition(source: any, target: any): boolean {
  return !!target && source.mode === 'SATELLITE' && source.target_tournament_id === target.id
    && source.owner_id == null && !source.private && !source.chip_economy && !source.ruleset
    && target.owner_id == null && !target.private && !target.chip_economy && !target.ruleset
    && ['registering', 'running'].includes(source.status)
    && Date.parse(target.start_at) <= Date.parse(source.start_at);
}

function registrationHelp(t: any, d: TournamentDetail | null): string {
  const late = d?.lateReg;
  if (!late) return 'See the tournament schedule for entry times.';
  if (t.status === 'cancelled' || t.status === 'paused' || t.status === 'completed') return 'Registration is closed.';
  if (late.full) return 'The tournament is full.';
  if (late.minutes === 0) return 'Register before the start. There is no late registration.';
  if (!late.open || !late.endsAt) return 'Registration is closed.';
  const level = late.closesAtLevel == null ? '' : `, during level ${late.closesAtLevel}`;
  return `You can still register until ${timeOf(late.endsAt)}${level}. Late entrants get the full starting stack.`;
}

export function explainers(t: any, d: TournamentDetail | null, targetName?: unknown, later = false): Record<string, Explainer> {
  const minutes = d?.structure[0]?.minutes ?? t.blind_speed;
  const hands = Number(d?.structure[0]?.hands);
  const lastLevel = d?.structure.length ?? 100;
  const depth = startingDepth(t, d);
  const hasBreaks = d?.breaks?.nextBreakAt != null || d?.breaks?.onBreak === true;
  const ante = d?.structure.find(row => row.ante > 0);
  const blindsBody = t.ruleset === 'play_flip_go' && !t.chip_economy
    ? 'In the Go stage, each player posts the ante shown for the level. The small blind and big blind post their blinds in addition to their own antes.'
    : [
    depth ? `Play starts ${depth} big blinds deep.` : '',
    hands > 0 ? `Blinds rise ${hands === 1 ? 'every hand' : 'every ' + hands + ' hands'} up to level ${lastLevel}.`
      : `Blinds follow the ${ladderName(minutes)} ladder, rising every ${minutes} minutes up to level ${lastLevel}.`,
    ante ? `From level ${ante.level} the big blind also posts a big-blind ante (up to 1 BB) into the main pot.`
      : d?.structure.length ? 'This event has no antes.' : '',
    hasBreaks ? breakCopy(t, d?.breaks?.nextBreakAt) : '',
  ].filter(Boolean).join(' ');
  return {
    bounty: {
      title: t.bounty_variant === 'ocean_ko' ? 'Ocean KO Bounty' : 'Bounty',
      body: t.bounty_variant === 'ocean_ko'
        ? 'Each knockout spins a 0.4× to 400× multiplier on the eliminated player’s bounty. Half is paid immediately to your wallet and half increases your own bounty.'
        : (t.ruleset === 'play_short_deck_pko' || t.bounty_variant === 'pko')
          ? 'Half the eliminated player’s bounty is paid immediately in play chips. The other half increases the winner’s bounty. The champion keeps their own head.'
          : `Each player starts with a ${financial(t, startingBounty(t))} bounty from their buy-in. Knock someone out to collect half their bounty and add the rest to yours. The champion collects their own bounty.`,
    },
    mystery: {
      title: 'Mystery Bounty',
      body: t.payout_curve === 'gg'
        ? 'The bounty part of every buy-in funds a fixed Mystery Bounty envelope pool. Knockouts unlock random envelope draws without replacement once In The Money (ITM) is reached.'
        : 'After registration closes and the field reaches the money, each knockout draws one of the remaining envelopes. The champion collects any unopened envelopes.',
    },
    flip: t.ruleset === 'play_flip_go' ? flightRules : {
      title: 'Quick Flip',
      body: 'The first hand at every table is dealt with everyone all-in, no decisions. From the second hand on it is a normal tournament.',
    },
    satellite: {
      title: 'Satellite',
      body: later ? 'This ticket is for a later edition. The listed target starts too early for this satellite.'
        : `There are no chip prizes. The winner earns a ${formatSatelliteTicket(t.ticket, targetName)}, credited to their account.`,
    },
    lateReg: {
      title: 'Late Registration',
      body: registrationHelp(t, d),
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
export function infoRows(t: any, d: TournamentDetail | null, targetName?: unknown, later = false): InfoRow[] {
  const ex = explainers(t, d, targetName, later);
  const flip=t.ruleset==='play_flip_go';
  const finalDay = t.phase_type === 'final';
  const rows: InfoRow[] = [{ label: 'Game Type', value: `${gameName(t)} · ${modeName(t)}` }];
  if (finalDay) {
    rows.push({ label: 'Entry', value: 'By qualification' }, { label: 'Starting Stack', value: 'Carried from Day 1' });
  } else {
    const depth = startingDepth(t, d);
    const chips = Number(t.starting_stack).toLocaleString(appLocale());
    rows.push(
      { label: 'Buy-in', value: t.buyin === 0 && t.fee === 0 ? 'Freeroll' : `${financial(t, t.buyin)} + ${financial(t, t.fee)}` },
      { label: 'Starting Stack', value: flip ? `${chips} tournament chips per purchased stack` : `${chips} tournament chips${depth ? ` (${depth} BB)` : ''}` },
    );
  }
  if (t.mode === 'BOUNTY') rows.push({ label: 'Starting bounty', value: financial(t, startingBounty(t)), explain: ex.bounty });
  rows.push(...pkoBountyRows(t, d, (amount) => financial(t, amount)));
  if (t.mode === 'MYSTERY') rows.push({ label: 'Mystery envelopes', value: mysteryEnvelopeValue(t, d, (amount) => financial(t, amount)), explain: ex.mystery });
  if (t.mode === 'SATELLITE') rows.push({ label: 'Prize', value: formatSatelliteTicket(t.ticket, targetName) + (later ? ' · Later edition' : ''), explain: ex.satellite });
  if (t.ruleset === 'play_flip_go') rows.push({ label: 'Flip stage', value: 'Every hand all-in', explain: ex.flip });
  else if (t.mode === 'FLIP') rows.push({ label: 'First Hand', value: 'Everyone all-in', explain: ex.flip });
  rows.push({ label: 'Starting Time', value: timeOf(t.start_at) });
  if (d && !finalDay) rows.push({ label: 'Late Reg.', value: lateRegistrationValue(d.lateReg, t.status, timeOf), explain: ex.lateReg });
  if (d) {
    const hands = d.structure[0]?.hands;
    const interval = hands ? (hands === 1 ? 'Every hand' : `Every ${hands} hands`)
      : d.clock?.handsToNextLevel ? 'Hand-based' : flip ? 'Go Stage: 5 minutes' : `${d.structure[0]?.minutes ?? t.blind_speed} minutes`;
    rows.push({ label: 'Blind Interval', value: interval, explain: ex.blinds });
  }
  const seats = d?.tables[0]?.seats;
  if (seats) rows.push({ label: 'Table Type', value: `${seats}-max` });
  rows.push({ label: 'Min ~ Max Players', value: `${t.ruleset === 'play_short_deck_pko' ? 3 : (d?.minPlayers ?? 2)} ~ ${Number(t.max_players).toLocaleString(appLocale())}` });
  if (finalDay) {
    rows.push({ label: 'Qualifiers', value: fieldLabel(t) });
  } else if (flip && t.flipEntries) {
    const counts=t.flipEntries;
    rows.push({label:'Unique players',value:Number(counts.players).toLocaleString(appLocale())},{label:'Stack purchases',value:Number(counts.stacks).toLocaleString(appLocale())},{label:'Flight entries',value:Number(counts.flightRegistrations).toLocaleString(appLocale())});
    rows.push({label:counts.goQualifiers!=null?'Go qualifiers':'Qualified so far',value:Number(counts.goQualifiers ?? counts.qualifiedPlayers).toLocaleString(appLocale())});
  }else rows.push({ label: 'Entries', value: flip ? `${Number(t.entrants).toLocaleString(appLocale())} entries · 1–5 stacks per flight` : `${fieldLabel(t)} · one stack per registration` });
  if(t.ruleset==='play_flip_go')rows.push({label:'Stages',value:'Discard one of three cards · two boards · flight qualifiers play Go'});
  if(t.ruleset==='play_mystery_battle')rows.push({label:'Field',value:'18 players · five-handed Rush · nine-seat final; bounties only at the final table'});
  if(t.ruleset==='play_target_satellite')rows.push({label:'Qualifying stack',value:Number(String(t.ticket).split(':')[1]).toLocaleString(appLocale())+' tournament chips'});
  if (t.ruleset === 'play_short_deck_pko') {
    rows.push({label:'Table sizes',value:'6 regular / 7 final'});
    if (t.uniquePlayers != null) rows.push({label:'Unique / re-entries',value:`${t.uniquePlayers} / ${t.reentries}`});
  }
  if (t.payout_curve === 'gg' && !finalDay) {
    const bountyPart = (t.mode === 'BOUNTY' || t.mode === 'MYSTERY') ? Math.min(Number(t.bounty) || Math.floor((Number(t.buyin) || 0) / 2), Number(t.buyin) || 0) : 0;
    const prizePart = Math.max(0, (Number(t.buyin) || 0) - bountyPart);
    if (t.buyin > 0) {
      rows.push({
        label: 'Buy-in Split',
        value: bountyPart > 0
          ? `${financial(t, prizePart)} pool + ${financial(t, bountyPart)} bounty + ${financial(t, t.fee || 0)} fee`
          : `${financial(t, prizePart)} pool + ${financial(t, t.fee || 0)} fee (fee excluded from pool)`,
      });
    }
    if (Number(t.reentry_max) !== 0) {
      rows.push({ label: 'Re-Entry', value: Number(t.reentry_max) < 0 ? 'Unlimited during late reg' : `Up to ${t.reentry_max} during late reg` });
    } else if (!Number(t.rebuy_max) && t.mode !== 'FLIPOUT') {
      rows.push({ label: 'Re-Entry', value: 'Freezeout (no re-entry)' });
    }
    if (Number(t.rebuy_max) !== 0) {
      rows.push({ label: 'Rebuys', value: `${Number(t.rebuy_max) < 0 ? 'Unlimited' : `Up to ${t.rebuy_max}`} through Level ${t.rebuy_until_level || 6} · ${Number(t.rebuy_chips || t.starting_stack).toLocaleString(appLocale())} chips` });
    }
    if (Number(t.addon_chips) > 0) {
      rows.push({ label: 'Add-On', value: `${Number(t.addon_chips).toLocaleString(appLocale())} chips at break (${financial(t, (Number(t.addon_cost) || 0) + (Number(t.addon_fee) || 0))})` });
    }
    if (Number(t.n_stacks) > 1) {
      rows.push({ label: 'N-Stack', value: `${t.n_stacks} stacks (${Number(t.starting_stack).toLocaleString(appLocale())} each) · reserves auto-add at late reg close` });
    }
  }
  if (t.payout_curve === 'gg') {
    if (synchronizedMinute(t) != null || (t.break_every_min > 0 && t.break_len_min > 0)) {
      rows.push({
        label: 'Breaks',
        value: synchronizedMinute(t) != null
          ? `${t.break_len_min ?? 5} min hourly at :${String(synchronizedMinute(t)).padStart(2, '0')} UTC`
          : `${t.break_len_min} min every ${t.break_every_min} min`,
      });
    }
    if (t.structure_type && t.structure_type !== 'aof_step') {
      rows.push({ label: 'Ante Rule', value: 'Big Blind Ante (posted by BB)' });
    }
    if (t.hand_for_hand) rows.push({ label: 'Bubble Play', value: 'Hand-for-Hand synchronized across tables' });
    if (t.featured_final_table) rows.push({ label: 'Featured Final Table', value: '≥40 BB blind rollback · stack-order seat pick · chess clock' });
    if (!finalDay && t.early_bird_pct > 0) rows.push({ label: 'Early Bird', value: '+' + t.early_bird_pct + '% starting chips for registering before the start' });
    const protection = bubbleProtectionText(t, t.status === 'registering' || !!d?.lateReg.open);
    if (protection) rows.push({ label: 'Bubble Protection', value: protection });
    if (t.phase_type === 'day1') rows.push({ label: 'Phased Event', value: `Day 1 flight · top ${t.day1_advance_pct || 15}% advance (${t.day1_carry_mode === 'combine' ? 'combine stacks' : 'best stack carries'})` });
    if (t.phase_type === 'final') rows.push({ label: 'Phased Event', value: 'Day 2 Final Phase · qualifiers enter with Day 1 stacks' });
    if (t.time_limit_min > 0) rows.push({ label: 'Survival Limit', value: `${t.time_limit_min} min · Top ${t.survival_top_n || 9} advance, busted bounties roll to pool` });
    if (t.mode === 'SATELLITE' && t.target_buyin > 0) rows.push({ label: 'Multi-Seat Satellite', value: `1 seat per ${financial(t, t.target_buyin)} in pool · auto-ends when remaining = seats` });
    if (t.seats_per_table > 0) rows.push({ label: 'Seating', value: `${t.seats_per_table}-max regular${t.final_table_seats ? ` / ${t.final_table_seats}-max final table` : ''}` });
    if (!finalDay && t.unreg_cutoff_min > 0) rows.push({ label: 'Unregister Cutoff', value: `${t.unreg_cutoff_min} min before start` });
    if (d?.deal?.dealMade) rows.push({ label: 'Final Table Deal', value: 'ICM deal made' });
  }
  if (d && d.payouts.length > 0 && t.mode !== 'SATELLITE') {
    rows.push({ label: t.flipEntries && t.flipEntries.goQualifiers==null ? 'Places paid (preview)' : 'Places Paid', value: `${d.placesPaid}` });
    if (d.bubble) rows.push({ label: 'Bubble', value: `${ordinal(d.bubble)} place`, explain: ex.bubble });
  }
  return rows;
}

/** Chips as big blinds at the current level (or the starting level before the start). */
export function bigBlinds(stack: number, d: TournamentDetail | null): string {
  const bb = d?.clock?.bb || d?.structure[0]?.bb || 0;
  return bb ? `${(stack / bb).toFixed(1)}` : '—';
}

export function flightQualification(t: any): string {
  const carry = t.day1_carry_mode === 'combine'
    ? 'Your qualifying stacks are combined.'
    : 'Your largest qualifying stack carries over.';
  return `The top ${t.day1_advance_pct || 15}% advance to the final. ${carry} All prizes are paid in the final.`;
}

export function statusLabel(t: any, d: TournamentDetail | null, now = Date.now()): string {
  const label = scheduleLabel(t, now);
  if (label) return label;
  if (t.status === 'completed') return 'Finished';
  if (t.status === 'running') return t.phase_type !== 'final' && d?.lateReg.open ? 'Late Reg.' : 'Running';
  if (t.phase_type === 'final' && Date.parse(t.start_at) > now) return 'Scheduled';
  return Date.parse(t.start_at) > now ? 'Registering' : 'Starting';
}
