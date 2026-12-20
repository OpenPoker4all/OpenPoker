import { nextBreakWindow } from './gg-tournament-rules.js';
import { breakSchedule, breakState } from './tournament-clock.js';
import { flipFlightClosesAt, flipGoStartsAt } from './flip-flight-clock.js';

const minute = 60000;

export function issue(t, now) {
  const start = Date.parse(t.start_at);
  if (t.mode === 'SATELLITE' && !t.destination && !t.standalone) return 'Missing satellite destination';
  if (t.status === 'completed') {
    if (!t.awards) return 'Missing prize or ticket award';
    if (t.missingSeats) return 'Ticket without a usable seat record';
    if (t.mismatch) return 'Check payout total';
    return null;
  }
  if (t.status === 'registering') return now > start + 2 * minute ? 'Start overdue' : null;
  if (t.status !== 'running') return 'Unexpected tournament status';
  if (now - (t.lastHand ?? start) < 5 * minute) return null;
  if (!t.lastHand) {
    if (t.firstFlight && now < flipFlightClosesAt(t,t.firstFlight) + 5 * minute) return null;
    return 'No first hand';
  }
  // Flip flights can be 15 minutes apart. Once Go begins use the normal grace period.
  if (t.ruleset === 'play_flip_go' && now < flipGoStartsAt(t) + 5 * minute) {
    return now - t.lastHand > 18 * minute ? 'Flight overdue' : null;
  }
  const schedule = breakSchedule(t);
  const resting = time => t.payout_curve === 'gg'
    ? nextBreakWindow({...t,...schedule}, time)?.active : breakState(schedule,time).onBreak;
  if (resting(now) || resting(now - minute)) return null;
  return 'No hand for five minutes';
}

export function rotationHealth(db, now = Date.now()) {
  const events = db.prepare(`SELECT t.*, d.id destination, d.buyin seatPrice,
    (SELECT unixepoch(created_at)*1000 FROM hands WHERE tournament_id=t.id ORDER BY id DESC LIMIT 1) lastHand
    FROM play_rotation_slots s JOIN tournaments t USING(id)
    LEFT JOIN tournaments d ON d.id=t.target_tournament_id AND d.enabled=1 AND d.start_at>t.start_at
    WHERE t.play_money=1 AND t.enabled=1 AND s.id NOT LIKE 'play-rotation-cover-%'
    AND (t.status='running' OR s.start_at BETWEEN ? AND ?) ORDER BY s.start_at DESC`)
    .all(new Date(now-86400000).toISOString(),new Date(now+86400000).toISOString());
  const settlement = db.prepare(`SELECT
    count(*) FILTER(WHERE kind IN ('tourney_win','tourney_payout','tourney_deal','satellite_win') AND amount>0) awards,
    count(*) FILTER(WHERE kind='satellite_win' AND NOT EXISTS
      (SELECT 1 FROM transactions c WHERE c.user_id=x.user_id AND c.reference='satellite-cashout:'||x.reference||':ticket') AND NOT EXISTS
      (SELECT 1 FROM user_tickets y WHERE y.original_target_tournament_id=? AND y.user_id=x.user_id AND y.source_reference=x.reference)) missingSeats,
    sum(CASE WHEN kind IN ('bot_entry_grant','bubble_protection') THEN 0
      WHEN kind='ticket_redeem' AND NOT EXISTS (SELECT 1 FROM transactions r
        WHERE r.user_id=x.user_id AND r.reference='ticket:restore:'||substr(x.reference,length('ticket:redeem:')+1))
        THEN -? WHEN currency='PLAY' THEN amount
      WHEN kind='satellite_win' THEN ? WHEN kind='satellite_target_redeem' THEN -? ELSE 0 END) net
    FROM transactions x WHERE tournament_id=?`);
  const alerts = [];
  for (const t of events) {
    if (t.status === 'running' && !t.lastHand && t.ruleset === 'play_flip_go') {
      t.firstFlight = db.prepare("SELECT min(flight) first FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed')").get(t.id).first;
    }
    if (t.status === 'completed') {
      const row = settlement.get(t.destination,t.buyin+t.fee,t.seatPrice || 0,t.buyin,t.id);
      Object.assign(t,row);
      // Ocean KO uses multiplier subsidies. Target Stack qualifies on chips and may
      // retire surplus, so check seat delivery instead of imposing a cash pool.
      let overlay = 0;
      if (t.ruleset === 'play_flip_go' && t.gtd > 0) {
        const {n} = db.prepare("SELECT count(*) n FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed')").get(t.id);
        if (n) overlay = Math.max(0, t.gtd - n*t.buyin);
      }
      t.mismatch = t.bounty_variant !== 'ocean_ko' && t.ruleset !== 'play_target_satellite' && row.net + t.fee*t.entrants !== overlay;
    }
    const reason = issue(t,now);
    if (reason) alerts.push({id:t.id,name:t.name,reason});
  }
  return {checkedAt:now,checked:events.length,running:events.filter(t=>t.status==='running').length,alerts};
}
