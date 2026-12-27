import React, { useEffect, useRef, useState } from 'react';
import { RecoveryCodePanel } from '../components/RecoveryCode';
import { DEFAULT_NOTE_COLOR, noteColorHex, noteColorTitle, normalizeLabels } from '../lib/noteColors';
import { NoteColorPicker } from '../components/NoteColorPicker';
import { NoteLabelEditor } from '../components/NoteLabelEditor';
import { api } from '../lib/api';
import { EMPTY_DM_THREAD, toDmThread, withEarlierPage, withNewestPage, type DmThread } from '../lib/dmThread';
import { EMPTY_DM_INBOX, toDmInboxPage, withNewestConversations, withOlderConversations, type DmInbox } from '../lib/dmInbox';
import { clearIfUnchanged } from '../lib/drafts';
import { usePageVisible } from '../lib/pageVisible';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { PageShell } from '../components/PageShell';
import { ProfilePane } from '../components/mypage/ProfilePane';
import { WalletPane } from '../components/mypage/WalletPane';
import { TransactionsPane } from '../components/mypage/TransactionsPane';
import { MessagesPane } from '../components/mypage/MessagesPane';
import { Avatar } from '../components/Avatar';
import { useIsPhone } from '../lib/useIsPhone';
import { MobileAccountHub } from '../components/mobile/MobileAccountHub';
import { MobileBackBar } from '../components/mobile/MobileGameList';
import { PROMO_ART } from '../lib/promoArt';
import { oceanRank } from '../lib/oceanRank';
import { OceanRankStrip } from '../components/ocean/OceanRankStrip';
import { appLocale } from '../lib/appLocale';
import { playMoney } from '../lib/tournamentMoney';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'promo', label: 'My Promo' },
  { key: 'missions', label: 'Weekly Mission' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'tickets', label: 'Tickets' },
  { key: 'messages', label: 'Messages' },
  { key: 'notes', label: 'Player notes' },
  { key: 'friends', label: 'Friends' },
  { key: 'leaders', label: 'Leaderboard' },
  { key: 'security', label: 'Security' },
];

const PROMOS = [
  ['Daily Chip Flipout', '#ThanksOpenPlayers', PROMO_ART.flipout],
  ['Prize Wheel', 'Spin the wheel', PROMO_ART.wheel],
  ['Player Care', 'Bad beat protection', PROMO_ART.care],
  ['Welcome Bonus', 'New player package', PROMO_ART.welcome],
];

const PANE_TITLES: Record<string, string> = {
  overview: 'My Game Profile', wallet: 'My Wallet', transactions: 'Transaction History', missions: 'Weekly Mission',
  messages: 'Messages', notes: 'Player Notes', friends: 'Friends', security: 'Security',
  promo: 'My Promo', tickets: 'Tickets', leaders: 'Leaderboard', stakers: 'Current Stakers', sellers: 'Sellers you follow',
};

// A failed read mark is tried again up to three times, 2, 4 and 6 seconds apart.
const DM_READ_RETRY_LIMIT = 3;
const DM_READ_RETRY_MS = 2000;

