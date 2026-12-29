// SPDX-License-Identifier: AGPL-3.0-only
import { type FairSignal, type Names } from '../../lib/admin-control-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';

export const SIGNAL_TITLES: Record<FairSignal['kind'], string> = {
  chip_flow: 'Chips went one way', always_together: 'Almost always at the same table', long_play: 'Played very long without a pause',
};
const count = (value: number) => value.toLocaleString(appLocale());

export function signalPlayers({ kind, user_a, user_b, facts }: FairSignal): number[] {
  return kind === 'chip_flow' ? [Number(facts.from), Number(facts.to)] : [user_a, user_b].filter(Boolean);
}

/** What was counted for one signal, and the hands behind it. */
export function SignalFacts({ signal, names, onHand, onPlayer }: { signal: FairSignal; names: Names; onHand: (id: string) => void; onPlayer: (id: number) => void }) {
  const { kind, facts: f } = signal;
  const rows: [string, string][] = kind === 'chip_flow'
    ? [['Lost, in big blinds', count(f.blinds ?? 0)], ['Went one way', `${f.share}%`], ['Hands with chips between them', count(f.hands)], ['Paid in a lot, then folded', count(f.paidThenFolded ?? 0)]]
    : kind === 'always_together' ? [['Hands together', count(f.hands)], ['Share of their hands', `${f.share}%`], ['Tables', count(f.tables ?? 0)]]
      : [['Hours', count(f.hours ?? 0)], ['Hands', count(f.hands)], ['From', fmtLocalDate(String(f.from))], ['until', fmtLocalDate(String(f.to))]];
  return (
    <>
      <p className="signal-players">{signalPlayers(signal).map((id, index) => <span key={id}>{index > 0 && <span aria-hidden="true">{kind === 'chip_flow' ? ' → ' : ' · '}</span>}<button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(id)}>{names[id] ?? `#${id}`}</button></span>)}
        {f.sameConnection && <span className="own-badge warn">Same connection</span>}</p>
      <dl className="control-numbers">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {Boolean(f.evidence?.length) && <details><summary>Hands to look at</summary><ul className="signal-hands">{f.evidence!.map((item) => <li key={`${item.hand}-${item.from}`}><button type="button" className="ma-text-button" onClick={() => onHand(item.hand)}>Open hand</button> <span translate="no">{names[item.from] ?? `#${item.from}`}</span> −{count(item.blinds)} BB</li>)}</ul></details>}
    </>
  );
}
