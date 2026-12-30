// Per-tab memory that this tab held a seat at a table. It survives a page reload (so a reload
// after a cash-out watches instead of buying in again) but not leaving the table or a new tab.
const key = (tableId: string) => `ggpoker.seated.${tableId}`;

export function wasSeatedHere(tableId: string): boolean {
  try { return sessionStorage.getItem(key(tableId)) === '1'; } catch { return false; }
}

export function markSeatedHere(tableId: string): void {
  try { sessionStorage.setItem(key(tableId), '1'); } catch { /* storage blocked: reload buys in as before */ }
}

export function clearSeatedHere(tableId: string): void {
  try { sessionStorage.removeItem(key(tableId)); } catch { /* nothing stored */ }
}

/**
 * True when the page itself was loaded on this table's address: a link someone sent, a bookmark, or a restored tab.
 * Such an address may still carry the sender's buy-in, so it only watches (or returns to a seat already held). A
 * window the app opened for the player ("New window", "Pop out") has an opener and buys in as chosen in the lobby.
 */
const loadedHash = typeof window !== 'undefined' && window.opener == null ? window.location.hash : '';
export function openedFromLink(hash: string): boolean {
  return !!hash && hash === loadedHash;
}

// Never restore another account's tables, a released seat, or the foreground table twice.
export function readParkedSeats(owner: number, current?: string): string[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem('ggpoker.parked.' + owner) || '[]');
    return Array.isArray(saved)
      ? saved.filter(id => typeof id === 'string' && id !== current && wasSeatedHere(id))
      : [];
  } catch { return []; }
}

export function writeParkedSeats(owner: number, ids: string[]): void {
  try { sessionStorage.setItem('ggpoker.parked.' + owner, JSON.stringify(ids)); }
  catch { /* The mounted tables still work without storage. */ }
}

/** Keep the foreground seat mounted when following a background turn. */
export function switchSeats(background: string[], current: string, next: string): string[] {
  return [...background.filter(id => id !== next), current];
}

export function updateParkedSeat(ids: string[], oldId: string, nextId?: string): string[] {
  return [...new Set(ids.flatMap(id => id !== oldId ? [id] : nextId ? [nextId] : []))];
}
