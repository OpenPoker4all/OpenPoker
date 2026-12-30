import { localMinute } from '../lib/serverTime';
import { chipText } from '../lib/tournamentMoney';
import { MyChampionBadge } from '../components/ChampionBadge';
import { vipProgress, xpToNextLevel } from '../lib/accountHub';
import { playMoney } from '../lib/tournamentMoney';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken } from '../lib/api';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { PageShell, SubNav } from '../components/PageShell';
import { Avatar } from '../components/Avatar';
import { HandDetailModal } from '../components/HandDetailModal';
import { SupportContact } from '../components/SupportContact';
import { avatarChoices, fileToAvatar } from '../lib/avatar';
import { appLocale } from '../lib/appLocale';

export function Profile() {
  const { user, refreshUser, logout, toast, navigate } = useApp();
  const [nick, setNick] = useState(user?.nick || '');
  const [stats, setStats] = useState({ hands: 0, won: 0, biggest: 0 });
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarFile = useRef<HTMLInputElement>(null);
  const presetChoices = useMemo(() => avatarChoices(), []);
  const applyAvatar = async (src: string) => {
    setAvatarBusy(true);
    try {
      await api.setAvatar(src);
      await refreshUser();
      sound.play('click', { volume: .5 });
      toast({ kind: 'success', title: 'Avatar updated', body: src ? 'Your new avatar is live.' : 'Reset to the generated avatar.' });
    } catch (e: any) {
      toast({ kind: 'error', title: 'Avatar not saved', body: e.message });
    } finally { setAvatarBusy(false); }
  };
  const pickAvatar = async (file?: File) => {
    if (!file) return;
    try { await applyAvatar(await fileToAvatar(file)); }
    catch (e: any) { toast({ kind: 'error', title: 'Avatar not accepted', body: e.message }); }
    finally { if (avatarFile.current) avatarFile.current.value = ''; }
  };

  useEffect(() => {
    api.hands().then((r) => {
      const hands = r.hands || [];
      const won = hands.filter((h) => h.result?.winners?.some((w: any) => w.id === user?.id)).length;
      const biggest = Math.max(0, ...hands.map((h) => h.result?.winners?.find((w: any) => w.id === user?.id)?.amount || 0));
      setStats({ hands: hands.length, won, biggest });
    }).catch(() => {});
  }, [user?.id]);

  const save = async () => {
    try { await api.setNick(nick); await refreshUser(); toast({ kind: 'success', title: 'Saved', body: 'Nickname updated.' }); }
    catch (e: any) { toast({ kind: 'error', title: 'Error', body: e.message }); }
  };

  const xp = user?.xp ?? 0;
  const vipLevel = user?.vip_level ?? 1;
  return (
    <PageShell activeTop="account">
      <div className="page player-profile">
        <div className="profile-head">
          <div className="avatar-ring" style={{ width: 92, height: 92 }}>
            <div className="inner"><Avatar name={user?.nick || '?'} src={user?.avatar} size={86} /></div>
            <span className="vip-badge" style={{ width: 26, height: 26, fontSize: 12 }}>{user?.vip_level ?? 1}</span>
          </div>
          <div style={{ flex: 1 }}>
            <h1 className="page-title" style={{ marginBottom: 2 }}>{user?.nick}</h1>
            <div className="muted small">ID {user?.login} · Member since {user?.created_at ? new Date(`${user.created_at.slice(0, 10)}T12:00:00`).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="tag gtd">VIP {user?.vip_level}</span>
              <span className="tag reg">{user?.country}</span>
              <span className="tag live">Verified</span>
            </div>
          </div>
          <div className="row">
            <button className="btn btn-ghost" onClick={() => navigate('/settings')}>Settings</button>
            <button className="btn btn-dark" onClick={logout}>Log out</button>
          </div>
        </div>

      <MyChampionBadge key={`${user?.id}:${user?.nick}`} />
        <div className="grid g4 profile-stats" style={{ marginTop: 18 }}>
          <div className="card"><div className="muted small">Balance</div><div className="stat-big">{playMoney(user?.balance ?? 0)}</div></div>
          <div className="card"><div className="muted small">Hands recorded</div><div className="stat-big">{stats.hands}</div></div>
          <div className="card"><div className="muted small">Hands won</div><div className="stat-big">{stats.won}</div></div>
          <div className="card"><div className="muted small">Biggest pot won</div><div className="stat-big gold">{playMoney(stats.biggest)}</div></div>
        </div>

        <div className="grid g2" style={{ marginTop: 16 }}>
          <div className="card">
            <div className="panel-title">Edit profile</div>
            <label className="admin-label">Nickname</label>
            <div className="row"><input className="admin-input" style={{ flex: 1 }} value={nick} onChange={(e) => setNick(e.target.value)} maxLength={20} /><button className="btn btn-red btn-sm" onClick={save}>Save</button></div>
            <label className="admin-label">Avatar</label>
            <div className="avatar-current">
              <div className="avatar-ring" style={{ width: 64, height: 64 }}>
                <div className="inner"><Avatar name={user?.nick || '?'} src={user?.avatar} size={58} /></div>
              </div>
              <div>
                <b style={{ color: '#f2eee3' }}>{user?.avatar ? 'Custom avatar' : 'Generated avatar'}</b>
                <div className="muted small">PNG, JPEG or WebP · centre-cropped to 256×256</div>
              </div>
              <button className="btn btn-dark btn-sm" disabled={avatarBusy} onClick={() => avatarFile.current?.click()}>Upload</button>
              <input ref={avatarFile} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => pickAvatar(e.target.files?.[0])} />
              <button className="btn btn-ghost btn-sm" disabled={avatarBusy || !user?.avatar} onClick={() => applyAvatar('')}>Reset</button>
            </div>
            <div className="avatar-picker">
              {presetChoices.map((choice) => (
                <button
                  key={choice.name}
                  className={'avatar-choice' + (user?.avatar === choice.src ? ' on' : '')}
                  onClick={() => applyAvatar(choice.src)}
                  disabled={avatarBusy}
                  title={choice.name}
                  aria-label={`Use ${choice.name} avatar`}
                  aria-pressed={user?.avatar === choice.src}
                >
                  <img src={choice.src} alt="" />
                </button>
              ))}
            </div>
            <p className="muted small">Avatars are generated or processed locally. Nothing is uploaded to a third party.</p>
          </div>
          <div className="card">
            <div className="panel-title">VIP progress</div>
            <div className="kv"><span>VIP level</span><b>{user?.vip_level}</b></div>
            <div className="kv"><span>XP</span><b>{(user?.xp ?? 0).toLocaleString(appLocale())}</b></div>
            <div className="kv"><span>VIP points</span><b>{(user?.vip_points ?? 0).toLocaleString(appLocale())}</b></div>
            <div className="progress" style={{ marginTop: 10 }}><i style={{ width: `${vipProgress(xp, vipLevel).pct}%` }} /></div>
            <p className="muted small">Earn XP by playing raked hands. {xpToNextLevel(xp, vipLevel).toLocaleString(appLocale())} XP to the next OpenPlayers Pass level.</p>
          </div>
        </div>
      </div>
    </PageShell>
  );
}

