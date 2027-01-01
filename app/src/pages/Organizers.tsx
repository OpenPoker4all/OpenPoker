import { ClubCoupons } from '../components/ClubCoupons';
import {ClubGames} from '../components/ClubLibrary';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OrganizerFunding } from '../components/OrganizerFunding';
import { OrganizerCashOut } from '../components/OrganizerCashOut';
import { Avatar } from '../components/Avatar';
import { ClubChipBadge } from '../components/ClubChipBadge';
import { PageShell } from '../components/PageShell';
import { useApp } from '../lib/store';
import { organizersApi, type ClubOrder, type ClubRequest, type OrganizerClub } from '../lib/organizers-api';
import { ClubStats } from '../components/ClubStats';
import { ClubFreeWeek } from '../components/ClubFreeWeek';
import { clubCasinoShareUrl } from '../lib/tenant-api';
import { copyToClipboard } from '../lib/clipboard';
import '../organizers.css';
import { countText } from '../lib/countText';
import { appLocale } from '../lib/appLocale';

/** On phones the ranking rules start folded, so the clubs are the first thing below the headline. */
const PHONE_WIDTH = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request failed.';

function RankArt({ rank }: { rank: number }) {
  return <svg className="org-card-art" viewBox="0 0 420 170" aria-hidden="true"><path d="M-20 144C90 58 170 176 440 46" /><circle cx="320" cy="65" r="78" /><circle cx="320" cy="65" r="52" /><path d="m320 17 13 35 38 2-30 23 10 37-31-21-31 21 10-37-30-23 38-2 13-35Z" /><text x="28" y="118">{String(rank).padStart(2, '0')}</text></svg>;
}

function Metric({ value, label }: { value: string | number; label: string }) {
  return <div className="org-metric"><strong>{value}</strong><span>{label}</span></div>;
}

