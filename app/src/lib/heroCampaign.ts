const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The home hero's monthly Chip Rush: this month's name and the days left to its last day. */
export function monthlyCampaign(now: Date): { month: string; ends: string } {
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const left = lastDay - now.getDate();
  const ends = left === 0 ? 'Ends today' : left === 1 ? 'Ends tomorrow' : `Ends in ${left} days`;
  return { month: MONTHS[now.getMonth()], ends };
}
