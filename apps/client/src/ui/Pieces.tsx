import type { BuildingKind } from '@kervan/shared';
import { tint } from '../themes';

export const INK = '#141a2a';

/**
 * Player pieces as small SVG drawings centred on a board corner (≈ 30 units wide).
 * Village = a small house with a pitched roof; city = a compact cluster of two houses around a domed tower.
 * Player colour + gold trim.
 */
export function PieceShape({ kind, color, gold }: { kind: BuildingKind; color: string; gold: string }) {
  const hi = tint(color, 0.22);
  const lo = tint(color, -0.28);
  const line = { stroke: INK, strokeWidth: 1.7, strokeLinejoin: 'round' as const };
  if (kind === 'outpost') {
    return (
      <g>
        <ellipse cx="0" cy="9.5" rx="12.5" ry="3.1" fill="rgba(0,0,0,.35)" />
        {/* walls, with the shaded side wall */}
        <path d="M-8.5 9V-1.5h17V9z" fill={color} {...line} />
        <path d="M8.5 -1.5V9" stroke={lo} strokeWidth="2.6" />
        {/* pitched roof */}
        <path d="M-11.5 -.5L0 -12.5L11.5 -.5z" fill={hi} {...line} />
        <path d="M-5.5 -6.2L0 -11.2" stroke={tint(color, 0.45)} strokeWidth="1.3" strokeLinecap="round" />
        <path d="M-8.5 1.4h17" stroke={gold} strokeWidth="1.8" />
        {/* door + window */}
        <path d="M-5.2 9V4.6a2.2 2.2 0 014.4 0V9z" fill={INK} opacity=".72" />
        <rect x="2.4" y="3.6" width="3.6" height="3.2" rx=".6" fill={INK} opacity=".62" />
        <circle cx="0" cy="-12.9" r="1.9" fill={gold} stroke={INK} strokeWidth=".9" />
      </g>
    );
  }
  return (
    <g>
      <ellipse cx="0" cy="11.5" rx="17" ry="3.4" fill="rgba(0,0,0,.35)" />
      {/* domed tower at the back */}
      <path d="M-4 11V-8.5h8V11z" fill={color} {...line} />
      <path d="M4 -8.5V11" stroke={lo} strokeWidth="2.4" />
      <path d="M-5.2 -8.2a5.2 5.2 0 0110.4 0z" fill={hi} {...line} />
      <path d="M-4 -5.6h8" stroke={gold} strokeWidth="1.8" />
      <rect x="-1.1" y="-3.6" width="2.2" height="4" rx="1.1" fill={INK} opacity=".75" />
      <path d="M0 -13.4v-2.6" stroke={gold} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="0" cy="-17" r="1.7" fill={gold} stroke={INK} strokeWidth=".8" />
      {/* left house */}
      <path d="M-14 10.5V1.5h9.5v9z" fill={color} {...line} />
      <path d="M-16 2.4L-9.25 -5L-2.5 2.4z" fill={hi} {...line} />
      <path d="M-14 4h9.5" stroke={gold} strokeWidth="1.6" />
      <path d="M-11 10.5V7.4a1.8 1.8 0 013.6 0v3.1z" fill={INK} opacity=".72" />
      {/* right house */}
      <path d="M4.5 10.5V3.5H14v7z" fill={color} {...line} />
      <path d="M14 3.5v7" stroke={lo} strokeWidth="2.2" />
      <path d="M2.5 4.4L9.25 -2.4L16 4.4z" fill={hi} {...line} />
      <path d="M4.5 6h9.5" stroke={gold} strokeWidth="1.6" />
      <rect x="7.6" y="7.2" width="3.2" height="2.8" rx=".5" fill={INK} opacity=".62" />
    </g>
  );
}

/** A piece drawn standalone, e.g. in the build dialog. `kind: 'road'` draws a paved strip. */
export function PieceIcon({ kind, color, gold, size = 36 }: { kind: BuildingKind | 'road'; color: string; gold: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-18 -19 36 36" aria-hidden>
      {kind === 'road' ? (
        <g transform="rotate(-30)" strokeLinecap="round">
          <line x1="-13" y1="0" x2="13" y2="0" stroke={INK} strokeWidth="9.5" />
          <line x1="-13" y1="0" x2="13" y2="0" stroke={color} strokeWidth="6" />
          <line x1="-11" y1="0" x2="11" y2="0" stroke={tint(color, 0.35)} strokeWidth="1.6" strokeDasharray="3 3.4" />
        </g>
      ) : (
        <PieceShape kind={kind} color={color} gold={gold} />
      )}
    </svg>
  );
}
