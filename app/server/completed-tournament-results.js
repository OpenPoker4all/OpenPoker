const finishPlace = (row) => {
  if (row.kind === 'tourney_win') return 1;
  const match = String(row.memo || '').match(/finished (\d+)(?:st|nd|rd|th)$/);
  return match ? Number(match[1]) : null;
};

const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;

export function completedTargetStackResults(db, tournament, ticketReference) {
  const field = Number(tournament?.entrants);
  if (!tournament?.id || !Number.isSafeInteger(field) || field < 1) return null;
  const hands = db.prepare('SELECT id,players,meta FROM hands WHERE tournament_id=? ORDER BY id').all(tournament.id);
  // A ticket outlives the hand archive. Only name proven qualifiers for this edition.
  if (!hands.length && ticketReference) {
    const awards = db.prepare(`SELECT x.user_id,u.nick FROM transactions x JOIN users u ON u.id=x.user_id
      WHERE x.tournament_id=? AND x.kind='satellite_win' AND x.currency='TICKET'
        AND x.amount=1 AND x.reference=? ORDER BY x.rowid`).all(tournament.id, ticketReference);
    if (!awards.length) return null;
    return awards.map(row => ({ id:row.user_id, nick:row.nick, rank:null, finish:'Qualified',
      ticket:'Satellite ticket', stack:0, table:null, isBot:false, finished:true, payout:0 }));
  }
  const players = new Map(), qualifiers = new Set(), busts = [];
  for (const hand of hands) {
    let seats, meta;
    try { seats = JSON.parse(hand.players || '[]'); meta = JSON.parse(hand.meta || '{}'); } catch { return null; }
    if (!Array.isArray(seats)) return null;
    // A seat that sat the hand out has not joined the field: one never dealt a hand gets its entry back.
    for (const player of seats) if (player.inHand !== false) players.set(player.id, player.nick);
    for (const id of meta.qualification?.awards || []) qualifiers.add(id);
    const simultaneous = [];
    for (const player of seats) {
      const start = Number(player.stack) + Number(player.totalBet) - Number(player.win);
      if (player.stack === 0 && start > 0 && !busts.some(row => row.id === player.id))
        simultaneous.push({ id: player.id, startStack: start, seat: player.seat });
    }
    if (simultaneous.length > 1) {
      const size = Number(meta.tableSeats) || Math.max(...seats.map(player => Number(player.seat))) + 1;
      if (!Number.isInteger(meta.button) || !Number.isInteger(size) || size < 2 || simultaneous.some(row => !Number.isInteger(row.seat))) return null;
      for (const row of simultaneous) Object.assign(row, {
        seatOrder: ((row.seat - meta.button - 1) % size + size) % size, flightIndex: 1,
      });
      simultaneous.sort(compareBustOrder);
    }
    busts.push(...simultaneous);
  }
  if (players.size !== field || !qualifiers.size) return null;
  const rows = [...qualifiers].map(id => ({ id, rank: null, finish: 'Qualified', ticket: 'Satellite ticket' }));
  busts.filter(row => !qualifiers.has(row.id)).forEach((row, index) => {
    const rank = field - index;
    rows.push({ id: row.id, rank, finish: ordinal(rank) });
  });
  rows.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const known = new Set(rows.map(row => row.id));
  for (const id of players.keys()) if (!known.has(id)) rows.push({ id, rank: null, finish: 'Not qualified' });
  return rows.map(row => ({ ...row, nick: players.get(row.id), stack: 0, table: null, isBot: false, finished: true, payout: 0 }));
}

