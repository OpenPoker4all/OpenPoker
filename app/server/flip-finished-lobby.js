export function flipFinishedLobby(db,id,isBot){
  const players=db.prepare(`SELECT DISTINCT u.id,u.nick,u.country FROM flip_play_entries e JOIN users u ON u.id=e.user_id
    WHERE e.tournament_id=? AND e.status IN ('paid','consumed') ORDER BY u.nick,u.id`).all(id);
  const receipts=db.prepare(`SELECT user_id,kind,amount,memo FROM transactions WHERE tournament_id=? AND currency='PLAY'
    AND amount>0 AND kind IN ('tourney_win','tourney_payout','tourney_deal')`).all(id);
  const map=new Map(players.map(p=>[p.id,{...p,rank:null,finished:true,payout:0,table:null,stack:0,isBot:isBot(p.id)}]));
  for(const r of receipts){
    const p=map.get(r.user_id);if(!p)continue;
    p.payout+=r.amount;
    if(r.kind==='tourney_win')p.rank=1;
    else if(r.kind==='tourney_payout'){const m=/finished (\d+)(?:st|nd|rd|th)$/.exec(r.memo);if(m)p.rank=Number(m[1]);}
  }
  const exits=db.prepare(`SELECT json_extract(p.value,'$.id') uid, json_extract(h.meta,'$.flight') flight,h.hand_no hand
    FROM hands h,json_each(h.players) p WHERE h.tournament_id=? AND h.table_id LIKE 'flip:%'
    AND json_extract(p.value,'$.inHand')=1 AND json_extract(p.value,'$.stack')=0
    ORDER BY flight,h.hand_no`).all(id);
  for(const {uid,flight,hand} of exits){
    const player=map.get(uid);
    if(player && !player.payout && Number.isInteger(flight) && flight>=1 && flight<=8)
      (player.flightExits??=[]).push({flight,hand});
  }
  return [...map.values()].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity));
}
