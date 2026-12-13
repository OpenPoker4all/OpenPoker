// Samsung's forced night filter changes painted pixels without changing matchMedia
// or computed styles. Render the original colors in both browser modes.
export function useSamsungPaint(ua: string, browserTab: boolean, forcedColors: boolean) {
  return browserTab && !forcedColors && /\bSamsungBrowser\//i.test(ua);
}
