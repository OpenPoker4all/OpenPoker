import { organizersApi, type ClubOrder } from '../lib/organizers-api';
import { RecoveryCodePanel } from '../components/RecoveryCode';
import { ClubCoupons, credits } from '../components/ClubCoupons';
import { playMoney } from '../lib/tournamentMoney';
import { appLocale } from '../lib/appLocale';
import React, { useCallback, useEffect, useReducer, useState } from 'react';
import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS, HOTKEY_GROUPS, HOTKEY_GROUPS_KEY, HOTKEYS_KEY, assignHotkey, comboFromEvent, hotkeyCaption, readHotkeyPrefs, readHotkeys, type HotkeyAction, type HotkeyGroupSwitches, type HotkeyMap } from '../lib/hotkeys';
import { CHANNEL_PREVIEW, CHANNEL_VOLUMES_KEY, withChannelVolume, type Channel, type ChannelVolumes } from '../lib/soundMix';
import { EMPTY_DRAFT, draftReducer, isDirty, pendingWrites, type SettingsValues } from '../lib/settingsDraft';
import { readSetting, saveSettings } from '../lib/settingsStore';
import { TABLE_THEMES } from '../lib/tableLook';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { PageShell, SubNav } from '../components/PageShell';
import { Avatar } from '../components/Avatar';
import { useI18n } from '../lib/i18n';
import { CARD_BACKS, DEFAULT_BETS, NORMAL_CHOICES, OPENING_CHOICES, betLabel, readBetPrefs, readBettingOptions, readSqueeze, readCardBack, readStackMode, readShowChatBubbles, readShowReactions, CHAT_BUBBLES_KEY, REACTIONS_KEY, type BetPrefs, type BettingOptions, type StackMode } from '../lib/tablePrefs';
import { TB_CARD_SECONDS, TB_CARDS_PER_ACTION, TB_MAX_CARDS, TB_REFILL_HANDS, TB_START_CARDS } from '../game/timeBankRules';
import { PROMO_ART } from '../lib/promoArt';
import './promo-detail.css';

const PROMO_STEPS = [
  { title: 'Opt in', body: 'One tap here enters you. There is nothing to pay.' },
  { title: 'Play qualifying games', body: 'Entries, rewards and leaderboard points build up as you play.' },
  { title: 'Collect', body: 'Prizes are play money and are credited to you straight away.' },
];

/** A promotion's details: its art as a header, how it works in three steps, and Opt in. */
function PromoDetail({ promo, onClose, onOptIn }: { promo: any; onClose: () => void; onOptIn: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="promo-detail-backdrop" onClick={onClose}>
      <section className="promo-detail" role="dialog" aria-modal="true" aria-labelledby="promo-detail-title" onClick={(e) => e.stopPropagation()}>
        <header className="promo-detail-art">
          <img src={promo.img} alt="" onError={(e) => { (e.target as HTMLImageElement).src = '/assets/chrome/promo.png'; }} />
          <div className="promo-detail-titles">
            <span className="promo-detail-tag">{promo.tag}</span>
            <h3 id="promo-detail-title">{promo.title}</h3>
            <p>{promo.sub}</p>
          </div>
          <button type="button" className="promo-detail-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="promo-detail-body">
          <p className="promo-detail-live"><i aria-hidden="true" />Running now</p>
          <ol className="promo-detail-steps">
            {PROMO_STEPS.map((step, i) => (
              <li key={step.title}><b>{i + 1}</b><div><strong>{step.title}</strong><span>{step.body}</span></div></li>
            ))}
          </ol>
          <div className="promo-detail-actions">
            <button type="button" className="promo-detail-later" onClick={onClose}>Not now</button>
            <button type="button" className="promo-detail-optin" onClick={onOptIn}>Opt in</button>
          </div>
        </div>
      </section>
    </div>
  );
}

