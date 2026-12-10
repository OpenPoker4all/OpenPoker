export type ClubChipBadgeSpec = {
  palette: string;
  rim: string;
  emblem: string;
  monogram: string;
};

export type BadgePaletteColors = {
  primary: string;
  rim: string;
  accent: string;
  ink: string;
};

export const BADGE_PALETTE_MAP: Record<string, BadgePaletteColors> = {
  crimson: { primary: '#9e1c2e', rim: '#ff6b7a', accent: '#3d0a12', ink: '#fff5f6' },
  cobalt:  { primary: '#1b4f9c', rim: '#6fb3ff', accent: '#0a1f42', ink: '#f2f8ff' },
  emerald: { primary: '#147a4b', rim: '#6ee2a0', accent: '#072e1c', ink: '#f1fff7' },
  amber:   { primary: '#b56a0e', rim: '#ffd166', accent: '#3d2204', ink: '#fffaf0' },
  violet:  { primary: '#63339e', rim: '#c79dff', accent: '#230e3d', ink: '#f8f3ff' },
  teal:    { primary: '#0f7a7a', rim: '#6ef0e6', accent: '#052e2e', ink: '#f0fffe' },
  coral:   { primary: '#c7432a', rim: '#ff9d82', accent: '#42140b', ink: '#fff6f2' },
  indigo:  { primary: '#333b9e', rim: '#929cff', accent: '#12153d', ink: '#f3f4ff' },
  jade:    { primary: '#1b7a5e', rim: '#78ebb8', accent: '#092e23', ink: '#f2fff9' },
  ruby:    { primary: '#8f1954', rim: '#ff80be', accent: '#36071f', ink: '#fff3f9' },
  gold:    { primary: '#9c7816', rim: '#ffe082', accent: '#362805', ink: '#fffdf2' },
  slate:   { primary: '#445368', rim: '#b4c6de', accent: '#18202b', ink: '#f5f8fc' },
};

const PALETTE_KEYS = Object.keys(BADGE_PALETTE_MAP);
const EMBLEM_KEYS = ['spade', 'heart', 'diamond', 'club', 'crown', 'star', 'bolt', 'shield', 'flame', 'anchor', 'gem', 'hex'];
const RIM_KEYS = ['classic', 'stripe', 'dots', 'notch', 'ring', 'double'];
const TOTAL_COMBOS = PALETTE_KEYS.length * EMBLEM_KEYS.length * RIM_KEYS.length;

export function deriveMonogram(clubName: string | null | undefined, organizerId: number): string {
  const clean = String(clubName || '').replace(/[^A-Za-z0-9\s]/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1 && words[0].length >= 2) return words[0].slice(0, 2).toUpperCase();
  if (words.length === 1 && words[0].length === 1) return words[0].toUpperCase();
  const idStr = String(Math.max(1, Math.trunc(Number(organizerId) || 1)));
  return `C${idStr.slice(-1)}`;
}

export function fallbackClubBadge(organizerId: number, clubName?: string | null): ClubChipBadgeSpec {
  const n = Math.max(1, Math.trunc(Number(organizerId) || 1));
  const i = (Math.imul(n, 2654435761) >>> 0) % TOTAL_COMBOS;
  const palette = PALETTE_KEYS[i % PALETTE_KEYS.length];
  const emblem = EMBLEM_KEYS[Math.floor(i / PALETTE_KEYS.length) % EMBLEM_KEYS.length];
  const rim = RIM_KEYS[Math.floor(i / (PALETTE_KEYS.length * EMBLEM_KEYS.length)) % RIM_KEYS.length];
  return { palette, rim, emblem, monogram: deriveMonogram(clubName, n) };
}

const ACTIVE_CLUB_KEY = 'op:active-club-chip-org';

export function readSelectedClubId(): number | null {
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_CLUB_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSelectedClubId(organizerId: number): void {
  try {
    window.sessionStorage.setItem(ACTIVE_CLUB_KEY, String(organizerId));
  } catch { /* ignore storage restrictions */ }
}
