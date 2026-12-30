import { useCallback, useEffect, useState } from 'react';
import { organizerFundingApi } from '../lib/organizer-funding-api';
import { appLocale } from '../lib/appLocale';
import '../club-credit-price.css';

const MIN_PRICE_USD = 0.01;
const MAX_PRICE_USD = 1000;

/** Real-money USD price for one club credit (one Cash Chip). Play Money never uses this format. */
export const creditPriceUsd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

type Props = { userId: number; onSaved?: () => Promise<void>; card?: boolean };

/**
 * The organizer's own USD price per club credit. Saving changes the rate for future
 * member requests only; requests already sent keep the total they were quoted.
 */
export function ClubCreditPrice({ userId, onSaved, card = false }: Props) {
  const [cents, setCents] = useState<number | null | undefined>(undefined);
  const [price, setPrice] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  // A price only exists where the operator is licensed to sell chips to players.
  const [sales, setSales] = useState(false);
  const load = useCallback(async () => {
    const { clubs, playerSales } = await organizerFundingApi.clubs();
    setCents(clubs.find(c => c.id === userId)?.cents ?? null); setSales(playerSales === true);
  }, [userId]);
  useEffect(() => { void load().catch(e => setError(e instanceof Error ? e.message : 'Price unavailable.')); }, [load]);

  const save = async () => {
    const value = Number(price);
    if (!Number.isFinite(value) || value < MIN_PRICE_USD || value > MAX_PRICE_USD) { setError(`Enter a price from $${MIN_PRICE_USD.toFixed(2)} to $${MAX_PRICE_USD.toFixed(2)}.`); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await organizerFundingApi.setPrice(Math.round(value * 100));
      await load(); setPrice(''); setNotice('Price saved. Requests already sent keep their quoted total.');
      await onSaved?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'Price update failed.'); } finally { setBusy(false); }
  };

  if (!sales) return null;
  const panel = <section className="ccp" aria-labelledby={`club-price-${userId}`}>
    <p className="ccp-kicker">REAL-MONEY CLUB PRICE</p>
    <h3 id={`club-price-${userId}`}>Your club credit price</h3>
    {cents === undefined ? <p className="ccp-note">Loading price…</p> : cents === null
      ? <div className="ccp-rate is-unset"><b>No price set</b><span>You quote each member request individually.</span></div>
      : <div className="ccp-rate"><b>{creditPriceUsd(cents)}</b><span>per credit · 1 credit = 1 Cash Chip in your club</span></div>}
    {error && <p className="ccp-msg" role="alert">{error}</p>}{notice && <p className="ccp-msg" role="status">{notice}</p>}
    <form className="ccp-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label htmlFor={`club-price-input-${userId}`}>{cents == null ? 'Set price per credit' : 'New price per credit'}
        <span className="ccp-field"><i aria-hidden="true">$</i><input id={`club-price-input-${userId}`} required type="number" inputMode="decimal" min={MIN_PRICE_USD} max={MAX_PRICE_USD} step="0.01" placeholder="0.00" value={price} onChange={e => setPrice(e.target.value)} /><em>USD</em></span>
      </label>
      <button disabled={busy}>{busy ? 'Saving…' : 'Save price'}</button>
    </form>
    <p className="ccp-note">Approved members see this price and their total before they request credits. A new price applies to future requests only; requests already sent keep their quoted total. Play Money is separate and never priced.</p>
  </section>;
  return card ? <div className="ow-card">{panel}</div> : panel;
}
