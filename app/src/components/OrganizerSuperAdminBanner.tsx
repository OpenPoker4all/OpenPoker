import React, { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { getToken } from '../lib/api';
import { tenantApi } from '../lib/tenant-api';
import { copyToClipboard } from '../lib/clipboard';
import '../tenant-hub.css';

export function OrganizerSuperAdminBanner({ userId, onNavigateTab }: { userId: number; onNavigateTab: (tab: 'management' | 'my-casino' | 'my-tables' | 'transfers' | 'nervixpay') => void }) {
  const { navigate } = useApp();
  const [slug, setSlug] = useState('');
  const [draftSlug, setDraftSlug] = useState('');
  const [casinoUrl, setCasinoUrl] = useState('');
  const [active, setActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    fetch(`/api/organizers/${userId}`, { headers: { authorization: `Bearer ${getToken()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((club) => {
        if (!live || !club) return;
        setActive(Boolean(club.membershipActive));
        if (club.slug) {
          setSlug(club.slug);
          setDraftSlug(club.slug);
        }
        if (club.casinoUrl) setCasinoUrl(club.casinoUrl);
      })
      .catch(() => { /* inactive organizers return 403 on public profile */ });
    return () => { live = false; };
  }, [userId]);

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
    const share = `${window.location.origin}/#/c/${slug}`;
    if (await copyToClipboard(share)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setMsg(`Share link: ${share}`);
    }
  };

  return (
    <section className="th-setup-banner" aria-label="Casino Super Admin Setup">
      <div className="th-setup-top">
        <div>
          <p className="th-eyebrow">YOUR ONLINE CASINO · SUPER ADMIN</p>
          <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>
            {active ? (casinoUrl || `${slug || 'your-club'}.openplayers.live`) : 'Activate your $9/mo membership to launch your own casino website'}
          </h3>
          <p style={{ margin: 0, color: '#b7b0be', fontSize: 13 }}>
            {active
              ? 'Your independent casino website is live inside your monthly subscription. Add plugins, open tables, and share your link directly.'
              : 'Your $9/mo Organizer subscription includes your own <club>.openplayers.live website, 100,000 Cash Chips, and unlocks all Marketplace plugins.'}
          </p>
        </div>
        <div className="th-actions">
          {active && slug ? (
            <>
              <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(`/c/${slug}`)}>Open My Casino →</button>
              <button type="button" className="th-btn" onClick={() => void copyShareUrl()}>{copied ? 'Link Copied ✓' : 'Copy Share Link'}</button>
            </>
          ) : (
            <button type="button" className="th-btn th-btn-primary" onClick={() => onNavigateTab('management')}>Activate $9/mo Membership →</button>
          )}
        </div>
      </div>

      {active && (
        <>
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
            {msg && <span style={{ color: '#86efac', fontSize: 12.5 }}>{msg}</span>}
            {err && <span role="alert" style={{ color: '#fca5a5', fontSize: 12.5 }}>{err}</span>}
          </form>
          {slug && (
            <p style={{ margin: 0, color: '#a9a1b0', fontSize: 12 }}>
              Shareable immediately at <code>{window.location.origin}/#/c/{slug}</code> (custom subdomain <code>{slug}.openplayers.live</code> activates once wildcard DNS is enabled).
            </p>
          )}
        </>
      )}

      <ol className="th-setup-steps">
        <li>
          <strong>1. Subscription {active ? '✓' : ''}</strong>
          <span>$9/mo unlocks your website, 100k Cash Chips &amp; plugins.</span>
        </li>
        <li>
          <strong>2. Casino Website</strong>
          <span>{slug ? `${slug}.openplayers.live` : 'Claim your club URL above.'}</span>
        </li>
        <li>
          <strong>3. Enable Games</strong>
          <span>Open Cash Tables, Tournaments &amp; Spin &amp; Go in My Tables.</span>
        </li>
        <li>
          <strong>4. Chips &amp; NervixPay</strong>
          <span>Set Cash Chip price and distribute to your players.</span>
        </li>
      </ol>
    </section>
  );
}
