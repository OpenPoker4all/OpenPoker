import { BrowserSurface } from '../components/BrowserSurface';
import { FRAMED, accountTabUrl } from '../lib/framed';
import { LockedAccount } from '../components/LockedAccount';
import { api, type AccountLock } from '../lib/api';
import { RecoverAccount } from '../components/RecoverAccount';
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { useI18n } from '../lib/i18n';
import { APP_BUILD, APP_VERSION, buildLabel } from '../lib/version';
import { ensureCurrentVersion } from '../lib/versionCheck';
import { useIsPhone } from '../lib/useIsPhone';
import { LoginHero } from '../components/login/LoginHero';
import { isTableDestination, marketplaceAuthDestination, signInJoinsClub } from '../lib/entryRoute';
import { accountIdentity } from '../lib/accountHub';
import { MIN_PASSWORD_LENGTH, signupNames } from '../lib/signupNames';
import { landingRoute } from '../lib/phoneNav';
import { appOfferCaption, detectPlatform, isStandalone, onMacBrowser } from '../lib/install';
import { InstallApp } from './InstallApp';
import { CreatorCredit } from '../components/brand/CreatorCredit';

const PhoneIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.6" /><path d="M10.5 5.3h3" /><path d="M12 12.2v4.6m0 0-2-2m2 2 2-2" />
  </svg>
);

const LaptopIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4.5" y="4.5" width="15" height="10.5" rx="1.8" /><path d="M2.5 18.5h19" /><path d="M12 7.2v4.6m0 0-2-2m2 2 2-2" />
  </svg>
);

const UserIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <circle cx="12" cy="8" r="3.6" /><path d="M4.5 20c.7-3.6 3.8-5.6 7.5-5.6s6.8 2 7.5 5.6" />
  </svg>
);
const LockIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <rect x="4.5" y="10" width="15" height="10" rx="2.2" /><path d="M8 10V7.5a4 4 0 0 1 8 0V10" />
  </svg>
);
const MailIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" /><path d="m4.5 7 7.5 6 7.5-6" />
  </svg>
);
const EyeIcon = ({ off }: { off?: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <path d="M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6Z" />
    <circle cx="12" cy="12" r="2.8" />
    {off && <path d="M4 4 20 20" />}
  </svg>
);
const HelpIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <circle cx="12" cy="12" r="9" /><path d="M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.3" /><circle cx="12" cy="17.2" r=".7" fill="currentColor" stroke="none" />
  </svg>
);
const GlobeIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.6 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.6-3.8-9S9.5 5.5 12 3Z" />
  </svg>
);