export function Promotions() {
  const { toast, navigate, user, route } = useApp();
  const receiptId = new URLSearchParams(route.split('?')[1]).get('receipt');
  const [receipt, setReceipt] = useState<ClubOrder | null>(null);
  useEffect(() => {
    let current = true;
    setReceipt(null);
    if (user && receiptId && /^[a-f0-9-]{36}$/.test(receiptId)) {
      void organizersApi.order(receiptId).then(({ order }) => {
        if (current && order.status === 'settled' && order.couponCode) setReceipt(order);
      }).catch(() => { /* Keep the ordinary coupon list available. */ });
    }
    return () => { current = false; };
  }, [receiptId, user?.id]);
  const [banners, setBanners] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [category, setCategory] = useState('All');

  useEffect(() => {
    fetch('/api/lobby').then((r) => r.json()).then((d) => setBanners(d.banners || [])).catch(() => {});
  }, []);

  const promos = [
    { title: 'Daily Chip Flipout', sub: '#ThanksOpenPlayers · every day', img: PROMO_ART.flipout, tag: 'All-in' },
    { title: 'Prize Wheel', sub: 'View the play-chip prize wheel', img: PROMO_ART.wheel, tag: 'Rewards', link: '/rewards' },
    { title: 'Player Care', sub: 'Daily play-chip bonus and bad beat jackpot rules', img: PROMO_ART.care, tag: 'Play chips', link: '/ggcare' },
    { title: 'OpenPlayers Rewards', sub: 'Collect gems, climb the reef', img: PROMO_ART.ocean, tag: 'Rewards', link: '/ocean' },
    { title: 'Battle Royale', sub: 'Bounty tournaments with hidden prizes', img: PROMO_ART.battle, tag: 'Tournament' },
    { title: 'Welcome Bonus', sub: 'New player welcome package', img: PROMO_ART.welcome, tag: 'Bonus' },
    { title: 'Daily Freebie', sub: 'A free gift every day', img: PROMO_ART.freebie, tag: 'Gift' },
    { title: 'Jackpot SNG Leaderboard', sub: 'Weekly SNG race', img: PROMO_ART.leaderboard, tag: 'Leaderboard' },
    { title: 'Fast Fold Leaderboard', sub: 'Fast-fold race', img: PROMO_ART.fastfold, tag: 'Leaderboard' },
    { title: 'Short Deck Leaderboard', sub: 'Six-plus race', img: PROMO_ART.leaderboard, tag: 'Leaderboard' },
  ];

  const categories = ['All', ...Array.from(new Set(promos.map((p) => p.tag)))];
  const shown = category === 'All' ? promos : promos.filter((p) => p.tag === category);
  // Desktop grid is three columns; the headline card takes four cells. A short last row is filled by
  // widening its last card (span 2 or 3), so the grid never ends on a lone card.
  const hero = category === 'All' && shown.length > 0;
  const leftover = ((hero ? 4 : 0) + shown.length - (hero ? 1 : 0)) % 3;
  const lastSpan = leftover === 1 ? ' promo-span3' : leftover === 2 ? ' promo-span2' : '';
  if (receipt && receipt.id === receiptId) return (
    <PageShell activeTop="poker">
      <div className="page coupon-receipt">
        <div className="coupon-confirmed" role="status">
          <span aria-hidden="true">✓</span>
          <h1>Payment confirmed</h1>
          <p>${(receipt.amountCents / 100).toFixed(2)} Club entry · Coupon worth {credits(receipt.couponCents ?? 0)}</p>
        </div>
        <ClubCoupons key={user?.id} highlight={receipt.couponCode} />
        <button className="coupon-return" onClick={() => navigate('/organizers?club=' + receipt.organizerId)}>Open my Club →</button>
        <button className="coupon-all" onClick={() => navigate('/promotions')}>All promotions</button>
      </div>
    </PageShell>
  );
  const open = (p: any) => { if (p.link) navigate(p.link); else setDetail(p); };

  return (
    <PageShell activeTop="poker">
      <div className="page promo-page">
        <header className="promo-head">
          <div>
            <h1 className="page-title">Promotions</h1>
            <p className="page-sub">All running offers, missions and giveaways <span className="promo-count">{promos.length} running</span></p>
          </div>
          <div className="promo-cats" role="tablist" aria-label="Promotion types">
            {categories.map((c) => (
              <button key={c} type="button" role="tab" aria-selected={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        </header>
        <ClubCoupons key={user?.id} />
        <div className="promo-grid">
          {shown.map((p, i) => (
            <div
              key={p.title}
              role="button"
              tabIndex={0}
              className={'promo-card' + (i === 0 && hero ? ' promo-hero' : i === shown.length - 1 ? lastSpan : '')}
              onClick={() => open(p)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(p); } }}
            >
              <img src={p.img} alt="" onError={(e) => { (e.target as HTMLImageElement).src = '/assets/chrome/promo.png'; }} />
              <div className="overlay">
                <span className="tag gtd" style={{ alignSelf: 'flex-start', marginBottom: 4 }}>{p.tag}</span>
                <h3>{p.title}</h3>
                <p>{p.sub}</p>
                <span className="promo-cta" aria-hidden="true">{(p as any).link ? 'Open' : 'Details'}</span>
              </div>
            </div>
          ))}
        </div>
        {detail && <PromoDetail promo={detail} onClose={() => setDetail(null)} onOptIn={() => { setDetail(null); toast({ kind: 'reward', title: 'Opted in', body: detail.title }); }} />}
      </div>
    </PageShell>
  );
}

const LANGS = ['English', 'Romanian', 'German', 'French', 'Spanish', 'Portuguese', 'Russian', 'Ukrainian', 'Polish', 'Turkish', 'Japanese', 'Korean', 'Chinese (Simplified)', 'Chinese (Traditional)', 'Thai', 'Vietnamese', 'Indonesian', 'Hindi', 'Arabic', 'Hebrew'];
const THEMES = TABLE_THEMES;

export function PlayLimits() {
  return (
    <section className="card">
      <div className="panel-title">Play limits and breaks</div>
      <p>Account breaks, self-exclusion, personal loss limits and session reminders are not available here.</p>
      <p>The Cashier shows how much free Play Money you can add today. That top-up cap does not limit play or losses.</p>
    </section>
  );
}

const SETTINGS_TABS = [{ key: 'general', label: 'General' }, { key: 'sound', label: 'Sound' }, { key: 'table', label: 'Table & cards' }, { key: 'betting', label: 'Betting' }, { key: 'account', label: 'Account' }, { key: 'responsible', label: 'Responsible gaming' }];
/** Reference settings pages: each jumps to its section inside the parent group. */
const SETTINGS_PAGES = [
  { key: 'betting', label: 'Betting options', tab: 'betting', anchor: null },
  { key: 'buyin', label: 'Buy-in settings', tab: 'general', anchor: 'buyin' },
  { key: 'squeeze', label: 'Card Squeeze', tab: 'table', anchor: 'squeeze' },
  { key: 'chipshuffle', label: 'Chip Shuffle', tab: 'table', anchor: 'chipshuffle' },
  { key: 'devices', label: 'Device access', tab: 'account', anchor: 'devices' },
  { key: 'hotkey', label: 'Hotkey', tab: 'table', anchor: 'hotkey' },
  { key: 'language', label: 'Language', tab: 'general', anchor: 'language' },
  { key: 'smartfocus', label: 'Smart Focus', tab: 'table', anchor: 'smartfocus' },
  { key: 'sound', label: 'Sound', tab: 'sound', anchor: null },
  { key: 'chipdisplay', label: 'Switch Chip Display', tab: 'table', anchor: 'chipdisplay' },
  { key: 'theme', label: 'Table Theme', tab: 'table', anchor: 'theme' },
  { key: 'timebank', label: 'Time Bank Card', tab: 'table', anchor: 'timebank' },
  { key: 'responsible', label: 'Responsible gaming', tab: 'responsible', anchor: null },
];
const SOUND_CHANNELS: ReadonlyArray<readonly [Channel, string]> = [['sfx', 'Card & chip sounds'], ['voice', 'Action voices'], ['alerts', 'Notification alerts'], ['music', 'Lobby music'], ['ambience', 'Table ambience']];

/**
 * Settings dialog: every edit is staged in a draft. Apply/OK saves it (this device, open table
 * windows and the account); Cancel/Escape throws it away and the form re-reads the saved values.
 */
export function Settings() {
  const { toast, navigate } = useApp();
  const [tab, setTab] = useState(() => {
    const wanted = sessionStorage.getItem('ggpoker.settingsTab');
    sessionStorage.removeItem('ggpoker.settingsTab');
    return wanted && SETTINGS_TABS.some((t) => t.key === wanted) ? wanted : 'general';
  });
  const [draftState, dispatch] = useReducer(draftReducer, EMPTY_DRAFT);
  const [formKey, setFormKey] = useState(0);
  const [page, setPage] = useState(() => tab === 'general' ? 'language' :
    SETTINGS_PAGES.find(section => section.tab === tab)?.key || 'language');
  const dirty = isDirty(draftState.draft, readSetting);
  const stage = useCallback((key: string, value: string | null) => dispatch({ type: 'stage', key, value }), []);

  const cancel = useCallback(() => {
    sound.stopPreview();
    dispatch({ type: 'cancel' });
    setFormKey((k) => k + 1); // remount the form so every control shows the saved value again
  }, []);

  const apply = async (close: boolean) => {
    sound.stopPreview();
    const writes = pendingWrites(draftState.draft, readSetting);
    dispatch({ type: 'apply' });
    if (Object.keys(writes).length) {
      // saveSettings notifies the sound engine, i18n and the app store, which re-read their values.
      try {
        await saveSettings(writes);
        toast({ kind: 'success', title: 'Settings saved' });
      } catch (e: any) {
        toast({ kind: 'error', title: 'Saved on this device only', body: e?.message || 'Your account copy could not be updated.' });
      }
    }
    if (close) navigate('/');
  };

  // Escape discards the draft (key capture handles its own Escape first, in the capture phase).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && dirty && !e.defaultPrevented) { e.preventDefault(); cancel(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dirty, cancel]);
  useEffect(() => () => sound.stopPreview(), []);
  // Granular pages scroll their section into view inside the parent group.
  useEffect(() => {
    const p = SETTINGS_PAGES.find((x) => x.key === page);
    if (!p?.anchor) return;
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-settings-anchor="${p.anchor}"]`) as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.classList.remove('settings-flash');
      void el.offsetWidth;
      el.classList.add('settings-flash');
      setTimeout(() => el.classList.remove('settings-flash'), 1400);
    }, 60);
    return () => clearTimeout(t);
  }, [page, tab]);

  return (
    <PageShell activeTop="poker">
      <div className="mp settings-window">
        <div className="mp-wintabs" role="tablist" aria-label="Account windows">
          <button type="button" role="tab" onClick={() => navigate('/my-page')}>My Page</button>
          <button type="button" role="tab" onClick={() => navigate('/propbet')}>Prop Bet</button>
          <button type="button" role="tab" onClick={() => navigate('/rewards')}>OpenPlayers Rewards</button>
          <button type="button" role="tab" onClick={() => navigate('/promotions')}>My Promo</button>
          <button type="button" role="tab" aria-selected="true" className="on">Game Settings</button>
          <button type="button" className="mp-close" aria-label="Close settings" onClick={() => navigate('/')}>✕</button>
        </div>
        <div className="mp-body">
          <label className="player-section">
            Section
            <select value={page} onChange={event => {
              const section = SETTINGS_PAGES.find(item => item.key === event.target.value);
              if (section) { setPage(section.key); setTab(section.tab); }
            }}>
              {SETTINGS_PAGES.map(section => <option key={section.key} value={section.key}>{section.label}</option>)}
            </select>
          </label>
          <aside className="mp-menu" aria-label="Settings sections">
            {SETTINGS_PAGES.map((p) => (
              <button
                key={p.key}
                type="button"
                className={'mp-menu-item' + (page === p.key ? ' on' : '')}
                aria-current={page === p.key ? 'page' : undefined}
                onClick={() => { setPage(p.key); setTab(p.tab); }}
              >{p.label}</button>
            ))}
          </aside>
          <div className="mp-pane settings-pane">
            <header className="settings-head">
              <h1 className="settings-title">{SETTINGS_PAGES.find((p) => p.key === page)?.label || SETTINGS_TABS.find((t) => t.key === tab)?.label}</h1>
              <p className="settings-hint">Changes take effect when you press Apply or OK. Cancel or Escape discards them.</p>
            </header>
            <SettingsForm key={formKey} tab={tab} draft={draftState.draft} stage={stage} />
            <div className="settings-actions" role="group" aria-label="Save settings">
              <span className="muted small">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
              <div className="grow" />
              <button className="btn btn-ghost btn-sm" disabled={!dirty} onClick={cancel}>Cancel</button>
              <button className="btn btn-ghost btn-sm" disabled={!dirty} onClick={() => { void apply(false); }}>Apply</button>
              <button className="btn btn-gold btn-sm" onClick={() => { void apply(true); }}>OK</button>
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}

type SettingsFormProps = { tab: string; draft: SettingsValues; stage: (key: string, value: string | null) => void };

function SettingsForm({ tab, draft, stage }: SettingsFormProps) {
  const [smartFocus, setSmartFocus] = useState(() => localStorage.getItem('ggpoker.smartFocus') === '1');
  const { user, refreshUser, toast, soundOn, animations } = useApp();
  const { lang, languages } = useI18n();
  const staged = (key: string): string | null | undefined => (Object.prototype.hasOwnProperty.call(draft, key) ? draft[key] : undefined);
  const shownLang = staged('ggpoker.language') ?? lang;
  const shownSoundOn = staged('ggpoker.sound') !== undefined ? staged('ggpoker.sound') === '1' : soundOn;
  const shownAnimations = staged('ggpoker.animations') !== undefined ? staged('ggpoker.animations') !== '0' : animations;
  const [nick, setNick] = useState(user?.nick || '');
  const [theme, setTheme] = useState(localStorage.getItem('ggpoker.theme') || 'Green');
  const [volume, setVolume] = useState(Number(localStorage.getItem('ggpoker.volume') || 70));
  const [betting, setBetting] = useState<BetPrefs>(() => readBetPrefs());
  const [bettingOptions, setBettingOptions] = useState<BettingOptions>(readBettingOptions);
  const [squeeze, setSqueeze] = useState(readSqueeze);
  const [chipShuffle, setChipShuffle] = useState(() => localStorage.getItem('ggpoker.chipShuffle') !== '0');
  const [showHand, setShowHand] = useState(() => localStorage.getItem('ggpoker.showHand') !== '0');
  const [chatBubbles, setChatBubbles] = useState(readShowChatBubbles);
  const [reactions, setReactions] = useState(readShowReactions);
  const [hotkeyHints, setHotkeyHints] = useState(() => localStorage.getItem('ggpoker.hotkeyHints') !== '0');
  const [hotkeyMap, setHotkeyMap] = useState<HotkeyMap>(readHotkeys);
  const [capturingKey, setCapturingKey] = useState<HotkeyAction | null>(null);
  const [hotkeyNotice, setHotkeyNotice] = useState('');
  const [hotkeys, setHotkeys] = useState(() => localStorage.getItem('ggpoker.hotkeys') !== '0');
  const [dealSpeed, setDealSpeed] = useState(() => Number(localStorage.getItem('ggpoker.dealSpeed') || 3));
  const [cardBack, setCardBack] = useState(readCardBack());
  const [cardFront, setCardFront] = useState(() => localStorage.getItem('ggpoker.cardFront') || 'official');
  const [stackMode, setStackMode] = useState<StackMode>(readStackMode);
  const [roomBg, setRoomBg] = useState(() => localStorage.getItem('ggpoker.roomBg') || 'featured');
  const [channels, setChannels] = useState<Record<Channel, boolean>>({ ...sound.channels });
  const [channelVolumes, setChannelVolumes] = useState<ChannelVolumes>(sound.channelVolumes);
  const [hotkeyGroups, setHotkeyGroups] = useState<HotkeyGroupSwitches>(() => readHotkeyPrefs().groups);
  const [buyinPct, setBuyinPct] = useState(() => Number(localStorage.getItem('ggpoker.buyinPct') || 0));
  const [autoTopup, setAutoTopup] = useState(() => localStorage.getItem('ggpoker.autoTopup') === '1');
  const [autoBuyin, setAutoBuyin] = useState(() => localStorage.getItem('ggpoker.autoBuyin') === '1');
  const [newWindowTables, setNewWindowTables] = useState(() => localStorage.getItem('ggpoker.newWindowTables') === '1');
  const [topupTrigger, setTopupTrigger] = useState(() => Number(localStorage.getItem('ggpoker.topupTrigger') || 25));
  const [topupTarget, setTopupTarget] = useState(() => Number(localStorage.getItem('ggpoker.topupTarget') || 100));
  const [currentPw, setCurrentPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const [fourColor, setFourColor] = useState(localStorage.getItem('ggpoker.fourcolor') === '1');
  const [autoMuck, setAutoMuck] = useState(localStorage.getItem('ggpoker.automuck') !== '0');
  const [runItTwice, setRunItTwice] = useState(localStorage.getItem('ggpoker.rit') === '1');

  useEffect(() => {
    if (!capturingKey) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { setCapturingKey(null); return; }
      const combo = event.key === 'Backspace' || event.key === 'Delete' ? '' : comboFromEvent(event);
      if (combo == null) return; // a bare modifier: wait for the real key
      const { map, displaced } = assignHotkey(hotkeyMap, capturingKey, combo);
      setHotkeyMap(map);
      stage(HOTKEYS_KEY, JSON.stringify(map));
      const moved = displaced ? HOTKEY_ACTIONS.find((a) => a.id === displaced)?.label : '';
      setHotkeyNotice(moved ? `${combo} moved from “${moved}”, which is now unassigned.` : '');
      setCapturingKey(null);
    };
    // Capture phase: the captured key (Escape included) never reaches the draft's Escape handler.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturingKey, hotkeyMap, stage]);

  // Every control stages its value; nothing is written until Apply/OK.
  const persist = (key: string, value: string) => stage(key, value);
  /** Plays a sound at the draft levels; the engine stops the previous preview first. */
  const preview = (key: string, master = volume / 100) => {
    sound.preview(key as Parameters<typeof sound.preview>[0], { master, channel: channelVolumes[sound.channelFor(key)] });
  };
  const stageChannels = (next: Record<Channel, boolean>) => { setChannels(next); persist('ggpoker.soundChannels', JSON.stringify(next)); };
  const stageChannelVolume = (channel: Channel, value: number) => {
    const next = withChannelVolume(channelVolumes, channel, value);
    setChannelVolumes(next);
    persist(CHANNEL_VOLUMES_KEY, JSON.stringify(next));
  };
  const stageHotkeyGroups = (next: HotkeyGroupSwitches) => { setHotkeyGroups(next); persist(HOTKEY_GROUPS_KEY, JSON.stringify(next)); };
  const saveBetting = (next: BetPrefs) => {
    setBetting(next);
    persist('ggpoker.betPrefs', JSON.stringify(next));
  };
  const saveBettingOptions = (next: BettingOptions) => {
    setBettingOptions(next);
    persist('ggpoker.bettingOptions', JSON.stringify(next));
  };
  const [passwordVersion, setPasswordVersion] = useState(0);
  const changePassword = async () => {
    try {
      const { recoveryCancelled } = await api.changePassword(currentPw, nextPw);
      setCurrentPw(''); setNextPw(''); setPasswordVersion((n) => n + 1);
      toast({ kind: 'success', title: 'Password changed', body: recoveryCancelled ? 'Other sessions were signed out. Make a new recovery code: the old one was cancelled.' : 'Other sessions have been signed out.' });
    } catch (e: any) { toast({ kind: 'error', title: 'Password not changed', body: e.message }); }
  };

  const saveNick = async () => {
    try { await api.setNick(nick); await refreshUser(); sound.play('coin'); toast({ kind: 'success', title: 'Nickname updated', body: nick }); }
    catch (e: any) { toast({ kind: 'error', title: 'Cannot change nickname', body: e.message }); }
  };

  return (
    <>
        {tab === 'general' && (
          <div className="grid g2">
            <div className="card" data-settings-anchor="language">
              <div className="panel-title">Language</div>
              <select className="admin-select" style={{ width: '100%' }} value={shownLang} onChange={(e) => persist('ggpoker.language', e.target.value)}>
                {languages.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
              <div className="panel-title" style={{ marginTop: 18 }}>Animations</div>
              <label className="switch-row">
                <span>Enable table & lobby animations</span>
                <input type="checkbox" checked={shownAnimations} onChange={(e) => persist('ggpoker.animations', e.target.checked ? '1' : '0')} />
              </label>
              <label className="switch-row">
                <span>Run it twice when all-in</span>
                <input type="checkbox" checked={runItTwice} onChange={(e) => { setRunItTwice(e.target.checked); persist('ggpoker.rit', e.target.checked ? '1' : '0'); }} />
              </label>
              <label className="switch-row">
                <span>Open tables in a new window (multi-table)</span>
                <input type="checkbox" checked={newWindowTables} onChange={(e) => { setNewWindowTables(e.target.checked); persist('ggpoker.newWindowTables', e.target.checked ? '1' : '0'); }} />
              </label>
              <label className="switch-row">
                <span>Auto-muck losing hands</span>
                <input type="checkbox" checked={autoMuck} onChange={(e) => { setAutoMuck(e.target.checked); persist('ggpoker.automuck', e.target.checked ? '1' : '0'); }} />
              </label>
            </div>
            <div className="card">
              <div className="panel-title">Display</div>
              <div className="kv"><span>Display currency</span><b>USD</b></div>
              <div className="kv"><span>Chip display</span><b>Both (chips + amount)</b></div>
              <div className="kv"><span>Table view</span><b>Table View</b></div>
              <div className="panel-title" style={{ marginTop: 18 }}>Session</div>
              <div className="kv"><span>Session timer</span><b>Enabled</b></div>
              <div className="kv"><span>Streamer mode</span><b>Off</b></div>
              <div className="kv"><span>Theme</span><b>{theme}</b></div>
            </div>
            <div className="card" data-settings-anchor="buyin" style={{ gridColumn: '1 / -1' }}>
              <div className="panel-title">Buy-in defaults</div>
              <div className="between"><span className="muted small">Default buy-in (0% = table minimum)</span><b>{buyinPct}% of maximum</b></div>
              <input type="range" min={0} max={100} value={buyinPct} style={{ width: '100%' }}
                onChange={(e) => { const v = Number(e.target.value); setBuyinPct(v); persist('ggpoker.buyinPct', String(v)); }} />
              <label className="switch-row" style={{ marginTop: 8 }}><span>Auto buy-in from Join</span><input type="checkbox" checked={autoBuyin} onChange={(e) => { setAutoBuyin(e.target.checked); persist('ggpoker.autoBuyin', e.target.checked ? '1' : '0'); }} /></label>
              <label className="switch-row"><span>Auto top-up after a hand</span><input type="checkbox" checked={autoTopup} onChange={(e) => { setAutoTopup(e.target.checked); persist('ggpoker.autoTopup', e.target.checked ? '1' : '0'); }} /></label>
              <div className="grid g2" style={{ marginTop: 6 }}>
                <div>
                  <div className="between muted small"><span>Refill below</span><b>{topupTrigger}%</b></div>
                  <input type="range" min={5} max={80} value={topupTrigger} style={{ width: '100%' }} onChange={(e) => {
                    const v = Math.min(Number(e.target.value), topupTarget); setTopupTrigger(v); persist('ggpoker.topupTrigger', String(v));
                  }} />
                </div>
                <div>
                  <div className="between muted small"><span>Refill to</span><b>{topupTarget}%</b></div>
                  <input type="range" min={20} max={100} value={topupTarget} style={{ width: '100%' }} onChange={(e) => {
                    const v = Math.max(Number(e.target.value), topupTrigger); setTopupTarget(v); persist('ggpoker.topupTarget', String(v));
                  }} />
                </div>
              </div>
              <p className="muted small">Uses practice chips only. Auto top-up never refills during a hand.</p>
            </div>
          </div>
        )}

        {tab === 'sound' && (
          <div className="grid g2">
            <div className="card">
              <div className="panel-title">Sound</div>
              <label className="switch-row"><span>Master sound</span><input type="checkbox" checked={shownSoundOn} onChange={(e) => persist('ggpoker.sound', e.target.checked ? '1' : '0')} /></label>
              <div className="admin-label">Master volume</div>
              <input type="range" min={0} max={100} value={volume} style={{ width: '100%' }}
                onChange={(e) => { const v = Number(e.target.value); setVolume(v); persist('ggpoker.volume', String(v)); preview('click', v / 100); }} />
              <div className="between muted small"><span>0</span><span>{volume}%</span><span>100</span></div>
              <div className="panel-title" style={{ marginTop: 18 }}>Test sounds</div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {['deal', 'bet', 'raise', 'win', 'allin', 'coin', 'turn'].map((s) => (
                  <button key={s} className="btn btn-ghost btn-sm" onClick={() => preview(s)}>{s}</button>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="panel-title">Audio channels</div>
              {SOUND_CHANNELS.map(([key, label]) => (
                <div key={key} className="channel-row">
                  <label className="switch-row"><span>{label}</span><input type="checkbox" checked={channels[key]} onChange={(e) => stageChannels({ ...channels, [key]: e.target.checked })} /></label>
                  <div className="row channel-volume">
                    <input type="range" min={0} max={100} aria-label={`${label} volume`} value={Math.round(channelVolumes[key] * 100)} disabled={!channels[key]}
                      onChange={(e) => stageChannelVolume(key, Number(e.target.value) / 100)} />
                    <span className="muted small">{Math.round(channelVolumes[key] * 100)}%</span>
                    <button className="btn btn-ghost btn-sm" aria-label={`Preview ${label}`} onClick={() => preview(CHANNEL_PREVIEW[key])}>▶</button>
                  </div>
                </div>
              ))}
              <p className="muted small">These are independent channels; master sound still overrides all of them. A preview stops the one before it.</p>
            </div>
          </div>
        )}

        {tab === 'table' && (
          <>
            <div className="panel-title" data-settings-anchor="theme">Table colour</div>
            <div className="theme-grid">
              {THEMES.map((t) => (
                <button key={t} className={'theme-swatch' + (theme === t ? ' on' : '')} onClick={() => { setTheme(t); persist('ggpoker.theme', t); sound.play('click'); }}>
                  <img src={`/assets/ui/option_page/SettingPage_ColoredBG_${t}.png`} alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                  <span style={{ background: t === 'Green' ? '#2f7a4a' : t === 'Red' ? '#7a2f35' : t === 'Navy' ? '#243a5e' : t === 'Black' ? '#1b1b1b' : t === 'Purple' ? '#4a2f6b' : '#3a3a3a' }} />
                  <b>{t}</b>
                </button>
              ))}
            </div>
            <div className="panel-title" style={{ marginTop: 18 }}>Card back</div>
            <div className="cardback-grid">
              {CARD_BACKS.map((b) => (
                <button key={b.id} className={'cardback-swatch back-skin-' + b.id + (cardBack === b.id ? ' on' : '')} onClick={() => { setCardBack(b.id); persist('ggpoker.cardBack', b.id); sound.play('click', { volume: .4 }); }}>
                  <span className="back-preview" />
                  <b>{b.label}</b>
                </button>
              ))}
            </div>
            <div className="panel-title" style={{ marginTop: 18 }}>Room background</div>
            <div className="room-bg-grid">
              {([['featured', 'Featured 6-ring', 'featured_6ring.png'], ['5ring', 'Featured 5-ring', 'table_5ring.png'], ['envelope', 'Envelope', 'table_envelope.png'], ['supercircuit', 'SuperCircuit', 'table_supercircuit.png'], ['mystery', 'Mystery Envelope', 'table_mystery.png'], ['plo5envelope', 'PLO5 Envelope', 'table_plo5_envelope.png'], ['plo6super', 'PLO6 SuperCircuit', 'table_plo6_supercircuit.png'], ['dark', 'Dark room', 'room_dark.png'], ['floor', 'Stone floor', 'room_floor.png']] as const).map(([id, label, img]) => (
                <button key={id} className={'room-bg-choice' + (roomBg === id ? ' on' : '')} onClick={() => { setRoomBg(id); persist('ggpoker.roomBg', id); sound.play('click', { volume: .4 }); }}>
                  <span style={{ backgroundImage: `url('/assets/tables/${img}')` }} /><b>{label}</b>
                </button>
              ))}
            </div>
            <div className="panel-title" style={{ marginTop: 18 }}>Card front</div>
            <div className="card-front-grid">
              {([['official', 'Official'], ['official-classic-four', 'Classic 4c'], ['official-four', '4-colour'], ['official-gold', 'Gold'], ['official-filled', 'Filled'], ['official-two', 'Two-colour'], ['classic', 'CSS classic'], ['jumbo', 'Jumbo'], ['minimal', 'Minimal']] as const).map(([id, label]) => (
                <button key={id} className={'card-front-choice' + (cardFront === id ? ' on' : '')} onClick={() => { setCardFront(id); persist('ggpoker.cardFront', id); if (id === 'official-four') { setFourColor(true); persist('ggpoker.fourcolor', '1'); } }}>
                  <span className={'mini-card front-' + id}><i>A</i><b>♠</b></span><b>{label}</b>
                </button>
              ))}
            </div>
            <div className="grid g2" style={{ marginTop: 18 }}>
              <div className="card">
                <div className="panel-title">Cards</div>
                <label className="switch-row"><span>Four-colour deck</span><input type="checkbox" checked={fourColor} onChange={(e) => { setFourColor(e.target.checked); persist('ggpoker.fourcolor', e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row"><span>Show hand strength</span><input type="checkbox" checked={showHand} onChange={(e) => { setShowHand(e.target.checked); persist('ggpoker.showHand', e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row"><span>Enable table hotkeys</span><input type="checkbox" checked={hotkeys} onChange={(e) => { setHotkeys(e.target.checked); persist('ggpoker.hotkeys', e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row"><span>Show keyboard hints</span><input type="checkbox" checked={hotkeyHints} onChange={(e) => { setHotkeyHints(e.target.checked); persist('ggpoker.hotkeyHints', e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row" data-settings-anchor="squeeze"><span>Card squeeze on a fresh deal</span><input type="checkbox" checked={squeeze} onChange={(e) => { setSqueeze(e.target.checked); persist('ggpoker.squeeze', e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row"><span>Show chat bubbles</span><input type="checkbox" checked={chatBubbles} onChange={(e) => { setChatBubbles(e.target.checked); persist(CHAT_BUBBLES_KEY, e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row"><span>Show reactions</span><input type="checkbox" checked={reactions} onChange={(e) => { setReactions(e.target.checked); persist(REACTIONS_KEY, e.target.checked ? '1' : '0'); }} /></label>
                <label className="switch-row" data-settings-anchor="chipshuffle"><span>Chip shuffle effects</span><input type="checkbox" checked={chipShuffle} onChange={(e) => { setChipShuffle(e.target.checked); persist('ggpoker.chipShuffle', e.target.checked ? '1' : '0'); }} /></label>
                <p className="muted small">Peel your hole cards with the mouse, the wheel or Open. Reconnects and hands already in progress skip the effect.</p>
                <label className="switch-row" data-settings-anchor="smartfocus"><span>Smart focus — jump to the table that needs you</span><input type="checkbox" checked={smartFocus} onChange={(e) => { setSmartFocus(e.target.checked); persist('ggpoker.smartFocus', e.target.checked ? '1' : '0'); }} /></label>
                <div className="admin-label" style={{ marginTop: 12 }} data-settings-anchor="hotkey">Hotkey bindings</div>
                {HOTKEY_GROUPS.map((group) => (
                  <div key={group} className="hotkey-group">
                    <label className="switch-row hotkey-group-title"><span className="muted small">{group}</span>
                      <input type="checkbox" aria-label={`${group} hotkeys`} checked={hotkeyGroups[group]} disabled={!hotkeys}
                        onChange={(e) => stageHotkeyGroups({ ...hotkeyGroups, [group]: e.target.checked })} /></label>
                    {HOTKEY_ACTIONS.filter((a) => a.group === group).map((a) => (
                      <div key={a.id} className="kv">
                        <span>{a.label}</span>
                        <button className={'hotkey-binding' + (hotkeyMap[a.id] ? '' : ' unassigned')} onClick={() => setCapturingKey(a.id)}>
                          {capturingKey === a.id ? 'Press a key… (Delete clears)' : hotkeyCaption(hotkeyMap[a.id])}
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
                {hotkeyNotice && <p className="muted small" role="status">{hotkeyNotice}</p>}
                <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => { setHotkeyMap(DEFAULT_HOTKEYS); setHotkeyNotice(''); stage(HOTKEYS_KEY, null); }}>Reset defaults</button>
                <div className="admin-label" style={{ marginTop: 14 }}>Dealer animation speed</div>
                <input type="range" min={1} max={5} value={dealSpeed} style={{ width: '100%' }}
                  onChange={(e) => { const v = Number(e.target.value); setDealSpeed(v); persist('ggpoker.dealSpeed', String(v)); }} />
                <div className="between muted small"><span>Slow</span><span>{dealSpeed}</span><span>Fast</span></div>
              </div>
              <div className="card" data-settings-anchor="timebank">
                <div className="panel-title">Time bank</div>
                <div className="kv"><span>Time Bank Card</span><b>+{TB_CARD_SECONDS}s</b></div>
                <p className="muted small">You start with {TB_START_CARDS} cards. One card is added every {TB_REFILL_HANDS} hands, up to {TB_MAX_CARDS} held. Up to {TB_CARDS_PER_ACTION} cards can be used per action.</p>
                <div className="panel-title" style={{ marginTop: 18 }}>Deck</div>
                <div className="kv"><span>Card fronts</span><b>{fourColor ? 'Four colour' : 'Two colour'}</b></div>
                <div className="kv"><span>Card back</span><b>{CARD_BACKS.find((b) => b.id === cardBack)?.label}</b></div>
                <label className="admin-label" style={{ marginTop: 14 }} data-settings-anchor="chipdisplay">Stack display</label>
                <select className="admin-select" value={stackMode} onChange={(e) => { const v = e.target.value as StackMode; setStackMode(v); persist('ggpoker.stackMode', v); }}>
                  <option value="chips">Chips</option>
                  <option value="bb">Big blinds</option>
                </select>
              </div>
            </div>
          </>
        )}

        {tab === 'betting' && (
          <div className="grid g2">
            <div className="card">
              <div className="panel-title">Pre-flop opening</div>
              <p className="muted small">The four buttons shown before the flop. Values are in big blinds.</p>
              <div className="bet-pref-grid">
                {(betting.opening).map((v, i) => (
                  <label key={i}><span>Button {i + 1}</span>
                    <select className="admin-select" value={String(v)} onChange={(e) => {
                      const raw = e.target.value; const val: any = raw === 'pot' ? 'pot' : Number(raw);
                      const next = { ...betting, opening: betting.opening.map((x, j) => j === i ? val : x) }; saveBetting(next);
                    }}>
                      {OPENING_CHOICES.map((v2) => <option key={String(v2)} value={String(v2)}>{betLabel(v2, true)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="panel-title">Post-flop sizing</div>
              <p className="muted small">The four buttons after the flop. Percentages are of the pot plus the call amount.</p>
              <div className="bet-pref-grid">
                {(betting.normal).map((v, i) => (
                  <label key={i}><span>Button {i + 1}</span>
                    <select className="admin-select" value={String(v)} onChange={(e) => {
                      const raw = e.target.value; const val: any = raw === 'max' ? 'max' : Number(raw);
                      const next = { ...betting, normal: betting.normal.map((x, j) => j === i ? val : x) }; saveBetting(next);
                    }}>
                      {NORMAL_CHOICES.map((v2) => <option key={String(v2)} value={String(v2)}>{betLabel(v2, false)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="panel-title">Betting controls</div>
              <label className="admin-label">Mouse wheel</label>
              <select className="admin-select" value={bettingOptions.wheelUp}
                onChange={(e) => saveBettingOptions({ ...bettingOptions, wheelUp: e.target.value === 'decrease' ? 'decrease' : 'increase' })}>
                <option value="increase">Scroll up to increase</option>
                <option value="decrease">Scroll up to decrease</option>
              </select>
              <label className="admin-label" style={{ marginTop: 10 }}>Adjust bet size with</label>
              <select className="admin-select" value={bettingOptions.unit}
                onChange={(e) => saveBettingOptions({ ...bettingOptions, unit: e.target.value === 'sb' ? 'sb' : 'bb' })}>
                <option value="bb">Big blind</option>
                <option value="sb">Small blind</option>
              </select>
              <label className="admin-label" style={{ marginTop: 10 }}>Enter bet</label>
              <select className="admin-select" value={bettingOptions.confirm}
                onChange={(e) => saveBettingOptions({ ...bettingOptions, confirm: e.target.value === 'never' ? 'never' : 'always' })}>
                <option value="always">Always confirm</option>
                <option value="never">Never confirm</option>
              </select>
              <label className="admin-label" style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={bettingOptions.dontRound}
                  onChange={(e) => saveBettingOptions({ ...bettingOptions, dontRound: e.target.checked })} />
                Don't round to nearest blind
              </label>
              <p className="muted small">Mouse wheel and the arrow keys move the amount by the chosen unit; Enter bets it. Always confirm asks first; Escape cancels. Pot-fraction shortcuts round up to the small blind unless Don't round is on.</p>
            </div>
            <div className="card" style={{ gridColumn: '1 / -1' }}>
              <div className="panel-title">Preview</div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {betting.opening.map((v, i) => <span key={'o' + i} className="tag gold">{betLabel(v, true)}</span>)}
                <span style={{ width: 12 }} />
                {betting.normal.map((v, i) => <span key={'n' + i} className="tag">{betLabel(v, false)}</span>)}
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => saveBetting({ opening: [...DEFAULT_BETS.opening], normal: [...DEFAULT_BETS.normal] })}>Reset defaults</button>
              </div>
              <p className="muted small">Shortcuts only prepare an amount — they never submit an action.</p>
            </div>
          </div>
        )}

        {tab === 'account' && (
          <div className="grid g2">
            <div className="card">
              <div className="panel-title">Profile</div>
              <div className="row" style={{ marginBottom: 12 }}>
                <Avatar name={user?.nick || '?'} src={user?.avatar} size={64} />
                <div>
                  <b style={{ color: '#fff' }}>{user?.nick}</b>
                  <div className="muted small">{user?.login} · VIP {user?.vip_level}</div>
                </div>
              </div>
              <label className="admin-label">Nickname</label>
              <div className="row"><input className="admin-input" style={{ flex: 1 }} value={nick} onChange={(e) => setNick(e.target.value)} maxLength={20} /><button className="btn btn-red btn-sm" onClick={saveNick}>Save</button></div>
              <label className="admin-label">Email</label>
              <input className="admin-input" style={{ width: '100%' }} value={user?.email || ''} disabled />
              <p className="muted small">Email changes are managed by the local operator.</p>
              <div className="kv" style={{ marginTop: 12 }}><span>Balance</span><b>{playMoney(user?.balance ?? 0)}</b></div>
              <div className="kv"><span>Tickets</span><b>{(user?.tickets ?? 0).toLocaleString(appLocale())}</b></div>
              <div className="kv"><span>Member since</span><b>{user?.created_at?.slice(0, 10)}</b></div>
            </div>
            <div className="card">
              <div className="panel-title">Security</div>
              <div className="field"><label>Current password</label><input type="password" placeholder="••••••••" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" /></div>
              <div className="field"><label>New password</label><input type="password" placeholder="At least 6 characters" value={nextPw} onChange={(e) => setNextPw(e.target.value)} autoComplete="new-password" /></div>
              <button className="btn btn-red btn-sm" disabled={!currentPw || nextPw.length < 6} onClick={changePassword}>Change password</button>
              <RecoveryCodePanel version={passwordVersion} />
              <div className="panel-title" style={{ marginTop: 20 }} data-settings-anchor="devices">Sessions</div>
              <div className="kv"><span>This device</span><b>macOS · active now</b></div>
              <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={async () => {
                try { await api.revokeOtherSessions(); toast({ kind: 'success', title: 'Other sessions signed out' }); }
                catch (e: any) { toast({ kind: 'error', title: 'Could not sign out sessions', body: e.message }); }
              }}>Sign out other devices</button>
            </div>
          </div>
        )}

        {tab === 'responsible' && (
          <PlayLimits />
        )}
    </>
  );
}