// A retired room has no standings. Rebuild them only from the persisted award
// receipts that wrote the actual place; a partial ledger must stay unranked.
export function completedTournamentResults(db, tournament) {
  const field = Number(tournament?.entrants);
  if (!tournament?.id || !Number.isSafeInteger(field) || field < 1) return null;
  if (tournament.mode === 'SATELLITE' && /^target_stack:\d+$/.test(String(tournament.ticket || ''))) return null;
  // The registration ledger is reset on reopen. A prior run cannot supply a missing place.
  // Some single-seat results predate entry identifiers. Accept only a complete,
  // unkeyed field with no evidence of a newer registration cycle.
  const legacy = tournament.mode === 'SATELLITE' && !tournament.award_run
    && !db.prepare('SELECT 1 FROM tourney_award_entries WHERE tournament_id=? LIMIT 1').get(tournament.id);
  const currentEntry = tournament.mode === 'SATELLITE' && !legacy
    ? 'JOIN tourney_award_entries a ON a.tournament_id=x.tournament_id AND a.user_id=x.user_id AND a.entry_id=x.session_id'
    : '';
  const rows = db.prepare(`SELECT x.user_id,x.kind,x.amount,x.memo,x.session_id,u.nick
    FROM transactions x JOIN users u ON u.id=x.user_id ${currentEntry}
    WHERE x.tournament_id=? AND x.kind IN ('tourney_win','tourney_payout')
    ORDER BY x.rowid DESC`).all(tournament.id);
  // Recurring and reopened events reuse their id, so older runs' receipts stay in the
  // ledger. Read newest first and stop once the current run has every place.
  // Multi-seat satellites persist one win per qualifier. Keep tied finishers unranked
  // and preserve the actual places (including any cash remainder) below the seats.
  if (tournament.mode === 'SATELLITE') {
    if (rows.length !== field) return null;
    const winners = rows.filter(r => r.kind === 'tourney_win');
    if (legacy && (winners.length !== 1 || rows.some(r => r.session_id != null))) return null;
    if (winners.length > 1) {
      if (new Set(rows.map(r=>r.user_id)).size !== field) return null;
      const others = rows.filter(r => r.kind !== 'tourney_win').sort((a,b)=>finishPlace(a)-finishPlace(b));
      if (others.some((r,i)=>finishPlace(r)!==winners.length+i+1)) return null;
      return [...winners.reverse(), ...others].map(r=>({
        id:r.user_id, nick:r.nick, stack:0, table:null, isBot:false, finished:true, payout:r.amount,
        ...(r.kind === 'tourney_win' ? { rank:null, finish:'Qualified', ticket:tournament.ticket || 'Satellite ticket',
          targetTournamentId:tournament.target_tournament_id } : {rank:finishPlace(r)}),
      }));
    }
  }
  const places = new Map();
  for (const row of rows) {
    const rank = finishPlace(row);
    if (!Number.isSafeInteger(rank) || rank < 1 || rank > field || places.has(rank)) return null;
    places.set(rank, row);
    if (places.size === field) break;
  }
  if (places.size !== field) return null;
  // The head price is not the amount earned. Scope credits to this run of a recurring event.
  const bounties = ['BOUNTY', 'MYSTERY'].includes(tournament.mode) && !tournament.chip_economy
    ? completedBounties(db, tournament) : null;
  return Array.from({ length: field }, (_, index) => {
    const rank = index + 1, row = places.get(rank);
    return {
      id: row.user_id, nick: row.nick, rank, stack: 0, table: null, isBot: false,
      ...(bounties && { bounty: bounties.get(row.user_id) ?? 0 }),
      finished: true, payout: Math.max(0, Number(row.amount) || 0),
      ...(rank === 1 && tournament.mode === 'SATELLITE' && (tournament.ticket || tournament.target_tournament_id) ? {
        ticket: tournament.ticket || 'Satellite ticket',
        ...(tournament.target_tournament_id ? { targetTournamentId: tournament.target_tournament_id } : {}),
      } : {}),
    };
  });
}
import { compareBustOrder } from './tournament-room.js';


// A reopened tournament can retain both its id and its scheduled start.
// Funded bounties prefix the run stamp, while PKO receipts append a run key.
export function completedBounties(db, t) {
  const stamp = t.award_run ? `${t.start_at}#${t.award_run}` : t.start_at;
  const funded = `bounty:${t.id}@${stamp}:`;
  if (t.mode === 'MYSTERY') {
    const suffix = ':' + (t.payout_curve === 'gg' ? stamp : t.award_run);
    const rows = db.prepare(`SELECT user_id, SUM(amount) AS earned FROM transactions
      WHERE tournament_id=? AND kind='mystery_bounty' AND
        (reference=? OR instr(reference,?)=1 OR CASE WHEN ? THEN substr(reference,-length(?))=?
          ELSE ? IS NULL OR datetime(created_at)>=datetime(?) END)
      GROUP BY user_id`).all(t.id, `mystery-remainder:${t.id}:${stamp}`, funded,
        t.payout_curve === 'gg' || t.award_run ? 1 : 0, suffix, suffix, t.start_at ?? null, t.start_at ?? null);
    return new Map(rows.map(row => [row.user_id, row.earned]));
  }
  const suffix = ':' + (t.payout_curve === 'gg' ? stamp : t.award_run);
  const rows = db.prepare(`SELECT user_id, SUM(amount) AS earned FROM transactions
    WHERE tournament_id=? AND kind IN ('bounty','pko_winner_bounty')
      AND (?=0 OR currency='PLAY')
      AND CASE WHEN ? THEN instr(reference,?)=1 OR substr(reference,-length(?))=?
      ELSE ? IS NULL OR datetime(created_at)>=datetime(?) END
    GROUP BY user_id`).all(t.id, t.ruleset === 'play_holdem_pko' ? 1 : 0, t.payout_curve === 'gg' || t.award_run ? 1 : 0, funded, suffix, suffix, t.start_at ?? null, t.start_at ?? null);
  return new Map(rows.map(row => [row.user_id, row.earned]));
}
