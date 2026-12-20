// The desktop app's window bridge (electron/preload.cjs). A browser has none, and a desktop app
// installed before a call was added lacks that call, so every call is optional.

export type ArrangeMode = 'tile' | 'cascade';

type DesktopWindowBridge = {
  close?: () => Promise<void>;
  minimize?: () => Promise<void>;
  maximize?: () => Promise<void>;
  arrange?: (mode: ArrangeMode) => Promise<number>;
  tableTurn?: (acting: boolean) => Promise<void>;
};

export function desktopWindow(): DesktopWindowBridge | undefined {
  return typeof window !== 'undefined' ? (window as unknown as { ggDesktop?: DesktopWindowBridge }).ggDesktop : undefined;
}

/** True when this desktop app can tile and cascade its table windows. */
export function canArrangeTables(): boolean {
  return typeof desktopWindow()?.arrange === 'function';
}

/** Tile or cascade every open table window across the screen this window is on. */
export function arrangeTables(mode: ArrangeMode): void {
  desktopWindow()?.arrange?.(mode).catch((error: unknown) => console.warn('Table windows not arranged', error));
}

/** Tell the desktop app whether the player must act on this table now, so it can bring the window forward. */
export function reportTableTurn(acting: boolean): void {
  desktopWindow()?.tableTurn?.(acting).catch((error: unknown) => console.warn('Turn not reported to the desktop app', error));
}

/** True in a window that another window of the app opened: a table in its own window. */
export function openedByAnotherWindow(): boolean {
  return typeof window !== 'undefined' && window.opener != null;
}
