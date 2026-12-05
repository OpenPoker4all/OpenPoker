import {movePlayBalance} from './play-wallet.js';
// Amounts use whole wallet chips. The reference entry maps to 494 + 500 + 86 chips.
export const isShortDeckBounty = t => t?.ruleset === 'play_short_deck_pko' && !t.chip_economy;
export const registrationEnd = t => t.registration_closed_at || (Date.parse(t.start_at) + t.late_reg * 60000);
export const protectedPlaces = n => [10,100,500,1000,2000,3000,4000,6000,8000,10000].filter(k => n >= k).length;

export function installPlayBounty(db) {
  if (!db.prepare('PRAGMA table_info(tournaments)').all().some(c => c.name === 'ruleset'))
    db.exec("ALTER TABLE tournaments ADD COLUMN ruleset TEXT NOT NULL DEFAULT ''");
  for (const col of ['registration_closed_at','play_money']) {
    if (!db.prepare('PRAGMA table_info(tournaments)').all().some(c => c.name === col))
      db.exec(`ALTER TABLE tournaments ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS play_pko_entries (
    tournament_id TEXT NOT NULL, user_id INTEGER NOT NULL, entries INTEGER NOT NULL,
    early INTEGER NOT NULL, PRIMARY KEY(tournament_id,user_id))`);
  db.prepare(`INSERT OR IGNORE INTO tournaments(id,name,game,format,mode,ruleset,buyin,fee,bounty,gtd,start_at,late_reg,max_players,play_money)
    VALUES ('play-short-deck-bounty','Short Deck Bounty · Play Money','shortdeck','Short Deck','BOUNTY','play_short_deck_pko',994,86,500,80000,?,100,144,1)`)
    .run(new Date(Date.now()+3600000).toISOString());
}

export function entry(db,t,id) {
  return db.prepare('SELECT * FROM play_pko_entries WHERE tournament_id=? AND user_id=?').get(t.id,id);
}
export function entryCounts(db,t) {
  return db.prepare('SELECT COUNT(*) uniquePlayers, COALESCE(SUM(entries-1),0) reentries FROM play_pko_entries WHERE tournament_id=?').get(t.id);
}
export function playPool(t) { return Math.max(t.gtd,t.entrants*(t.buyin-t.bounty)); }

// Ledger operations participate in the surrounding SQLite transaction.
function movePlay(db,t,id,kind,amount,reference) {
  if (!amount) return;
  const balanceAfter = movePlayBalance(db,id,amount);
  db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
    VALUES (?,?,'PLAY',?,?,?,?,?)`).run(id,kind,amount,balanceAfter,t.name,reference,t.id);
}
export function changeEntry(db,t,id,{cancel=false,now=Date.now()}={}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id);
    if (!isShortDeckBounty(t) || !t.enabled || !['registering','running'].includes(t.status)) throw Error('Registration closed');
    const active=db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id,id);
    if (cancel) {
      if (!active || t.status !== 'registering') throw Error('Cannot unregister');
      movePlay(db,t,id,'tourney_refund',t.buyin+t.fee,null);
      db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id,id);
      db.prepare('DELETE FROM play_pko_entries WHERE tournament_id=? AND user_id=?').run(t.id,id);
      db.prepare('UPDATE tournaments SET entrants=entrants-1 WHERE id=?').run(t.id);
    } else {
      if (active) throw Error('Already registered');
      if (now >= registrationEnd(t)) throw Error('Late registration closed');
      const field=db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(t.id).n;
      if (field >= t.max_players) throw Error('Tournament is full');
      movePlay(db,t,id,'tourney_buyin',-(t.buyin+t.fee),null);
      db.prepare('INSERT INTO tourney_regs(tournament_id,user_id) VALUES (?,?)').run(t.id,id);
      db.prepare(`INSERT INTO play_pko_entries VALUES (?,?,1,?) ON CONFLICT(tournament_id,user_id)
        DO UPDATE SET entries=entries+1`).run(t.id,id,Number(t.status==='registering' && now<Date.parse(t.start_at)));
      db.prepare('UPDATE tournaments SET entrants=entrants+1 WHERE id=?').run(t.id);
    }
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function bubbleRefund(t,record,place,paid,now=Date.now()) {
  if (!record?.early || now<registrationEnd(t) || place<=paid || place>paid+protectedPlaces(t.entrants)) return 0;
  return t.buyin+t.fee;
}
