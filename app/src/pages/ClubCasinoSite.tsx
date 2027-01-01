import React, { useEffect, useState, type CSSProperties } from 'react';
import { ProtectedImage } from '../components/BrowserSurface';
import { PageShell } from '../components/PageShell';
import { ClubDiamonds } from '../components/Diamonds';
import { ClubChipBadge } from '../components/ClubChipBadge';
import { Avatar } from '../components/Avatar';
import { BADGE_PALETTE_MAP, fallbackClubBadge } from '../lib/clubChipBadge';
import { casinoPluginMeta } from '../lib/casinoPlugins';
import { organizersApi } from '../lib/organizers-api';
import { useApp } from '../lib/store';
import { tenantApi, clubCasinoShareUrl, type TenantCasino } from '../lib/tenant-api';
import { onClubHost, routeAsksInstall } from '../lib/clubLink';
import { cashGameLabel } from '../lib/cashGameLabel';
import { ClubAppInstall, ClubAppInvite, ClubShareButton } from '../components/ClubAppInstall';
import { appLocale } from '../lib/appLocale';
import { quotedRakeQuery, tableRakeLabel } from '../lib/tableRake';
import '../tenant-hub.css';

const usd = (cents: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

function showClubSection(id: string) {
  const title = document.getElementById(id);
  title?.focus({ preventScroll: true });
  const section = title?.closest('.club-marquee, .club-gallery, .crown-feature') ?? title;
  section?.scrollIntoView({ block: 'start' });
}

function ClubScene({ art }: { art: string }) {
  return <ProtectedImage className="club-scene" src={`/assets/ui/${art}.webp`} alt="" />;
}

function eventTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(appLocale(), {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }) : 'To be confirmed';
}

