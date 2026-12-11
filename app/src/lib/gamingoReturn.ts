/**
 * Map an iframe postMessage event from Gamingo return pages to an in-app route.
 */
export function gamingoReturnRoute(
  origin: string,
  data: unknown,
  appOrigin: string,
): '/casino' | '/cashier' | null {
  if (!appOrigin || origin !== appOrigin) return null;
  if (!data || typeof data !== 'object') return null;
  const payload = data as { type?: unknown; to?: unknown };
  if (payload.type !== 'openplayers-gamingo-return') return null;
  if (payload.to === 'cashier') return '/cashier';
  if (payload.to === 'casino') return '/casino';
  return null;
}

/**
 * Map a same-origin framed return or app URL to an in-app route.
 */
export function gamingoReturnUrlRoute(
  href: string,
  appOrigin: string,
): '/casino' | '/cashier' | null {
  if (!appOrigin) return null;
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (parsed.origin !== appOrigin) return null;
  if (parsed.pathname === '/api/marketplace/gamingo/return') {
    return parsed.searchParams.get('to') === 'cashier' ? '/cashier' : '/casino';
  }
  if (parsed.hash === '#/cashier' || parsed.pathname === '/cashier') return '/cashier';
  if (parsed.hash === '#/casino' || parsed.pathname === '/casino') return '/casino';
  return null;
}
