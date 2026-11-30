import React, { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { organizerChipsApi } from '../lib/organizer-chips-api';
import { loadDiamondAccount } from './Diamonds';
import { playMoneyUnits, totalBalance } from '../lib/walletTotals';
import { Avatar } from './Avatar';
import { sound } from '../lib/sound';

const LINKS = [
  { icon: '🎲', label: 'Casino', to: '/casino' },
  { icon: '🎰', label: 'Slots', to: '/slots' },
  { icon: '🎯', label: 'Prop Bet', to: '/propbet' },
  { icon: '🐟', label: 'Rewards', to: '/rewards' },
  { icon: '🎁', label: 'My Promo', to: '/promotions' },
  { icon: '👤', label: 'My Page', to: '/my-page' },
  { icon: '📋', label: 'Missions', to: '/missions' },
  { icon: '🏆', label: 'Leaders', to: '/leaderboard' },
];

// The three platform workspaces live in the account menu only; the lobby keeps
// its single title bar free of a second row of navigation.
const WORKSPACES = [
  { icon: '◈', label: 'Marketplace', to: '/marketplace' },
  { icon: '⌘', label: 'Contributor', to: '/contributor' },
  { icon: '♠', label: 'Organiser', to: '/organiser' },
];

/** Cash Chips and Diamonds live per organizer; the menu shows each total, or null while unknown. */
function useWalletTotals(open: boolean, signedIn: boolean) {
  const [totals, setTotals] = useState<{ cashChips: number | null; diamonds: number | null }>({ cashChips: null, diamonds: null });
  useEffect(() => {
    if (!open) return;
    if (!signedIn) { setTotals({ cashChips: 0, diamonds: 0 }); return; }
    let live = true;
    const settle = (key: 'cashChips' | 'diamonds') => (value: number | null) => { if (live) setTotals((now) => ({ ...now, [key]: value })); };
    organizerChipsApi.mine().then((account) => totalBalance(account.balances)).catch(() => null).then(settle('cashChips'));
    loadDiamondAccount().then((account) => totalBalance(account.balances)).catch(() => null).then(settle('diamonds'));
    return () => { live = false; };
  }, [open, signedIn]);
  return totals;
}

const shown = (value: number | null) => value === null ? '—' : value.toLocaleString();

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
          <div className="qb-play"><small>Play Money</small><b>{playMoneyUnits(user?.balance).toLocaleString()}</b><span>Free · test anywhere</span></div>
          <div className="qb-chips"><small>Cash Chips</small><b>{shown(wallet.cashChips)}</b><span>Bought from organizers</span></div>
          <div className="qb-diamonds"><small>Diamonds</small><b>{shown(wallet.diamonds)}</b><span>Trade in Marketplace</span></div>
        </div>
        <button className="quick-cashier" onClick={() => go('/cashier')}>Cashier</button>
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
            <button key={l.to} onClick={() => go(l.to)}><span>{l.icon}</span>{l.label}</button>
          ))}
          {user?.is_admin && <button onClick={() => go('/admin')}><span>⚙</span>Admin OpenPlayers</button>}
        </div>
        <button className="quick-ggpass" onClick={() => go('/dangg-pass')}>★ OpenPlayers Pass</button>
      </aside>
    </div>
  );
}
