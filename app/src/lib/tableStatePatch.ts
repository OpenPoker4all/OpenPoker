// SPDX-License-Identifier: AGPL-3.0-only
// The page's half of server/state-patch.js: rebuilds the full table state from the changes.

type Fields = Record<string, unknown>;
type Changes = {
  set: Fields;
  entries?: Record<string, { length: number; changed: Fields }>;
  gone?: string[];
};
type StateMessage = { type: 'state'; state: Fields };
type PatchMessage = { type: 'state_patch'; tableId: string; first?: boolean; shared: Changes; own: Changes };

/** Always a new object, so the page never changes a state it has already drawn. */
function apply(before: Fields, { set, entries, gone }: Changes): Fields {
  const next = { ...before, ...set };
  for (const key of gone || []) delete next[key];
  for (const [key, { length, changed }] of Object.entries(entries || {})) {
    const list = (before[key] as unknown[]).slice(0, length);
    for (const [i, entry] of Object.entries(changed)) list[Number(i)] = entry;
    next[key] = list;
  }
  return next;
}

/** One per connection. Returns the full state, or null when a change arrives with nothing to apply it to. */
export function createStateReader() {
  const held = new Map<string, { shared: Fields; own: Fields }>();
  return (msg: StateMessage | PatchMessage): Fields | null => {
    if (msg.type === 'state') return msg.state;
    const before = msg.first ? { shared: {}, own: {} } : held.get(msg.tableId);
    if (!before) return null;
    const shared = apply(before.shared, msg.shared), own = apply(before.own, msg.own);
    held.set(msg.tableId, { shared, own });
    const { seats, ...fields } = own;
    const players = [...(shared.players as unknown[])];
    for (const [index, seat] of Object.entries(seats as Fields)) players[Number(index)] = seat;
    return { ...shared, ...fields, players };
  };
}
