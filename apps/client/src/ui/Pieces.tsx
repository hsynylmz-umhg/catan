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

// ---------------------------------------------------------------- sea pieces (side view, waterline at y = 6)

const ripple = (rx: number, space: boolean) =>
  space ? <ellipse cx="0" cy="11" rx={rx} ry="2.6" fill="#46e0d8" opacity=".35" /> : <ellipse cx="0" cy="7.5" rx={rx} ry="2.6" fill="#fff" opacity=".35" />;

/** Anatolia: small galley with one square sail and oars. */
function Galley({ color, gold }: ShapeProps) {
  const lo = tint(color, -0.3);
  return (
    <g>
      {ripple(15, false)}
      <path d="M-10 4l-2 6M-5 4l-2 6M0 4l-2 6M5 4l-2 6" stroke={OUTLINE} strokeWidth="1.3" strokeLinecap="round" />
      <path d="M-14 1.5H13.5L9.5 7.5H-10.5z" fill={color} {...line} />
      <path d="M13.5 1.5l3-4" stroke={OUTLINE} strokeWidth="2" strokeLinecap="round" />
      <path d="M-14 1.5Q-16.5 -3 -13 -5.5" fill="none" stroke={gold} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M-13 3.6H12" stroke={gold} strokeWidth="1.3" />
      <path d="M0 1.5V-15" stroke={OUTLINE} strokeWidth="2" />
      <path d="M-7.5 -12.5Q0 -14 7.5 -12.5Q8.5 -6.5 7.5 -1Q0 -2.4 -7.5 -1Q-8.5 -6.5 -7.5 -12.5z" fill="#f3e8d0" {...line} strokeWidth="1.6" />
      <path d="M-7.9 -7.2Q0 -8.4 7.9 -7.2" stroke={color} strokeWidth="2.6" fill="none" />
      <path d="M-10.5 7.5H9.5" stroke={lo} strokeWidth="1.4" />
    </g>
  );
}

/** Archipelago: outrigger canoe with a triangular sail. */
function Canoe({ color, gold }: ShapeProps) {
  return (
    <g>
      {ripple(16, false)}
      <path d="M-7 4.5L-6 9.5M6 4.5L5 9.5" stroke={OUTLINE} strokeWidth="1.4" />
      <path d="M-10 9.5H10" stroke={WOOD} strokeWidth="3.2" strokeLinecap="round" />
      <path d="M-10 9.5H10" stroke={OUTLINE} strokeWidth=".8" strokeOpacity=".6" />
      <path d="M-16 1Q0 4 16 1Q12 7.5 0 7.5Q-12 7.5 -16 1z" fill={color} {...line} />
      <path d="M-12 3.4Q0 5.4 12 3.4" stroke={gold} strokeWidth="1.3" fill="none" />
      <path d="M-1 2V-15" stroke={OUTLINE} strokeWidth="1.8" />
      <path d="M0 -14.5Q9 -7 12 0.5L0 0.5z" fill="#fff6dc" {...line} strokeWidth="1.6" />
      <path d="M0 -8.5Q5 -4.5 7.5 0.5" stroke={color} strokeWidth="2" fill="none" />
    </g>
  );
}

/** Space: shuttle hovering over its glow. */
function Shuttle({ color, gold }: ShapeProps) {
  const lo = tint(color, -0.3);
  return (
    <g>
      {ripple(12, true)}
      <path d="M-16 -1.5l-5 -1.4v4.6l5 -1.4z" fill="#ffb347" opacity=".9" />
      <path d="M-5 1.5L-12 8.5H-4L3 1.5z" fill={lo} {...line} strokeWidth="1.6" />
      <path d="M-15.5 -5.5V3H9Q16 2.5 17 -1Q15 -5 8 -5.5z" fill={color} {...line} />
      <path d="M-15.5 -5.5L-12.5 -12H-8.5L-7.5 -5.5" fill={lo} {...line} strokeWidth="1.6" />
      <path d="M3.5 -5.2Q8.5 -9 13 -3.4L4 -3.4z" fill={GLASS} fillOpacity=".9" {...line} strokeWidth="1.4" />
      <path d="M-14 -.8H8" stroke={gold} strokeWidth="1.4" />
      <path d="M-15.5 -4.5v6.5" stroke={METAL} strokeWidth="1.2" />
    </g>
  );
}

