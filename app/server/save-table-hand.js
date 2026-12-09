export function saveTableHand(db,h) {
  db.prepare(`INSERT INTO hands (hand_id,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,hero_cards,actions,meta)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    h.handId || null, h.tournamentId ?? null, h.handNo, h.tableId, h.tableName, h.game, JSON.stringify(h.players),
    h.board.join(' '), h.pot, JSON.stringify(h.result), h.heroCards || '', JSON.stringify(h.actions || []),
    JSON.stringify(h.meta || {})
  );
}
