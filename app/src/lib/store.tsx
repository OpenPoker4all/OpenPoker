import { subscribeNotifications } from './notificationStream';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FRAMED } from './framed';
import { api, getToken, hasAuthSession, setCookieSessionActive, setToken, User } from './api';
import { sound } from './sound';
import { subscribePrefs } from './prefsSync';
import { applyMotionPref } from './motion';
import { restoreAccountSettings } from './settingsStore';
import { landingRoute } from './phoneNav';
import { clubLoginRoute, marketplaceAuthDestination, resolveEntryRoute, signInDestination } from './entryRoute';
import { isPhoneLayout } from './useIsPhone';
import { completeInstall, installPending, isPhone, isStandalone, markInstallPending, skipInstall, subscribeInstall } from './install';
import { isPrizeEvent, prizeToast } from './prizeToast';
import { campaignToast, isCampaignPrize } from './campaigns-api';
import { isTournamentStarted, tournamentStartedToast } from './tournamentStartedToast';

export type Toast = {
  id: number;
  kind: 'info' | 'success' | 'error' | 'reward';
  title: string;
  body?: string;
  /** Route opened by the toast's action button (a deep link). */
  link?: string;
  linkLabel?: string;
};

const TOAST_MS = 4200;
/** Dan's animated OpenPlayers wordmark (a light sheen across it, 4 s loop); an admin brand upload still overrides it. */
/** Dan's OpenPoker card after the logo at startup; Branding in the admin can replace it and set its seconds. */
const DEFAULT_INTRO = '/assets/brand/openpoker-intro-card.webp';
export const BRAND_LOGO = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? '/assets/brand/openplayers-wordmark.png' : '/assets/brand/openplayers-wordmark.webp';
const DEFAULT_BRAND = { logo: BRAND_LOGO, promo: '/assets/chrome/promo.png', intro: DEFAULT_INTRO, introWide: '', introSeconds: 5, macApp: '' };
const LINK_TOAST_MS = 15000;

type AppState = {
  user: User | null;
  sessionReplaced: boolean;
  dismissReplacement: () => void;
  guest: boolean;
  /** Resolves false when no guest account could be created and the visitor only browses. */
  enterGuest: () => Promise<boolean>;
  loading: boolean;
  route: string;
  navigate: (to: string) => void;
  login: (login: string, pw: string) => Promise<void>;
  acceptSession: (res: { token: string; user: User }) => void;
  /** The recovery code of an account made just now, until the player says they kept it. */
  signupCode: string | null; // null means generation failed, '' means dismissed
  dismissSignupCode: () => void;
  /** Resolves true when a guest's own account was kept, with its chips and progress. */
  register: (data: { login: string; nick: string; password: string; email?: string }) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshUser: (attempts?: number) => Promise<void>;
  setUser: (u: User | null) => void;
  toasts: Toast[];
  toast: (t: Omit<Toast, 'id'>) => void;
  dismissToast: (id: number) => void;
  soundOn: boolean;
  toggleSound: () => void;
  animations: boolean;
  setAnimations: (v: boolean) => void;
  openingTable: string | null;
  setOpeningTable: (v: string | null) => void;
  splashDone: boolean;
  meta: { online: number; jackpot: number };
  demoAccount: boolean;
  installGate: boolean;
  finishInstall: () => void;
  dismissInstall: () => void;
  authOffline: boolean;
  firstLaunch: boolean;
  dismissFirstLaunch: () => void;
  brand: { logo: string; promo: string; intro: string; introWide: string; introSeconds: number; macApp: string };
  dmUnread: number;
  refreshBrand: () => Promise<void>;
};

const Ctx = createContext<AppState | null>(null);

/** Where a player goes after login or on opening the app with no route. */
const landing = () => landingRoute(isPhoneLayout());

function currentRoute() {
  const tenant = /^(?!www\.)[a-z0-9-]+\.openplayers\.live$/i.test(window.location.hostname);
  return resolveEntryRoute(window.location.hash, window.location.pathname, window.location.search, tenant ? '/' : landing());
}

