import { useEffect, useRef, useState, type ReactNode } from 'react';
import { contributorApi, type Contribution } from '../lib/contributor-api';
import { useApp } from '../lib/store';
import type { PublisherAccount } from '../lib/marketplace-api';
import { useCreatorAccount } from '../lib/useCreatorAccount';
import { PLUGIN_ID_PATTERN } from '../lib/contributorRules';
import '../contributor.css';

const REPO = 'https://github.com/OpenPoker4all/OpenPoker';
const MAX_OFFER_CENTS = 9_000_000_000;
// Both targets are sibling panels on the Creator Studio page, the only place this workspace is shown to creators.
const showPanel = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start' });

type StepState = { done: boolean; label: string };
function Step({ title, state, children }: { title: string; state?: StepState; children: ReactNode }) {
  return <li className={state?.done ? 'is-done' : undefined}>
    <strong>{title}</strong> {state && <span className="contributor-step-state">{state.done && <span aria-hidden="true">✓ </span>}{state.label}</span>} {children}
  </li>;
}

const PUBLISHER_STEP: Record<NonNullable<PublisherAccount['publisher']>['status'], string> = {
  pending: 'Waiting for the team', approved: 'Approved', suspended: 'Suspended', rejected: 'Rejected',
};

/** The server refuses a submission without the first two; show where the creator stands before they fill in the form. */
function SubmissionRequirements({ userId, submitted }: { userId: number; submitted: boolean }) {
  const { account } = useCreatorAccount(userId);
  const status = account?.publisher?.status;
  // No status is shown until the account has loaded: an unknown step is not an open one.
  const membership = account ? { done: account.membership_active, label: account.membership_active ? 'Active' : 'Not active' } : undefined;
  const publisher = account ? { done: status === 'approved', label: status ? PUBLISHER_STEP[status] : 'Not registered' } : undefined;
  const ready = !!membership?.done && !!publisher?.done;
  return <section className="contributor-steps" aria-labelledby="contributor-steps-title">
    <h3 id="contributor-steps-title">{ready ? 'You can submit' : 'Before you can submit'}</h3>
    <ol>
      <Step title="Creator membership." state={membership}>{!membership?.done && <>Activate it with service credits. <button type="button" className="mp-button mp-button-secondary" onClick={() => showPanel('creator-membership')}>Go to membership</button></>}</Step>
      <Step title="Approved publisher profile." state={publisher}>{!publisher?.done && <>{status ? '' : 'Register it, then wait for the team to approve it. '}<button type="button" className="mp-button mp-button-secondary" onClick={() => showPanel('marketplace-publisher-title')}>Go to publisher profile</button></>}</Step>
      <Step title="A tested pull request." state={submitted ? { done: true, label: 'Submitted' } : undefined}>{!submitted && 'Then submit it with the form below. Submitting is free.'}</Step>
    </ol>
  </section>;
}

function offerCents(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_OFFER_CENTS ? cents : null;
}

