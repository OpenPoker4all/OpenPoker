const CENTS = 100;

/** Transaction line for one spin. `win` is in cents; the text shows Play Money, like every other amount. */
export function slotMemo(name, win) {
  return `Slots ${name} ${win > 0 ? `win ${(win / CENTS).toFixed(2)}` : 'spin'}`;
}
