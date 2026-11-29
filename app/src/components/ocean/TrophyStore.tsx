import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import { TrophyCup } from './TrophyCup';
import './trophy-store.css';

type Ingredient = { kind: string; count: number };
type Trophy = { id: string; name: string; rank: number; playMoney: number; cost: number; gems: number; points: number; recipe: Ingredient[] | null };
type Owned = { kind: string; count: number };
type Shop = { trophies: Trophy[]; ceiling: number; funds: number; gems: number; points: number; owned: Owned[] };
type Pay = 'play-money' | 'gems';

const n = (v: number) => Math.trunc(v).toLocaleString('en-US');
type Pending = { id: string; action: 'buy' | 'forge' } | null;

/**
 * Trophy Store: trophies bought with the Play Money above the 10,000 reload ceiling or with GEMs, and the Trophy
 * Forge that trades two of the trophy two steps below plus one just below for the next one.
 */
export function TrophyStore() {
  const { refreshUser, toast } = useApp();
  const [shop, setShop] = useState<Shop | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError('');
    try { setShop(await api.trophies()); } catch (e: any) { setError(e.message || 'Could not load the Trophy Store'); }
  };
  useEffect(() => { void load(); }, []);

  if (error) return <p className="ts-error" role="alert">{error} <button type="button" onClick={() => void load()}>Retry</button></p>;
  if (!shop) return <div className="ts-loading" aria-busy="true">Loading the Trophy Store…</div>;

  const have = new Map(shop.owned.map((o) => [o.kind, o.count]));
  const nameOf = new Map(shop.trophies.map((t) => [t.id, t.name]));
  const canForge = (t: Trophy) => !!t.recipe && t.recipe.every((r) => (have.get(r.kind) ?? 0) >= r.count);
  const recipeText = (t: Trophy) => (t.recipe ?? []).map((r) => `${r.count} × ${nameOf.get(r.kind)}`).join(' + ');

  const act = async (t: Trophy, action: 'buy' | 'forge', pay: Pay = 'play-money') => {
    setBusy(true);
    try {
      if (action === 'buy') await api.buyTrophy(t.id, pay); else await api.forgeTrophy(t.id);
      toast({ kind: 'reward', title: action === 'buy' ? 'Trophy bought' : 'Trophy forged', body: t.name });
      setConfirm(null);
      await load(); await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: action === 'buy' ? 'Cannot buy' : 'Cannot forge', body: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="ts">
      <div className="ts-head">
        <div className="ts-stat"><span>Profit to spend</span><b>{n(shop.funds / 100)} Play Money</b><small>Your Play Money above {n(shop.ceiling / 100)}</small></div>
        <div className="ts-stat"><span>GEMs</span><b>{n(shop.gems)}</b><small>Earned from rake at the tables</small></div>
        <div className="ts-stat"><span>Trophy value</span><b>{n(shop.points)}</b><small><a href="#/leaderboard">See the leaderboard</a></small></div>
      </div>

      <ul className="ts-grid">
        {shop.trophies.map((t) => {
          const owned = have.get(t.id) ?? 0;
          const pmOk = shop.funds >= t.cost;
          const gemOk = shop.gems >= t.gems;
          const short = !pmOk && !gemOk;
          const forgeable = canForge(t);
          const asking = confirm?.id === t.id ? confirm.action : null;
          return (
            <li key={t.id} className={`ts-item${owned ? ' is-owned' : ''}`}>
              {owned > 0 && <span className="ts-owned">× {owned}</span>}
              <div className="ts-art"><TrophyCup id={t.id} size={84} /></div>
              <h3 className="ts-name">{t.name}</h3>
              <p className="ts-price">{n(t.playMoney)} <small>Play Money</small></p>
              <p className="ts-gem-price">or {n(t.gems)} GEMs</p>
              {t.recipe && <p className="ts-recipe">Forge: {recipeText(t)}</p>}
              {asking === 'buy' ? (
                <div className="ts-confirm ts-pay">
                  <button type="button" className="ts-yes" disabled={busy || !pmOk} onClick={() => void act(t, 'buy', 'play-money')}
                    aria-label={`Pay ${n(t.playMoney)} Play Money${pmOk ? '' : ', not enough profit above 10,000'}`}>{busy ? 'Working…' : `${n(t.playMoney)} Play Money`}</button>
                  <button type="button" className="ts-yes ts-gem" disabled={busy || !gemOk} onClick={() => void act(t, 'buy', 'gems')}
                    aria-label={`Pay ${n(t.gems)} GEMs${gemOk ? '' : ', not enough GEMs'}`}>{busy ? 'Working…' : `${n(t.gems)} GEMs`}</button>
                  <button type="button" className="ts-no" onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              ) : asking ? (
                <div className="ts-confirm">
                  <button type="button" className="ts-yes" disabled={busy} onClick={() => void act(t, asking)}>{busy ? 'Working…' : 'Forge it'}</button>
                  <button type="button" className="ts-no" onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              ) : (
                <div className="ts-actions">
                  <button type="button" className="ts-buy" disabled={short} onClick={() => setConfirm({ id: t.id, action: 'buy' })}
                    aria-label={`Buy ${t.name} for ${n(t.playMoney)} Play Money or ${n(t.gems)} GEMs${short ? ', not enough profit above 10,000 or GEMs' : ''}`}>Buy</button>
                  {t.recipe && (
                    <button type="button" className="ts-forge" disabled={!forgeable} onClick={() => setConfirm({ id: t.id, action: 'forge' })}
                      aria-label={`Forge ${t.name} from ${recipeText(t)}${forgeable ? '' : ', missing trophies'}`}>Forge</button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="ts-note">You can reload Play Money up to 10,000. Only what you win above 10,000, or the GEMs you earn from rake, buys trophies. Trophies stay yours, even after a reload, and rank you on the leaderboard: the most valuable trophy counts first. Play Money has no cash value.</p>
    </div>
  );
}
