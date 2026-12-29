/** What the gate needs from an event target: a DOM element, or a stand-in in tests. */
type Target = { closest(selector: string): unknown } | null;
type KeyPress = { code: string; repeat: boolean; target: unknown };

const GAME = '.cg';
const OWN_KEYS = 'button, a, input, select, textarea, dialog, [contenteditable]';

const asTarget = (value: unknown): Target => (typeof (value as Target)?.closest === 'function' ? (value as Target) : null);

/**
 * Decides whether Space may play. A round costs chips, so Space works only after the player has
 * pressed inside the game, and stops when the window loses focus: typing meant for another app
 * must not place a bet.
 */
export function createPlayKeyGate() {
  let ready = false;
  return {
    press(target: unknown) { if (asTarget(target)?.closest(GAME)) ready = true; },
    leave() { ready = false; },
    allows(key: KeyPress): boolean {
      return ready && key.code === 'Space' && !key.repeat && !asTarget(key.target)?.closest(OWN_KEYS);
    },
  };
}
