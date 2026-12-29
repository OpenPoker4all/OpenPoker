// SPDX-License-Identifier: AGPL-3.0-only
// Table updates as differences. A table sends its whole state about twice a second, and nearly all of
// it is unchanged. A page that asks for it (`statePatches` in join_table) gets everything once per
// connection, then only the parts that changed. Everyone else keeps getting full states.
//
// The socket delivers in order, so both ends always hold the same previous state. A new connection
// starts with a full state again. The page's half is src/lib/tableStatePatch.ts.

/** Lists sent entry by entry: one player acting should not resend the other eight. */
const BY_ENTRY = new Set(['players', 'log']);

/** A value as it is remembered: objects as JSON text, because the table changes some of them in place. */
const remembered = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);

/** What changed since `kept`, as JSON text. Brings `kept` up to date on the way. */
function changesSince(kept, state) {
  const set = [], entries = [], gone = [];
  for (const key of Object.keys(state)) {
    const value = state[key], old = kept.get(key);
    if (value === undefined) continue;
    if (BY_ENTRY.has(key) && Array.isArray(value)) {
      const texts = value.map((entry) => JSON.stringify(entry) ?? 'null');
      kept.set(key, texts);
      if (!Array.isArray(old)) { set.push(`"${key}":[${texts.join(',')}]`); continue; }
      const changed = [];
      texts.forEach((text, i) => { if (text !== old[i]) changed.push(`"${i}":${text}`); });
      if (changed.length || texts.length !== old.length) entries.push(`"${key}":{"length":${texts.length},"changed":{${changed.join(',')}}}`);
      continue;
    }
    const now = remembered(value);
    if (now === old) continue;
    kept.set(key, now);
    set.push(`${JSON.stringify(key)}:${now === value ? JSON.stringify(value) : now}`);
  }
  for (const key of kept.keys()) if (state[key] === undefined) { gone.push(key); kept.delete(key); }
  return `{"set":{${set.join(',')}}${entries.length ? `,"entries":{${entries.join(',')}}` : ''}${gone.length ? `,"gone":${JSON.stringify(gone)}` : ''}}`;
}

/**
 * One per live table. Most of a table looks the same to everyone in it, so what changed there is worked
 * out and written once per update (`open`), and each connection adds only its own part (`messageFor`):
 * its seat, its cards and its choices.
 */
export function createTablePatches() {
  let kept = null, version = 0, changes = '', full = '';
  return {
    /** Start an update. `shared` is the table as a watcher sees it. */
    open(shared) {
      version++;
      changes = '';
      full = '';
      try {
        if (kept) changes = changesSince(kept, shared);
        else { kept = new Map(); full = changesSince(kept, shared); }
      } catch (error) {
        kept = null; // Half brought up to date: start over, in full for everyone.
        version++;
        throw error;
      }
      return {
        /**
         * The message for one connection. `sent` holds what that connection was last sent, by table id.
         * It gets the changes only if it has the update right before this one.
         */
        messageFor(sent, tableId, own) {
          const last = sent.get(tableId);
          const next = last && last.table === kept && last.version === version - 1 && changes ? last : null;
          sent.delete(tableId); // Kept only if this message is written.
          const now = next || { table: kept, own: new Map() };
          const ownText = changesSince(now.own, own);
          const text = next ? changes : (full ||= JSON.stringify({ set: shared }));
          now.version = version;
          sent.set(tableId, now);
          return `{"type":"state_patch","tableId":${JSON.stringify(tableId)}${next ? '' : ',"first":true'},"shared":${text},"own":${ownText}}`;
        },
      };
    },
  };
}
