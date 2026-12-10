import React from 'react';
import {
  BADGE_PALETTE_MAP,
  fallbackClubBadge,
  type ClubChipBadgeSpec,
} from '../lib/clubChipBadge';
import '../club-chip-badge.css';

function renderRim(rim: string, color: string) {
  switch (rim) {
    case 'stripe':
      return (
        <g stroke={color} strokeWidth="2.8" strokeLinecap="butt">
          <line x1="16" y1="1.5" x2="16" y2="5.2" />
          <line x1="16" y1="26.8" x2="16" y2="30.5" />
          <line x1="1.5" y1="16" x2="5.2" y2="16" />
          <line x1="26.8" y1="16" x2="30.5" y2="16" />
          <line x1="5.7" y1="5.7" x2="8.4" y2="8.4" />
          <line x1="23.6" y1="23.6" x2="26.3" y2="26.3" />
          <line x1="26.3" y1="5.7" x2="23.6" y2="8.4" />
          <line x1="8.4" y1="23.6" x2="5.7" y2="26.3" />
        </g>
      );
    case 'dots':
      return (
        <g fill={color}>
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return <circle key={deg} cx={16 + Math.cos(rad) * 12.6} cy={16 + Math.sin(rad) * 12.6} r="1.45" />;
          })}
        </g>
      );
    case 'notch':
      return (
        <circle
          cx="16"
          cy="16"
          r="13.2"
          fill="none"
          stroke={color}
          strokeWidth="2.4"
          strokeDasharray="4.2 4.1"
        />
      );
    case 'ring':
      return (
        <circle
          cx="16"
          cy="16"
          r="13.4"
          fill="none"
          stroke={color}
          strokeWidth="1.9"
        />
      );
    case 'double':
      return (
        <g fill="none" stroke={color}>
          <circle cx="16" cy="16" r="13.8" strokeWidth="1.2" />
          <circle cx="16" cy="16" r="11.4" strokeWidth="1.2" strokeDasharray="3 2.5" />
        </g>
      );
    default: // classic casino 6-bar chip rim
      return (
        <circle
          cx="16"
          cy="16"
          r="13.1"
          fill="none"
          stroke={color}
          strokeWidth="2.6"
          strokeDasharray="5.8 7.9"
        />
      );
  }
}

function renderEmblem(emblem: string, color: string) {
  switch (emblem) {
    case 'spade':
      return <path d="M16 7.5c-2.6 3.2-5.4 5.2-5.4 7.8a3.1 3.1 0 0 0 4.6 2.7l-1.1 3.2h3.8l-1.1-3.2a3.1 3.1 0 0 0 4.6-2.7c0-2.6-2.8-4.6-5.4-7.8Z" fill={color} opacity="0.22" />;
    case 'heart':
      return <path d="M16 22.8s-6.2-3.9-6.2-8a3.4 3.4 0 0 1 6.2-1.9 3.4 3.4 0 0 1 6.2 1.9c0 4.1-6.2 8-6.2 8Z" fill={color} opacity="0.22" />;
    case 'diamond':
      return <polygon points="16,7.4 22.6,16 16,24.6 9.4,16" fill={color} opacity="0.24" />;
    case 'club':
      return (
        <g fill={color} opacity="0.22">
          <circle cx="16" cy="11.4" r="3" />
          <circle cx="12.6" cy="15.8" r="3" />
          <circle cx="19.4" cy="15.8" r="3" />
          <path d="M14.7 17.5h2.6l.9 4h-4.4Z" />
        </g>
      );
    case 'crown':
      return <path d="M9.5 20.5 11 11.5l5 3.6 5-3.6 1.5 9Z" fill={color} opacity="0.24" />;
    case 'star':
      return <polygon points="16,7.6 18.4,12.8 24,13.4 19.7,17.2 20.9,22.8 16,19.9 11.1,22.8 12.3,17.2 8,13.4 13.6,12.8" fill={color} opacity="0.23" />;
    case 'bolt':
      return <polygon points="17.5,7.4 10.6,17 15.6,17 14.2,24.6 21.4,14.8 16.4,14.8" fill={color} opacity="0.24" />;
    case 'shield':
      return <path d="M16 7.6 22.2 10v5.6c0 4-2.6 6.8-6.2 8.4-3.6-1.6-6.2-4.4-6.2-8.4V10Z" fill={color} opacity="0.22" />;
    case 'flame':
      return <path d="M16.4 7.6c2.6 3 4.8 5.4 4.8 8.7a5.2 5.2 0 1 1-10.4 0c0-2.5 1.5-4.8 3.2-6.5-.2 1.8.8 2.9 1.6 3.3-.4-2 .2-3.9.8-5.5Z" fill={color} opacity="0.23" />;
    case 'anchor':
      return <path d="M16 8.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-1 4.5h2v7.8a4.6 4.6 0 0 0 3.4-3.3h2a6.6 6.6 0 0 1-12.8 0h2a4.6 4.6 0 0 0 3.4 3.3Z" fill={color} opacity="0.23" />;
    case 'gem':
      return <polygon points="12,9.5 20,9.5 23.2,14.2 16,23.4 8.8,14.2" fill={color} opacity="0.24" />;
    default: // hex
      return <polygon points="16,7.8 22.8,11.9 22.8,20.1 16,24.2 9.2,20.1 9.2,11.9" fill={color} opacity="0.23" />;
  }
}

export function ClubChipBadge({
  badge,
  organizerId,
  clubName,
  size = 18,
  className = '',
}: {
  badge?: ClubChipBadgeSpec | null;
  organizerId: number;
  clubName?: string | null;
  size?: number;
  className?: string;
}) {
  const resolved = badge || fallbackClubBadge(organizerId, clubName);
  const colors = BADGE_PALETTE_MAP[resolved.palette] || BADGE_PALETTE_MAP.crimson;
  const label = `${clubName || `Club #${organizerId}`} chip badge`;
  const fontSize = resolved.monogram.length > 1 ? 10.2 : 11.8;

  return (
    <span
      className={`ccb-badge${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      title={label}
      aria-label={label}
      role="img"
    >
      <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
        <circle cx="16" cy="16" r="15" fill={colors.primary} stroke={colors.accent} strokeWidth="1.2" />
        {renderRim(resolved.rim, colors.rim)}
        <circle cx="16" cy="16" r="9.6" fill={colors.accent} stroke={colors.rim} strokeWidth="0.9" strokeOpacity="0.85" />
        {renderEmblem(resolved.emblem, colors.rim)}
        <text
          x="16"
          y="16.4"
          textAnchor="middle"
          dominantBaseline="central"
          fill={colors.ink}
          fontSize={fontSize}
          fontWeight="800"
          fontFamily="system-ui, -apple-system, sans-serif"
          letterSpacing="-0.3"
        >
          {resolved.monogram}
        </text>
      </svg>
    </span>
  );
}
