import React from 'react';
import { useApp } from '../lib/store';
import { TitleBar } from './TitleBar';
import { AppHeader } from './AppHeader';
import { MobileShell } from './mobile/MobileShell';
import { useIsPhone } from '../lib/useIsPhone';
import { AccountRail } from './AccountRail';

export function PageShell({ activeTop, title: explicitTitle, children, subnav }: {
  activeTop: string;
  title?: string;
  children: React.ReactNode;
  subnav?: React.ReactNode;
}) {
  const { user, meta, dmUnread, route } = useApp();
  const isPhone = useIsPhone();
  if (isPhone) {
    const [path] = route.split('?');
    const titles: Record<string, string> = {
      '/cashier': 'Cashier', '/missions': 'Missions', '/openplayers-pass': 'OpenPlayers Pass', '/dangg-pass': 'OpenPlayers Pass', '/leaderboard': 'Leaderboard',
      '/tournaments': 'Tournaments', '/slots': 'Slots', '/settings': 'Settings', '/promotions': 'Promotions',
      '/organizers': 'Organizers', '/organiser': 'Organizer', '/creators': 'Creators', '/contributor': 'Creator Studio',
      '/marketplace': 'Marketplace', '/rewards': 'Rewards', '/responsible-gaming': 'Responsible gaming',
      '/elo': 'ELO', '/support': 'Support', '/profile': 'Profile', '/hand-history': 'Hand history',
      '/propbet': 'Prop bet', '/ocean': 'OpenPlayers Rewards', '/ggcare': 'Player Care', '/honeymoon': 'Welcome Bonus', '/credits': 'Credits', '/pokercraft': 'Hand history', '/admin': 'Admin',
    };
    const title = explicitTitle || (path.startsWith('/slots/') ? 'Slots' : path.startsWith('/c/') ? 'Club Casino' : titles[path]);
    return <MobileShell title={title} showBrand={!title}>{subnav}{children}</MobileShell>;
  }
  return (
    <>
      <TitleBar online={meta.online} unread={user ? dmUnread : 0} />
      <AppHeader online={meta.online} jackpot={meta.jackpot} user={user} activeTop={activeTop} />
      {subnav}
      <div className="app-content has-rail">
        <div className="app-page">{children}</div>
        <AccountRail />
      </div>
    </>
  );
}

export function SubNav({ items, active, onChange }: { items: { key: string; label: string }[]; active: string; onChange: (k: string) => void }) {
  const row = React.useRef<HTMLDivElement>(null);
  // On a narrow screen the row scrolls, so the open page's button is brought into it.
  React.useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>('.on');
    if (row.current && on) row.current.scrollLeft = on.offsetLeft - (row.current.clientWidth - on.offsetWidth) / 2;
  }, [active]);
  return (
    <div className="subnav" ref={row}>
      {items.map((i) => (
        <button key={i.key} className={active === i.key ? 'on' : ''} onClick={() => onChange(i.key)}>{i.label}</button>
      ))}
    </div>
  );
}

export function Countdown({ to }: { to: string }) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const diff = Math.max(0, new Date(to).getTime() - now);
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  if (diff <= 0) return <span className="tag live">Running</span>;
  return <span className="mono">{h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`}</span>;
}
