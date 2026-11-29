import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import './gem-store.css';

type Voucher = { id: string; name: string; playMoney: number; cost: number };
type History = { id: number; memo: string; amount: number; created_at: string };

const n = (v: number) => v.toLocaleString();
/** Voucher colour band by size, like the GGPoker GEM Store. */
const band = (pm: number) => (pm >= 50_000 ? 'ruby' : pm >= 2_500 ? 'royal' : pm >= 100 ? 'sea' : 'bronze');

/** GEM Store: trade GEMs for Play Money vouchers (GGPoker's GEM prices). */
export function GemStore() {
  const { refreshUser, toast } = useApp();
  const [data, setData] = useState<{ gems: number; items: Voucher[]; history: History[] } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const load = async () => {
    try { setData(await api.ocean()); } catch (e: any) { toast({ kind: 'error', title: 'GEM Store', body: e.message }); }
  };
  useEffect(() => { load(); }, []);

  const redeem = async (v: Voucher) => {
    setBusy(v.id);
    try {
      await api.buyOcean(v.id);
      toast({ kind: 'reward', title: 'Redeemed', body: `${n(v.playMoney)} Play Money added` });
      setConfirm(null);
      await load(); await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: 'Cannot redeem', body: e.message }); }
    finally { setBusy(null); }
  };

  if (!data) return <div className="gs-loading" aria-busy="true">Loading the GEM Store…</div>;
  return (
    <div className="gs">
      <div className="gs-head">
        <span className="gs-balance"><span className="gs-gem" aria-hidden="true" />{n(data.gems)}<span className="sr-only"> GEMs</span></span>
        <button type="button" className="gs-history-link" onClick={() => setShowHistory((s) => !s)} aria-expanded={showHistory}>
          {showHistory ? 'Show the store' : 'Show history'}
        </button>
      </div>

      {showHistory ? (
        <ul className="gs-history">
          {data.history.length === 0 && <li className="gs-empty">No GEM redemptions yet.</li>}
          {data.history.map((h) => (
            <li key={h.id}><span>{h.memo.replace(/^Ocean store: /, '')}</span><time>{new Date(h.created_at).toLocaleDateString()}</time></li>
          ))}
        </ul>
      ) : (
        <ul className="gs-grid">
          {data.items.map((v) => {
            const short = data.gems < v.cost;
            const asking = confirm === v.id;
            return (
              <li key={v.id} className={`gs-item band-${band(v.playMoney)}`}>
                <div className="gs-voucher" aria-hidden="true">
                  <span className="gs-ticket"><b>{n(v.playMoney)}</b><small>Play Money</small></span>
                </div>
                {asking ? (
                  <div className="gs-confirm">
                    <button type="button" className="gs-yes" disabled={busy === v.id} onClick={() => redeem(v)}>{busy === v.id ? 'Redeeming…' : 'Redeem'}</button>
                    <button type="button" className="gs-no" onClick={() => setConfirm(null)}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="gs-price" disabled={short} onClick={() => setConfirm(v.id)}
                    aria-label={`${v.name} for ${n(v.cost)} GEMs${short ? ', not enough GEMs' : ''}`}>
                    <span className="gs-gem" aria-hidden="true" />{n(v.cost)}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="gs-note">Every 1 Play Money of rake you pay earns 100 GEMs, times your rank's GEM multiplier. Play Money has no cash value.</p>
    </div>
  );
}
