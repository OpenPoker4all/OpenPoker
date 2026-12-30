import { canOpenAdmin } from '../lib/adminForms';
import {useWalletTotals} from '../lib/useWalletTotals';
import React, { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { playMoneyUnits } from '../lib/walletTotals';
import { Avatar } from './Avatar';
import { sound } from '../lib/sound';
import { Icon } from './TitleBar';
import { appLocale } from '../lib/appLocale';
import { ClubChipBadge } from './ClubChipBadge';
import { accountIdentity } from '../lib/accountHub';
import { SIGN_UP_ROUTE } from '../lib/entryRoute';

const LINKS = [
  { icon: 'home', label: 'Organizers', to: '/organizers' },
  { icon: 'star', label: 'Creators', to: '/creators' },
  { icon: 'dice', label: 'Casino', to: '/casino' },
  { icon: 'chip', label: 'Slots', to: '/slots' },
  { icon: 'target', label: 'Prop Bet', to: '/propbet' },
  { icon: 'fish', label: 'Rewards', to: '/rewards' },
  { icon: 'gift', label: 'My Promo', to: '/promotions' },
  { icon: 'user', label: 'My Page', to: '/my-page' },
  { icon: 'clipboard', label: 'Missions', to: '/missions' },
  { icon: 'trophy', label: 'Leaders', to: '/leaderboard' },
];

// The three platform workspaces live in the account menu only; the lobby keeps
// its single title bar free of a second row of navigation.
const WORKSPACES = [
  { icon: '◈', label: 'Marketplace', to: '/marketplace' },
  { icon: '⌘', label: 'Creator', to: '/contributor' },
  { icon: '♠', label: 'Organizer', to: '/organiser' },
];

const shown = (value: number | null) => value === null ? '—' : value.toLocaleString(appLocale());

export function QuickMenu() {
  const { user, navigate, route } = useApp();
  const [open, setOpen] = useState(false);
  const wallet = useWalletTotals(open, Boolean(user && !user.is_guest));
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('gg:quickmenu', onOpen);
    return () => window.removeEventListener('gg:quickmenu', onOpen);
  }, []);
  // Navigating away or pressing Escape closes the menu, so its backdrop never outlives it.
  useEffect(() => { setOpen(false); }, [route]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  const identity = accountIdentity(user);
  const go = (to: string) => { sound.play('click', { volume: .4 }); setOpen(false); navigate(to); };
  return (
    <div className="quick-backdrop" onClick={() => setOpen(false)}>
      <aside className="quick-menu" onClick={(e) => e.stopPropagation()} aria-label="Account menu">
        <button className="quick-close" onClick={() => setOpen(false)} aria-label="Close">✕</button>
        <div className="quick-profile">
          <div className="avatar-ring" style={{ width: 64, height: 64 }}>
            <div className="inner"><Avatar name={user?.nick || 'Guest'} src={user?.avatar} size={58} /></div>
            <span className="vip-badge">{user?.vip_level ?? 1}</span>
          </div>
          <div>
            <b>{user?.nick || 'Guest'}</b>
            <span>VIP {user?.vip_level ?? 1} · {user?.country || 'Romania'}</span>
          </div>
        </div>
        <div className="quick-balances">
          <div className="qb-play"><small>Play Money</small><b>{playMoneyUnits(user?.balance).toLocaleString(appLocale())}</b><span>Free · test anywhere</span></div>
          <div className="qb-chips">
            <small>Cash Chips</small>
            {wallet.cashChipBalances && wallet.cashChipBalances.some((row) => row.balance > 0) ? (
              <div className="ccb-pill-list">
                {wallet.cashChipBalances.filter((row) => row.balance > 0).map((row) => (
                  <span key={row.organizer_id} className="ccb-pill" title={`${row.organizer_name || `Club #${row.organizer_id}`}: ${row.balance.toLocaleString(appLocale())} Cash Chips`}>
                    <ClubChipBadge badge={row.badge} organizerId={row.organizer_id} clubName={row.organizer_name} size={16} />
                    <span>{row.balance.toLocaleString(appLocale())}</span>
                  </span>
                ))}
              </div>
            ) : (
              <b>{shown(wallet.cashChips)}</b>
            )}
            <span>Per-club balances</span>
          </div>
          <div className="qb-diamonds"><small>Diamonds</small><b>{shown(wallet.diamonds)}</b><span>From your organizer</span></div>
        </div>
        <button className="quick-cashier" onClick={() => go('/cashier')}>Cashier</button>
        {identity.upgradeCopy && (
          <div className="quick-upgrade">
            <p>{identity.upgradeCopy}</p>
            <button type="button" onClick={() => go(SIGN_UP_ROUTE)}>Create free account</button>
          </div>
        )}
        {user && !user.is_guest && (
          <div className="quick-workspaces">
            <span className="quick-workspaces-title">Workspaces</span>
            {WORKSPACES.map((l) => (
              <button
                key={l.to}
                type="button"
                className="quick-workspace"
                aria-current={route.split('?')[0] === l.to ? 'page' : undefined}
                onClick={() => go(l.to)}
              >
                <span aria-hidden="true">{l.icon}</span>
                <b>{l.label}</b>
                <i aria-hidden="true">→</i>
              </button>
            ))}
          </div>
        )}
        <div className="quick-grid">
          {LINKS.map((l) => (
            <button key={l.to} onClick={() => go(l.to)}><span><Icon name={l.icon} size={15} /></span>{l.label}</button>
          ))}
          {canOpenAdmin(user) && <button onClick={() => go('/admin')}><span><Icon name="gear" size={15} /></span>Admin OpenPlayers</button>}
        </div>
        <button className="quick-ggpass" onClick={() => go('/openplayers-pass')}>★ OpenPlayers Pass</button>
      </aside>
    </div>
  );
}