export function HandHistory() {
  const { user, toast } = useApp();
  const [hands, setHands] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [q, setQ] = useState('');
  const [resFilter, setResFilter] = useState('all');
  const [gameFilter, setGameFilter] = useState('all');
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => { api.hands().then((r) => setHands(r.hands)).catch(() => {}); }, []);

  const setHidden = async (id: number, hidden: boolean) => {
    try {
      await api.setHandHidden(id, hidden);
      setHands((list) => list.map((h) => (h.id === id ? { ...h, hidden } : h)));
      setDetail((d: any) => (d?.id === id ? { ...d, hidden } : d));
    } catch (e: any) {
      toast({ kind: 'error', title: hidden ? 'Hand not hidden' : 'Hand not restored', body: e.message });
    }
  };
  const hiddenCount = hands.filter((h) => h.hidden).length;

  const filtered = hands.filter((h) => {
    if (h.hidden && !showHidden) return false;
    if (q && !(`${h.tableName} ${h.game}`.toLowerCase().includes(q.toLowerCase()))) return false;
    if (gameFilter !== 'all' && h.game !== gameFilter) return false;
    if (resFilter !== 'all') {
      const won = h.result?.winners?.some((w: any) => w.id === user?.id);
      if (resFilter === 'won' && !won) return false;
      if (resFilter === 'lost' && won) return false;
    }
    return true;
  });

  return (
    <PageShell activeTop="account">
      <div className="page">
        <h1 className="page-title">Hand History</h1>
        <p className="page-sub">Each hand you stay seated for until it ends is saved to your account and can be replayed</p>
        <div className="row hist-filters" style={{ marginBottom: 10 }}>
          <input className="admin-input" style={{ width: 260 }} placeholder="Search table or game…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="admin-select" value={resFilter} onChange={(e) => setResFilter(e.target.value)}>
            <option value="all">All results</option><option value="won">Won</option><option value="lost">Lost</option>
          </select>
          <select className="admin-select" value={gameFilter} onChange={(e) => setGameFilter(e.target.value)}>
            <option value="all">All games</option><option value="holdem">Hold’em</option><option value="omaha">PLO</option><option value="shortdeck">Short Deck</option><option value="rush">Fast Fold</option>
          </select>
          <label className="row small" style={{ gap: 4 }}>
            <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />Show hidden ({hiddenCount})
          </label>
          <span className="muted small">{filtered.length} hands</span>
        </div>
        <div className="card" style={{ padding: 0 }}>
          <div className="table-scroll">
          <table className="admin-table">
            <thead><tr><th>#</th><th>Table</th><th>Game</th><th>Board</th><th>Pot</th><th>Result</th><th>Date</th><th /></tr></thead>
            <tbody>
              {filtered.map((h) => {
                const won = h.result?.winners?.some((w: any) => w.id === user?.id);
                return (
                  <tr key={h.id} onClick={() => setDetail(h)} style={{ cursor: 'pointer', opacity: h.hidden ? 0.55 : 1 }}>
                    <td>{h.handNo}</td>
                    <td>{h.tableName}</td>
                    <td style={{ textTransform: 'capitalize' }}>{h.game}</td>
                    <td>
                      <div className="row" style={{ gap: 2 }}>
                        {h.board ? h.board.split(' ').map((c: string, i: number) => <span key={i} className="mini-card-txt">{c}</span>) : '—'}
                      </div>
                    </td>
                    <td className="gold">{chipText(h.pot, Boolean(h.wholeChips))}</td>
                    <td style={{ color: won ? '#7fe0a0' : '#c98a8a' }}>{won ? 'Won' : 'Lost'}</td>
                    <td className="muted">{localMinute(h.created_at)}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); setHidden(h.id, !h.hidden); }}>
                        {h.hidden ? 'Unhide' : 'Hide'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!hands.length && <tr><td colSpan={8} className="empty-state">No hands yet — join a table and play a hand.</td></tr>}
            </tbody>
          </table>
          </div>
        </div>
      </div>

      {detail && <HandDetailModal key={detail.id} hand={detail} userId={user?.id} onClose={() => setDetail(null)}
        onSetHidden={(hidden) => setHidden(detail.id, hidden)} />}
    </PageShell>
  );
}

