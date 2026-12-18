import { paint, samsungPaintEnabled } from './BrowserSurface';

// Samsung's night filter darkens CSS fills, so a red, green or orange button
// turns brown on the phone. brand-colors.css marks those fills with --op-fill;
// each one gets the decorative canvas the login's guest button already uses.
// Labels stay native white text, which the filter leaves alone.
// Pills drawn inside a larger card button (Join, Play now) are painted as controls too.
const CONTROLS = 'button, a, [role="button"], [role="tab"], .p-jump-go, .mc-pill';
const SURFACE_CLASS = 'op-auto-surface';

function ownSurface(control: Element) {
  return control.querySelector(':scope > canvas.browser-surface');
}

// Repaint only when the fill changed; class flips are frequent on live pages.
function repaint(canvas: HTMLCanvasElement, fill: string) {
  if (canvas.dataset.fill === fill) return;
  canvas.dataset.fill = fill;
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  paint(canvas);
}

function surface(control: Element) {
  const existing = ownSurface(control);
  if (existing && !existing.classList.contains(SURFACE_CLASS)) return;
  const style = getComputedStyle(control);
  if (style.getPropertyValue('--op-fill').trim() === '') {
    existing?.remove();
    return;
  }
  if (existing) {
    repaint(existing as HTMLCanvasElement, style.backgroundImage);
    return;
  }
  // Positioned controls already hold the canvas; static ones get position: relative in CSS.
  if (style.position === 'static') (control as HTMLElement).dataset.opSurface = 'static';
  const canvas = document.createElement('canvas');
  canvas.className = `browser-surface ${SURFACE_CLASS}`;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = 1;
  canvas.height = 64;
  control.prepend(canvas);
  repaint(canvas, style.backgroundImage);
}

function scan(root: Element) {
  if (root.matches(CONTROLS)) surface(root);
  root.querySelectorAll(CONTROLS).forEach(surface);
}

const droppedSurface = (nodes: NodeList) =>
  Array.from(nodes).some((node) => node instanceof HTMLCanvasElement && node.classList.contains(SURFACE_CLASS));

export function installAutoSurfaces(root: HTMLElement | null = document.getElementById('root')) {
  if (!samsungPaintEnabled || !root) return;
  const subtrees = new Set<Element>();
  const controls = new Set<Element>();
  let frame = 0;
  const flush = () => {
    frame = 0;
    subtrees.forEach((node) => { if (node.isConnected) scan(node); });
    controls.forEach((node) => { if (node.isConnected && node.matches(CONTROLS)) surface(node); });
    subtrees.clear();
    controls.clear();
  };
  const schedule = () => { frame ||= requestAnimationFrame(flush); };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if ((record.target as Element).matches(CONTROLS)) controls.add(record.target as Element);
        continue;
      }
      record.addedNodes.forEach((node) => { if (node instanceof Element && !node.classList.contains(SURFACE_CLASS)) subtrees.add(node); });
      // React writes a lone text label with textContent, which drops the canvas.
      if (droppedSurface(record.removedNodes)) controls.add(record.target as Element);
    }
    if (subtrees.size || controls.size) schedule();
  }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  subtrees.add(root);
  schedule();
}