export function Login() {
  const { login, register, navigate, toast, brand, demoAccount, enterGuest, route, user } = useApp();
  // A guest already has an account to go back to: entering again would swap it for an empty one.
  const isGuest = Boolean(user?.is_guest);
  const guestLabel = isGuest ? 'Continue as guest' : 'Play as guest';
  const { lang, setLang, languages } = useI18n();
  const requestedForm = !FRAMED && route.startsWith('/login?') ? new URLSearchParams(route.split('?')[1]).get('form') : null;
  const directForm = requestedForm === 'login' || requestedForm === 'register' ? requestedForm : null;
  const [mode, setMode] = useState<'login' | 'register'>(directForm ?? 'login');
  // Phones open on a splash (logo, Join, Log in); the form shows after a choice.
  const isPhone = useIsPhone();
  const playAsGuest = async () => {
    const target = marketplaceAuthDestination(route);
    const entered = isGuest || await enterGuest();
    // A table needs an account even to watch, so a visitor who can only browse goes to the lobby.
    const reachable = entered || !isTableDestination(target) ? target : null;
    navigate(reachable ?? landingRoute(isPhone, route));
  };
  const [phoneForm, setPhoneForm] = useState(false);
  // "Get the app" opens the install screen over the splash; hidden when already running as the app.
  const [showInstall, setShowInstall] = useState(false);
  const macApp = onMacBrowser() ? brand.macApp : '';
  const appCaption = appOfferCaption(detectPlatform(), isStandalone());
  const [loginId, setLoginId] = useState(() => {
    try { return localStorage.getItem('ggpoker.rememberLogin') || ''; } catch { return ''; }
  });
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [nameChecked, setNameChecked] = useState(false);
  const [email, setEmail] = useState('');
  const [remember, setRemember] = useState(() => {
    try { return localStorage.getItem('ggpoker.remember') !== '0'; } catch { return true; }
  });
  const [returning] = useState(() => loginId !== '');
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState('');
  const [lock, setLock] = useState<AccountLock | null>(null);
  const [busy, setBusy] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [legal, setLegal] = useState<null | 'terms' | 'privacy'>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { setErr(''); }, [mode]);
  // The phone keyboard and a long form can hide the message; without it the button seems to do nothing.
  useEffect(() => { if (err) errorRef.current?.scrollIntoView({ block: 'center' }); }, [err]);
  useEffect(() => {
    if (!langOpen) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.login2-lang-wrap')) setLangOpen(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [langOpen]);

  const saveLoginId = (id: string) => {
    try {
      if (remember) {
        localStorage.setItem('ggpoker.remember', '1');
        localStorage.setItem('ggpoker.rememberLogin', id);
      } else {
        localStorage.setItem('ggpoker.remember', '0');
        localStorage.removeItem('ggpoker.rememberLogin');
      }
    } catch { /* private mode */ }
  };

  const doLogin = async () => {
    if (busy) return;
    const id = (mode === 'register' ? nickname : loginId).trim();
    const pw = password;
    setErr('');
    if (!id || !pw) { setErr('Enter your account ID and password.'); return; }
    const names = mode === 'register' ? signupNames(id) : null;
    if (mode === 'register' && !names) { setErr('Use 3 to 20 letters (A–Z), digits or spaces. Dots, dashes and underscores work too.'); return; }
    if (names && pw.length < MIN_PASSWORD_LENGTH) { setErr('Password must be at least 6 characters'); return; }
    setBusy(true);
    try {
      const current = await ensureCurrentVersion();
      if (!current) return; // the page is being replaced
      if (!names) {
        await login(id, pw);
        saveLoginId(id);
        sound.play('coin');
        toast({ kind: 'success', title: 'Welcome back', body: 'Good luck at the tables!' });
      } else {
        const kept = await register({ ...names, password: pw, email: emailEnabled ? email : '' });
        saveLoginId(id);
        sound.play('coin');
        toast(kept
          ? { kind: 'reward', title: 'Account created', body: 'Your chips, tickets and progress came with you.' }
          : { kind: 'reward', title: 'Welcome bonus credited', body: 'Your play balance is ready.' });
      }
    } catch (e: any) {
      if (e.lock) setLock(e.lock);
      else setErr(e.message || 'Something went wrong');
      sound.play('fold', { volume: .4 });
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void doLogin();
  };

  const seed = () => {
    setLoginId('DansiDanutz');
    setPassword('ggpoker');
    setMode('login');
    cardRef.current?.querySelector<HTMLInputElement>('#login-id')?.focus();
  };
  const switchMode = (next: 'login' | 'register') => {
    if (next === mode) return;
    setMode(next);
    setNickname('');
    setNameChecked(false);
    setPassword('');
    setShowPw(false);
    setErr('');
  };
  const registering = mode === 'register';
  useEffect(() => {
    if (!registering) return;
    let active = true;
    void api.emailReset().then(({ enabled }) => { if (active) setEmailEnabled(enabled); }).catch(() => {});
    return () => { active = false; };
  }, [registering]);
  const invalidName = registering && nameChecked && !!nickname && !signupNames(nickname);
  const openHelp = () => { setHelpOpen(true); sound.play('click', { volume: .4 }); };

  useEffect(() => {
    if (!directForm) return;
    switchMode(directForm);
    cardRef.current?.querySelector<HTMLInputElement>('#login-id')?.focus();
  }, [directForm]);
  const joiningClub = signInJoinsClub(route);
  const splash = isPhone && !phoneForm && !directForm && !joiningClub;
  // Nobody has logged in on this device and no link asks for an account: "Welcome back" would greet a stranger.
  const newcomer = !splash && !isPhone && !registering && !directForm && !signInJoinsClub(route) && !returning;
  const openPhoneForm = (next: 'login' | 'register') => { switchMode(next); setPhoneForm(true); sound.play('click', { volume: .4 }); };

  // Inside another website a visitor plays as a guest; accounts open in a tab of their own.
  const accountTab = (form: 'login' | 'register', className: string) => (
    <a className={className} href={accountTabUrl(window.location.origin, route, form)} target="_blank" rel="noopener noreferrer">{form === 'login' ? 'Log in' : 'Create account'}</a>
  );

  if (showInstall) return <InstallApp onClose={() => setShowInstall(false)} />;

  return (
    <div className={'login2' + (splash ? ' login2-splash' : ' login2-form')}>
      <h1 className="login2-sr">Play free poker, explore clubs and discover plugins.</h1>

      <header className="login2-top">
        <img className="login2-logo" src={brand.logo} alt="OpenPlayers" />
        <div className="login2-top-actions">
          {!FRAMED && <button type="button" onClick={openHelp}><HelpIcon />Help</button>}
          <div className="login2-lang-wrap">
            <button type="button" onClick={(e) => { e.stopPropagation(); setLangOpen((v) => !v); }} aria-haspopup="listbox" aria-expanded={langOpen}>
              <GlobeIcon />{lang.toUpperCase()}
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
            </button>
            {langOpen && (
              <div className="login2-lang" role="listbox" aria-label="Language">
                {languages.map((l) => (
                  <button key={l.code} role="option" aria-selected={l.code === lang} className={l.code === lang ? 'on' : ''} onClick={() => { setLang(l.code); setLangOpen(false); sound.play('click', { volume: .4 }); }}>
                    {l.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      {splash ? (<>
        <LoginHero variant="splash" />
        <div className="login2-splash-body">
          <img className="login2-splash-logo" src={brand.logo} alt="OpenPlayers" />
          <p className="login2-splash-tag">Free poker · No signup needed</p>
          <div className="login2-splash-actions">
            <button type="button" className="login2-splash-guest" onClick={playAsGuest}><BrowserSurface />{guestLabel}</button>
            {FRAMED ? <>
              {accountTab('login', 'login2-splash-login')}
              {accountTab('register', 'login2-splash-join')}
            </> : <>
              <button type="button" className="login2-splash-login" onClick={() => openPhoneForm('login')}>Log in</button>
              <button type="button" className="login2-splash-join" onClick={() => openPhoneForm('register')}>Create account</button>
            </>}
          </div>
          <NetworkLinks />
          {!FRAMED && appCaption && (
            <button type="button" className="login2-splash-app" onClick={() => setShowInstall(true)}>
              <PhoneIcon />
              <span><b>Get the app</b><small>{appCaption}</small></span>
            </button>
          )}
          <CreatorCredit className="login2-splash-credit" withNews />
          <p className="login2-splash-legal">18+ · Demo balances and organizer Cash Chips are separate</p>
        </div>
      </>) : <>
      <LoginHero />


      <div className="login2-side">
        <div className={'login2-card' + (registering ? ' login2-register' : '') + (newcomer || FRAMED ? ' login2-newcomer' : '')} ref={cardRef}>
          {FRAMED ? <>
            <div className="login2-head"><h2>Play now</h2><p>Play free as a guest or log in to join a club.</p></div>
            <button type="button" className="login2-guest login2-guest-lead" onClick={playAsGuest}><BrowserSurface />{guestLabel}</button>
            <div className="login2-sep"><span>or</span></div>
            {accountTab('login', 'login2-guest login2-account-tab')}
            {accountTab('register', 'login2-guest login2-account-tab')}
          </> : <>
          <div className="login2-tabs" role="tablist" aria-label="Account access">
            <button role="tab" aria-selected={!registering} className={!registering ? 'on' : ''} onClick={() => switchMode('login')}>Log in</button>
            <button role="tab" aria-selected={registering} className={registering ? 'on' : ''} onClick={() => switchMode('register')}>Create account</button>
          </div>

          <div className="login2-head">
            <h2>{registering ? 'Create your account' : newcomer ? 'Play now' : 'Welcome back'}</h2>
            <p>{joiningClub ? 'Return to the club to choose how to join. No request has been sent.' : registering && isGuest ? accountIdentity(user).upgradeCopy : registering ? 'Start with free demo games. Organizer services are separate.' : 'Play free as a guest or log in to join a club.'}</p>
            {joiningClub && registering && isGuest && <p>Keep your guest chips and progress.</p>}
          </div>

          {newcomer && <>
            <button type="button" className="login2-guest login2-guest-lead" onClick={playAsGuest}><BrowserSurface />{guestLabel}</button>
            <div className="login2-sep"><span>or</span></div>
          </>}

          <form onSubmit={submit}>
            <div className="login2-field">
              <label htmlFor="login-id">{registering ? 'Nickname' : 'Account ID or nickname'}</label>
              <div className="login2-input">
                <UserIcon />
                <input key={mode} id="login-id" aria-invalid={invalidName} onBlur={() => registering && setNameChecked(true)} value={registering ? nickname : loginId}
                  onChange={(e) => (registering ? setNickname : setLoginId)(e.target.value)}
                  autoFocus autoComplete={registering ? 'nickname' : 'username'} autoCapitalize="none" placeholder={registering ? 'Pick a nickname' : 'Your OpenPlayers.Live ID'} aria-describedby={registering ? 'signup-name-rule' : undefined} required />
              </div>
              {registering && <p className="login2-rule" id="signup-name-rule"><span>Shown at the tables. You also log in with it.</span>{' '}<span>Use 3 to 20 letters (A–Z), digits or spaces. Dots, dashes and underscores work too.</span></p>}
            </div>

            <div className="login2-field">
              <label htmlFor="login-password">Password</label>
              <div className="login2-input">
                <LockIcon />
                <input
                  key={mode}
                  id="login-password"
                  aria-label="Password"
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={registering ? 'new-password' : 'current-password'}
                  placeholder="••••••••"
                  aria-describedby={registering ? 'signup-password-rule' : undefined}
                  required
                />
                <button type="button" className="login2-eye" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw((v) => !v)}>
                  <EyeIcon off={showPw} />
                </button>
              </div>
              {registering && <p className="login2-rule" id="signup-password-rule">At least 6 characters</p>}
            </div>

            {registering && emailEnabled && (
              <div className="login2-field">
                <label htmlFor="login-email">Email <span className="login2-hint">optional</span></label>
                <div className="login2-input">
                  <MailIcon />
                  <input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />
                </div>
              </div>
            )}

            {!registering && (
              <div className="login2-row">
                <label className="login2-remember" title="Keeps your account ID on this device">
                  <input type="checkbox" aria-label="Remember account ID" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  <span className="login2-check" aria-hidden="true" />
                  Remember account ID
                </label>
                <button type="button" className="login2-forgot" onClick={() => setHelpOpen(true)}>Forgot password?</button>
              </div>
            )}

            {/* Beside the button that was pressed: above the form it is off a phone's screen. */}
            {err && <div className="login2-error" role="alert" ref={errorRef}>{err}</div>}
            <button className="login2-cta" disabled={busy}>
              <BrowserSurface />
              {busy ? 'Please wait…' : registering ? (joiningClub ? 'Create account & return to club' : 'Create account & play') : 'Log in'}
              {!busy && <span aria-hidden="true">→</span>}
            </button>
          </form>

          {!newcomer && <>
            <div className="login2-sep"><span>or</span></div>
            <button type="button" className="login2-guest" onClick={joiningClub ? () => navigate(marketplaceAuthDestination(route) ?? '/') : playAsGuest}>{joiningClub ? 'Back to club' : guestLabel}</button>
          </>}

          {demoAccount && (
            <button type="button" className="login2-demo" onClick={seed}>Use demo account (DansiDanutz)</button>
          )}
          </>}

          {macApp && (
            <a className="login2-mac-app" href={macApp}>
              <LaptopIcon />
              <span><b>Get the app</b><small>macOS 13+</small></span>
            </a>
          )}

          <CreatorCredit className="login2-card-credit" withNews />
          <p className="login2-foot-note">18+ only. Demo balances have no cash value. Organizer games have separate balances and terms.</p>
          <p className="login2-version">v{APP_VERSION} · build {buildLabel(APP_BUILD)}</p>
        </div>
      </div>
      </>}

      <footer className="login2-foot">
        {!splash && <NetworkLinks />}
        <a href={__APP_SOURCE_URL__} target="_blank" rel="noopener noreferrer">Source code</a>
        <a href="/legal/LICENSE" target="_blank" rel="noopener noreferrer">AGPLv3 license</a>
        <button type="button" onClick={() => setLegal('terms')}>Terms</button>
        <span className="divider" aria-hidden="true">|</span>
        <button type="button" onClick={() => setLegal('privacy')}>Privacy</button>
      </footer>

      {lock && <LockedAccount lock={lock} onClose={() => setLock(null)} />}
      {helpOpen && <RecoverAccount loginId={loginId} onClose={() => setHelpOpen(false)} />}

      {legal && (
        <div className="login2-modal" role="dialog" aria-modal="true" aria-label={legal === 'terms' ? 'Terms' : 'Privacy'} onClick={() => setLegal(null)} onKeyDown={(e) => { if (e.key === 'Escape') setLegal(null); }}>
          <div className="login2-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>{legal === 'terms' ? 'Terms of play' : 'Privacy'}</h3>
            {legal === 'terms' ? (
              <>
                <p>Free demo balances have no cash value and cannot be converted into organizer Cash Chips. Paid platform services, when enabled, use separate service credits and explicitly renewed memberships.</p>
                <p>Organizer Cash Chips work only in that organizer's games and tickets. They have no cash value. Organizers may not sell them, lend them for money, buy them back or pay prizes for them, here or anywhere else. A club that breaks this rule can be closed.</p>
                <p>NervixPay service-credit funding is manually verified before crediting your account. Keep your order receipt and contact Support about missing credits, incorrect payments or refund requests. Funding does not automatically activate or renew a membership.</p>
                <p>You must be 18 or older to play. The casino games are for adults and use the same play money.</p>
                <p>Play is for entertainment. Abuse, collusion or automated play can end a session. Play responsibly.</p>
              </>
            ) : (
              <>
                <p>We store your nickname, login, hashed password, game history and device preferences to run the game and keep your session secure. Where email recovery is enabled, a mail service sends verification and password reset links to your email address.</p>
                <p>For paid services we store account-linked credit amounts, provider receipt references and billing history. Organizer chip transfers, tickets and earlier buyback records are retained for reconciliation. A NervixPay checkout receives the account reference shown before you open it; any receipt details you enter there are processed by NervixPay. We do not request your wallet private keys.</p>
                <p>Contact Support about your data or deletion requests. Financial and reconciliation records may need to remain available after account closure.</p>
              </>
            )}
            <button type="button" autoFocus className="login2-modal-close" onClick={() => setLegal(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NetworkLinks() {
  return (
    <nav className="network-links" aria-label="Explore OpenPlayers">
      <a href="#/organizers">Organizers</a>
      <a href="#/creators">Creators</a>
      <a href="#/marketplace">Marketplace</a>
    </nav>
  );
}
