import { BrowserSurface } from '../BrowserSurface';
import React from 'react';
import { GAME_LABEL, type LobbyTable } from '../../lib/api';
import { cashChips } from '../../lib/organizer-chips-api';
import { gameTone, maxLabel, shortTableName } from '../../lib/phoneTables';
import { NavGlyph } from './PhoneIcons';
import { appLocale } from '../../lib/appLocale';
import { playMoney } from '../../lib/tournamentMoney';
import { waitlistActionFor } from '../../lib/waitlist';
import { useTableQueue } from '../WaitlistSideActions';
import { useWaitlist } from '../../lib/waitlistState';

/**
 * Phone cash-table list (mobile reference M31, M34–M36): a coloured game tag down the left edge,
 * format chips over the stakes, the minimum buy-in, and a seated-players pill. A full table offers its queue before any buy-in.
 */
export function MobileTableRows({ tables, onJoin, onChanged }: { tables: readonly LobbyTable[]; onJoin: (t: LobbyTable) => void; onChanged: () => void }) {
  const { tablePosition } = useWaitlist();
  const { busy, joinWait, leaveWait } = useTableQueue(onJoin, onChanged);
  return (
    <div className="mt-list" role="list">
      {tables.map((t) => {
        const tone = gameTone(t.game);
        const label = GAME_LABEL[t.game] || t.game;
        const position = tablePosition(t.id) || t.myWait || 0;
        const action = waitlistActionFor(t, position);
        const prompt = action === 'queued' ? `#${position} · Leave` : action === 'full' ? 'List full' : 'Join list';
        const select = () => {
          if (action === 'queued') return leaveWait(t);
          if (action === 'joinWait') return joinWait(t);
          if (action === 'join') onJoin(t);
        };
        return (
          <button key={t.id} type="button" role="listitem" className={`mt-row tone-${tone}`} disabled={busy || action === 'full'} onClick={select}
            aria-label={`${t.name}, ${label}, ${t.chip_economy ? `${t.sb}/${t.bb} Cash Chips` : `${playMoney(t.sb, true)}/${playMoney(t.bb, true)}`}, ${t.players} of ${t.seats} seated, ${t.bots || 0} bots${action === 'join' ? '' : ', ' + prompt}`}>
            <BrowserSurface horizontal />
            <span className="mt-tag" aria-hidden="true"><BrowserSurface /><i>{label}</i></span>
            <span className="mt-main">
              <span className="mt-chips">
                <i className="mt-chip"><BrowserSurface />{shortTableName(t.name)}</i>
                <i className="mt-chip mt-max"><BrowserSurface />{maxLabel(t.seats)}</i>
              </span>
              <span className="mt-stakes-row">
                <b className="mt-stakes">{t.chip_economy ? `${t.sb.toLocaleString(appLocale())} / ${t.bb.toLocaleString(appLocale())}` : `${playMoney(t.sb, true)} / ${playMoney(t.bb, true)}`}</b>
                {t.ante > 0 && <i className="mt-chip mt-ante">Ante {t.chip_economy ? cashChips(t.ante) : playMoney(t.ante, true)}</i>}
              </span>
            </span>
            <span className={action === 'join' ? 'mt-buyin' : 'mt-buyin mt-queue'}>{action !== 'join' ? <><small>Waiting list</small><b>{prompt}</b></> : <><small>Buy-in</small><b>{t.chip_economy ? cashChips(t.min_buyin) : playMoney(t.min_buyin, true)}</b></>}</span>
            <span className={'mt-seats' + (action !== 'join' ? ' full' : '')}>
              <BrowserSurface />
              <NavGlyph name="people" size={16} />
              <span>{t.players}{!!t.bots && <small style={{display: 'block', fontSize: 10}}>{t.bots === 1 ? '1 bot' : `${t.bots} bots`}</small>}</span>
              {t.wait > 0 && <em>+{t.wait}</em>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
