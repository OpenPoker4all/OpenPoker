import React from 'react';
import { artworkSize, useSamsungPaint } from '../lib/browserColors';
import './browser-surface.css';

// Samsung's night filter changes CSS and image pixels even with color-scheme:
// dark. A small decorative canvas keeps the authored colors in both modes.
// Leave native controls, labels, hit targets and accessibility semantics intact.
export const samsungPaintEnabled = typeof window !== 'undefined' && !(navigator as Navigator & { standalone?: boolean }).standalone && useSamsungPaint(navigator.userAgent,
  window.matchMedia('(display-mode: browser)').matches,
  window.matchMedia('(forced-colors: active)').matches);
const enabled = samsungPaintEnabled;

export function paint(canvas: HTMLCanvasElement | null) {
  if (!canvas?.parentElement) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const style = getComputedStyle(canvas.parentElement);
  if (canvas.parentElement.classList.contains('table-menu-btn')) {
    ctx.fillStyle = '#f0c35a';
    for (const y of [0, 5, 10]) ctx.fillRect(0, y, canvas.width, 2);
    return;
  }
  // Match only the default portrait gradient. Custom room art stays native.
  if (canvas.parentElement.classList.contains('table-screen')) {
    if (!style.backgroundImage.startsWith('radial-gradient(at 50% 45%, rgb(48, 48, 46)')) return;
    const gradient = ctx.createRadialGradient(48, 28.8, 0, 48, 28.8, 71);
    gradient.addColorStop(0, '#30302e');
    gradient.addColorStop(.7, '#171717');
    gradient.addColorStop(1, '#030303');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }
  // Approximate the layered phone tournament and casino backgrounds on a
  // small backing store. Reuse the status accent from the current row.
  const casino = canvas.parentElement.classList.contains('ca-banner');
  if (casino || canvas.parentElement.classList.contains('me-row')) {
    const base = ctx.createLinearGradient(0, 0, casino ? 0 : canvas.width, canvas.height);
    base.addColorStop(0, casino ? '#1c1426' : '#2c2d31');
    base.addColorStop(casino ? 1 : .75, casino ? '#120c1a' : '#121317');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const x = casino ? canvas.width : 0;
    const tint = ctx.createRadialGradient(x, 0, 0, x, 0, canvas.width * .66);
    tint.addColorStop(0, casino ? 'rgba(150,70,220,.28)' : style.getPropertyValue('--me-accent-soft').trim());
    tint.addColorStop(1, 'transparent');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }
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

export function BrowserSurface({ horizontal = false, panel = false }: { horizontal?: boolean; panel?: boolean }) {
  if (!enabled) return null;
  return <canvas aria-hidden="true" className="browser-surface" ref={paint}
    width={panel ? 96 : horizontal ? 256 : 1} height={horizontal ? 1 : 64} />;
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

// Keep the real image until a successful draw. The same layout rules apply to
// the canvas, including object-fit, animations and the image's accessible name.
type ArtProps = Pick<React.ImgHTMLAttributes<HTMLImageElement>, 'className' | 'loading' | 'decoding' | 'fetchPriority' | 'onError'> & {
  src: string; alt: string; onAnimationEnd?: () => void; width?: number; height?: number;
};

export function ProtectedImage(props: ArtProps) {
  if (!enabled) return <img {...props} />;
  return <PaintedImage key={props.src} {...props} />;
}

export function TournamentChipArt({ art }: { art: string }) {
  if (!enabled) return null;
  return <PaintedImage className="phone-chip-art" src={`/assets/tournaments/chip-${art}.webp`} alt="" />;
}

export function PhoneMenuIcon() {
  return enabled ? <canvas aria-hidden="true" className="browser-menu" width={18} height={12} ref={paint} /> : null;
}

export function PhoneRail() {
  if (!enabled) return null;
  return <PaintedImage className="phone-rail" src="/assets/tables/skins/portrait/phone-table-3d.svg" alt="" width={400} height={720} />;
}

function PaintedImage(props: ArtProps) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  function draw(image: HTMLImageElement) {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const size = props.src.endsWith('.svg') && props.width && props.height
      ? artworkSize(props.width, props.height, window.devicePixelRatio)
      : artworkSize(image.naturalWidth, image.naturalHeight, 1);
    if (!size) return;
    [canvas.width, canvas.height] = size;
    ctx.drawImage(image, 0, 0, ...size);
    canvas.classList.add('painted');
  }
  return <>
    <img {...props} onLoad={event => draw(event.currentTarget)} />
    <canvas ref={ref} className={'browser-image ' + (props.className || '')}
      role={props.alt ? 'img' : undefined} aria-label={props.alt || undefined}
      aria-hidden={!props.alt} onAnimationEnd={props.onAnimationEnd} />
  </>;
}

// Samsung can also turn dark lettering white over the restored gold background.
export function GoldSurfaceLabel({ children }: { children: React.ReactNode }) {
  if (!enabled) return <>{children}</>;
  return <><BrowserSurface panel /><span className="gold-surface-label">{children}</span></>;
}
