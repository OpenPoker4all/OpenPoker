import {BeatBots} from '../components/tournaments/BeatBots';
import {FlipSpectator} from '../components/tournaments/FlipSpectator';
import {FlipTableScene} from '../components/tournaments/FlipTableScene';
import {FlipParticipantTable} from '../components/tournaments/FlipParticipantTable';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { playName, registrationAmountText, tournamentMoney, usesWholePlayChips } from '../lib/tournamentMoney';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { Countdown, PageShell } from '../components/PageShell';
import { MobileEvents } from '../components/mobile/MobileEvents';
import { CrownSpotlight } from '../components/CrownSpotlight';
import { announceEntriesChanged, linkedTournamentId, routeWithoutTournament } from '../lib/crownSpotlight';
import { keptInvite, rememberInvite } from '../lib/tournamentInvites';
import { MobileShell } from '../components/mobile/MobileShell';
import { useIsPhone } from '../lib/useIsPhone';
import { TournamentReferenceList } from '../components/tournaments/TournamentReferenceList';
import './flip-stage.css';
import './tournament-invite.css';
import { FlipEntryDialog } from '../components/tournaments/FlipEntryDialog';
import { FlipBookingDialog } from '../components/tournaments/FlipBookingDialog';
import { StackChoiceDialog } from '../components/tournaments/StackChoiceDialog';
import { TournamentLobby } from '../components/tournaments/TournamentLobby';
import {
  emptyTournamentMessage, filterTournaments, orderTournamentLobby, phaseOf, PHASE_LABEL, readTournamentFilters, resetTournamentFilters,
  TournamentFilters, tournamentFilterCount, withTournamentFilters, writeTournamentFilters,
} from '../lib/tournamentFilters';
import { PROMO_ART } from '../lib/promoArt';
import { cashChips, organizerChipsApi, type ChipAccount } from '../lib/organizer-chips-api';
import { appLocale } from '../lib/appLocale';

const SERIES_ART: Record<string, string> = {
  wsop: '/assets/ui/discover/Bg_Discover_WSOPExpress_Promo1_EN.png',
  mystery: PROMO_ART.battle,
  spin: '/assets/ui/discover/Bg_Discover_SpinNGold.png',
};

