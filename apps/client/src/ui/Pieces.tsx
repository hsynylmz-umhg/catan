import type { BuildingKind, ThemeId } from '@kervan/shared';
import { tint } from '../themes';

export const INK = '#141a2a';

/** Dark outline shared by every piece, in every theme (high contrast on any tile). */
export const OUTLINE = '#0d1220';
const GLASS = '#e8f4ff';
const METAL = '#9aa7bd';
const WOOD = '#9a7448';

interface ShapeProps {
  color: string;
  gold: string;
}

const line = { stroke: OUTLINE, strokeWidth: 2.2, strokeLinejoin: 'round' as const };
const shadow = (rx: number, cy = 10) => <ellipse cx="0" cy={cy} rx={rx} ry="3.1" fill="rgba(0,0,0,.35)" />;
const glint = (c: string) => ({ stroke: tint(c, 0.5), strokeWidth: 1, strokeLinecap: 'round' as const, fill: 'none' });

/** Anatolia: felt yurt with a smoke ring on top and a door curtain. */
function CampYurt({ color, gold }: ShapeProps) {
  const hi = tint(color, 0.22);
  return (
    <g>
      {shadow(13)}
      <path d="M-10 9.5V1h20v8.5z" fill={color} {...line} />
      <path d="M-12.5 1.5a12.5 12 0 0125 0z" fill={hi} {...line} />
      <path d="M-10 4h20" stroke={gold} strokeWidth="1.6" />
      <ellipse cx="0" cy="-10.2" rx="3.4" ry="1.5" fill={OUTLINE} stroke={gold} strokeWidth="1" />
      <path d="M-3.2 9.5V5.6a3.2 3.2 0 016.4 0v3.9z" fill={gold} stroke={OUTLINE} strokeWidth="1.4" />
      <path d="M-8.5 -1.5A9 8 0 01-4 -7.5" {...glint(color)} />
    </g>
  );
}

/** Anatolia: crenellated tower with a wall on either side. */
function CastleTower({ color, gold }: ShapeProps) {
  const hi = tint(color, 0.22);
  const lo = tint(color, -0.28);
  return (
    <g>
      {shadow(17, 11.5)}
      <path d="M-16 11V1.5h32V11z" fill={color} {...line} />
      <path d="M-16 1.5V-1h4v2.5M-9 1.5V-1h4M5 1.5V-1h4M12 1.5V-1h4" stroke={OUTLINE} strokeWidth="2.2" fill="none" />
      <path d="M-5.5 11V-11h11V11z" fill={color} {...line} />
      <path d="M5.5 -11V11" stroke={lo} strokeWidth="2.4" />
      <path d="M-6.8 -11v-5h3.6v2.4h2.4v-2.4h2.4v2.4h2.4v-2.4h3.6v5z" fill={hi} {...line} />
      <path d="M-5.5 -6.5h11" stroke={gold} strokeWidth="1.6" />
      <path d="M-2.4 11V5.8a2.4 2.4 0 014.8 0V11z" fill={OUTLINE} opacity=".78" />
      <rect x="-1" y="-4.2" width="2" height="4" rx="1" fill={OUTLINE} opacity=".7" />
      <path d="M-3.6 -14.6V-9" {...glint(color)} />
    </g>
  );
}

/** Archipelago: thatched hut on stilts. */
function Bungalow({ color, gold }: ShapeProps) {
  const hi = tint(color, 0.22);
  return (
    <g>
      {shadow(13, 11)}
      <path d="M-7 4.5V11M0 4.5V11M7 4.5V11" stroke={OUTLINE} strokeWidth="3.4" strokeLinecap="round" />
      <path d="M-7 4.5V11M0 4.5V11M7 4.5V11" stroke={WOOD} strokeWidth="1.2" strokeLinecap="round" />
      <path d="M-10 5.2V3.4h20v1.8z" fill={WOOD} {...line} />
      <path d="M-8 3.4V-4h16v7.4z" fill={color} {...line} />
      <path d="M-13 -2.6L0 -13.5L13 -2.6z" fill={hi} {...line} />
      <path d="M-8 -.2h16" stroke={gold} strokeWidth="1.6" />
      <path d="M-3 -6.5L0 -10.5M3 -6.5L3 -9" stroke={tint(hi, -0.25)} strokeWidth="1" strokeLinecap="round" />
      <path d="M-2.4 3.4V.6a2.4 2.4 0 014.8 0v2.8z" fill={OUTLINE} opacity=".75" />
      <path d="M-9 -4.6L-3 -10.4" {...glint(color)} />
    </g>
  );
}