export function Organizers() {
  const { user, navigate, route, toast } = useApp();
  const [chipRefresh, setChipRefresh] = useState(0);
  const refreshChipBalance = useCallback(async () => { setChipRefresh(value => value + 1); }, []);
  const [clubs, setClubs] = useState<OrganizerClub[]>([]), [selected, setSelected] = useState<OrganizerClub | null>(null);
  const [search, setSearch] = useState(''), [sort, setSort] = useState<'rank' | 'newest'>('rank');
  const [offset, setOffset] = useState(0), [total, setTotal] = useState(0);
  const pageSize = 20;
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState('');
  const [knockMessage, setKnockMessage] = useState(''), [requests, setRequests] = useState<ClubRequest[]>([]), [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '', entryFeeCents: 0, freeWeekEnabled: false });
  const [order, setOrder] = useState<ClubOrder | null>(null), [paymentOrigin, setPaymentOrigin] = useState(''), [paymentNote, setPaymentNote] = useState('');
  const [retryVerification, setRetryVerification] = useState<(() => void) | null>(null);
  const [netUsdc, setNetUsdc] = useState(1);
  const [copiedSlug, setCopiedSlug] = useState('');

  const copyCasinoUrl = async (slug?: string) => {
    if (!slug) return;
    const share = clubCasinoShareUrl(slug);
    if (await copyToClipboard(share)) {
      setCopiedSlug(slug);
      window.setTimeout(() => setCopiedSlug((cur) => (cur === slug ? '' : cur)), 2000);
    } else {
      setNotice(`Club casino link: ${share}`);
    }
  };

  const generation = useRef(0);
  // Request actions sit low in the Club dialog; bring their result into view.
  const dialogAlert = useRef<HTMLDivElement>(null);
  useEffect(() => { if (selected && (error || notice)) dialogAlert.current?.scrollIntoView({ block: 'nearest' }); }, [selected, error, notice]);
  const load = useCallback(async (quiet = false) => {
    const current = ++generation.current;
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const data = await organizersApi.list(search, sort, offset, pageSize);
      if (generation.current === current) { setClubs(data.clubs); setTotal(data.total); }
    } catch (failure) {
      if (!quiet && generation.current === current) setError(errorText(failure));
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }, [search, sort, offset]);
  useEffect(() => { setOffset(0); }, [search, sort]);
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 180);
    const refresh = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ++generation.current;
      window.clearTimeout(first); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  const openClub = async (club: OrganizerClub) => {
    setNetUsdc(1); setBusy('profile'); setError(''); setNotice(''); setOrder(null);
    try {
      const profile = await organizersApi.profile(club.ownerId); setSelected(profile);
      if (profile.ownerId === user?.id) {
        setDraft({ name: profile.name, description: profile.description, entryFeeCents: profile.entryFeeCents, freeWeekEnabled: !!profile.freeWeekEnabled });
        setRequests((await organizersApi.requests()).requests);
      }
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  };
  const requestedClub = new URLSearchParams(route.split('?')[1]).get('club');
  useEffect(() => {
    if (!requestedClub || !/^\d+$/.test(requestedClub)) return;
    let cancelled = false;
    setError('');
    void organizersApi.profile(Number(requestedClub)).then(async profile => {
      if (cancelled) return;
      setSelected(profile);
      if (profile.ownerId === user?.id) {
        setDraft({ name: profile.name, description: profile.description, entryFeeCents: profile.entryFeeCents, freeWeekEnabled: !!profile.freeWeekEnabled });
        const result = await organizersApi.requests();
        if (!cancelled) setRequests(result.requests);
      }
    }).catch(failure => { if (!cancelled) setError(errorText(failure)); });
    return () => { cancelled = true; };
  }, [requestedClub, user?.id]);
  const refreshSelected = async () => { if (selected) setSelected(await organizersApi.profile(selected.ownerId)); await load(); };
  const act = async (key: string, action: () => Promise<unknown>, success: string) => {
    setBusy(key); setError(''); setNotice('');
    try { await action(); setNotice(success); await refreshSelected(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy('save'); setError('');
    try { const profile = await organizersApi.saveProfile(draft); setSelected(profile); setEditing(false); setNotice('Club profile saved.'); await load(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  };
  const startEntry = async (membership?: 'verified') => {
    if (!selected) return;
    setBusy('entry'); setError('');
    try {
      const result = await organizersApi.entry(selected.ownerId, membership, membership ? netUsdc * 100 : undefined);
      if (!result.paymentReady || !result.order.checkoutUrl) { setNotice('Paid club entry is not available yet. No payment or membership was created.'); return; }
      const origin = new URL(result.order.checkoutUrl).origin;
      setRetryVerification(null); setPaymentNote(''); setPaymentOrigin(origin); setOrder(result.order);
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  };
  useEffect(() => {
    if (!order?.checkoutUrl || !paymentOrigin) return;
    let closed = false;
    let checking = false;
    const check = async () => {
      if (closed || checking || document.hidden) return;
      checking = true;
      try {
        const { order: receipt } = await organizersApi.order(order.id);
        if (closed) return;
        if (receipt.status === 'settled') {
          closed = true;
          setOrder(null);
          if (receipt.couponCode) {
            navigate('/promotions?receipt=' + encodeURIComponent(order.id));
          } else {
            toast({kind: 'success', title: 'Payment confirmed', body: 'Club membership active'});
            void refreshSelected().catch(() => setError('Reopen the Club to refresh your membership.'));
            navigate('/organizers?club=' + receipt.organizerId);
          }
        } else if (receipt.status === 'refund_required' || receipt.status === 'expired' || receipt.status === 'payment_review') {
          setPaymentNote('This checkout has ended. If you paid, do not send another payment. Contact support for review.');
        } else {
          setPaymentNote('');
        }
      } catch {
        if (!closed) setPaymentNote('Checking payment status again shortly. Please do not pay twice.');
      } finally { checking = false; }
    };
    let verifying = false;
    const verify = async (paymentId: string) => {
      if (closed || verifying) return;
      verifying = true;
      setRetryVerification(null);
      setPaymentNote('Confirming payment…');
      try {
        await organizersApi.verify(order.id, paymentId);
      } catch {
        if (!closed) setRetryVerification(() => () => void verify(paymentId));
      } finally { verifying = false; }
      void check();
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== paymentOrigin || event.data?.type !== 'nervixpay:paid' || typeof event.data.orderId !== 'string' || event.source !== document.querySelector<HTMLIFrameElement>('.org-payment iframe')?.contentWindow) return;
      void verify(event.data.orderId);
    };
    const timer = window.setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('message', receive);
    return () => {
      closed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('message', receive);
    };
  }, [order?.id, order?.checkoutUrl, paymentOrigin, user?.id]);

  const ranked = useMemo(() => new Map(clubs.map((club, index) => [club.ownerId, index + 1])), [clubs]);
  const isOwner = !!selected && selected.ownerId === user?.id, isMember = selected?.membershipStatus === 'approved' || !!selected?.freeWeek?.active;
  const pendingCount = requests.filter((request) => request.status === 'pending').length;
  const membership = selected && selected.ownerId !== user?.id ? (
    <section className="org-join"><h3>{selected.entryFeeCents ? `Club entry · ${usd(selected.entryFeeCents)}` : selected.membershipStatus === 'approved' ? 'Club membership' : 'Join this club'}</h3>{user && !user.is_guest && selected.membershipStatus === 'rejected' && <p>The Organizer declined your last request. You can ask again after 24 hours.</p>}{selected.freeWeekOffered && (!user || user.is_guest) && <p className="org-free-week-offer">New members play free for 7 days. No payment is needed to start.</p>}{user && !user.is_guest && selected.freeWeek && <ClubFreeWeek week={selected.freeWeek} status={selected.membershipStatus} paid={selected.entryFeeCents > 0} busy={!!busy} onStart={() => void act('free-week', () => organizersApi.startFreeWeek(selected.ownerId), 'Your free week has started.')} onLeave={() => void act('leave', () => organizersApi.leave(selected.ownerId), 'You left the club.')} />}{!user || user.is_guest ? <><button className="org-primary" onClick={() => navigate(selected.slug ? '/login?returnTo=' + encodeURIComponent('c/' + selected.slug) : '/login')}>Sign in</button></> : selected.membershipStatus === 'approved' ? <><fieldset><legend>Your club reputation vote</legend>{[1,2,3,4,5].map(stars => <button key={stars} disabled={!!busy} aria-label={`Rate ${stars} out of 5`} onClick={() => void act('vote', () => organizersApi.vote(selected.ownerId,stars), 'Your rating was saved.')}>{stars} ★</button>)}</fieldset><p>You are an approved member of this club.</p><button onClick={() => void act('leave', () => organizersApi.leave(selected.ownerId), 'You left the club.')}>Leave club</button></> : selected.entryFeeCents === 0 ? <>{selected.membershipStatus === 'pending' ? <p>Your free request is waiting for Organizer approval. No payment is required.</p> : <form onSubmit={(event) => { event.preventDefault(); void act('knock', () => organizersApi.knock(selected.ownerId, knockMessage), 'Request to join sent.'); }}><details><summary>Add a message (optional)</summary><label>Message to the organizer<textarea maxLength={500} value={knockMessage} onChange={(e) => setKnockMessage(e.target.value)} placeholder="Introduce yourself (optional)" /></label></details><button className="org-primary" disabled={busy === 'knock'}>Request to join for free</button></form>}
    {/* The paid membership is an extra for a free Club, so it stays folded below the free request. */}
    {selected.verifiedMembershipAvailable && <details className="org-optional" open={new URLSearchParams(route.split('?')[1]).get('verified') === '1' || undefined}><summary>Optional verified membership · 1 USDC</summary><div className="org-economics"><span>The 1 USDC fee grants membership after server verification. It does not buy chips or enable cash play. Free requests require Organizer approval.</span>
        <label>Amount arriving after exchange fees
          <select className="org-net-usdc" value={netUsdc} disabled={busy === 'entry'} onChange={event => setNetUsdc(Number(event.target.value))}>
            {Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1} USDC</option>)}
          </select>
        </label>
        <span>For example, if you withdraw 5 USDC and the exchange deducts 1 USDC, choose 4 USDC.</span>
        {netUsdc > 1 && <strong aria-live="polite">1 USDC membership + {usd((netUsdc - 1) * 100)} account coupon for Club entry or Organizer fees. No cash withdrawals.</strong>}
        <span>Use Polygon. Match the checkout amount including any extra decimals. A rounded payment may need review. If you already sent funds, do not pay again.</span>
    </div>
    <button type="button" className="org-primary org-pay" disabled={busy === 'entry'} onClick={() => void startEntry('verified')}>
      {busy === 'entry' ? 'Checking availability…' : `Review ${netUsdc} USDC checkout`}
    </button></details>}</> : selected.membershipStatus === 'pending' ? <p>Your request to join is waiting for the owner.</p> : selected.membershipStatus === 'rejected' ? null : !selected.paidEntryAvailable ? <p className="org-entry-closed">Paid entry is closed for now. No payment can be taken here.</p> : <><p>This club uses verified paid entry. NervixPay may add a small matching decimal. Check the exact amount and network before paying.</p><div className="org-economics"><strong>Club Entry terms</strong><span>Organizer receives 64¢ per $1 entry toward setup, cash-table hourly, or rescheduling fees. This credit cannot be transferred or withdrawn.</span><span>Creator allocation: 20¢ gross minus 20% platform commission = 16¢ net.</span><span>Platform receives 20¢ in royalties (16¢ organizer + 4¢ creator) before payment-provider fees. Organizers receive no USD withdrawals.</span></div><button className="org-primary org-pay" disabled={busy === 'entry'} onClick={() => void startEntry()}>{busy === 'entry' ? 'Checking availability…' : `Continue to verified ${usd(selected.entryFeeCents)} entry`}</button></>}
      {selected.entryFeeCents > 0 && !['approved','rejected'].includes(selected.membershipStatus || '') &&
        <ClubCoupons key={String(user?.id) + '-' + selected.ownerId} club={selected} onJoined={refreshSelected} />}
    </section>
  ) : null;
  return <PageShell activeTop="organizers">
    <main className="org-page">
      <section className="org-hero">
        <div>
          <span className="org-kicker">OPENPLAYERS.LIVE CLUB NETWORK</span>
          <h1>Find your table.<br /><em>Meet your organizer.</em></h1>
          <p>Explore active organizer clubs, open any club&apos;s own casino site, and request entry without confusing game chips with real money.</p>
          <div className="org-quick-links">
            <button type="button" onClick={() => navigate('/organiser')}>Launch My Casino →</button>
            <button type="button" onClick={() => navigate('/creators')}>Explore Creators</button>
            <button type="button" onClick={() => navigate('/marketplace')}>Marketplace</button>
          </div>
        </div>
        <details className="org-ranking" open={!PHONE_WIDTH}><summary><strong>How ranking works</strong></summary><p>Standings refresh every 30 seconds. Only clubs with an active organizer subscription appear here. Clubs with recorded activity in the last 30 days rank ahead of membership-only clubs. Within each group: 1 point for the subscription and each approved member, 10 per activity type, 5 per cash table played or completed tournament, 1 per tournament entry and per player in the largest field, 0.01 per hand and 0.001 per Cash Chip of rake. Member reputation adds the average rating (up to 5 points). Rake measures game activity, not USD income.</p></details>
      </section>
      <section className="org-toolbar" aria-label="Organizer directory controls"><label><span>Search clubs</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Club, organizer, or country" /></label><div role="group" aria-label="Sort organizers"><button className={sort === 'rank' ? 'on' : ''} onClick={() => setSort('rank')}>Top ranked</button><button className={sort === 'newest' ? 'on' : ''} onClick={() => setSort('newest')}>Newest</button></div></section>
      {!selected && error && <div className="org-alert org-error" role="alert">{error}</div>}{!selected && notice && <div className="org-alert" role="status">{notice}</div>}
      {loading ? <div className="org-grid" aria-busy="true">{[1, 2, 3].map((item) => <div className="org-skeleton" key={item} />)}</div> : clubs.length ? <><div className="org-grid">{clubs.map((club, index) => <article className="org-card" key={club.ownerId}><div className="org-cover"><RankArt rank={offset + index + 1} /><span className="org-rank">{club.pluginsUsed}{club.pluginsUsed === 1 ? ' activity type · ' : ' activity types · '}{club.score.toFixed(1)} pts</span><span className="org-entry">{club.entryFeeCents ? `${usd(club.entryFeeCents)} entry` : 'Free entry'}</span></div><div className="org-card-body"><div className="org-identity"><ClubChipBadge badge={club.badge} organizerId={club.ownerId} clubName={club.name} size={32} /><Avatar name={club.nick} src={club.avatar} size={46} /><div><h2>{club.name}</h2><p>Hosted by {club.nick} · {club.country || 'Global'}</p></div></div><p>{club.reputation.votes ? `★ ${club.reputation.stars}/5 · ${countText(club.reputation.votes, 'vote')}` : 'No member ratings yet'}</p><p className="org-description">{club.description || 'An active OpenPlayers organizer club.'}</p><div className="org-metrics"><Metric value={club.memberCount} label="members" /><Metric value={club.hands30d} label="hands/30d" /><Metric value={club.maxTournamentEntrants} label="top field" /></div><div className="org-card-actions">{club.slug && <button type="button" className="org-primary" disabled={!club.membershipActive} onClick={() => navigate(`/c/${club.slug}`)}>Visit Casino →</button>}<button type="button" className={club.slug ? 'org-secondary' : 'org-primary'} disabled={!club.membershipActive} onClick={() => void openClub(club)}>{club.membershipActive ? 'View club' : 'Subscription inactive'}</button></div></div></article>)}</div>{(offset > 0 || offset + clubs.length < total) && <nav className="org-toolbar org-pager" aria-label="Organizer pages"><button disabled={!offset || loading} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Previous</button><span>Showing {offset + 1}–{Math.min(offset + clubs.length, total)} of {total}</span><button disabled={offset + clubs.length >= total || loading} onClick={() => setOffset(offset + pageSize)}>Next</button></nav>}</> : <div className="org-empty">No active organizer clubs match this search.</div>}
    </main>
    {selected && <div className="org-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="org-modal" role="dialog" aria-modal="true" aria-labelledby="org-profile-title"><button className="org-close" aria-label="Close club profile" onClick={() => setSelected(null)}>×</button><div className="org-profile-head"><ClubChipBadge badge={selected.badge} organizerId={selected.ownerId} clubName={selected.name} size={40} /><Avatar name={selected.nick} src={selected.avatar} size={58} /><div><span className="org-kicker">#{ranked.get(selected.ownerId) || '—'} ACTIVE ORGANIZER · Points {selected.score.toFixed(1)} · Chips: {selected.chipUnit || 'PTS'}</span><h2 id="org-profile-title">{selected.name}</h2><p>{selected.nick} · {selected.country || 'Global'}{selected.chipUnitNote ? ` · ${selected.chipUnitNote}` : ''}</p></div></div>
      <div ref={dialogAlert}>{error && <div className="org-alert org-error" role="alert">{error}</div>}{notice && <div className="org-alert" role="status">{notice}</div>}</div>
      {selected.membershipStatus !== 'approved' && membership}
      {selected.slug && <div className="org-modal-casino"><button type="button" className="org-primary" onClick={() => { const target = `/c/${selected.slug}`; setSelected(null); navigate(target); }}>Open Club Casino Website →</button><button type="button" className="org-secondary" onClick={() => void copyCasinoUrl(selected.slug)}>{copiedSlug === selected.slug ? 'Casino Link Copied ✓' : 'Copy Casino Link'}</button></div>}
      <p className="org-profile-copy">{selected.description || 'This organizer has not added a club description yet.'}</p><ClubStats club={selected} />
      {user && (isOwner || isMember) && <ClubGames key={`games:${selected.ownerId}`} owner={selected.ownerId} tables={selected.tables}/>}
      {/* Visitors see the chip panels only once they have chips, a request or a debt with this Club. */}
      {user && !user.is_guest && <OrganizerFunding key={`funding:${selected.ownerId}`} userId={user.id} organizerId={selected.ownerId} canRequest={isMember} hideWhenEmpty={!isOwner && !isMember} onChange={refreshChipBalance} />}
      {user && !user.is_guest && !isOwner && <OrganizerCashOut key={`cashout:${selected.ownerId}`} userId={user.id} organizerId={selected.ownerId} refreshKey={chipRefresh} hideWhenEmpty={!isMember} />}
      {selected.tables?.length ? <section className="org-tables"><h3>Club tables</h3>{selected.tables.map((table) => <article key={table.id}><strong>{table.name}</strong><span>{table.game} · {table.seats} seats</span>{(isOwner || isMember) && <button onClick={() => navigate(`/table/${encodeURIComponent(table.id)}`)}>Open table</button>}</article>)}</section> : null}
      {selected.ownerId === user?.id ? <section className="org-owner"><div className="org-owner-actions"><button onClick={() => setEditing(!editing)}>{editing ? 'Cancel editing' : 'Edit public profile'}</button><button onClick={() => navigate('/organiser')}>Open organizer dashboard</button></div>{editing && <form onSubmit={save}><label>Club name<input maxLength={120} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label><label>Description<textarea maxLength={1000} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>{selected.paidEntryEnabled === false ? selected.optionalVerificationEnabled ? <p>Optional verified membership · 1 USDC</p> : <p>Paid entry is closed for now. No payment can be taken here.</p> : <><label>Entry fee (USD)<input type="number" min="0" max="1000" step="0.25" required value={draft.entryFeeCents / 100} onChange={(e) => setDraft({ ...draft, entryFeeCents: Math.round(Number(e.target.value) * 100) })} /></label><label className="org-check"><input type="checkbox" checked={draft.freeWeekEnabled} onChange={(e) => setDraft({ ...draft, freeWeekEnabled: e.target.checked })} />New members get 7 days free before they pay the entry</label><p>Set $0 for free requests to join. Use $0.25 increments for paid entry. New Clubs start free; paid entry is activated only after server-side payment verification. No browser message can grant access.</p></>}<button className="org-primary" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save profile'}</button></form>}<div className="org-requests"><h3>Requests to join{pendingCount > 0 && <span className="org-count">{pendingCount}</span>}</h3>{requests.filter((request) => request.status === 'pending').map((request) => <article key={request.userId}><Avatar name={request.nick} src={request.avatar} size={38} /><div><strong>{request.nick}</strong><p>{request.message || 'No message included.'}</p></div><button className="org-approve" disabled={Boolean(busy)} onClick={() => void act(`approve:${request.userId}`, () => organizersApi.respond(request.userId, 'approved', request.updatedAt), 'Member approved.').then(async () => setRequests((await organizersApi.requests()).requests))}>Approve</button><button className="org-reject" disabled={Boolean(busy)} onClick={() => void act(`reject:${request.userId}`, () => organizersApi.respond(request.userId, 'rejected', request.updatedAt), 'Request rejected.').then(async () => setRequests((await organizersApi.requests()).requests))}>Reject</button></article>)}{!requests.some((request) => request.status === 'pending') && <p>No pending requests.</p>}</div></section>
      : selected.membershipStatus === 'approved' ? membership : null}
    </section></div>}
    {order?.checkoutUrl && <div className="org-payment club-checkout" role="dialog" aria-modal="true" aria-label="Verified club entry checkout">
      <div className="club-checkout-panel">
        <div className="club-checkout-head">
          <div><strong>Club entry · {usd(order.amountCents)}</strong>
            {order.expiresAt && <small>Order expires {new Date(order.expiresAt).toLocaleString(appLocale())}</small>}
          </div>
          <button type="button" aria-label="Close checkout" onClick={() => setOrder(null)}>×</button>
        </div>
        <iframe title="Club entry checkout" src={order.checkoutUrl} sandbox="allow-forms allow-scripts allow-same-origin allow-popups" />
        <div className="club-checkout-status">
          <p role="status">{paymentNote || (retryVerification ? 'Payment not yet confirmed. Do not pay again.' : 'This screen updates automatically after payment.')}</p>
          {retryVerification && <button type="button" className="org-primary" onClick={retryVerification}>Retry verification</button>}
        </div>
      </div>
    </div>}
  </PageShell>;
}
