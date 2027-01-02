import { Fragment, useState } from 'react';
import { type TournamentDetail } from '../../lib/api';
import { eventPlayMoney, playMoney, playName, tournamentMoney } from '../../lib/tournamentMoney';
import { advertisedPrizePool, formatSatelliteTicket, freerollWithoutPool, NO_POOL_TEXT, placeLabel, prizeText } from '../../lib/tournamentPrizes';
import { cashChips } from '../../lib/organizer-chips-api';
import { seatFlag } from '../../lib/seatFlag';
import { gameRules } from '../../lib/gameRules';
import { bountyEntryRule } from '../../lib/pkoLobby';
import { bigBlinds, flightQualification, flightRules, infoRows, laterEdition, synchronizedMinute, timeOf, type Explainer } from '../../lib/tournamentLobby';
import { appLocale } from '../../lib/appLocale';

/** ⓘ button that opens a short explainer pop-up. */
export function InfoTip({ explain }: { explain: Explainer }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="tl-tip">
      <button type="button" aria-label={`About ${explain.title}`} aria-expanded={open} onClick={() => setOpen(!open)}>ⓘ</button>
      {open && (
        <span className="tl-tip-pop" role="tooltip">
          <b>{explain.title}</b>{explain.body}
          <button type="button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
        </span>
      )}
    </span>
  );
}

