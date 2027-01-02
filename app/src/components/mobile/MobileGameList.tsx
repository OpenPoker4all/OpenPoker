import React from 'react';
import type { LobbyTable } from '../../lib/api';
import { gameSummaries, MOBILE_GAMES } from '../../lib/mobileLobby';
import { menuIconSrc } from '../../lib/menuIcons';
import { NavGlyph } from './PhoneIcons';
import { useI18n } from '../../lib/i18n';
import { appLocale } from '../../lib/appLocale';
import { playUnits } from '../../lib/phoneTables';
import { quickBuyIn, quickSeatTable } from '../../lib/quickSeat';
import { tableStakes } from '../../lib/tableStakes';

import { isStandalone } from '../../lib/install';
import { InstallApp } from '../../pages/InstallApp';
import { FirstLaunch } from '../FirstLaunch';
import { useApp } from '../../lib/store';

/** Phone Poker tab: Play now, then one row per game type with live player counts; a tap opens that game's tables. */
export function MobileGameList({ tables, onPick, onPlayNow, onChoose }: { tables: readonly LobbyTable[]; onPick: (tab: string) => void; onChoose: (table: LobbyTable) => void; onPlayNow: (table: LobbyTable) => void }) {
  const { firstLaunch, user, navigate } = useApp();
  const { t } = useI18n();
  const [install, setInstall] = React.useState(false);
  if (install) return <InstallApp backLabel="Continue in browser" onClose={() => setInstall(false)} />;
  const quick = quickSeatTable(tables);
  const amount = quick && user ? quickBuyIn(quick, user.balance) : null;
  const counts = Object.fromEntries(gameSummaries(tables).map((g) => [g.key, g]));
  return (
    <div className="mg">
      <h1 className="sr-only">Poker games</h1>
      {quick && (
        <div className="mg-entry">
          <button type="button" className="mg-now" onClick={() => onPlayNow(quick)}>
            <b>{amount === null ? 'Choose buy-in' : t('Play now')} · Hold'em</b>
            <span><small>{amount !== null && <>{t('Buy-in')} {playUnits(amount, appLocale())} Play · </>}{t('Blinds')} {tableStakes(quick)}</small></span>
            <NavGlyph name="poker" size={30} />
          </button>
          <div className="mg-wallet">
            <span>{amount !== null && user && <strong>{playUnits(user.balance - amount, appLocale())} Play left in wallet</strong>}{t('Free Play Money · no cash value')}</span>
            {amount !== null && <button type="button" onClick={() => onChoose(quick)}>{t('Edit')} {t('Buy-in')}</button>}
          </div>
          <button type="button" className="mg-watch" onClick={() => navigate(`/table/${quick.id}?observe=1`)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
            {t('Watch')} · {quick.name}
          </button>
        </div>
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
      {!isStandalone() && <button className="btn btn-dark btn-block" onClick={() => setInstall(true)}>Get the app</button>}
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
