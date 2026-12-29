// Table windows: where a new one opens, how several are tiled or cascaded across the screen, and
// which one is brought to the front when it is the player's turn. No Electron here: main.cjs passes
// in screen areas and window ids, so every rule below can be tested on plain numbers.

/** A table window as it first opens, and the smallest size the table layout stays readable at. */
const TABLE_WINDOW = Object.freeze({ width: 1100, height: 760, minWidth: 520, minHeight: 380 });
/** How far each cascaded window sits down and right of the one before it. */
const CASCADE_STEP = 32;
/** The shape a table reads best at (width / height); tiling picks the grid closest to it. */
const TABLE_RATIO = 1.5;

/** True for the address of a table screen (#/table/<id>). */
function isTableUrl(url) {
  try {
    return new URL(url).hash.startsWith('#/table/');
  } catch {
    return false;
  }
}

/** `bounds` moved and, where needed, shrunk so the whole window is inside `area`. */
function fitBounds(area, bounds) {
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  const x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

/** The smallest size a window takes on a screen: its own, or the screen's where the screen is smaller. */
function fitMinimum(area, size) {
  return { minWidth: Math.min(size.minWidth, area.width), minHeight: Math.min(size.minHeight, area.height) };
}
const NO_MINIMUM = Object.freeze({ minWidth: 0, minHeight: 0 });

/**
 * Columns and rows for `count` windows: the split whose cells are closest to a table's shape, among the
 * splits whose cells are no smaller than a window may be, or among all of them where none is.
 */
function tileGrid(area, count, minimum = NO_MINIMUM) {
  let best = { columns: 1, rows: Math.max(1, count), distance: Infinity, fits: false };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const width = area.width / columns;
    const height = area.height / rows;
    const fits = width >= minimum.minWidth && height >= minimum.minHeight;
    const distance = Math.abs(Math.log(width / height / TABLE_RATIO));
    if ((fits && !best.fits) || (fits === best.fits && distance < best.distance)) best = { columns, rows, distance, fits };
  }
  return { columns: best.columns, rows: best.rows };
}

/**
 * Where each of `parts` windows starts along one side of the screen and how long it is there. Parts that
 * fit share the side exactly. Parts that would fall below `least` keep that length and overlap evenly.
 */
function spans(start, size, parts, least) {
  const edge = (index) => start + Math.round((size * index) / parts);
  if (size / parts >= least) return Array.from({ length: parts }, (_, index) => ({ at: edge(index), size: edge(index + 1) - edge(index) }));
  const length = Math.min(least, size);
  const step = parts > 1 ? (size - length) / (parts - 1) : 0;
  return Array.from({ length: parts }, (_, index) => ({ at: start + Math.round(step * index), size: length }));
}

/**
 * One rectangle per window, row by row, all inside the area. They fill it with no gaps and no overlap
 * while each stays at least `minimum`; on a screen too small for that they keep that size and overlap.
 */
function tileBounds(area, count, minimum = NO_MINIMUM) {
  if (count < 1) return [];
  const least = fitMinimum(area, minimum);
  const { columns, rows } = tileGrid(area, count, least);
  const across = spans(area.x, area.width, columns, least.minWidth);
  const down = spans(area.y, area.height, rows, least.minHeight);
  return Array.from({ length: count }, (_, index) => {
    const column = across[index % columns];
    const row = down[Math.floor(index / columns)];
    return { x: column.at, y: row.at, width: column.size, height: row.size };
  });
}

/** Of a cascade, the tables that stand around the middle of the screen: the first starts half their run left of it. */
const CENTRED_SLOTS = 4;
/** A table this close to a slot, in px on both axes, still holds it. */
const SLOT_REACH = CASCADE_STEP / 2;

/**
 * Where a cascade starts and how many steps fit. It starts at the top of the screen, near the middle of
 * it: on a wide monitor a table opened in the corner is a long way from where the player is looking.
 * The start depends on the screen's width and at most the first few steps of its height, so the Dock
 * growing or shrinking by a few px does not move it.
 */
function cascadeRun(area, size) {
  const down = Math.max(0, Math.floor((area.height - size.height) / CASCADE_STEP));
  const room = Math.max(0, area.width - size.width);
  const lead = (Math.min(down, CENTRED_SLOTS - 1) * CASCADE_STEP) / 2;
  const left = area.x + Math.max(0, Math.floor(room / 2 - lead));
  const across = Math.floor((area.x + room - left) / CASCADE_STEP);
  return { left, slots: Math.max(1, Math.min(across, down) + 1) };
}
function cascadeBounds(area, count, size = TABLE_WINDOW) {
  const fitted = fitBounds(area, { x: area.x, y: area.y, width: size.width, height: size.height });
  const { left, slots } = cascadeRun(area, fitted);
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    const step = (index % slots) * CASCADE_STEP;
    return { x: left + step, y: area.y + step, width: fitted.width, height: fitted.height };
  });
}
function nextWindowBounds(area, taken, size = TABLE_WINDOW) {
  const fitted = fitBounds(area, { x: area.x, y: area.y, width: size.width, height: size.height });
  const slots = cascadeBounds(area, cascadeRun(area, fitted).slots, size);
  const occupied = (slot) => taken.some((bounds) => Math.abs(bounds.x - slot.x) < SLOT_REACH && Math.abs(bounds.y - slot.y) < SLOT_REACH);
  return slots.find((slot) => !occupied(slot)) ?? slots[taken.length % slots.length];
}

/**
 * The tables waiting for the player, oldest first. `next` names the window to bring forward: none
 * while the window in front is itself waiting, so a decision is never pulled away half-made.
 */
function createTurnQueue() {
  let waiting = [];
  return {
    set(id, acting) {
      if (!acting) waiting = waiting.filter((other) => other !== id);
      else if (!waiting.includes(id)) waiting = [...waiting, id];
    },
    next(focusedId) {
      if (focusedId != null && waiting.includes(focusedId)) return null;
      return waiting[0] ?? null;
    },
    list: () => [...waiting],
  };
}

module.exports = { TABLE_WINDOW, CASCADE_STEP, isTableUrl, fitBounds, fitMinimum, tileGrid, tileBounds, cascadeBounds, nextWindowBounds, createTurnQueue };
