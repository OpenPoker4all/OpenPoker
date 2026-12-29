import React, { useEffect, useState } from 'react';
import { contributorApi, type Contribution } from '../lib/contributor-api';
import { organizerBillingApi, type OrganizerBillingAccount } from '../lib/organizer-billing-api';
import { marketplaceApi, type PublisherAccount } from '../lib/marketplace-api';
import { useApp } from '../lib/store';
import { CreatorSales } from './CreatorSales';
import '../tenant-hub.css';

function statusBadgeClass(status: string) {
  if (status === 'published') return 'th-badge th-badge-live';
  if (status === 'revoked' || status === 'rejected') return 'th-badge th-badge-paused';
  return 'th-badge th-badge-review';
}
type LoadState = 'loading' | 'ready' | 'error';

export function CreatorStudioOverview({ userId }: { userId: number }) {
  const { navigate } = useApp();
  const [rows, setRows] = useState<Contribution[]>([]);
  const [billing, setBilling] = useState<OrganizerBillingAccount | null>(null);
  const [publisher, setPublisher] = useState<PublisherAccount | null>(null);
  const [loadStates, setLoadStates] = useState<{ submissions: LoadState; billing: LoadState; publisher: LoadState }>({ submissions: 'loading', billing: 'loading', publisher: 'loading' });
  const [selectedId, setSelectedId] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setRows([]); setBilling(null); setPublisher(null);
    setLoadStates({ submissions: 'loading', billing: 'loading', publisher: 'loading' });
    Promise.allSettled([contributorApi.list(false), organizerBillingApi.mine(), marketplaceApi.publisher()])
      .then(([submissionsResult, billingResult, publisherResult]) => {
        if (!live) return;
        if (submissionsResult.status === 'fulfilled') setRows(submissionsResult.value.submissions || []);
        if (billingResult.status === 'fulfilled') setBilling(billingResult.value);
        if (publisherResult.status === 'fulfilled') setPublisher(publisherResult.value);
        setLoadStates({ submissions: submissionsResult.status === 'fulfilled' ? 'ready' : 'error', billing: billingResult.status === 'fulfilled' ? 'ready' : 'error', publisher: publisherResult.status === 'fulfilled' ? 'ready' : 'error' });
      });
    return () => { live = false; };
  }, [userId, reload]);

  const submissionsKnown = loadStates.submissions === 'ready';
  const billingKnown = loadStates.billing === 'ready';
  const publisherKnown = loadStates.publisher === 'ready';
  const hasLoadError = Object.values(loadStates).includes('error');
  const liveCount = rows.filter((r) => r.status === 'published').length;
  const reviewCount = rows.filter((r) => r.status === 'submitted' || r.status === 'approved').length;
  const selected = rows.find(row => row.id === selectedId) ?? rows[0];
  const merged = selected?.proof.merged;
  const installed = selected?.installed;
  const published = selected?.status === 'published';
  const paidOffer = published && publisher?.offers?.some(offer =>
    offer.publisher_id === selected.publisher_id && offer.product_id === `contrib-${selected.plugin_id}`
  ) === true;
  const offerKnown = submissionsKnown && publisherKnown;
  const stages = [
    { title: 'Prerequisites & local test', status: 'Available now', owner: 'Creator', ready: true, action: 'Run the version-matched sandbox and test a Play Money route.', recovery: 'Run doctor first; fix its reported Node, pnpm or dependency mismatch.' },
    { title: 'Pull request & CI', status: !submissionsKnown ? 'Submission status unavailable' : rows.length ? merged ? 'Merged on verified record' : 'Verified head submitted; merge not yet recorded' : 'Not submitted', owner: 'Creator + GitHub maintainers', ready: submissionsKnown && !!merged, action: !submissionsKnown ? 'Retry authoritative submission status before relying on this stage.' : merged ? 'Verify the merged release registration.' : selected ? 'Keep the submitted head green and await maintainer merge.' : 'Open a ready-for-review PR to main and wait for exact-head CI.', recovery: 'Push fixes, rerun CI, then submit the new head as a new record.' },
    { title: 'Membership & publisher approval', status: `${billingKnown ? billing?.memberships.contributor.active ? 'Creator membership active' : 'Membership inactive' : 'Membership status unavailable'} · ${publisherKnown ? publisher?.publisher ? publisher.publisher.status : 'publisher not registered' : 'publisher status unavailable'}`, owner: 'Creator + marketplace admin', ready: billingKnown && publisherKnown && !!billing?.memberships.contributor.active && publisher?.publisher?.status === 'approved', action: !billingKnown || !publisherKnown ? 'Retry account status before taking a membership or publisher action.' : publisher?.publisher ? 'Follow the recorded review response or wait for admin review.' : 'Register the publisher profile below; ordinary source PRs remain free.', recovery: 'Membership can be renewed with service credits; rejected/suspended profiles show the admin reason.' },
    { title: 'Release registration', status: !submissionsKnown ? 'Release status unavailable' : installed ? 'Matching plugin ID and PR are in this build' : 'Not in this running release', owner: 'Maintainer / release operator', ready: submissionsKnown && installed, action: !submissionsKnown ? 'Retry authoritative submission and release status.' : installed ? 'Verify the free route in this release.' : 'Merge, then have an operator deploy the matching registration.', recovery: 'A mismatched plugin ID or PR cannot be published; correct it in source and release normally.' },
    { title: 'Free marketplace listing', status: !submissionsKnown ? 'Listing status unavailable' : published ? 'Published' : 'Not published', owner: 'Marketplace admin', ready: submissionsKnown && published, action: !submissionsKnown ? 'Retry authoritative listing status.' : published ? 'Keep the free Play Money route working.' : 'After release registration, an admin records publication with a reason.', recovery: 'Revocation archives the listing without deleting merged source or settled user access.' },
    { title: 'Optional paid offer', status: !offerKnown ? 'Paid-offer status unavailable' : paidOffer ? 'Configured separately' : 'No paid offer configured', owner: 'Marketplace admin + approved publisher', ready: offerKnown && paidOffer, action: !offerKnown ? 'Check submission and publisher status.' : paidOffer ? 'Monitor royalty-credit health; low credits pause new sales.' : 'Optional: admin records an explicit price only after publication.', recovery: 'Top up verified royalty credits to resume eligible sales; approval and earnings are never guaranteed.' },
  ];
  const nextStage = stages.find((stage) => !stage.ready) || stages[stages.length - 1];

  return (
    <section className="th-setup-banner" aria-label="Creator Studio Summary">
      <div className="th-setup-top">
        <div>
          <p className="th-eyebrow">YOUR PLUGINS</p>
          <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>From idea to Marketplace</h2>
          <p className="op-studio-copy">
            {billing?.owner_waiver ? 'Owner access covers Creator membership. Submissions still require an approved publisher profile.' : 'Test your plugin free in Play Money. To submit it for review, you need a $9 monthly Creator membership and an approved publisher profile.'}
          </p>
        </div>
        <div className="th-actions">
          <button type="button" className="th-btn th-btn-primary" onClick={() => document.getElementById('creator-submissions')?.scrollIntoView({block:'start'})}>Submit a plugin</button>
          <button type="button" className="th-btn" onClick={() => navigate('/creators')}>Meet creators</button>

        </div>
      </div>

      {submissionsKnown && <div className="op-stats">
        <div><strong>{liveCount}</strong> Published submissions</div>
        <div><strong>{reviewCount}</strong> In review or approved</div>
      </div>}
      {hasLoadError && <p role="alert">Some authoritative Creator status could not be loaded. Unavailable stages are not being treated as inactive or incomplete. <button type="button" className="th-btn" onClick={() => setReload((value) => value + 1)}>Retry status</button></p>}
      <section className="creator-journey" aria-labelledby="creator-journey-title">
        <div className="th-setup-top"><div><p className="th-eyebrow">START HERE · CREATOR</p><h3 id="creator-journey-title">One source-to-market journey</h3></div><strong>{`${stages.filter((stage) => stage.ready).length}/${stages.length} ready`}</strong></div>
        {selected && <label className="creator-submission-picker">Plugin submission
          <select value={selected.id} onChange={event => setSelectedId(event.target.value)}>
            {rows.map(row => <option key={row.id} value={row.id}>{row.plugin_id} · PR #{row.pr_number} · {row.head_sha.slice(0, 8)}</option>)}
          </select>
        </label>}
        <p><strong>Next action:</strong> {nextStage.action}</p>
        <ol>{stages.map((stage, index) => <li key={stage.title} className={stage.ready ? 'is-ready' : stage === nextStage ? 'is-next' : ''} aria-current={stage === nextStage ? 'step' : undefined}><span>{stage.ready ? '✓' : index + 1}</span><div><h4>{stage.title}</h4><dl><div><dt>Authoritative status</dt><dd>{stage.status}</dd></div><div><dt>Owner</dt><dd>{stage.owner}</dd></div><div><dt>Next action</dt><dd>{stage.action}</dd></div><div><dt>Failure recovery</dt><dd>{stage.recovery}</dd></div></dl></div></li>)}</ol>
        <p>Ordinary AGPL source contributions and local testing are free. Official listing requires active Creator membership, an approved publisher, a merged/registered release, and admin publication. A paid offer is a later optional admin action.</p>
      </section>
      <div className="th-grid">
        <article className="th-card">
          <h3>Paid Offers Are Separate</h3>
          <p>Membership and publisher approval do not automatically publish a plugin or create a paid offer. An admin must explicitly record a price after publication. A completed eligible sale carries a 20% platform commission; approval, sales, and earnings are not guaranteed.</p>
        </article>
        <article className="th-card">
          <h3>Release Requirements</h3>
          <p>Activate membership → register and receive publisher approval → submit a tested PR targeting <code>main</code> → merge it → deploy its plugin registration → admin publication.</p>
        </article>
      </div>

      <CreatorSales userId={userId} />

      {rows.length > 0 && (
        <div className="th-table-wrap op-releases">
          <table className="th-table">
            <thead>
              <tr>
                <th>Plugin</th>
                <th>Status</th>
                <th>PR</th>
                <th>Release</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td data-label="Plugin"><strong>{row.plugin_id}</strong></td>
                  <td data-label="Status"><span className={statusBadgeClass(row.status)}>{row.status}</span></td>
                  <td data-label="PR">#{row.pr_number} · {row.proof.merged ? 'merged at last verification' : 'not merged at last verification'}</td>
                  <td data-label="Release">{row.installed ? 'Live in build' : 'Pending release'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
