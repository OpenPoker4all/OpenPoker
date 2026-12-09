import React from 'react';

/** A trophy's painted art (public/assets/trophies/<id>.webp), square, with rounded corners. */
export function TrophyCup({ id, size = 64 }: { id: string; size?: number }) {
  return (
    <img
      src={`/assets/trophies/${id}.webp`}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      className="trophy-cup"
      style={{ borderRadius: Math.round(size * 0.18), objectFit: 'cover', flexShrink: 0 }}
    />
  );
}
