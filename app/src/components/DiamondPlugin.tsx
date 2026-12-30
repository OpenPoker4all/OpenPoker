// SPDX-License-Identifier: AGPL-3.0-only
import { useApp } from '../lib/store';
import { useDiamonds } from '../lib/useDiamonds';

export const DIAMOND_PLUGIN_ID = 'diamond-plugin';

/** In the Marketplace details: an organizer adds the plug-in to their own club, or removes it. */
export function DiamondPlugin({ userId, onChange, onLeave }: { userId: number; onChange: () => void; onLeave: () => void }) {
  const { navigate } = useApp();
  const { account, error, notice, busy, send, refresh } = useDiamonds(userId);
  const change = async (path: string, body: object, success: string) => { await send(path, body, success); onChange(); };
  const open = (path: string) => { onLeave(); navigate(path); };
  const messages = <>{error && <div className="mp-notice mp-notice-error" role="alert">{error}</div>}{notice && <p role="status">{notice}</p>}</>;
  if (!account) return <>{error ? <>{messages}<button type="button" className="mp-button mp-button-secondary" disabled={busy} onClick={() => void refresh()}>Try again</button></> : <p role="status">Checking your club…</p>}</>;
  if (!account.organizer) return <><p>The Diamond plug-in is for clubs. You need an active organizer membership to add it.</p>
    <button type="button" className="mp-button mp-button-primary" onClick={() => open('/organiser?tab=management')}>View organizer membership</button></>;
  const { added, terms } = account.organizer.plugin;
  return <>{messages}
    {added ? <><p><strong>The Diamond plug-in is in your club.</strong> If you remove it, sales and buy-backs stop. Your stock and your players’ Diamonds stay.</p>
      <button type="button" className="mp-button mp-button-primary" onClick={() => open('/organiser?tab=transfers')}>Manage Diamonds</button>
      <button type="button" className="mp-button mp-button-secondary" disabled={busy} onClick={() => { if (window.confirm('Remove the Diamond plug-in from your club? Sales and buy-backs stop.')) void change('/plugin/remove', {}, 'The Diamond plug-in is removed. Stock and balances stay.'); }}>Remove from my club</button></>
      : <><p>By adding the plug-in you accept this statement:</p><blockquote>{terms.text}</blockquote>
        <button type="button" className="mp-button mp-button-primary" disabled={busy} onClick={() => void change('/plugin', { version: terms.version }, 'The Diamond plug-in is in your club.')}>Accept and add to my club</button></>}
  </>;
}
