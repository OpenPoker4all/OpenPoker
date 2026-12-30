import React, { useMemo, useState } from 'react';
import { LobbyTable } from '../lib/api';
import { cashChips } from '../lib/organizer-chips-api';
import {
  COLUMN_LABEL, ColumnId, columnsFor, groupAvgPot, groupTables, promotionOf, stakeMoney, TableGroup, tableGroupKey,
  tableSizeChip, VARIANT_LABEL, variantOf,
} from '../lib/lobbyFilters';
import { useApp } from '../lib/store';
import { useWaitlist } from '../lib/waitlistState';
import { NavGlyph } from './mobile/PhoneIcons';
import { GroupCardAction } from './GroupCardAction';
import { appLocale } from '../lib/appLocale';
import { playMoney } from '../lib/tournamentMoney';

type LobbyGroupRowsProps = {
  tab: string;
  /** The filtered list: decides which stake rows show. */
  tables: readonly LobbyTable[];
  /** Every lobby table: each row sums and seats across its whole group, not just the filtered tables. */
  allTables: readonly LobbyTable[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onJoin: (table: LobbyTable) => void;
  onChanged: () => void;
};

type CellProps = {
  group: TableGroup; wait: number; open: boolean; onToggle: () => void;
  onJoin: (table: LobbyTable) => void; onChanged: () => void;
};

/** A double-click on a control inside a row (chevron, Seat me, Watch, Join) is that control's, not the row's. */
const onButton = (e: React.MouseEvent) => (e.target as HTMLElement).closest('button') !== null;

const sum = (tables: readonly LobbyTable[], pick: (t: LobbyTable) => number) => tables.reduce((n, t) => n + pick(t), 0);

const stakes = (t: Pick<LobbyTable, 'chip_economy'>, sb: number, bb: number) =>
  (t.chip_economy ? `${sb.toLocaleString(appLocale())} / ${bb.toLocaleString(appLocale())}` : `${stakeMoney(sb)} / ${stakeMoney(bb)}`);
const amount = (t: LobbyTable, cents: number) => (t.chip_economy ? cashChips(cents) : playMoney(cents, true));

function Cell({ column, group, wait, open, onToggle, onJoin, onChanged }: CellProps & { column: ColumnId }) {
  const [first] = group.tables;
  switch (column) {
    case 'promotion': return <span className="lob-promo">{promotionOf({ featured: group.tables.some((t) => t.featured), category: first.category })}</span>;
    case 'tableSize': {
      const chip = tableSizeChip(group.seats);
      return <span className={`lob-size lob-size-${chip.tone}`}>{chip.label}</span>;
    }
    case 'games': {
      const variant = variantOf(first);
      return <span className={`lob-game lob-game-${variant}`}>{VARIANT_LABEL[variant]}</span>;
    }
    case 'stakes': {
      const pot = groupAvgPot(group.tables);
      return (
        <span className="lob-stakes-cell">
          <span className="lob-num">{first.chip_economy ? stakes(first, group.sb, group.bb) : `${stakeMoney(group.sb)} / ${stakeMoney(group.bb)}`}</span>
          {pot > 0 && <small className="lob-sub-note">Avg pot {amount(first, pot)}</small>}
        </span>
      );
    }
    case 'buyin': return <span className="lob-num">{first.chip_economy ? cashChips(first.min_buyin) : playMoney(first.min_buyin, true)}</span>;
    case 'players': {
      const bots = group.tables.reduce((sum, t) => sum + (t.bots || 0), 0);
      return (
      <span className="lob-players-cell">
        <span className="lob-players" aria-label={`${group.players} seated including ${bots} bots`}><NavGlyph name="people" size={15} />{group.players}{!!bots && ` · ${bots} bots`}</span>
        <small className="lob-sub-note lob-tables-note" aria-hidden="true">{group.tables.length} {group.tables.length === 1 ? 'table' : 'tables'}</small>
        {wait > 0 && <span className="lob-wait" aria-label={`${wait} waiting`}>Wait {wait}</span>}
      </span>
      );
    }
    case 'pros': return <span className="lob-num">{sum(group.tables, (t) => (t.pro ? 1 : 0))}</span>;
    case 'handsHr': return <span className="lob-num">{Math.round(sum(group.tables, (t) => t.handsPerHour) / group.tables.length)}</span>;
    case 'action': return (
      <>
        <button type="button" className={'lob-chevron' + (open ? ' open' : '')} aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} the ${group.tables.length} tables`}
          onClick={(e) => { e.stopPropagation(); onToggle(); }} />
        <GroupCardAction group={group} onJoin={onJoin} onChanged={onChanged} />
      </>
    );
  }
}

type TablesProps = {
  group: TableGroup; selectedId: string | null; onSelect: (id: string) => void; onJoin: (table: LobbyTable) => void;
};

/** The tables under an opened stake row, fullest first: seats, average pot, wait, Watch and Join. */
function GroupTables({ group, selectedId, onSelect, onJoin }: TablesProps) {
  const { navigate } = useApp();
  const rows = [...group.tables].sort((a, b) => b.players - a.players);
  return (
    <div className="lob-gtables" role="rowgroup" aria-label={`Tables at ${stakes(group.tables[0], group.sb, group.bb)}`}>
      {rows.map((t) => {
        const full = t.players >= t.seats;
        return (
          <div key={t.id} role="row" className={'lob-gtable' + (t.id === selectedId ? ' selected' : '')}
            onClick={() => onSelect(t.id)} onDoubleClick={(e) => { if (!onButton(e) && !full) onJoin(t); }}>
            <span role="cell" className="lob-gt-name">{t.name}</span>
            <span role="cell" className="lob-gt-seats" aria-label={`${t.players} of ${t.seats} seated, ${t.bots || 0} bots`}>
              {Array.from({ length: t.seats }, (_, i) => <i key={i} className={i < t.players ? 'on' : undefined} />)}
              <small>{t.players}/{t.seats}{!!t.bots && (t.bots === 1 ? ' · 1 bot' : ` · ${t.bots} bots`)}</small>
            </span>
            <span role="cell" className="lob-gt-pot">{t.avgPot ? `Avg pot ${amount(t, t.avgPot)}` : 'No hands yet'}</span>
            <span role="cell" className="lob-gt-wait">{Number(t.wait) > 0 ? `Wait ${Math.floor(Number(t.wait))}` : ''}</span>
            <span role="cell" className="lob-gt-actions">
              <button type="button" className="btn btn-sm lob-gt-watch" onClick={(e) => { e.stopPropagation(); navigate(`/table/${t.id}?observe=1`); }}>Watch</button>
              <button type="button" className="btn btn-sm lob-gt-join" disabled={full} onClick={(e) => { e.stopPropagation(); onJoin(t); }}>{full ? 'Full' : 'Join'}</button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Group View as native stake rows (P0 slice F2): one row per `game + sb + bb + seats`,
 * ordered by stakes descending, with summed players, the table count, the real wait and Seat me.
 * A chevron opens the tables under a stake (desktop). Private tables never fold into a group.
 */
export function LobbyGroupRows({ tab, tables, allTables, selectedId, onSelect, onJoin, onChanged }: LobbyGroupRowsProps) {
  const { queues } = useWaitlist();
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) => setOpenKeys((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const columns = columnsFor(tab);
  const groups = useMemo(() => {
    const visible = new Set(tables.map(tableGroupKey));
    return groupTables(allTables).filter((g) => visible.has(g.key));
  }, [tables, allTables]);
  // The group queue is only visible once you are in it; then its size joins the table queues.
  const groupQueueSize = (key: string) => queues.find((q) => q.kind === 'group' && q.groupKey === key)?.size ?? 0;
  // Promotion pill is ≈108 px native (brief §1.1); Action holds the 120 px Join button.
  const grid = { gridTemplateColumns: `112px repeat(${columns.length - 2}, minmax(0, 1fr)) 150px` };
  return (
    <div className="lob-group" role="table" aria-label="Stakes">
      <div className="lob-ghead" role="row" style={grid}>
        {columns.map((c) => <div key={c} role="columnheader">{COLUMN_LABEL[c]}</div>)}
      </div>
      {groups.map((g) => {
        const target = g.firstFree ?? g.tables[0];
        const isSelected = g.tables.some((t) => t.id === selectedId);
        const isOpen = openKeys.has(g.key);
        return (
          <React.Fragment key={g.key}>
          <div
            role="row"
            className={`lob-grow lob-acc-${variantOf(g.tables[0])}` + (isSelected ? ' selected' : '') + (isOpen ? ' open' : '')}
            style={grid}
            onClick={() => onSelect(target.id)}
            onDoubleClick={(e) => { const seat = g.bestSeat ?? g.firstFree; if (!onButton(e) && seat) onJoin(seat); }}
          >
            {columns.map((c) => (
              <div key={c} role="cell" className={`lob-c-${c}`} data-label={COLUMN_LABEL[c]}>
                <Cell column={c} group={g} wait={g.wait + groupQueueSize(g.key)} open={isOpen} onToggle={() => toggle(g.key)} onJoin={onJoin} onChanged={onChanged} />
              </div>
            ))}
          </div>
          {isOpen && <GroupTables group={g} selectedId={selectedId} onSelect={onSelect} onJoin={onJoin} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}
