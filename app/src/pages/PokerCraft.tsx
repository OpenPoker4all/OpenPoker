import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { PageShell } from '../components/PageShell';
import { Avatar } from '../components/Avatar';
import { chipText, playMoney } from '../lib/tournamentMoney';
import { countText } from '../lib/countText';
import { handResult, playMoneyNet } from '../lib/handResult';
import { localClock, localDay, serverDate } from '../lib/serverTime';
import { signedAmount } from '../lib/signedAmount';

const GAMES = [
  { key: 'all', label: 'All games' },
  { key: 'spin', label: 'Jackpot SNG' },
  { key: 'aof', label: 'All-in or Fold' },
  { key: 'rush', label: 'Fast Fold' },
  { key: 'mystery', label: 'Battle Royale' },
  { key: 'holdem', label: "Hold'em" },
  { key: 'omaha', label: 'PLO' },
  { key: 'shortdeck', label: 'Short Deck' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const GAME_TITLES: Readonly<Record<string, string>> = { holdem: "Hold'em", omaha: 'PLO', omaha5: '5-Card PLO', omaha6: '6-Card PLO', shortdeck: 'Short Deck', rush: 'Fast Fold', aof: 'All-in or Fold', spin: 'Jackpot SNG', mystery: 'Battle Royale' };
const gameTitle = (game: unknown) => GAME_TITLES[String(game || 'holdem').toLowerCase()] ?? String(game);
const fmtDay = (key: string) => {
  const d = new Date(key + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return key;
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}`;
};

/** Hand History: timeline of the player's hands, reference pokercraft__01. */
export function PokerCraft() {
  const { user, navigate } = useApp();
  const [hands, setHands] = useState<any[] | null>(null);
  const [game, setGame] = useState('all');
  const [range, setRange] = useState<'year' | 'all'>('year');
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    api.hands().then((r) => setHands(r.hands || [])).catch(() => setHands([]));
  }, []);

  const filtered = useMemo(() => {
    const since = Date.now() - 365 * 86400000;
    return (hands || [])
      .filter((h) => !h.hidden)
      .filter((h) => (range === 'all' ? true : (serverDate(h.created_at)?.getTime() ?? 0) >= since))
      .filter((h) => game === 'all' || String(h.game).toLowerCase().includes(game))
      .filter((h) => !q || `${h.tableName} ${h.game} ${h.board || ''}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }, [hands, game, range, q]);

  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const h of filtered) {
      const k = localDay(h.created_at);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(h);
    }
    return [...map.entries()];
  }, [filtered]);

  const net = signedAmount(playMoneyNet(filtered, user), playMoney);

  return (
    <PageShell activeTop="account">
      <div className="pc">
        <aside className="pc-rail">
          <div className="pc-brand"><span className="pc-logo" aria-hidden="true">♠</span>Hand History</div>
          <div className="pc-me">
            <Avatar name={user?.nick || '?'} src={user?.avatar} size={92} />
            <b>{user?.nick || 'Guest'}</b>
          </div>
          <nav className="pc-nav" aria-label="Hand History">
            <button type="button" className={game === 'all' ? 'on' : ''} onClick={() => setGame('all')}><i>⏱</i>Timeline</button>
            <button type="button" onClick={() => navigate('/my-page?tab=notes')}><i>✎</i>Player Notes &amp; Labels</button>
            <button type="button" onClick={() => navigate('/my-page?tab=stakers')}><i>◔</i>Staking Profile</button>
            <span className="pc-sep" />
            {GAMES.slice(1).map((g) => (
              <button key={g.key} type="button" className={game === g.key ? 'on' : ''} onClick={() => setGame(g.key)}><i>◆</i>{g.label}</button>
            ))}
            <span className="pc-sep" />
            <button type="button" onClick={() => navigate('/tournaments')}><i>🏆</i>My Tournaments</button>
            <button type="button" onClick={() => navigate('/my-page?tab=stakers')}><i>◈</i>My Staking</button>
          </nav>
        </aside>

        <section className="pc-main">
          <div className="pc-toolbar">
            <div className="pc-range" role="group" aria-label="Date range">
              <button type="button" aria-pressed={range === 'year'} className={range === 'year' ? 'on' : ''} onClick={() => setRange('year')}>Last 1 Year</button>
              <button type="button" aria-pressed={range === 'all'} className={range === 'all' ? 'on' : ''} onClick={() => setRange('all')}>All time</button>
            </div>
            <div className="pc-tools">
              <input className="pc-search" placeholder="Search hands" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search hands" />
              <button type="button" aria-label="Refresh" onClick={() => api.hands().then((r) => setHands(r.hands || []))}>↻</button>
            </div>
          </div>

          <div className="pc-summary">
            <span>{countText(filtered.length, 'hand')}</span>
            <span className={net.tone} title="Play Money tables only">Net {net.text}</span>
          </div>

          <div className="pc-timeline">
            {!hands && <p className="pc-empty">Loading timeline…</p>}
            {hands && !groups.length && (
              <div className="pc-empty">
                <b>No hands in this range</b>
                <span>Play a hand and it will appear on your Hand History timeline.</span>
                <button type="button" onClick={() => navigate('/')}>Find a table</button>
              </div>
            )}
            {groups.map(([day, list]) => (
              <div key={day} className="pc-day">
                <div className="pc-date"><b>{fmtDay(day)}</b></div>
                <div className="pc-items">
                  {list.map((h) => {
                    const id = String(h.id);
                    const isOpen = open === id;
                    const winner = h.result?.winners?.[0];
                    const chips = (amount: number) => chipText(amount, Boolean(h.wholeChips));
                    const { net: won, label } = handResult(h, user);
                    const shown = signedAmount(won, chips);
                    return (
                      <div key={h.id} className={'pc-item' + (isOpen ? ' open' : '')}>
                        <button type="button" className="pc-item-head" onClick={() => setOpen(isOpen ? null : id)} aria-expanded={isOpen}>
                          <span className="pc-icon" aria-hidden="true">✉</span>
                          <span className="pc-title">{gameTitle(h.game)} · {h.tableName} · Hand #{h.handNo}</span>
                          <span className={'pc-amt ' + shown.tone}>{label}{shown.tone !== 'flat' && ` ${shown.text}`}</span>
                          <span className="pc-caret" aria-hidden="true">{isOpen ? '⌃' : '⌄'}</span>
                        </button>
                        {isOpen && (
                          <div className="pc-detail">
                            <div className="pc-board">
                              {(h.board || '').split(' ').filter(Boolean).map((c: string, i: number) => <span key={i} className="pc-card">{c}</span>)}
                              {!h.board && <span className="pc-muted">No board (hand ended pre-flop)</span>}
                            </div>
                            <div className="pc-meta">
                              <span>Pot <b>{chips(h.pot)}</b></span>
                              <span>Your result <b className={`pc-${shown.tone}`}>{shown.text}</b></span>
                              <span>Winner <b>{winner?.nick || '—'}</b></span>
                              <span>Time <b>{localClock(h.created_at)}</b></span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <footer className="pc-foot">
            <span>Times shown in local time.</span>
            <span>© 2026 OpenPlayers Hand History</span>
          </footer>
        </section>
      </div>
    </PageShell>
  );
}
