import { memo, useEffect, useId, useMemo, useRef, type PointerEvent as RPointerEvent } from 'react';
import { BARBARIAN_TRACK, TRACKS, mapHidden, type Terrain } from '@kervan/shared';
import { TRACK_COLOR, tint } from '../themes';
import { BarbarianShape, CrownShape, INK, KnightShape, MerchantShape, PieceShape, PirateShape, ShipShape, WallShape } from '../ui/Pieces';
import { pips, SHIP_NUDGE, type BoardProps } from './types';
import { useStore } from '../store';
import { useT } from '../hooks';
import type { Key } from '../i18n';

const S = 60; // layout units -> svg units (hex radius)

/* ---------- terrain illustrations (hex-local coords, token sits at 0,4 r≈20) ---------- */

function Conifer({ x, y, s = 1, c, hi }: { x: number; y: number; s?: number; c: string; hi: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="9" rx="7" ry="2.2" fill="rgba(0,0,0,.22)" />
      <rect x="-1.4" y="3" width="2.8" height="6" fill={INK} opacity=".55" />
      <path d="M0 -15L8 2H-8z" fill={c} />
      <path d="M0 -9L9.5 5.5H-9.5z" fill={c} />
      <path d="M0 -15L8 2H3zM0 -9L9.5 5.5H4.5z" fill={hi} opacity=".55" />
    </g>
  );
}

function Broadleaf({ x, y, s = 1, c, hi }: { x: number; y: number; s?: number; c: string; hi: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="9" rx="7" ry="2.2" fill="rgba(0,0,0,.22)" />
      <rect x="-1.4" y="1" width="2.8" height="8" fill={INK} opacity=".55" />
      <circle cx="0" cy="-3" r="7.5" fill={c} />
      <circle cx="2.5" cy="-5.5" r="3.6" fill={hi} opacity=".55" />
    </g>
  );
}

function Sheep({ x, y, s = 1, wool }: { x: number; y: number; s?: number; wool: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="5.5" rx="8" ry="2" fill="rgba(0,0,0,.22)" />
      <path d="M-4.5 2v3.5M3.5 2v3.5" stroke={INK} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M-7 -1a3 3 0 013-3.5 3.2 3.2 0 015.2-.8A3 3 0 0114 0a3 3 0 01-3 3H-4a3 3 0 01-3-4z" transform="translate(-3 0)" fill={wool} stroke="rgba(0,0,0,.25)" strokeWidth=".8" />
      <ellipse cx="7.8" cy="-1.5" rx="2.6" ry="2" fill={INK} />
    </g>
  );
}

function Tuft({ x, y, c, s = 1 }: { x: number; y: number; c: string; s?: number }) {
  return <path transform={`translate(${x} ${y}) scale(${s})`} d="M-4 2Q-3 -3-5 -6M0 2V-7M4 2Q3 -3 5 -6" stroke={c} strokeWidth="1.6" fill="none" strokeLinecap="round" />;
}

function Wheat({ x, y, c, s = 1 }: { x: number; y: number; c: string; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill={c}>
      <path d="M0 8V-8" stroke={c} strokeWidth="1.3" />
      {[-7, -3.5, 0].map((yy) => (
        <g key={yy}>
          <ellipse cx="-2" cy={yy} rx="1.4" ry="2.6" transform={`rotate(-28 -2 ${yy})`} />
          <ellipse cx="2" cy={yy} rx="1.4" ry="2.6" transform={`rotate(28 2 ${yy})`} />
        </g>
      ))}
      <ellipse cx="0" cy="-10" rx="1.3" ry="2.4" />
    </g>
  );
}

/** Gold field: a heap of faceted nuggets (space: a cluster of glowing crystals). */
function GoldArt({ deco, fill, space }: { deco: string; fill: string; space: boolean }) {
  const hi = tint(deco, 0.45);
  const lo = tint(deco, -0.35);
  if (space) {
    const shard = (x: number, y: number, h: number, w: number, r: number) => (
      <g transform={`translate(${x} ${y}) rotate(${r})`}>
        <path d={`M0 ${-h}L${w} ${-h * 0.35}L${w * 0.7} 0H${-w * 0.7}L${-w} ${-h * 0.35}z`} fill={deco} stroke={tint(fill, -0.4)} strokeWidth="1" />
        <path d={`M0 ${-h}L${w} ${-h * 0.35}L0 ${-h * 0.2}z`} fill={hi} opacity=".75" />
      </g>
    );
    return (
      <g>
        <ellipse cx="-14" cy="-30" rx="22" ry="7" fill={deco} opacity=".18" />
        {shard(-24, -26, 24, 6, -12)}
        {shard(-12, -28, 32, 7, 4)}
        {shard(2, -27, 20, 5, 16)}
        {shard(30, 12, 22, 6, 10)}
        {shard(38, 16, 14, 4, 28)}
        {shard(-34, 30, 18, 5, -20)}
        {shard(-24, 34, 12, 4, 6)}
        {shard(16, 44, 16, 5, -8)}
      </g>
    );
  }
  const nug = (x: number, y: number, k: number) => (
    <g transform={`translate(${x} ${y}) scale(${k})`}>
      <path d="M-6 3L-7 -1L-3 -5L3 -5.5L7 -1.5L6 3z" fill={deco} stroke={lo} strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M-3 -5L3 -5.5L1 -1.5L-4 -1z" fill={hi} />
    </g>
  );
  return (
    <g>
      <path d="M-40 -18Q-22 -44 0 -46Q22 -44 40 -18z" fill={tint(fill, -0.18)} />
      <path d="M-28 -24L-20 -40M-6 -24L0 -44M16 -24L22 -38" stroke={tint(fill, -0.34)} strokeWidth="1.4" />
      {nug(-22, -24, 1.1)}
      {nug(-8, -30, 1.3)}
      {nug(8, -26, 1.15)}
      {nug(22, -22, 0.9)}
      {nug(-1, -40, 0.9)}
      {nug(-34, 26, 0.9)}
      {nug(30, 30, 1.05)}
      {nug(4, 42, 0.8)}
      <path d="M-30 12l2 -4 2 4 -2 4zM34 6l1.5 -3 1.5 3 -1.5 3zM-6 32l1.5 -3 1.5 3 -1.5 3z" fill="#fff" opacity=".8" />
    </g>
  );
}

