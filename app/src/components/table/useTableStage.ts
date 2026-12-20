import { useEffect, useState, type RefObject } from 'react';
import { centerScale, stageBox, stageMode, wideScale, type StageBox, type StageMode } from '../../game/tableStage';

/**
 * `short`: a wide table on a short screen (landscape phone, tiled desktop window) that needs compact
 * seats. `seatScale` / `centerScale`: how large the seats and the board are drawn on a wide rail.
 * `fitted`: a desktop rail whose seats follow its size, so they are anchored exactly on their spots.
 * `desktop`: a mouse-driven screen (the desktop app or a desktop browser), not a touch phone.
 * `compact`: a wide table in a window no wider than a phone, which keeps the phone-sized seats and cards.
 */
export type Stage = StageBox & { mode: StageMode; short: boolean; seatScale: number; centerScale: number; fitted: boolean; desktop: boolean; compact: boolean };

const SHORT_SCREEN = 520;

const FALLBACK_TOP_BAR = 44;
const FALLBACK_ACTION_BAR = 110;
/** Wide tables reserve this much for the betting controls, so the rail never jumps when a turn adds a row. */
const WIDE_ACTION_BAR = 150;
/** A desktop window wide enough for the chat buttons to sit beside the betting controls, not under them. */
const ROOMY_DESKTOP_WIDTH = 901;
const ROOMY_DESKTOP_ACTION_BAR = 116;
/** A wide table in a window this narrow keeps its phone-sized seats and cards (the 500 px rules in the stylesheets). */
const COMPACT_WINDOW = 500;
/** A short desktop window shows compact betting controls (table-desktop-pro.css). */
const SHORT_DESKTOP_ACTION_BAR = 92;

function measure(screen: HTMLElement | null, wideRatio?: number): Stage {
  const width = screen?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1440);
  const height = screen?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 900);
  const topBar = (screen?.querySelector('.table-topbar') as HTMLElement | null)?.offsetHeight ?? FALLBACK_TOP_BAR;
  const measuredActions = (screen?.querySelector('.action-bar') as HTMLElement | null)?.offsetHeight ?? FALLBACK_ACTION_BAR;
  const desktop = typeof window !== 'undefined' && (!!(window as any).ggDesktop || window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  const mode = stageMode(width, height, desktop);
  const short = mode === 'wide' && height < SHORT_SCREEN;
  const reserved = !desktop ? WIDE_ACTION_BAR : short ? SHORT_DESKTOP_ACTION_BAR : width >= ROOMY_DESKTOP_WIDTH ? ROOMY_DESKTOP_ACTION_BAR : WIDE_ACTION_BAR;
  const actionBar = mode === 'wide' && wideRatio ? Math.max(reserved, measuredActions) : measuredActions;
  const box = stageBox({ width, height, topBar, actionBar, wideRatio, desktop });
  const seatScale = mode === 'wide' ? wideScale(box.width, { width, height }, desktop) : 1;
  const compact = mode === 'wide' && width <= COMPACT_WINDOW;
  const fitted = mode === 'wide' && desktop && !compact && (short || seatScale > 1);
  return { ...box, mode, short, seatScale, centerScale: mode === 'wide' ? centerScale(seatScale, width) : 1, fitted, desktop, compact };
}

const same = (a: Stage, b: Stage) =>
  a.mode === b.mode && a.short === b.short && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
  && a.seatScale === b.seatScale && a.centerScale === b.centerScale && a.fitted === b.fitted && a.desktop === b.desktop && a.compact === b.compact;

/** The rail box for the current screen, re-measured when the screen, top bar or action bar resize. */
export function useTableStage(screenRef: RefObject<HTMLElement | null>, remeasureKey: unknown, wideRatio?: number): Stage {
  const [stage, setStage] = useState<Stage>(() => measure(null, wideRatio));
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;
    const update = () => setStage((prev) => { const next = measure(screen, wideRatio); return same(prev, next) ? prev : next; });
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(screen);
    for (const sel of ['.table-topbar', '.action-bar']) {
      const el = screen.querySelector(sel);
      if (el) ro.observe(el);
    }
    return () => ro.disconnect();
  }, [screenRef, remeasureKey, wideRatio]);
  return stage;
}
