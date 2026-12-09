import {useWalletTotals} from '../lib/useWalletTotals';
import React from 'react';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { Icon } from './TitleBar';
import { appLocale } from '../lib/appLocale';

/**
 * The 112px account rail from the reference client. It is global on desktop:
 * Lobby renders it beside the table list, PageShell renders it for every other
 * screen, so wallet, Cashier and the product shortcuts never disappear.
 */
export function AccountRail() {
  const { user, navigate } = useApp();
  const totals=useWalletTotals(true,Boolean(user && !user.is_guest));
  const shown=(n:number|null)=>n===null?'—':n.toLocaleString(appLocale());
  return (
    <div className="lobby-rail" aria-label="Account">
      <div className="rail-wallet">
        <div className="currency-row"><span title="Free Play Money — no cash value">Play</span><b>{((user?.balance ?? 0) / 100).toLocaleString(appLocale(), {minimumFractionDigits:2,maximumFractionDigits:2})}</b></div>
        <div className="currency-row"><span>Cash Chips</span><b>{shown(totals.cashChips)}</b></div>
        <div className="currency-row"><span>Diamonds</span><b>{shown(totals.diamonds)}</b></div>
        <div className="currency-row"><span>Tickets</span><b>{(user?.tickets ?? 0).toLocaleString(appLocale())}</b></div>
      </div>
      <button className="cashier-btn" onClick={() => { sound.play('coin'); navigate('/cashier'); }}><span>Cashier</span></button>
      {!user && (
        <button className="cashier-btn" style={{ marginTop: 6 }} onClick={() => navigate('/login')}><span>Log in / Sign up</span></button>
      )}
      <div className="rail-sep" />
      <button className="rail-btn tone-red" onClick={() => navigate('/propbet')}><span className="ico"><Icon name="target" size={14} /></span><span className="lbl">Prop Bet</span></button>
      <button className="rail-btn tone-blue" onClick={() => navigate('/rewards')}><span className="ico"><Icon name="fish" size={14} /></span><span className="lbl">Rewards</span></button>
      <button className="rail-btn tone-pink" onClick={() => navigate('/promotions')}><span className="ico"><Icon name="gift" size={14} /></span><span className="lbl">My Promo</span></button>
      <div className="rail-sep" />
      <button className="rail-btn tone-teal" onClick={() => navigate('/my-page')}><span className="ico"><Icon name="user" size={14} /></span><span className="lbl">My Page</span></button>
      <button className="rail-btn tone-green" onClick={() => navigate('/missions')}><span className="ico"><Icon name="clipboard" size={14} /></span><span className="lbl">Missions</span></button>
      <button className="rail-btn tone-gold" onClick={() => navigate('/leaderboard')}><span className="ico"><Icon name="trophy" size={14} /></span><span className="lbl">Leaders</span></button>
      <div style={{ flex: 1 }} />
      <button className="rail-btn gold tone-gold" onClick={() => navigate('/dangg-pass')} title="OpenPlayers Pass" aria-label="OpenPlayers Pass"><span className="ico"><Icon name="star" size={14} /></span><span className="lbl">OP Pass</span></button>
    </div>
  );
}
