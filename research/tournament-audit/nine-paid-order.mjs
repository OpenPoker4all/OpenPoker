// Nine paid entrants skip Flip and play at one nine-seat table.
export function ninePaidFinishGroup(group, button) {
  const clockwise = p => (p.seat - button - 1 + 9) % 9;
  return group.sort((a, b) => b.before - a.before || clockwise(a) - clockwise(b));
}