export function Tournaments() {
  const { user, refreshUser, toast, navigate, brand, route } = useApp();
  const isPhone = useIsPhone();
  const [data, setData] = useState<any>(null);
  const [filters, setFilters] = useState<TournamentFilters>(() => readTournamentFilters());
  const [offer, setOffer] = useState<Awaited<ReturnType<typeof api.invitationTerms>> | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chipAccount, setChipAccount] = useState<ChipAccount | null>(null);
  const [flipWatch,setFlipWatch] = useState<any>(null);
  const [flipStage, setFlipStage] = useState<any>(null);
  const [entryEvent, setEntryEvent] = useState<any>(null);
  const [bookingEvent, setBookingEvent] = useState<any>(null);
  const [stackEvent, setStackEvent] = useState<any>(null);
  const flipOpen = useRef<string|null>(null);
  const flipTimer = useRef<number | null>(null);
  const ticketKeys = useRef(new Map<string, string>());
  // Closing a linked lobby clears the address, so invitations are kept per account for later registrations.
  const inviteFor = (id: string) => keptInvite(user?.id ?? null, id);
  // An entry, booking or stack-choice dialog belongs to the tournament it was opened from. When another
  // tournament is opened (or the lobby closes) it must not stay on top: its Register button would
  // enter the player in the event they left.
  const shownId: string | null = detail?.id ?? null;
  const lastShownId = useRef(shownId);
  useEffect(() => {
    if (lastShownId.current === shownId) return;
    lastShownId.current = shownId;
    setEntryEvent((open: any) => (open && open.id !== shownId ? null : open));
    setStackEvent((open: any) => (open && open.id !== shownId ? null : open));
    setBookingEvent((open: any) => (open && open.id !== shownId ? null : open));
  }, [shownId]);

  const revision = useRef(0);
  const recordRegistration = (id: string, joined: boolean) => {
    revision.current++;
    setData((previous: any) => {
      const ids = new Set<string>(previous?.registered ?? []);
      if (joined) ids.add(id);
      else ids.delete(id);
      return { tournaments: [], ...previous, registered: [...ids] };
    });
  };
  const load = async () => {
    const request = ++revision.current;
    try {
      const [events, scoped] = await Promise.all([api.tournaments(), user ? organizerChipsApi.mine().catch(() => null) : Promise.resolve(null)]);
      if (request !== revision.current) return;
      setData(events); setChipAccount(scoped);
    } catch (e: any) { if (request === revision.current) toast({ kind: 'error', title: 'Tournaments', body: e.message }); }
  };
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  // Reconcile registrations, refunded balances, and satellite target membership after
  // a background/offline period; the list is the source of truth for all three.
  useEffect(() => {
    const onOnline = () => { void load(); void refreshUser(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [user?.id]);
  // Keep a linked invitation for whoever is signed in when it is shown, including after signing in from it.
  useEffect(() => {
    const linked = new URLSearchParams(location.hash.split('?')[1] || '');
    const id = linked.get('id'), invite = linked.get('invite');
    if (id && invite) rememberInvite(user?.id ?? null, id, invite);
  }, [route, user?.id]);
  useEffect(() => {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
    if (!id) return;
    const invite = new URLSearchParams(location.hash.split('?')[1]).get('invite');
    // An invitation from an earlier link no longer applies.
    setOffer((current) => (current && current.id !== id ? null : current));
    // Ignore answers that arrive after the player closed the lobby or followed another link.
    let live = true;
    const open = (r: { tournament: any }) => { if (live) setDetail(r.tournament); };
    if (invite) {
      api.tournament(id).then(open).catch(() => api.invitationTerms(id, invite).then((terms) => { if (live) setOffer(terms); }).catch(e => { if (live) toast({ kind: 'error', title: 'Invitation', body: e.message }); }));
      return () => { live = false; };
    }
    api.tournament(id).then(open).catch((e) => {
      if (!live) return;
      if (e?.status === 404) {
        setDetail(null);
        unlinkTournament(id);
        void refreshUser();
        toast({ kind: 'info', title: 'Tournament no longer available' });
        return;
      }
      toast({ kind: 'error', title: 'Tournament', body: e.message });
    });
    return () => { live = false; };
  }, [route]);

  const registered: string[] = data?.registered || [];
  const list = useMemo(() => {
    if (!data) return [];
    const nowMs = Date.now();
    return orderTournamentLobby(filterTournaments(data.tournaments.map((t: any) => chipAccount?.tournaments.some((row) => row.id === t.id) ? { ...t, chip_economy: true } : t), { ...filters, registered: data.registered || [], nowMs }), nowMs);
  }, [data, filters, chipAccount]);

  const updateFilters = (patch: Partial<TournamentFilters>) => {
    setFilters((prev) => {
      const next = withTournamentFilters(prev, patch);
      writeTournamentFilters(next);
      return next;
    });
  };
  const resetFilters = () => {
    const next = resetTournamentFilters();
    writeTournamentFilters(next);
    setFilters(next);
  };

  const register = async (t: any, entry?: {flight?:number;flights?:number[];stacks:number}, startStacks?: number) => {
    if (!user) {
      const invite = inviteFor(t.id);
      navigate(offer?.id === t.id && invite ? '/login?' + new URLSearchParams({ returnTo: 'tournaments', id: t.id, invite }) : '/login');
      return;
    }
    if (t.ruleset === 'play_flip_go' && !t.chip_economy && !entry) { if (t.status === 'completed') setEntryEvent(t); else setBookingEvent(t); return; }
    // N-Stack: ask how many of the stacks to start with before registering.
    if (Number(t.n_stacks) > 1 && !t.chip_economy && startStacks === undefined) { setStackEvent(t); return; }
    setBusy(t.id);
    try {
      let ticketKind;
      const chipEvent = chipAccount?.tournaments.find((row) => row.id === t.id);
      // A free club event asks for no chips and no ticket: it registers like any other tournament.
      if (chipEvent && chipEvent.buyin + chipEvent.fee > 0) {
        if (chipAccount?.mode !== 'enforce') throw new Error('Cash Chip tournament registration is currently inactive.');
        let ticket = chipAccount.tickets.find((row) => row.tournament_id === t.id && row.state === 'issued');
        if (!ticket) {
          if (!window.confirm(`Buy a ticket for “${t.name}” using ${cashChips(chipEvent.buyin + chipEvent.fee)} from organizer #${chipEvent.owner_id}?`)) return;
          const key = ticketKeys.current.get(t.id) || crypto.randomUUID(); ticketKeys.current.set(t.id, key);
          const issued = await organizerChipsApi.buyTicket(t.id, key);
          ticketKeys.current.delete(t.id);
          ticket = { id: issued.id, organizer_id: chipEvent.owner_id, tournament_id: t.id, holder_id: user.id, price: chipEvent.buyin + chipEvent.fee, buyin: chipEvent.buyin, fee: chipEvent.fee, starting_stack: chipEvent.starting_stack, state: 'issued' };
        }
        await organizerChipsApi.redeemTicket(ticket.id);
      } else {
        const invite = inviteFor(t.id);
        // Another tab may have signed in to a different account since: the server then refuses it.
        const receipt = await api.registerTourney(t.id, invite ? { token: invite, holder: user.id } : undefined, entry, startStacks, t.entryTicket?.id);
        ticketKind = receipt.ticketKind;
        if (entry) { setEntryEvent(null); setBookingEvent(null); }
        if (startStacks) setStackEvent(null);
      }
      // The seat is committed: announce it before any optional lookup can fail.
      recordRegistration(t.id, true);
      announceEntriesChanged();
      sound.play('coin');
      toast({ kind: 'success', title: 'Registered', body: `${playName(t.name)} · ${ticketKind ? ticketKind + " ticket" : (chipEvent || t.chip_economy) && t.buyin + t.fee === 0 ? 'Free entry' : chipEvent ? cashChips(chipEvent.buyin + chipEvent.fee) : registrationAmountText(t, (t.buyin + t.fee) * (entry?.stacks ?? 1) * (entry?.flights?.length ?? 1))}` });
      if (offer?.id === t.id) {
        setOffer(null);
        try { setDetail((await api.tournament(t.id)).tournament); }
        catch { toast({ kind: 'error', title: 'Tournament', body: 'You are registered. The lobby did not open; find the tournament in the list.' }); }
      }
      await load();
      await refreshUser();
    } catch (e: any) {
      toast({ kind: 'error', title: 'Registration failed', body: e.message });
    } finally { setBusy(null); }
  };

  const pollFlip = useCallback(async (tournamentId: string, sessionId?: string) => {
    try {
      const token = localStorage.getItem('ggpoker.token'); const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const r = await fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/flip-stage${q}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
      if (flipOpen.current !== tournamentId) return;
      if (r.error) throw new Error(r.error); setFlipStage({ tournamentId, ...r });
      if (!['go','eliminated'].includes(r.stage)) flipTimer.current = window.setTimeout(() => void pollFlip(tournamentId, r.sessionId), 1000);
    } catch (e: any) { toast({ kind: 'error', title: 'Flip Stage', body: e.message }); }
  }, [toast]);
  useEffect(() => () => { if (flipTimer.current) window.clearTimeout(flipTimer.current); }, []);

  const play = async (t: any) => {
    if (!user) { navigate('/login'); return; }
    setBusy(t.id);
    try {
      const token = localStorage.getItem('ggpoker.token');
      const r = await fetch(`/api/tournaments/${encodeURIComponent(t.id)}/play`, { method: 'POST', headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      if (r.flipStage) { setDetail(null); flipOpen.current=t.id; setFlipStage({ tournamentId: t.id, stage: 'loading', sessionId: r.sessionId }); await pollFlip(t.id, r.sessionId); return; }
      sound.play('coin');
      navigate(`/table/${r.tableId}?buyin=${t.starting_stack}`);
    } catch (e: any) {
      toast({ kind: 'error', title: 'Cannot start', body: e.message });
    } finally { setBusy(null); }
  };

  const submitFlipDiscard = async (index: number) => {
    if (!flipStage?.sessionId) return;
    try {
      const token = localStorage.getItem('ggpoker.token'); const r = await fetch(`/api/tournaments/${encodeURIComponent(flipStage.tournamentId)}/flip-stage`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ sessionId: flipStage.sessionId, round: flipStage.round, index }) }).then((x) => x.json());
      if (r.error) throw new Error(r.error); setFlipStage({ tournamentId: flipStage.tournamentId, ...r });
    } catch (e: any) { toast({ kind: 'error', title: 'Flip Stage', body: e.message }); }
  };

  // Watch the busiest live flight; an event only has tables once it is running.
  const watchLive = async (t: any, tableId?: string, flipSession?: string) => {
    if (!user) { navigate('/login?' + new URLSearchParams({ returnTo: 'tournaments', id: t.id })); return; }
    const session = flipSession ?? (tableId?.startsWith('flip:') ? tableId.slice(5) : undefined);
    if(session){setDetail(null);setFlipWatch({...t,session});return;}
    if (tableId) { navigate(`/table/${tableId}?observe=1`); return; }
    setBusy(t.id);
    try {
      const token = localStorage.getItem('ggpoker.token');
      const r = await fetch(`/api/tournaments/${encodeURIComponent(t.id)}/watch`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      if(r.flip){setDetail(null);setFlipWatch(t);return;}
      navigate(`/table/${r.tableId}?observe=1`);
    } catch (e: any) {
      toast({ kind: 'error', title: 'Nothing to watch yet', body: e.message });
    } finally { setBusy(null); }
  };

  const unregister = async (t: any) => {
    setBusy(t.id);
    try {
      await api.unregisterTourney(t.id);
      recordRegistration(t.id, false);
      announceEntriesChanged();
      toast({ kind: 'info', title: 'Unregistered', body: playName(t.name) });
      await load(); await refreshUser();
    } catch (e: any) {
      // Another tab/admin may already have removed the entry. Reconcile instead of
      // leaving a stale registered row (and stale wallet) visible.
      if (e?.status === 404) {
        recordRegistration(t.id, false);
        await load();
        await refreshUser();
        toast({ kind: 'info', title: 'Registration updated', body: playName(t.name) });
        return;
      }
      toast({ kind: 'error', title: 'Failed', body: e.message });
    } finally { setBusy(null); }
  };

  const featured = list.length ? list.reduce((a: any, b: any) => (b.gtd > a.gtd ? b : a), list[0]) : data?.tournaments?.[0];

  // Keep the open lobby in step with the list's latest row (entrants, status).
  const liveDetail = detail ? (data?.tournaments || []).find((t: any) => t.id === detail.id) || detail : null;
  const openDetail = (t: any) => setDetail(t);
  // Clear the address only when it links this tournament: a newer link may still be loading.
  const unlinkTournament = useCallback((id: string | undefined) => {
    if (id && linkedTournamentId(route) === id) navigate(routeWithoutTournament(route));
  }, [route, navigate]);
  const closeDetail = useCallback(() => {
    unlinkTournament(detail?.id);
    setDetail(null);
  }, [detail?.id, unlinkTournament]);
  const dismissOffer = useCallback(() => {
    unlinkTournament(offer?.id);
    setOffer(null);
  }, [offer?.id, unlinkTournament]);
  const lobbyError = useCallback((message: string) => toast({ kind: 'error', title: 'Tournament', body: message }), [toast]);
  const detailChipEvent = chipAccount?.tournaments.find((row) => row.id === liveDetail?.id);
  const detailOrganizerId = detailChipEvent?.owner_id ?? liveDetail?.owner_id;
  const detailIsChipEvent = Boolean(liveDetail?.chip_economy || detailChipEvent);
  const detailBalance = detailIsChipEvent ? (chipAccount?.balances.find((row) => row.organizer_id === detailOrganizerId)?.balance || 0) : usesWholePlayChips(liveDetail) ? (user?.play_chips ?? 0) : (user?.balance ?? 0);

  return (
    <>
    {offer && <section className="tourney-invite" aria-label="Tournament invitation"><span className="tourney-invite-kicker">{offer.buyin + offer.fee === 0 ? 'Club invitation · Free entry' : 'Private invitation'}</span><strong>{offer.name}</strong><p>{offer.buyin + offer.fee === 0 ? (offer.chip_economy ? 'Free entry · Cash Chips event' : 'Free entry · Play Money') : <>Entry {offer.chip_economy ? cashChips(offer.buyin + offer.fee) : tournamentMoney(offer,offer.buyin + offer.fee)}</>}</p><button className="btn btn-gold" disabled={!!busy} onClick={() => void register(offer)}>Register</button><button type="button" className="btn btn-ghost" disabled={busy === offer.id} onClick={dismissOffer}>Not now</button></section>}
    {isPhone ? (
      <MobileShell showBrand><MobileEvents
        list={list}
        registered={registered}
        featured={featured || null}
        heroArt={SERIES_ART[filters.category]}
        filters={filters}
        onFilters={updateFilters}
        onReset={resetFilters}
        onOpen={openDetail}
        emptyText={data ? emptyTournamentMessage(filters) : 'Loading events…'}
      /></MobileShell>
    ) : (
    <PageShell activeTop="tournaments">
      <CrownSpotlight banner />
      <BeatBots />
      <TournamentReferenceList
        list={list}
        registered={registered}
        busy={busy}
        filters={filters}
        onChange={updateFilters}
        onReset={resetFilters}
        onLobby={openDetail}
        onRegister={register}
        onPlay={play}
        balance={user?.balance ?? 0}
        playBalance={user?.play_chips ?? 0}
      />
    </PageShell>
    )}

      {detail && (
        <TournamentLobby
          tournament={liveDetail}
          all={data?.tournaments || []}
          registered={registered.includes(detail.id)}
          busy={busy === detail.id}
          balance={detailBalance}
          meId={user?.id}
          onClose={closeDetail}
          onRegister={(current) => register({ ...detail, ...liveDetail, ...current })}
          onFlights={() => setEntryEvent({ ...detail, ...liveDetail })}
          onUnregister={() => unregister(detail)}
          onPlay={() => play(detail)}
          onWatch={(tableId,session) => watchLive(detail, tableId,session)}
          onOpen={openDetail}
          onPropBet={() => navigate(`/propbet?create=last_longer&tournament=${encodeURIComponent(detail.id)}`)}
          onReconcile={(missing) => {
            if (missing) {
              closeDetail();
              toast({ kind: 'info', title: 'Tournament no longer available', body: 'Check your transaction history for any refunds.' });
            }
            void load();
            void refreshUser();
          }}
          onError={lobbyError}
        />
      )}
      {entryEvent && <FlipEntryDialog event={entryEvent} balance={user?.play_chips ?? 0} busy={!!busy} onBuy={(flight,stacks) => void register(entryEvent,Array.isArray(flight)?{flights:flight,stacks}:{flight,stacks})} onClose={() => setEntryEvent(null)} />}
      {bookingEvent && <FlipBookingDialog event={bookingEvent} balance={(user?.balance ?? 0) / 100} busy={!!busy} onBuy={(flight, stacks) => void register(bookingEvent, Array.isArray(flight) ? { flights: flight, stacks } : { flight, stacks })} onClose={() => setBookingEvent(null)} />}
      {stackEvent && <StackChoiceDialog event={stackEvent} busy={!!busy} onRegister={(count) => void register(stackEvent, undefined, count)} onClose={() => setStackEvent(null)} />}
      {flipWatch && <FlipSpectator event={flipWatch} onClose={()=>{setDetail(flipWatch);setFlipWatch(null);}} onChooseFlights={()=>{setDetail(flipWatch);setEntryEvent(flipWatch);setFlipWatch(null);}} onGo={()=>{const t=flipWatch;setFlipWatch(null);void watchLive(t);}} />}
      {flipStage && <div role="dialog" aria-modal="true" aria-label="Flip Stage" className="modal-backdrop"><section className="modal-card flip-stage-card"><h2>Flip Stage</h2>{flipStage.stage==='loading' && <p role="status">Loading your Flip table…</p>}{flipStage.stage==='discard' && <><p>Choose one card to discard before the deadline. Your stack at the start of this hand: {flipStage.stack.toLocaleString(appLocale())}.{flipStage.bonus>0 && <strong> Flip Bonus: +{flipStage.bonus.toLocaleString(appLocale())} chips · {(flipStage.stack+flipStage.bonus).toLocaleString(appLocale())} in play.</strong>}</p><details><summary>Flip Bonus rules</summary><p>Your three dealt cards can earn extra tournament chips, including the card you discard. The bonus is based on the stack you bought for this flight.</p><ul><li>Straight flush: add 4 starting stacks</li><li>Three of a kind: add 3 starting stacks</li><li>Flush or straight: add 2 starting stacks</li></ul></details></>}{flipStage.stage==='showdown' && <p role="status">All-in showdown · the next deal follows settlement.</p>}{flipStage.scene&&flipStage.scene.players.every((p:{seat:number})=>p.seat<8)&&<FlipTableScene table={flipStage.scene}/>} {flipStage.stage==='waiting' && <p>Waiting for your flight to start.</p>}{flipStage.stage==='discard' && flipStage.deadline && <p className="muted">Deadline: {new Date(flipStage.deadline).toLocaleTimeString(appLocale())}</p>}{flipStage.stage==='discard' && <FlipParticipantTable deal={flipStage}/>}{flipStage.stage==='discard' && <div aria-label="Choose your discard" className="flip-discard-hand">{flipStage.hand?.map((card:{r:string;s:string},index:number) => {
        const suit=({s:'♠',h:'♥',d:'♦',c:'♣'} as Record<string,string>)[card.s];
        return <button type="button" key={index} aria-label={`Discard ${card.r}${card.s}`} data-red={card.s==='h'||card.s==='d'} data-discarded={flipStage.discardIndex===index} disabled={flipStage.submitted} onClick={()=>void submitFlipDiscard(index)}>{card.r}{suit}</button>;
      })}</div>}{flipStage.stage==='discard' && <p role="status">{flipStage.submitted ? 'Discard submitted.' : flipStage.deadline ? `${Math.max(0,Math.ceil((Date.parse(flipStage.deadline)-Date.now())/1000))} seconds to discard` : ''}</p>}{flipStage.stage==='discard' && flipStage.opponents?.length>0 && <section aria-label="Other hands at your Flip table">
        <h3>Other hands at your table</h3>
        {flipStage.opponents.map((p: {seat:number;stack:number;bonus:number;hand:{r:string;s:string}[]}) => <p key={p.seat}>Seat {p.seat+1} · {(p.stack+(p.bonus??0)).toLocaleString(appLocale())} chips{p.bonus>0 && <strong> (Flip Bonus +{p.bonus.toLocaleString(appLocale())})</strong>}: {p.hand.map(c=>c.r+(({'s':'♠','h':'♥','d':'♦','c':'♣'} as Record<string,string>)[c.s]??c.s)).join(' · ')}</p>)}
      </section>}{flipStage.showdown && <details aria-label="Last Flip showdown"><summary>Hand history</summary>
        <h3>Hand {flipStage.showdown.round} · {flipStage.showdown.pot.toLocaleString(appLocale())} chips</h3>
        {flipStage.showdown.boards.map((board:{cards:string[];awards:{seat:number;amount:number}[]},i:number)=><div key={i}><strong>Board {i+1}</strong>: {board.cards.map(card=>card[0]+(({'s':'♠','h':'♥','d':'♦','c':'♣'} as Record<string,string>)[card[1]]??card[1])).join(' · ')}<p>{board.awards.map(a=>'Seat '+a.seat+' won '+a.amount.toLocaleString(appLocale())).join('; ')}</p></div>)}
        {flipStage.showdown.returns.map((r:{seat:number;amount:number})=><p key={r.seat}>Seat {r.seat}: {r.amount.toLocaleString(appLocale())} uncalled chips returned</p>)}
      </details>}{flipStage.stage === 'go' && <button className="btn btn-primary" onClick={() => { const t = (data?.tournaments || []).find((x: any) => x.id === flipStage.tournamentId); setFlipStage(null); if (t) void play(t); }}>Continue to Go Stage</button>}{flipStage.stage === 'qualified' && <section className="flip-qualified-result" role="status" aria-label="Flip flight result"><div className="flip-qualified-trophy" aria-hidden="true">🏆</div><p className="flip-qualified-banner">Flip flight completed</p><h3>You qualified for the Go Stage</h3><strong className="flip-qualified-stack">{flipStage.stack.toLocaleString(appLocale())}</strong><p>Tournament chips carried forward from this table</p><p>Your qualifying stacks from other flights are combined when the Go Stage begins.</p></section>}{flipStage.stage === 'eliminated' && <p>You did not qualify in this flight. You can enter another open flight.</p>}<button className="btn btn-ghost" onClick={() => {flipOpen.current=null;if(flipTimer.current)window.clearTimeout(flipTimer.current);setFlipStage(null);}}>Close</button></section></div>}
    </>
  );
}
