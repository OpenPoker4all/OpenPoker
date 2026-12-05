/** Live-only contract for the fixed Play Money Mystery Battle event.
 *
 * This is intentionally separate from the audit fixture and generic MYSTERY
 * bounty tables. The scheduler may discover the event by id, while the room
 * and index hooks use these values to keep Rush/shootout/final semantics local.
 */
export const MYSTERY_BATTLE_RULES = Object.freeze({
  idPrefix: 'play_mystery_battle',
  entrants: 18,
  rushSeats: 5,
  finalSeats: 9,
  deadlineMs: 10 * 60 * 1000,
  topEight: 8,
  places: 3,
  prizePool: 900,
  bountyPool: 756,
});
export const MYSTERY_BATTLE_ENVELOPES = Object.freeze([100, 100, 100, 100, 100, 100, 78, 78]);

export function isMysteryBattle(t = {}) {
  return !!t && !t.chip_economy && (t.ruleset==='play_mystery_battle'||t.mysteryBattle===true);
}

function rankedPlayers(players) {
  return (players || []).slice().sort((a, b) => Number(a.rank ?? a.place ?? Infinity) - Number(b.rank ?? b.place ?? Infinity));
}

export function mysteryBattleStage({ players = [], startedAt = Date.now(), now = Date.now() } = {}) {
  if (players.length <= MYSTERY_BATTLE_RULES.finalSeats) return 'final';
  if (now - Number(startedAt) >= MYSTERY_BATTLE_RULES.deadlineMs) return 'shootout';
  return 'rush';
}

export function mysteryBattleProtectedIds(players) {
  return rankedPlayers(players).slice(0, MYSTERY_BATTLE_RULES.topEight).map(p => p.id);
}

export function mysteryBattleDescriptor(t = {}) {
  const start = Date.parse(t.start_at || '') || Date.now();
  return {
    seats: MYSTERY_BATTLE_RULES.rushSeats,
    finalTableSeats: MYSTERY_BATTLE_RULES.finalSeats,
    registrationClosesAt: start,
    mysteryBattle: true,
    mysteryBattleStage: 'rush',
    mysteryBattleStartedAt: start,
    // Bounties are deliberately disabled until the final table hook enables them.
    bounty: 0,
    mystery: false,
    mode: 'STANDARD',
    prizePool: MYSTERY_BATTLE_RULES.prizePool,
    entrants: MYSTERY_BATTLE_RULES.entrants,
  };
}

export function mysteryBattleBountyActive(table) {
  return !!table?.tournament?.mysteryBattle && table.tournament.mysteryBattleStage === 'final';
}

export function mysteryBattlePayouts() {
  return [{ place: 1, amount: 400 }, { place: 2, amount: 300 }, { place: 3, amount: 200 }];
}

export function tagMysteryBattleHand(hand, table) {
  if (!table?.tournament?.mysteryBattle) return hand;
  return { ...hand, meta: { ...(hand.meta || {}), mysteryBattle: {
    tournamentId: table.cfg.tournamentId, stage: table.tournament.mysteryBattleStage || 'rush',
  } } };
}

// Notifications use committed PLAY receipts, not the engine's one-chip knockout marker.
export function settledBattleBounty(award,receipts){
 const paid=new Map(receipts.map(r=>[r.user_id,r.amount]));
 if(paid.size!==award.shares.length||receipts.length!==paid.size)throw Error('Bounty receipt recipients do not match');
 const shares=award.shares.map(s=>{
  const amount=paid.get(s.winnerId);
  if(!Number.isSafeInteger(amount)||amount<0)throw Error('Missing whole-chip bounty receipt');
  return {...s,amount};
 });
 return {amount:shares.reduce((n,s)=>n+s.amount,0),shares,mystery:true,playChips:true};
}
