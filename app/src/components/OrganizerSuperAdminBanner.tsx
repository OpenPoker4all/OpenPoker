import React, { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { getToken } from '../lib/api';
import { clubCasinoShareUrl, tenantApi } from '../lib/tenant-api';
import { copyToClipboard } from '../lib/clipboard';
import { organizerBillingApi, type OrganizerFreeWeekStatus } from '../lib/organizer-billing-api';
import { OrganizerFreeWeek } from './OrganizerFreeWeek';
import { FREE_WEEK_STARTED_EVENT, freeWeekClaimConfirm } from '../lib/hostFreeWeek';
import { useI18n } from '../lib/i18n';
import '../tenant-hub.css';

export function OrganizerSuperAdminBanner({ userId, onNavigateTab }: { userId: number; onNavigateTab: (tab: 'management' | 'my-casino' | 'my-tables' | 'transfers' | 'nervixpay') => void }) {
  const { navigate } = useApp();
  const { t } = useI18n();
  const [slug, setSlug] = useState('');
  const [draftSlug, setDraftSlug] = useState('');
  const [casinoUrl, setCasinoUrl] = useState('');
  const [active, setActive] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [freeWeek, setFreeWeek] = useState<OrganizerFreeWeekStatus | null>(null);
  const [startingWeek, setStartingWeek] = useState(false);
  const [weekError, setWeekError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    const token = getToken();
    fetch(`/api/organizers/${encodeURIComponent(userId)}`, token ? { headers: { authorization: `Bearer ${token}` } } : undefined)
      .then((r) => {
        if (r.ok) return r.json();
        if (r.status === 403 || r.status === 404) return { membershipActive: false };
        throw new Error('Club unavailable');
      })
      .then((club) => {
        if (!live || !club) return;
        setActive(Boolean(club.membershipActive));
        setName(club.name || '');
        if (club.slug) {
          setSlug(club.slug);
          setDraftSlug(club.slug);
        }
        if (club.casinoUrl) setCasinoUrl(club.casinoUrl);
      })
      .catch(() => { if (live) setErr('Could not load your club. Reopen Overview to try again.'); });
    return () => { live = false; };
  }, [userId, reload]);

  // The launch offer for new organizers. Only the offer card depends on it: without it, Overview
  // shows the regular membership pitch.
  useEffect(() => {
    let live = true;
    organizerBillingApi.mine()
      .then((account) => { if (live) setFreeWeek(account.organizer_free_week ?? null); })
      .catch((error) => console.warn('Cannot load the organizer free week', error));
    return () => { live = false; };
  }, [userId, reload]);

  const startFreeWeek = async () => {
    if (!freeWeek || !window.confirm(freeWeekClaimConfirm(freeWeek.days, t))) return;
    setStartingWeek(true);
    setWeekError('');
    try {
      setFreeWeek(await organizerBillingApi.startFreeWeek());
      setReload((count) => count + 1);
      // Club services beside this banner shows the membership too.
      window.dispatchEvent(new Event(FREE_WEEK_STARTED_EVENT));
    } catch (failure) {
      setWeekError(failure instanceof Error ? failure.message : 'Could not start your free week. Try again.');
    } finally {
      setStartingWeek(false);
    }
  };

  const saveSlug = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      const res = await tenantApi.setSlug(draftSlug);
      setSlug(res.slug);
      setDraftSlug(res.slug);
      setCasinoUrl(res.url);
      setMsg(`Saved! Your casino website is ${res.url}`);
    } catch (failure) {
      setErr(failure instanceof Error ? failure.message : 'Could not save website name.');
    } finally {
      setSaving(false);
    }
  };

  const copyShareUrl = async () => {
    if (!slug) return;
    const share = casinoUrl || clubCasinoShareUrl(slug);
    if (await copyToClipboard(share)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setMsg(`Share link: ${share}`);
    }
  };

  if (active === null) return <p role="status">{err || 'Loading your club…'}</p>;
  return (
    <section className="th-setup-banner ow-site" aria-label="Club website">
      <div className="ow-site-label">{active ? 'Membership active' : 'Organizer membership'}</div>
      <h2>{active ? name || 'Your club website' : 'Start your club'}</h2>
      {freeWeek && <OrganizerFreeWeek week={freeWeek} busy={startingWeek} onStart={() => void startFreeWeek()} />}
      {weekError && <span role="alert">{weekError}</span>}
      {active && slug ? <>
        <p className="ow-address">{casinoUrl || clubCasinoShareUrl(slug)}</p>
        <div className="ow-site-actions">
          <button type="button" onClick={() => navigate(`/c/${slug}`)}>View club ↗</button>
          <button type="button" onClick={() => void copyShareUrl()}>{copied ? 'Copied ✓' : 'Copy link'}</button>
        </div>
      </> : active ? <p>Choose a website address so you can invite players.</p> : <>
        <p>For <strong>$9 a month</strong>, set up your website, invite members and host games. Game fees apply separately.</p>
        <button type="button" className="ow-plan" onClick={() => onNavigateTab('management')}>Review membership →</button>
        <small>Marketplace plugins are not automatically purchased or unlocked.</small>
      </>}
      {msg && <span role="status">{msg}</span>}
      {active && (
        <details open={!slug}>
          <summary>{slug ? 'Change website address' : 'Choose website address'}</summary>
          <form className="th-slug-form" onSubmit={saveSlug}>
            <label className="th-slug-input" aria-label="Casino website subdomain">
              <input
                value={draftSlug}
                onChange={(e) => setDraftSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="my-club"
                minLength={3}
                maxLength={32}
                required
              />
              <span>.openplayers.live</span>
            </label>
            <button type="submit" className="th-btn" disabled={saving || !draftSlug || draftSlug === slug}>
              {saving ? 'Saving…' : 'Update Website URL'}
            </button>
            {err && <span role="alert" style={{ color: '#fca5a5', fontSize: 12.5 }}>{err}</span>}
          </form>
        </details>
      )}
    </section>
  );
}
