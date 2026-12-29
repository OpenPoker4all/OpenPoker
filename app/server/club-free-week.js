// SPDX-License-Identifier: AGPL-3.0-only
// A Club owner can let new members in free for a week. The week is kept beside the member rows, not in
// them: a paid entry, a refund and the owner's answers go on working exactly as they do without it.
const DAY = 86_400_000;
export const CLUB_FREE_WEEK_DAYS = 7;

function fail(message, status, code) {
  throw Object.assign(new Error(message), { status, code });
}

export function ensureClubFreeWeeks(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_club_free_week_offers (
      owner_id INTEGER PRIMARY KEY REFERENCES users(id), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizer_club_free_weeks (
      organizer_id INTEGER NOT NULL REFERENCES users(id), user_id INTEGER NOT NULL REFERENCES users(id),
      started_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY(organizer_id,user_id)
    );
    CREATE TRIGGER IF NOT EXISTS organizer_club_free_weeks_no_update BEFORE UPDATE ON organizer_club_free_weeks BEGIN SELECT RAISE(ABORT,'immutable club free week'); END;
  `);
}

/** SQL that is true while a free week runs. Leaving, or an answer of no from the owner, ends it early. */
const runningSql = (organizer, user, at) => `EXISTS (SELECT 1 FROM organizer_club_free_weeks w WHERE w.organizer_id=${organizer} AND w.user_id=${user} AND w.expires_at>${at}
  AND NOT EXISTS (SELECT 1 FROM organizer_club_members x WHERE x.organizer_id=w.organizer_id AND x.user_id=w.user_id AND x.status IN ('removed','rejected')))`;

/** SQL that is true for an approved member and during a free week. Arguments are SQL expressions, never values; `at` is the time now. */
export const clubAccessSql = (organizer, user, at = '?') => `(EXISTS (SELECT 1 FROM organizer_club_members a WHERE a.organizer_id=${organizer} AND a.user_id=${user} AND a.status='approved')
  OR ${runningSql(organizer, user, at)})`;

export function createClubFreeWeeks({ db, now = Date.now }) {
  ensureClubFreeWeeks(db);
  const stamp = () => new Date(now()).toISOString();
  const offered = (ownerId) => db.prepare('SELECT enabled FROM organizer_club_free_week_offers WHERE owner_id=?').get(ownerId)?.enabled === 1;
  const setOffered = (ownerId, enabled) => {
    if (typeof enabled !== 'boolean') fail('Choose whether new members get a free week.', 400, 'free_week_invalid');
    db.prepare(`INSERT INTO organizer_club_free_week_offers VALUES(?,?,?)
      ON CONFLICT(owner_id) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at`).run(ownerId, Number(enabled), stamp());
  };
  const hasAccess = (organizerId, userId) => db.prepare(`SELECT ${clubAccessSql('?1', '?2', '?3')} ok`).get(organizerId, userId, stamp()).ok === 1;
  const row = (organizerId, userId) => db.prepare('SELECT expires_at FROM organizer_club_free_weeks WHERE organizer_id=? AND user_id=?').get(organizerId, userId);
  const memberRow = (organizerId, userId) => db.prepare('SELECT status,created_at,updated_at FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(organizerId, userId);
  const memberStatus = (organizerId, userId) => memberRow(organizerId, userId)?.status;
  /**
   * Only someone who has never belonged to this Club is new. A first request still waiting is not a membership.
   * Asking again after leaving or a refusal reuses the row and keeps its created_at, so those times differ.
   * One millisecond apart is still a first request: an upgrade moves waiting requests on by that much.
   */
  const isNew = (organizerId, userId) => {
    const member = memberRow(organizerId, userId);
    return !row(organizerId, userId) && (!member || (member.status === 'pending' && Date.parse(member.updated_at) - Date.parse(member.created_at) <= 1));
  };

  /** What this player sees: whether they can start the week, or when theirs ends. */
  function view(organizerId, userId, entryFeeCents) {
    const week = row(organizerId, userId), status = memberStatus(organizerId, userId);
    const active = !!week && week.expires_at > stamp() && !['approved', 'removed', 'rejected'].includes(status);
    return {
      available: entryFeeCents > 0 && offered(organizerId) && isNew(organizerId, userId),
      active, used: !!week, expiresAt: week?.expires_at ?? null,
    };
  }
  /** The caller has checked that the Club and the player are active, and that the player is not the owner. */
  function start(organizerId, userId, entryFeeCents) {
    if (!(entryFeeCents > 0) || !offered(organizerId)) fail('This club has no free week.', 409, 'free_week_unavailable');
    if (row(organizerId, userId)) fail('Your free week in this club has already been used.', 409, 'free_week_used');
    if (!isNew(organizerId, userId)) fail('The free week is for new members of this club.', 409, 'free_week_new_members');
    db.prepare('INSERT INTO organizer_club_free_weeks VALUES(?,?,?,?)')
      .run(organizerId, userId, stamp(), new Date(now() + CLUB_FREE_WEEK_DAYS * DAY).toISOString());
    return view(organizerId, userId, entryFeeCents);
  }
  return { offered, setOffered, hasAccess, view, start };
}
