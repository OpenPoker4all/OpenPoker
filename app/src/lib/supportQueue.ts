/**
 * Adds the next page of the staff support queue to the requests already loaded.
 * A request that changed while the pages loaded (answered or closed by someone else) comes back on the later page:
 * the later version replaces the earlier one and takes its place in the queue order, so no closed request shows as open.
 */
export function withQueuePage<T extends { id: number }>(loaded: readonly T[], page: readonly T[]): T[] {
  const newer = new Set(page.map((request) => request.id));
  return [...loaded.filter((request) => !newer.has(request.id)), ...page];
}
