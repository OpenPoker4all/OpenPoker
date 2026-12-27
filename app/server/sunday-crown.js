// SPDX-License-Identifier: AGPL-3.0-only
import { membershipSource } from './owner-waiver.js';
import { randomUUID } from 'node:crypto';

const bucharest = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Bucharest', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', hourCycle:'h23',
});
function localParts(ms) {
  return Object.fromEntries(bucharest.formatToParts(ms).map(({type,value}) => [type,value]));
}

// Calendar dates, not seven elapsed 24-hour days. At 20:00 the DST transition is over.
export function nextSundayCrown(first, now) {
  const initial = Date.parse(first + 'T00:00:00Z');
  if (!Number.isFinite(initial) || new Date(initial).getUTCDay() !== 0 ||
      new Date(initial).toISOString().slice(0,10) !== first) throw new Error('Expected a Sunday (YYYY-MM-DD)');
  const {year,month,day} = localParts(now);
  const date = new Date(Math.max(initial, Date.UTC(+year, +month-1, +day)));
  date.setUTCDate(date.getUTCDate() + (7-date.getUTCDay())%7);
  for (;;) {
    const noon = date.getTime() + 12*3600000;
    const start = noon + (20-Number(localParts(noon).hour))*3600000;
    if (start > now) return new Date(start).toISOString();
    date.setUTCDate(date.getUTCDate()+7);
  }
}