const SHIPS: Record<ThemeId, (p: ShapeProps) => JSX.Element> = { anatolia: Galley, archipelago: Canoe, space: Shuttle };

/** A player's ship, drawn upright at a sea edge (same scale as the buildings). */
export function ShipShape({ color, gold, theme }: { color: string; gold: string; theme: ThemeId }) {
  const Shape = SHIPS[theme];
  return <Shape color={color} gold={gold} />;
}

/** The pirate: tarred hull, black sails, a bone-white emblem. Fixed colours in every theme. */
export function PirateShape({ space }: { space: boolean }) {
  const hull = '#3a2a22';
  const sail = '#151517';
  const bone = '#e6dcc2';
  return (
    <g>
      {ripple(18, space)}
      <path d="M-17 0H17L12 8H-12z" fill={hull} {...line} />
      <path d="M-17 0V-5H-10V0" fill={hull} {...line} />
      <path d="M-15.5 2.6H14" stroke={bone} strokeWidth="1.2" />
      <path d="M17 0l5 -5" stroke={OUTLINE} strokeWidth="2" strokeLinecap="round" />
      <path d="M1 0V-21M-8 0V-13" stroke={OUTLINE} strokeWidth="2" />
      <path d="M-7 -19.5Q1 -21 9 -19.5Q10 -11 9 -3Q1 -4.6 -7 -3Q-8 -11 -7 -19.5z" fill={sail} {...line} strokeWidth="1.6" />
      <path d="M-14 -12Q-8 -13 -3 -12Q-2.5 -7.5 -3 -3.5Q-8 -4.5 -14 -3.5z" fill={sail} {...line} strokeWidth="1.4" />
      <circle cx="1" cy="-13" r="3" fill={bone} />
      <path d="M-2.5 -8.5L4.5 -5M4.5 -8.5L-2.5 -5" stroke={bone} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="0" cy="-13.3" r=".8" fill={sail} />
      <circle cx="2" cy="-13.3" r=".8" fill={sail} />
      <path d="M1 -21l5 1.6 -5 1.4z" fill={sail} />
    </g>
  );
}

