// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { appLocale } from '../../lib/appLocale';
import { playMoney } from '../../lib/tournamentMoney';
import { changedFields } from '../../lib/adminForms';
import { useApp } from '../../lib/store';
import {
  CASHDROP_AMOUNT_BB_KEY, CASHDROP_DEFAULT_AMOUNT_BB, CASHDROP_DEFAULT_RATE, CASHDROP_RATE_KEY,
  CASHDROP_RULE_LABEL, cashDropFieldErrors, cashDropRateLabel,
} from '../../lib/cashDrop';

type Settings = Record<string, unknown>;
type NumberField = { key: string; label: string; help: string; min: number; max: number };

// The limits are the server's (server/admin-settings.js), which refuses anything outside them.
const NUMBERS: readonly NumberField[] = [
  { key: 'rake_percent', label: 'Cash table fee (%)', help: 'Share of each pot, 0 to 10.', min: 0, max: 10 },
  { key: 'rake_cap', label: 'Highest fee per pot (cents)', help: '300 means 3.00.', min: 1, max: 1e9 },
  { key: 'bot_speed_ms', label: 'Bot thinking time (milliseconds)', help: '100 to 10,000. 1,000 is one second.', min: 100, max: 10_000 },
  { key: 'default_balance', label: 'Starting balance for new players (cents)', help: '100,000 means 1,000 Play Money.', min: 0, max: 1e12 },
  { key: 'welcome_bonus', label: 'Welcome bonus for new players (cents)', help: 'Added to the starting balance.', min: 0, max: 1e12 },
  { key: 'deposit_max', label: 'Largest single deposit (cents)', help: '100,000 means 1,000 Play Money.', min: 1, max: 1e12 },
  { key: 'deposit_daily_max', label: 'Most deposited per player per day (cents)', help: 'Counted per UTC day.', min: 1, max: 1e12 },
  { key: 'backup_retention', label: 'Snapshots to keep', help: '1 to 50. Older ones are removed.', min: 1, max: 50 },
];
const numberError = ({ label, min, max }: NumberField, value: unknown) =>
  (Number.isInteger(value) && Number(value) >= min && Number(value) <= max ? [] : [`${label}: enter a whole number from ${min.toLocaleString(appLocale())} to ${max.toLocaleString(appLocale())}.`]);
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

/** Adds to or takes from the live jackpot, so hands played meanwhile still count. */
function JackpotAdjust() {
  const { toast } = useApp();
  const [jackpot, setJackpot] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // One reference per change: pressing the button again after a lost answer cannot apply it twice.
  const reference = useRef(crypto.randomUUID());
  const renew = () => { reference.current = crypto.randomUUID(); };
  useEffect(() => { api.admin.stats().then((s) => setJackpot(Number(s.jackpot) || 0), () => setJackpot(null)); }, []);
  const cents = Math.round(Number(amount) * 100);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      setJackpot((await api.admin.adjustJackpot(cents, reason, reference.current)).jackpot);
      setAmount(''); setReason(''); renew();
      toast({ kind: 'success', title: 'Jackpot changed' });
    } catch (e: unknown) { toast({ kind: 'error', title: 'Jackpot not changed', body: errorText(e) }); }
    setBusy(false);
  };
  return (
    <form className="admin-card" style={{ marginTop: 12 }} onSubmit={submit}>
      <div className="panel-title">Bad beat jackpot <small>{jackpot === null ? '—' : playMoney(jackpot)}</small></div>
      <p className="muted small">It grows as hands are played. Enter how much to add, or a minus amount to take away.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <input className="admin-input" type="number" step="0.01" required aria-label="Amount to add to the jackpot" placeholder="Amount, e.g. 500" value={amount} onChange={(e) => { setAmount(e.target.value); renew(); }} />
        <input className="admin-input" required minLength={3} maxLength={200} aria-label="Reason for the jackpot change" placeholder="Reason" value={reason} onChange={(e) => { setReason(e.target.value); renew(); }} />
        <button className="btn btn-gold btn-sm" disabled={busy || !cents || reason.trim().length < 3}>Change jackpot</button>
      </div>
    </form>
  );
}

