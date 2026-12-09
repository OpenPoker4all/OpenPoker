import { compareBustOrder } from './tournament-room.js';

// A completed Go field can be ranked after its live room has been retired.
export function finishedGoPlayers(hands, field, { skipped = false, event } = {}) {
  if (!Number.isInteger(field) || field < 1 || !hands.length) return null;
  if (skipped && (field !== 9 || new Set(hands.map(h => h.table_id)).size !== 1)) return null;
  const players = new Map(), busts = new Map();
  for (const hand of hands) {
    const meta = typeof hand.meta === 'string' ? JSON.parse(hand.meta) : hand.meta;
    const seats = typeof hand.players === 'string' ? JSON.parse(hand.players) : hand.players;
    if (!Array.isArray(seats) || !meta) return null;
    for (const p of seats) {
      players.set(p.id, p);
      const startStack = p.stack + p.totalBet - p.win;
      if (p.stack !== 0 || startStack <= 0) continue;
      const group = skipped ? hand.id : meta.goBustGroup;
      const size = skipped ? 9 : meta.tableSeats;
      if (!Number.isInteger(group) || !Number.isInteger(size) || size < 2
        || !Number.isInteger(meta.button) || !Number.isInteger(p.seat) || busts.has(p.id)) return null;
      const prefix = 'tourney-' + event;
      const suffix = hand.table_id.slice(prefix.length);
      if (!event || !hand.table_id.startsWith(prefix) || (suffix && !/^-\d+$/.test(suffix))) return null;
      const flightIndex = suffix ? Number(suffix.slice(1)) + 1 : 1;
      busts.set(p.id, { id: p.id, group, startStack, flightIndex,
        seatOrder: ((p.seat - meta.button - 1) % size + size) % size });
    }
  }
  const survivors = [...players.values()].filter(p => p.stack > 0);
  if (players.size !== field || survivors.length !== 1 || busts.size !== field - 1) return null;
  const ordered = [...busts.values()].sort((a, b) => b.group - a.group || compareBustOrder(b, a));
  return [survivors[0].id, ...ordered.map(p => p.id)]
    .map((id, i) => ({ id, nick: players.get(id).nick, rank: i + 1 }));
}

export function completedGoResults(db, event, field, { skipped = false } = {}) {
  const hands = db.prepare("SELECT id,table_id,players,meta FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%' ORDER BY id").all(event);
  let ranked = finishedGoPlayers(hands, field, { event, skipped });
  if (!ranked && field===1 && !hands.length) {
    const winners=db.prepare(`SELECT DISTINCT p.user_id AS id,u.nick
      FROM (SELECT session FROM flip_event_tables WHERE event=? UNION SELECT session FROM flip_event_flights WHERE event=?) f
      JOIN flip_players p ON p.session_id=f.session JOIN users u ON u.id=p.user_id WHERE p.state='qualified'`).all(event,event);
    if(winners.length===1)ranked=[{...winners[0],rank:1}];
  }
  if (!ranked) return null;
  const credits = new Map(db.prepare(`SELECT user_id,SUM(amount) AS payout FROM transactions
    WHERE tournament_id=? AND currency='PLAY' AND amount>0
      AND kind IN ('tourney_win','tourney_payout','tourney_deal') GROUP BY user_id`).all(event).map(r => [r.user_id,r.payout]));
  return ranked.map(p => ({ ...p, stack:0, table:null, isBot:false, finished:true, payout:credits.get(p.id) || 0 }));
}

// Older Go hands may lack a posted ladder. Only use fully reconciled, ranked receipts.
export function settledGoLadder(db,event,pool){
  const rows=db.prepare("SELECT user_id,kind,amount,memo FROM transactions WHERE tournament_id=? AND currency='PLAY' AND amount>0 AND kind IN ('tourney_win','tourney_payout','tourney_deal')").all(event);
  const players=new Map();
  for(const r of rows){
    const p=players.get(r.user_id)??{place:null,amount:0};
    const place=r.kind==='tourney_win'?1:r.kind==='tourney_payout'?Number(/finished (\d+)(?:st|nd|rd|th)$/.exec(r.memo)?.[1]):null;
    if(place!==null){if(!Number.isSafeInteger(place)||place<1||(p.place!==null&&p.place!==place))return null;p.place=place;}
    p.amount+=r.amount;players.set(r.user_id,p);
  }
  const ladder=[...players.values()].sort((a,b)=>a.place-b.place);
  return ladder.length && ladder.every((p,i)=>p.place===i+1) && ladder.reduce((n,p)=>n+p.amount,0)===pool ? ladder : null;
}

// A flight finish is not a Go finish. Only assign a place when the entire
// flight was heads-up; two players at one table of a larger flight isn't proof.
export function withFlipFlightFinishes(db,event,finalists){
  const seats=db.prepare(`SELECT f.flight,f.session,p.user_id id,p.state,u.nick FROM
    (SELECT flight,session FROM flip_event_tables WHERE event=? UNION
     SELECT flight,session FROM flip_event_flights WHERE event=?) f
    JOIN flip_players p ON p.session_id=f.session JOIN users u ON u.id=p.user_id
    ORDER BY f.flight,p.user_id`).all(event,event);
  // Match a recorded bust to its table, keeping repeat entries in separate flights.
  const exitHands=new Map(db.prepare(`SELECT h.table_id, h.hand_no, json_extract(p.value,'$.id') uid
    FROM hands h,json_each(h.players) p WHERE h.tournament_id=? AND h.table_id LIKE 'flip:%'
    AND json_extract(p.value,'$.inHand')=1 AND json_extract(p.value,'$.stack')=0`).all(event)
    .map(h=>[h.table_id+':'+h.uid,h.hand_no]));
  const fields=Map.groupBy(seats,p=>p.flight);
  const byPlayer=new Map(), finalIds=new Set(finalists.map(p=>p.id));
  for(const [flight,field] of fields){
    const headsUp=field.length===2 && field.some(p=>p.state==='qualified');
    for(const p of field){
      if(finalIds.has(p.id)||p.state!=='eliminated')continue;
      if(!byPlayer.has(p.id))byPlayer.set(p.id,{id:p.id,nick:p.nick,labels:[]});
      const hand=exitHands.get('flip:'+p.session+':'+p.id);
      byPlayer.get(p.id).labels.push('Flight '+String.fromCharCode(64+flight)+(hand?', hand '+hand:'')+(headsUp?' · 2nd of 2':''));
    }
  }
  return [...finalists,...[...byPlayer.values()].map(({id,nick,labels})=>({
    id,nick,rank:null,finish:labels.join('; ')+' · Did not qualify',finished:true,stack:0,table:null,payout:0,
  }))];
}