export function MyPage() {
  const { user, refreshUser, toast, navigate, logout, route } = useApp();
  const [tab, setTab] = useState('overview');
  const isPhone = useIsPhone();
  const pageVisible = usePageVisible();
  // Phones open on the account hub; a deep link with ?tab= goes straight to that pane.
  const [hub, setHub] = useState(() => !new URLSearchParams(location.hash.split('?')[1] || '').get('tab'));
  const openPane = (key: string) => { setTab(key); setHub(false); };
  const [missions, setMissions] = useState<any[]>([]);
  const [tx, setTx] = useState<any[]>([]);
  const [leaders, setLeaders] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [dmInbox, setDmInbox] = useState<DmInbox>(EMPTY_DM_INBOX);
  const dms = dmInbox.threads;
  const [dmOlderBusy, setDmOlderBusy] = useState(false);
  const [dmPeer, setDmPeer] = useState<any>(null);
  const [dmsOpen, setDmsOpen] = useState(false);
  const [dmView, setDmView] = useState<DmThread>(EMPTY_DM_THREAD);
  const dmThread: any[] = dmView.messages;
  const [dmEarlierBusy, setDmEarlierBusy] = useState(false);
  const [dmText, setDmText] = useState('');
  const [dmBusy, setDmBusy] = useState(false);
  const [notes, setNotes] = useState<any[]>([]);
  const [noteEdit, setNoteEdit] = useState<any>(null);
  const [noteLabels, setNoteLabels] = useState<string[]>(() => normalizeLabels(null));
  const [friends, setFriends] = useState<any[]>([]);
  const [friendReqs, setFriendReqs] = useState<any>({ incoming: [], outgoing: [] });
  const [friendNick, setFriendNick] = useState('');
  const [sessions, setSessions] = useState<any[]>([]);
  const [pwdCur, setPwdCur] = useState('');
  const [pwdNew, setPwdNew] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdVersion, setPwdVersion] = useState(0);

  // Each list load takes a turn; only the newest may change the list.
  const dmInboxTurn = useRef(0);
  const loadDms = async () => {
    const turn = ++dmInboxTurn.current;
    try {
      const r = await api.messages();
      if (turn === dmInboxTurn.current) setDmInbox((inbox) => withNewestConversations(inbox, toDmInboxPage(r)));
    } catch { /* the list stays as it was */ }
  };
  // Older conversations load a page at a time, so every conversation can be opened.
  const loadOlderDms = async () => {
    const before = dmInbox.olderBefore;
    if (before === null || dmOlderBusy) return;
    setDmOlderBusy(true);
    try {
      const r = await api.messages(before);
      setDmInbox((inbox) => withOlderConversations(inbox, toDmInboxPage(r), before));
    } catch (e: any) { toast({ kind: 'error', title: 'Older conversations', body: e.message }); }
    finally { setDmOlderBusy(false); }
  };
  // Every page answers for one person: a page that arrives after the reader switched conversation is dropped.
  const dmPeerId = useRef<number | null>(null);
  // Messages already marked read for this conversation, so each is marked once.
  const dmMarked = useRef<Set<number>>(new Set());
  // A failed read mark is tried again a few times, further apart each time.
  const [dmReadRetry, setDmReadRetry] = useState(0);
  const dmReadFailures = useRef(0);
  const dmReadTimer = useRef<number | undefined>(undefined);
  const resetDmReadRetry = () => {
    window.clearTimeout(dmReadTimer.current);
    dmReadFailures.current = 0;
  };
  const openDm = async (peer: any) => {
    const peerId = Number(peer.peer_id || peer.id);
    dmPeerId.current = peerId;
    dmMarked.current = new Set();
    resetDmReadRetry();
    // A friend card names the person by id, an inbox row by peer_id: keep both, so every match uses peer_id.
    setDmPeer({ ...peer, peer_id: peerId });
    setDmView(EMPTY_DM_THREAD);
    setDmsOpen(true);
    try {
      const r = await api.messageThread(peerId);
      if (dmPeerId.current !== peerId) return;
      // Merged, not replaced: a newer page from a live message may have arrived first.
      setDmView((view) => withNewestPage(view, toDmThread(r)));
    } catch { return; /* keep any newer view a live message already loaded */ }
    // Refreshed even when nothing needs marking: messages read elsewhere clear a stale count.
    loadDms();
  };
  // The conversation is on screen only on the Messages pane, with Direct messages open, past the phone hub,
  // and while the page itself is visible.
  const dmOnScreen = tab === 'messages' && dmsOpen && !(isPhone && hub) && pageVisible;
  // A message is marked read only once it is on screen, so a page dropped or hidden on the way leaves it unread.
  useEffect(() => {
    const peerId = dmPeerId.current;
    if (peerId === null || !dmOnScreen) return;
    const shown = dmView.messages.filter((m) => Number(m.from_id) === peerId && !m.read_at && !dmMarked.current.has(m.id)).map((m) => Number(m.id));
    if (shown.length === 0) return;
    dmMarked.current = new Set([...dmMarked.current, ...shown]);
    api.markMessagesRead(peerId, Math.min(...shown), Math.max(...shown))
      .then(() => {
        if (dmPeerId.current === peerId) dmReadFailures.current = 0;
        loadDms();
      })
      .catch(() => {
        // A conversation switched away from (or a page left) has reset its marks and retries already.
        if (dmPeerId.current !== peerId) return;
        dmMarked.current = new Set([...dmMarked.current].filter((id) => !shown.includes(id)));
        if (dmReadFailures.current >= DM_READ_RETRY_LIMIT) return;
        dmReadFailures.current += 1;
        window.clearTimeout(dmReadTimer.current);
        dmReadTimer.current = window.setTimeout(() => setDmReadRetry((n) => n + 1), DM_READ_RETRY_MS * dmReadFailures.current);
      });
  }, [dmView, dmOnScreen, dmReadRetry]);
  useEffect(() => () => {
    dmPeerId.current = null;
    window.clearTimeout(dmReadTimer.current);
  }, []);
  // Older messages load a page at a time, so every message in a long conversation can be read.
  const loadEarlierDms = async () => {
    const first = dmThread[0];
    if (!dmPeer || !first || dmEarlierBusy) return;
    const peerId = Number(dmPeer.peer_id || dmPeer.id);
    setDmEarlierBusy(true);
    try {
      const r = await api.messageThread(peerId, first.id);
      if (dmPeerId.current !== peerId) return;
      setDmView((view) => withEarlierPage(view, toDmThread(r), first.id));
    } catch (e: any) { toast({ kind: 'error', title: 'Earlier messages', body: e.message }); }
    finally { setDmEarlierBusy(false); }
  };
  const sendDm = async () => {
    if (!dmPeer || !dmText.trim() || dmBusy) return;
    setDmBusy(true);
    const peerId = Number(dmPeer.peer_id || dmPeer.id);
    const draft = dmText;
    try {
      await api.sendMessage(peerId, draft.trim());
    } catch (e: any) {
      toast({ kind: 'error', title: 'Message not sent', body: e.message });
      setDmBusy(false);
      return;
    }
    // Sent: clear the box only if it still holds what was sent, then show the new message.
    setDmText(clearIfUnchanged(draft));
    try {
      const r = await api.messageThread(peerId);
      if (dmPeerId.current === peerId) setDmView((view) => withNewestPage(view, toDmThread(r)));
      await loadDms();
    } catch { /* the message went; the conversation refreshes with the next message */ }
    finally { setDmBusy(false); }
  };

  useEffect(() => {
    const onNotify = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail) return;
      if (detail.type === 'dm') {
        const peerId = Number(dmPeer?.peer_id);
        if (dmPeer && Number(detail.from_id) === peerId) {
          api.messageThread(peerId).then((r) => { if (dmPeerId.current === peerId) setDmView((view) => withNewestPage(view, toDmThread(r))); }).catch(() => {});
        }
        // Any new message refreshes the list, so a conversation not loaded yet comes to the top.
        loadDms();
      }
      if (detail.type === 'friend' || detail.type === 'friend_accept') loadFriendReqs();
    };
    window.addEventListener('gg:notify', onNotify);
    return () => window.removeEventListener('gg:notify', onNotify);
  }, [dmPeer?.peer_id]);

  useEffect(() => {
    const params = new URLSearchParams(route.split('?')[1] || '');
    const wanted = params.get('tab');
    if (wanted && ['overview', 'wallet', 'promo', 'missions', 'transactions', 'tickets', 'messages', 'notes', 'friends', 'leaderboard', 'security'].includes(wanted)) { setTab(wanted === 'leaderboard' ? 'leaders' : wanted); setHub(false); }
    const id = Number(params.get('dm') || 0);
    if (!id) return;
    api.userProfile(id).then((r) => openDm({ peer_id: r.user.id, nick: r.user.nick })).catch(() => {});
  }, [route]);

  const loadFriendReqs = async () => { try { setFriendReqs(await api.friendRequests()); } catch { /* ignore */ } };

  useEffect(() => {
    api.missions().then((r) => setMissions(r.missions)).catch(() => {});
    api.cashier().then((r) => setTx(r.transactions)).catch(() => {});
    api.leaderboard().then((r) => setLeaders(r.leaders)).catch(() => {});
    fetch('/api/chat').then((r) => r.json()).then((d) => setMessages((d.messages || []).slice(-20))).catch(() => {});
    loadDms();
    fetch('/api/notes', { headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } }).then((r) => r.json()).then((d) => { setNotes(d.notes || []); setNoteLabels(normalizeLabels(d.labels)); }).catch(() => {});
    fetch('/api/friends', { headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } }).then((r) => r.json()).then((d) => setFriends(d.friends || [])).catch(() => {});
    loadFriendReqs();
    api.sessions().then((d) => setSessions(d.sessions || [])).catch(() => {});
  }, []);

  const claim = async (m: any) => {
    try {
      await api.claimMission(m.id);
      sound.play('mission');
      toast({ kind: 'reward', title: 'Claimed', body: m.title });
      const r = await api.missions(); setMissions(r.missions);
      await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: 'Cannot claim', body: e.message }); }
  };

  const rank = oceanRank(user?.ocean_points);

  if (isPhone && hub) {
    return <PageShell activeTop="poker"><MobileAccountHub onOpen={openPane} /></PageShell>;
  }

  return (
    <PageShell activeTop="poker">
      {isPhone && <MobileBackBar title={PANE_TITLES[tab] || 'My Page'} onBack={() => setHub(true)} />}
      <div className="mp">
        <div className="mp-wintabs" role="tablist" aria-label="Account windows">
          <button type="button" role="tab" aria-selected="true" className="on">My Page</button>
          <button type="button" role="tab" onClick={() => navigate('/propbet')}>Prop Bet</button>
          <button type="button" role="tab" onClick={() => navigate('/ocean')}>OpenPlayers Rewards</button>
          <button type="button" role="tab" onClick={() => navigate('/promotions')}>My Promo</button>
          <button type="button" role="tab" onClick={() => navigate('/settings')}>Game Settings</button>
          <button type="button" className="mp-close" aria-label="Close My Page" onClick={() => navigate('/')}>✕</button>
        </div>
        <div className="mp-body">
          <aside className="mp-menu" aria-label="Account menu">
            {[
              { key: 'rewards', label: 'OpenPlayers Pass', go: () => navigate('/rewards'), ext: true },
              { key: 'voice', label: 'My Action Voice', go: () => navigate('/settings'), ext: true },
              { key: 'overview', label: 'My Game Profile', go: () => setTab('overview') },
              { key: 'wallet', label: 'My Wallet', go: () => setTab('wallet') },
              { key: 'transactions', label: 'Transaction History', go: () => setTab('transactions') },
              { key: 'messages', label: 'Message', go: () => setTab('messages') },
              { key: 'coupons', label: 'OpenPlayers Credits', go: () => navigate('/credits'), ext: true },
              { key: 'stakers', label: 'Current Stakers', go: () => setTab('stakers') },
              { key: 'sellers', label: 'Sellers you follow', go: () => setTab('sellers') },
              { key: 'pokercraft', label: 'Hand History', go: () => navigate('/hand-history'), ext: true },
              { key: 'security', label: 'Account security', go: () => setTab('security') },
              { key: 'responsible', label: 'Responsible gaming', go: () => navigate('/responsible-gaming') },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={'mp-menu-item' + (tab === item.key ? ' on' : '')}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={item.go}
              >
                {item.label}
                {item.ext && <span className="mp-ext" aria-hidden="true">↗</span>}
              </button>
            ))}
            <button type="button" className="mp-menu-signout" onClick={async () => { await logout(); navigate('/login'); }}>Sign out</button>
            <div className="mp-menu-tiles">
              <button type="button" onClick={() => navigate('/hand-history')}><i aria-hidden="true">📊</i>Hand History</button>
              <button type="button" onClick={() => setTab('messages')}><i aria-hidden="true">✉️</i>Message</button>
            </div>
          </aside>
          <div className="mp-pane">
            {tab === 'overview' && <OceanRankStrip rank={rank} onOpen={() => navigate('/rewards')} />}
        {tab === 'overview' && <ProfilePane />}
        {tab === 'wallet' && <><button className="btn btn-gold" onClick={() => navigate('/credits')}>OpenPlayers Credits · Balance and history →</button><WalletPane /></>}

        {(tab === 'stakers' || tab === 'sellers') && (
          <div className="mpp-empty-pane">
            <h3>{tab === 'stakers' ? 'Current Stakers' : 'Sellers you follow'}</h3>
            <p className="muted">Nothing here yet. Staking and seller lists appear once you join a staking offer.</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/leaderboard')}>Browse the leaderboard</button>
          </div>
        )}

        {tab === 'promo' && (
          <div className="promo-grid">
            {PROMOS.map(([title, sub, img]) => (
              <div key={title} className="promo-card" onClick={() => navigate('/promotions')}>
                <img src={img} alt="" onError={(e) => { (e.target as HTMLImageElement).src = '/assets/chrome/promo.png'; }} />
                <div className="overlay"><h3>{title}</h3><p>{sub}</p></div>
              </div>
            ))}
          </div>
        )}

        {tab === 'missions' && (
          <div className="grid g2">
            {missions.map((m) => (
              <div key={m.id} className="card">
                <div className="between"><b style={{ color: '#f0f0f0' }}>{m.title}</b><span className="gold small">{playMoney(m.reward)}</span></div>
                <div className="muted small" style={{ margin: '4px 0 10px' }}>{m.description}</div>
                <div className="progress"><i style={{ width: `${Math.min(100, (m.progress / m.goal) * 100)}%` }} /></div>
                <div className="between" style={{ marginTop: 6 }}>
                  <span className="muted small">{m.progress}/{m.goal}</span>
                  <button className={'btn btn-sm ' + (m.claimed ? 'btn-ghost' : 'btn-gold')} disabled={m.claimed || m.progress < m.goal} onClick={() => claim(m)}>
                    {m.claimed ? 'Claimed' : 'Claim'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'transactions' && <TransactionsPane />}

        {tab === 'tickets' && (
          <div className="grid g3">
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 34 }}>🎟️</div>
              <div className="stat-big">{(user?.tickets ?? 0).toLocaleString(appLocale())}</div>
              <div className="muted small">Tournament tickets available</div>
              <button className="btn btn-gold btn-sm" style={{ marginTop: 10 }} onClick={() => navigate('/tournaments')}>Use a ticket</button>
            </div>
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 34 }}>🎫</div>
              <div className="stat-big">1</div>
              <div className="muted small">Expiring this week</div>
              <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => navigate('/tournaments')}>Find a tournament</button>
            </div>
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 34 }}>💎</div>
              <div className="stat-big">{(user?.gems ?? 0).toLocaleString(appLocale())}</div>
              <div className="muted small">Ocean gems</div>
              <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => navigate('/ocean')}>Open gem store</button>
            </div>
          </div>
        )}

        {tab === 'messages' && (
          <>
            <MessagesPane />
            <details className="msgs-dms" open={dmsOpen} onToggle={(e) => setDmsOpen(e.currentTarget.open)}>
              <summary>Direct messages</summary>
              <div className="grid g2" style={{ alignItems: 'start' }}>
            <div className="card" style={{ padding: 0 }}>
              <div className="panel-title" style={{ padding: '12px 12px 6px' }}>Direct messages</div>
              {dms.map((d) => (
                <div key={d.peer_id} className={'list-row dm-thread' + (dmPeer?.peer_id === d.peer_id ? ' on' : '')} onClick={() => openDm(d)} style={{ cursor: 'pointer' }}>
                  <Avatar name={d.nick} size={30} />
                  <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 12.5, color: '#eee' }}>{d.nick}</b><div className="muted small dm-last">{d.last}</div></div>
                  {d.unread > 0 && <span className="dm-unread">{d.unread}</span>}
                </div>
              ))}
              {dmInbox.olderBefore !== null && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ margin: '6px 12px' }} onClick={() => void loadOlderDms()} disabled={dmOlderBusy}>
                  {dmOlderBusy ? 'Loading…' : 'Show older conversations'}
                </button>
              )}
              {!dms.length && <div className="empty-state">No direct messages. Open a friend to start one.</div>}
              <div className="panel-title" style={{ padding: '12px 12px 6px', borderTop: '1px solid #242424' }}>Lobby feed</div>
              {messages.slice(-8).map((m: any) => (
                <div key={m.id} className="list-row" style={{ borderRadius: 0 }}>
                  <span style={{ fontSize: 16 }}>💬</span>
                  <div style={{ flex: 1 }}><b style={{ fontSize: 12, color: '#eee' }}>{m.nick}</b><div className="muted small">{m.message}</div></div>
                </div>
              ))}
            </div>
            <div className="card">
              {dmPeer ? (<>
                <div className="panel-title">Chat with {dmPeer.nick}</div>
                <div className="dm-log">
                  {dmView.hasEarlier && (
                    <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'center', flexShrink: 0, marginBottom: 6 }}
                      disabled={dmEarlierBusy} onClick={() => void loadEarlierDms()}>
                      {dmEarlierBusy ? 'Loading…' : 'Show earlier messages'}
                    </button>
                  )}
                  {dmThread.map((m) => (
                    <div key={m.id} className={'dm-bubble' + (m.from_id === user?.id ? ' me' : '')}>
                      <span>{m.body}</span><small>{m.created_at?.slice(11, 16)}</small>
                    </div>
                  ))}
                  {!dmThread.length && <div className="muted small">No messages yet.</div>}
                </div>
                <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); sendDm(); }}>
                  <input className="admin-input" style={{ flex: 1 }} placeholder="Write a message…" value={dmText} onChange={(e) => setDmText(e.target.value)} maxLength={500} />
                  <button className="btn btn-red btn-sm" disabled={dmBusy || !dmText.trim()} type="submit">Send</button>
                </form>
              </>) : (
                <div className="empty-state">Select a conversation or message a friend.</div>
              )}
            </div>
          </div>
            </details>
          </>
        )}

        {tab === 'friends' && (
          <>
            <div className="between" style={{ marginBottom: 10 }}>
              <p className="muted small" style={{ margin: 0 }}>Players you follow. Add someone by nickname to see when they are at a table.</p>
              <div className="row">
                <input className="admin-input" placeholder="Nickname" value={friendNick} onChange={(e) => setFriendNick(e.target.value)} style={{ width: 170 }} />
                <button className="btn btn-red btn-sm" disabled={!friendNick.trim()} onClick={async () => {
                  try {
                    const result = await api.addFriend(friendNick);
                    const r = await fetch('/api/friends', { headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } }).then((x) => x.json());
                    setFriends(r.friends || []); setFriendNick(''); await loadFriendReqs();
                    toast({ kind: 'success', title: result.accepted ? 'Friend request accepted' : 'Friend request sent', body: result.nick });
                  } catch { /* ignore */ }
                }}>Add friend</button>
              </div>
            </div>
            {friendReqs.incoming?.length > 0 && (
              <div className="card" style={{ marginBottom: 10, borderColor: 'rgba(216,177,95,.35)' }}>
                <div className="panel-title">Friend requests</div>
                {friendReqs.incoming.map((r: any) => (
                  <div key={r.id} className="host-row">
                    <div><b>{r.nick}</b><span>wants to be friends</span></div>
                    <button className="btn btn-gold btn-sm" onClick={async () => { await api.respondFriendRequest(r.id, 'accept'); await loadFriendReqs(); const x = await fetch('/api/friends', { headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } }).then((q) => q.json()); setFriends(x.friends || []); toast({ kind: 'success', title: 'Friend added', body: r.nick }); }}>Accept</button>
                    <button className="btn btn-ghost btn-sm" onClick={async () => { await api.respondFriendRequest(r.id, 'decline'); await loadFriendReqs(); }}>Decline</button>
                  </div>
                ))}
              </div>
            )}
            <div className="grid g3">
              {friends.map((f) => (
                <div key={f.id} className="card">
                  <div className="row">
                    <Avatar name={f.nick} src={f.avatar} size={40} />
                    <div>
                      <div className="row"><b style={{ color: '#eee' }}>{f.nick}</b><span style={{ width: 7, height: 7, borderRadius: '50%', background: f.online ? '#48d17a' : '#555', display: 'inline-block' }} /></div>
                      <div className="muted small">VIP {f.vip_level} · {f.online ? 'At a table' : 'Offline'}</div>
                    </div>
                  </div>
                  <div className="row" style={{ marginTop: 10 }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => { setTab('messages'); openDm(f); }}>Message</button>
                    <button className="btn btn-ghost btn-sm" onClick={async () => {
                      await fetch(`/api/friends/${encodeURIComponent(f.id)}`, { method: 'DELETE', headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } });
                      setFriends((prev) => prev.filter((x) => x.id !== f.id));
                    }}>Remove</button>
                  </div>
                </div>
              ))}
              {!friends.length && <div className="empty-state" style={{ gridColumn: 'span 3' }}>No friends yet. Add a player by nickname.</div>}
            </div>
          </>
        )}

        {tab === 'notes' && (
          <>
            <div className="between" style={{ marginBottom: 10 }}>
              <p className="muted small" style={{ margin: 0 }}>Private notes you have written on other players. Only you can see them.</p>
              <button className="btn btn-ghost btn-sm" onClick={() => setNoteEdit({ target: '', note: '', color: DEFAULT_NOTE_COLOR, isNew: true })}>+ New note</button>
            </div>
            <div className="grid g2">
              {notes.map((n) => (
                <div key={n.key ?? n.target} className="card">
                  <div className="between">
                    <div className="row"><span title={noteColorTitle(n.color, noteLabels)} style={{ width: 10, height: 10, borderRadius: '50%', background: noteColorHex(n.color), display: 'inline-block' }} /><b style={{ color: '#eee' }}>{n.target}</b></div>
                    <span className="muted small">{n.updated_at?.slice(0, 16)}</span>
                  </div>
                  <div style={{ color: '#cfcfcf', fontSize: 12.5, margin: '8px 0', whiteSpace: 'pre-wrap' }}>{n.note}</div>
                  <div className="row">
                    <button className="btn btn-ghost btn-sm" onClick={() => setNoteEdit({ ...n })}>Edit</button>
                    <button className="btn btn-ghost btn-sm" onClick={async () => {
                      await fetch('/api/notes', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` }, body: JSON.stringify({ key: n.key, target: n.target, note: '' }) });
                      setNotes((prev) => prev.filter((x) => (x.key ?? x.target) !== (n.key ?? n.target)));
                    }}>Delete</button>
                  </div>
                </div>
              ))}
              {!notes.length && <div className="empty-state" style={{ gridColumn: 'span 2' }}>No player notes yet. Click a player at the table to add one.</div>}
            </div>
            <NoteLabelEditor labels={noteLabels} onSaved={setNoteLabels} />
            {noteEdit && (
              <div className="modal-backdrop" onClick={() => setNoteEdit(null)}>
                <div className="modal" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-head"><h3>{noteEdit.isNew ? 'New player note' : `Note · ${noteEdit.target}`}</h3></div>
                  <div className="modal-body">
                    {noteEdit.isNew && (
                      <div className="field"><label>Player nickname</label><input value={noteEdit.target} onChange={(e) => setNoteEdit({ ...noteEdit, target: e.target.value })} placeholder="Nickname" /></div>
                    )}
                    <div className="field"><label>Note</label><textarea rows={4} value={noteEdit.note} onChange={(e) => setNoteEdit({ ...noteEdit, note: e.target.value })} style={{ width: '100%', background: '#121212', border: '1px solid #343434', borderRadius: 5, color: '#eee', padding: 10, fontFamily: 'inherit' }} /></div>
                    <div className="row">
                      <NoteColorPicker value={noteEdit.color} labels={noteLabels} onChange={(color) => setNoteEdit({ ...noteEdit, color })} />
                    </div>
                  </div>
                  <div className="modal-foot">
                    <button className="btn btn-dark" onClick={() => setNoteEdit(null)}>Cancel</button>
                    <button className="btn btn-red" disabled={!noteEdit.target?.trim() || !noteEdit.note?.trim()} onClick={async () => {
                      await fetch('/api/notes', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` }, body: JSON.stringify({ key: noteEdit.key, target: noteEdit.target, note: noteEdit.note, color: noteEdit.color }) });
                      const r = await fetch('/api/notes', { headers: { authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` } }).then((x) => x.json());
                      setNotes(r.notes || []); setNoteEdit(null);
                    }}>Save</button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'leaders' && (
          <div className="card" style={{ padding: 0 }}>
            <table className="admin-table">
              <thead><tr><th>#</th><th>Player</th><th>VIP</th><th>Points</th></tr></thead>
              <tbody>
                {leaders.slice(0, 20).map((l) => (
                  <tr key={l.rank} style={l.nick === user?.nick ? { background: '#2a2311' } : undefined}>
                    <td>{l.rank}</td><td><div className="row"><Avatar name={l.nick} src={l.avatar} size={22} />{l.nick}</div></td>
                    <td>VIP {l.vip_level}</td><td className="gold">{l.vip_points.toLocaleString(appLocale())}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'security' && (
          <div className="grid g2">
            <div className="card">
              <div className="panel-title">Account security</div>
              <div className="field"><label>Current password</label><input type="password" value={pwdCur} onChange={(e) => setPwdCur(e.target.value)} /></div>
                  <div className="field"><label>New password</label><input type="password" value={pwdNew} onChange={(e) => setPwdNew(e.target.value)} /></div>
                  <button className="btn btn-red btn-sm" disabled={pwdBusy || !pwdCur || pwdNew.length < 6} onClick={async () => {
                    setPwdBusy(true);
                    try {
                      const { recoveryCancelled } = await api.changePassword(pwdCur, pwdNew);
                      setPwdVersion((n) => n + 1);
                      toast({ kind: 'success', title: 'Password updated', body: recoveryCancelled ? 'Other sessions were signed out. Make a new recovery code: the old one was cancelled.' : 'Other sessions were signed out.' });
                      setPwdCur(''); setPwdNew('');
                      setSessions((prev) => prev.filter((session) => session.current));
                    } catch (e: any) { toast({ kind: 'error', title: 'Password change failed', body: e.message }); }
                    finally { setPwdBusy(false); }
                  }}>{pwdBusy ? 'Updating…' : 'Change password'}</button>
                  <RecoveryCodePanel version={pwdVersion} />
                  <div className="panel-title" style={{ marginTop: 18 }}>Two-factor authentication</div>
                  <div className="kv"><span>Status</span><b>Off</b></div>
                  <p className="muted small">Two-factor authentication is not required for this local play-money instance.</p>
            </div>
            <div className="card">
              <div className="between"><div className="panel-title">Active sessions</div>
                <button className="btn btn-ghost btn-sm" onClick={async () => {
                  try {
                    await api.revokeOtherSessions();
                    setSessions((prev) => prev.filter((session) => session.current));
                    toast({ kind: 'info', title: 'Signed out other devices' });
                  } catch (e: any) { toast({ kind: 'error', title: 'Could not sign out other devices', body: e.message }); }
                }}>Sign out others</button>
              </div>
              {sessions.map((sess) => (
                <div key={sess.id} className="kv" style={{ alignItems: 'center' }}>
                  <span>{sess.current ? 'This device' : (sess.device || 'Unknown device').slice(0, 46)}</span>
                  <span className="row">
                    <b>{sess.current ? 'active' : sess.created_at?.slice(0, 10)}</b>
                    {!sess.current && <button className="btn btn-ghost btn-sm" onClick={async () => {
                      try {
                        await api.revokeSession(sess.id);
                        setSessions((prev) => prev.filter((x) => x.id !== sess.id));
                      } catch (e: any) { toast({ kind: 'error', title: 'Could not revoke device', body: e.message }); }
                    }}>Revoke</button>}
                  </span>
                </div>
              ))}
              {!sessions.length && <div className="muted small">No active sessions.</div>}
            </div>
          </div>
        )}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
