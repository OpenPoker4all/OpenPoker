/**
 * Private tournament invitations, kept for this browser tab per account and per tournament.
 * Closing a linked lobby removes the invitation from the address; keeping it here lets the same
 * account register again after a reload. An account signed in later never sends it.
 */
export const INVITES_KEY = 'ggpoker.tournamentInvites';
const MAX_KEPT = 20;

export type InviteStore = Pick<Storage, 'getItem' | 'setItem'>;
type Holder = number | null | undefined;

const slot = (holder: Holder, id: string) => `${holder ?? 'guest'}:${id}`;

// Used when the browser blocks session storage: invitations then last until the page reloads.
const pageMemory = new Map<string, string>();
const memoryStore: InviteStore = {
  getItem: (key) => pageMemory.get(key) ?? null,
  setItem: (key, value) => { pageMemory.set(key, value); },
};

function tabStore(): InviteStore {
  try {
    return window.sessionStorage ?? memoryStore;
  } catch {
    return memoryStore;
  }
}

// Invitations a store refused to save (full or blocked), kept for this page instead. They are
// newer than anything that store holds for the same account and tournament.
const unsaved = new WeakMap<InviteStore, Map<string, string>>();
function unsavedIn(store: InviteStore): Map<string, string> {
  const existing = unsaved.get(store);
  if (existing) return existing;
  const created = new Map<string, string>();
  unsaved.set(store, created);
  return created;
}

function readAll(store: InviteStore): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(store.getItem(INVITES_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {}; // An unreadable record is replaced by the next invitation.
  }
}

export function rememberInvite(holder: Holder, id: string, invite: string, store: InviteStore = tabStore()): void {
  const key = slot(holder, id);
  const kept = Object.entries(readAll(store)).filter(([existing]) => existing !== key).slice(-(MAX_KEPT - 1));
  try {
    store.setItem(INVITES_KEY, JSON.stringify(Object.fromEntries([...kept, [key, invite]])));
    unsavedIn(store).delete(key);
  } catch (error) {
    // Storage full: Register still sends it from this page, but it is lost on reload.
    unsavedIn(store).set(key, invite);
    console.warn('Could not keep the tournament invitation for after a reload', error);
  }
}

export function keptInvite(holder: Holder, id: string, store: InviteStore = tabStore()): string | undefined {
  const key = slot(holder, id);
  return unsavedIn(store).get(key) ?? readAll(store)[key];
}
