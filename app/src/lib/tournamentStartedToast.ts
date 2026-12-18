import type { Toast } from './store';
import { playName } from './tournamentMoney.ts';

/** Sent by the server to each registrant when their tournament starts. */
export type TournamentStarted = { type: 'tournament_started'; id: string; name?: string; tableId: string; index?: number };

export function isTournamentStarted(detail: unknown): detail is TournamentStarted {
  const d = detail as Partial<TournamentStarted> | null;
  return !!d && d.type === 'tournament_started' && typeof d.id === 'string' && typeof d.tableId === 'string';
}

/** The toast for a registrant whose tournament started; it opens their real flight. */
export function tournamentStartedToast(evt: TournamentStarted): Omit<Toast, 'id'> {
  const flight = evt.index && evt.index > 1 ? ` · Table ${evt.index}` : '';
  return {
    kind: 'reward',
    title: 'Your tournament started',
    body: `${evt.name ? playName(evt.name) : 'Tournament'}${flight}`,
    link: `/table/${encodeURIComponent(evt.tableId)}`,
    linkLabel: 'Go to table',
  };
}