function TerrainArt({ terrain, fill, deco, space = false }: { terrain: Terrain; fill: string; deco: string; space?: boolean }) {
  const hi = tint(deco, 0.35);
  const dark = tint(fill, -0.22);
  switch (terrain) {
    case 'gold':
      return <GoldArt deco={deco} fill={fill} space={space} />;
    case 'sea':
      return null;
    case 'forest':
      return (
        <g>
          <Conifer x={-20} y={-32} c={deco} hi={hi} />
          <Conifer x={2} y={-42} s={1.15} c={deco} hi={hi} />
          <Broadleaf x={23} y={-29} c={tint(deco, 0.12)} hi={hi} />
          <Conifer x={-38} y={2} s={0.9} c={deco} hi={hi} />
          <Conifer x={38} y={4} s={0.85} c={deco} hi={hi} />
          <Broadleaf x={-17} y={36} s={0.9} c={tint(deco, 0.12)} hi={hi} />
          <Conifer x={18} y={36} s={0.95} c={deco} hi={hi} />
        </g>
      );
    case 'field':
      return (
        <g>
          <g stroke={dark} strokeWidth="5" opacity=".55">
            {[-80, -62, -44, -26, -8, 10, 28, 46, 64].map((o) => (
              <line key={o} x1={o - 40} y1={-70} x2={o + 40} y2={70} />
            ))}
          </g>
          <Wheat x={-22} y={-34} c={deco} />
          <Wheat x={-14} y={-38} c={deco} s={0.9} />
          <Wheat x={20} y={-34} c={deco} />
          <Wheat x={2} y={-44} c={deco} s={0.85} />
          <Wheat x={-36} y={6} c={deco} s={0.9} />
          <Wheat x={36} y={6} c={deco} s={0.9} />
          <Wheat x={-8} y={38} c={deco} />
          <Wheat x={10} y={40} c={deco} s={0.9} />
        </g>
      );
    case 'pasture':
      return (
        <g>
          <Tuft x={-30} y={-26} c={dark} />
          <Tuft x={8} y={-46} c={dark} s={0.8} />
          <Tuft x={34} y={-12} c={dark} />
          <Tuft x={-38} y={24} c={dark} s={0.9} />
          <Tuft x={26} y={40} c={dark} s={0.9} />
          <Sheep x={-14} y={-36} wool={deco} />
          <Sheep x={24} y={-26} s={0.85} wool={deco} />
          <Sheep x={-30} y={4} s={0.8} wool={deco} />
          <Sheep x={-4} y={38} s={0.9} wool={deco} />
        </g>
      );
    case 'quarry':
      return (
        <g>
          <path d="M-46 -26L-30 -46L-12 -40L2 -54L22 -44L40 -28L46 -14L-46 -14z" fill={deco} />
          <path d="M-30 -46L-24 -14M2 -54L-2 -14M22 -44L18 -14" stroke={tint(deco, -0.3)} strokeWidth="1.4" />
          <path d="M-30 -46L-12 -40L-24 -14H-46V-26zM2 -54L22 -44L18 -14H-2z" fill={hi} opacity=".28" />
          <g stroke={INK} strokeOpacity=".35" strokeWidth="1">
            <rect x="-40" y="16" width="14" height="9" rx="1" fill={hi} />
            <rect x="-26" y="16" width="14" height="9" rx="1" fill={deco} />
            <rect x="-34" y="7" width="14" height="9" rx="1" fill={hi} />
            <rect x="22" y="26" width="15" height="9" rx="1" fill={deco} />
            <rect x="12" y="35" width="15" height="9" rx="1" fill={hi} />
            <rect x="27" y="35" width="13" height="9" rx="1" fill={deco} />
          </g>
        </g>
      );
    case 'mine':
      return (
        <g>
          <path d="M-52 -10L-22 -52L-6 -30L10 -58L48 -10z" fill={deco} />
          <path d="M-22 -52L-6 -30L-12 -10H-52zM10 -58L48 -10H18z" fill={tint(deco, -0.25)} />
          <path d="M-22 -52L-15 -42L-20 -38L-28 -44zM10 -58L19 -46L13 -42L8 -46L2 -44z" fill={tint(fill, 0.8)} />
          <path d="M20 46V34a8 8 0 0116 0v12z" fill={INK} opacity=".8" />
          <path d="M18 46V33a10 10 0 0120 0v13" fill="none" stroke={tint(deco, 0.3)} strokeWidth="2.4" />
          <path d="M-38 30h18M-36 30l-2 8M-22 30l2 8" stroke={INK} strokeOpacity=".5" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="-34" cy="40" r="2.4" fill={INK} opacity=".5" />
          <circle cx="-24" cy="40" r="2.4" fill={INK} opacity=".5" />
          <path d="M-39 30l3-5h14l3 5z" fill={tint(deco, -0.2)} />
        </g>
      );
    default:
      return (
        <g>
          <g fill={deco}>
            <path d="M-26 -18V-40a12 12 0 0124 0v4h-5v-4a7 7 0 00-14 0v22z" />
            <rect x="-30" y="-20" width="12" height="3" rx="1" />
            <rect x="-8" y="-38" width="8" height="3" rx="1" transform="rotate(-12 -4 -36)" />
            <circle cx="10" cy="-26" r="3" />
            <circle cx="16" cy="-22" r="2" />
          </g>
          <Tuft x={30} y={-30} c={tint(deco, -0.2)} />
          <Tuft x={-38} y={14} c={tint(deco, -0.2)} />
          <Tuft x={34} y={22} c={tint(deco, -0.2)} s={0.9} />
          <Tuft x={-6} y={42} c={tint(deco, -0.2)} />
          <ellipse cx="-22" cy="34" rx="5" ry="3" fill={tint(deco, -0.1)} />
          <ellipse cx="22" cy="40" rx="3.5" ry="2.2" fill={tint(deco, -0.1)} />
        </g>
      );
  }
}

