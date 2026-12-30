/** VPIP for a seat's nick; own keys only, so nicks like `__proto__` never leak objects. */
export function vpipOf(map: Record<string, unknown>, nick: string): number {
  const v = Object.hasOwn(map, nick) ? map[nick] : 0;
  return typeof v === 'number' ? v : 0;
}

/** Seats with a VPIP to show. A newcomer's table is all zeroes, which read as stray "0"s over the players. */
export function withPlayedVpip(map: Record<string, unknown>): Record<string, number> {
  return Object.fromEntries(Object.keys(map).map((nick) => [nick, vpipOf(map, nick)] as const).filter(([, value]) => value > 0));
}
