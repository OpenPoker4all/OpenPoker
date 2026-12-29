/** A table that cannot be reached at all is tried this many times before the player is told. */
export const MAX_FIRST_TRIES = 5;

/**
 * What to do when a table's connection closes.
 * After leaving, never connect again: that would take a new seat. A connection that opened but never joined was
 * answered by the server, so asking again changes nothing. One refused before it opened is worth another try.
 */
export function afterTableClose({ left, joined, opened, tries }: { left: boolean; joined: boolean; opened: boolean; tries: number }): 'retry' | 'stop' | 'give-up' {
  if (left) return 'stop';
  if (joined) return 'retry';
  if (opened) return 'stop';
  return tries < MAX_FIRST_TRIES ? 'retry' : 'give-up';
}
