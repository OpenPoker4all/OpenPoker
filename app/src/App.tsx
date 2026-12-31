import {PublicMemberProfile} from './pages/PublicMemberProfile';
import { PageShell } from './components/PageShell';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { needsPortrait } from './lib/phoneOrientation';
import { useApp } from './lib/store';
import { TitleBar } from './components/TitleBar';
import { SeatOfferModal } from './components/SeatOfferModal';
import { Login } from './pages/Login';
import { SessionReplaced } from './components/SessionReplaced';
import { Lobby } from './pages/Lobby';
import './seat-navigation.css';
import { readParkedSeats, switchSeats, updateParkedSeat, writeParkedSeats } from './lib/seatSession';
import { TablePage } from './pages/TablePage';
import { Tournaments } from './pages/Tournaments';
import { Cashier } from './pages/Cashier';
import { Rewards, Leaderboard } from './pages/Rewards';
import { Elo } from './pages/Elo';
import { Credits } from './pages/Credits';
import { PlayLimits, Promotions, Settings } from './pages/Promotions';
import { Slots } from './pages/Slots';
import { Casino } from './pages/Casino';
import { Profile, Support } from './pages/Extras';
import { PropBetPage } from './pages/PropBet';
import { PokerCraft } from './pages/PokerCraft';
import { MyPage } from './pages/MyPage';
import { GGCare } from './pages/Ocean';
import { Honeymoon } from './pages/Honeymoon';
import { MobileNav } from './components/MobileNav';
import { InstallApp } from './pages/InstallApp';
import { SignupRecovery } from './components/SignupRecovery';
import { EmailLinkPage, isEmailLinkPath } from './components/EmailLinkPage';
import { LoadingScreen } from './components/splash/LoadingScreen';
import { Reconnect } from './pages/Reconnect';
import { FirstLaunch } from './components/FirstLaunch';
import { QuickMenu } from './components/QuickMenu';
import { Marketplace } from './pages/Marketplace';
import { PlatformWorkspace } from './pages/PlatformWorkspace';
import { RakeLab } from './pages/RakeLab';
import { Organizers } from './pages/Organizers';
import { Creators } from './pages/Creators';
import { ClubCasinoSite } from './pages/ClubCasinoSite';
import { useI18n } from './lib/i18n';
import { isPublicPath } from './lib/entryRoute';
import { FRAMED } from './lib/framed';
import { lazyPage } from './lib/lazyPage';

const Admin = lazyPage(() => import('./pages/Admin').then((m) => m.Admin));
const Presentation = lazyPage(() => import('./pages/presentation/Presentation').then((m) => m.Presentation));

function ScaleStage({ children }: { children: React.ReactNode }) {
  const phoneIsLandscape = () => needsPortrait(screen, window.matchMedia('(pointer: coarse)').matches);
  const [rotatePhone, setRotatePhone] = useState(phoneIsLandscape);
  useEffect(() => {
    const update = () => setRotatePhone(phoneIsLandscape());
    window.addEventListener('resize', update);
    screen.orientation?.addEventListener('change', update);
    return () => {
      window.removeEventListener('resize', update);
      screen.orientation?.removeEventListener('change', update);
    };
  }, []);
  const desktop = typeof window !== 'undefined' && !!(window as any).ggDesktop;
  useEffect(() => {
    if (desktop) document.body.classList.add('electron');
  }, [desktop]);
  return (
    <div className="desktop">
      <div className="app-window" inert={rotatePhone && !desktop} aria-hidden={rotatePhone && !desktop ? true : undefined}>{children}</div>
      {rotatePhone && !desktop && <div className="phone-rotate" role="status" aria-live="polite">
        <svg viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="22" y="10" width="22" height="42" rx="4"/><path d="M29 46h8M13 38a22 22 0 0 1 2-23m-7 2 7-2 2 7M51 26a22 22 0 0 1-2 23m7-2-7 2-2-7"/></svg>
        <h1>Rotate your phone to portrait</h1>
        <p>OpenPlayers works in portrait on mobile.</p>
        <small>Your game stays connected. Action timers continue.</small>
      </div>}
    </div>
  );
}

function NotFound() {
  const { navigate } = useApp();
  return (
    <PageShell activeTop="" title="Page not found">
      <div className="page">
        <h1 className="page-title">Page not found</h1>
        <p className="page-sub">This page does not exist or has moved.</p>
        <button className="btn btn-red" onClick={() => navigate('/')}>Back to lobby</button>
      </div>
    </PageShell>
  );
}

