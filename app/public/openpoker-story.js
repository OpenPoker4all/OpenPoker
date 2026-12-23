// The scroll story: the chips become a cake, the cake is cut, the cake grows, and it returns for the ending.
import { createStage, FULL_RADIUS, GROW_STEPS, HEIGHT, scaleAt, SLICES } from './openpoker-stage.js';

const INTRO_SECONDS = 3.6;
const SWEEP_SECONDS = 1.7;
const SWEEP_REACH = 3.2;
const HALF_VIEW = Math.tan(.3);
const FULL_CAKE_ENTRIES = 1000;
const root = document.documentElement;
const home = document.querySelector('.stage'), ending = document.querySelector('.finale-stage'), canvas = home.querySelector('canvas');
const hero = document.querySelector('.hero'), cut = document.querySelector('.cut'), money = document.querySelector('.table-top');
const tags = document.querySelector('.tags'), entries = document.querySelector('#entries');
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smooth = (value) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const mix = (from, to, t) => Object.fromEntries(Object.keys(from).map((key) => [key, from[key] + (to[key] - from[key]) * t]));

// A phone on its side has no room for the cake under the words. The keyboard also shortens the window, so ask the screen.
const sideways = () => innerHeight < 520 && Boolean(screen.orientation?.type.startsWith('landscape'));

// The 3D story is taller than the drawn page, so keep the section being read in place while switching.
function showStage(on) {
  if (root.classList.contains('has-stage') === on) return;
  const reading = [...document.querySelectorAll('main > section')].find((section) => section.getBoundingClientRect().bottom > 1);
  const before = reading?.getBoundingClientRect().top;
  root.style.overflowAnchor = 'none';
  root.classList.toggle('has-stage', on);
  if (reading) scrollBy({ top: reading.getBoundingClientRect().top - before, behavior: 'instant' });
  requestAnimationFrame(() => { root.style.overflowAnchor = ''; });
}

