// One standing per paid player, even when the same player books multiple flights.
export function flipRunningLobby(db,event,isBot){
 const rows=db.prepare(`WITH bookings AS (
   SELECT user_id,flight,count(*)*1000 chips FROM flip_play_entries
   WHERE tournament_id=? AND status IN ('paid','consumed') GROUP BY user_id,flight
 ), sessions AS (
   SELECT flight,session FROM flip_event_tables WHERE event=?
   UNION SELECT flight,session FROM flip_event_flights WHERE event=?
 ), played AS (
   SELECT s.flight,p.user_id,p.state,p.stack FROM sessions s JOIN flip_players p ON p.session_id=s.session
 )
 SELECT b.user_id id,u.nick,u.country,sum(coalesce(p.stack,b.chips)) stack,
   CASE WHEN max(p.state='active') THEN 'Playing'
        WHEN count(p.state)<count(*) THEN 'Registered'
        WHEN max(p.state='qualified') THEN 'Qualified' ELSE 'Eliminated' END flipStatus
 FROM bookings b JOIN users u ON u.id=b.user_id
 LEFT JOIN played p ON p.user_id=b.user_id AND p.flight=b.flight
 GROUP BY b.user_id ORDER BY stack DESC,b.user_id`).all(event,event,event);
 return rows.map(p=>({...p,rank:null,table:null,isBot:isBot(p.id)}));
}
