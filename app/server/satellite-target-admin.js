// Atomic binding for managed target-stack satellites. Generic tournament edits
// intentionally remain separate so ordinary satellite policy is unchanged.
function fail(message, status = 400, code = 'satellite_target_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

export function bindManagedSatelliteTarget(db, { sourceId, targetId, actor = 'admin', now = Date.now() }) {
  if (targetId != null && typeof targetId !== 'string') fail('Target tournament ID must be a string or null.');
  const requested = String(targetId || '').trim();
  db.exec('BEGIN IMMEDIATE');
  try {
    const source = db.prepare(`SELECT t.*, s.format AS rotation_format
      FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE t.id=?`).get(sourceId);
    if (!source || !['target', 'sat_deepstack'].includes(source.rotation_format) || source.mode !== 'SATELLITE'
      || source.ruleset !== 'play_target_satellite' || !/^target_stack:\d+$/.test(String(source.ticket || '')))
      fail('Only managed target-stack satellites can be bound.', 404, 'satellite_target_not_managed');
    if (source.status !== 'registering') fail('Satellite target is locked after registration starts.', 409, 'satellite_target_locked');
    if (Number(source.entrants) !== 0 || db.prepare("SELECT 1 FROM tourney_regs WHERE tournament_id=? LIMIT 1").get(sourceId)
      || db.prepare("SELECT 1 FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL LIMIT 1").get(sourceId)
      || db.prepare("SELECT 1 FROM transactions WHERE tournament_id=? AND kind='tourney_buyin' LIMIT 1").get(sourceId))
      fail('Satellite target is locked once it has bookings or entries.', 409, 'satellite_target_booked');
    if (!Number.isFinite(Date.parse(source.start_at)) || Date.parse(source.start_at) <= now) fail('Satellite must start in the future.', 409, 'satellite_target_started');
    if (requested === source.target_tournament_id) {
      db.exec('COMMIT');
      return { id: source.id, target_tournament_id: source.target_tournament_id };
    }
    if (requested) {
      if (requested === source.id) fail('Target tournament cannot be the satellite itself.');
      const target = db.prepare(`SELECT * FROM tournaments WHERE id=?`).get(requested);
      if (!target || !target.enabled || !target.play_money || target.chip_economy || target.private || target.ruleset
        || target.mode === 'SATELLITE' || target.status !== 'registering'
        || !Number.isFinite(Date.parse(target.start_at)) || Date.parse(target.start_at) <= now
        || Date.parse(target.start_at) <= Date.parse(source.start_at))
        fail('Choose an enabled future standard Play Money target that starts after the satellite.');
    }
    db.prepare('UPDATE tournaments SET target_tournament_id=? WHERE id=?').run(requested || null, source.id);
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)')
      .run(actor, 'bind_satellite_target', JSON.stringify({ source_tournament_id: source.id, target_tournament_id: requested || null }));
    db.exec('COMMIT');
    return { id: source.id, target_tournament_id: requested || null };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

