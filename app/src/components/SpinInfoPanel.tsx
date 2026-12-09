import { useEffect, useState } from 'react';
import { type LobbyTable } from '../lib/api';
import { spinChips } from '../lib/spinEntry';
import { cashChips } from '../lib/organizer-chips-api';
import { appLocale } from '../lib/appLocale';

type SpinPayout = { multiplier: number; prizePool: number; prizes: number[]; oneIn: number; blindUp: string };
type SpinInfo = { buyIn: number; seats: number; payouts: SpinPayout[]; blinds: { level: number; smallBlind: number; bigBlind: number }[] };
type Tab = 'info' | 'blinds' | 'payout';

type Props = { table: LobbyTable | null };

/** Jackpot SNG side panel: Info / Blind Structure / Payout for the selected stake. */
export function SpinInfoPanel({ table }: Props) {
  const buyIn = table?.min_buyin ?? null;
  const paid = Boolean(table?.chip_economy);
  const formatChips = paid ? cashChips : spinChips;
  const [tab, setTab] = useState<Tab>('info');
  const [info, setInfo] = useState<SpinInfo | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!buyIn || paid) { setInfo(null); return; }
    const controller = new AbortController();
    setFailed(false);
    fetch(`/api/spin/info?buyin=${buyIn}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setInfo(d.info))
      .catch((e) => { if (e?.name !== 'AbortError') { setInfo(null); setFailed(true); } });
    return () => controller.abort();
  }, [buyIn, paid]);

  if (!buyIn) return <div className="spin-info muted small">Select a Jackpot SNG table to see its rules.</div>;
  if (paid) {
    const rakePercent = table?.rakePercent ?? 5, entryTotal = buyIn * 3, rake = entryTotal * rakePercent / 100;
    return <div className="spin-info"><div className="spin-info-body small"><p>3-max hyper turbo. Three {cashChips(buyIn)} entries form a {cashChips(entryTotal)} pool.</p><p className="muted">Rake {cashChips(rake)} ({rakePercent}%); winner takes {cashChips(entryTotal - rake)}. Fixed pooled payout — no wheel, multiplier, or jackpot reserve.</p></div></div>;
  }
  if (failed) return <div className="spin-info muted small">Jackpot SNG details are unavailable for this stake.</div>;
  if (!info) return <div className="spin-info muted small">Loading…</div>;
  const top = info.payouts[0];
  return (
    <div className="spin-info">
      <div className="spin-info-tabs" role="tablist">
        {([['info', 'Info'], ['blinds', 'Blind Structure'], ['payout', 'Payout']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'info' && (
        <div className="spin-info-body small">
          <p>{info.seats}-max hyper turbo. Buy-in {formatChips(info.buyIn)}; the wheel sets the prize pool from ×2 up to ×{top.multiplier.toLocaleString(appLocale())}.</p>
          <p className="muted">×10 and above pay several places and raise blinds by hands; smaller multipliers are winner-takes-all with blinds every 1–3 minutes. Play money only.</p>
        </div>
      )}
      {tab === 'blinds' && (
        <table className="spin-info-table small">
          <thead><tr><th>Lvl</th><th>Blinds</th></tr></thead>
          <tbody>{info.blinds.map((b) => <tr key={b.level}><td>{b.level}</td><td>{b.smallBlind}/{b.bigBlind}</td></tr>)}</tbody>
        </table>
      )}
      {tab === 'payout' && (
        <table className="spin-info-table small">
          <thead><tr><th>×</th><th>Prize pool</th><th>1st / 2nd / 3rd</th><th>Odds</th><th>Blinds up</th></tr></thead>
          <tbody>{info.payouts.map((p) => (
            <tr key={p.multiplier}>
              <td>×{p.multiplier.toLocaleString(appLocale())}</td>
              <td>{formatChips(p.prizePool)}</td>
              <td>{p.prizes.filter((x) => x > 0).map((prize) => formatChips(prize)).join(' / ')}</td>
              <td>1 in {p.oneIn.toLocaleString(appLocale())}</td>
              <td>{p.blindUp}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
