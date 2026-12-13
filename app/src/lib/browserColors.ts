// Samsung's forced night filter changes painted pixels without changing matchMedia
// or computed styles. Render the original colors in both browser modes.
export function useSamsungPaint(ua: string, browserTab: boolean, forcedColors: boolean) {
  return browserTab && !forcedColors && /\bSamsungBrowser\//i.test(ua);
}

// Keep vector art sharp without allocating oversized canvases for every tile.
export function artworkSize(width: number, height: number, density: number): [number, number] | null {
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(density, 2, 1440 / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
