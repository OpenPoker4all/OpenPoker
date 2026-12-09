import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeTarget } from '../../lib/homeContent';
import { stepSlide } from '../../lib/homeContent';
import { DESKTOP_HERO_INTERVAL_MS, slideAt, type DesktopHeroSlide } from '../../lib/desktopHero';
import type { Season } from '../../lib/season';
import { SeasonalLayer } from './SeasonalLayer';

type Props = { slides: readonly DesktopHeroSlide[]; onTarget: (target: HomeTarget) => void; season?: Season };

const PHONE = '(max-width: 760px)';
const REDUCED = '(prefers-reduced-motion: reduce)';

const matches = (query: string) => typeof window !== 'undefined' && window.matchMedia(query).matches;

/** Pixels between two neighbouring slides in the scroller (slide width plus the gap). */
function strideOf(track: HTMLElement): number {
  const [a, b] = Array.from(track.children) as HTMLElement[];
  return a && b ? b.offsetLeft - a.offsetLeft : track.clientWidth;
}

/**
 * The desktop home hero: campaigns in a snap scroller, the active one lined up with the sections
 * below and its neighbours dimmed in the side gutters. Arrows, dots and the arrow keys move it;
 * it moves on by itself every few seconds, except on hover or focus, in a hidden tab and under
 * reduced motion. The phone shows the first campaign only, as before.
 */
export function HeroCarousel({ slides, onTarget, season }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const hovered = useRef(false);
  const focused = useRef(false);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  activeRef.current = active;
  const count = slides.length;

  const go = useCallback((index: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: index * strideOf(track), behavior: matches(REDUCED) ? 'auto' : 'smooth' });
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setActive(slideAt(track.scrollLeft, strideOf(track), count)));
    };
    track.addEventListener('scroll', onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); track.removeEventListener('scroll', onScroll); };
  }, [count]);

  useEffect(() => {
    if (matches(REDUCED) || matches(PHONE) || count < 2) return;
    const timer = window.setInterval(() => {
      if (hovered.current || focused.current || document.visibilityState !== 'visible') return;
      go(stepSlide(activeRef.current, 1, count));
    }, DESKTOP_HERO_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [count, go]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    go(stepSlide(active, e.key === 'ArrowRight' ? 1 : -1, count));
  };

  // Hover and focus each hold the carousel; focus lets go only when it leaves the whole carousel.
  const onBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = false;
  };

  return (
    <div
      className="hf-carousel"
      role="region"
      aria-roledescription="carousel"
      aria-label="Campaigns"
      onKeyDown={onKeyDown}
      onMouseEnter={() => { hovered.current = true; }}
      onMouseLeave={() => { hovered.current = false; }}
      onFocus={() => { focused.current = true; }}
      onBlur={onBlur}
    >
      <div className="hf-carousel-track" ref={trackRef}>
        {slides.map((s, i) => {
          const on = i === active;
          return (
            <button
              key={s.key}
              type="button"
              className={`hf-hero hf-slide fit-${s.fit}` + (on ? ' on' : '')}
              style={s.bg ? { background: s.bg } : undefined}
              tabIndex={on ? 0 : -1}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${s.kicker}, ${s.title.join(' ')}. ${s.cta}`}
              onClick={() => (on ? onTarget(s.target) : go(i))}
            >
              <img src={s.art} alt="" loading={i === 0 ? 'eager' : 'lazy'} />
              <span className="hf-hero-copy">
                <small>{s.kicker}</small>
                <strong>{s.title.map((line, k) => <React.Fragment key={k}>{k > 0 && <br />}{line}</React.Fragment>)}</strong>
                <em>{s.sub}</em>
                <span className="hf-hero-cta" aria-hidden="true">{s.cta}</span>
              </span>
              <span className="hf-sheen" aria-hidden="true" />
              {s.chip && <span className="hf-chip"><i aria-hidden="true" />{s.chip}</span>}
            </button>
          );
        })}
      </div>
      {season && <SeasonalLayer season={season} />}
      <button type="button" className="hf-carousel-arrow prev" aria-label="Previous campaign" onClick={() => go(stepSlide(active, -1, count))} />
      <button type="button" className="hf-carousel-arrow next" aria-label="Next campaign" onClick={() => go(stepSlide(active, 1, count))} />
      <div className="hf-carousel-dots" role="tablist" aria-label="Choose a campaign">
        {slides.map((s, i) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-label={s.kicker === 'Cash games' ? s.title.join(' ') : s.kicker}
            className={i === active ? 'on' : undefined}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </div>
  );
}
