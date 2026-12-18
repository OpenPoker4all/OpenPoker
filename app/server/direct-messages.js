// SPDX-License-Identifier: AGPL-3.0-only
// Messages: the conversation list and one conversation, read a page at a time so nothing is out of reach.

export const DM_THREAD_LIMIT = 200;
export const DM_INBOX_LIMIT = 100;

const BETWEEN = '((m.from_id = ? AND m.to_id = ?) OR (m.from_id = ? AND m.to_id = ?))';

/**
 * One page of the conversation between `me` and `peer`, oldest first: the newest `limit` messages,
 * or the `limit` messages before message `before`. hasEarlier says whether older messages remain.
 * Only the messages returned are marked read, so a message the reader has not been shown stays unread.
 */
export function readDirectThread(db, me, peer, { before = null, limit = DM_THREAD_LIMIT } = {}) {
  const upTo = before ?? Number.MAX_SAFE_INTEGER;
  const newestFirst = db.prepare(`SELECT m.*, uf.nick AS from_nick FROM direct_messages m JOIN users uf ON uf.id = m.from_id
    WHERE ${BETWEEN} AND m.id < ? ORDER BY m.id DESC LIMIT ?`).all(me, peer, peer, me, upTo, limit);
  const messages = [...newestFirst].reverse();
  if (messages.length === 0) return { messages, hasEarlier: false };
  const oldest = messages[0].id;
  const newest = messages.at(-1).id;
  db.prepare("UPDATE direct_messages SET read_at = datetime('now') WHERE from_id = ? AND to_id = ? AND read_at IS NULL AND id BETWEEN ? AND ?")
    .run(peer, me, oldest, newest);
  const earlier = db.prepare(`SELECT 1 AS found FROM direct_messages m WHERE ${BETWEEN} AND m.id < ? LIMIT 1`).get(me, peer, peer, me, oldest);
  return { messages, hasEarlier: Boolean(earlier) };
}

/**
 * The conversation list: one row per person, newest conversation first, with its last message and every
 * unread message counted, however old.
 */
export function listDirectThreads(db, me, limit = DM_INBOX_LIMIT) {
  return db.prepare(`SELECT t.peer AS peer_id, u.nick, m.body AS last, m.created_at AS at, t.unread
    FROM (
      SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS peer, MAX(id) AS last_id,
        SUM(CASE WHEN to_id = ? AND read_at IS NULL THEN 1 ELSE 0 END) AS unread
      FROM direct_messages WHERE from_id = ? OR to_id = ? GROUP BY peer
    ) t
    JOIN direct_messages m ON m.id = t.last_id
    JOIN users u ON u.id = t.peer
    ORDER BY t.last_id DESC LIMIT ?`).all(me, me, me, me, limit);
}

/** The `before` query value: absent is the newest page; anything but a positive whole number is refused. */
export function parseBeforeParam(value) {
  if (value === null || value === undefined) return { before: null };
  const before = Number(value);
  return Number.isSafeInteger(before) && before > 0 ? { before } : { error: 'before must be a message id' };
}