/** A piece drawn standalone, e.g. in the build dialog. `kind: 'road'` draws a paved strip. */
export function PieceIcon({ kind, color, gold, theme, size = 36 }: { kind: BuildingKind | 'road' | 'ship'; color: string; gold: string; theme: ThemeId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-18 -19 36 36" aria-hidden>
      {kind === 'ship' ? (
        <g transform="translate(0 2) scale(.95)">
          <ShipShape color={color} gold={gold} theme={theme} />
        </g>
      ) : kind === 'road' ? (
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

// ---------------------------------------------------------------- Muhafızlar (Wardens) pieces

/**
 * A knight: a round shield token in the player's colour with a helm, and one to three gold chevrons for its level.
 * Inactive knights are greyed and dimmed (a sleeping knight); active ones get a bright gold rim.
 */
export function KnightShape({ color, gold, level, active }: { color: string; gold: string; level: 1 | 2 | 3; active: boolean }) {
  const body = active ? color : tint(color, -0.15);
  return (
    <g opacity={active ? 1 : 0.78} style={active ? undefined : { filter: 'saturate(.35)' }}>
      {shadow(10, 11)}
      <path d="M-10 -9h20v7c0 7-4.6 11.5-10 13.5C-4.6 9.5-10 5-10-2z" fill={body} {...line} />
      {active && <path d="M-10 -9h20v7c0 7-4.6 11.5-10 13.5C-4.6 9.5-10 5-10-2z" fill="none" stroke={gold} strokeWidth="1.6" transform="scale(.82) translate(0 .6)" />}
      {/* helm */}
      <path d="M-4.6 -1.5v-3a4.6 4.6 0 019.2 0v3z" fill={active ? '#eef0f4' : '#a8abb4'} stroke={OUTLINE} strokeWidth="1.3" />
      <path d="M-4.6 -3.2h9.2" stroke={OUTLINE} strokeWidth="1.1" />
      {/* level chevrons */}
      {Array.from({ length: level }, (_, i) => (
        <path key={i} d={`M-5 ${1.6 + i * 3}l5 2.4 5-2.4`} fill="none" stroke={gold} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {!active && <text x="8" y="-9" fontSize="7" fontWeight="800" fill="#fff" stroke={OUTLINE} strokeWidth=".6">z</text>}
    </g>
  );
}

/** A city wall: a crenellated ring around the corner, drawn under the keep. */
export function WallShape({ color }: { color: string }) {
  const lo = tint(color, -0.35);
  return (
    <g>
      <circle r="19" fill="none" stroke={OUTLINE} strokeWidth="8.5" />
      <circle r="19" fill="none" stroke={lo} strokeWidth="6" />
      <circle r="19" fill="none" stroke={tint(color, 0.15)} strokeWidth="3.4" strokeDasharray="4.2 3.2" />
    </g>
  );
}

/** Metropolis crown floating over a keep, in the track's colour. */
export function CrownShape({ color, gold }: { color: string; gold: string }) {
  return (
    <g>
      <path d="M-8 3L-9 -5L-4.5 -1.5L0 -7.5L4.5 -1.5L9 -5L8 3z" fill={gold} stroke={OUTLINE} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M-8 3h16v2.6H-8z" fill={color} stroke={OUTLINE} strokeWidth="1.3" />
      <circle cx="0" cy="-7.5" r="1.4" fill={color} stroke={OUTLINE} strokeWidth=".8" />
    </g>
  );
}

/** The merchant: a robed figure with a pack, ringed in its owner's colour. */
export function MerchantShape({ ring }: { ring: string }) {
  return (
    <g>
      {shadow(10, 11)}
      <circle cy="1" r="12" fill="rgba(0,0,0,.22)" stroke={ring} strokeWidth="2.6" />
      <path d="M-6 10Q-7 -1 0 -2.5Q7 -1 6 10z" fill="#c2873e" {...line} strokeWidth="1.6" />
      <circle cy="-6" r="3.6" fill="#e9c9a0" stroke={OUTLINE} strokeWidth="1.4" />
      <path d="M-4 -8.2Q0 -12 4 -8.2" fill="#7b3f20" stroke={OUTLINE} strokeWidth="1.2" />
      <rect x="3" y="-1" width="6" height="7" rx="1.4" fill="#8a5f3a" stroke={OUTLINE} strokeWidth="1.3" />
    </g>
  );
}

/** The invading fleet on the event track: a long dark raider (space: a jagged rock). Fixed colours. */
export function BarbarianShape({ space }: { space: boolean }) {
  if (space) {
    return (
      <g>
        <path d="M-15 2L-11 -8L-2 -12L9 -9L16 -2L12 8L1 11L-10 8z" fill="#5d5466" {...line} />
        <path d="M-11 -8L-2 -12L1 -4L-8 -2z" fill="#857a90" />
        <circle cx="5" cy="2" r="2.6" fill="#3b3542" />
        <circle cx="-6" cy="4" r="1.8" fill="#3b3542" />
        <path d="M-15 2l-7 2M-14 6l-6 4" stroke="#ff7a3c" strokeWidth="2.2" strokeLinecap="round" opacity=".9" />
      </g>
    );
  }
  const hull = '#4a2a1c';
  const sail = '#8e1f1f';
  return (
    <g>
      {ripple(19, false)}
      <path d="M-19 0H17L12 8H-15z" fill={hull} {...line} />
      <path d="M17 0Q22 -3 21 -8" fill="none" stroke={OUTLINE} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M-12 3l-2 6M-6 3l-2 6M0 3l-2 6M6 3l-2 6" stroke={OUTLINE} strokeWidth="1.3" />
      <path d="M0 0V-19" stroke={OUTLINE} strokeWidth="2" />
      <path d="M-8 -17Q0 -19 8 -17Q9 -9 8 -2Q0 -3.5 -8 -2Q-9 -9 -8 -17z" fill={sail} {...line} strokeWidth="1.6" />
      <path d="M-8.4 -10H8.4" stroke="#e8d6a8" strokeWidth="1.8" />
    </g>
  );
}