/** True only after this browser session has passed the login/guest screen. */
function enteredThisSession() {
  try { return sessionStorage.getItem('ggpoker.entered') === '1'; } catch { return false; }
}

function markEntered() {
  try { sessionStorage.setItem('ggpoker.entered', '1'); } catch { /* private mode */ }
}

function clearEntered() {
  try { sessionStorage.removeItem('ggpoker.entered'); } catch { /* private mode */ }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [sessionReplaced, setSessionReplaced] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [guest, setGuest] = useState(() => typeof window !== 'undefined' && enteredThisSession() && localStorage.getItem('ggpoker.guest') === '1');
  const [demoAccount, setDemoAccount] = useState(false);
  // Pending install from an earlier visit (account created but app not added).
  const [installGate, setInstallGate] = useState(() => installPending());
  // True when the app started with a saved session but the server could not be
  // reached; keeps the token instead of dumping the player on the login screen.
  const [authOffline, setAuthOffline] = useState(false);
  const [firstLaunch, setFirstLaunch] = useState(() => typeof window !== 'undefined'
    && isStandalone()
    && localStorage.getItem('ggpoker.welcomeSeen') !== '1');
  const [loading, setLoading] = useState(true);
  const splashDone = !loading;
  const [route, setRoute] = useState(currentRoute());
  const routeRef = useRef(route);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [soundOn, setSoundOn] = useState(sound.enabled);
  const [animations, setAnimations] = useState(() => localStorage.getItem('ggpoker.animations') !== '0');
  const [openingTable, setOpeningTable] = useState<string | null>(null);
  const [meta, setMeta] = useState({ online: 0, jackpot: 199026635 });
  const [brand, setBrand] = useState(DEFAULT_BRAND);
  const [dmUnread, setDmUnread] = useState(0);
  const toastId = useRef(1);

  const navigate = useCallback((to: string) => {
    if (to === '/login') to = clubLoginRoute(routeRef.current, window.location.hostname);
    if (!window.dispatchEvent(new CustomEvent('dangg:before-navigate', { cancelable: true, detail: { to } }))) return;
    const commit = () => {
      if (window.location.hash !== '#' + to) window.history.pushState(null, '', '#' + to);
      routeRef.current = to;
      flushSync(() => setRoute(to));
      window.scrollTo(0, 0);
      window.dispatchEvent(new CustomEvent('openplayers:navigate', { detail: { to } }));
    };
    commit();
    // A short fade on the page itself. A browser view transition would lie over the new page and swallow
    // every tap until it ends. The live table owns its own motion.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce && !to.startsWith('/table')) {
      document.getElementById('root')?.animate?.([{ opacity: .3 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const next = currentRoute();
      if (next === routeRef.current) return;
      if (!window.dispatchEvent(new CustomEvent('dangg:before-navigate', { cancelable: true, detail: { to: next } }))) {
        // A same-document Back/hash transition cannot use beforeunload. Restore the
        // current route when its form guard declines to discard unsaved work.
        window.history.pushState(null, '', '#' + routeRef.current);
        return;
      }
      routeRef.current = next;
      setRoute(next);
      window.dispatchEvent(new CustomEvent('openplayers:navigate', { detail: { to: next } }));
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  // Only a bare launch may resume a Club. Refreshes and explicit links keep their destination.
  const resumeClub = useRef(!window.location.hash && window.location.pathname === '/' &&
    !window.location.search && currentRoute() === landing());
  useEffect(() => {
    if (loading || authOffline || !resumeClub.current) return;
    resumeClub.current = false;
    const club = user?.clubs?.[0];
    if (club && !guest && !window.location.hash) navigate(`/c/${club.slug}`);
  }, [loading, authOffline, user, guest, navigate]);

  const refreshUser = useCallback(async (attempts = 1, replaced = false) => {
    let lastError: any = null;
    for (let attempt = 0; attempt < Math.max(1, attempts); attempt++) {
      const initialToken = getToken();
      const hadLocalToken = Boolean(initialToken);
      try {
        if (hadLocalToken) {
          const res = await api.me();
          if (initialToken !== getToken()) return;
          if (FRAMED && !res.user.is_guest) {
            // The guest has since become an account: that session has no place inside a frame.
            setToken(null);
            setCookieSessionActive(false);
            setUser(null);
            setAuthOffline(false);
            return;
          }
          setCookieSessionActive(true);
          restoreAccountSettings(res.settings);
          setUser(res.user);
          setAuthOffline(false);
          return;
        }
        if (FRAMED || localStorage.getItem('ggpoker.guest') === '1') {
          setCookieSessionActive(false);
          setUser(null);
          setAuthOffline(false);
          return;
        }
        const session = await api.session();
        if (initialToken !== getToken()) return;
        if (session.authenticated && session.user) {
          setCookieSessionActive(true);
          markEntered();
          restoreAccountSettings(session.settings);
          setUser(session.user);
          setAuthOffline(false);
          return;
        }
        setCookieSessionActive(false);
        if (replaced) setSessionReplaced(true);
        setUser(null);
        setAuthOffline(false);
        return;
      } catch (error: any) {
        lastError = error;
        if (initialToken !== getToken()) return;
        // A rejected session is a logout; a network hiccup is not.
        if (error?.status === 401 || error?.status === 403) {
          setToken(null);
          setCookieSessionActive(false);
          if (!FRAMED && hadLocalToken && localStorage.getItem('ggpoker.guest') !== '1') {
            try {
              const fallback = await api.session();
              if (getToken()) return;
              if (fallback.authenticated && fallback.user) {
                setCookieSessionActive(true);
                markEntered();
                restoreAccountSettings(fallback.settings);
                setUser(fallback.user);
                setAuthOffline(false);
                return;
              }
            } catch { /* fall through to signed-out */ }
          }
          if (replaced && !getToken()) setSessionReplaced(true);
          setUser(null);
          setAuthOffline(false);
          return;
        }
        if (attempt < Math.max(1, attempts) - 1) {
          await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 600 : 1600));
        }
      }
    }
    // Keep the token: an installed app opening without a connection should show
    // a retry screen, not the login form.
    if (lastError) setAuthOffline(true);
  }, []);

  useEffect(() => {
    (async () => {
      // Players stay signed in: a fresh open with a saved session goes straight in, like GGPoker.
      // Cross-subdomain HttpOnly cookie sessions hydrate via GET /api/auth/session before leaving splash.
      if (!enteredThisSession() && !getToken()) {
        await refreshUser(1);
        if (hasAuthSession()) markEntered();
        else {
          setGuest(false);
          setUser(null);
        }
        setLoading(false);
        return;
      }
      await refreshUser(3);
      if (getToken()) markEntered();
      setLoading(false);
    })();
  }, [refreshUser]);

  useEffect(() => {
    const onInteraction = () => { sound.unlock(); };
    // A browser tab blocks audio until the first tap, and trying anyway downloads the whole track.
    // The desktop app and an installed app may play at once.
    if ((window as any).ggDesktop || isStandalone() || navigator.userActivation?.hasBeenActive) sound.startMusic();
    window.addEventListener('pointerdown', onInteraction);
    window.addEventListener('keydown', onInteraction);
    return () => {
      window.removeEventListener('pointerdown', onInteraction);
      window.removeEventListener('keydown', onInteraction);
    };
  }, []);

  useEffect(() => {
    sound.preload();
  }, []);

  const refreshBrand = useCallback(async () => {
    try {
      const b = await api.brand();
      setBrand({
        logo: b.logo || BRAND_LOGO,
        promo: b.promo || DEFAULT_BRAND.promo,
        intro: b.intro || DEFAULT_BRAND.intro,
        introWide: b.introWide || DEFAULT_BRAND.introWide,
        introSeconds: b.introSeconds || DEFAULT_BRAND.introSeconds,
        macApp: b.macApp || DEFAULT_BRAND.macApp,
      });
    } catch { /* keep defaults */ }
  }, []);

  useEffect(() => { refreshBrand(); }, [refreshBrand]);
  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = toastId.current++;
    setToasts((prev) => [...prev, { ...t, id }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), t.link ? LINK_TOAST_MS : TOAST_MS);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  // One "tournament started" toast per event: the stream re-announces untouched
  // seats on every reconnect.
  const announcedTournaments = useRef(new Set<string>());

  useEffect(() => {
    if (!user) { setDmUnread(0); return; }
    let stop = false;
    const poll = async () => {
      try { const r = await api.notifications(); if (!stop) setDmUnread(Number(r.unread) || 0); }
      catch (error: any) {
        if (!stop && error?.status === 401) void refreshUser();
      }
    };
    poll();
    // A suspended tab can miss the final event on its old connection.
    const recheck = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pageshow', recheck);
    const timer = window.setInterval(poll, 15000);
    const unsubscribe = subscribeNotifications(getToken, data => {
        try {
          const detail = JSON.parse(data);
          if (isTournamentStarted(detail)) {
            const onTable = currentRoute() === `/table/${encodeURIComponent(detail.tableId)}`;
            if (!onTable && !announcedTournaments.current.has(detail.id)) {
              announcedTournaments.current.add(detail.id);
              toast(tournamentStartedToast(detail));
            }
          }
          // A Daily Leaderboard prize lands in the balance: announce it and show the new total.
          if (isPrizeEvent(detail)) { toast(prizeToast(detail)); void refreshUser(); }
          if (isCampaignPrize(detail)) { toast(campaignToast(detail)); void refreshUser(); }
          api.notifications().then((r) => { if (!stop) setDmUnread(Number(r.unread) || 0); }).catch(() => {});
          window.dispatchEvent(new CustomEvent('gg:notify', { detail }));
        } catch { /* ignore */ }
    }, 5000, hasAuthSession, reason => { if (!stop) void refreshUser(1, reason === 'replaced'); });
    return () => {
      stop = true;
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pageshow', recheck);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [user?.id, toast, refreshUser]);

  useEffect(() => {
    let alive = true;
    const loadMeta = async () => {
      try {
        const r = await fetch('/api/lobby/summary', { headers: getToken() ? { authorization: `Bearer ${getToken()}` } : {} });
        if (!r.ok) return;
        const d = await r.json();
        if (alive) {
          setMeta({ online: d.online, jackpot: d.jackpot });
          setDemoAccount(!!d.demoAccount);
        }
      } catch { /* ignore */ }
    };
    loadMeta();
    const t = window.setInterval(loadMeta, 20000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);

  const enterGuest = useCallback(async () => {
    markEntered();
    try {
      // A throwaway play-money account, so a guest can sit down like everyone else.
      const res = await api.guest();
      setToken(res.token);
      setCookieSessionActive(true);
      localStorage.removeItem('ggpoker.guest');
      setGuest(false);
      setUser(res.user);
      return true;
    } catch (error) {
      // Server refused (rate limit or offline): browse the lobby read-only instead.
      console.warn('Guest account unavailable, browsing only', error);
      localStorage.setItem('ggpoker.guest', '1');
      setGuest(true);
      toast({ kind: 'info', title: 'Browsing only', body: 'We couldn’t start a Play Money guest session. You can watch tournaments. To register, log in or try guest entry again later.' });
      return false;
    }
  }, [toast]);

  // Sign-up already sent the player to their page; the install step only covers it. Closing the
  // step reveals that page (or one they opened since). Only the sign-in screen goes to the landing.
  const leaveInstall = useCallback(() => {
    setInstallGate(false);
    if (currentRoute().split('?')[0] === '/login') navigate(landing());
  }, [navigate]);

  const finishInstall = useCallback(() => {
    completeInstall();
    leaveInstall();
  }, [leaveInstall]);

  const dismissInstall = useCallback(() => {
    skipInstall();
    leaveInstall();
  }, [leaveInstall]);

  const dismissFirstLaunch = useCallback(() => {
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    setFirstLaunch(false);
  }, []);

  // `appinstalled` (Android) or launching from the home-screen icon closes the
  // gate even if it was triggered outside this screen.
  useEffect(() => {
    if (!installGate) return;
    return subscribeInstall(() => {
      if (isStandalone() || !installPending()) setInstallGate(false);
    });
  }, [installGate]);

  /** Take over a session the server just opened, from a sign-in or a password reset. */
  const acceptSession = useCallback((res: { token: string; user: User }) => {
    if (FRAMED) return;
    const explicitRoute = resolveEntryRoute(window.location.hash, window.location.pathname, window.location.search, '/');
    markEntered();
    setToken(res.token);
    setCookieSessionActive(true);
    localStorage.removeItem('ggpoker.guest');
    setGuest(false);
    setUser(res.user);
    // The account's saved settings follow the player to this device (newer copy wins).
    api.me().then((me) => restoreAccountSettings(me.settings))
      .catch((error) => console.warn('Could not load account settings', error));
    navigate(signInDestination(explicitRoute, res.user, landing()));
  }, [navigate]);

  const login = useCallback(async (loginId: string, pw: string) => { acceptSession(await api.login(loginId, pw)); }, [acceptSession]);

  const [signupCode, setSignupCode] = useState<string | null>('');
  const dismissSignupCode = useCallback(() => setSignupCode(''), []);
  const register = useCallback(async (data: { login: string; nick: string; password: string; email?: string }) => {
    const returnTo = marketplaceAuthDestination(currentRoute());
    const res = await api.register({ ...data, keepGuest: Boolean(user?.is_guest) });
    markEntered();
    setToken(res.token);
    // Now is when the password is known and the player is here. Without a code the account still works, and one
    // can be made later in Account security.
    try { setSignupCode((await api.createRecoveryCode(data.password)).code); }
    catch { setSignupCode(null); }
    setCookieSessionActive(true);
    localStorage.removeItem('ggpoker.guest');
    setGuest(false);
    setUser(res.user);
    // A brand-new phone account goes straight to the install step; desktop
    // sign-ups continue into the lobby as before.
    if (isPhone() && !isStandalone()) {
      markInstallPending();
      setInstallGate(true);
    }
    if (returnTo) navigate(returnTo);
    else navigate(landing());
    return res.keptGuest === true;
  }, [navigate, user?.is_guest]);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* ignore */ }
    clearEntered();
    setToken(null);
    setCookieSessionActive(false);
    localStorage.removeItem('ggpoker.guest');
    setGuest(false);
    setUser(null);
    setSignupCode('');
    setAuthOffline(false);
    navigate('/');
  }, [navigate]);

  // The animations setting covers the whole app, not just the table.
  useLayoutEffect(() => { applyMotionPref(animations); }, [animations]);

  // Settings applied in another window, or restored from the account, update this one live.
  useEffect(() => subscribePrefs(['ggpoker.sound', 'ggpoker.animations'], () => {
    setSoundOn(sound.enabled);
    setAnimations(localStorage.getItem('ggpoker.animations') !== '0');
  }), []);

  const toggleSound = useCallback(() => {
    const next = !sound.enabled;
    sound.setEnabled(next);
    setSoundOn(next);
    localStorage.setItem('ggpoker.sound', next ? '1' : '0');
  }, []);

  const value = useMemo<AppState>(() => ({
    sessionReplaced, dismissReplacement: () => setSessionReplaced(false),
    user, guest, enterGuest, loading, route, navigate, login, acceptSession, signupCode, dismissSignupCode, register, logout, refreshUser, setUser,
    toasts, toast, dismissToast, soundOn, toggleSound, animations,
    setAnimations: (v: boolean) => { setAnimations(v); localStorage.setItem('ggpoker.animations', v ? '1' : '0'); },
    openingTable, setOpeningTable, meta, demoAccount, brand, refreshBrand, splashDone, dmUnread,
    installGate, finishInstall, dismissInstall, authOffline, firstLaunch, dismissFirstLaunch,
  }), [sessionReplaced, user, guest, enterGuest, loading, route, navigate, login, acceptSession, signupCode, dismissSignupCode, register, logout, refreshUser, toasts, toast, dismissToast, soundOn, toggleSound, animations, openingTable, meta, demoAccount, brand, refreshBrand, splashDone, dmUnread, installGate, finishInstall, dismissInstall, authOffline, firstLaunch, dismissFirstLaunch]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}
