import { FormEvent, useCallback, useEffect, useState } from 'react';
import { adminOwnerApi, CasinoConfig, fmtLocalDate } from '../lib/admin-owner-api';
import { appLocale } from '../lib/appLocale';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';
import { playMoney } from '../lib/tournamentMoney';

const GAME_LABELS: Record<string, string> = {
  roulette: 'Roulette',
  blackjack: 'Blackjack',
  crash: 'Crash',
  baccarat: 'Baccarat',
  dragontiger: 'Dragon Tiger',
  sicbo: 'Sic Bo',
  slots: 'Slots',
  propbet: 'House & Player Prop Bets',
};

export function AdminCasino({ onDirtyChange }: { onDirtyChange: (isDirty: boolean) => void }) {
  const { toast } = useApp();
  const [data, setData] = useState<any | null>(null);
  const [cfg, setCfg] = useState<CasinoConfig | null>(null);
  const [tab, setTab] = useState<'games' | 'slots' | 'rounds' | 'gamingo'>('games');
  const [busy, setBusy] = useState(false);
  const [clearReason, setClearReason] = useState('');
  const [rtpReports, setRtpReports] = useState<Record<string, any>>({});
  const [catalogProbe, setCatalogProbe] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await adminOwnerApi.casinoOverview();
      setData(res);
      setCfg(res.config);
    } catch (e: any) {
      toast({ kind: 'error', title: 'Casino', body: e?.message || 'Failed to load casino control center' });
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);
  const isDirty = cfg !== null && JSON.stringify(cfg) !== JSON.stringify(data?.config);
  useEffect(() => { onDirtyChange(isDirty); return () => onDirtyChange(false); }, [isDirty, onDirtyChange]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      await load();
    } catch (e: any) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusy(false);
    }
  };

  const saveConfig = (e: FormEvent) => {
    e.preventDefault();
    if (!cfg) return;
    void run('Casino configuration saved', async () => {
      const res = await adminOwnerApi.casinoSaveConfig(cfg);
      setCfg(res.config);
    });
  };

  const toggleSlot = (id: string) => {
    if (!cfg) return;
    const set = new Set(cfg.disabledSlots);
    if (set.has(id)) set.delete(id); else set.add(id);
    setCfg({ ...cfg, disabledSlots: [...set] });
  };

  const togglePlugin = (id: string) => {
    if (!cfg) return;
    const set = new Set(cfg.disabledSlotPlugins);
    if (set.has(id)) set.delete(id); else set.add(id);
    setCfg({ ...cfg, disabledSlotPlugins: [...set] });
  };

  const stats: Record<string, any> = data?.stats || {};
  const totals = Object.values(stats).reduce((acc: any, s: any) => ({
    entries: acc.entries + Number(s.entries || 0),
    debited: acc.debited + Number(s.debited || 0),
    credited: acc.credited + Number(s.credited || 0),
    houseNet: acc.houseNet + Number(s.houseNet || 0),
    entries24h: acc.entries24h + Number(s.entries24h || 0),
  }), { entries: 0, debited: 0, credited: 0, houseNet: 0, entries24h: 0 });

  return (
    <section aria-label="Casino games control">
      <div className="own-header">
        <div>
          <h2>Casino Games &amp; Gamingo Control Center</h2>
          <p className="own-sub">Control house game availability and bet limits, manage slots and creator slot plugins, rescue stuck Blackjack/Crash rounds, and monitor Gamingo partner demos.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void load()}>Refresh</button>
      </div>

      <div className="own-kpis">
        <div className="own-kpi"><span>Casino master status</span><b>{cfg?.enabled ? 'Online' : 'Paused'}</b></div>
        <div className="own-kpi"><span>Total casino rounds</span><b>{totals.entries.toLocaleString(appLocale())}</b></div>
        <div className="own-kpi"><span>24h rounds</span><b>{totals.entries24h.toLocaleString(appLocale())}</b></div>
        <div className="own-kpi"><span>House net (Play Money)</span><b>{playMoney(totals.houseNet)}</b></div>
        <div className="own-kpi"><span>Active BJ / Crash</span><b>{(data?.activeBlackjack?.length || 0)} / {(data?.activeCrash?.length || 0)}</b></div>
      </div>

      <div className="own-tabs">
        {([
          ['games', 'House Games & Limits'],
          ['slots', `Slots & Plugins (${(data?.builtInSlots?.length || 0) + (data?.slotPlugins?.length || 0)})`],
          ['rounds', `Active Rounds & Wins (${(data?.activeBlackjack?.length || 0) + (data?.activeCrash?.length || 0)})`],
          ['gamingo', 'Gamingo Partner'],
        ] as const).map(([k, lbl]) => (
          <button key={k} type="button" className={`own-tab${tab === k ? ' is-active' : ''}`} onClick={() => setTab(k)}>{lbl}</button>
        ))}
      </div>

      {tab === 'games' && cfg && (
        <form onSubmit={saveConfig}>
          <div className="own-card">
            <h4>Global Casino Master Switch</h4>
            <label className="row" style={{ gap: 8, marginBottom: 10 }}>
              <input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} />
              <span><strong>Casino games enabled</strong> (uncheck to pause all house casino games immediately)</span>
            </label>
            <label className="own-field">
              <span>Maintenance notice (shown to players if paused)</span>
              <input maxLength={240} placeholder="Casino maintenance in progress…" value={cfg.maintenanceMessage} onChange={(e) => setCfg({ ...cfg, maintenanceMessage: e.target.value })} />
            </label>
          </div>

          <div className="own-card" style={{ padding: 0, marginTop: 12 }}>
            <div style={{ padding: '10px 14px' }}><strong>Per-Game Controls, Bet Limits (cents) &amp; House Performance</strong></div>
            <table className="admin-table">
              <thead><tr><th>Game</th><th>Enabled</th><th>Min Bet (cents)</th><th>Max Bet (cents)</th><th>Rounds (24h)</th><th>House Net</th></tr></thead>
              <tbody>
                {Object.entries(GAME_LABELS).map(([key, label]) => {
                  const g = cfg.games[key] || { enabled: true, minBet: 10, maxBet: 1_000_000 };
                  const st = stats[key] || { entries: 0, entries24h: 0, houseNet: 0 };
                  return (
                    <tr key={key}>
                      <td><strong>{label}</strong></td>
                      <td><input type="checkbox" aria-label={`Enable ${label}`} checked={g.enabled} onChange={(e) => setCfg({ ...cfg, games: { ...cfg.games, [key]: { ...g, enabled: e.target.checked } } })} /></td>
                      <td><input className="admin-input" type="number" aria-label={`${label}: minimum bet in cents`} min={1} max={100000000} value={g.minBet} onChange={(e) => setCfg({ ...cfg, games: { ...cfg.games, [key]: { ...g, minBet: Number(e.target.value) } } })} /></td>
                      <td><input className="admin-input" type="number" aria-label={`${label}: maximum bet in cents`} min={1} max={100000000} value={g.maxBet} onChange={(e) => setCfg({ ...cfg, games: { ...cfg.games, [key]: { ...g, maxBet: Number(e.target.value) } } })} /></td>
                      <td>{st.entries.toLocaleString(appLocale())} ({st.entries24h})</td>
                      <td style={{ color: st.houseNet >= 0 ? '#7fe0a0' : '#ff9a9a' }}>{playMoney(st.houseNet)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="own-actions"><button type="submit" className="btn btn-red btn-sm" disabled={busy}>Save casino settings</button></div>
        </form>
      )}

      {tab === 'slots' && cfg && (
        <form onSubmit={saveConfig}>
          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Built-in Slot Machines</strong></div>
            <table className="admin-table">
              <thead><tr><th>Slot</th><th>ID</th><th>Stakes</th><th>Top Prize</th><th>Enabled</th></tr></thead>
              <tbody>
                {(data?.builtInSlots || []).map((s: any) => {
                  const on = !cfg.disabledSlots.includes(s.id);
                  return (
                    <tr key={s.id}>
                      <td><strong>{s.name}</strong><div className="muted small">{s.tagline}</div></td>
                      <td className="muted small">{s.id}</td>
                      <td className="muted small">{(s.bets || []).map((b: number) => playMoney(b)).join(', ')}</td>
                      <td>{s.topPrize ? playMoney(s.topPrize) : '—'}</td>
                      <td><input type="checkbox" aria-label={`Enable ${s.name}`} checked={on} onChange={() => toggleSlot(s.id)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="own-card" style={{ padding: 0, marginTop: 12 }}>
            <div style={{ padding: '10px 14px' }}><strong>Creator Slot Plugins (SDK)</strong></div>
            <table className="admin-table">
              <thead><tr><th>Plugin</th><th>Creator</th><th>Target RTP</th><th>Measured RTP (50k)</th><th>Enabled</th><th>Verify</th></tr></thead>
              <tbody>
                {!(data?.slotPlugins || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>No slot plugins loaded.</td></tr>}
                {(data?.slotPlugins || []).map((pl: any) => {
                  const on = !cfg.disabledSlotPlugins.includes(pl.id);
                  const rep = rtpReports[pl.id];
                  return (
                    <tr key={pl.id}>
                      <td title={pl.summary || ''}><strong>{pl.name}</strong><div className="muted small">{pl.id} · v{pl.version || '1.0.0'}</div></td>
                      <td>{pl.creator || '—'}</td>
                      <td>{Array.isArray(pl.rtpBounds) ? `${pl.rtpBounds[0]}%–${pl.rtpBounds[1]}%` : '—'}</td>
                      <td className="small">{rep ? `${rep.rtpPercent}% (${rep.withinBounds ? 'PASS' : 'WARN'})` : '—'}</td>
                      <td><input type="checkbox" aria-label={`Enable ${pl.name}`} checked={on} onChange={() => togglePlugin(pl.id)} /></td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={async () => {
                          setBusy(true);
                          try {
                            const r = await adminOwnerApi.casinoVerifySlotPluginRtp(pl.id);
                            setRtpReports((prev) => ({ ...prev, [pl.id]: r.report }));
                            toast({ kind: 'success', title: `${pl.name} RTP verified`, body: `${r.report.rtpPercent}% over ${r.report.spins.toLocaleString(appLocale())} spins` });
                          } catch (e: any) { toast({ kind: 'error', title: 'RTP verify failed', body: e?.message }); }
                          finally { setBusy(false); }
                        }}>Verify RTP (50k)</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="own-actions"><button type="submit" className="btn btn-red btn-sm" disabled={busy}>Save slot toggles</button></div>
        </form>
      )}

      {tab === 'rounds' && (
        <>
          <div className="own-card">
            <div className="between">
              <h4 style={{ margin: 0 }}>Stuck Round Rescue</h4>
              <input className="admin-input" placeholder="Audit reason for clearing round…" value={clearReason} onChange={(e) => setClearReason(e.target.value)} />
            </div>
          </div>

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Live Blackjack Hands ({data?.activeBlackjack?.length || 0})</strong></div>
            <table className="admin-table">
              <thead><tr><th>Player</th><th>Bet</th><th>Dealer Card</th><th>Player Cards</th><th>Actions</th></tr></thead>
              <tbody>
                {!(data?.activeBlackjack || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No active Blackjack hands.</td></tr>}
                {(data?.activeBlackjack || []).map((h: any) => (
                  <tr key={h.userId}>
                    <td>#{h.userId} · {h.nick} (@{h.login})</td>
                    <td>{playMoney(h.bet)}</td>
                    <td>{h.dealerUpCard || '—'}</td>
                    <td>{h.playerCards} cards</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Blackjack hand cleared & refunded', async () => { await adminOwnerApi.casinoClearBlackjack(h.userId, { refund: true, reason: clearReason || 'Admin stuck hand refund' }); setClearReason(''); })}>Clear &amp; refund</button>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Blackjack hand cleared', async () => { await adminOwnerApi.casinoClearBlackjack(h.userId, { refund: false, reason: clearReason || 'Admin stuck hand clear' }); setClearReason(''); })}>Clear only</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Active Crash Rounds ({data?.activeCrash?.length || 0})</strong></div>
            <table className="admin-table">
              <thead><tr><th>Round</th><th>Player</th><th>Bet</th><th>Status</th><th>Age</th><th>Actions</th></tr></thead>
              <tbody>
                {!(data?.activeCrash || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>No active Crash rounds.</td></tr>}
                {(data?.activeCrash || []).map((r: any) => (
                  <tr key={r.roundId}>
                    <td className="muted small">{r.roundId.slice(0, 8)}</td>
                    <td>#{r.userId} · {r.nick}</td>
                    <td>{playMoney(r.bet)}</td>
                    <td><span className="own-badge">{r.status}</span></td>
                    <td>{r.ageSec}s</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {r.status === 'live' && (
                          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Crash round cleared & refunded', async () => { await adminOwnerApi.casinoClearCrash(r.roundId, { refund: true, reason: clearReason || 'Admin stuck round refund' }); setClearReason(''); })}>Clear &amp; refund</button>
                        )}
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Crash round cleared', async () => { await adminOwnerApi.casinoClearCrash(r.roundId, { refund: false, reason: clearReason || 'Admin stuck round clear' }); setClearReason(''); })}>Clear only</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Recent Casino Wins</strong></div>
            <table className="admin-table">
              <thead><tr><th>Player</th><th>Game</th><th>Amount</th><th>Memo</th><th>When</th></tr></thead>
              <tbody>
                {!(data?.recentBigWins || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No recent casino wins.</td></tr>}
                {(data?.recentBigWins || []).map((w: any) => (
                  <tr key={w.id}>
                    <td>#{w.user_id} · {w.nick || w.login}</td>
                    <td>{w.kind}</td>
                    <td className="gold">{playMoney(w.amount)}</td>
                    <td className="muted small">{w.memo}</td>
                    <td className="muted small">{fmtLocalDate(w.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'gamingo' && (
        <>
          <div className="own-card">
            <div className="between">
              <h4 style={{ margin: 0 }}>Gamingo Partner Casino Integration</h4>
              <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={async () => {
                setBusy(true);
                try {
                  const res = await adminOwnerApi.casinoGamingoAction({ probeCatalog: true });
                  setCatalogProbe(res.catalogProbe);
                  toast({ kind: res.catalogProbe?.ok ? 'success' : 'error', title: 'Gamingo catalog probe', body: res.catalogProbe?.ok ? `${res.catalogProbe.enabled} enabled games` : res.catalogProbe?.error });
                } catch (e: any) { toast({ kind: 'error', title: 'Probe failed', body: e?.message }); }
                finally { setBusy(false); }
              }}>Probe live catalog</button>
            </div>
            {data?.gamingo && (
              <>
                <div className="own-kpis" style={{ marginTop: 12 }}>
                  <div className="own-kpi"><span>Credentials</span><b>{data.gamingo.configured ? 'Configured' : 'Missing'}</b></div>
                  <div className="own-kpi"><span>Operator ID</span><b>{data.gamingo.operatorId || '—'}</b></div>
                  <div className="own-kpi"><span>Jurisdiction</span><b>{data.gamingo.funJurisdiction || '—'}</b></div>
                  <div className="own-kpi"><span>Catalog organizer</span><b>{data.gamingo.catalogOwner ? `#${data.gamingo.catalogOwner}` : '—'}</b></div>
                </div>
                {data.gamingo.catalogOwner && (
                  <div className="own-actions">
                    <label className="row" style={{ gap: 6 }}>
                      <input type="checkbox" checked={data.gamingo.platformDemoEnabled} onChange={(e) => void run('Gamingo demo updated', async () => { await adminOwnerApi.casinoGamingoAction({ platformDemoEnabled: e.target.checked }); })} />
                      <span>Publish Gamingo free Play Money demos globally</span>
                    </label>
                    <label className="row" style={{ gap: 6 }}>
                      <input type="checkbox" checked={data.gamingo.organizerFunInstalled} onChange={(e) => void run('Organizer Gamingo fun updated', async () => { await adminOwnerApi.casinoGamingoAction({ organizerFunInstalled: e.target.checked }); })} />
                      <span>Enable free-play demo on organizer #{data.gamingo.catalogOwner}</span>
                    </label>
                  </div>
                )}
              </>
            )}
            {catalogProbe && (
              <div className={`own-notice ${catalogProbe.ok ? 'ok' : 'err'}`} style={{ marginTop: 10 }}>
                {catalogProbe.ok
                  ? `Catalog OK: ${catalogProbe.total} total, ${catalogProbe.enabled} enabled, ${catalogProbe.maintenance} maintenance. Sample: ${(catalogProbe.sample || []).map((g: any) => g.title).join(', ')}`
                  : `Probe error: ${catalogProbe.error}`}
              </div>
            )}
          </div>

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Organizer Gamingo Readiness</strong></div>
            <table className="admin-table">
              <thead><tr><th>Organizer</th><th>Membership</th><th>Connection</th><th>Ready</th><th>Blockers</th></tr></thead>
              <tbody>
                {!(data?.gamingo?.organizers || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No organizers configured.</td></tr>}
                {(data?.gamingo?.organizers || []).map((o: any) => (
                  <tr key={o.ownerId}>
                    <td>#{o.ownerId} · {o.nick}</td>
                    <td>{o.organizer_membership_active ? <span className="own-badge ok">Active</span> : <span className="own-badge err">Inactive</span>}</td>
                    <td>{o.gamingo_connection_configured ? <span className="own-badge ok">Connected</span> : <span className="own-badge warn">Not connected</span>}</td>
                    <td>{o.ready ? <span className="own-badge ok">Ready</span> : <span className="own-badge warn">Blocked</span>}</td>
                    <td className="muted small">{(o.blockers || []).join('; ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