/** Archipelago: lighthouse flanked by two houses. */
function HarbourCity({ color, gold }: ShapeProps) {
  const hi = tint(color, 0.22);
  const lo = tint(color, -0.28);
  return (
    <g>
      {shadow(17, 11.5)}
      <path d="M-14.5 10.5V3h9.5v7.5z" fill={color} {...line} />
      <path d="M-16.5 3.4L-9.75 -3.5L-3 3.4z" fill={hi} {...line} />
      <path d="M5 10.5V3h9.5v7.5z" fill={color} {...line} />
      <path d="M14.5 3v7.5" stroke={lo} strokeWidth="2.2" />
      <path d="M3 3.4L9.75 -3.5L16.5 3.4z" fill={hi} {...line} />
      <path d="M-3.8 11L-2.6 -9H2.6L3.8 11z" fill={color} {...line} />
      <path d="M-3.3 4h6.6" stroke={gold} strokeWidth="2" />
      <path d="M-3 -2.6h6" stroke={tint(color, 0.5)} strokeWidth="1.6" />
      <rect x="-3.4" y="-14" width="6.8" height="5" rx="1" fill="#ffe9a0" {...line} />
      <path d="M-4.6 -14L0 -18.2L4.6 -14z" fill={hi} {...line} />
      <path d="M-1.4 11V8a1.4 1.4 0 012.8 0V11z" fill={OUTLINE} opacity=".75" />
    </g>
  );
}

/** Space: frosted glass dome on a metal ring. */
function Habitat({ color, gold }: ShapeProps) {
  const lo = tint(color, -0.28);
  return (
    <g>
      {shadow(14, 11)}
      <path d="M-10.5 8V-4.5h21V8z" fill={color} {...line} />
      <path d="M10.5 -4.5V8" stroke={lo} strokeWidth="2.6" />
      <path d="M-10.5 -4.5a10.5 8 0 0121 0z" fill={GLASS} fillOpacity=".85" {...line} />
      <path d="M-7 -6.5A7.5 6 0 01-2.5 -10.5" {...glint(GLASS)} stroke="#fff" />
      <ellipse cx="0" cy="8.4" rx="13" ry="3" fill={lo} {...line} />
      <path d="M-11 8.2Q0 11.2 11 8.2" stroke={METAL} strokeWidth="1.2" fill="none" />
      <circle cx="0" cy="-12.6" r="1.2" fill={gold} stroke={OUTLINE} strokeWidth="1" />
    </g>
  );
}

/** Space: three slim towers with glass tops. */
function Metropolis({ color, gold }: ShapeProps) {
  const lo = tint(color, -0.28);
  return (
    <g>
      {shadow(17, 11.5)}
      <ellipse cx="0" cy="10.6" rx="16.5" ry="3.4" fill={METAL} {...line} />
      <path d="M-13 10V-1h7.5v11z" fill={color} {...line} />
      <path d="M-13 -1a3.75 4.2 0 017.5 0z" fill={GLASS} fillOpacity=".85" {...line} />
      <path d="M5.5 10V1h7.5v9z" fill={color} {...line} />
      <path d="M13 1v9" stroke={lo} strokeWidth="2.2" />
      <path d="M5.5 1a3.75 4.2 0 017.5 0z" fill={GLASS} fillOpacity=".85" {...line} />
      <path d="M-3.4 10V-9h6.8v19z" fill={color} {...line} />
      <path d="M3.4 -9V10" stroke={lo} strokeWidth="2.2" />
      <path d="M-3.4 -9a3.4 5 0 016.8 0z" fill={GLASS} fillOpacity=".85" {...line} />
      <path d="M0 -14v-3.6" stroke={gold} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="0" cy="-18" r="1.5" fill={gold} stroke={OUTLINE} strokeWidth=".9" />
      <path d="M-3.4 -3h6.8M-3.4 2h6.8" stroke={gold} strokeWidth="1.4" />
      <path d="M-9.2 3.6h0M-9.2 6.6h0M9.2 5h0M9.2 8h0" stroke={GLASS} strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

const SHAPES: Record<ThemeId, Record<BuildingKind, (p: ShapeProps) => JSX.Element>> = {
  anatolia: { outpost: CampYurt, keep: CastleTower },
  archipelago: { outpost: Bungalow, keep: HarbourCity },
  space: { outpost: Habitat, keep: Metropolis },
};

/**
 * Player pieces as small SVG drawings centred on a board corner (≈ 30 units wide), one pair per theme.
 * Player colour on the body, dark outline, gold trim. Kept deliberately simple so any device draws them cheaply.
 */
export function PieceShape({ kind, color, gold, theme }: { kind: BuildingKind; color: string; gold: string; theme: ThemeId }) {
  const Shape = SHAPES[theme][kind];
  return <Shape color={color} gold={gold} />;
}

/** A piece drawn standalone, e.g. in the build dialog. `kind: 'road'` draws a paved strip. */
export function PieceIcon({ kind, color, gold, theme, size = 36 }: { kind: BuildingKind | 'road'; color: string; gold: string; theme: ThemeId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-18 -19 36 36" aria-hidden>
      {kind === 'road' ? (
        <g transform="rotate(-30)" strokeLinecap="round">
          <line x1="-13" y1="0" x2="13" y2="0" stroke={INK} strokeWidth="9.5" />
          <line x1="-13" y1="0" x2="13" y2="0" stroke={color} strokeWidth="6" />
          <line x1="-11" y1="0" x2="11" y2="0" stroke={tint(color, 0.35)} strokeWidth="1.6" strokeDasharray="3 3.4" />
        </g>
      ) : (
        <PieceShape kind={kind} color={color} gold={gold} theme={theme} />
      )}
    </svg>
  );
}
