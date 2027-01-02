import { BrowserSurface, GoldSurfaceLabel } from './BrowserSurface';
import React, { useState } from 'react';
import { useApp } from '../lib/store';
import { casinoAccess, type CasinoActionKey } from '../lib/casinoAccess';
import { accountIdentity } from '../lib/accountHub';
import { FRAMED } from '../lib/framed';
import { SIGN_UP_ROUTE } from '../lib/entryRoute';
import './casino-access.css';

/** Top of the Casino tab: guest play for visitors, an upgrade for guest accounts, nothing for players. */
export function CasinoAccessBanner() {
  const { user, enterGuest, navigate } = useApp();
  const [busy, setBusy] = useState(false);
  const access = casinoAccess(user, accountIdentity(user));
  if (!access.showBanner || (FRAMED && access.kind === 'guest')) return null;

  const run = async (key: CasinoActionKey) => {
    if (key !== 'guest') { navigate(key === 'register' ? SIGN_UP_ROUTE : '/login'); return; }
    setBusy(true);
    try { await enterGuest(); } finally { setBusy(false); }
  };

  return (
    <section className={`ca-banner ca-${access.kind}`} aria-label="Casino access">
      <BrowserSurface panel />
      <div className="ca-copy">
        {access.badge && <span className="ca-badge"><GoldSurfaceLabel>{access.badge}</GoldSurfaceLabel></span>}
        <b>{access.title}</b>
        <p className="ca-full">{access.copy}</p>
        <p className="ca-line" title={access.copy}>{access.line}</p>
      </div>
      <div className="ca-actions">
        {access.actions.map((a) => (
          <button key={a.key} type="button" className={a.primary ? 'ca-primary' : 'ca-secondary'} disabled={busy} onClick={() => run(a.key)}>
            {a.primary && <BrowserSurface />}{busy && a.key === 'guest' ? 'Starting…' : a.label}
          </button>
        ))}
      </div>
    </section>
  );
}