/** Who won the previous run of an event that has reopened for its next one. */
function LastResult({ t, d, meId, targetName }: { t: any; d: TournamentDetail | null; meId?: number; targetName?: string }) {
  const last = d?.lastResult;
  if (!last?.players.length) return null;
  const prize = (p: { payout: number; ticket?: string }) => p.ticket ? formatSatelliteTicket(p.ticket, targetName)
    : p.payout > 0 ? t.chip_economy ? cashChips(p.payout) : eventPlayMoney(t, p.payout) : '—';
  const [top] = last.players;
  return (
    <details className="tl-last">
      <summary>
        <img src="/assets/ui/emblems/emblem-trophy.webp" alt="" />
        <span><small><span>Last result</span> · <time dateTime={new Date(last.finishedAt).toISOString()}>{new Date(last.finishedAt).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short' })}</time></small>
          <b translate="no">{top.nick}</b></span>
        <b className="gold">{prize(top)}</b>
      </summary>
      <table className="tl-grid tl-players">
        <thead><tr><th>Place</th><th>Player</th><th>Prize</th></tr></thead>
        <tbody>
          {last.players.map((p) => <tr key={p.id} className={p.id === meId ? 'me' : ''}>
            <td>{p.finish || (p.rank ? placeLabel(p.rank) : '—')}</td>
            <td>{p.isBot && <span className="bot-badge" title="Computer player">BOT</span>}<span translate="no">{p.nick}</span></td>
            <td className={p.payout > 0 || p.ticket ? 'gold' : undefined}>{prize(p)}</td>
          </tr>)}
        </tbody>
      </table>
    </details>
  );
}

export function InfoPanel({ t, d, meId, targetName, later }: { later?: boolean; t: any; d: TournamentDetail | null; meId?: number; targetName?: string }) {
  return (<>
    <LastResult t={t} d={d} meId={meId} targetName={targetName} />
    <table className="tl-info">
      <tbody>
        {infoRows(t, d, targetName, later).map((r) => (
          <tr key={r.label}><th>{r.label}{r.explain && <InfoTip explain={r.explain} />}</th><td>{r.value}</td></tr>
        ))}
      </tbody>
    </table>
  </>);
}

export function StructurePanel({ d }: { d: TournamentDetail | null }) {
  if (!d) return <p className="tl-empty">Loading structure…</p>;
  const current = d.clock?.level;
  const t = d.tournament || {};
  const rebuyEnd = Number(t.rebuy_until_level) || 0;
  const breakEvery = Number(t.break_every_min) || 0;
  const breakLen = Number(t.break_len_min ?? (t.payout_curve === 'gg' ? 5 : 0));
  const sync = synchronizedMinute(t);
  const lateLevel = d.lateReg.minutes === 0 ? null : d.lateReg.closesAtLevel;
  let elapsedMin = 0;
  return (
    <table className="tl-grid">
      {sync != null && <caption>{breakLen}-minute breaks hourly at :{String(sync).padStart(2, '0')} UTC{rebuyEnd > 0 && Number(t.addon_chips) > 0 && ' · Add-on at the add-on break'}</caption>}
      <thead><tr><th>Level</th><th>Blinds</th><th>Ante</th><th>Duration</th></tr></thead>
      <tbody>
        {d.structure.map((l) => {
          elapsedMin += l.minutes || 0;
          const showBreakAfter = sync == null && breakEvery > 0 && breakLen > 0 && elapsedMin >= breakEvery;
          if (showBreakAfter) elapsedMin = 0;
          return (
            <Fragment key={l.level}>
              <tr className={l.level === current ? 'on' : l.level === lateLevel ? 'late' : ''}>
                <td>
                  {l.level}
                  {l.level === lateLevel && <small> late reg ends</small>}
                  {rebuyEnd > 0 && l.level === rebuyEnd && <small> rebuy ends</small>}
                </td>
                <td>{l.sb.toLocaleString(appLocale())} / {l.bb.toLocaleString(appLocale())}</td>
                <td>{l.ante ? <>{l.ante.toLocaleString(appLocale())}{l.anteMode === 'bb' && <small> BB</small>}</> : '—'}</td>
                <td>{l.hands ? `${l.hands} hand` : `${l.minutes} min`}</td>
              </tr>
              {showBreakAfter && (
                <tr className="tl-break-row">
                  <td colSpan={4}>☕ {breakLen}-minute synchronized break{rebuyEnd > 0 && l.level >= rebuyEnd && Number(t.addon_chips) > 0 && l.level < rebuyEnd + 2 ? ' · Add-On available' : ''}</td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export function PrizePanel({ d, chipEconomy = false, targetName }: { d: TournamentDetail | null; chipEconomy?: boolean; targetName?: string }) {
  if (!d) return <p className="tl-empty">Loading prizes…</p>;
  const preview=d.tournament.flipEntries && d.tournament.flipEntries.goQualifiers==null;
  const fmt = (n: number) => chipEconomy ? cashChips(n) : eventPlayMoney(d.tournament, n);
  // The planned payout table of a cancelled event would promise prizes that are no longer on offer.
  if (d.tournament.status === 'cancelled') return <p className="tl-empty">{NO_POOL_TEXT}</p>;
  if (d.tournament.phase_type === 'day1') return <div className="tl-note" role="note">
    <b>Day 1 qualifying flight</b>
    <p>{flightQualification(d.tournament)}</p>
    {d.tournament.gtd > 0 && <p>Final guarantee · {fmt(d.tournament.gtd)}</p>}
  </div>;
  if (freerollWithoutPool(d.tournament, advertisedPrizePool(d.tournament, d.prizePool)) && !d.mysteryPool) return <p className="tl-empty">This freeroll has no prize pool.</p>;
  if(d.settledAwards) return <><div className="tl-prize-head"><span>Prize Pool</span><b>{fmt(d.prizePool)}</b><small>Final payouts</small></div>
    <table className="tl-grid"><thead><tr><th>Place</th><th>Player</th><th>Paid</th></tr></thead><tbody>
      {d.settledAwards.map(p=><tr key={p.id}><td>{p.place==null?'—':placeLabel(p.place)}</td><td>{p.nick}</td><td className="gold">{fmt(p.amount)}</td></tr>)}
    </tbody></table></>;
  return (
    <>
      {preview && <p className="tl-note">{d.tournament.flipEntries.qualifiedPlayers ? 'Go prize preview. Final prizes depend on the qualifying field.' : 'Prizes will be shown as players qualify for Go.'}</p>}
      {d.deal?.dealMade && <p className="tl-note tl-deal-badge">🤝 Final table ICM deal agreed — payouts locked while play continues for rank.</p>}
      <div className="tl-prize-head"><span>Prize Pool</span><b>{fmt(d.prizePool)}</b><small>{d.placesPaid} {d.placesPaid === 1 ? 'place' : 'places'} paid</small></div>
      {d.mysteryPool && (
        <div className="tl-mystery-box" aria-label="Mystery Bounty envelope pool">
          <div className="tl-mystery-head">
            <b>Mystery Bounty Envelopes</b>
            <span>{d.mysteryPool.remainingCount} / {d.mysteryPool.totalCount} left</span>
          </div>
          <div className="tl-mystery-stats">
            <div><small>Top Remaining</small><b className="gold">{fmt(d.mysteryPool.highestRemaining)}</b></div>
            <div><small>Bounty Pool Left</small><b>{fmt(d.mysteryPool.remainingPool)}</b></div>
          </div>
          {d.mysteryPool.tiers?.length ? (
            <ul className="tl-mystery-tiers" aria-label="Envelopes by value">
              {d.mysteryPool.tiers.map((tier) => (
                <li key={tier.value} className={tier.left ? undefined : 'gone'}><b className="gold">{fmt(tier.value)}</b><span>{tier.left} / {tier.total}</span></li>
              ))}
            </ul>
          ) : d.mysteryPool.topEnvelopes.length > 0 && (
            <div className="tl-mystery-pills">
              {d.mysteryPool.topEnvelopes.map((amt, idx) => (
                <span key={idx} className="tl-mystery-pill">{fmt(amt)}</span>
              ))}
            </div>
          )}
        </div>
      )}
      <table className="tl-grid">
        <thead><tr><th>Place</th><th>Prize</th></tr></thead>
        <tbody>
          {d.payouts.map((p) => <tr key={p.place}><td>{placeLabel(p.place)}</td><td className="gold">{p.ticket ? formatSatelliteTicket(p.ticket, targetName) : prizeText(p, fmt)}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

export function PlayersPanel({ t, d, meId, query, targetName }: { t: any; d: TournamentDetail | null; meId?: number; query: string; targetName?: string }) {
  if (!d) return <p className="tl-empty">Loading players…</p>;
  const seatOutcome = d.satelliteSeatOutcome;
  const seatMessage = seatOutcome?.status === 'registered' ? 'Your satellite seat is registered.'
    : seatOutcome?.status === 'target_unavailable' ? 'Your satellite ticket is pending. The target tournament is currently unavailable.'
    : seatOutcome?.status === 'converted' ? 'Your satellite seat was converted to a value ticket.' : null;
  const q = query.trim().toLowerCase();
  const rows = d.players.filter((p) => !q || p.nick.toLowerCase().includes(q));
  if (!d.players.length) return <>{seatMessage && <p className="tl-empty" role="status">{seatMessage}</p>}<p className="tl-empty">{t.status === 'completed' ? 'This tournament has finished.' : t.status === 'running' ? 'No one is seated right now.' : 'Registered accounts appear here.'}</p></>;
  const bounty = t.mode === 'BOUNTY' || t.mode === 'MYSTERY';
  const flip = t.ruleset === 'play_flip_go' && !t.chip_economy;
  const results = t.status === 'completed';
  const chips = !results;
  // A running event shows its prize column once someone has been paid.
  const prizes = flip || results || d.players.some((p) => p.finished && Number(p.payout) > 0);
  // A place outside the money shows a dash, not a prize of zero.
  const wonPrize = (p: any) => p.finished && (Number(p.payout) > 0 || !!p.ticket || (results && !!d.payouts.find((row) => row.place === p.rank)?.ticket));
  return (
    <>{seatMessage && <p className="tl-empty" role="status">{seatMessage}</p>}
    <table className="tl-grid tl-players">
      <thead><tr><th>Rank</th><th aria-label="Country" /><th>Players</th>{bounty && <th>Bounty</th>}{chips && <th>Chips (BB)</th>}{prizes && <th>Prize</th>}</tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={`${p.id}-${p.rank}`} className={p.id === meId ? 'me' : ''}>
            <td>{(p as any).finish || p.rank || '—'}</td>
            <td className="tl-flag" aria-hidden="true">{seatFlag(p.nick, p.country)}</td>
            <td>{p.finished&&p.rank===1&&t.mode!=='SATELLITE'&&<a className="tl-result-trophy" href={'#/member/'+p.id} aria-label={'View '+p.nick+' public profile'}><img src="/assets/ui/emblems/emblem-trophy.webp" alt="Winner trophy"/></a>}{p.isBot && <span className="bot-badge" title="Computer player">BOT</span>}<a className="tl-member-name" href={'#/member/'+p.id}>{p.nick}</a>{p.flipStatus && <small> · {p.flipStatus}</small>}{p.flightExits?.map(e=><small key={e.flight}> · Out in Flight {String.fromCharCode(64+e.flight)}, hand {e.hand}</small>)}{p.table != null && <small> · T{p.table}</small>}</td>
            {bounty && <td className="gold">{p.finished && !results ? '—' : t.chip_economy ? cashChips(p.bounty ?? (results ? 0 : t.bounty ?? 0)) : eventPlayMoney(t, p.bounty ?? (results ? 0 : t.bounty ?? 0))}</td>}
            {chips && <td>{p.finished ? '—' : <>{p.stack.toLocaleString(appLocale())} <small>({bigBlinds(p.stack, d)})</small></>}</td>}
            {prizes && <td className={wonPrize(p) ? 'gold' : undefined}>{wonPrize(p)
              ? (p as any).ticket && (p as any).targetTournamentId ? <a href={'#/tournaments?id='+encodeURIComponent((p as any).targetTournamentId)} className="tl-result-ticket" aria-label={'Open ticket target for '+p.nick}>🎟 {formatSatelliteTicket((p as any).ticket, targetName)}</a> : prizeText({ place: p.rank ?? 0, amount: p.payout ?? 0, ticket: (p as any).ticket ? formatSatelliteTicket((p as any).ticket, targetName) : d.payouts.find(row => row.place === p.rank)?.ticket }, n => t.chip_economy ? cashChips(n) : eventPlayMoney(t, n))
              : '—'}</td>}
          </tr>
        ))}
      </tbody>
    </table></>
  );
}

export function TablesPanel({ d, onWatch }: { d: TournamentDetail | null; onWatch: (tableId: string, flipSession?: string) => void }) {
  if (!d) return <p className="tl-empty">Loading tables…</p>;
  const goTime = d.tournament.go_starts_at;
  const showGoTime = Number.isFinite(goTime) && ['registering', 'running'].includes(d.tournament.status);
  const schedule = showGoTime && <p>Go Stage scheduled for <time dateTime={new Date(goTime).toISOString()}>{new Date(goTime).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })}</time>. {d.tournament.flipEntries?.goQualifiers == null && 'If exactly nine players enter only Flight H, Go starts when that flight closes.'}</p>;
  if (!d.tables.length) return <>{schedule}<p className="tl-empty">{d.tournament.status === 'running' ? 'No table is available to watch right now.' : 'Tables open when the tournament starts.'}</p></>;
  return (<>{schedule}
    <table className="tl-grid">
      <thead><tr><th>Table</th><th>Players</th><th>Largest</th><th>Smallest</th><th aria-label="Watch" /></tr></thead>
      <tbody>
        {d.tables.map((x) => (
          <tr key={x.id}>
            <td>#{x.index}</td><td>{x.players}/{x.seats}</td><td>{x.largest.toLocaleString(appLocale())}</td><td>{x.smallest.toLocaleString(appLocale())}</td>
            <td><button type="button" className="tl-watch" disabled={!x.players&&!x.flipSession} onClick={() => onWatch(x.id,x.flipSession)}>Watch</button></td>
          </tr>
        ))}
      </tbody>
    </table></>
  );
}

function playTargetStack(t: any): number | null {
  if (t.mode !== 'SATELLITE' || t.chip_economy || !t.play_money) return null;
  const match = /^target_stack:(\d+)$/.exec(String(t.ticket || ''));
  const stack = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(stack) && stack > 0 ? stack : null;
}

export function RulesPanel({ t }: { t: any }) {
  const game = t.format === 'PLO' ? 'omaha' : t.format === 'PLO-5' ? 'omaha5' : t.format === 'PLO-6' ? 'omaha6' : t.format === 'Short Deck' ? 'shortdeck' : 'holdem';
  if (t.ruleset === 'play_flip_go') return <div className="tl-rules">
    <h4>Flip stage</h4><p>{flightRules.body}</p>
    <h4>Go stage</h4><p>Win a Flip table to qualify. Chips you qualify with across flights are combined for the Go stage, where regular Hold’em betting begins.</p>
    <p>Buy-ins and prizes use Play Money. Your tournament stack is separate from your wallet.</p>
  </div>;
  const rules = gameRules(game);
  const targetStack = playTargetStack(t);
  return (
    <div className="tl-rules">
      <h4>{rules.rulesTitle}</h4>
      {rules.rulesText.map((p) => <p key={p.slice(0, 24)}>{p}</p>)}
      <h4>Tournament rules</h4>
      {t.ruleset === 'play_short_deck_pko' && <p>Six players per table, seven at the final table. Each entry costs {tournamentMoney(t, t.buyin + t.fee)} in Play Chips: {tournamentMoney(t, t.buyin - t.bounty)} goes to prizes, {tournamentMoney(t, t.bounty)} to your bounty, and {tournamentMoney(t, t.fee)} is the fee.</p>}
      {t.ruleset === 'play_short_deck_pko' && <>
        <p>After a knockout, half the bounty pays immediately and the rest increases the eliminator’s bounty. The champion also collects their remaining bounty.</p>
        <p>Re-enter after elimination while registration is open. Register before the start for Early Bird protection, which carries over on re-entry. With at least ten entries, protected places just outside the prizes refund the full entry in play chips. Registration closes when time expires or the field reaches a protected or paid place.</p>
      </>}
      {t.ruleset === 'play_flip_go' ? <>
        <p>Buy 1–5 starting stacks for each open Flip flight. You can enter other flights, including after elimination. Each flight closes registration when it starts.</p>
        <p>Discard one of your three cards before the deadline; if you do not choose, a card is discarded automatically. Hands run automatically until each table has one qualifier. Qualifying stacks from your flights combine for the Go Stage.</p>
        <p>In the Go Stage, play regular Hold’em with five-minute blind levels. Your qualifying chips are tournament chips; final prizes are credited to your Play Money balance.</p>
      </> : targetStack !== null ? <>
        <p>Reach {targetStack.toLocaleString(appLocale())} tournament chips at the end of a hand to qualify. You receive a satellite ticket and leave the tournament; the qualifying stack is removed from play.</p>
        <p>Chips above the target are shared among the remaining players from that hand. Odd chips start with the first eligible player clockwise after the dealer. Paid late entrants receive the same starting tournament stack as every other entry.</p>
        <p>A linked ticket enters its target tournament automatically while that target is available. If it cannot be entered, the ticket stays in your ticket wallet.</p>
      </> : t.phase_type === 'day1' ? <p>{flightQualification(t)}</p>
      : t.phase_type === 'final' ? <>
        <p>Qualify through Day 1 to enter the final. There is no additional buy-in.</p>
        <p>{t.day1_carry_mode === 'combine'
          ? 'Your qualifying stacks are combined into one starting stack.'
          : 'You start with your largest qualifying stack from Day 1.'}</p>
        <p>Qualifiers are seated automatically. Until you open your table, your hands are folded and your blinds are posted.</p>
      </> : <>
        <p>Everyone starts with the same stack. Blinds rise on a clock, and a player who runs out of chips is out. Prizes go to the last players standing, in the order shown on the Prize Pool tab.</p>
        <p>Registered players are seated when the tournament starts. If you are not at your table, your hands are folded and your blinds are posted until you open it.</p>
      </>}
      {(() => { const line = bountyEntryRule(t, (amount) => tournamentMoney(t, amount)); return line && <p>{line}</p>; })()}
      {t.bounty_variant === 'ocean_ko' && <p>Ocean KO: every knockout spins a multiplier from 0.4× to 400× on the busted player’s bounty. Half pays immediately to your balance and half increases your own bounty.</p>}
      {t.bounty_variant === 'pko' && <p>Progressive KO: half of every eliminated player’s bounty pays immediately and half is added to the eliminator’s own head. The winner also collects their remaining bounty.</p>}
      {t.mode === 'MYSTERY' && t.payout_curve === 'gg' && <p>Mystery Bounty (ITM): the bounty part of every buy-in funds a fixed envelope pool. Knockouts unlock random draws without replacement once In The Money is reached.</p>}
      {Number(t.rebuy_max) !== 0 && <p>Rebuy &amp; Add-On: rebuy anytime your stack is at or below the starting stack through Level {t.rebuy_until_level || 6}.{Number(t.addon_chips) > 0 ? ` One add-on of ${Number(t.addon_chips).toLocaleString(appLocale())} chips is available at the add-on break.` : ''}</p>}
      {Number(t.n_stacks) > 1 && <p>N-Stack: you receive {t.n_stacks} stacks and choose how many to start with when you register. Add reserve stacks anytime during late registration. If you lose your stack, your next reserve is put in play automatically; remaining reserves deploy when late reg closes.</p>}
      {t.mode === 'SHOOTOUT' && <p>Shootout: tables are never balanced. Each table plays to one winner; winners advance to the next round with reset stacks and blinds.</p>}
      {t.mode === 'FLIPOUT' && <p>Flipout: every seated player is automatically all-in on every hand until one champion remains.</p>}
      {t.featured_final_table ? <p>Featured Final Table: blinds adjust to keep average stacks at least 40 BB, seats are selected smallest-stack first, levels advance by hand count, and a tournament chess clock activates.</p> : null}
      {t.time_limit_min > 0 && <p>Time-Limited Survival: after {t.time_limit_min} minutes, players outside the top {t.survival_top_n || 9} are eliminated and their bounties roll into the prize pool.</p>}
      <p>{t.chip_economy ? 'Buy-ins and prizes use Cash Chips scoped to this organizer. Tournament stack chips are not a wallet balance.' : targetStack !== null ? 'The buy-in comes from your Play Money wallet. Chips at the table are tournament stack chips, not wallet funds, and qualifying awards a ticket rather than Play Money. Play Money has no cash value.' : 'Play money only: buy-ins and prizes are play chips with no cash value.'}</p>
    </div>
  );
}

export function SatellitesPanel({ t, all, onOpen }: { t: any; all: readonly any[]; onOpen: (s: any) => void }) {
  const name = String(t.name || '').toLowerCase();
  const boundFeeders = all.filter((s) => s.mode === 'SATELLITE' && s.id !== t.id && s.target_tournament_id === t.id);
  const legacyFeeders = all.filter((s) => s.mode === 'SATELLITE' && s.id !== t.id && !s.target_tournament_id && s.ticket && name.includes(String(s.ticket).toLowerCase()));
  const feeders = [...boundFeeders, ...legacyFeeders].filter(s => !laterEdition(s, t));
  if (t.mode === 'SATELLITE') {
    const targetStack = playTargetStack(t);
    const target = t.target_tournament_id ? all.find((s) => s.id === t.target_tournament_id) : null;
    const ticketLabel = formatSatelliteTicket(t.ticket, target?.name);
    if (laterEdition(t, target)) return <p className="tl-empty">{ticketLabel} · For a later edition. The listed target starts before this satellite can award a seat.</p>;
    return (
      <div className="tl-empty">
        <p>{targetStack !== null ? `Reach ${targetStack.toLocaleString(appLocale())} tournament chips to earn a ${ticketLabel}.` : `Satellite prize: ${ticketLabel}.`}</p>
        {target ? <button type="button" className="tl-go" onClick={() => onOpen(target)}>Open target: {playName(target.name)}</button> : t.target_tournament_id && !String(t.target_tournament_id).startsWith('target_stack:') ? <a className="tl-go" href={'#/tournaments?id=' + encodeURIComponent(t.target_tournament_id)}>Open target tournament</a> : <p>No target tournament is linked yet.</p>}
      </div>
    );
  }
  if (!feeders.length) return <p className="tl-empty">No satellites feed into this tournament.</p>;
  return (
    <ul className="tl-list">
      {feeders.map((s) => (
        <li key={s.id}><button type="button" onClick={() => onOpen(s)}><b>{playName(s.name)}</b><span>{timeOf(s.start_at)} · {s.buyin + s.fee ? (s.chip_economy ? cashChips(s.buyin + s.fee) : tournamentMoney(s, s.buyin + s.fee)) : 'Free'}</span></button></li>
      ))}
    </ul>
  );
}

export function PropBetPanel({ registered, startsAt, onCreate }: { registered: boolean; startsAt: number; onCreate: () => void }) {
  const tooLate = startsAt - Date.now() < 3 * 60_000;
  return (
    <div className="tl-prop">
      <p><b>Last Longer</b> — bet other players in this tournament that you will outlast them. The player who busts last takes the pot.</p>
      {!registered && <p className="tl-note">Register first to create a Last Longer for this tournament.</p>}
      {registered && tooLate && <p className="tl-note">Last Longer bets close 3 minutes before the start.</p>}
      <button type="button" className="tl-go" disabled={!registered || tooLate} onClick={onCreate}>Create Last Longer</button>
    </div>
  );
}