function CrownSpotlight({ casino, now }: { casino: TenantCasino; now: number }) {
  const event = casino.liveTournaments?.find(t => t.clubInvite && t.status === 'registering');
  const board = casino.crownBoard;
  const champions = casino.crownChampions || [];
  const [limit, setLimit] = useState(5);
  const { navigate } = useApp();
  const [expanded, setExpanded] = useState(false);
  const seconds = event ? Math.ceil((Date.parse(event.start_at) - now) / 1000) : 0;
  const parts = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  return <section className="crown-feature">
    <div className="crown-art">
      <ClubScene art="creatives/tourn-masters" />
      <span>Sunday series · Play Money</span>
      <h2 tabIndex={-1} id="club-events">Sunday Crown</h2>
      <p>Free entry · 20:00 Bucharest</p>
      {seconds > 0 ? <div className="crown-clock" role="timer" aria-label="Time until Sunday Crown">
        {['Days','Hours','Min','Sec'].map((unit,i) => <div key={unit}><b>{String(parts[i]).padStart(2,'0')}</b>{unit}</div>)}
      </div> : <strong>{event ? 'Registration closed' : casino.liveTournaments?.some(t => t.clubInvite && t.status === 'running') ? 'In play' : 'Next date to be confirmed'}</strong>}
      {event?.clubInvite && seconds > 0 && <button className="th-btn th-btn-primary" type="button"
        onClick={() => navigate('/tournaments?' + new URLSearchParams({id:event.id,invite:event.clubInvite!}))}>View free tournament</button>}
    </div>
    <div className="crown-results">
      <h3>Weekly leaderboard</h3>
      {board ? <>
        <time dateTime={board.start}>{new Date(board.start).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Bucharest'})}</time>
        <ol>{board.places.slice(0,expanded ? 10 : 3).map(p => <li key={p.place}><b>#{p.place}</b><bdi>{p.nick}</bdi></li>)}</ol>
        {board.places.length > 3 && <button className="th-btn" type="button" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? 'Show podium' : 'Show top ' + board.places.length}</button>}
      </> : <p>The top 10 appear here after the first final table finishes.</p>}
    </div>
    <section className="crown-hall" aria-label="Hall of Champions">
      <h3>Hall of Champions</h3>
      {champions.length ? <>
        <ol>{champions.slice(0,limit).map(({start,nick}) => <li key={start}>
          <span aria-hidden="true">♛</span><bdi>{nick}</bdi>
          <time dateTime={start}>{new Date(start).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Bucharest'})}</time>
        </li>)}</ol>
        {champions.length > 5 && <button type="button" className="th-btn" aria-expanded={limit > 5}
          onClick={()=>setLimit(limit >= champions.length ? 5 : limit+10)}>
          {limit >= champions.length ? 'Show latest five' : 'Earlier champions'}
        </button>}
      </> : <p>Win Sunday Crown to earn a permanent profile badge and a place here.</p>}
    </section>
  </section>;
}

export function ClubCasinoSite({ slug }: { slug: string }) {
  const { user, navigate, route } = useApp();
  const [casino, setCasino] = useState<TenantCasino | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [verifiedOwner, setVerifiedOwner] = useState<number | null>(null);
  useEffect(() => {
    setVerifiedOwner(null);
    if (!user || user.is_guest || !casino?.active || casino.entryFeeCents !== 0 ||
        ['approved', 'owner', 'rejected'].includes(casino.membershipStatus || '')) return;
    let live = true;
    organizersApi.profile(casino.ownerId).then(profile => {
      if (live && profile.verifiedMembershipAvailable) setVerifiedOwner(profile.ownerId);
    }).catch(() => { /* The free request stays available during a provider outage. */ });
    return () => { live = false; };
  }, [casino, user?.id, user?.is_guest]);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinNotice, setJoinNotice] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    setJoinNotice('');
    tenantApi.current(slug)
      .then((info) => {
        if (!live) return;
        setCasino(info.casino || null);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Casino could not be loaded.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [slug, user?.id]);

  const hasCrown = Boolean(casino?.crownChampions != null || casino?.crownBoard || casino?.liveTournaments?.some(t => t.clubInvite));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!hasCrown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasCrown]);
  useEffect(() => {
    if (!hasCrown || joinBusy || loading) return;
    let active = true;
    let latest = 0;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const request = ++latest;
      try {
        const { casino: fresh } = await tenantApi.current(slug);
        if (!active || request !== latest || !fresh) return;
        if (fresh.ownerId !== casino?.ownerId) return;
        if (fresh.membershipStatus !== casino.membershipStatus) setJoinNotice('');
        setCasino(fresh);
      } catch { /* Keep the last confirmed edition during a network interruption. */ }
    }, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [hasCrown, slug, user?.id, joinBusy, loading, casino?.ownerId, casino?.membershipStatus]);

  // The browser tab names the club, as the server does on the club's own link.
  useEffect(() => {
    if (!casino?.name) return;
    const previous = document.title;
    document.title = `${casino.name} · Poker club`;
    return () => { document.title = previous; };
  }, [casino?.name]);

  const isOwner = Boolean(user && casino && user.id === casino.ownerId);
  const chipUnit = casino?.chipUnit || 'PTS';
  const memberCount = casino?.memberCount ?? 0;
  const resolvedBadge = casino ? (casino.badge || fallbackClubBadge(casino.ownerId, casino.name)) : null;
  const palette = resolvedBadge ? (BADGE_PALETTE_MAP[resolvedBadge.palette] || BADGE_PALETTE_MAP.gold) : BADGE_PALETTE_MAP.gold;
  const themeStyle = {
    '--club-primary': palette.primary,
    '--club-rim': palette.rim,
    '--club-accent': palette.accent,
  } as CSSProperties;

  const shareUrl = casino ? (casino.url || clubCasinoShareUrl(casino.slug)) : '';
  const games = (casino?.plugins || []).filter(p => casinoPluginMeta(p.id));
  // Table and event managers are the owner's tools, nothing a player can open.
  const tools = (casino?.plugins || []).filter(p => !casinoPluginMeta(p.id) && (isOwner || p.category.toLowerCase() !== 'club management'));
  const showPlugins = games.length > 0 || tools.length > 0 || isOwner;
  const cashTables = (casino?.liveTables || []).filter((t) => t.game !== 'spingold');
  const spinTables = (casino?.liveTables || []).filter((t) => t.game === 'spingold');

  const canPlay = isOwner || casino?.viewerCanPlay === true;
  /** Club games open for members only, so everyone else gets the way in instead of a refusal. */
  const gameAction = (label: string, open: () => void) => {
    if (!casino) return null;
    if (canPlay) return <button type="button" className="th-btn th-btn-primary" onClick={open}>{label}</button>;
    if (casino.membershipStatus === 'pending') return <button type="button" className="th-btn" disabled>Request Pending</button>;
    if (casino.entryFeeCents) return <button type="button" className="th-btn" onClick={() => navigate(`/organizers?club=${casino.ownerId}`)}>{`Join Club (${usd(casino.entryFeeCents)}) →`}</button>;
    return <button type="button" className="th-btn" disabled={joinBusy} onClick={() => void quickKnock()}>{joinBusy ? 'Sending…' : 'Request to join for free'}</button>;
  };

  const quickKnock = async () => {
    if (!casino || joinBusy) return;
    if (!user || user.is_guest) {
      navigate(`/login?form=register&returnTo=${encodeURIComponent(`c/${casino.slug}`)}`);
      return;
    }
    setJoinBusy(true);
    setJoinNotice('');
    try {
      const res = await organizersApi.knock(casino.ownerId, '');
      setCasino((prev) => prev?.ownerId === casino.ownerId ? { ...prev, membershipStatus: res.status as TenantCasino['membershipStatus'], viewerCanPlay: res.status === 'approved' } : prev);
      setJoinNotice(res.status === 'approved' ? 'You are now a member of this club.' : 'Membership request sent to the club owner.');
    } catch (e) {
      setJoinNotice(e instanceof Error ? e.message : 'Could not send request.');
    } finally {
      setJoinBusy(false);
    }
  };

  return (
    <PageShell activeTop="organizers" title={casino?.name || 'Club Casino'}>
      <main className="page th-shell op-club-site" style={themeStyle} aria-label="Organizer Casino Website">
        <nav className="th-actions" aria-label="Club navigation">
          <button type="button" className="th-btn" onClick={() => navigate('/?play=1')}>Explore OpenPlayers</button>
          {user?.clubs && user.clubs.length > 1 && (
            <select className="th-btn" aria-label="Switch Club" disabled={joinBusy} value={slug}
              onChange={event => navigate('/c/' + event.target.value)}>
              {!user.clubs.some(c => c.slug === slug) && <option value={slug}>My Clubs</option>}
              {user.clubs.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </select>
          )}
        </nav>
        {loading ? (
          <section className="th-hero"><div><p className="th-eyebrow">OPENPLAYERS CASINO</p><h1>Loading casino…</h1></div></section>
        ) : error || !casino ? (
          <section className="th-hero">
            <div className="th-hero-main">
              <p className="th-eyebrow">CASINO NOT FOUND</p>
              <h1>This casino website is not active yet</h1>
              <p>{error || `No club is registered for "${slug}". Browse active clubs below or launch your own club casino.`}</p>
            </div>
            <div className="th-actions">
              <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organizers')}>Browse Organizers</button>
              <button type="button" className="th-btn" onClick={() => navigate('/organiser')}>Start Your Own Casino</button>
            </div>
          </section>
        ) : !casino.active ? (
          <section className="th-hero">
            <div className="th-hero-main">
              <div className="th-hero-brand">
                <ClubChipBadge badge={resolvedBadge} organizerId={casino.ownerId} clubName={casino.name} size={42} />
                <Avatar name={casino.ownerNick} src={casino.ownerAvatar} size={36} />
              </div>
              <p className="th-eyebrow">CASINO PAUSED</p>
              <h1>{casino.name}</h1>
              <p>{casino.message || 'This casino website is paused until the organizer renews their monthly subscription.'}</p>
              <div className="th-share-row"><span className="th-url-pill">{casino.url}</span></div>
            </div>
            <div className="th-actions">
              {isOwner ? (
                <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organiser?tab=management')}>Renew Subscription &amp; Re-open →</button>
              ) : (
                <button type="button" className="th-btn" onClick={() => navigate('/organizers')}>Back to Organizers</button>
              )}
            </div>
          </section>
        ) : (
          <>
            <header className="th-hero club-front">
              <ClubScene art="casino-games/casino-holdem" />
              <div className="th-hero-main">
                <div className="th-hero-brand">
                  <ClubChipBadge badge={resolvedBadge} organizerId={casino.ownerId} clubName={casino.name} size={56} />
                  <div className="club-id">
                    <p className="th-eyebrow">POKER CLUB{casino.country ? ` · ${casino.country}` : ''}</p>
                    <span className="club-host"><Avatar name={casino.ownerNick} src={casino.ownerAvatar} size={20} />Hosted by {casino.ownerNick}</span>
                  </div>
                  {!isOwner && <ClubShareButton clubName={casino.name} shareUrl={shareUrl} />}
                </div>
                <h1>{casino.name}</h1>
                <p>{casino.description || `Welcome to ${casino.name}. Play club cash tables, Spin & Go, and private tournaments using ${chipUnit} Cash Chips.`}</p>
                <ul className="club-stats" aria-label="The club at a glance">
                  <li><b>{cashTables.length.toLocaleString(appLocale())}</b>{cashTables.length === 1 ? 'table open' : 'tables open'}</li>
                  <li><b>{memberCount.toLocaleString(appLocale())}</b>{memberCount === 1 ? 'member' : 'members'}</li>
                  <li><b>{casino.entryFeeCents ? usd(casino.entryFeeCents) : 'Free'}</b>{casino.entryFeeCents ? 'entry' : 'to join'}</li>
                </ul>
                {(isOwner || casino.membershipStatus === 'approved' || casino.membershipStatus === 'pending' || Boolean(casino.reputation?.votes)) && (
                  <div className="th-pills">
                    {isOwner && <span className="th-pill th-pill-accent">Owner</span>}
                    {!isOwner && casino.membershipStatus === 'approved' && <span className="th-pill th-pill-accent">Approved Member</span>}
                    {!isOwner && casino.membershipStatus === 'pending' && <span className="th-pill">Request Pending</span>}
                    {casino.reputation?.votes ? <span className="th-pill">★ {casino.reputation.stars}/5 ({casino.reputation.votes})</span> : null}
                  </div>
                )}
                {joinNotice && <p role="status" className="club-join-notice">{joinNotice}</p>}
              </div>
              <div className="th-actions club-actions">
                {isOwner ? (
                  <>
                    <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organiser')}>Manage my club</button>
                    <div className="club-actions-row">
                      <button type="button" className="th-btn" onClick={() => navigate('/organiser?tab=my-casino')}>Edit club</button>
                      <button type="button" className="th-btn" onClick={() => navigate('/cashier?tab=clubs')}>Club Cashier</button>
                    </div>
                  </>
                ) : casino.membershipStatus === 'approved' ? (
                  <>
                    <button type="button" className="th-btn th-btn-primary" onClick={() => showClubSection('club-tables')}>Play at the club tables</button>
                    <div className="club-actions-row">
                      <button type="button" className="th-btn" onClick={() => navigate('/cashier?tab=clubs')}>Club Cashier</button>
                      <button type="button" className="th-btn" onClick={() => navigate(`/organizers?club=${casino.ownerId}`)}>Club hub</button>
                    </div>
                  </>
                ) : casino.membershipStatus === 'pending' ? (
                  <button type="button" className="th-btn" onClick={() => navigate(`/organizers?club=${casino.ownerId}`)}>Club hub</button>
                ) : !casino.entryFeeCents ? (
                  <button type="button" className="th-btn th-btn-primary" disabled={joinBusy} onClick={() => void quickKnock()}>
                    {joinBusy ? 'Sending…' : 'Request to join for free'}
                  </button>
                ) : (
                  <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(`/organizers?club=${casino.ownerId}`)}>
                    {`Join Club (${usd(casino.entryFeeCents || 100)}) →`}
                  </button>
                )}
                {verifiedOwner === casino.ownerId && (
                  <button type="button" className="th-btn" onClick={() => navigate(`/organizers?club=${casino.ownerId}&verified=1`)}>
                    Optional verified entry · 1 USDC
                  </button>
                )}
                <ClubAppInstall clubName={casino.name} shareUrl={shareUrl} onClubHost={onClubHost(shareUrl)} spotlight={routeAsksInstall(route)} />
              </div>
            </header>
            {isOwner && <ClubAppInvite clubName={casino.name} shareUrl={shareUrl} />}
            <nav className="club-jump" aria-label="Club sections">
              <button onClick={() => showClubSection('club-tables')}>Cash tables</button>
              <button onClick={() => showClubSection('club-events')}>Tournaments</button>
              {showPlugins && <button onClick={() => showClubSection('club-plugins')}>{games.length ? 'Casino' : 'Plugins'}</button>}
            </nav>

            <section style={{ marginBottom: 22 }}>
              <div className="club-marquee">
                <ClubScene art="creatives/cash-holdem" />
                <span>{chipUnit} Cash Chips</span>
                <h2 tabIndex={-1} id="club-tables">Cash tables</h2>
                <p>{cashTables.length} {cashTables.length === 1 ? 'table' : 'tables'} open</p>
                {casino.chipUnitNote && <p className="club-chip-note">{casino.chipUnitNote}</p>}
              </div>
              {!cashTables.length ? (
                <div className="th-card club-empty">
                  <p>No cash tables are open right now.</p>
                  {isOwner && <button type="button" className="th-btn" onClick={() => navigate('/organiser?tab=my-tables')}>Open a cash table →</button>}
                </div>
              ) : (
                <div className="th-grid club-lineup">
                  {cashTables.map((t) => (
                    <article key={t.id} className="th-card">
                      <h3>{t.name}</h3>
                      <dl className="th-kv">
                        <div><dt>Game</dt><dd>{cashGameLabel(t.game)}</dd></div>
                        <div><dt>Blinds</dt><dd>{t.sb}/{t.bb} {chipUnit}</dd></div>
                        <div><dt>Buy-in</dt><dd>{t.min_buyin.toLocaleString(appLocale())}{t.max_buyin > t.min_buyin ? `–${t.max_buyin.toLocaleString(appLocale())}` : ''} {chipUnit}</dd></div>
                        <div><dt>Table</dt><dd>{tableRakeLabel(t.seats, t.rake_percent, t.rake_cap)}</dd></div>
                      </dl>
                      {gameAction('Open table', () => navigate(`/table/${encodeURIComponent(t.id)}${quotedRakeQuery(t.rake_percent, t.rake_cap)}`))}
                    </article>
                  ))}
                </div>
              )}
            </section>

            {spinTables.length > 0 && (
              <section style={{ marginBottom: 22 }}>
                <div className="th-section-head">
                  <h2>Club Spin &amp; Go ({spinTables.length})</h2>
                  <span className="th-section-sub">3-player fast jackpot tables</span>
                </div>
                <div className="th-grid">
                  {spinTables.map((t) => (
                    <article key={t.id} className="th-card">
                      <h3>{t.name}</h3>
                      <dl className="th-kv">
                        <div><dt>Buy-in</dt><dd>{t.min_buyin.toLocaleString(appLocale())} {chipUnit}</dd></div>
                        <div><dt>Seats</dt><dd>{tableRakeLabel(t.seats, t.rake_percent)}</dd></div>
                      </dl>
                      {gameAction('Play Spin & Go', () => navigate(`/table/${encodeURIComponent(t.id)}`))}
                    </article>
                  ))}
                </div>
              </section>
            )}

            <section style={{ marginBottom: 22 }}>
              {hasCrown ? <CrownSpotlight casino={casino} now={now} /> :
              <div className="club-marquee club-events-art">
                <ClubScene art="creatives/tourn-masters" />
                <span>Private club events</span>
                <h2 tabIndex={-1} id="club-events">Tournaments</h2>
                <p>{casino.liveTournaments?.length || 0} {casino.liveTournaments?.length === 1 ? 'event' : 'events'}</p>
              </div>}
              {!casino.liveTournaments?.length ? (
                <div className="th-card club-empty">
                  <p>No tournaments scheduled right now.</p>
                  {isOwner && <button type="button" className="th-btn" onClick={() => navigate('/organiser?tab=my-tables')}>Schedule a tournament →</button>}
                </div>
              ) : (
                <div className="th-grid club-lineup">
                  {casino.liveTournaments.map((t) => {
                    const totalCost = (t.buyin || 0) + (t.fee || 0);
                    const destination = new URLSearchParams({ id: t.id });
                    if (t.clubInvite) destination.set('invite', t.clubInvite);
                    return (
                      <article key={t.id} className="th-card">
                        <div className="th-setup-top">
                          <h3>{t.name}</h3>
                          <span className="th-badge th-badge-live">{t.clubInvite && t.status === 'registering' && Date.parse(t.start_at) <= now ? 'Registration closed' : t.status === 'late_reg' ? 'Late registration' : t.status.replaceAll('_', ' ')}</span>
                        </div>
                        <dl className="th-kv">
                          {t.clubInvite && <div className="club-start"><dt>Weekly · Play Money</dt><dd>Sundays at 20:00 · Bucharest</dd></div>}
                          <div className="club-start"><dt>Start time</dt><dd>{eventTime(t.start_at)}</dd></div>
                          <div><dt>Format</dt><dd>{t.clubInvite ? 'NL Hold’em' : t.mode.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</dd></div>
                          <div><dt>Ticket</dt><dd>{totalCost === 0 ? 'Freeroll' : `${totalCost.toLocaleString(appLocale())} ${chipUnit}`}</dd></div>
                          <div><dt>Starting stack</dt><dd>{(t.starting_stack || 0).toLocaleString(appLocale())}</dd></div>
                          <div><dt>Entrants</dt><dd>{t.entrants.toLocaleString(appLocale())}</dd></div>
                        </dl>
                        {t.clubInvite
                          ? <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(`/tournaments?${destination}`)}>View tournament</button>
                          : gameAction('View tournament', () => navigate(`/tournaments?${destination}`))}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {casino.tiers && casino.tiers.length > 0 && (
              <section style={{ marginBottom: 22 }}>
                <div className="th-section-head">
                  <h2>Club Subscription Passes ({casino.tiers.length})</h2>
                  <span className="th-section-sub">Club access + Nervix World perks</span>
                </div>
                <div className="th-grid">
                  {casino.tiers.map((tier) => (
                    <article key={tier.id} className="th-card">
                      <div className="th-setup-top">
                        <h3>{tier.name}</h3>
                        <span className="th-badge th-badge-live">{usd(tier.price_cents)} / {tier.period === 'weekly' ? 'wk' : 'mo'}</span>
                      </div>
                      {tier.description && <p>{tier.description}</p>}
                      <div className="th-pills">
                        {tier.included_club_chips > 0 && <span className="th-pill">{tier.included_club_chips.toLocaleString(appLocale())} {chipUnit} included</span>}
                        {tier.includes_world_salon && <span className="th-pill th-pill-accent">Nervix World Salon</span>}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {showPlugins && <section>
              {games.length > 0 && <div className="club-gallery">
                <header>
                  <span>Play money · 18+</span>
                  <h2 id="club-plugins" tabIndex={-1}>Club Casino</h2>
                  <p>Free games by <strong>DansiDanutz</strong></p>
                </header>
                <div className="club-game-grid">
                  {games.map(game => (
                    <article key={game.id} className="club-game">
                      <ProtectedImage src={casinoPluginMeta(game.id)!.art} alt="" loading="lazy" />
                      <h3>{game.name}</h3>
                      <a className="th-plugin-launch" href={`#${casinoPluginMeta(game.id)!.launchPath}`} aria-label={`Play ${game.name}`}>
                        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M3 1l11 7-11 7Z" /></svg>
                        Play
                      </a>
                    </article>
                  ))}
                </div>
              </div>}
              {(tools.length > 0 || !games.length) && <div className="th-section-head">
                <h2 tabIndex={-1} id={games.length ? 'club-tools' : 'club-plugins'}>Club plugins ({tools.length})</h2>
                <span className="th-section-sub">OpenPlayers Marketplace</span>
              </div>}
              {!casino.plugins?.length ? (
                <div className="th-card">
                  <p>This club is using OpenPlayers core tables.{isOwner ? ' Visit the Marketplace to activate 3D Card Squeeze, extra managers, or creator extensions.' : ''}</p>
                  {isOwner && (
                    <div className="th-actions">
                      <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>Browse Marketplace →</button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="th-grid">
                  {tools.map((p) => {
                    const launchPath = p.play_path;
                    return <article key={p.id} className="th-card">
                      <div className="th-setup-top">
                        <h3>{p.name}</h3>
                        <span className="th-badge th-badge-live">{p.category}</span>
                      </div>
                      <p>{p.summary}</p>
                      {launchPath && <a className="th-btn th-btn-primary th-plugin-launch" href={`#${launchPath}`}>Launch {p.name} →</a>}
                    </article>
                  })}
                </div>
              )}
            </section>}
          </>
        )}
        {casino && user && !user.is_guest && !isOwner && <ClubDiamonds key={`${casino.ownerId}:${user.id}`} organizerId={casino.ownerId} userId={user.id} />}
      </main>
    </PageShell>
  );
}