export function initSundayCrown(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sunday_crown_series (
    owner_id INTEGER PRIMARY KEY REFERENCES users(id), first_sunday TEXT NOT NULL,
    last_start TEXT, enabled INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sunday_crown_events (
    tournament_id TEXT PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
    owner_id INTEGER NOT NULL REFERENCES sunday_crown_series(owner_id),
    start_at TEXT NOT NULL, UNIQUE(owner_id,start_at)
  );
  CREATE TABLE IF NOT EXISTS sunday_crown_places (
    tournament_id TEXT NOT NULL REFERENCES sunday_crown_events(tournament_id) ON DELETE CASCADE,
    place INTEGER NOT NULL CHECK(place BETWEEN 1 AND 10), user_id INTEGER NOT NULL,
    PRIMARY KEY(tournament_id,place)
  );
  CREATE TABLE IF NOT EXISTS sunday_crown_titles (
    owner_id INTEGER NOT NULL, start_at TEXT NOT NULL, user_id INTEGER NOT NULL,
    PRIMARY KEY(owner_id,start_at)
  );
  CREATE INDEX IF NOT EXISTS crown_winners ON sunday_crown_titles(user_id,start_at);
  CREATE VIEW IF NOT EXISTS sunday_crown_verified AS
    SELECT e.owner_id,e.start_at,p.user_id,t.id FROM sunday_crown_events e
    JOIN tournaments t ON t.id=e.tournament_id AND t.owner_id=e.owner_id
    JOIN sunday_crown_places p ON p.tournament_id=t.id AND p.place=1
    WHERE t.status='completed' AND t.private=1 AND t.play_money=1
      AND t.chip_economy=0 AND t.buyin=0 AND t.fee=0;
  CREATE TRIGGER IF NOT EXISTS award_sunday_crown AFTER UPDATE OF status ON tournaments
    WHEN NEW.status='completed' AND NEW.private=1 AND NEW.play_money=1
    BEGIN
      INSERT INTO sunday_crown_titles SELECT owner_id,start_at,user_id FROM sunday_crown_verified
        WHERE id=NEW.id ON CONFLICT(owner_id,start_at) DO NOTHING;
    END;
  INSERT INTO sunday_crown_titles SELECT owner_id,start_at,user_id FROM sunday_crown_verified
    WHERE 1 ON CONFLICT(owner_id,start_at) DO NOTHING;`);
}

// Titles outlive tournament cleanup. Resolve display names at read time.
export function crownChampions(db, owner) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='sunday_crown_titles'").get()) return null;
  const titles = db.prepare(`SELECT c.start_at AS start,
    CASE WHEN u.deleted_at IS NULL AND u.banned=0 THEN u.nick ELSE 'Player' END AS nick
    FROM sunday_crown_titles c LEFT JOIN users u ON u.id=c.user_id
    WHERE c.owner_id=? ORDER BY c.start_at DESC`).all(owner);
  return titles.length || db.prepare('SELECT 1 FROM sunday_crown_series WHERE owner_id=? AND enabled=1').get(owner)
    ? titles : null;
}

export function crownWins(db, id) {
  return db.prepare('SELECT count(*) AS wins FROM sunday_crown_titles WHERE user_id=?').get(id).wins;
}

// Operator opt-in. No series is seeded by deployment.
export function enableSundayCrown(db, ownerId, firstSunday, now = Date.now()) {
  nextSundayCrown(firstSunday, now);
  if (!db.prepare('SELECT 1 FROM organizer_club_slugs WHERE owner_id=?').get(ownerId))
    throw new Error('Club not found');
  db.prepare('INSERT INTO sunday_crown_series(owner_id,first_sunday) VALUES(?,?) ON CONFLICT(owner_id) DO NOTHING')
    .run(ownerId,firstSunday);
  const row = db.prepare('SELECT * FROM sunday_crown_series WHERE owner_id=?').get(ownerId);
  if (!row.enabled || row.first_sunday !== firstSunday) throw new Error('Different or disabled series already exists');
  publishSundayCrowns(db, now);
}

// Keep one upcoming edition per Club. last_start survives an owner cancellation.
export function publishSundayCrowns(db, now = Date.now()) {
  const stamp = new Date(now).toISOString();
  const due = db.prepare(`SELECT s.* FROM sunday_crown_series s JOIN users u ON u.id=s.owner_id
    JOIN ${membershipSource(db)} m ON m.user_id=s.owner_id AND m.role='organizer'
    WHERE s.enabled=1 AND u.banned=0 AND u.deleted_at IS NULL AND m.active=1
    AND julianday(m.expires_at)>julianday(?) AND (s.last_start IS NULL OR s.last_start<=?)`).all(stamp,stamp);
  for (const {owner_id:owner,first_sunday:first} of due) {
    const start = nextSundayCrown(first, now);
    db.exec('BEGIN IMMEDIATE');
    try {
      const claimed = db.prepare(`UPDATE sunday_crown_series SET last_start=? WHERE owner_id=? AND enabled=1
        AND (last_start IS NULL OR last_start<=?) AND
        (SELECT COUNT(*) FROM tournaments WHERE owner_id=? AND private=1 AND status NOT IN ('completed','cancelled'))<8`)
        .run(start,owner,stamp,owner);
      if (claimed.changes) {
        const id = 'home-t-' + owner + '-' + randomUUID();
        db.prepare(`INSERT INTO tournaments
          (id,owner_id,name,game,format,mode,play_money,private,enabled,chip_economy,buyin,fee,gtd,
           starting_stack,blind_speed,late_reg,table_size,max_players,start_at,status)
          VALUES (?,?,'Sunday Crown','holdem','NLH','STANDARD',1,1,1,0,0,0,0,10000,8,0,9,100,?,'registering')`)
          .run(id,owner,start);
        db.prepare('INSERT INTO sunday_crown_events VALUES(?,?,?)').run(id,owner,start);
        db.prepare('INSERT INTO tournament_invites(tournament_id,token) VALUES(?,?)').run(id,randomUUID());
        db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)')
          .run('system','publish_sunday_crown',JSON.stringify({owner,id,start}));
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
}

export function publicSundayCrowns(db, owner) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sunday_crown_events'").get()) return [];
  // Only these explicitly published freerolls distribute a Club invitation.
  return db.prepare(`SELECT t.id,t.name,t.mode,t.buyin,t.fee,t.starting_stack,t.status,t.start_at,t.entrants,
    t.play_money,i.token AS clubInvite FROM sunday_crown_events e
    JOIN tournaments t ON t.id=e.tournament_id AND t.owner_id=e.owner_id
    JOIN tournament_invites i ON i.tournament_id=t.id
    WHERE e.owner_id=? AND t.enabled=1 AND t.private=1 AND t.play_money=1 AND t.chip_economy=0
    AND t.buyin=0 AND t.fee=0 AND t.status IN ('registering','running')`).all(owner);
}

// Open editions come first, so finals in progress cannot fill the list and hide them.
const NETWORK_CROWN_LIMIT = 5;
// A final still marked running this long after its start is stuck, not live.
const NETWORK_CROWN_RUNNING_DAYS = 0.5;
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

// The network lobby shows the same published freerolls that each active Club website
// already distributes, so a player can find Sunday Crown without knowing the Club first.
export function upcomingSundayCrowns(db, now = Date.now()) {
  if (!['sunday_crown_events', 'organizer_club_slugs', 'organizer_billing_memberships'].every((t) => hasTable(db, t))) return [];
  const profiles = hasTable(db, 'organizer_club_profiles');
  const stamp = new Date(now).toISOString();
  const rows = db.prepare(`SELECT t.id,t.name,t.status,t.start_at,t.entrants,t.max_players,i.token AS clubInvite,
      e.owner_id,u.nick,sl.slug${profiles ? ',cp.name AS club_name' : ''}
    FROM sunday_crown_events e
    JOIN sunday_crown_series s ON s.owner_id=e.owner_id AND s.enabled=1
    JOIN tournaments t ON t.id=e.tournament_id AND t.owner_id=e.owner_id
    JOIN tournament_invites i ON i.tournament_id=t.id
    JOIN users u ON u.id=e.owner_id AND u.banned=0 AND u.deleted_at IS NULL
    JOIN ${membershipSource(db)} m ON m.user_id=e.owner_id AND m.role='organizer' AND m.active=1
      AND julianday(m.expires_at)>julianday(?)
    JOIN organizer_club_slugs sl ON sl.owner_id=e.owner_id
    ${profiles ? 'LEFT JOIN organizer_club_profiles cp ON cp.owner_id=e.owner_id' : ''}
    WHERE t.enabled=1 AND t.private=1 AND t.play_money=1 AND t.chip_economy=0 AND t.buyin=0 AND t.fee=0
      AND ((t.status='registering' AND julianday(t.start_at)>julianday(?))
        OR (t.status='running' AND julianday(t.start_at)>julianday(?)-?))
    ORDER BY t.status='registering' DESC, t.start_at ASC LIMIT ?`).all(stamp, stamp, stamp, NETWORK_CROWN_RUNNING_DAYS, NETWORK_CROWN_LIMIT);
  return rows.map((row) => ({
    id: row.id, name: row.name, status: row.status, startAt: row.start_at,
    entrants: Number(row.entrants) || 0, maxPlayers: Number(row.max_players) || 100, clubInvite: row.clubInvite,
    club: { ownerId: row.owner_id, ownerNick: row.nick, slug: row.slug, name: row.club_name || `${row.nick} Club` },
  }));
}

// Called at the managed room's final hand. Only scheduled editions can publish results.
export function recordCrownPlaces(db, id, winner, finished) {
  if (!db.prepare('SELECT 1 FROM sunday_crown_events WHERE tournament_id=?').get(id)) return;
  const rows = [{id:winner, place:1}, ...finished.filter(p => p.place >= 2 && p.place <= 10)];
  const values = rows.map(() => '(?,?,?)').join(',');
  db.prepare('INSERT INTO sunday_crown_places(tournament_id,place,user_id) VALUES ' + values +
    ' ON CONFLICT(tournament_id,place) DO NOTHING').run(...rows.flatMap(p => [id,p.place,p.id]));
}

export function crownLeaderboard(db, owner) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sunday_crown_places'").get()) return null;
  const event = db.prepare(`SELECT e.tournament_id,e.start_at FROM sunday_crown_events e
    JOIN tournaments t ON t.id=e.tournament_id AND t.owner_id=e.owner_id
    WHERE e.owner_id=? AND t.status='completed' AND t.play_money=1 AND t.private=1
    AND t.chip_economy=0 AND t.buyin=0 AND t.fee=0
    AND EXISTS (SELECT 1 FROM sunday_crown_places p WHERE p.tournament_id=e.tournament_id)
    ORDER BY e.start_at DESC LIMIT 1`).get(owner);
  if (!event) return null;
  const places = db.prepare(`SELECT p.place, CASE WHEN u.deleted_at IS NULL AND u.banned=0
    THEN u.nick ELSE 'Player' END AS nick FROM sunday_crown_places p
    LEFT JOIN users u ON u.id=p.user_id WHERE p.tournament_id=? ORDER BY p.place LIMIT 10`).all(event.tournament_id);
  return places.length ? {start:event.start_at, places} : null;
}

// Resolve the current nickname and Club name, just like the Hall of Champions.
// The title itself survives deletion of the tournament and its invitation.
export function crownCertificates(db, userId, edition = null) {
  return db.prepare(`SELECT t.start_at AS start, w.nick,
    COALESCE(NULLIF(p.name,''),o.nick || ' Club','OpenPlayers') AS club
    FROM sunday_crown_titles t JOIN users w ON w.id=t.user_id
    LEFT JOIN organizer_club_profiles p ON p.owner_id=t.owner_id
    LEFT JOIN users o ON o.id=t.owner_id
    WHERE t.user_id=? AND w.deleted_at IS NULL AND w.banned=0
      AND (? IS NULL OR (t.owner_id=? AND t.start_at=?))
    ORDER BY t.start_at DESC,t.owner_id`).all(userId,edition?.owner_id ?? null,edition?.owner_id ?? null,edition?.start_at ?? null);
}