export default memo(function Board2D({ view, theme, highlights, onPick, lastBuilt }: BoardProps) {
  const { board } = view;
  const pal = theme.palette;
  const hasKnights = !!view.knights;
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  // Pan/zoom lives in a ref and is written straight to the <g> once per frame: dragging re-renders nothing.
  const tfRef = useRef({ k: 1, x: 0, y: 0 });
  const gRef = useRef<SVGGElement>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const dragged = useRef(false);
  const moved = useRef(0);

  const vb = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const v of board.vertices) {
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const pad = board.harbors?.length ? 1.3 : 0.75;
    const below = hasKnights ? 0.6 : 0; // Wardens: room for the invaders' course under the board
    return { x: (minX - pad) * S, y: (minY - pad) * S, w: (maxX - minX + 2 * pad) * S, h: (maxY - minY + 2 * pad + below) * S };
  }, [board, hasKnights]);
  const cx = vb.x + vb.w / 2;
  const cy = vb.y + vb.h / 2;
  const tfAttr = (t: { k: number; x: number; y: number }) => `translate(${cx + t.x} ${cy + t.y}) scale(${t.k}) translate(${-cx} ${-cy})`;
  const setTf = (f: (t: { k: number; x: number; y: number }) => { k: number; x: number; y: number }) => {
    tfRef.current = f(tfRef.current);
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      gRef.current?.setAttribute('transform', tfAttr(tfRef.current));
    });
  };

  const ratio = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r && r.width > 0 ? Math.max(vb.w / r.width, vb.h / r.height) : 1;
  };
  const clampTf = (t: { k: number; x: number; y: number }) => {
    const k = Math.max(0.7, Math.min(4, t.k));
    const lx = (vb.w * k) / 2;
    const ly = (vb.h * k) / 2;
    return { k, x: Math.max(-lx, Math.min(lx, t.x)), y: Math.max(-ly, Math.min(ly, t.y)) };
  };
  /** Zoom by `factor` keeping the client point (px,py) fixed. */
  const zoomAt = (factor: number, px: number, py: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    const q = ratio();
    const ox = (px - r.left - r.width / 2) * q; // offset from view centre, svg units
    const oy = (py - r.top - r.height / 2) * q;
    setTf((t) => {
      const k = Math.max(0.7, Math.min(4, t.k * factor));
      const f = k / t.k;
      return clampTf({ k, x: ox - (ox - t.x) * f, y: oy - (oy - t.y) * f });
    });
  };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vb]);

  const onDown = (e: RPointerEvent) => {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 1) {
      dragged.current = false;
      moved.current = 0;
    }
  };
  const onMove = (e: RPointerEvent) => {
    const prev = ptrs.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (ptrs.current.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      moved.current += Math.abs(dx) + Math.abs(dy);
      if (moved.current > 8) dragged.current = true;
      if (dragged.current) {
        const q = ratio();
        setTf((t) => clampTf({ ...t, x: t.x + dx * q, y: t.y + dy * q }));
      }
    } else if (ptrs.current.size === 2) {
      const other = [...ptrs.current.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      dragged.current = true;
      if (d0 > 0) zoomAt(d1 / d0, (cur.x + other.x) / 2, (cur.y + other.y) / 2);
    }
    ptrs.current.set(e.pointerId, cur);
  };
  const onUp = (e: RPointerEvent) => {
    ptrs.current.delete(e.pointerId);
  };
  const pick = (kind: 'vertex' | 'edge' | 'hex', id: number) => () => {
    if (!dragged.current) onPick(kind, id);
  };

  const V = (id: number) => ({ x: board.vertices[id].x * S, y: board.vertices[id].y * S });
  const hexPoints = (ids: number[], cx0 = 0, cy0 = 0, k = 1) =>
    ids.map((id) => {
      const p = V(id);
      return `${(cx0 + (p.x - cx0) * k).toFixed(1)},${(cy0 + (p.y - cy0) * k).toFixed(1)}`;
    }).join(' ');
  const edgeLine = (id: number, shrink: number) => {
    const e = board.edges[id];
    const a = V(e.a);
    const b = V(e.b);
    return {
      x1: a.x + (b.x - a.x) * shrink, y1: a.y + (b.y - a.y) * shrink,
      x2: b.x + (a.x - b.x) * shrink, y2: b.y + (a.y - b.y) * shrink,
    };
  };
  const colorOf = (seat: number) => view.players.find((p) => p.seat === seat)?.color ?? '#888';
  const gold = theme.ui.gold;
  const kn = view.knights;
  const lang = useStore((st) => st.settings.lang);
  const tr = useT();
  const harbors = useMemo(
    () =>
      (board.harbors ?? []).flatMap((h) => {
        const e = board.edges[h.edge];
        if (!e) return [];
        const A = board.vertices[e.a];
        const B = board.vertices[e.b];
        // the land side of the edge (on a sea map both sides are on the board)
        const shared = A.hexes.filter((x) => B.hexes.includes(x));
        const hexId = shared.find((x) => board.hexes[x].terrain !== 'sea') ?? shared[0];
        if (hexId === undefined) return [];
        const C = board.hexes[hexId];
        const mx = (A.x + B.x) / 2;
        const my = (A.y + B.y) / 2;
        const len = Math.hypot(mx - C.x, my - C.y) || 1;
        const ux = (mx - C.x) / len;
        const uy = (my - C.y) / len;
        return [{ kind: h.kind, A, B, mx, my, ux, uy }];
      }),
    [board],
  );
  const space = pal.stars;
  const fog = mapHidden(view);
  const hot = (n: number | null) => n === 6 || n === 8;
  const sea = view.sea;
  const land = useMemo(() => board.hexes.filter((h) => h.terrain !== 'sea'), [board]);
  const water = useMemo(() => board.hexes.filter((h) => h.terrain === 'sea'), [board]);

  /** Where a ship sits: the edge midpoint, nudged off the coast into the water. */
  const shipSpot = (eid: number) => {
    const e = board.edges[eid];
    const A = board.vertices[e.a];
    const B = board.vertices[e.b];
    const mx = (A.x + B.x) / 2;
    const my = (A.y + B.y) / 2;
    const side = A.hexes.filter((x) => B.hexes.includes(x)).map((x) => board.hexes[x]);
    const wet = side.find((h) => h.terrain === 'sea');
    const dry = side.find((h) => h.terrain !== 'sea');
    if (!wet || !dry) return { x: mx * S, y: my * S };
    const k = SHIP_NUDGE / (Math.hypot(wet.x - mx, wet.y - my) || 1);
    return { x: (mx + (wet.x - mx) * k) * S, y: (my + (wet.y - my) * k) * S };
  };

  // Small islands: a "+2" badge out in the water beside each, with a dot per player who already got it.
  const islandBadges = useMemo(
    () =>
      (board.islands ?? []).flatMap((hexes, i) => {
        if (i === 0 || hexes.length === 0) return [];
        // just past the island's outermost tile, on the side facing away from the board centre
        const far = hexes.map((h) => board.hexes[h]).reduce((a, h) => (Math.hypot(h.x, h.y) > Math.hypot(a.x, a.y) ? h : a));
        const len = Math.hypot(far.x, far.y) || 1;
        return [{ i, x: (far.x + (far.x / len) * 1.3) * S, y: (far.y + (far.y / len) * 1.3) * S }];
      }),
    [board],
  );

  let builtPos: { x: number; y: number } | null = null;
  if (lastBuilt) {
    if (lastBuilt.kind === 'vertex' && board.vertices[lastBuilt.id]) builtPos = V(lastBuilt.id);
    else if (lastBuilt.kind === 'edge' && board.edges[lastBuilt.id]) {
      const e = board.edges[lastBuilt.id];
      builtPos = { x: (V(e.a).x + V(e.b).x) / 2, y: (V(e.a).y + V(e.b).y) / 2 };
    }
  }

  // Deterministic star field for the space theme (sea replaced by void).
  const stars = useMemo(() => {
    if (!space) return [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: 140 }, () => ({ x: vb.x - vb.w + rnd() * vb.w * 3, y: vb.y - vb.h + rnd() * vb.h * 3, r: 0.6 + rnd() * 1.6, o: 0.25 + rnd() * 0.6 }));
  }, [space, vb]);

  const id = (s: string) => `${uid}-${s}`;
  const ref = (s: string) => `url(#${id(s)})`;

  // Sea, coast, tiles, numbers and harbours never change during a game: build them once per board and theme.
  const ground = useMemo(
    () => (
      <>
        {/* sea surface or star field */}
        {space ? (
          <g fill="#fff">
            {stars.map((s, i) => (
              <circle key={i} cx={s.x} cy={s.y} r={s.r} opacity={s.o} />
            ))}
          </g>
        ) : (
          <rect x={vb.x - vb.w} y={vb.y - vb.h} width={vb.w * 3} height={vb.h * 3} fill={ref('waves')} />
        )}

        {/* coast: foam, sand, then the slab under the tiles */}
        {!space && (
          <g fill="none" stroke="#fff" strokeLinejoin="round" opacity=".16">
            {land.map((h) => (
              <polygon key={h.id} points={hexPoints(h.vertices)} strokeWidth="58" />
            ))}
          </g>
        )}
        {/* open water inside the map (sea mode): a faint hex grid so ship edges and the pirate's tile read */}
        {water.length > 0 && (
          <g strokeLinejoin="round">
            {water.map((h) => (
              <polygon
                key={h.id}
                points={hexPoints(h.vertices, h.x * S, h.y * S, 0.97)}
                fill={pal.terrain.sea}
                fillOpacity={space ? 0.35 : 0.22}
                stroke={space ? pal.deco.sea : '#fff'}
                strokeOpacity={space ? 0.28 : 0.2}
                strokeWidth="1.6"
                strokeDasharray={space ? '3 5' : undefined}
              />
            ))}
          </g>
        )}
        <g fill={pal.base} stroke={space ? tint(pal.base, 0.15) : pal.base} strokeWidth="30" strokeLinejoin="round">
          {land.map((h) => (
            <polygon key={h.id} points={hexPoints(h.vertices)} />
          ))}
        </g>
        {space && (
          <g fill="none" stroke={gold} strokeWidth="3" strokeLinejoin="round" opacity=".5" filter={ref('glow')}>
            {land.map((h) => (
              <polygon key={h.id} points={hexPoints(h.vertices)} strokeWidth="32" />
            ))}
          </g>
        )}
        <g fill={tint(pal.base, -0.3)}>
          {land.map((h) => (
            <polygon key={h.id} points={hexPoints(h.vertices)} />
          ))}
        </g>

        {/* tiles */}
        {land.map((h) => {
          const fill = pal.terrain[h.terrain];
          const hx = h.x * S;
          const hy = h.y * S;
          const pts = hexPoints(h.vertices, hx, hy, 0.955);
          if (fog) {
            // Gizli: a blank tile with a question mark until setup is over
            return (
              <g key={h.id}>
                <polygon points={pts} fill={tint(pal.base, 0.18)} stroke={tint(pal.base, -0.3)} strokeWidth="2.4" strokeLinejoin="round" />
                <text x={hx} y={hy + 11} textAnchor="middle" fontSize="32" fontWeight="800" fill={tint(pal.base, -0.35)}>
                  ?
                </text>
              </g>
            );
          }
          return (
            <g key={h.id}>
              <polygon points={pts} fill={fill} stroke={space ? tint(fill, 0.45) : tint(fill, -0.38)} strokeWidth={space ? 2 : 2.4} strokeLinejoin="round" />
              <clipPath id={id(`hex${h.id}`)}>
                <polygon points={pts} />
              </clipPath>
              <g clipPath={ref(`hex${h.id}`)}>
                <g transform={`translate(${hx} ${hy})${h.id % 2 ? ' scale(-1 1)' : ''}`}>
                  <TerrainArt terrain={h.terrain} fill={fill} deco={pal.deco[h.terrain]} space={space} />
                </g>
                <polygon points={pts} fill={ref('light')} />
              </g>
              <polygon points={hexPoints(h.vertices, hx, hy, 0.9)} fill="none" stroke="#fff" strokeOpacity={space ? 0.12 : 0.16} strokeWidth="1.4" strokeLinejoin="round" />
              {h.number !== null && (
                <g transform={`translate(${hx} ${hy + 4})`} filter={ref('shadow')}>
                  <circle r="19.5" fill={tint(gold, -0.45)} />
                  <circle r="18" fill={pal.token} stroke={gold} strokeWidth="2.6" />
                  <circle r="14.6" fill="none" stroke={gold} strokeOpacity=".55" strokeWidth=".8" />
                  <text y="5.5" textAnchor="middle" fontSize={hot(h.number) ? 20 : 18} fontWeight="800" fill={hot(h.number) ? pal.tokenHot : pal.tokenInk}>
                    {h.number}
                  </text>
                  <g fill={hot(h.number) ? pal.tokenHot : pal.tokenInk}>
                    {Array.from({ length: pips(h.number) }, (_, i) => (
                      <circle key={i} cx={(i - (pips(h.number!) - 1) / 2) * 3.8} cy="11" r="1.25" />
                    ))}
                  </g>
                </g>
              )}
            </g>
          );
        })}

        {/* harbours: a jetty into the sea, gangways to both corners, a rate medallion */}
        {harbors.map((h, i) => {
          const base = { x: (h.mx + h.ux * 0.2) * S, y: (h.my + h.uy * 0.2) * S };
          const end = { x: (h.mx + h.ux * 0.95) * S, y: (h.my + h.uy * 0.95) * S };
          const wood = space ? '#59607e' : '#8a5f3a';
          const dark = space ? '#2c3049' : '#4e3420';
          const fill = h.kind === 'any' ? pal.token : pal.resource[h.kind];
          const ink = h.kind === 'any' ? pal.tokenInk : '#fff';
          return (
            <g key={`hb${i}`} strokeLinecap="round">
              <line x1={h.A.x * S} y1={h.A.y * S} x2={base.x} y2={base.y} stroke={dark} strokeWidth="4" />
              <line x1={h.B.x * S} y1={h.B.y * S} x2={base.x} y2={base.y} stroke={dark} strokeWidth="4" />
              {space ? (
                <g>
                  {/* station: docking arm out to the medallion, with a ring around its hub */}
                  <line x1={base.x} y1={base.y} x2={end.x} y2={end.y} stroke="#0d1220" strokeWidth="11" />
                  <line x1={base.x} y1={base.y} x2={end.x} y2={end.y} stroke="#59607e" strokeWidth="7" />
                  <circle cx={base.x} cy={base.y} r="9" fill="#2c3049" stroke="#0d1220" strokeWidth="2" />
                  <circle cx={base.x} cy={base.y} r="5.5" fill="none" stroke="#59607e" strokeWidth="3" />
                </g>
              ) : (
                <>
                  <line x1={base.x} y1={base.y} x2={end.x} y2={end.y} stroke={dark} strokeWidth="17" />
                  <line x1={base.x} y1={base.y} x2={end.x} y2={end.y} stroke={wood} strokeWidth="13" strokeLinecap="butt" strokeDasharray="5 1.4" />
                </>
              )}
              <g transform={`translate(${end.x} ${end.y})`} filter={ref('shadow')}>
                <circle r="19" fill={tint(gold, -0.45)} />
                <circle r="17.5" fill={fill} stroke={gold} strokeWidth="2.6" />
                <text y={h.kind === 'any' ? 5 : 2} textAnchor="middle" fontSize="14" fontWeight="800" fill={ink}>
                  {h.kind === 'any' ? '3:1' : '2:1'}
                </text>
                {h.kind !== 'any' && (
                  <text y="11" textAnchor="middle" fontSize="6.4" fontWeight="700" fill={ink}>
                    {theme.res[h.kind][lang]}
                  </text>
                )}
              </g>
            </g>
          );
        })}
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board, theme, lang, uid, vb, stars, fog],
  );

  return (
    <svg
      ref={svgRef}
      className="board2d"
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={onUp}
      role="img"
      style={{
        background: space
          ? `radial-gradient(circle at 50% 45%, ${tint(pal.sea, 0.12)}, ${pal.backdrop} 70%)`
          : `radial-gradient(circle at 50% 46%, ${tint(pal.sea, 0.1)} 0%, ${pal.sea} 38%, ${tint(pal.backdrop, -0.35)} 100%)`,
      }}
    >
      <defs>
        <radialGradient id={id('light')} cx="35%" cy="25%" r="80%">
          <stop offset="0" stopColor="#fff" stopOpacity=".22" />
          <stop offset=".55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".18" />
        </radialGradient>
        <pattern id={id('waves')} width="46" height="26" patternUnits="userSpaceOnUse">
          <path d="M2 18q7-7 14 0t14 0M25 6q7-6 14 0" fill="none" stroke="#fff" strokeOpacity=".09" strokeWidth="1.6" strokeLinecap="round" />
        </pattern>
        <filter id={id('glow')} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
        <filter id={id('shadow')} x="-20%" y="-20%" width="140%" height="160%">
          <feDropShadow dx="0" dy="2.5" stdDeviation="1.6" floodColor="#000" floodOpacity=".45" />
        </filter>
      </defs>

      <g ref={gRef} transform={tfAttr(tfRef.current)}>
        {ground}

        {/* roads: paved strips */}
        {Object.entries(view.roads).map(([eid, seat]) => {
          const l = edgeLine(Number(eid), 0.17);
          const c = colorOf(seat);
          return (
            <g key={eid} strokeLinecap="round">
              <line {...l} stroke={INK} strokeWidth="11.5" />
              <line {...l} stroke={c} strokeWidth="7.5" />
              <line {...l} stroke={tint(c, 0.38)} strokeWidth="1.6" strokeDasharray="3 3.6" />
            </g>
          );
        })}

        {/* ships: a wake along the edge, the boat upright on it */}
        {sea &&
          Object.entries(sea.ships).map(([eid, seat]) => {
            const n = Number(eid);
            if (!board.edges[n]) return null;
            const c = colorOf(seat);
            const p = shipSpot(n);
            return (
              <g key={`s${eid}`}>
                <line {...edgeLine(n, 0.12)} stroke={c} strokeWidth="3.2" strokeLinecap="round" strokeDasharray="1 6" opacity=".9" />
                <g transform={`translate(${p.x} ${p.y - 3}) scale(1.02)`} filter={ref('shadow')}>
                  <ShipShape color={c} gold={gold} theme={theme.id} />
                </g>
              </g>
            );
          })}

        {/* pirate: a black-sailed raider on its sea tile */}
        {sea && sea.pirate !== null && board.hexes[sea.pirate] && (
          <g transform={`translate(${board.hexes[sea.pirate].x * S} ${board.hexes[sea.pirate].y * S + 4}) scale(1.15)`} filter={ref('shadow')}>
            <title>{theme.pirate[lang]}</title>
            <PirateShape space={space} />
          </g>
        )}

        {/* island bonus badges */}
        {sea &&
          islandBadges.map((b) => {
            const got = view.players.filter((p) => sea.islandBonus[p.seat]?.includes(b.i));
            return (
              <g key={`ib${b.i}`} transform={`translate(${b.x} ${b.y})`} filter={ref('shadow')}>
                <title>{tr('map.islandBonus')}</title>
                <circle r="16" fill={tint(gold, -0.45)} />
                <circle r="14.6" fill={pal.token} stroke={gold} strokeWidth="2.2" />
                <text y="5" textAnchor="middle" fontSize="14" fontWeight="800" fill={pal.tokenInk}>
                  +2
                </text>
                {got.map((p, k) => (
                  <circle key={p.seat} cx={(k - (got.length - 1) / 2) * 9} cy="19" r="4" fill={p.color} stroke={INK} strokeWidth="1.4" />
                ))}
              </g>
            );
          })}

        {/* bandit: a hooded rider of the steppe */}
        {board.hexes[view.bandit] && (
          <g transform={`translate(${board.hexes[view.bandit].x * S + 30} ${board.hexes[view.bandit].y * S + 2})`} filter={ref('shadow')}>
            <ellipse cx="0" cy="15" rx="11" ry="3" fill="rgba(0,0,0,.4)" />
            <path d="M-10 15Q-11 -1 0 -5Q11 -1 10 15Z" fill={pal.bandit} stroke={tint(pal.bandit, 0.35)} strokeWidth="1.4" />
            <path d="M-7.5 -9a7.5 7.5 0 0115 0q0 5-7.5 7.5Q-7.5 -4-7.5 -9z" fill={pal.bandit} stroke={tint(pal.bandit, 0.35)} strokeWidth="1.4" />
            <path d="M-4.2 -9.5h8.4" stroke={pal.tokenHot} strokeWidth="2.4" strokeLinecap="round" />
            <path d="M-9.5 4.5Q0 8 9.5 4.5" stroke={pal.tokenHot} strokeWidth="2.6" fill="none" />
          </g>
        )}

        {/* Wardens: city walls sit under the keeps */}
        {kn?.walls.map((w) => {
          const b = view.buildings[w];
          if (!b || !board.vertices[w]) return null;
          const p = V(w);
          return (
            <g key={`w${w}`} transform={`translate(${p.x} ${p.y + 2})`}>
              <WallShape color={colorOf(b.owner)} />
            </g>
          );
        })}

        {/* Wardens: the merchant, on the other side of its tile from the bandit */}
        {kn?.merchant && board.hexes[kn.merchant.hex] && (
          <g transform={`translate(${board.hexes[kn.merchant.hex].x * S - 30} ${board.hexes[kn.merchant.hex].y * S + 2})`} filter={ref('shadow')}>
            <title>{tr('kn.merchant')}</title>
            <MerchantShape ring={colorOf(kn.merchant.owner)} />
          </g>
        )}

        {/* buildings */}
        {Object.entries(view.buildings).map(([vid, b]) => {
          const p = V(Number(vid));
          return (
            <g key={vid} transform={`translate(${p.x} ${p.y})`}>
              <PieceShape kind={b.kind} color={colorOf(b.owner)} gold={gold} theme={theme.id} />
            </g>
          );
        })}

        {/* Wardens: knights (level chevrons, inactive ones greyed) and metropolis crowns */}
        {kn &&
          Object.entries(kn.knights).map(([vid, k]) => {
            const n = Number(vid);
            if (!board.vertices[n]) return null;
            const p = V(n);
            return (
              <g key={`k${vid}`} transform={`translate(${p.x} ${p.y}) scale(1.05)`} filter={ref('shadow')}>
                <title>{`${tr(`kn.level${k.level}` as Key)} ${tr('kn.knight')} (${tr(k.active ? 'kn.active' : 'kn.inactive')})`}</title>
                <KnightShape color={colorOf(k.owner)} gold={gold} level={k.level} active={k.active} />
              </g>
            );
          })}
        {kn &&
          TRACKS.map((track) => {
            const at = kn.metropolis[track];
            if (at === null || !board.vertices[at] || !view.buildings[at]) return null;
            const p = V(at);
            return (
              <g key={`m${track}`} transform={`translate(${p.x} ${p.y - 24}) scale(1.1)`} filter={ref('shadow')}>
                <title>{`${theme.metropolis[lang]} — ${tr(`track.${track}` as Key)}`}</title>
                <CrownShape color={TRACK_COLOR[track]} gold={gold} />
              </g>
            );
          })}

        {/* Wardens: the invading fleet's course along the bottom of the board, the target at the right end */}
        {kn && (
          <g transform={`translate(${vb.x + vb.w * 0.2} ${vb.y + vb.h - 22})`} opacity=".95">
            <title>{`${theme.barbarian[lang]} ${kn.barbarian}/${BARBARIAN_TRACK}`}</title>
            <line x1="0" y1="0" x2={vb.w * 0.6} y2="0" stroke={gold} strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" opacity=".7" />
            {Array.from({ length: BARBARIAN_TRACK + 1 }, (_, i) => (
              <circle key={i} cx={(vb.w * 0.6 * i) / BARBARIAN_TRACK} cy="0" r={i === BARBARIAN_TRACK ? 7 : 3.4} fill={i === BARBARIAN_TRACK ? pal.tokenHot : i <= kn.barbarian ? gold : pal.token} stroke={INK} strokeWidth="1.4" />
            ))}
            <g transform={`translate(${(vb.w * 0.6 * kn.barbarian) / BARBARIAN_TRACK} -8) scale(.95)`} filter={ref('shadow')}>
              <BarbarianShape space={space} />
            </g>
          </g>
        )}

        {builtPos && <circle className="lastbuilt" cx={builtPos.x} cy={builtPos.y} r="20" fill="none" stroke={gold} strokeWidth="4" />}

        {/* pick markers: leaf rings glowing on the ground */}
        {highlights.hexes.map((hid) => {
          const h = board.hexes[hid];
          if (!h) return null;
          return (
            <g key={`h${hid}`} className="pick" onClick={pick('hex', hid)}>
              <polygon points={hexPoints(h.vertices)} fill="transparent" />
              {hid === highlights.selectedHex && <circle cx={h.x * S} cy={h.y * S + 4} r="38" fill="none" stroke="#fff" strokeWidth="4" />}
              <g className="ring">
                <circle cx={h.x * S} cy={h.y * S + 4} r="31" fill="none" stroke={gold} strokeWidth="14" opacity=".22" />
                <circle cx={h.x * S} cy={h.y * S + 4} r="31" fill={gold} fillOpacity=".12" stroke={gold} strokeWidth="3.2" />
              </g>
            </g>
          );
        })}
        {highlights.edges.map((eid) => {
          if (!board.edges[eid]) return null;
          const l = edgeLine(eid, 0.22);
          const lifted = eid === highlights.selected;
          return (
            <g key={`e${eid}`} className="pick" strokeLinecap="round" onClick={pick('edge', eid)}>
              <line {...edgeLine(eid, 0.08)} stroke="transparent" strokeWidth="34" />
              {lifted ? (
                <g className="ring">
                  <line {...l} stroke="#fff" strokeWidth="26" opacity=".35" />
                  <line {...l} stroke="#fff" strokeWidth="14" opacity=".85" />
                  <line {...l} stroke={tint(gold, -0.5)} strokeWidth="6" />
                </g>
              ) : (
              <g className="ring">
                <line {...l} stroke={gold} strokeWidth="18" opacity=".2" />
                <line {...l} stroke={gold} strokeWidth="11" opacity=".3" />
                <line {...l} stroke={tint(gold, -0.5)} strokeWidth="8" opacity=".6" />
                <line {...l} stroke={gold} strokeWidth="4.5" />
              </g>
              )}
            </g>
          );
        })}
        {highlights.vertices.map((vid) => {
          if (!board.vertices[vid]) return null;
          const p = V(vid);
          if (vid === highlights.selectedVertex) {
            return (
              <g key={`v${vid}`} className="pick" onClick={pick('vertex', vid)}>
                <circle cx={p.x} cy={p.y} r="25" fill="transparent" />
                <g className="ring">
                  <circle cx={p.x} cy={p.y} r="17" fill="none" stroke="#fff" strokeWidth="9" opacity=".35" />
                  <circle cx={p.x} cy={p.y} r="17" fill="none" stroke="#fff" strokeWidth="3.4" />
                </g>
              </g>
            );
          }
          return (
            <g key={`v${vid}`} className="pick" onClick={pick('vertex', vid)}>
              <circle cx={p.x} cy={p.y} r="25" fill="transparent" />
              <g className="ring">
                <circle cx={p.x} cy={p.y} r="13" fill="none" stroke={gold} strokeWidth="12" opacity=".22" />
                <circle cx={p.x} cy={p.y} r="11" fill={tint(gold, -0.6)} fillOpacity=".55" stroke={gold} strokeWidth="3.4" />
                <circle cx={p.x} cy={p.y} r="3.2" fill={gold} />
              </g>
            </g>
          );
        })}
      </g>
    </svg>
  );
});
