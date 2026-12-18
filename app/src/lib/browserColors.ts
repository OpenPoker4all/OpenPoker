// Samsung's forced night filter changes painted pixels without changing matchMedia
// or computed styles. Render the original colors in both browser modes.
export function useSamsungPaint(ua: string, browserTab: boolean, forcedColors: boolean) {
  return browserTab && !forcedColors && /\bSamsungBrowser\//i.test(ua);
}

export const SAMSUNG_PAINT_CLASS = 'op-samsung-paint';

type PaintEnv = {
  readonly navigator: { readonly userAgent: string; readonly standalone?: boolean };
  readonly matchMedia: (query: string) => { readonly matches: boolean };
};

/** Samsung Internet in a browser tab (not the installed app, not forced colours). */
export function samsungPaintActive(env: PaintEnv | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!env?.navigator || typeof env.matchMedia !== 'function') return false;
  return !env.navigator.standalone && useSamsungPaint(env.navigator.userAgent,
    env.matchMedia('(display-mode: browser)').matches, env.matchMedia('(forced-colors: active)').matches);
}

/** Lets CSS paint gradient-clipped text solid where the night filter would darken it. */
export function markSamsungPaint(root: { classList: DOMTokenList } | undefined = typeof document === 'undefined' ? undefined : document.documentElement): void {
  root?.classList.toggle(SAMSUNG_PAINT_CLASS, samsungPaintActive());
}

// Keep vector art sharp without allocating oversized canvases for every tile.
export function artworkSize(width: number, height: number, density: number): [number, number] | null {
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(density, 2, 1440 / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
