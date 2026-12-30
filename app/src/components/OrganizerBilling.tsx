import { credits } from './ClubCoupons';
import { localDateTime } from '../lib/localDateTime';
import { FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { organizerChipsApi, cashChips } from '../lib/organizer-chips-api';
import { organizerBillingApi, type OrganizerBillingAccount, type OrganizerBillingConfig } from '../lib/organizer-billing-api';
import { creditEntryName } from '../lib/creditEntryNames';
import { appLocale } from '../lib/appLocale';
import { OrganizerFreeWeek } from './OrganizerFreeWeek';
import { FREE_WEEK_EDIT_LABEL, FREE_WEEK_EDIT_NOTE, FREE_WEEK_EDIT_SAVE_LABEL, FREE_WEEK_HOURS_NOTE, FREE_WEEK_RESCHEDULE_LABEL, FREE_WEEK_START_LABEL, FEE_DECLINED, FREE_WEEK_STARTED_EVENT, askFeeQuestion, paidQuestionOf, type FeeQuestion, freeWeekClaimConfirm, freeWeekEditConfirm, freeWeekRescheduleConfirm, freeWeekStartConfirm, freeWeekTableStatus, sendWithFeeConsent } from '../lib/hostFreeWeek';
import { useFreeWeekCovers } from '../lib/useFreeWeekCovers';
import { newestRequest } from '../lib/newestRequest';
import { useI18n } from '../lib/i18n';
import { SERVICE_CREDITS_DEFINITION, membershipButtonLabel, membershipCharge, type MembershipCharge } from '../lib/moneyClarity';
import { useApp } from '../lib/store';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString(appLocale()) : '—';
/** Which membership an entry paid for; older entries carry none. */
const entryRole = (metadata: string) => { try { return (JSON.parse(metadata) as { role?: string }).role; } catch { return undefined; } };
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request failed.';
/** The two questions for an action the free week waives: which one is asked is decided when it runs. */
const TOP_UP_SECTION_ID = 'service-credit-top-up';

/** Says what a membership click will take from service credits, or what is missing, before the click. */
function MembershipChargeNote({ charge, price, balanceCents, topUp }: { charge: MembershipCharge; price: string; balanceCents: number; topUp: ReactNode }) {
  const { t, lang } = useI18n();
  if (lang !== 'en') return <>
    <p className={charge.affordable ? 'mp-charge-note' : 'mp-charge-note is-short'} role="status">
      {t('Your service credits')}: {usd(balanceCents)} · {t('Membership')}: {price} · {charge.affordable
        ? '→ ' + usd(charge.afterCents)
        : t('Minimum top-up') + ': ' + usd(charge.shortCents)}
    </p>
    {!charge.affordable && topUp}
  </>;
  if (charge.affordable) return <p className="mp-charge-note">Charges {price} from your service credits: {credits(balanceCents)} now, {credits(charge.afterCents)} after.</p>;
  return <><p className="mp-charge-note is-short" role="status">Not enough service credits: you have {credits(balanceCents)} and this costs {price}. Add at least {credits(charge.shortCents)} first.</p>{topUp}</>;
}

export function OrganizerBilling({ userId, role, view = 'all' }: { userId?: number; role?: 'organizer' | 'contributor'; view?: 'all' | 'membership' | 'funding' | 'resources' }) {
  const { navigate } = useApp();
  const membershipView = view === 'all' || view === 'membership';
  const fundingView = view === 'all' || view === 'funding';
  const resourcesView = view === 'all' || view === 'resources';
  const contributorOnly = role === 'contributor';
  const [config, setConfig] = useState<OrganizerBillingConfig | null>(null);
  const [account, setAccount] = useState<OrganizerBillingAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [inviteLinks, setInviteLinks] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [rakes, setRakes] = useState<Record<string, { rakePercent: number; rakeCap: string }>>({});
  const [spinRakes, setSpinRakes] = useState<Record<string, number>>({});
  const [editingTable, setEditingTable] = useState<Record<string, { name: string; sb: string; bb: string; min_buyin: string; max_buyin: string; seats: string; rakePercent: number; rakeCap: string }>>({});
  const keys = useRef(new Map<string, string>());

  const [beginLoad] = useState(newestRequest);
  const load = useCallback(async () => {
    // A load can start while an older one is still in flight, for example after a free-week claim on
    // Overview. Only the newest may write, or a slow older response would bring back the old account.
    const newest = beginLoad();
    setLoading(true); setError('');
    try {
      const nextConfig = await organizerBillingApi.config();
      if (!newest()) return;
      setConfig(nextConfig);
      const nextAccount = userId ? await organizerBillingApi.mine() : null;
      if (newest()) setAccount(nextAccount);
    } catch (failure) { if (newest()) setError(errorText(failure)); }
    finally { if (newest()) setLoading(false); }
  }, [userId, beginLoad]);
  useEffect(() => { void load(); }, [load, view]);

  useEffect(() => {
    const refresh = () => { void load(); };
    // This panel stays mounted, hidden, while Overview is open: a week started there must show here too.
    window.addEventListener('welcome-redeemed',refresh);
    window.addEventListener(FREE_WEEK_STARTED_EVENT, refresh);
    return () => { window.removeEventListener('welcome-redeemed',refresh); window.removeEventListener(FREE_WEEK_STARTED_EVENT, refresh); };
  },[load]);
  const { t, lang } = useI18n();
  const run = async (identity: string, confirmation: FeeQuestion, action: (key: string, freeWeekOnly: boolean) => Promise<unknown>, success: string) => {
    if (busy) return;
    const consent = askFeeQuestion(confirmation, account?.organizer_free_week);
    if (!consent) return;
    const key = keys.current.get(identity) || crypto.randomUUID();
    keys.current.set(identity, key); setBusy(identity); setError(''); setNotice('');
    try {
      if (await sendWithFeeConsent(consent, paidQuestionOf(confirmation), (freeWeekOnly) => action(key, freeWeekOnly)) === FEE_DECLINED) return;
      if (identity.startsWith('subscribe:')) window.dispatchEvent(new Event('membership-paid'));
      if (identity === 'free-week') window.dispatchEvent(new Event(FREE_WEEK_STARTED_EVENT));
      keys.current.delete(identity); setNotice(success); try { await load(); } catch { setError('The action succeeded, but the data did not reload. Select Refresh.'); } }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  };
  const enforced = config?.mode === 'enforce';
  const tariffs = config?.tariffs;
  const playerFee = config?.ecosystem_tariffs;
  const hourPrice = account?.cash_usage?.next_hour_cents ?? tariffs?.cash_hour ?? 500;
  const membershipPrice = tariffs?.membership || 900;
  const charge = account ? membershipCharge(membershipPrice, account.balance_cents) : null;
  const freeWeekOn = useFreeWeekCovers(account?.organizer_free_week);
  // The rendered value can be stale by the time a button is pressed: `run` rechecks the week for each action.
  const freeOrPaid = (free: string, paid: string) => ({ free, paid });
  const noFee = (question: string, paid: string) => ({ noFee: question, paid });
  const fundingReference = userId ? `openpoker:user:${userId}` : '';
  const openFunding = (url: string, amountCents: number) => {
    if (!userId || !config?.manual_funding.enabled) return;
    const checkout = new URL(url);
    checkout.searchParams.set('ref', fundingReference);
    window.open(checkout.toString(), '_blank', 'noopener,noreferrer');
    setNotice(`Checkout opened for ${usd(amountCents)}. After payment, the operator verifies the receipt before adding service credits. Opening, returning from, or closing NervixPay does not confirm payment or credit the account automatically.`);
  };
  // Membership is only shown without the top-up section in the Organizer workspace, where top-ups have their own tab.
  const topUpControl = !config?.manual_funding.enabled ? <p>Top-ups are not configured here. Contact <a href="#/support">Support</a> about adding service credits.</p>
    : fundingView ? <button type="button" className="mp-button mp-button-secondary" onClick={() => document.getElementById(TOP_UP_SECTION_ID)?.scrollIntoView({ block: 'start' })}>Add service credits</button>
    : <a className="mp-button mp-button-secondary" href="#/organiser?tab=nervixpay">Add service credits</a>;

  if (loading && !config) return <section className="mp-account-panel" aria-busy="true"><p>Loading…</p></section>;
  return <section id={contributorOnly ? 'creator-membership' : undefined} className="mp-account-panel" aria-label={contributorOnly ? "Creator membership and credits" : "Organizer credits and services"}>
    <div className="mp-section-heading"><div><span className="mp-eyebrow">{contributorOnly ? 'CREATOR MEMBERSHIP' : 'ORGANIZER SERVICES'}</span><h2>{view === 'funding' ? 'Service credits & payment history' : view === 'resources' ? 'Your games & table controls' : view === 'membership' ? 'Your plan' : contributorOnly ? [t('Membership'), t('Your service credits')].join(' · ') : 'Service credits, memberships, and resources'}</h2></div><button type="button" className="mp-button mp-button-secondary" disabled={loading || Boolean(busy)} onClick={() => void load()}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    {contributorOnly && !account?.owner_waiver && config && <p>{t('CREATOR MEMBERSHIP')} · {usd(config.tariffs.membership)} · {t('One calendar month, manual renewal. Local tests are free. Submission requires membership and an approved publisher. Commission credits are separate.')}</p>}
    {!contributorOnly && !account?.owner_waiver && view !== 'funding' && config && <details open><summary>Membership and game fees</summary><p>Cash {usd(config.tariffs.cash_setup)} setup + $5–$1/hour while the table is active; tournament {usd(config.tariffs.tournament_setup)} setup + {usd(config.tariffs.reschedule)} rescheduling; Spin &amp; Go {usd(config.tariffs.spin_setup)} setup + {usd(config.tariffs.reschedule)} rescheduling. Membership costs {usd(config.tariffs.membership)} per calendar month.</p></details>}
    {!enforced && <div className="mp-notice" role="status">Service credit billing is not active on this installation. Debit controls are disabled and existing hosting continues in legacy mode.</div>}
    {error && <div className="mp-notice mp-notice-error" role="alert">{error}</div>}
    {notice && <div className="mp-notice mp-notice-success" role="status">{notice}</div>}
    {!userId ? <p>Sign in to view your balance and resources.</p> : account && <>
      {account.owner_waiver && <div className="mp-notice mp-notice-success">Owner access · Organizer, Creator, Squeeze 3D and hosting fees are covered. Your credits stay available for other purchases.</div>}
      {!account.owner_waiver && membershipView && account.organizer_free_week && <OrganizerFreeWeek week={account.organizer_free_week} busy={busy === 'free-week'}
        onStart={() => void run('free-week', freeWeekClaimConfirm(account.organizer_free_week?.days ?? 7, t), () => organizerBillingApi.startFreeWeek(), 'Your free week has started. Every plugin is free for 7 days.')} />}
      <div className="mp-account-grid"><article><strong>{lang === 'en' ? credits(account.balance_cents) : (account.balance_cents / 100).toLocaleString(appLocale(), {maximumFractionDigits: 2})}</strong><p>Your service credits</p><p>{SERVICE_CREDITS_DEFINITION}</p></article>{account.fee_credit_cents > 0 && <article><strong>{credits(account.fee_credit_cents)}</strong><p>Hosting fee allowance · used before service credits for setup, hourly hosting, rescheduling, table edits and tournament player fees. It does not pay for membership.</p></article>}{!account.owner_waiver && membershipView && (role ? [role] : ['organizer', 'contributor'] as const).map((role) => <article key={role}><strong>{role === 'organizer' ? 'Organizer' : 'Creator'}</strong><p>{account.memberships[role].active ? [t('Active'), when(account.memberships[role].expires_at)].join(' → ') : 'Inactive'}</p>{enforced && charge && (charge.affordable || !(role === 'organizer' && freeWeekOn)) && <MembershipChargeNote charge={charge} price={usd(membershipPrice)} balanceCents={account.balance_cents} topUp={topUpControl} />}
        <button type="button" className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || !charge?.affordable} onClick={() => void run(`subscribe:${role}`, lang === 'en' ? `Charge ${usd(membershipPrice)} for one month of ${role === 'organizer' ? 'Organizer' : 'Creator'} membership?` : [t(role === 'organizer' ? 'Organizer' : 'Creator'), t(account.memberships[role].active ? 'Renew for one month' : 'Activate for one month'), t('Your service credits') + ' −' + usd(membershipPrice) + '?'].join(' · '), (key) => organizerBillingApi.subscribe(role, key), 'Membership updated.')}>{busy === `subscribe:${role}` ? 'Processing…' : lang === 'en' ? membershipButtonLabel(account.memberships[role].active, usd(membershipPrice)) : t(account.memberships[role].active ? 'Renew for one month' : 'Activate for one month') + ' · ' + usd(membershipPrice)}</button>
        {role === 'organizer' && (account.memberships.organizer.active || account.organizer_auto_renew) && <>
          <p>Auto-renewal is {account.organizer_auto_renew ? 'on' : 'off'}. Each month costs {usd(membershipPrice)} in service credits at expiry. If your service credits are too low then, renewal stops.</p>
          <button type="button" className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy)}
            onClick={() => void run('auto-renew', account.organizer_auto_renew ? 'Stop automatic renewal? Your prepaid time stays active.' :
              `Renew Organizer every month for ${usd(membershipPrice)} from service credits at expiry? No external payment will be taken.`,
              () => organizerBillingApi.autoRenew(!account.organizer_auto_renew, membershipPrice), 'Renewal preference updated.')}>
            {account.organizer_auto_renew ? 'Turn off auto-renewal' : 'Turn on auto-renewal'}
          </button>
        </>}
      </article>)}</div>
      {!contributorOnly && membershipView && account.casino && <section className="mp-account-panel" aria-label="Your Organizer casino">
        <h3>Your casino is ready</h3>
        <p>Your Organizer subscription includes <strong>{account.casino.url}</strong>. Manage the club, invite players, and add compatible products from Marketplace.</p>
        <div className="mp-account-actions">
          <button type="button" className="mp-button mp-button-primary" onClick={() => navigate(account.casino!.previewPath)}>Open my casino</button>
          <button type="button" className="mp-button mp-button-secondary" onClick={async () => {
            setError(''); setNotice('');
            try {
              await navigator.clipboard.writeText(account.casino!.url);
              setNotice('Casino link copied.');
            } catch {
              setError('Select the casino link below and copy it manually.');
            }
          }}>Copy casino link</button>
          <button type="button" className="mp-button mp-button-secondary" onClick={() => navigate(account.casino!.marketplacePath)}>Browse Marketplace</button>
        </div>
      </section>}
      {fundingView && config?.manual_funding.enabled && <section id={TOP_UP_SECTION_ID} aria-label="Manual service credit funding">
        <h3>Add service credits through NervixPay</h3>
        <p>A person checks each payment before the credits appear here, so pay before you need them. Service credits are not player deposits or Cash Chips. Then activate your membership in the Membership tab.</p>
        <p>Displayed merchant: <strong>{config.manual_funding.merchant_display}</strong> (shared account {config.manual_funding.settlement_account_display}). Accepted assets: {config.manual_funding.assets?.join(' or ')}. Reference sent to NervixPay: <code>{fundingReference}</code>. Your email address is not sent.</p>
        <div className="mp-account-grid">{config.manual_funding.links.map((link) => <article key={link.amount_cents}><strong>{usd(link.amount_cents)}</strong><p>in service credits, once your payment is checked</p><button type="button" className="mp-button mp-button-secondary" onClick={() => openFunding(link.url, link.amount_cents)}>Open {usd(link.amount_cents)} payment</button></article>)}</div>
        <p>Keep the receipt and order reference. If a verified payment is missing from the balance, contact platform <a href="#/support">Support</a> and include the receipt and <code>{fundingReference}</code>.</p>
      </section>}
      {fundingView && !config?.manual_funding.enabled && <p role="status">NervixPay top-ups are not configured. Contact support before paying. <a href="#/support">Support</a></p>}
      {!contributorOnly && resourcesView && <>
      <p>The Cash rate decreases with lifetime paid hours across all your tables (fewer hours = higher rate, more hours = lower rate, with a hard <strong>$1.00/hour minimum floor</strong> — never free): {config?.tariffs.cash_hour_tiers.map((tier, index, tiers) => `${index === 0 ? 1 : (tiers[index - 1].through || 0) + 1}${tier.through === null ? '+' : `–${tier.through}`} hours: ${usd(tier.cents)}/hour`).join('; ')}. Each active table uses one hour starting when the first card is dealt or manually started.</p>
      {account.cash_usage && (freeWeekOn ? <p aria-label="Cash hourly rate">{FREE_WEEK_HOURS_NOTE}</p> : <p aria-label="Cash hourly rate">Paid hours: <strong>{account.cash_usage.paid_hours}</strong> · Next hour (#{account.cash_usage.next_hour}): <strong>{usd(hourPrice)}</strong>{account.cash_tier?.hours_until_next_discount && account.cash_tier.next_discount_cents ? <> · <strong>{account.cash_tier.hours_until_next_discount}</strong> hour(s) until {usd(account.cash_tier.next_discount_cents)}/hr</> : account.cash_tier?.at_floor ? <> · At hard minimum floor ({usd(account.cash_tier.floor_cents)}/hr)</> : null}. Resuming within an already-paid period is free.</p>)}
      <h3>Hosted resources</h3>
      {!account.tables.some(table => table.game !== 'spingold') ? <p>You do not have any private tables yet.</p> : <ul className="mp-account-list">
        {account.tables.filter(table => table.game !== 'spingold').map((table) => { const rake = rakes[table.id] || { rakePercent: table.rakePercent, rakeCap: String(table.rakeCap) }; const paid = !table.session?.active && Date.parse(table.session?.paid_until || '') > Date.now(); const editDraft = editingTable[table.id]; const startFee = `Start “${table.name}” and prepay ${usd(hourPrice)} for the next hour?`; return <li key={table.id}><div><strong>{table.name}</strong><p>Table ID: <code>{table.id}</code> · Cash · {freeWeekOn ? freeWeekTableStatus(table.session?.active ? 'active' : paid ? 'stopped' : 'ready') : table.session?.active ? `active, paid until ${when(table.session.paid_until)}` : paid ? `stopped, paid until ${when(table.session?.paid_until)}` : 'ready (charges Hour 1 on first card dealt or Start)'}</p></div><button type="button" className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy)} onClick={() => table.session?.active ? void run(`cash-stop:${table.id}`, `Stop “${table.name}”? There are no refunds; paid time remains available until ${when(table.session.paid_until)}.`, () => organizerBillingApi.stopCash(table.id), 'Table stopped.') : void run(`cash-start:${table.id}`, paid ? noFee(`Resume “${table.name}” free within the paid period ending ${when(table.session?.paid_until)}?`, startFee) : freeOrPaid(freeWeekStartConfirm(table.name, t), startFee), (key, freeWeekOnly) => organizerBillingApi.startCash(table.id, key, freeWeekOnly), 'Table started.')}>{table.session?.active ? 'Stop' : paid ? 'Resume free' : freeWeekOn ? FREE_WEEK_START_LABEL : `Start (${usd(hourPrice)})`}</button>
          <button type="button" className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || Boolean(table.session?.active)} onClick={() => setEditingTable((cur) => cur[table.id] ? (() => { const copy = { ...cur }; delete copy[table.id]; return copy; })() : { ...cur, [table.id]: { name: table.name, sb: String(table.sb ?? 50), bb: String(table.bb ?? 100), min_buyin: String(table.min_buyin), max_buyin: String(table.max_buyin ?? table.min_buyin * 5), seats: String(table.seats), rakePercent: table.rakePercent, rakeCap: String(table.rakeCap) } })}>{editDraft ? 'Cancel edit' : freeWeekOn ? FREE_WEEK_EDIT_LABEL : 'Edit table ($2 · New ID)'}</button>
          {editDraft && <form aria-label={`Edit ${table.name}`} className="mp-rake-form" onSubmit={(event) => {
            event.preventDefault();
            void run(`cash-edit:${table.id}:${editDraft.name}:${editDraft.sb}:${editDraft.bb}:${editDraft.min_buyin}:${editDraft.max_buyin}:${editDraft.seats}:${editDraft.rakePercent}:${editDraft.rakeCap}`,
              freeOrPaid(freeWeekEditConfirm(table.name, table.id, t), `Edit “${table.name}” for $2.00 in service credits? This retires Table ID ${table.id} and mints a NEW immutable Table ID.`),
              (key, freeWeekOnly) => organizerBillingApi.editCashTable(table.id, {
                name: editDraft.name, sb: Number(editDraft.sb), bb: Number(editDraft.bb),
                min_buyin: Number(editDraft.min_buyin), max_buyin: Number(editDraft.max_buyin),
                seats: Number(editDraft.seats), rakePercent: editDraft.rakePercent, rakeCap: Number(editDraft.rakeCap), idempotencyKey: key,
              }, freeWeekOnly), 'Table edited and new immutable Table ID issued.');
          }}>
            <p>{freeWeekOn ? FREE_WEEK_EDIT_NOTE : <>Editing settings charges <strong>$2.00</strong> in service credits and mints a <strong>new immutable Table ID</strong>.</>}</p>
            <label>Name<input className="admin-input" required maxLength={40} value={editDraft.name} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, name: e.target.value } }))} /></label>
            <label>Small Blind<input className="admin-input" type="number" min={1} required value={editDraft.sb} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, sb: e.target.value } }))} /></label>
            <label>Big Blind<input className="admin-input" type="number" min={1} required value={editDraft.bb} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, bb: e.target.value } }))} /></label>
            <label>Min Buy-in<input className="admin-input" type="number" min={1} required value={editDraft.min_buyin} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, min_buyin: e.target.value } }))} /></label>
            <label>Max Buy-in<input className="admin-input" type="number" min={1} required value={editDraft.max_buyin} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, max_buyin: e.target.value } }))} /></label>
            <label>Seats<input className="admin-input" type="number" min={2} max={9} required value={editDraft.seats} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, seats: e.target.value } }))} /></label>
            <label>Rake (%)<select className="admin-select" value={editDraft.rakePercent} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, rakePercent: Number(e.target.value) } }))}>{[1, 2, 3, 4, 5].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label>
            <label>Rake cap<input className="admin-input" type="number" min={1} required value={editDraft.rakeCap} onChange={(e) => setEditingTable((c) => ({ ...c, [table.id]: { ...editDraft, rakeCap: e.target.value } }))} /></label>
            <button className="mp-button mp-button-primary" disabled={!enforced || Boolean(busy)}>{freeWeekOn ? FREE_WEEK_EDIT_SAVE_LABEL : <>Save &amp; mint new Table ID ($2.00)</>}</button>
          </form>}
          {Boolean(table.chip_economy) && <form aria-label={`Rake for ${table.name}`} className="mp-rake-form" onSubmit={(event) => {
            event.preventDefault();
            void run(`rake:${table.id}:${rake.rakePercent}:${rake.rakeCap}`, `Save ${rake.rakePercent}% rake with a ${rake.rakeCap} Cash Chip cap per hand for “${table.name}”?`, () => organizerBillingApi.setCashRake(table.id, rake.rakePercent, Number(rake.rakeCap)), 'Rake saved.');
          }}>
            <p>Current rake: <strong>{table.rakePercent}%</strong> · Cap: <strong>{table.rakeCap.toLocaleString(appLocale())} Cash Chips/hand</strong>. Change it only while the table is stopped and empty.</p>
            <label>Rake (%)<select aria-label={`Rake (%) for ${table.name}`} className="admin-select" value={rake.rakePercent} disabled={!enforced || Boolean(busy) || Boolean(table.session?.active)} onChange={(event) => setRakes((current) => ({ ...current, [table.id]: { ...rake, rakePercent: Number(event.target.value) } }))}>{[1, 2, 3, 4, 5].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label>
            <label>Per-hand cap (Cash Chips)<input aria-label={`Rake cap for ${table.name}`} className="admin-input" type="number" min={1} max={9000000000} step={1} required value={rake.rakeCap} disabled={!enforced || Boolean(busy) || Boolean(table.session?.active)} onChange={(event) => setRakes((current) => ({ ...current, [table.id]: { ...rake, rakeCap: event.target.value } }))} /></label>
            <button className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || Boolean(table.session?.active)}>Save rake</button>
          </form>}
        </li>; })}
      </ul>}
      <section className="mp-tournament-manager" aria-label="Spin & Go Manager">
        <h3>Spin &amp; Go Manager</h3>
        <p>Three players fund one winner-takes-all Cash Chip pool. Setup costs {usd(tariffs?.spin_setup ?? 300)}; changing an unstarted schedule costs {usd(tariffs?.reschedule ?? 100)}. There is no hourly charge or jackpot reserve.</p>
        <p>Buy and transfer prepaid entry tickets in this workspace. Each ticket works only at its named table and organizer. It does not reserve a seat. The oldest matching ticket is used before wallet chips; leaving before play refunds Cash Chips. Unused tickets can be refunded by their current holder.</p>
        {!account.tables.some(table => table.game === 'spingold') ? <p>No hosted Spin &amp; Go tables yet.</p> : <ul className="mp-account-list">{account.tables.filter(table => table.game === 'spingold').map(table => {
          const round = table.spinRound, active = round && ['waiting', 'committed', 'disputed'].includes(round.state);
          const start = starts[`spin:${table.id}`] || (table.schedule?.start_at ? localDateTime(table.schedule.start_at) : '');
          const canReschedule = enforced && !table.occupied && !table.schedule?.started_at && Date.parse(table.schedule?.start_at || '') > Date.now();
          const outcome = round?.outcome ? JSON.parse(round.outcome) as { payoutModel?: string; multiplier?: number; prizePool: number; prizes: number[]; rakePercent?: number; rakeAmount?: number; entryTotal?: number } : null;
          const savedRakePercent = table.rakePercent ?? 5, rakePercent = spinRakes[table.id] ?? savedRakePercent;
          const entryTotal = table.min_buyin * 3, savedRakeAmount = entryTotal * savedRakePercent / 100, savedPrize = entryTotal - savedRakeAmount;
          const draftRakeAmount = entryTotal * rakePercent / 100;
          const link = `#/table/${encodeURIComponent(table.id)}?observe=1`;
          return <li key={table.id} aria-label={`Manage ${table.name}`}>
            <div><strong>{table.name}</strong><p>{table.seats} seats · Entry {cashChips(table.min_buyin)} · {table.occupied} seated · Launch {when(table.schedule?.start_at)}</p></div>
            <p>Latest round: <strong>{round?.state || 'entries closed'}</strong>. Current terms: Pool {cashChips(entryTotal)} · Rake {cashChips(savedRakeAmount)} ({savedRakePercent}%) · Winner prize {cashChips(savedPrize)}. Launch is the earliest start; play begins when all three funded seats are filled.</p>
            {rakePercent !== savedRakePercent && <p>Draft preview: Rake {cashChips(draftRakeAmount)} ({rakePercent}%) · Winner prize {cashChips(entryTotal - draftRakeAmount)}.</p>}
            {outcome && (outcome.payoutModel === 'pooled'
              ? <p>Stored pooled outcome: Pool {cashChips(outcome.entryTotal ?? entryTotal)} · Rake {cashChips(outcome.rakeAmount ?? savedRakeAmount)} · Winner {cashChips(outcome.prizes?.[0] ?? outcome.prizePool)}.</p>
              : <p>Stored legacy draw: {outcome.multiplier}× · Pool {cashChips(outcome.prizePool)} · Places 1–3: {outcome.prizes.map(cashChips).join(' / ')}.</p>)}
            <form aria-label={`Spin rake for ${table.name}`} className="mp-rake-form" onSubmit={(event) => { event.preventDefault(); void run(`spin-rake:${table.id}:${rakePercent}`, `Save ${rakePercent}% rake for “${table.name}”?`, () => organizerBillingApi.setSpinRake(table.id, rakePercent), 'Spin rake saved.'); }}>
              <label>Rake (%)<select className="admin-select" value={rakePercent} disabled={!enforced || Boolean(busy) || Boolean(active) || Boolean(table.occupied)} onChange={(event) => setSpinRakes((current) => ({ ...current, [table.id]: Number(event.target.value) }))}>{[2, 3, 4, 5].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label>
              <button className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || Boolean(active) || Boolean(table.occupied)}>Save rake</button>
            </form>
            <a className="mp-button mp-button-secondary" href={link}>Open Spin table</a>
            <label>Invite link<input className="admin-input" aria-label={`Invite for ${table.name}`} readOnly value={`${location.origin}/${link}`} onFocus={event => event.target.select()} /></label>
            <form onSubmit={event => { event.preventDefault(); const time = Date.parse(start); if (!Number.isFinite(time) || time <= Date.now()) { setError('Choose a future Spin launch time.'); return; } const startAt = new Date(time).toISOString(); void run(`spin:${table.id}:${startAt}`, freeOrPaid(freeWeekRescheduleConfirm(table.name, undefined, t), `Reschedule “${table.name}” for ${usd(tariffs?.reschedule ?? 100)}?`), (key, freeWeekOnly) => organizerBillingApi.reschedule('spin', table.id, startAt, key, freeWeekOnly), 'Spin launch rescheduled.'); }}>
              <input className="admin-input" type="datetime-local" aria-label={`New start for ${table.name}`} required value={start} disabled={!canReschedule || Boolean(busy)} onChange={event => setStarts(current => ({ ...current, [`spin:${table.id}`]: event.target.value }))} />
              <button className="mp-button mp-button-secondary" disabled={!canReschedule || Boolean(busy)}>{freeWeekOn ? FREE_WEEK_RESCHEDULE_LABEL : `Reschedule (${usd(tariffs?.reschedule ?? 100)})`}</button>
            </form>
            <button className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || Boolean(active)} onClick={() => void run(`entries:${table.id}`, `Open entries for “${table.name}”?`, () => organizerChipsApi.startSpin(table.id), 'Entries opened.')}>Open entries</button>
            <button className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy) || round?.state !== 'waiting' || Boolean(table.occupied)} onClick={() => void run(`cancel-spin:${table.id}`, 'Close the empty waiting round? Unused entry tickets remain refundable.', () => organizerChipsApi.cancelSpin(table.id), 'Waiting entries closed.')}>Close waiting entries</button>
            <button className="mp-button mp-button-secondary" disabled={!enforced || Boolean(busy)} onClick={() => void run(`spin-ticket:${table.id}`, `Buy one entry ticket for ${cashChips(table.min_buyin)}? It does not reserve a seat.`, key => organizerChipsApi.buySpinTicket(table.id, key), 'Ticket issued. Refresh Cash Chips below to transfer or use it.')}>Buy entry ticket</button>
            <button className="mp-button mp-button-secondary" disabled={Boolean(busy) || Boolean(table.occupied) || Boolean(round && ['committed', 'disputed'].includes(round.state))} onClick={() => void run(`close-spin:${table.id}`, `Close “${table.name}”? Unused tickets refund to their current holders. Service fees are not refunded.`, () => api.deleteHostTable(table.id), 'Spin table closed; unused tickets refunded.')}>Close empty table</button>
          </li>;
        })}</ul>}
      </section>
      <section className="mp-tournament-manager" aria-label="Tournament Manager">
        <h3>Tournament Manager</h3>
        <p>An event costs {usd(tariffs?.tournament_setup ?? 500)} to create{playerFee && <>, plus {usd(playerFee.tournament_player_cents)} for each player when it starts ({usd(playerFee.tournament_player_volume_cents)} from {playerFee.tournament_player_volume_threshold} players)</>}. A new start time costs {usd(tariffs?.reschedule ?? 100)}.</p>
        <p>Cash Chip events are freezeouts: registration closes at the scheduled start, with at least two entrants required. Players enter a free event from its lobby or your invite link. An event with a chip entry needs a ticket for that event from Transfers. Tournament stacks are not wallet balances.</p>
        <p>In chip events, the buy-in funds prizes; the entry fee is removed from circulation when play starts. Standard payouts: 50% / 30% / 20% for three or more entrants; 62.5% / 37.5% for two. The lobby shows exact prizes, including rounding. Bounty prizes require an additional reserve from the organizer.</p>
        {!account.tournaments.length ? <p>No hosted tournaments yet.</p> : <ul className="mp-account-list">{account.tournaments.map((tournament) => {
          const start = starts[`tournament:${tournament.id}`] || localDateTime(tournament.start_at);
          const canReschedule = enforced && tournament.status === 'registering' && Date.parse(tournament.start_at) > Date.now();
          const unit = tournament.chip_economy ? 'Cash Chips' : 'play-money cents';
          const link = `#/tournaments?id=${encodeURIComponent(tournament.id)}`;
          const short = account.entrant_fees?.find(row => row.id === tournament.id && row.short_cents > 0);
          return <li key={tournament.id} aria-label={`Manage ${tournament.name}`}>
            <div><strong>{tournament.name}</strong><p>{tournament.format} · {tournament.mode} · {tournament.status} · {when(tournament.start_at)}</p></div>
            <p>{tournament.entrants} / {tournament.max_players} entrants · {tournament.buyin + tournament.fee === 0 ? 'Free entry' : <>Ticket: {(tournament.buyin + tournament.fee).toLocaleString(appLocale())} {unit} ({tournament.buyin.toLocaleString(appLocale())} buy-in + {tournament.fee.toLocaleString(appLocale())} fee)</>} · Starting stack: {tournament.starting_stack.toLocaleString(appLocale())} tournament chips · Blind levels: {tournament.blind_speed} minutes.</p>
            {tournament.bounty > 0 && <p>Bounty: {tournament.bounty.toLocaleString(appLocale())} {unit} per entrant, reserved separately at the start.</p>}
            {short && <p className="mp-charge-note is-short" role="status">Player fees at the start: {usd(short.fee_cents)}. Add at least {usd(short.short_cents)} in service credits before then, or the event cannot start. <a href="#/organiser?tab=nervixpay">Add service credits</a></p>}
            {!!tournament.podium?.length && <><h4>Final standings</h4><ol className="mp-podium">{tournament.podium.map(row => <li key={row.place} value={row.place}><b translate="no">{row.nick}</b>{row.payout > 0 && <span> · {cashChips(row.payout)}</span>}</li>)}</ol></>}
            <a className="mp-button mp-button-secondary" href={link}>Open tournament lobby</a>
            {tournament.status !== 'completed' && <>
            {inviteLinks[tournament.id] ? <label>Invite link<input className="admin-input" aria-label={`Invite for ${tournament.name}`} readOnly value={inviteLinks[tournament.id]} onFocus={event => event.target.select()} /></label>
              : <button type="button" onClick={async () => {
                try { const url = await api.tournamentInviteLink(tournament.id); setInviteLinks(prev => ({ ...prev, [tournament.id]: url })); }
                catch (failure) { setError(errorText(failure)); }
              }}>Show tournament invite</button>}
            <form onSubmit={(event: FormEvent) => {
              event.preventDefault(); const time = Date.parse(start);
              if (!Number.isFinite(time) || time <= Date.now()) { setError('Choose a future tournament start time.'); return; }
              const startAt = new Date(time).toISOString();
              void run(`tournament:${tournament.id}:${startAt}`, freeOrPaid(freeWeekRescheduleConfirm(tournament.name, when(startAt), t), `Confirm ${usd(tariffs?.reschedule ?? 100)} to reschedule “${tournament.name}” to ${when(startAt)}?`), (key, freeWeekOnly) => organizerBillingApi.reschedule('tournament', tournament.id, startAt, key, freeWeekOnly), 'Tournament rescheduled.');
            }}><input aria-label={`New start for ${tournament.name}`} className="admin-input" type="datetime-local" required value={start} disabled={!canReschedule || Boolean(busy)} onChange={event => setStarts(current => ({ ...current, [`tournament:${tournament.id}`]: event.target.value }))} /><button className="mp-button mp-button-secondary" disabled={!canReschedule || Boolean(busy)}>{freeWeekOn ? FREE_WEEK_RESCHEDULE_LABEL : `Reschedule (${usd(tariffs?.reschedule ?? 100)})`}</button></form>
            <button type="button" className="mp-button mp-button-secondary" disabled={Boolean(busy) || tournament.status !== 'registering'} onClick={() => void run(`cancel-tournament:${tournament.id}`, `Cancel “${tournament.name}”? Issued and registered Cash Chip tickets are refunded to their current holders. Setup and rescheduling service fees are not automatically refunded.`, () => api.deleteHostTournament(tournament.id), 'Tournament cancelled. Refresh the Cash Chips panel to see ticket refunds.')}>Cancel tournament</button>
            </>}
          </li>;
        })}</ul>}
      </section>
      </>}
      {fundingView && <><h3>Service credit history</h3>
      {!account.ledger?.length ? <p>No recorded transactions.</p> : <ul className="mp-account-list">{account.ledger.map((entry) => <li key={entry.id}><div className="mp-account-row"><strong>{creditEntryName(entry.kind, entryRole(entry.metadata))}</strong><strong>{entry.amount_cents > 0 ? '+' : ''}{credits(entry.amount_cents)}</strong></div><time>{when(entry.created_at)}{entry.resource_id ? ` · ${entry.resource_id}` : ''}</time></li>)}</ul>}
      </>}
    </>}
  </section>;
}
