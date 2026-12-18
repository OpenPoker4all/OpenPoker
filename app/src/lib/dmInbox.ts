/** The Messages conversation list, read a page at a time so every conversation can be reached. */
export type DmInbox = {
  threads: any[];
  /** Where the next older page starts, or null when every conversation is shown. */
  olderBefore: number | null;
  /** Whether the reader has opened older pages, which a refresh of the newest page must keep. */
  olderLoaded: boolean;
};
export type DmInboxPage = { threads: any[]; olderBefore: number | null };

export const EMPTY_DM_INBOX: DmInbox = { threads: [], olderBefore: null, olderLoaded: false };

export const toDmInboxPage = (response: { threads?: any[]; olderBefore?: number | null }): DmInboxPage => ({
  threads: response.threads ?? [],
  olderBefore: response.olderBefore ?? null,
});

const newestFirst = (a: any, b: any) => Number(b.last_id) - Number(a.last_id);

/**
 * The newest page replaces those people's rows. Once the reader has opened older pages, every other row
 * stays, so none falls between pages. The newest page holds every conversation with something unread,
 * so a row it does not hold has nothing unread.
 * A conversation can only move up, so the shown rows and the page together miss nothing as long as the
 * page reaches down to the newest row shown. If it stops short, conversations may sit between the two,
 * and the page replaces the list, so "Show older conversations" can reach them.
 */
export function withNewestConversations(inbox: DmInbox, page: DmInboxPage): DmInbox {
  if (!inbox.olderLoaded || page.olderBefore === null) return { ...page, olderLoaded: false };
  const shownNewest = Math.max(...inbox.threads.map((t) => Number(t.last_id)));
  if (!(page.olderBefore <= shownNewest)) return { ...page, olderLoaded: false };
  const fresh = new Set(page.threads.map((t) => t.peer_id));
  const kept = inbox.threads.filter((t) => !fresh.has(t.peer_id)).map((t) => ({ ...t, unread: 0 }));
  return { threads: [...page.threads, ...kept].sort(newestFirst), olderBefore: inbox.olderBefore, olderLoaded: true };
}

/**
 * An older page goes after what is shown, but only if the list still ends where the page was asked for
 * (`before`); otherwise the list has changed since and the page is dropped.
 */
export function withOlderConversations(inbox: DmInbox, page: DmInboxPage, before: number): DmInbox {
  if (inbox.olderBefore !== before) return inbox;
  const shown = new Set(inbox.threads.map((t) => t.peer_id));
  const added = page.threads.filter((t) => !shown.has(t.peer_id));
  return { threads: [...inbox.threads, ...added].sort(newestFirst), olderBefore: page.olderBefore, olderLoaded: true };
}
