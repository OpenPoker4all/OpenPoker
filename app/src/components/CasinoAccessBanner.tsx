import React, { useState } from 'react';
import { useApp } from '../lib/store';
import { casinoAccess, type CasinoActionKey } from '../lib/casinoAccess';
import { accountIdentity } from '../lib/accountHub';
import './casino-access.css';

/** Top of the Casino tab: guest play for visitors, an upgrade for guest accounts, nothing for players. */
export function CasinoAccessBanner() {
  const { user, enterGuest, navigate, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const access = casinoAccess(user, accountIdentity(user));
  if (!access.showBanner) return null;

  const run = async (key: CasinoActionKey) => {
    if (key !== 'guest') { navigate('/login'); return; }
    setBusy(true);
    try { await enterGuest(); } catch (error) { toast({ kind: 'error', title: 'Guest sign-in unavailable', body: error instanceof Error ? error.message : 'Please try again.' }); } finally { setBusy(false); }
  };

  return (
    <section className={`ca-banner ca-${access.kind}`} aria-label="Casino access">
      <div className="ca-copy">
        {access.badge && <span className="ca-badge">{access.badge}</span>}
        <b>{access.title}</b>
        <p>{access.copy}</p>
      </div>
      <div className="ca-actions">
        {access.actions.map((a) => (
          <button key={a.key} type="button" className={a.primary ? 'ca-primary' : 'ca-secondary'} disabled={busy} onClick={() => run(a.key)}>
            {busy && a.key === 'guest' ? 'Starting…' : a.label}
          </button>
        ))}
      </div>
    </section>
  );
}
