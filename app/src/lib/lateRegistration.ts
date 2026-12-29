type LateReg = { endsAt: number | null; closesAtLevel: number | null; open: boolean; full: boolean };

/** The Info tab's late registration row. An event in the money closes early, before its scheduled end. */
export function lateRegistrationValue(late: LateReg, status: string, timeOf: (ms: number) => string): string {
  if (!late.endsAt) return 'None';
  if (status !== 'registering' && !late.open && !late.full) return 'Closed';
  return `Until ${timeOf(late.endsAt)}${late.closesAtLevel == null ? '' : ` (Level ${late.closesAtLevel})`}`;
}
