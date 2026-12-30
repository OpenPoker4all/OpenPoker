import { useI18n } from '../lib/i18n';
import { useFreeWeekCovers } from '../lib/useFreeWeekCovers';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { organizerBillingApi, type OrganizerBillingAccount, type OrganizerBillingConfig } from '../lib/organizer-billing-api';
import { FREE_WEEK_STARTED_EVENT } from '../lib/hostFreeWeek';
import { feeCreditDebit } from '../lib/feeCreditDebit';
import { organizersApi, type OrganizerClub } from '../lib/organizers-api';
import { appLocale } from '../lib/appLocale';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

type StepTab = 'my-casino' | 'my-tables' | 'transfers' | 'nervixpay' | 'management';

/** The full list is on Overview (no `tab`). Other tabs show only a next step that is somewhere else. */
export function OrganizerStartChecklist({ userId, tab, onNavigateTab }: { userId: number; tab?: string; onNavigateTab: (tab: StepTab) => void }) {
  const { t } = useI18n();
  const { navigate } = useApp();
  const [config, setConfig] = useState<OrganizerBillingConfig | null>(null);
  const [account, setAccount] = useState<OrganizerBillingAccount | null>(null);
  const [club, setClub] = useState<OrganizerClub | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [billingResult, clubResult] = await Promise.allSettled([
      Promise.all([organizerBillingApi.config(), organizerBillingApi.mine()]), organizersApi.profile(userId),
    ]);
    if (billingResult.status === 'fulfilled') { setConfig(billingResult.value[0]); setAccount(billingResult.value[1]); }
    if (clubResult.status === 'fulfilled') setClub(clubResult.value);
    if (billingResult.status === 'rejected') { setConfig(null); setAccount(null); }
    if (billingResult.status === 'rejected') setError('Prices or balances unavailable. Refresh before spending.');
    setLoading(false);
  }, [userId]);
  useEffect(() => { void load(); }, [load, tab]);
  useEffect(() => {
    // A payment or free week started elsewhere on this page finishes a step here.
    const refresh = () => { void load(); };
    const events = [FREE_WEEK_STARTED_EVENT, 'membership-paid', 'welcome-redeemed'];
    events.forEach((name) => window.addEventListener(name, refresh));
    return () => events.forEach((name) => window.removeEventListener(name, refresh));
  }, [load]);

  const nextHour = account?.cash_usage.next_hour_cents ?? config?.tariffs.cash_hour ?? 0;
  const setupQuote = feeCreditDebit(config?.tariffs.cash_setup ?? 0, account?.fee_credit_cents ?? 0);
  const hourQuote = feeCreditDebit(nextHour, setupQuote.remainingFeeCreditCents);
  const cashBudget = setupQuote.serviceDebitCents + hourQuote.serviceDebitCents;
  const cashTariffs = setupQuote.grossCents + hourQuote.grossCents;
  const feeCreditCoverage = setupQuote.feeCreditCoveredCents + hourQuote.feeCreditCoveredCents;
  const games = (account?.tables.length || 0) + (account?.tournaments.length || 0);
  const entrants = (account?.tournaments || []).reduce((sum, event) => sum + event.entrants, 0) + (account?.tables || []).reduce((sum, table) => sum + table.occupied, 0);
  const freeWeek = useFreeWeekCovers(account?.organizer_free_week);
  const budgetReady = !!config && !!account && (account.owner_waiver || freeWeek || account.balance_cents >= cashBudget);
  const steps = useMemo(() => [
    { title: 'Activate membership', done: !!account?.memberships.organizer.active, detail: account?.owner_waiver ? t('Organizer membership is covered by owner access.') : account?.memberships.organizer.active
      ? [t('Active'), account.memberships.organizer.expires_at && new Date(account.memberships.organizer.expires_at).toLocaleString(appLocale())].filter(Boolean).join(' → ')
      : [t('Required for paid services (monthly)'), config && usd(config.tariffs.membership)].filter(Boolean).join(' · '),
      action: 'Membership', to: 'management' as StepTab },
    { title: 'Set up your club', done: !!club?.name, detail: club?.name ? <><bdi translate="no">{club.name}</bdi> · {club.entryFeeCents ? t('Verified entry') + ' ' + usd(club.entryFeeCents) : t('Free requests')}</> : t('Add a public name, welcome message and entry rules.'),
      action: 'Club settings', to: 'my-casino' as StepTab },
    { title: 'Prepare a hosting budget', done: budgetReady, detail: account?.owner_waiver ? t('Owner access covers setup and active hours. No service credits required.') : freeWeek ? t('Free week covers setup and active hours. Check rates before it ends.') : config && account ? [
      t('Table setup + next hour') + ': ' + usd(cashTariffs),
      t('Fee credits apply to eligible fees first') + ': ' + usd(feeCreditCoverage),
      t('Service credits needed') + ': ' + usd(cashBudget),
      t('Service credits available') + ': ' + usd(account.balance_cents),
      t('Tournaments and Spins also use fee credits first at confirmation.'),
    ].join(' · ') : error ? t('Prices or balances unavailable. Refresh before spending.') : t('Loading…'),
      action: budgetReady ? 'View fees' : 'Add credits', to: (budgetReady ? 'my-tables' : 'nervixpay') as StepTab },
    { title: 'Create a free test or paid game', done: games > 0, detail: games ? t('Games') + ': ' + games.toLocaleString(appLocale()) : t('Choose a mode, then review fees and conditions before confirming.'),
      action: 'Game setup', to: 'my-tables' as StepTab },
    { title: 'Invite players', done: entrants > 0, detail: entrants ? t('Players registered') + ': ' + entrants.toLocaleString(appLocale()) : games ? t('Copy the invite link in Games and send it to your players.') : t('Create a game before sending invites or tickets.'),
      action: 'Game setup', to: 'my-tables' as StepTab },
  ], [t, account, budgetReady, freeWeek, cashBudget, cashTariffs, club, config, entrants, error, feeCreditCoverage, games]);
  const completed = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done) || steps[steps.length - 1];
  // Nothing is shown until the account is known, so a finished organizer never sees the list flash by.
  if (completed === steps.length || (!account && !error)) return null;
  if (tab) return error || next.to === tab ? null : <div className="ow-start-line"><p><span>Next action:</span> <button type="button" className="ow-inline-action" onClick={() => onNavigateTab(next.to)}>{next.title} →</button></p></div>;
  return <section className="ow-card ow-start" aria-labelledby="organizer-start-title" aria-busy={loading}>
    <div className="ow-section-top"><div><span className="ow-kicker">START HERE · ORGANIZER</span><h2 id="organizer-start-title">Your first hosted game</h2></div><button type="button" disabled={loading} onClick={() => void load()}>{loading ? 'Checking…' : 'Refresh progress'}</button></div>
    <p><strong>{`${completed} of ${steps.length} ready.`}</strong> Next action: <button type="button" className="ow-inline-action" onClick={() => onNavigateTab(next.to)}>{next.title} →</button></p>
    <progress max={steps.length} value={completed} aria-labelledby="organizer-start-title" />
    {error && <p role="alert">{t(error)}</p>}
    <ol className="ow-checklist">{steps.map((step, index) => <li key={step.title} className={step.done ? 'is-done' : step === next ? 'is-next' : ''} aria-current={step === next ? 'step' : undefined}><span aria-hidden="true">{step.done ? '✓' : index + 1}</span><div><strong>{step.title}</strong><p>{step.detail}</p></div><button type="button" onClick={() => onNavigateTab(step.to)}>{step.action}</button></li>)}</ol>
    <p className="ow-start-note">Need a zero-cost rehearsal? The test opens watch-only and does not seat you or practice bots. <button type="button" className="ow-inline-action" onClick={() => navigate('/?host=cash')}>Create a free Play Money test</button></p>
  </section>;
}
