// SPDX-License-Identifier: AGPL-3.0-only
import { refusePaidClubEntry } from './club-payment-switches.js';
import { membershipSource } from './owner-waiver.js';
const DAY = 86_400_000;
import { validClubEntryFee } from './club-entry-price.js';
import { createTenantSubdomains } from './tenant-subdomains.js';
import { ensureOrganizerBadge } from './organizer-chip-badges.js';
import { clubAccessSql, createClubFreeWeeks } from './club-free-week.js';
const NON_GUEST = `(length(login)<>18 OR substr(login,1,6)<>'guest_' OR substr(login,15,1)<>'-' OR lower(substr(login,7,8) || substr(login,16,3)) NOT GLOB '${'[0-9a-f]'.repeat(11)}')`;

const NOTICE_DAYS = 14;
// The feed marks at most 50 keys read in one request: Club answers stay well inside that.
const NOTICE_LIMIT = 20;
const outcomeNotice = ({ key, organizerId, status, updatedAt, name }) => ({
  key, kind: 'club', icon: status === 'approved' ? '✅' : '✉️',
  title: status === 'approved' ? `You are now a member of ${name}` : `${name} declined your request to join`,
  body: status === 'approved' ? 'Open the Club to see its tables.' : 'You can ask again after 24 hours.',
  link: `/organizers?club=${organizerId}`, created_at: updatedAt,
});

function fail(message, status = 400, code = 'organizer_club_invalid') {
  throw Object.assign(new Error(message), { status, code });
}
function id(value, name = 'userId') {
  if (!Number.isSafeInteger(value) || value < 1) fail(`Invalid ${name}.`);
  return value;
}
function text(value, name, max, { optional = false } = {}) {
  if (typeof value !== 'string') fail(`${name} must be text.`);
  const clean = value.trim();
  if ((!optional && !clean) || clean.length > max) fail(`${name} must contain ${optional ? `0–${max}` : `1–${max}`} characters.`);
  if (/[<>]/.test(clean)) fail(`${name} cannot contain HTML.`);
  return clean;
}

