// A Go qualifier has exactly one bust. The hand writer and the cross-table
// ranking callback may run in either order; meet on event and player identity.
export function attachGoBustGroups(db,event,handId,players){
  const busts=players.filter(p=>p.stack===0 && p.totalBet>p.win);
  const get=db.prepare('SELECT group_no FROM go_bust_groups WHERE event=? AND player=?');
  const groups=busts.map(p=>get.get(event,p.id)?.group_no).filter(Number.isInteger);
  if(groups.length){
    if(new Set(groups).size!==1)throw Error('Conflicting groups for one Go hand');
    db.prepare("UPDATE hands SET meta=json_set(meta,'$.goBustGroup',?) WHERE tournament_id=? AND hand_id=?").run(groups[0],event,handId);
  }
}
export function saveGoBustGroup(db,event,pending,group){
  const insert=db.prepare('INSERT INTO go_bust_groups(event,player,group_no) VALUES(?,?,?) ON CONFLICT(event,player) DO NOTHING');
  const attach=db.prepare(`UPDATE hands SET meta=json_set(meta,'$.goBustGroup',?)
    WHERE id=(SELECT h.id FROM hands h,json_each(h.players) p WHERE h.tournament_id=?
      AND h.table_id LIKE 'tourney-%' AND json_extract(p.value,'$.id')=?
      AND json_extract(p.value,'$.stack')=0 AND json_extract(p.value,'$.totalBet')>json_extract(p.value,'$.win')
      ORDER BY h.id DESC LIMIT 1)`);
  for(const bust of pending){
    const written=insert.run(event,bust.id,group);
    if(!written.changes && db.prepare('SELECT group_no FROM go_bust_groups WHERE event=? AND player=?').get(event,bust.id).group_no!==group)
      throw Error('Go elimination already belongs to another group');
    attach.run(group,event,bust.id);
  }
}
