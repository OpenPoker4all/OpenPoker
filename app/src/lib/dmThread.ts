// One open conversation in Messages: the pages loaded so far, oldest first.

export type DmMessage = { id: number } & Record<string, unknown>;
export type DmThread = { messages: DmMessage[]; hasEarlier: boolean };

export const EMPTY_DM_THREAD: DmThread = { messages: [], hasEarlier: false };

export function toDmThread(response: { messages?: DmMessage[]; hasEarlier?: boolean } | null | undefined): DmThread {
  return { messages: response?.messages ?? [], hasEarlier: Boolean(response?.hasEarlier) };
}

/** The newest page replaces the newest part of the conversation; earlier pages the reader opened stay. */
export function withNewestPage(view: DmThread, page: DmThread): DmThread {
  const first = page.messages[0]?.id;
  const kept = first === undefined ? [] : view.messages.filter((m) => m.id < first);
  return kept.length > 0 ? { messages: [...kept, ...page.messages], hasEarlier: view.hasEarlier } : page;
}

/** An earlier page goes in front of what is open. */
export function withEarlierPage(view: DmThread, page: DmThread): DmThread {
  const open = new Set(view.messages.map((m) => m.id));
  return { messages: [...page.messages.filter((m) => !open.has(m.id)), ...view.messages], hasEarlier: page.hasEarlier };
}
