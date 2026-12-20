import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { organizersApi, type OrganizerClub, type ClubRequest, type ClubSubscriptionTier } from '../lib/organizers-api';
import { clubCasinoShareUrl } from '../lib/tenant-api';
import { ClubChipBadge } from './ClubChipBadge';
import { appLocale } from '../lib/appLocale';

const message = (error: unknown) => error instanceof Error ? error.message : 'Unable to load your club. Please try again.';
export function OrganizerClubHome({ userId, active, onMembership }: { userId: number; active: boolean; onMembership: () => void }) {
  const [club, setClub] = useState<OrganizerClub | null>(null);
  const [requests, setRequests] = useState<ClubRequest[]>([]);
  // From the server: the list below is one page of the Club, so counting its rows could miss a request.
  const [pendingCount, setPendingCount] = useState(0);
  const [tiers, setTiers] = useState<ClubSubscriptionTier[]>([]);
  const [draft, setDraft] = useState({ name: '', description: '', fee: '0' });
  const [chipDraft, setChipDraft] = useState({ chipUnit: 'PTS', chipUnitNote: '' });
  const [tierDraft, setTierDraft] = useState({ slug: 'vip', name: 'VIP Club Pass', description: 'Private club tables + Nervix World Salon', period: 'monthly' as 'weekly' | 'monthly', priceUsd: '25', includedClubChips: '25000', includesWorldSalon: true });
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const profile = await organizersApi.profile(userId);
      setClub(profile); setDraft({ name: profile.name, description: profile.description, fee: (profile.entryFeeCents / 100).toFixed(2) });
      setChipDraft({ chipUnit: profile.chipUnit || 'PTS', chipUnitNote: profile.chipUnitNote || '' });
      const [reqs, tierList] = await Promise.all([organizersApi.requests(), organizersApi.tiers(userId)]);
      setRequests(reqs.requests); setPendingCount(reqs.pending);
      setTiers(tierList.tiers);
    } catch (failure) { setError(message(failure)); }
    finally { setLoading(false); }
  }, [userId]);
  useEffect(() => { if (active && !club) void load(); }, [active, club, load]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    const fee = Number(draft.fee);
    const cents = Math.round(fee * 100);
    if (!draft.name.trim() || !Number.isFinite(fee) || fee < 0 || fee > 1000 || Math.abs(fee * 100 - cents) > .00001 || cents % 25 !== 0) {
      setError('Enter a club name and $0 or a $0.25 increment up to $1,000.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try { const saved = await organizersApi.saveProfile({ name: draft.name.trim(), description: draft.description.trim(), entryFeeCents: cents }); setClub(saved); setNotice('Your public club profile has been saved.'); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  };
  const saveChipUnit = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await organizersApi.setChipUnit({ chipUnit: chipDraft.chipUnit.trim().toUpperCase(), chipUnitNote: chipDraft.chipUnitNote.trim() });
      setClub((prev) => prev ? { ...prev, chipUnit: saved.chipUnit, chipUnitNote: saved.chipUnitNote } : prev);
      setChipDraft({ chipUnit: saved.chipUnit, chipUnitNote: saved.chipUnitNote });
      setNotice(`Club Cash Chip display unit saved as ${saved.chipUnit}.`);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  };
  const saveTier = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const priceCents = Math.round(Number(tierDraft.priceUsd) * 100);
      await organizersApi.upsertTier({
        slug: tierDraft.slug.trim().toLowerCase(),
        name: tierDraft.name.trim(),
        description: tierDraft.description.trim(),
        period: tierDraft.period,
        priceCents,
        includedClubChips: Math.max(0, Math.round(Number(tierDraft.includedClubChips) || 0)),
        includesWorldSalon: tierDraft.includesWorldSalon,
      });
      setTiers((await organizersApi.tiers(userId)).tiers);
      setNotice('Club Subscription Pass saved.');
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  };
  const showRequests = async () => { const fresh = await organizersApi.requests(); setRequests(fresh.requests); setPendingCount(fresh.pending); };
  const respond = async (request: ClubRequest, decision: 'approved' | 'rejected') => {
    if (busy || !window.confirm(`${decision === 'approved' ? 'Approve' : 'Reject'} the club entry request from ${request.nick} (#${request.userId})?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await organizersApi.respond(request.userId, decision, request.updatedAt); await showRequests(); setNotice(`Entry request ${decision}.`); }
    catch (failure) {
      setError(message(failure));
      // The request is no longer the one on screen (withdrawn and sent again, or already answered): show it as it is now.
      if ((failure as { status?: number }).status === 409) await showRequests().catch((reloadFailure) => setError(message(reloadFailure)));
    }
    finally { setBusy(false); }
  };
  return <section className="ow-card" aria-label="My Casino club settings">
    <div className="ow-section-top">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {club && <ClubChipBadge badge={club.badge} organizerId={userId} clubName={club.name} size={36} />}
        <div><span className="ow-kicker">CLUB SETTINGS</span><h3>{club ? club.name : 'Club profile'}</h3></div>
      </div>
      <button disabled={loading || busy} onClick={() => void load()}>Refresh club</button>
    </div>
    {error && (club || error !== 'Active organizer membership required.') && <div className="mp-notice mp-notice-error" role="alert">{error}</div>}{notice && <div className="mp-notice mp-notice-success" role="status">{notice}</div>}
    {loading ? <p role="status">Loading your club…</p> : !club ? <div><p>An active Organizer membership is required to publish and manage your club profile.</p><button onClick={onMembership}>Check my membership</button></div> : <>
      <h3>Member requests{pendingCount > 0 && <span className="org-count">{pendingCount}</span>}</h3><p>Approval gives access to your club. Chips and tickets are separate.</p>
      {!pendingCount && <p className="ow-empty">No requests waiting.</p>}
      <ul className="ow-members">{[...requests].sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending')).map(request => <li key={request.userId}><div><strong>{request.nick}</strong><span>Account #{request.userId} · {request.status}</span>{request.message && <p>{request.message}</p>}</div>{request.status === 'pending' && <div className="ow-actions"><button disabled={busy} onClick={() => void respond(request, 'approved')}>Approve</button><button disabled={busy} onClick={() => void respond(request, 'rejected')}>Reject</button></div>}</li>)}</ul>
      <h3>Public club page</h3>
      <div className="ow-actions">
        {club.slug && <a href={`#/c/${club.slug}`}>View club website →</a>}
        <a href={`#/organizers?club=${userId}`}>Preview in Directory →</a>
        <a href="#/marketplace">Find plugins</a>
        <a href="#/organiser?tab=club-overview">Choose public plugins</a>
        <a href="#/my-page?tab=overview">Profile &amp; avatar →</a>
      </div>
      <label className="ow-share">Your casino link<input readOnly value={club.slug ? clubCasinoShareUrl(club.slug) : `${window.location.origin}/#/organizers?club=${userId}`} onFocus={e => e.currentTarget.select()} /><small>Share this casino link directly with your players. Approval or verified paid entry still applies inside your club.</small></label>
      <form onSubmit={save} className="ow-profile-form"><label>Club name<input required maxLength={120} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /><small>The name players see in the organizer directory and your casino header.</small></label><label>Welcome message<textarea rows={4} maxLength={1000} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /><small>Describe your games, usual schedule and how new players can join. Do not include private payment or account details.</small></label><label>Club entry fee · USD<input required type="number" min="0" max="1000" step="0.25" value={draft.fee} onChange={e => setDraft({ ...draft, fee: e.target.value })} /><small>$0 uses a free Knock Knock request that you approve. Paid entries use $0.25 increments and require verified settlement. Separate from game buy-ins and your Organizer subscription.</small></label><button disabled={busy}>{busy ? 'Saving…' : 'Save public profile'}</button></form>
      <details><summary>Cash Chip display settings</summary>
      <form onSubmit={saveChipUnit} className="ow-profile-form" aria-label="Cash Chip display unit">
        <label>Cash Chip display unit (PTS, EUR, USD, RON, or custom)<input required maxLength={8} value={chipDraft.chipUnit} onChange={e => setChipDraft({ ...chipDraft, chipUnit: e.target.value.toUpperCase() })} /><small>Choose how your club labels its virtual Cash Chips (1–8 letters/digits). Cash Chips remain virtual club tracking units with no monetary redemption on OpenPlayers.live.</small></label>
        <label>Optional club reference note<input maxLength={160} placeholder="e.g. 100 Cash Chips = 100 EUR club scale" value={chipDraft.chipUnitNote} onChange={e => setChipDraft({ ...chipDraft, chipUnitNote: e.target.value })} /></label>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save Cash Chip display unit'}</button>
      </form>
      </details>
      <details><summary>Subscription passes</summary>
      <form onSubmit={saveTier} className="ow-profile-form" aria-label="Club Subscription Passes">
        <h3>Club Subscription Passes (OpenPlayers + Nervix World)</h3>
        {tiers.length > 0 && <ul className="ow-members">{tiers.map(t => <li key={t.id}><div><strong>{t.name}</strong><span>${(t.price_cents / 100).toFixed(2)} / {t.period} · {t.included_club_chips.toLocaleString(appLocale())} Club Chips{t.includes_world_salon ? ' · Includes Nervix World Salon' : ''}</span>{t.description && <p>{t.description}</p>}</div></li>)}</ul>}
        <label>Pass ID (short name for links)<input required maxLength={40} value={tierDraft.slug} onChange={e => setTierDraft({ ...tierDraft, slug: e.target.value.toLowerCase() })} /></label>
        <label>Pass name<input required maxLength={60} value={tierDraft.name} onChange={e => setTierDraft({ ...tierDraft, name: e.target.value })} /></label>
        <label>Billing period<select value={tierDraft.period} onChange={e => setTierDraft({ ...tierDraft, period: e.target.value as 'weekly' | 'monthly' })}><option value="monthly">Monthly (30 days)</option><option value="weekly">Weekly (7 days)</option></select></label>
        <label>Price (USD)<input required type="number" min="1" max="1000" step="0.5" value={tierDraft.priceUsd} onChange={e => setTierDraft({ ...tierDraft, priceUsd: e.target.value })} /></label>
        <label>Included virtual Club Chips<input required type="number" min="0" max="10000000" step="100" value={tierDraft.includedClubChips} onChange={e => setTierDraft({ ...tierDraft, includedClubChips: e.target.value })} /></label>
        <label>Description<input maxLength={400} value={tierDraft.description} onChange={e => setTierDraft({ ...tierDraft, description: e.target.value })} /></label>
        <label className="ow-check"><input type="checkbox" checked={tierDraft.includesWorldSalon} onChange={e => setTierDraft({ ...tierDraft, includesWorldSalon: e.target.checked })} />Include Nervix World 3D Salon perk</label>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save Club Subscription Pass'}</button>
      </form>
      </details>
    </>}
  </section>;
}
