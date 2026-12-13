import React from 'react';
import { useSamsungPaint } from '../lib/browserColors';
import './browser-surface.css';

// Samsung's night filter changes CSS and image pixels even with color-scheme:
// dark. A small decorative canvas keeps the authored colors in both modes.
// Leave native controls, labels, hit targets and accessibility semantics intact.
const enabled = typeof window !== 'undefined' && !(navigator as Navigator & { standalone?: boolean }).standalone && useSamsungPaint(navigator.userAgent,
  window.matchMedia('(display-mode: browser)').matches,
  window.matchMedia('(forced-colors: active)').matches);

function paint(canvas: HTMLCanvasElement | null) {
  if (!canvas?.parentElement) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const style = getComputedStyle(canvas.parentElement);
  const colors = style.backgroundImage.match(/(?:rgba?|color|oklab)\([^)]+\)/g);
  if (style.backgroundImage === 'none') {
    ctx.fillStyle = style.backgroundColor;
  } else if (style.backgroundImage.startsWith('linear-gradient(') && colors && colors.length >= 2) {
    const gradient = ctx.createLinearGradient(0, 0, canvas.width === 1 ? 0 : canvas.width, canvas.height === 1 ? 0 : canvas.height);
    // The guest button has a middle stop at 48%. Unsupported gradients
    // should fall back to the existing background, never break the lobby.
    try {
      colors.forEach((color, i) => {
        const offset = colors.length === 3 && i === 1 ? .48 : i / (colors.length - 1);
        gradient.addColorStop(offset, color);
      });
    } catch { return; }
    ctx.fillStyle = gradient;
  } else return;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

export function BrowserSurface({ horizontal = false }: { horizontal?: boolean }) {
  if (!enabled) return null;
  return <canvas aria-hidden="true" className="browser-surface" ref={paint}
    width={horizontal ? 256 : 1} height={horizontal ? 1 : 64} />;
}

// Keep the image as a fallback and reuse the decoded asset without a second fetch.
export function BrowserArtwork({ src, loading }: { src: string; loading: 'lazy' | 'eager' }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const draw = (image: HTMLImageElement) => {
    const layer = canvas.current;
    if (!layer) return;
    layer.width = image.naturalWidth;
    layer.height = image.naturalHeight;
    layer.getContext('2d')?.drawImage(image, 0, 0);
  };
  return <>
    <img src={src} alt="" loading={loading} onLoad={enabled ? event => draw(event.currentTarget) : undefined} />
    {enabled && <canvas className="browser-artwork" aria-hidden="true" ref={canvas} />}
  </>;
}
