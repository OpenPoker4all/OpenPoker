import { useFreeWeekCovers } from '../lib/useFreeWeekCovers';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { organizerBillingApi, type OrganizerBillingAccount, type OrganizerBillingConfig } from '../lib/organizer-billing-api';
import { feeCreditDebit } from '../lib/feeCreditDebit';
import { organizerChipsApi, type ChipAccount } from '../lib/organizer-chips-api';
import { organizersApi, type OrganizerClub } from '../lib/organizers-api';
import { appLocale } from '../lib/appLocale';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

export function OrganizerStartChecklist({ userId, onNavigateTab }: { userId: number; onNavigateTab: (tab: 'my-casino' | 'my-tables' | 'transfers' | 'nervixpay' | 'management') => void }) {
  const { user, navigate } = useApp();
  const [config, setConfig] = useState<OrganizerBillingConfig | null>(null);
  const [account, setAccount] = useState<OrganizerBillingAccount | null>(null);
  const [chips, setChips] = useState<ChipAccount | null>(null);
  const [club, setClub] = useState<OrganizerClub | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError(''); setConfig(null); setAccount(null);
    const [billingResult, chipResult, clubResult] = await Promise.allSettled([
      Promise.all([organizerBillingApi.config(), organizerBillingApi.mine()]), organizerChipsApi.mine(), organizersApi.profile(userId),
    ]);
    if (billingResult.status === 'fulfilled') { setConfig(billingResult.value[0]); setAccount(billingResult.value[1]); }
    if (chipResult.status === 'fulfilled') setChips(chipResult.value);
    if (clubResult.status === 'fulfilled') setClub(clubResult.value);
    if (billingResult.status === 'rejected') setError('The checklist could not load current service pricing and balance. Refresh before spending.');
    setLoading(false);
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  const organizerChips = chips?.balances.find((entry) => entry.organizer_id === userId)?.balance ?? 0;
  const nextHour = account?.cash_usage.next_hour_cents ?? config?.tariffs.cash_hour ?? 0;
  const setupQuote = feeCreditDebit(config?.tariffs.cash_setup ?? 0, account?.fee_credit_cents ?? 0);
  const hourQuote = feeCreditDebit(nextHour, setupQuote.remainingFeeCreditCents);
  const cashBudget = setupQuote.serviceDebitCents + hourQuote.serviceDebitCents;
  const cashTariffs = setupQuote.grossCents + hourQuote.grossCents;
  const feeCreditCoverage = setupQuote.feeCreditCoveredCents + hourQuote.feeCreditCoveredCents;
  const games = (account?.tables.length || 0) + (account?.tournaments.length || 0);
  const freeWeek = useFreeWeekCovers(account?.organizer_free_week);
  const budgetReady = !!config && !!account && (account.owner_waiver || freeWeek || account.balance_cents >= cashBudget);
  const steps = useMemo(() => [
    { title: 'Activate membership', done: !!account?.memberships.organizer.active, detail: account?.owner_waiver ? 'Organizer membership is covered by owner access.' : account?.memberships.organizer.active ? (account.memberships.organizer.expires_at ? `Active until ${new Date(account.memberships.organizer.expires_at).toLocaleString(appLocale())}` : 'Active') : `Required for paid Organizer services${config ? ` · ${usd(config.tariffs.membership)}/month` : ''}.`, action: 'Membership', go: () => onNavigateTab('management') },
    { title: 'Set up your club', done: !!club?.name, detail: club?.name ? `${club.name} · ${club.entryFeeCents ? `${usd(club.entryFeeCents)} verified entry` : 'free requests'}` : 'Add the public name, welcome message and entry policy.', action: 'Club settings', go: () => onNavigateTab('my-casino') },
    { title: 'Understand all three balances', done: !!account && !!chips && !!user, detail: `Service credits: ${account ? usd(account.balance_cents) : 'loading'}${account ? ` · fee credits available to cover eligible service fees first: ${usd(account.fee_credit_cents)}` : ''} · Organizer Cash Chips: ${organizerChips.toLocaleString(appLocale())} · Play Money: ${user ? (user.balance / 100).toLocaleString(appLocale(), { style: 'currency', currency: 'USD' }) : 'loading'}. These never convert automatically.`, action: 'Review balances', go: () => onNavigateTab('nervixpay') },
    { title: 'Prepare a hosting budget', done: budgetReady, detail: account?.owner_waiver ? 'Owner access covers setup and active hours. No service credits required.' : freeWeek ? 'Free week covers setup and active hours until it expires. Review the current rates before continuing after that.' : config && account ? `A new cash table plus its next prepaid hour has ${usd(cashTariffs)} in current tariffs. Fee credits cover ${usd(feeCreditCoverage)} first, so the current service-credit balance must cover ${usd(cashBudget)}; available balance ${usd(account.balance_cents)}. Tournament and Spin setup use the same live credit-first calculation at confirmation.` : error ? 'Current setup pricing, balance and fee-credit coverage are unavailable. Refresh before spending.' : 'Loading the current setup price, hourly rate and fee-credit coverage.', action: budgetReady ? 'View fees' : 'Add credits', go: () => onNavigateTab(budgetReady ? 'my-tables' : 'nervixpay') },
    { title: 'Create a free test or paid game', done: games > 0, detail: games ? `${games} hosted resource${games === 1 ? '' : 's'} on this account.` : 'Choose the economy first; the confirmation shows current fees and lifecycle effects.', action: 'Game setup', go: () => onNavigateTab('my-tables') },
    { title: 'Invite and fund players', done: games > 0 && organizerChips > 0, detail: games ? 'Copy the game invite, confirm account IDs, then transfer only the matching Cash Chips or event tickets.' : 'Create a game before distributing its invite or event-specific tickets.', action: 'Invites & transfers', go: () => onNavigateTab('transfers') },
    { title: 'Monitor, pause or renew', done: !!account?.tables.some((table) => table.session?.active), detail: account?.tables.some((table) => table.session?.active) ? 'At least one cash table is active; watch its paid-until time and service-credit balance.' : 'Games shows paid-until times. Pausing prevents future hourly renewals but never refunds prepaid time.', action: 'Monitor games', go: () => onNavigateTab('my-tables') },
  ], [account, budgetReady, freeWeek, cashBudget, cashTariffs, chips, club, config, error, feeCreditCoverage, games, organizerChips, user, onNavigateTab]);
  const completed = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done) || steps[steps.length - 1];
  return <section className="ow-card ow-start" aria-labelledby="organizer-start-title" aria-busy={loading}>
    <div className="ow-section-top"><div><span className="ow-kicker">START HERE · ORGANIZER</span><h2 id="organizer-start-title">Your first hosted game</h2></div><button type="button" disabled={loading} onClick={() => void load()}>{loading ? 'Checking…' : 'Refresh progress'}</button></div>
    <p><strong>{completed} of {steps.length} ready.</strong> Next action: <button type="button" className="ow-inline-action" onClick={next.go}>{next.title} →</button></p>
    <progress max={steps.length} value={completed} aria-label={`${completed} of ${steps.length} organizer steps ready`} />
    {error && <p role="alert">{error}</p>}
    <ol className="ow-checklist">{steps.map((step, index) => <li key={step.title} className={step.done ? 'is-done' : step === next ? 'is-next' : ''} aria-current={step === next ? 'step' : undefined}><span aria-hidden="true">{step.done ? '✓' : index + 1}</span><div><strong>{step.title}</strong><p>{step.detail}</p></div><button type="button" onClick={step.go}>{step.action}</button></li>)}</ol>
    <p className="ow-start-note">Need a zero-cost rehearsal? <button type="button" className="ow-inline-action" onClick={() => navigate('/?host=cash')}>Create a free Play Money test</button>. It opens watch-only and will not auto-seat your account or practice bots.</p>
  </section>;
}
