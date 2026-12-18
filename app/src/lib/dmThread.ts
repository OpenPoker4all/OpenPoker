// One open conversation in Messages: the pages loaded so far, oldest first.

export type DmMessage = { id: number } & Record<string, unknown>;
export type DmThread = { messages: DmMessage[]; hasEarlier: boolean };

export const EMPTY_DM_THREAD: DmThread = { messages: [], hasEarlier: false };

export function toDmThread(response: { messages?: DmMessage[]; hasEarlier?: boolean } | null | undefined): DmThread {
  return { messages: response?.messages ?? [], hasEarlier: Boolean(response?.hasEarlier) };
}

/**
 * The newest page of the open conversation, merged with what is shown.
 * - A response older than what is shown changes nothing.
 * - A page that overlaps what is shown replaces its newest part and keeps the earlier pages the reader opened.
 * - A page entirely newer than what is shown replaces it, so no unseen gap hides between them.
 */
export function withNewestPage(view: DmThread, page: DmThread): DmThread {
  const shownNewest = view.messages.at(-1)?.id;
  const pageOldest = page.messages[0]?.id;
  const pageNewest = page.messages.at(-1)?.id;
  if (shownNewest === undefined) return page;
  if (pageOldest === undefined || pageNewest === undefined || pageNewest < shownNewest) return view;
  if (pageOldest > shownNewest) return page;
  const kept = view.messages.filter((m) => m.id < pageOldest);
  return kept.length > 0 ? { messages: [...kept, ...page.messages], hasEarlier: view.hasEarlier } : page;
}

/**
 * An earlier page goes in front of what is open, but only if what is open still starts at the message the
 * page was asked for (`before`); otherwise the page belongs to a view that has since changed and is dropped.
 */
export function withEarlierPage(view: DmThread, page: DmThread, before: number): DmThread {
  if (view.messages[0]?.id !== before) return view;
  const earlier = page.messages.filter((m) => m.id < before);
  return { messages: [...earlier, ...view.messages], hasEarlier: page.hasEarlier };
}
