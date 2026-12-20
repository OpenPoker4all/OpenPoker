import type { Rect } from './showDrop';

/** A hand run two or three times, in the table centre's own px (before its scale). */
const CARD = { min: 24, max: 84, step: 2, ratio: 0.71, gap: 4 } as const;
/** The run number in front of each board, with its gap. */
const ROW_LABEL = 22;
/** Beside its cards each board needs this much height: the row's padding and the gap to the next. */
const ROW_EXTRA = 10;
/** The pot label: its width and line height, and its distance from the boards when it stands beside them. */
const POT = { width: 160, row: 32, gap: 26 } as const;
/** Px kept between the boards and any seat. */
const SEAT_GAP = 6;

export type RunFit = {
  /** Card height in the centre's own px. */
  card: number;
  /** Top of the boards, in px from the top of the stage. */
  top: number;
  /** The pot label stands to the right of the boards; otherwise on its own line above them. */
  potBeside: boolean;
};

const crosses = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * The largest cards for which the stacked boards cover no seat, and where they go. For each card size the
 * boards take the column in the middle of the felt: the seats that reach into that column from above and
 * from below leave a band, and the boards fit when the band is tall enough. Smaller cards make a narrower
 * column, which fewer side seats reach into. The pot label stands beside the boards when the felt has the
 * room there, otherwise on a line of its own above them. `seats` are the drawn parts of every seat
 * (plates, portraits, your cards); `scale` is the centre's scale. All rectangles in viewport px.
 */
export function fitRunBoards(stage: Rect, seats: Rect[], runs: number, scale: number): RunFit {
  const cx = (stage.left + stage.right) / 2;
  const cy = (stage.top + stage.bottom) / 2;
  const middle = (r: Rect) => (r.top + r.bottom) / 2;
  // With no room for everything, the smallest boards keep off the seats and the pot label keeps beside them.
  let tightest: RunFit | null = null;
  let last: RunFit = { card: CARD.min, top: 0, potBeside: true };
  for (let card = CARD.max; card >= CARD.min; card -= CARD.step) {
    const width = (ROW_LABEL + 5 * CARD.ratio * card + 4 * CARD.gap) * scale;
    const column = { left: cx - width / 2 - SEAT_GAP, right: cx + width / 2 + SEAT_GAP };
    const reaching = seats.filter((s) => s.left < column.right && s.right > column.left);
    const bandTop = Math.max(stage.top, ...reaching.filter((s) => middle(s) < cy).map((s) => s.bottom)) + SEAT_GAP;
    const bandBottom = Math.min(stage.bottom, ...reaching.filter((s) => middle(s) >= cy).map((s) => s.top)) - SEAT_GAP;
    for (const potBeside of [true, false]) {
      const height = (runs * (card + ROW_EXTRA) + (potBeside ? 0 : POT.row)) * scale;
      const top = bandTop + Math.max(0, (bandBottom - bandTop - height) / 2);
      const fit = { card, top: Math.round(top - stage.top), potBeside };
      if (potBeside) last = fit;
      if (bandBottom - bandTop < height) continue;
      if (!potBeside) return fit;
      tightest = fit;
      const potLeft = cx + (2.5 * CARD.ratio * card + POT.gap) * scale;
      const pot = { left: potLeft, right: potLeft + POT.width * scale, top: top + height / 2 - POT.row / 2, bottom: top + height / 2 + POT.row / 2 };
      if (pot.right <= stage.right && !seats.some((s) => crosses(pot, s))) return fit;
    }
  }
  return tightest ?? last;
}

const rectOf = (node: Element): Rect => {
  const r = node.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

/**
 * Measure the wide table after layout and size and place a hand that is run several times (`--run-card-h`,
 * `--run-top` and `data-pot` on the table centre, read by table-desktop-pro.css). Does nothing for a single
 * board. Shown opponent cards are not counted: they are laid out around the boards afterwards.
 *
 * The boards are fitted once for a hand and a window size (`hand` names both) and then stay where they are:
 * plates change height as the hand is paid, and boards that followed them would move under the chips that
 * fly from each board to its winner. `again` fits them anew, for when the seats have just changed size.
 */
export function placeRunBoards(stage: HTMLElement, hand: string, again = false): void {
  const centre = stage.querySelector<HTMLElement>('.table-center.multi-board-center');
  const boards = centre?.querySelectorAll('.multi-boards .multi-board').length ?? 0;
  if (!centre || boards < 2) return;
  const fitted = `${hand}:${boards}`;
  if (!again && centre.dataset.runFit === fitted) return;
  centre.dataset.runFit = fitted;
  const seats = [...stage.querySelectorAll('.seat .plate, .seat .avatar-wrap, .seat.me .cards .pcard')]
    .map(rectOf)
    .filter((r) => r.right > r.left && r.bottom > r.top);
  const scale = parseFloat(getComputedStyle(centre).scale) || 1;
  const fit = fitRunBoards(rectOf(stage), seats, boards, scale);
  centre.style.setProperty('--run-card-h', `${fit.card}px`);
  centre.style.setProperty('--run-top', `${fit.top}px`);
  centre.dataset.pot = fit.potBeside ? 'beside' : 'above';
}