export function Support() {
  const [open, setOpen] = useState(0);
  const faq = [
    ['Which balance am I using?', 'Free demo balances have no cash value. Paid service credits and organizer Cash Chips are separate when enabled. Cash Chips work only in the club that issued them. They are free for players, have no cash value and cannot be exchanged for money.'],
    ['Why are there bots?', 'So there is always a game to practise in. Bots fill empty seats and tournament places, carry a BOT label at the tables and in player lists, play for Play Money only and make room when people need the places. A bot sees only its own cards, compares its chance of winning with the price of a call, and sometimes bluffs: the same decision a new player learns to make. After a hand, press “BOT ?” at the table to see each bot’s estimated win chance and the price it faced. Bots learn from hands played only by bots: when they win less often than they expected, they lower that estimate. They do not learn from your hands.'],
    ['How do I get chips?', 'Open the Cashier and deposit play money instantly, or claim your daily missions in My Rewards.'],
    ['Where are my hand histories?', 'A hand is saved to your account when you stay seated until it ends. Hand History shows your 60 most recent hands; Last 1 Year hides any of them older than a year. Open a hand to see its board, pot, result and winner.'],
    ['Can I play with friends?', 'Yes. Join a Club to play its private tables and tournaments with other members, or meet at any open table in the lobby. Bots fill empty seats.'],
    ['How do I host my own games?', 'Open Organizers, choose Launch My Casino, then Review membership. Club owners run private tables and tournaments for their members.'],
  ];
  return (
    <PageShell activeTop="account">
      <div className="page">
        <h1 className="page-title">Help & Support</h1>
        <p className="page-sub">Answers, contact and responsible gaming</p>
        <div className="grid g2">
          <div className="card">
            <div className="panel-title">FAQ</div>
            {faq.map(([q, a], i) => (
              <div key={q} className="faq-item">
                <button type="button" className="faq-q" aria-expanded={open === i} onClick={() => setOpen((current) => (current === i ? -1 : i))}>{q}<span aria-hidden="true">{open === i ? '−' : '+'}</span></button>
                {open === i && <div className="faq-a">{a}</div>}
              </div>
            ))}
          </div>
          <div className="card">
            <div className="panel-title">Contact support</div>
            <SupportContact />
            <div className="panel-title" style={{ marginTop: 18 }}>Responsible gaming</div>
            <p className="muted small">Account breaks and session reminders are not available. See Settings → Responsible gaming for details.</p>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