function resolveTenantSubdomain(): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  const match = host.match(/^([a-z0-9-]+)\.openplayers\.live$/);
  if (!match || match[1] === 'www' || match[1] === 'staging') return null;
  return match[1];
}

function CreatorSubdomainLanding() {
  const { user } = useApp();
  return user && !user.is_guest ? <PlatformWorkspace kind="contributor" /> : <Creators />;
}

export default function App() {
  const { loading, user, route, brand, sessionReplaced, dismissReplacement, navigate } = useApp();
  const tenantSubdomain = useMemo(() => resolveTenantSubdomain(), []);
  const publicTenant = isPublicPath(tenantSubdomain, route);
  const path = route.split('?')[0];
  // A signed-in player who opens a table goes straight to it: their hand may be waiting behind the intro.
  return <>
    {sessionReplaced && <SessionReplaced onDismiss={dismissReplacement} onLogin={() => {
      dismissReplacement();
      const query = new URLSearchParams({ form: 'login', returnTo: path.slice(1) });
      navigate('/login?' + query);
    }} />}
    <LoadingScreen ready={!loading} card={brand.intro} cardWide={brand.introWide} cardMs={brand.introSeconds * 1000} bypass={publicTenant || ['/marketplace', '/presentation'].includes(path) || isEmailLinkPath(path) || (!!user && path.startsWith('/table/'))}><AppContent /></LoadingScreen>
  </>;
}