function start(stage) {
  const pointer = { x: 0, y: 0 };
  let lost = false, lastSize = 4, now = null, intro = 0, sweep = SWEEP_REACH, spin = .3, grow = 0, turns = 0, last = 0, running = false, atEnd = false;

  // The camera that shows a cake of this size inside a part of the screen, given in fractions.
  function frame({ left, right, top, bottom }, { size, open, pitch, yaw }) {
    const aspect = canvas.clientWidth / canvas.clientHeight, scale = scaleAt(size), radius = FULL_RADIUS * scale + open, height = HEIGHT * scale + .5;
    const tall = (height * Math.cos(pitch) + 2 * radius * Math.sin(pitch)) / 2;
    const distance = Math.max(tall / (HALF_VIEW * (bottom - top)), radius / (HALF_VIEW * aspect * (right - left))) + radius * .3;
    return { x: left + right - 1, y: 1 - top - bottom, aim: height / 2 - .06, distance, pitch, yaw, cut: open };
  }
  const wantedGrow = () => Math.round(GROW_STEPS * Math.sqrt(clamp(Number(entries.value) / FULL_CAKE_ENTRIES)));

  function target() {
    if (atEnd) {
      const words = ending.parentElement.querySelector('.btn').getBoundingClientRect(), box = canvas.getBoundingClientRect();
      const turn = clamp((innerHeight - box.top) / (innerHeight + box.height));
      return frame({ left: .08, right: .92, top: clamp((words.bottom - box.top) / box.height + .05, .3, .6), bottom: .97 }, { size: GROW_STEPS, open: .05, pitch: .30, yaw: -.9 + turn * 1.2 });
    }
    const wide = innerWidth > 640, buttons = hero.querySelector('.actions').getBoundingClientRect().bottom - hero.getBoundingClientRect().top;
    const first = frame({ left: .04, right: .96, top: clamp(buttons / innerHeight + .03, .4, .62), bottom: .98 }, { size: 4, open: .07, pitch: .30, yaw: -.35 });
    const second = frame(wide ? { left: .46, right: .97, top: .12, bottom: .88 } : { left: .06, right: .94, top: .44, bottom: .90 }, { size: 4, open: .46, pitch: .72, yaw: .12 });
    const third = frame({ left: .1, right: .9, top: .06, bottom: wide ? .47 : .43 }, { size: GROW_STEPS, open: .07, pitch: .32, yaw: .42 });
    const at = (section) => section.getBoundingClientRect().top;
    const toCut = smooth((innerHeight * .8 - at(cut)) / (innerHeight * .8)), toMoney = smooth((innerHeight * .75 - at(money)) / (innerHeight * .75));
    return mix(mix(first, second, toCut), third, toMoney);
  }

  function placeTags(state) {
    const middle = atEnd ? 0 : smooth((state.cut - .30) / .14);
    tags.style.opacity = middle.toFixed(3);
    if (!middle) return;
    const scale = scaleAt(grow);
    for (const tag of tags.children) {
      const slice = SLICES.find(({ id }) => id === tag.dataset.slice), back = slice.id === 'organizer';
      const angle = (back ? 338 : (slice.from + slice.to) / 2) / 180 * Math.PI, out = state.cut + FULL_RADIUS * scale + (back ? .22 : .30);
      const [x, y] = stage.project([Math.cos(angle) * out, back ? .62 : 0, Math.sin(angle) * out]);
      const half = tag.offsetWidth / 2 + 10;
      tag.style.transform = `translate(${clamp(x * canvas.clientWidth, half, canvas.clientWidth - half)}px, ${y * canvas.clientHeight}px) translate(-50%, -50%)`;
    }
  }

  function tick(time) {
    // Hidden or scrolled away while a frame was waiting: there is nothing to measure, so begin afresh next time.
    if (!canvas.clientWidth || !canvas.clientHeight || !visible()) { running = false; now = null; tags.style.opacity = 0; return; }
    const seconds = Math.min(.05, (time - last) / 1000 || .016); last = time;
    const goal = target(), size = atEnd ? GROW_STEPS : wantedGrow(), follow = 1 - Math.exp(-seconds * 7);
    goal.yaw += pointer.x * .14; goal.pitch += pointer.y * .05;
    now = now ? mix(now, goal, follow) : goal;
    if (intro < 1) { intro = Math.min(1, intro + seconds / INTRO_SECONDS); if (intro === 1) sweep = -SWEEP_REACH; }
    const before = grow; grow += clamp(size - grow, -seconds * 9, seconds * 6);
    if (before < size && grow === size && intro === 1) sweep = -SWEEP_REACH;
    sweep = Math.min(SWEEP_REACH, sweep + seconds * 2 * SWEEP_REACH / SWEEP_SECONDS);
    // The spade faces the visitor, and turns once each time the cake changes size.
    if (size !== lastSize) { turns += Math.sign(size - lastSize); lastSize = size; }
    const wantedSpin = goal.yaw + .32 + turns * Math.PI * 2; spin += (wantedSpin - spin) * follow;
    const state = { ...now, intro, sweep, spin, grow };
    stage.draw(state); placeTags(state);
    // Nothing moves on its own: once everything has arrived, drawing stops until the visitor does something.
    const settled = intro === 1 && sweep === SWEEP_REACH && grow === size && Math.abs(wantedSpin - spin) < .002 && Object.keys(goal).every((key) => Math.abs(goal[key] - now[key]) < .0008);
    running = !settled && !document.hidden && visible();
    if (running) requestAnimationFrame(tick);
  }
  const visible = () => { const box = canvas.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; };
  function wake() {
    if (!lost) showStage(!sideways());
    if (!root.classList.contains('has-stage')) return;
    const reached = ending.getBoundingClientRect().top < innerHeight * .75;
    const left = ending.getBoundingClientRect().top > innerHeight;
    if (reached !== atEnd && (reached || left)) {
      atEnd = reached; (atEnd ? ending : home).append(canvas);
      // The ending builds the full cake again from loose chips.
      now = null; intro = atEnd ? 0 : 1; grow = atEnd ? GROW_STEPS : wantedGrow(); lastSize = grow; sweep = SWEEP_REACH; tags.style.opacity = 0;
    }
    if (!visible()) tags.style.opacity = 0;
    if (running || document.hidden || !visible()) return;
    running = true; last = performance.now(); requestAnimationFrame(tick);
  }
  grow = lastSize = wantedGrow();
  // The browser may take the graphics card away; the drawn cake then returns.
  canvas.addEventListener('webglcontextlost', () => { lost = true; showStage(false); });
  for (const name of ['scroll', 'resize']) addEventListener(name, wake, { passive: true });
  document.addEventListener('visibilitychange', wake);
  for (const input of document.querySelectorAll('.control input')) input.addEventListener('input', wake);
  addEventListener('pointermove', (event) => { if (event.pointerType !== 'mouse') return; pointer.x = event.clientX / innerWidth * 2 - 1; pointer.y = event.clientY / innerHeight * 2 - 1; wake(); }, { passive: true });
  wake();
}

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  try {
    const stage = createStage(canvas, { small: Math.min(innerWidth, innerHeight) < 640 });
    root.classList.toggle('has-stage', !sideways());
    // The page has just grown taller, so go back to the section a shared link asked for.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
    start(stage);
  } catch (error) {
    console.info('Showing the drawn cake instead of the 3D one:', error.message);
  }
}