/** Admin console "Game settings". Saves only what was changed here, never the values it merely loaded. */
export function AdminGameSettings({ onOpen, onDirtyChange }: { onOpen: (section: string) => void; onDirtyChange: (isDirty: boolean) => void }) {
  const { toast } = useApp();
  const [saved, setSaved] = useState<Settings | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = (await api.admin.settings()).settings;
      setSaved(next); setSettings(next); setError('');
    } catch (e: unknown) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const isDirty = saved !== null && Object.keys(changedFields(saved, settings)).length > 0;
  useEffect(() => { onDirtyChange(isDirty); return () => onDirtyChange(false); }, [isDirty, onDirtyChange]);

  if (!saved) return <><h2 className="admin-title">Game settings</h2><p className="muted" role={error ? 'alert' : undefined}>{error ? `Settings could not be loaded: ${error}` : 'Loading…'}</p>{error && <button className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button>}</>;

  const edit = (key: string, value: unknown) => setSettings((current) => ({ ...current, [key]: value }));
  const cashDropErrors = cashDropFieldErrors(settings);
  const changes = changedFields(saved, settings);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    // Only what was changed is checked: an old value outside today's limits must not block other saves.
    const invalid = [
      ...('site_name' in changes && !String(changes.site_name).trim() ? ['Enter a site name.'] : []),
      ...NUMBERS.filter((field) => field.key in changes).flatMap((field) => numberError(field, changes[field.key])),
      ...Object.entries(cashDropErrors).filter(([key]) => key in changes).map(([, message]) => message),
    ];
    if (invalid.length) { setError(invalid.join(' ')); return; }
    if (changes.maintenance === true && !window.confirm('Turn on maintenance mode? Players cannot use the site until you turn it off.')) return;
    setBusy(true);
    try { await api.admin.saveSettings(changes); await load(); toast({ kind: 'success', title: 'Settings saved' }); }
    catch (e: unknown) { setError(errorText(e)); }
    setBusy(false);
  };
  const checkbox = (key: string, label: string) => key in settings && (
    <label key={key} className="admin-check"><input type="checkbox" checked={settings[key] === true} onChange={(e) => edit(key, e.target.checked)} /> {label}</label>
  );
  const number = ({ key, label, help, min, max }: NumberField, step = 1, invalid = '') => (
    <label key={key}>
      <span className="admin-label">{label}</span>
      <input className="admin-input" type="number" required min={min} max={max} step={step} aria-invalid={!!invalid} value={settings[key] as number | string ?? ''} onChange={(e) => edit(key, e.target.value === '' ? '' : Number(e.target.value))} />
      <small className="muted">{invalid || help}</small>
    </label>
  );

  return (
    <>
      <h2 className="admin-title">Game settings</h2>
      <form noValidate onSubmit={save}>
        <div className="admin-card">
          <div className="admin-form">
            <label><span className="admin-label">Site name</span><input className="admin-input" required maxLength={60} value={String(settings.site_name ?? '')} onChange={(e) => edit('site_name', e.target.value)} /></label>
            {NUMBERS.filter((field) => field.key in settings).map((field) => number(field))}
          </div>
          {checkbox('maintenance', 'Maintenance mode: only administrators can use the site')}
          {checkbox('showcase_tournaments', 'Run the always-on showcase tournaments (one bot event every :00 and :30)')}
          {Object.keys(settings).filter((key) => /^gamingo_platform_demo_[1-9][0-9]*$/.test(key)).map((key) =>
            checkbox(key, `Publish Gamingo free Play Money demos for everyone (organizer ${key.split('_').at(-1)})`))}
        </div>
        <div className="admin-card" style={{ marginTop: 12 }}>
          <div className="panel-title">Fast Fold Cash Drop <span className="pill" title="Not yet confirmed by a native capture">{CASHDROP_RULE_LABEL}</span></div>
          <div className="admin-form">
            {number({ key: CASHDROP_RATE_KEY, label: 'Drop chance per Rush hand (0–1)', help: `Now ${cashDropRateLabel((settings[CASHDROP_RATE_KEY] ?? CASHDROP_DEFAULT_RATE) as number)}`, min: 0, max: 1 }, 0.01, cashDropErrors[CASHDROP_RATE_KEY])}
            {number({ key: CASHDROP_AMOUNT_BB_KEY, label: 'Drop amount (big blinds, flat per stake)', help: `Usually ${CASHDROP_DEFAULT_AMOUNT_BB}`, min: 0, max: 1000 }, 1, cashDropErrors[CASHDROP_AMOUNT_BB_KEY])}
          </div>
          <p className="muted small">A drop pays one human player at the table big blind × this multiple, never a share of the pot.</p>
        </div>
        {error && <div className="own-notice err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
        <div className="row" style={{ marginTop: 14, gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-red" disabled={busy || !isDirty}>Save settings</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !isDirty} onClick={() => { setSettings(saved); setError(''); }}>Undo changes</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen('nervixpay')}>Configure NervixPay →</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen('casino')}>Configure Casino →</button>
        </div>
      </form>
      <JackpotAdjust />
    </>
  );
}
