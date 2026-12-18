// SPDX-License-Identifier: AGPL-3.0-only
// A conversation in Messages: the newest messages between two players, read in order.

export const DM_THREAD_LIMIT = 200;

/**
 * The newest `limit` messages between `me` and `peer`, oldest first.
 * Only the messages returned are marked read, so a message the reader is not shown stays unread.
 */
export function readDirectThread(db, me, peer, limit = DM_THREAD_LIMIT) {
  const newestFirst = db.prepare(`SELECT m.*, uf.nick AS from_nick FROM direct_messages m JOIN users uf ON uf.id = m.from_id
    WHERE (m.from_id = ? AND m.to_id = ?) OR (m.from_id = ? AND m.to_id = ?) ORDER BY m.id DESC LIMIT ?`).all(me, peer, peer, me, limit);
  const messages = [...newestFirst].reverse();
  if (messages.length > 0) {
    db.prepare("UPDATE direct_messages SET read_at = datetime('now') WHERE from_id = ? AND to_id = ? AND read_at IS NULL AND id >= ?")
      .run(peer, me, messages[0].id);
  }
  return messages;
}
