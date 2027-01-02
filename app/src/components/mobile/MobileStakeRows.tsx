import React, { useMemo, useState } from 'react';
import { availableSeats } from '../../lib/waitlist';
import type { LobbyTable } from '../../lib/api';
import { cashChips } from '../../lib/organizer-chips-api';
import { groupTables, stakeMoney, tableGroupKey, type TableGroup } from '../../lib/lobbyFilters';
import { byEntryCost, gameTone, maxLabel, playUnits } from '../../lib/phoneTables';
import { appLocale } from '../../lib/appLocale';
import { GroupCardAction } from '../GroupCardAction';
import { BrowserSurface } from '../BrowserSurface';
import { MobileTableRows } from './MobileTableRows';
import { NavGlyph } from './PhoneIcons';

type Props = {
  /** The filtered list: decides which stakes show. */
  tables: readonly LobbyTable[];
  /** Every lobby table: a stake counts and seats across its whole group. */
  allTables: readonly LobbyTable[];
  onJoin: (table: LobbyTable) => void;
  onChanged: () => void;
};

const stakesOf = (g: TableGroup) => (g.tables[0].chip_economy
  ? `${g.sb.toLocaleString(appLocale())} / ${g.bb.toLocaleString(appLocale())}`
  : `${stakeMoney(g.sb)} / ${stakeMoney(g.bb)}`);

/**
 * Phone cash lobby: one row per stake with a one-tap seat, as on the desktop. Every table of a stake is
 * a tap on the row away. Private tables never fold into a stake, so they are listed on their own.
 */
export function MobileStakeRows({ tables, allTables, onJoin, onChanged }: Props) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const groups = useMemo(() => {
    const visible = new Set(tables.filter((t) => !t.private).map(tableGroupKey));
    return groupTables(allTables).filter((g) => visible.has(g.key)).sort(byEntryCost);
  }, [tables, allTables]);
  const privateTables = tables.filter((t) => t.private);
  return (
    <>
      <div className="mt-list ms-list" role="list">
        {groups.map((g) => {
          const first = g.bestSeat ?? g.tables[0];
          const bots = first.bots || 0;
          const people = first.players - bots;
          const free = availableSeats(first);
          const wait = g.wait + (g.groupWait ?? 0);
          const range = first.chip_economy ? cashChips(first.min_buyin)
            : playUnits(first.min_buyin, appLocale()) + (first.max_buyin === first.min_buyin ? '' : '–' + playUnits(first.max_buyin, appLocale())) + ' Play';
          const open = openKey === g.key;
          return (
            <div key={g.key} role="listitem" className={`ms-item tone-${gameTone(g.game)}` + (open ? ' open' : '')}>
              <div className={free ? 'ms-row' : 'ms-row ms-wait'}>
                <button type="button" className="ms-main" aria-expanded={open} onClick={() => setOpenKey(open ? null : g.key)}
                  aria-label={`${stakesOf(g)}, ${maxLabel(g.seats)}, buy-in ${range}, ${people} players, ${bots} bots, ${free} open seats, ${wait} waiting. Expand ${g.tables.length} tables`}>
                  <BrowserSurface horizontal />
                  <span className="ms-stakes">
                    <b>{stakesOf(g)}</b>
                    <small><i className="ms-buyin-label">Buy-in</i> {range}</small>
                  </span>
                  <span className="ms-meta" aria-hidden="true">
                    <span>{free} open · {maxLabel(g.seats)}</span>
                    <span className="ms-counts">
                      {wait > 0 && <em>Wait {wait}</em>}
                      {people > 0 && <em className="ms-people"><NavGlyph name="people" size={15} />{people}</em>}
                      {bots > 0 && <em>{bots === 1 ? '1 bot' : `${bots} bots`}</em>}
                    </span>
                  </span>
                  <svg className="ms-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
                <GroupCardAction group={g} onJoin={onJoin} onChanged={onChanged} label="Play" />
              </div>
              {open && <MobileTableRows tables={[...g.tables].sort((a, b) => b.players - a.players)} onJoin={onJoin} onChanged={onChanged} />}
            </div>
          );
        })}
      </div>
      {privateTables.length > 0 && <MobileTableRows tables={privateTables} onJoin={onJoin} onChanged={onChanged} />}
    </>
  );
}