function AppContent() {
  const { route, navigate, toasts, dismissToast, loading, user, guest, splashDone, meta, installGate, authOffline, firstLaunch, signupCode } = useApp();
  const { lang } = useI18n();
  const tenantSubdomain = useMemo(() => resolveTenantSubdomain(), []);

  // A parked table keeps its existing socket. Returning must never replay a buy-in.
  const [parked, setParked] = useState<{ owner: number; ids: string[] } | null>(null);
  const [turns, setTurns] = useState<Record<string, string>>({});
  const reportTurn = useCallback((id: string, name: string | null) => {
    setTurns(prev => {
      if ((prev[id] ?? null) === name) return prev;
      const next = { ...prev };
      if (name) next[id] = name;
      else delete next[id];
      return next;
    });
  }, []);
  const current = route.match(/^\/table\/([^/?]+)/)?.[1];
  const seats = user && parked?.owner === user.id ? parked.ids : [];
  useEffect(() => {
    setParked(prev => {
      if (!user) return null;
      if (prev?.owner !== user.id) {
        const ids = readParkedSeats(user.id, current);
        return { owner: user.id, ids };
      }
      if (!current || !prev.ids.includes(current)) return prev;
      return { ...prev, ids: prev.ids.filter(id => id !== current) };
    });
  }, [current, user?.id]);
  useEffect(() => {
    if (parked) writeParkedSeats(parked.owner, parked.ids);
  }, [parked]);
  const background = seats.filter(id => id !== current);
  const waiting = background.filter(id => turns[id]);
  const tables = current ? [...background, current] : background;

  const page = useMemo(() => {
    const [path] = route.split('?');
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) {
      if (new URLSearchParams(route.split('?')[1]).get('play') === '1') return <Lobby />;
      if (tenantSubdomain === 'creator' || tenantSubdomain === 'creators') return <CreatorSubdomainLanding />;
      if (tenantSubdomain) return <ClubCasinoSite slug={tenantSubdomain} />;
      return <Lobby />;
    }
    if (parts[0] === 'login') return <Login />;
    if (parts[0] === 'table') return null;
    switch (parts[0]) {
      case 'c': return <ClubCasinoSite key={parts[1]} slug={parts[1] || ''} />;
      case 'creators': return <Creators />;
      case 'rake-lab': return <RakeLab />;
      case 'contributor': return <PlatformWorkspace kind="contributor" />;
      case 'organiser': return <PlatformWorkspace kind="organiser" />;
      case 'organizers': return <Organizers />;
      case 'tournaments': return <Tournaments />;
      case 'cashier': return <Cashier />;
      case 'rewards': return <Rewards />;
      case 'missions': return <Rewards initialTab="missions" />;
      case 'dangg-pass':
      case 'openplayers-pass': return <Rewards initialTab="ggpass" />;
      case 'leaderboard': return <Leaderboard />;
      case 'elo': return <Elo />;
      case 'credits': return <Credits />;
      case 'promotions': return <Promotions />;
      case 'responsible-gaming': return <PageShell activeTop="account"><div className="page"><h1 className="page-title">Responsible gaming</h1><PlayLimits /></div></PageShell>;
      case 'settings': return <Settings />;
      case 'slots': return <Slots />;
      case 'casino': return <Casino />;
      case 'profile': return <Profile />;
      case 'member': return <PublicMemberProfile memberId={Number(parts[1])} />;
      case 'my-page': return <MyPage />;
      case 'ocean': return <Rewards />;
      case 'ggcare': return <GGCare />;
      case 'honeymoon': return <Honeymoon />;
      case 'support': return <Support />;
      case 'hand-history': return <PokerCraft />;
      case 'propbet': return <PropBetPage />;
      case 'admin': return FRAMED ? <NotFound /> : <Admin />;
      default: return <NotFound />;
    }
  }, [route, loading, lang]);

  const path = route.split('?')[0];
  const publicTenant = isPublicPath(tenantSubdomain, route);

  // The catalog is public and has its own layout, loading state and account controls.
  // Viewing it never creates a guest player or requires installation of the poker app.
  // An account made on the way back here still gets its recovery code.
  if (!seats.length && path === '/marketplace') return <><Marketplace /><SignupRecovery /></>;
  // The presentation is public and standalone: no splash, no guest player, no install gate.
  if (!seats.length && path === '/presentation') return <Presentation />;

  // A link from an email works signed in or out, and before the poker app is entered or installed.
  if (!FRAMED && !seats.length && isEmailLinkPath(path)) return <EmailLinkPage key={route} />;

  if (!publicTenant && (!splashDone || loading)) {
    return null;
  }

  if (!user && !guest && !publicTenant) {
    // A saved session that could not reach the server is not a logout.
    if (authOffline) {
      return (
        <ScaleStage>
          <Reconnect />
        </ScaleStage>
      );
    }
    return (
      <ScaleStage>
        <TitleBar online={meta.online} />
        <Login />
      </ScaleStage>
    );
  }

  // Right after a phone sign-up: install the app (or explicitly continue in
  // the browser). Android gets the native install prompt, iOS the Home Screen
  // steps.
  if (installGate && !publicTenant) {
    return (
      <ScaleStage>
        {/* The code first: installing leaves this page, and the code with it. */}
        {signupCode !== '' ? <SignupRecovery /> : <InstallApp />}
      </ScaleStage>
    );
  }

  return (
    <ScaleStage>
      {tables.map(id => (
        <div key={id} style={{ display: id === current ? 'contents' : 'none' }}>
          <TablePage tableId={id} minimized={id !== current} onTurn={reportTurn}
            onMove={next => setParked(prev => prev && { ...prev, ids: updateParkedSeat(prev.ids, id, next) })}
            onBrowse={destination => {
              if (user) setParked({ owner: user.id, ids: [...new Set([...seats, id])] });
              navigate(destination);
            }} />
        </div>
      ))}
      {path === '/marketplace' ? <Marketplace /> : path === '/presentation' ? <Presentation /> : !FRAMED && isEmailLinkPath(path) ? <EmailLinkPage key={route} /> : page}
      {current && !!waiting.length && <div className="seat-turns" aria-live="polite">
        {waiting.map(id => <button type="button" key={id} onClick={() => {
          if (!user) return;
          setParked({ owner: user.id, ids: switchSeats(background, current, id) });
          navigate('/table/' + id + '?resume=1');
        }}>Your turn · {turns[id]}</button>)}
      </div>}
      {!current && !!background.length && <div className="seat-shortcuts">
        {background.map(id => <button key={id} type="button" aria-label={'Return to table ' + id}
          onClick={() => navigate('/table/' + id + '?resume=1')}>
          <span aria-hidden="true">♠</span> My table{tables.length > 1 && ' · ' + id}
        </button>)}
      </div>}
      {signupCode !== '' ? <SignupRecovery /> : firstLaunch && !publicTenant && <FirstLaunch />}
      <MobileNav />
      <QuickMenu />
      {user && <SeatOfferModal />}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={'toast ' + t.kind} onClick={() => dismissToast(t.id)}>
            <b>{t.title}</b>
            {t.body && <span>{t.body}</span>}
            {t.link && (
              <button
                type="button"
                className="toast-action"
                onClick={(e) => { e.stopPropagation(); dismissToast(t.id); navigate(t.link!); }}
              >
                {t.linkLabel || 'Open'}
              </button>
            )}
          </div>
        ))}
      </div>
    </ScaleStage>
  );
}
