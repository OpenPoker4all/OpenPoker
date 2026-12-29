import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { PageShell } from '../components/PageShell';
import { OceanLevel } from '../components/rewards/OceanLevel';
import { Avatar } from '../components/Avatar';
import { OceanTierCards } from '../components/ocean/OceanTierCards';
import { TrophyStore } from '../components/ocean/TrophyStore';
import { PassMissions } from '../components/rewards/PassMissions';
import { TrophyCup } from '../components/ocean/TrophyCup';
import { oceanRank } from '../lib/oceanRank';
import { LEADER_METRICS, formatMetricValue, metricInfo, metricValueLabel, type LeaderMetric, type LeaderboardResponse } from '../lib/leaderboard';

export function Rewards({ initialTab }: { initialTab?: string } = {}) {
  const { user, navigate } = useApp();
  // A Missions or OpenPlayers Pass link asks for a tab, which lives in the Pass & Missions section.
  const [section, setSection] = useState<'level' | 'store' | 'about' | 'pass'>(initialTab ? 'pass' : 'level');
  useEffect(() => { setSection(initialTab ? 'pass' : 'level'); }, [initialTab]);

  return (
    <PageShell activeTop="account">
      <div className="mp ocean-window">
        <div className="mp-wintabs ocean-wintabs" role="tablist" aria-label="Account windows">
          <button type="button" role="tab" onClick={() => navigate('/my-page')}>My Page</button>
          <button type="button" role="tab" onClick={() => navigate('/propbet')}>Prop Bet</button>
          <button type="button" role="tab" aria-selected="true" className="on" onClick={() => setSection('level')}>OpenPlayers Rewards</button>
          <button type="button" role="tab" onClick={() => navigate('/promotions')}>My Promo</button>
          <button type="button" role="tab" onClick={() => navigate('/settings')}>Game Settings</button>
          <button type="button" className="mp-close" aria-label="Close OpenPlayers Rewards" onClick={() => navigate('/')}>✕</button>
        </div>
        <div className="mp-body">
          <aside className="mp-menu" aria-label="OpenPlayers Rewards menu">
            {([['level', 'My Ocean Level'], ['store', 'Trophy Store'], ['about', 'About OpenPlayers Rewards'], ['pass', 'Pass & Missions']] as const).map(([key, label]) => (
              <button key={key} type="button" className={'mp-menu-item' + (section === key ? ' on' : '')} aria-current={section === key ? 'page' : undefined} onClick={() => setSection(key)}>{label}</button>
            ))}
          </aside>
          <div className="mp-pane ocean-pane">
            {section === 'level' && <OceanLevel points={user?.ocean_points ?? 0} gems={user?.gems ?? 0} onAbout={() => setSection('about')} />}

            {section === 'about' && (
              <div className="ocean-about">
                <h2>About OpenPlayers Rewards</h2>
                <p>Every player starts as a <b>Fish</b>. Play poker at Play Money cash tables and you earn <b>100 Water Points for every 1 Play Money of rake</b> you pay. Points take you through the ocean, rank by rank, until you become a <b>Shark</b>.</p>
                <div className="ocean-about-grid">
                  <div><b>How points are shared</b><span>A raked pot's rake is shared between the players who put chips in it, by how much each put in. Win or lose, you earn your share.</span></div>
                  <div><b>What does not count</b><span>Hands that end before the flop (no rake), tournaments, Spins, organizer Cash Chip tables and casino games. Bots never rank.</span></div>
                  <div><b>Your rank stays</b><span>Your points only grow, so a rank you reach is yours to keep. Progress updates after every hand.</span></div>
                </div>
                <OceanTierCards points={user?.ocean_points ?? 0} current={oceanRank(user?.ocean_points).tier} />
                <p className="ocean-about-note">Play Money is for fun only. It has no cash value and cannot be bought back, sold or exchanged for real money.</p>
                <button type="button" className="ocean-back" onClick={() => setSection('level')}>← Back to my ocean level</button>
              </div>
            )}

            {section === 'store' && <TrophyStore />}

            {section === 'pass' && <PassMissions initialTab={initialTab} />}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
export function Leaderboard() {
  const { user } = useApp();
  const [metric, setMetric] = useState<LeaderMetric>('trophies');
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setError('');
    api.leaderboard(metric)
      .then((r) => { if (live) setBoard(r); })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'Could not load the leaderboard'); });
    return () => { live = false; };
  }, [metric]);
  const info = metricInfo(metric);
  const leaders = board?.metric === metric ? board.leaders : [];
  const me = board?.metric === metric ? board.me : null;
  return (
    <PageShell activeTop="account">
      <div className="page">
        <h1 className="page-title">Leaderboard</h1>
        <p className="page-sub">{info.subtitle}</p>
        <div className="seg" role="tablist" aria-label="Leaderboard metric">
          {LEADER_METRICS.map((m) => (
            <button key={m.key} role="tab" aria-selected={m.key === metric} className={m.key === metric ? 'on' : ''} onClick={() => setMetric(m.key)}>{m.tab}</button>
          ))}
        </div>
        {me && <p className="page-sub">Your rank: <b className="gold">#{me.rank}</b> · {metricValueLabel(metric, me.value)}</p>}
        {error && <p className="empty-state">{error}</p>}
        <div className="grid g3 leaderboard-podium" style={{ marginBottom: 18 }}>
          {leaders.slice(0, 3).map((l, i) => (
            <div key={l.nick} className="card" style={{ textAlign: 'center', borderColor: i === 0 ? '#6b5320' : '#2a2a2a' }}>
              <div style={{ fontSize: 28 }}>{['🥇', '🥈', '🥉'][i]}</div>
              <div style={{ margin: '8px auto', width: 54 }}><Avatar name={l.nick} src={l.avatar ?? undefined} size={54} /></div>
              <b style={{ color: '#fff' }}>{l.nick}</b>
              {metric === 'trophies' && l.best && <div style={{ margin: '6px auto 0', width: 44 }}><TrophyCup id={l.best} size={44} /></div>}
              <div className="gold" style={{ fontWeight: 800 }}>{metricValueLabel(metric, l.value)}</div>
            </div>
          ))}
        </div>
        <div className="card" style={{ padding: 0 }}>
          <table className="admin-table">
            <thead><tr><th>#</th><th>Player</th>{metric === 'trophies' ? <th>Best trophy</th> : <th>VIP</th>}<th>{info.column}</th></tr></thead>
            <tbody>
              {leaders.map((l) => (
                <tr key={l.nick} aria-current={l.nick === user?.nick ? 'true' : undefined} style={l.nick === user?.nick ? { background: '#2a2311' } : undefined}>
                  <td>{l.rank}</td>
                  <td><div className="row"><Avatar name={l.nick} src={l.avatar ?? undefined} size={22} />{l.nick}</div></td>
                  {metric === 'trophies'
                    ? <td><div className="row">{l.best && <TrophyCup id={l.best} size={22} />}{l.trophies ?? 0} {l.trophies === 1 ? 'trophy' : 'trophies'}</div></td>
                    : <td>VIP {l.vip_level}</td>}
                  <td className="gold">{formatMetricValue(l.value)}</td>
                </tr>
              ))}
              {board && !leaders.length && !error && <tr><td colSpan={4} className="empty-state">{metric === 'trophies' ? 'No trophies yet. Win Play Money above 10,000 and buy the first one in the Trophy Store.' : 'Leaderboard is empty.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </PageShell>
  );
}