/** While `paidEntry` is off every Club is free to join. The fee its owner saved is kept for when it is on again. */
export function createOrganizerClubs({ db, paidEntry = true, permitsVerifiedEntry = () => false, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_club_profiles (
      owner_id INTEGER PRIMARY KEY REFERENCES users(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      entry_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(entry_fee_cents BETWEEN 0 AND 100000),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizer_club_members (
      organizer_id INTEGER NOT NULL REFERENCES users(id), user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','removed')), message TEXT NOT NULL DEFAULT '' CHECK(length(message)<=500),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(organizer_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS organizer_club_votes (
      organizer_id INTEGER NOT NULL, user_id INTEGER NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
      PRIMARY KEY(organizer_id,user_id), FOREIGN KEY(organizer_id,user_id) REFERENCES organizer_club_members(organizer_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS organizer_club_chip_settings (
      owner_id INTEGER PRIMARY KEY REFERENCES users(id),
      chip_unit TEXT NOT NULL DEFAULT 'PTS',
      chip_unit_note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS organizer_club_members_status ON organizer_club_members(organizer_id,status,updated_at);
    CREATE TABLE IF NOT EXISTS organizer_club_member_clock (id INTEGER PRIMARY KEY CHECK(id=1), last TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_club_request_times (
      organizer_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at TEXT NOT NULL, issued INTEGER NOT NULL, PRIMARY KEY(organizer_id,user_id)
    );
    CREATE TRIGGER IF NOT EXISTS organizer_club_request_time_kept AFTER INSERT ON organizer_club_members WHEN NEW.status='pending'
    BEGIN INSERT INTO organizer_club_request_times VALUES(NEW.organizer_id,NEW.user_id,NEW.updated_at,0)
      ON CONFLICT(organizer_id,user_id) DO UPDATE SET at=MAX(at,excluded.at),issued=0; END;
    CREATE TRIGGER IF NOT EXISTS organizer_club_request_time_kept_again AFTER UPDATE ON organizer_club_members WHEN NEW.status='pending'
    BEGIN INSERT INTO organizer_club_request_times VALUES(NEW.organizer_id,NEW.user_id,NEW.updated_at,0)
      ON CONFLICT(organizer_id,user_id) DO UPDATE SET at=MAX(at,excluded.at),issued=0; END;
    CREATE INDEX IF NOT EXISTS organizer_club_hands_activity ON hands(table_id,created_at);
    CREATE INDEX IF NOT EXISTS organizer_club_tables_owner ON tables(owner_id,private,play_money);
    CREATE INDEX IF NOT EXISTS organizer_club_tournaments_owner ON tournaments(owner_id,private,play_money,status,start_at);
    CREATE INDEX IF NOT EXISTS organizer_club_chip_activity ON organizer_chip_journals(organizer_id,kind,created_at);
  `);
  // The database keeps two things for each player and Club, whichever build writes the row as a request: the
  // latest time any of that player's requests has carried, and whether the request now waiting carries a time this
  // service gave it. The triggers above keep the first and clear the second; only this service sets the second
  // again, after its own write.
  const issued = (organizerId, userId, at) => db.prepare(`INSERT INTO organizer_club_request_times VALUES(?,?,?,1)
    ON CONFLICT(organizer_id,user_id) DO UPDATE SET at=MAX(at,excluded.at),issued=1`).run(organizerId, userId, at);
  // A waiting request without the note was written by another build on this database: the one that ran before
  // these notes were kept, or the build before this one after a rollback. That build times a request by the clock
  // alone, so the time can be one an earlier request of the same player carried, which an owner's page may still
  // hold. Each such request takes the instant after its own time and after the latest time kept for that player,
  // which covers the requests that build wrote and withdrew as well. No page that holds an earlier time answers it.
  for (const row of db.prepare(`SELECT m.organizer_id,m.user_id,m.updated_at,t.at FROM organizer_club_members m
      LEFT JOIN organizer_club_request_times t ON t.organizer_id=m.organizer_id AND t.user_id=m.user_id
      WHERE m.status='pending' AND COALESCE(t.issued,0)=0 ORDER BY m.updated_at,m.organizer_id,m.user_id`).all()) {
    const latest = Date.parse([row.updated_at, row.at].filter(Boolean).sort().at(-1));
    if (!Number.isFinite(latest)) continue;
    const at = new Date(latest + 1).toISOString();
    db.prepare('UPDATE organizer_club_members SET updated_at=? WHERE organizer_id=? AND user_id=?').run(at, row.organizer_id, row.user_id);
    issued(row.organizer_id, row.user_id, at);
  }
  // The times given out are kept from here on. A database that had member rows before they were kept starts
  // from the latest time on those rows, so none of theirs is given again; a later time already kept stays.
  // The latest request time kept for any player counts too: it holds a request another build wrote, even one
  // whose row has since been deleted, so the next request this service times is later than that one as well.
  db.exec(`INSERT INTO organizer_club_member_clock SELECT 1, latest FROM (SELECT MAX(latest) AS latest FROM
      (SELECT MAX(updated_at) AS latest FROM organizer_club_members UNION ALL SELECT MAX(at) FROM organizer_club_request_times))
    WHERE latest IS NOT NULL ON CONFLICT(id) DO UPDATE SET last=MAX(last, excluded.last)`);
  const tenants = createTenantSubdomains({ db, now });
  const freeWeeks = createClubFreeWeeks({ db, now });
  const stamp = () => new Date(now()).toISOString();
  /**
   * The time for a row that becomes a join request: later than every time given to a request before, and than `prior`.
   * A join request is known by its time. The last one given out is kept in the database, so a withdrawal, a row
   * removed outright, a restart or a clock set back cannot bring a request's time back for another request.
   * These times can run ahead of the clock, so nothing else takes one. An answer, a paid approval and a removal are
   * timed by the clock: the notices and the wait to apply again are counted from them.
   */
  const requestStamp = (prior) => {
    const last = db.prepare('SELECT last FROM organizer_club_member_clock WHERE id=1').get()?.last;
    const floor = [last, prior].filter(Boolean).sort().at(-1);
    const ts = stamp();
    const next = floor && ts <= floor ? new Date(Date.parse(floor) + 1).toISOString() : ts;
    db.prepare('INSERT INTO organizer_club_member_clock VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last=excluded.last').run(next);
    return next;
  };
  const cutoff = () => new Date(now() - 30 * DAY).toISOString();
  const activeUser = (userId) => db.prepare(`SELECT id,nick,avatar,country FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL AND ${NON_GUEST}`).get(id(userId));
  const activeOrganizer = (ownerId) => {
    const user = activeUser(ownerId);
    const membership = user && db.prepare(`SELECT 1 FROM ${membershipSource(db)} WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)`).get(ownerId, stamp());
    if (!membership) fail('Active organizer membership required.', 403, 'organizer_inactive');
    return user;
  };
  const profileRow = (ownerId) => db.prepare('SELECT * FROM organizer_club_profiles WHERE owner_id=?').get(ownerId);
  const chargedFee = (profile) => paidEntry ? profile?.entry_fee_cents ?? 0 : 0;
  const chipUnitRow = (ownerId) => db.prepare('SELECT chip_unit,chip_unit_note FROM organizer_club_chip_settings WHERE owner_id=?').get(ownerId);
  const publicInfo = (ownerId) => {
    const user = activeOrganizer(ownerId), profile = profileRow(ownerId), chipSettings = chipUnitRow(ownerId);
    const memberCount = db.prepare(`SELECT COUNT(*) n FROM organizer_club_members m JOIN users u ON u.id=m.user_id
      WHERE m.organizer_id=? AND m.status='approved' AND m.user_id<>? AND u.banned=0 AND u.deleted_at IS NULL AND ${NON_GUEST.replaceAll('login', 'u.login')}`).get(ownerId, ownerId).n;
    const { hands30d, tables30d } = db.prepare(`SELECT COUNT(*) hands30d, COUNT(DISTINCT t.id) tables30d FROM hands h JOIN tables t ON t.id=h.table_id
      WHERE t.owner_id=? AND t.private=1 AND COALESCE(t.play_money,0)=0 AND julianday(h.created_at)>=julianday(?) AND julianday(h.created_at)<=julianday(?)`).get(ownerId, cutoff(), stamp());
    const tourneys = db.prepare(`SELECT COUNT(*) events, COALESCE(SUM(entrants),0) entrants,COALESCE(MAX(entrants),0) maximum FROM tournaments
      WHERE owner_id=? AND private=1 AND COALESCE(play_money,0)=0 AND status='completed' AND entrants>0 AND julianday(start_at)>=julianday(?) AND julianday(start_at)<=julianday(?)`).get(ownerId, cutoff(), stamp());
    const journal = db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind IN ('rake','spin_rake','event_fee') THEN amount ELSE 0 END),0) rake,
      COUNT(CASE WHEN kind='spin_rake' THEN 1 END) spins, COUNT(CASE WHEN kind='club_entry_bonus' THEN 1 END) entries
      FROM organizer_chip_journals WHERE organizer_id=? AND julianday(created_at) BETWEEN julianday(?) AND julianday(?)`).get(ownerId, cutoff(), stamp());
    const rake30d = journal.rake;
    const pluginsUsed = [tables30d, tourneys.events, journal.spins, journal.entries].filter(n => n > 0).length;
    const breakdown = { acceptedMembers: memberCount, tables30d, hands30d, tournaments30d: tourneys.events, pluginsUsed, tournamentEntrants30d: tourneys.entrants, maxTournamentEntrants: tourneys.maximum, cashChipRake30d: rake30d };
    const reputation = db.prepare(`SELECT COUNT(*) votes, ROUND(AVG(v.stars),2) stars FROM organizer_club_votes v
      JOIN organizer_club_members m USING(organizer_id,user_id) JOIN users u ON u.id=v.user_id
      WHERE v.organizer_id=? AND m.status='approved' AND u.banned=0 AND u.deleted_at IS NULL`).get(ownerId);
    const score = (reputation.stars || 0) + 1 + memberCount + 10 * pluginsUsed + 5 * tables30d + 5 * tourneys.events + hands30d / 100 + tourneys.entrants + tourneys.maximum + rake30d / 1000;
    const clubName = profile?.name || `${user.nick} Club`;
    const slug = tenants.ensureClubSlug(ownerId, clubName);
    const casinoUrl = slug ? `https://${slug}.${tenants.baseDomain}` : '';
    const previewPath = slug ? `/c/${slug}` : '';
    const badge = ensureOrganizerBadge(db, ownerId, clubName);
    return { ownerId, membershipActive: true, nick: user.nick, avatar: user.avatar || '', country: user.country || '', name: clubName, slug, casinoUrl, previewPath, description: profile?.description || '', entryFeeCents: chargedFee(profile), paidEntryEnabled: paidEntry, ...(!paidEntry && permitsVerifiedEntry(ownerId) ? { optionalVerificationEnabled: true } : {}), freeWeekOffered: freeWeeks.offered(ownerId) && chargedFee(profile) > 0, chipUnit: chipSettings?.chip_unit || 'PTS', chipUnitNote: chipSettings?.chip_unit_note || '', badge, memberCount, hands30d, tournamentEntrants30d: tourneys.entrants, maxTournamentEntrants: tourneys.maximum, cashChipRake30d: rake30d, score, reputation, pluginsUsed, breakdown };
  };
  function directory({ limit = 20, offset = 0, search = '', rank = true } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination.');
    search = typeof search === 'string' ? search.trim().toLowerCase().slice(0, 100) : '';
    let rows = db.prepare(`SELECT m.user_id owner_id FROM ${membershipSource(db)} m JOIN users u ON u.id=m.user_id
      WHERE m.role='organizer' AND m.active=1 AND julianday(m.expires_at)>julianday(?) AND u.banned=0 AND u.deleted_at IS NULL AND ${NON_GUEST.replaceAll('login', 'u.login')}`).all(stamp()).map((row) => publicInfo(row.owner_id));
    if (search) rows = rows.filter((row) => `${row.nick} ${row.name} ${row.description} ${row.country}`.toLowerCase().includes(search));
    rows.sort((a, b) => (rank ? Number(b.pluginsUsed > 0) - Number(a.pluginsUsed > 0) || b.score - a.score : 0) || a.ownerId - b.ownerId);
    return { clubs: rows.slice(offset, offset + limit), total: rows.length, limit, offset };
  }
  function profile(ownerId, viewerId) {
    const club = publicInfo(id(ownerId, 'ownerId'));
    const membershipStatus = viewerId == null || viewerId === ownerId ? null : db.prepare('SELECT status FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(ownerId, id(viewerId))?.status || null;
    if (viewerId === ownerId) return { ...club, membershipStatus, freeWeekEnabled: freeWeeks.offered(ownerId) };
    return { ...club, membershipStatus, ...(viewerId == null ? {} : { freeWeek: freeWeeks.view(ownerId, viewerId, club.entryFeeCents) }) };
  }
  function updateProfile({ ownerId, actorId, name, description = '', entryFeeCents, freeWeekEnabled }) {
    ownerId = id(ownerId, 'ownerId'); actorId = id(actorId, 'actorId');
    if (actorId !== ownerId) fail('Only the club owner can update this profile.', 403, 'owner_required');
    activeOrganizer(ownerId); name = text(name, 'name', 120); description = text(description, 'description', 1000, { optional: true });
    // A save that leaves the fee out keeps the saved one: only a Club with no profile yet starts free.
    const savedFee = profileRow(ownerId)?.entry_fee_cents ?? 0;
    if (entryFeeCents === undefined) entryFeeCents = savedFee;
    if (!validClubEntryFee(entryFeeCents)) fail('Set a free entry or use $0.25 increments up to $1000.');
    // While paid entry is off the form shows every Club as free, so its $0 must not erase the saved fee.
    if (!paidEntry && entryFeeCents === 0) entryFeeCents = savedFee;
    if (!paidEntry && entryFeeCents !== savedFee) refusePaidClubEntry();
    // A save that leaves the free week out keeps the saved choice, like the fee. Checked first, so a bad value saves nothing.
    if (freeWeekEnabled !== undefined) freeWeeks.setOffered(ownerId, freeWeekEnabled);
    const ts = stamp();
    db.prepare(`INSERT INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(owner_id) DO UPDATE SET name=excluded.name,description=excluded.description,entry_fee_cents=excluded.entry_fee_cents,updated_at=excluded.updated_at`).run(ownerId, name, description, entryFeeCents, ts, ts);
    return profile(ownerId, ownerId);
  }
  function requestJoin({ organizerId, userId, message = '' }) {
    organizerId = id(organizerId, 'organizerId'); userId = id(userId); activeOrganizer(organizerId); activeUser(userId) || fail('Active user required.', 403, 'user_inactive');
    if (organizerId === userId) fail('Owners already have club access.', 409, 'owner_member');
    const club = publicInfo(organizerId); if (club.entryFeeCents > 0) fail('Payment is required to join this club.', 402, 'payment_required');
    message = text(message, 'message', 500, { optional: true }); const old = db.prepare('SELECT * FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(organizerId, userId);
    if (old?.status === 'pending' || old?.status === 'approved') return { status: old.status };
    if (old?.status === 'rejected' && now() - Date.parse(old.updated_at) < DAY) fail('Wait 24 hours before applying again.', 429, 'join_cooldown');
    const ts = requestStamp(old?.updated_at); db.prepare(`INSERT INTO organizer_club_members VALUES(?,?,'pending',?,?,?) ON CONFLICT(organizer_id,user_id) DO UPDATE SET status='pending',message=excluded.message,updated_at=excluded.updated_at`).run(organizerId, userId, message, ts, ts);
    issued(organizerId, userId, ts);
    return { status: 'pending' };
  }
  function respond({ organizerId, actorId, userId, decision, reviewedAt }) {
    organizerId = id(organizerId, 'organizerId'); if (id(actorId, 'actorId') !== organizerId) fail('Only the club owner can respond.', 403, 'owner_required'); activeOrganizer(organizerId); userId = id(userId);
    if (!['approve', 'reject'].includes(decision)) fail('Decision must be approve or reject.');
    const club = publicInfo(organizerId); if (decision === 'approve' && club.entryFeeCents > 0) fail('Paid membership requires settled payment.', 402, 'payment_required');
    const row = db.prepare('SELECT status,updated_at FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(organizerId, userId);
    if (decision === 'approve' && row?.status === 'approved') return { status: 'approved' };
    if (!row || row.status !== 'pending') fail('A pending request is required.', 409, 'request_not_pending');
    // The owner answers the request they read. One withdrawn and sent again is a new request, with its own
    // message: an answer to the old one must not approve it or start its cooldown.
    if (reviewedAt != null && String(reviewedAt) !== row.updated_at) fail('This request has changed since you opened it. Read it again before you answer.', 409, 'request_changed');
    const status = decision === 'approve' ? 'approved' : 'rejected'; db.prepare('UPDATE organizer_club_members SET status=?,updated_at=? WHERE organizer_id=? AND user_id=?').run(status, stamp(), organizerId, userId); return { status };
  }
  /** `at` is the payment's own time, so a refund can tell which payment started this access. */
  function approvePaid({ organizerId, userId, at = null }) {
    organizerId = id(organizerId, 'organizerId'); userId = id(userId); activeOrganizer(organizerId); activeUser(userId) || fail('Active user required.', 403, 'user_inactive');
    if (organizerId === userId) return { status: 'owner' }; const ts = at || stamp();
    db.prepare(`INSERT INTO organizer_club_members VALUES(?,?,'approved','',?,?) ON CONFLICT(organizer_id,user_id) DO UPDATE SET status='approved',updated_at=excluded.updated_at WHERE organizer_club_members.status<>'approved'`).run(organizerId, userId, ts, ts); return { status: 'approved' };
  }
  function leave({ organizerId, userId }) {
    organizerId = id(organizerId, 'organizerId'); userId = id(userId); if (organizerId === userId) fail('Club owners cannot leave their own club.', 409, 'owner_member');
    const row = db.prepare('SELECT status FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(organizerId, userId);
    if (!row && freeWeeks.hasAccess(organizerId, userId)) {
      const ts = stamp();
      db.prepare("INSERT INTO organizer_club_members VALUES(?,?,'removed','',?,?)").run(organizerId, userId, ts, ts);
      return { status: 'removed' };
    }
    if (!row || !['pending','approved'].includes(row.status)) return { status: row?.status || null };
    db.prepare("UPDATE organizer_club_members SET status='removed',updated_at=? WHERE organizer_id=? AND user_id=?").run(stamp(), organizerId, userId); return { status: 'removed' };
  }
  function members({ organizerId, actorId, limit = 50, offset = 0 }) {
    organizerId = id(organizerId, 'organizerId'); if (id(actorId, 'actorId') !== organizerId) fail('Only the club owner can list members.', 403, 'owner_required'); activeOrganizer(organizerId);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination.');
    // Requests still waiting come first, so the owner sees them however many members the Club has.
    return db.prepare(`SELECT m.user_id userId,u.nick,u.avatar,u.country,m.status,m.message,m.created_at createdAt,m.updated_at updatedAt
      FROM organizer_club_members m JOIN users u ON u.id=m.user_id WHERE m.organizer_id=? ORDER BY (m.status='pending') DESC,m.updated_at DESC,m.user_id LIMIT ? OFFSET ?`).all(organizerId, limit, offset);
  }
  /** How many requests wait for the owner. Counted on its own: the member list is one page of the Club. */
  function pendingCount({ organizerId, actorId }) {
    organizerId = id(organizerId, 'organizerId'); if (id(actorId, 'actorId') !== organizerId) fail('Only the club owner can list members.', 403, 'owner_required'); activeOrganizer(organizerId);
    return db.prepare("SELECT COUNT(*) n FROM organizer_club_members WHERE organizer_id=? AND status='pending'").get(organizerId).n;
  }
  function canEnter(organizerId, userId) {
    try { activeOrganizer(id(organizerId, 'organizerId')); activeUser(id(userId)) || fail('inactive'); } catch { return false; }
    return organizerId === userId || freeWeeks.hasAccess(organizerId, userId);
  }
  function startFreeWeek({ organizerId, userId }) {
    organizerId = id(organizerId, 'organizerId'); userId = id(userId); activeOrganizer(organizerId); activeUser(userId) || fail('Active user required.', 403, 'user_inactive');
    if (organizerId === userId) fail('Owners already have club access.', 409, 'owner_member');
    return freeWeeks.start(organizerId, userId, chargedFee(profileRow(organizerId)));
  }
  function vote({organizerId,userId,stars}) {
    if (!Number.isInteger(stars) || stars<1 || stars>5) fail('Choose 1 to 5 stars.');
    const approved = db.prepare("SELECT 1 FROM organizer_club_members WHERE organizer_id=? AND user_id=? AND status='approved'").get(organizerId, userId);
    if (organizerId===userId || !approved || !canEnter(organizerId,userId)) fail('Only approved club members can vote.',403);
    db.prepare('INSERT INTO organizer_club_votes VALUES(?,?,?) ON CONFLICT(organizer_id,user_id) DO UPDATE SET stars=excluded.stars').run(organizerId,userId,stars);
    return {stars};
  }
  function setChipUnit({ ownerId, actorId, chipUnit, chipUnitNote = '' }) {
    ownerId = id(ownerId, 'ownerId'); actorId = id(actorId, 'actorId');
    if (actorId !== ownerId) fail('Only the club owner can update chip display settings.', 403, 'owner_required');
    activeOrganizer(ownerId);
    const unit = text(chipUnit, 'chipUnit', 8).toUpperCase();
    if (!/^[A-Z0-9]{1,8}$/.test(unit)) fail('Chip unit must be 1–8 letters or digits (for example PTS, EUR, USD, RON).');
    const note = text(chipUnitNote, 'chipUnitNote', 160, { optional: true });
    db.prepare(`INSERT INTO organizer_club_chip_settings(owner_id,chip_unit,chip_unit_note,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(owner_id) DO UPDATE SET chip_unit=excluded.chip_unit,chip_unit_note=excluded.chip_unit_note,updated_at=excluded.updated_at`)
      .run(ownerId, unit, note, stamp());
    return { ownerId, chipUnit: unit, chipUnitNote: note };
  }
  function signInClubs(userId) {
    return db.prepare(`SELECT s.slug, COALESCE(NULLIF(p.name,''),u.nick || ' Club') AS name
      FROM (SELECT organizer_id,user_id,updated_at FROM organizer_club_members UNION
        SELECT f.organizer_id,f.user_id,f.started_at FROM organizer_club_free_weeks f WHERE NOT EXISTS
          (SELECT 1 FROM organizer_club_members n WHERE n.organizer_id=f.organizer_id AND n.user_id=f.user_id)) m
      JOIN users u ON u.id=m.organizer_id
      JOIN ${membershipSource(db)} b ON b.user_id=u.id AND b.role='organizer'
      JOIN organizer_club_slugs s ON s.owner_id=u.id
      LEFT JOIN organizer_club_profiles p ON p.owner_id=u.id
      WHERE m.user_id=? AND ${clubAccessSql('m.organizer_id', 'm.user_id')} AND m.organizer_id<>m.user_id
        AND u.banned=0 AND u.deleted_at IS NULL AND b.active=1 AND julianday(b.expires_at)>julianday(?)
      ORDER BY m.updated_at DESC, m.organizer_id`).all(userId, stamp(), stamp());
  }
  // The notifications feed reads these, so a player hears the owner's answer without reopening the Club.
  // Answers the player has not read come first, so the limit never keeps an unseen answer behind ones already read.
  // The key is built here once: it is what the feed stores in notification_reads when the player reads the notice.
  function outcomeNotices(userId, { days = NOTICE_DAYS } = {}) {
    const since = new Date(now() - days * DAY).toISOString();
    return db.prepare(`SELECT a.key, a.organizerId, a.status, a.updatedAt, COALESCE(NULLIF(p.name,''),u.nick || ' Club') name
      FROM (SELECT m.organizer_id organizerId, m.user_id userId, m.status, m.updated_at updatedAt,
          'club:' || m.organizer_id || ':' || m.status || ':' || m.updated_at key
        FROM organizer_club_members m
        WHERE m.user_id=? AND m.organizer_id<>m.user_id AND m.status IN ('approved','rejected') AND m.updated_at>=?) a
      JOIN users u ON u.id=a.organizerId LEFT JOIN organizer_club_profiles p ON p.owner_id=a.organizerId
      LEFT JOIN notification_reads r ON r.user_id=a.userId AND r.item_key=a.key
      ORDER BY (r.item_key IS NOT NULL), a.updatedAt DESC, a.organizerId LIMIT ?`).all(id(userId), since, NOTICE_LIMIT).map(outcomeNotice);
  }
  return { startFreeWeek, signInClubs, outcomeNotices, vote, directory, profile, updateProfile, setChipUnit, requestJoin, respond, approvePaid, leave, members, pendingCount, canEnter };
}