export function ContributorWorkspace({ admin = false }: { admin?: boolean }) {
  const { user } = useApp();
  const [rows, setRows] = useState<Contribution[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [form, setForm] = useState({ pluginId: '', prUrl: '', notes: '' });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [offerConfirmed, setOfferConfirmed] = useState<Record<string, boolean>>({});
  const [offerPrices, setOfferPrices] = useState<Record<string, string>>({});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setRows([]); setError('');
    if (!user || user.is_guest) return;
    contributorApi.list(admin).then((data) => {
      if (!cancelled) { setRows(data.submissions); }
    }).catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load submissions.'); });
    return () => { cancelled = true; };
  }, [user?.id, admin, refresh]);
  async function action(work: () => Promise<unknown>, message: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); setRefresh((n) => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); }
    finally { lock.current = false; setBusy(false); }
  }
  if (!user || user.is_guest) return <p>Sign in to a registered account to view your Creator workspace.</p>;
  return <section id={admin ? undefined : 'creator-submissions'} className="contributor-workspace" aria-label={admin ? 'Creator review queue' : 'Creator workspace'}>
    <h2>{admin ? 'Creator review queue' : 'Build and test in Play Money'}</h2>
    {!admin && <>
      <SubmissionRequirements userId={user.id} submitted={rows.some((row) => ['submitted', 'approved', 'published'].includes(row.status))} />
      <p>Develop browser features, server rules and new games in your own clone. Local development and Play Money testing are free. Submitting for official review requires an active $9/month Creator membership and an approved publisher profile registered to this account.</p>
      <ol><li>Canonical setup from the repository root: <code>node openpoker.mjs doctor</code>, then <code>node openpoker.mjs setup</code>, then <code>node openpoker.mjs sandbox</code>. The older <code>cd app &amp;&amp; pnpm sandbox</code> command starts the same sandbox after dependencies are already installed.</li><li>Implement your feature, add tests and a free Play Money entry point.</li><li>Open a ready-for-review GitHub PR targeting OpenPoker <code>main</code>. Submit the exact commit only after its PR CI passes.</li><li>After the PR is merged, its plugin registration must be included in the running release before an admin can publish the free listing.</li></ol>
      <p><a href={`${REPO}/blob/main/docs/CONTRIBUTOR_SANDBOX.md`} target="_blank" rel="noreferrer">Creator guide</a> · <a href={`${REPO}/compare`} target="_blank" rel="noreferrer">Open a pull request</a></p>
      <p>Local testing, PR merge, release registration, listing publication, and any paid offer are separate decisions. None guarantees a sale or earnings. These records belong to this installation.</p>
      <form onSubmit={(event) => { event.preventDefault(); void action(() => contributorApi.submit(form), 'Commit submitted for review.'); }}>
        <fieldset disabled={busy}>
          <legend>Submit a tested contribution</legend>
          <label>Plugin ID<input required pattern={PLUGIN_ID_PATTERN} title="Lowercase letters, numbers and hyphens, starting with a letter" maxLength={61} value={form.pluginId} onChange={(e) => setForm({ ...form, pluginId: e.target.value })} /></label>
          <label>OpenPlayers pull request URL<input required type="url" maxLength={160} placeholder={`${REPO}/pull/123`} value={form.prUrl} onChange={(e) => setForm({ ...form, prUrl: e.target.value })} /></label>
          <label>Testing instructions and results<textarea required maxLength={4000} rows={4} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          <button className="mp-button mp-button-primary" type="submit">Submit for approval</button>
        </fieldset>
      </form>
    </>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="contributor-heading"><h3>{admin ? 'Submitted versions' : 'My submissions and activated plugins'}</h3><button type="button" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>Refresh</button></div>
    {!rows.length && <p>No submissions yet.</p>}
    {rows.map((row) => <article key={row.id}>
      <h4>{row.plugin_id} <span>· {row.status}</span></h4>
      <p><a href={`${REPO}/pull/${row.pr_number}`} target="_blank" rel="noreferrer">PR #{row.pr_number}</a> · <a href={row.proof.ci_url} target="_blank" rel="noreferrer">Verified CI</a> · <code>{row.head_sha}</code></p>
      <p>GitHub author: {row.proof.author}{admin ? ` · Account ${row.user_id}` : ''} · {row.installed ? 'Included in this release' : 'Not yet in this release'}</p>
      <p><strong>Authoritative platform state:</strong> {row.status}; PR #{row.pr_number} was {row.proof.merged ? 'merged' : 'not merged'} at the last server verification; the matching registration is {row.installed ? 'included in this running release' : 'not included in this running release'}.</p>
      <details><summary>Submitted testing notes (historical; may now be stale)</summary><p className="contributor-notes">{row.notes}</p></details>{row.reason && <p><strong>Admin review record:</strong> {row.reason}</p>}
      {admin && ['submitted', 'approved', 'published'].includes(row.status) && <fieldset disabled={busy}>
        <label>Review reason<textarea maxLength={2000} value={reasons[row.id] || ''} onChange={(e) => setReasons({ ...reasons, [row.id]: e.target.value })} /></label>
        {row.status === 'submitted' && <label className="contributor-check"><input type="checkbox" checked={confirmed[row.id] || false} onChange={(e) => setConfirmed({ ...confirmed, [row.id]: e.target.checked })} />I verified that the PR author owns this Creator account and reviewed the implementation.</label>}
        {row.status === 'published' && <>
          <label>One-time offer price (USD)<input type="number" min="0.01" max="90000000" step="0.01" inputMode="decimal" required value={offerPrices[row.id] || ''} onChange={(e) => { setOfferConfirmed({ ...offerConfirmed, [row.id]: false }); setOfferPrices({ ...offerPrices, [row.id]: e.target.value }); }} /></label>
          <label className="contributor-check"><input type="checkbox" checked={offerConfirmed[row.id] || false} onChange={(e) => setOfferConfirmed({ ...offerConfirmed, [row.id]: e.target.checked })} />I explicitly authorize a one-time USD offer assigned to the publisher recorded on this submission. This does not promise a sale or earnings.</label>
        </>}
        <div className="contributor-actions">
          {row.status === 'submitted' && ([['approve', 'Approve'], ['reject', 'Reject']] as const).map(([operation, label]) => <button type="button" key={operation} className={operation === 'approve' ? 'btn btn-gold btn-sm' : 'btn btn-red btn-sm'} disabled={!reasons[row.id]?.trim() || (operation === 'approve' && !confirmed[row.id])} onClick={() => void action(() => contributorApi.review(row.id, { action: operation as 'approve' | 'reject', reason: reasons[row.id], authorConfirmed: !!confirmed[row.id] }), operation === 'approve' ? 'Submission approved.' : 'Submission rejected.')}>{label}</button>)}
          {row.status === 'approved' && <button type="button" className="btn btn-gold btn-sm" disabled={!reasons[row.id]?.trim()} onClick={() => void action(() => contributorApi.review(row.id, { action: 'publish', reason: reasons[row.id], authorConfirmed: false }), 'Free listing published. Paid offers require a separate action.')}>Publish free listing</button>}
          {row.status === 'published' && <>
            <button type="button" className="btn btn-gold btn-sm" disabled={!reasons[row.id]?.trim() || !offerConfirmed[row.id] || offerCents(offerPrices[row.id] || '') === null} onClick={() => {
              const priceCents = offerCents(offerPrices[row.id] || '');
              if (priceCents === null) return;
              setOfferConfirmed({ ...offerConfirmed, [row.id]: false });
              void action(() => contributorApi.review(row.id, { action: 'offer', reason: reasons[row.id], authorConfirmed: false, priceCents }), 'One-time offer recorded for the submission publisher.');
            }}>Create one-time offer</button>
            <button type="button" className="btn btn-red btn-sm" disabled={!reasons[row.id]?.trim()} onClick={() => void action(() => contributorApi.review(row.id, { action: 'revoke', reason: reasons[row.id], authorConfirmed: false }), 'Published listing revoked.')}>Revoke listing</button>
          </>}
        </div>
      </fieldset>}
    </article>)}
  </section>;
}
