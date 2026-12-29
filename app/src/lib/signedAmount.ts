/** A ledger amount: one sign, and none for zero. `format` gets the size without its sign. */
export function signedAmount(amount: number, format: (size: number) => string): { text: string; tone: 'up' | 'down' | 'flat' } {
  const size = format(Math.abs(amount));
  if (amount > 0) return { text: `+${size}`, tone: 'up' };
  if (amount < 0) return { text: `-${size}`, tone: 'down' };
  return { text: size, tone: 'flat' };
}
