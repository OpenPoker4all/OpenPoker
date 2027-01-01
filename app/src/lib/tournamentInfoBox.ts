import { appLocale } from './appLocale.ts';
import { freerollWithoutPool, prizeAmount } from './tournamentPrizes.ts';
type PayoutRow = { place: number; amount: number; ticket?: string };

export type InfoBoxTournament = {
  level?: number;
  nextBlindAt?: number | null;
  handsToNextLevel?: number;
  pausedAt?: number;
  breakUntil?: number | null;
  registrationClosesAt?: number | null;
  payouts?: readonly PayoutRow[];
  playersLeft?: number | null;
  prizePool?: number;
  buyin?: number | null;
  fee?: number | null;
  mode?: string;
  /** The satellite line ("2 / 2 Tickets") from satelliteTicketsLabel, or null for a cash prize. */
  tickets?: string | null;
};

export type InfoBoxRows = {
  level: string;
  clock: string;
  lateReg: string | null;
  prizeLabel: string;
  prize: string;
  playersLeft: string;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Time left as mm:ss, or "—" when there is no deadline. */
function clockText(deadline: number | null | undefined, now: number): string {
  if (!deadline) return '—';
  const seconds = Math.max(0, Math.ceil((deadline - now) / SECOND));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function levelText(t: InfoBoxTournament, now: number): string {
  const count = t.handsToNextLevel;
  const remaining = count == null ? clockText(t.nextBlindAt, t.pausedAt ?? now)
    : count + (count === 1 ? ' hand' : ' hands');
  return t.pausedAt ? 'Paused · ' + remaining : remaining;
}

/** Late registration left, GG-style: "34 sec", "12 min", "1h 35m"; null once it has closed. */
export function lateRegText(closesAt: number | null | undefined, now: number): string | null {
  const left = Number(closesAt) - now;
  if (!closesAt || !(left > 0)) return null;
  if (left < MINUTE) return `${Math.ceil(left / SECOND)} sec`;
  if (left < HOUR) return `${Math.ceil(left / MINUTE)} min`;
  const minutes = Math.floor(left / MINUTE);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** The desktop table's compact status box: level, clock, late reg, 1st prize (or seats), players left. */
export function infoBoxRows(t: InfoBoxTournament, now: number, walletKind: string | undefined, formatMoney: (amount: number) => string): InfoBoxRows {
  const amount = (value: number) => prizeAmount(value, walletKind, formatMoney);
  const payouts = t.payouts || [];
  const onBreak = !!t.breakUntil && t.breakUntil > now;
  const tickets = t.tickets;
  const first = payouts.find((row) => row.place === 1);
  const prize = tickets
    ? { prizeLabel: 'Prize', prize: tickets }
    : freerollWithoutPool(t, t.prizePool)
      ? { prizeLabel: 'Prize pool', prize: '—' }
      : first
        ? { prizeLabel: '1st Prize', prize: amount(Number(first.amount) || 0) }
        : { prizeLabel: 'Prize pool', prize: amount(Number(t.prizePool) || 0) };
  return {
    level: `Level ${t.level ?? 1}`,
    clock: onBreak && !t.pausedAt ? clockText(t.breakUntil, now) : levelText(t, now),
    lateReg: lateRegText(t.registrationClosesAt, now),
    ...prize,
    playersLeft: t.playersLeft != null ? t.playersLeft.toLocaleString(appLocale()) : '—',
  };
}

// A break may start or end between lobby polls. Only project the window the server announced.
export function lobbyBreak(
  schedule: { onBreak: boolean; breakEndsAt: number | null; nextBreakAt: number | null } | undefined,
  minutes: number, now: number,
) {
  if (!schedule) return null;
  const start = schedule.nextBreakAt;
  if (!schedule.onBreak && start && start > now) return { active: false, at: start };
  const end = schedule.onBreak ? schedule.breakEndsAt : start && start + minutes * MINUTE;
  return end && end > now ? { active: true, at: end } : null;
}
