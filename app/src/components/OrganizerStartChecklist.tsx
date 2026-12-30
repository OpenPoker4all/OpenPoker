import { useI18n } from '../lib/i18n';
import { playMoney } from '../lib/tournamentMoney';
import { useFreeWeekCovers } from '../lib/useFreeWeekCovers';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { organizerBillingApi, type OrganizerBillingAccount, type OrganizerBillingConfig } from '../lib/organizer-billing-api';
import { feeCreditDebit } from '../lib/feeCreditDebit';
import { organizerChipsApi, type ChipAccount } from '../lib/organizer-chips-api';
import { organizersApi, type OrganizerClub } from '../lib/organizers-api';
import { appLocale } from '../lib/appLocale';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

export function OrganizerStartChecklist({ userId, compact = false, onNavigateTab }: { userId: number; compact?: boolean; onNavigateTab: (tab: 'my-casino' | 'my-tables' | 'transfers' | 'nervixpay' | 'management') => void }) {
  const { t } = useI18n();
  const { user, navigate } = useApp();
  const [config, setConfig] = useState<OrganizerBillingConfig | null>(null);
  const [account, setAccount] = useState<OrganizerBillingAccount | null>(null);
  const [chips, setChips] = useState<ChipAccount | null>(null);
  const [club, setClub] = useState<OrganizerClub | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [billingResult, chipResult, clubResult] = await Promise.allSettled([
      Promise.all([organizerBillingApi.config(), organizerBillingApi.mine()]), organizerChipsApi.mine(), organizersApi.profile(userId),
    ]);
    if (billingResult.status === 'fulfilled') { setConfig(billingResult.value[0]); setAccount(billingResult.value[1]); }
    if (chipResult.status === 'fulfilled') setChips(chipResult.value);
    if (clubResult.status === 'fulfilled') setClub(clubResult.value);
    if (billingResult.status === 'rejected') setError('Prices or balances unavailable. Refresh before spending.');
    setLoading(false);
  }, [userId]);
  // Opening another section, or coming back, reads the progress again: that is where steps get done.
  useEffect(() => { void load(); }, [load, compact]);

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
    { title: 'Activate membership', done: !!account?.memberships.organizer.active, detail: account?.owner_waiver ? t('Organizer membership is covered by owner access.') : account?.memberships.organizer.active
      ? [t('Active'), account.memberships.organizer.expires_at && new Date(account.memberships.organizer.expires_at).toLocaleString(appLocale())].filter(Boolean).join(' → ')
      : [t('Required for paid services (monthly)'), config && usd(config.tariffs.membership)].filter(Boolean).join(' · '),
      action: 'Membership', go: () => onNavigateTab('management') },
    { title: 'Set up your club', done: !!club?.name, detail: club?.name ? <><bdi translate="no">{club.name}</bdi> · {club.entryFeeCents ? t('Verified entry') + ' ' + usd(club.entryFeeCents) : t('Free requests')}</> : t('Add a public name, welcome message and entry rules.'),
      action: 'Club settings', go: () => onNavigateTab('my-casino') },
    { title: 'Understand all three balances', done: !!account && !!chips && !!user, detail: [
      t('Your service credits') + ': ' + (account ? usd(account.balance_cents) : t('Loading…')),
      account && t('Fee credits apply to eligible fees first') + ': ' + usd(account.fee_credit_cents),
      t('Organizer Cash Chips') + ': ' + (chips ? organizerChips.toLocaleString(appLocale()) : t('Loading…')),
      t('Play Money') + ': ' + (user ? playMoney(user.balance) : t('Loading…')),
      t('Balances never convert automatically.'),
    ].filter(Boolean).join(' · '),
      action: 'Review balances', go: () => onNavigateTab('nervixpay') },
    { title: 'Prepare a hosting budget', done: budgetReady, detail: account?.owner_waiver ? t('Owner access covers setup and active hours. No service credits required.') : freeWeek ? t('Free week covers setup and active hours. Check rates before it ends.') : config && account ? [
      t('Table setup + next hour') + ': ' + usd(cashTariffs),
      t('Fee credits apply to eligible fees first') + ': ' + usd(feeCreditCoverage),
      t('Service credits needed') + ': ' + usd(cashBudget),
      t('Service credits available') + ': ' + usd(account.balance_cents),
      t('Tournaments and Spins also use fee credits first at confirmation.'),
    ].join(' · ') : error ? t('Prices or balances unavailable. Refresh before spending.') : t('Loading…'),
      action: budgetReady ? 'View fees' : 'Add credits', go: () => onNavigateTab(budgetReady ? 'my-tables' : 'nervixpay') },
    { title: 'Create a free test or paid game', done: games > 0, detail: games ? t('Games') + ': ' + games.toLocaleString(appLocale()) : t('Choose a mode, then review fees and conditions before confirming.'),
      action: 'Game setup', go: () => onNavigateTab('my-tables') },
    { title: 'Invite and fund players', done: games > 0 && organizerChips > 0, detail: games ? t('Copy the invite, verify account IDs and send matching chips or tickets only.') : t('Create a game before sending invites or tickets.'),
      action: 'Invites & transfers', go: () => onNavigateTab('transfers') },
    { title: 'Monitor, pause or renew', done: !!account?.tables.some((table) => table.session?.active), detail: account?.tables.some((table) => table.session?.active) ? t('Active table. Check expiry and service credits.') : t('See expiry in Games. Pausing stops renewal without refunding prepaid time.'),
      action: 'Monitor games', go: () => onNavigateTab('my-tables') },
  ], [t, account, budgetReady, freeWeek, cashBudget, cashTariffs, chips, club, config, error, feeCreditCoverage, games, organizerChips, user, onNavigateTab]);
  const completed = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done) || steps[steps.length - 1];
  const progress = <p><strong>{`${completed} of ${steps.length} ready.`}</strong> Next action: <button type="button" className="ow-inline-action" onClick={next.go}>{next.title} →</button></p>;
  // The other sections open on their own content, with the next step in one line above it.
  if (compact) return account && completed < steps.length ? <div className="ow-start-line">{progress}</div> : null;
  return <section className="ow-card ow-start" aria-labelledby="organizer-start-title" aria-busy={loading}>
    <div className="ow-section-top"><div><span className="ow-kicker">START HERE · ORGANIZER</span><h2 id="organizer-start-title">Your first hosted game</h2></div><button type="button" disabled={loading} onClick={() => void load()}>{loading ? 'Checking…' : 'Refresh progress'}</button></div>
    {progress}
    <progress max={steps.length} value={completed} aria-labelledby="organizer-start-title" />
    {error && <p role="alert">{t(error)}</p>}
    <ol className="ow-checklist">{steps.map((step, index) => <li key={step.title} className={step.done ? 'is-done' : step === next ? 'is-next' : ''} aria-current={step === next ? 'step' : undefined}><span aria-hidden="true">{step.done ? '✓' : index + 1}</span><div><strong>{step.title}</strong><p>{step.detail}</p></div><button type="button" onClick={step.go}>{step.action}</button></li>)}</ol>
    <p className="ow-start-note">Need a zero-cost rehearsal? The test opens watch-only and does not seat you or practice bots. <button type="button" className="ow-inline-action" onClick={() => navigate('/?host=cash')}>Create a free Play Money test</button></p>
  </section>;
}
