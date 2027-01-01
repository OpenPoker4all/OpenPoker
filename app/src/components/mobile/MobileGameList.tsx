import React from 'react';
import type { LobbyTable } from '../../lib/api';
import { gameSummaries, MOBILE_GAMES } from '../../lib/mobileLobby';
import { menuIconSrc } from '../../lib/menuIcons';
import { NavGlyph } from './PhoneIcons';
import { appLocale } from '../../lib/appLocale';
import { quickSeatTable } from '../../lib/quickSeat';
import { tableStakes } from '../../lib/tableStakes';

import { FRAMED } from '../../lib/framed';
import { isStandalone } from '../../lib/install';
import { InstallApp } from '../../pages/InstallApp';
import { FirstLaunch } from '../FirstLaunch';
import { useApp } from '../../lib/store';

/** Phone Poker tab: Play now, then one row per game type with live player counts; a tap opens that game's tables. */
export function MobileGameList({ tables, onPick, onPlayNow }: { tables: readonly LobbyTable[]; onPick: (tab: string) => void; onPlayNow: (table: LobbyTable) => void }) {
  const { firstLaunch } = useApp();
  const [install, setInstall] = React.useState(false);
  if (install) return <InstallApp backLabel="Continue in browser" onClose={() => setInstall(false)} />;
  const quick = quickSeatTable(tables);
  const counts = Object.fromEntries(gameSummaries(tables).map((g) => [g.key, g]));
  return (
    <div className="mg">
      <h1 className="sr-only">Poker games</h1>
      {quick && (
        <button type="button" className="mg-now" onClick={() => onPlayNow(quick)}>
          <span><small>Hold'em</small> <small>{tableStakes(quick)}</small></span>
          <b>Play now</b>
          <NavGlyph name="poker" size={30} />
        </button>
      )}
      {MOBILE_GAMES.map((g) => (
        <button key={g.key} type="button" className="mg-row" onClick={() => onPick(g.key)}>
          <span className="mg-top">
            <img className="mg-icon" src={menuIconSrc(g.icon)} alt="" width={66} height={66} />
            <b>{g.key === 'plo' ? 'Omaha (PLO)' : g.label}</b>
          </span>
          <span className="mg-pills">
            <i className="mg-players"><NavGlyph name="people" size={18} />{counts[g.key].bots === counts[g.key].players && counts[g.key].bots > 0
              ? `${counts[g.key].bots} bots`
              : <>{counts[g.key].players.toLocaleString(appLocale())}{!!counts[g.key].bots && ` · ${counts[g.key].bots} bots`}</>}</i>
            <i className="mg-perk"><NavGlyph name="gift" size={18} />{g.perk}</i>
          </span>
        </button>
      ))}
      {firstLaunch && <FirstLaunch />}
      {!FRAMED && !isStandalone() && <button className="btn btn-dark btn-block" onClick={() => setInstall(true)}>Get the app</button>}
    </div>
  );
}

/** Back bar above a phone game's table list. */
export function MobileBackBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="m-backbar">
      <button type="button" onClick={onBack} aria-label="Back to games"><NavGlyph name="back" size={22} /></button>
      <b>{title}</b>
    </div>
  );
}
