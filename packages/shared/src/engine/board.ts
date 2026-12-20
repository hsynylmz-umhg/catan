import { HARBOR_COUNTS, RESOURCES, type Board, type Edge, type Harbor, type Hex, type MapSize, type Resource, type Terrain, type Vertex } from '../types';
import { type Rng, nextInt, seedToState, shuffle } from './rng';

const SQ3 = Math.sqrt(3);

export const TERRAIN_COUNTS: Record<MapSize, Partial<Record<Terrain, number>>> = {
  standard: { forest: 4, pasture: 4, field: 4, quarry: 3, mine: 3, barren: 1 },
  large: { forest: 6, pasture: 6, field: 6, quarry: 5, mine: 5, barren: 2 },
};

export const NUMBER_TOKENS: Record<MapSize, number[]> = {
  standard: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
  // the official 5–6 set: two each of 2 and 12, three each of 3–6 and 8–11
  large: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12],
};

/** Corner offsets, clockwise from the top corner (y grows downward, like screen coordinates). */
const CORNERS: [number, number][] = [
  [0, -1],
  [SQ3 / 2, -0.5],
  [SQ3 / 2, 0.5],
  [0, 1],
  [-SQ3 / 2, 0.5],
  [-SQ3 / 2, -0.5],
];

const MAX_NUMBER_ATTEMPTS = 200;

/** Ids of hexes sharing a side with `hex`. */
export function hexNeighbours(board: Board, hex: number): number[] {
  const h = board.hexes[hex]!;
  const out: number[] = [];
  for (const o of board.hexes) {
    const dq = o.q - h.q;
    const dr = o.r - h.r;
    if ((Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2 === 1) out.push(o.id);
  }
  return out;
}

/** Hex/vertex/edge geometry of a hexagonal board of the given radius, optionally only the hexes `keep` accepts (all 'barren', no numbers). */
export function buildGrid(radius: number, keep?: (q: number, r: number) => boolean): { hexes: Hex[]; vertices: Vertex[]; edges: Edge[] } {
  const hexes: Hex[] = [];
  const vertices: Vertex[] = [];
  const edges: Edge[] = [];
  const vertexByKey = new Map<string, number>();
  const edgeByKey = new Map<string, number>();

  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) {
      if (Math.abs(q + r) > radius || (keep && !keep(q, r))) continue;
      const x = SQ3 * (q + r / 2);
      const y = 1.5 * r;
      const id = hexes.length;
      const corners: number[] = [];
      for (const [dx, dy] of CORNERS) {
        const vx = x + dx;
        const vy = y + dy;
        const key = `${Math.round(vx * 100)},${Math.round(vy * 100)}`;
        let vid = vertexByKey.get(key);
        if (vid === undefined) {
          vid = vertices.length;
          vertexByKey.set(key, vid);
          vertices.push({ id: vid, x: vx, y: vy, hexes: [], edges: [], adjacent: [] });
        }
        vertices[vid]!.hexes.push(id);
        corners.push(vid);
      }
      for (let i = 0; i < 6; i++) {
        const a = Math.min(corners[i]!, corners[(i + 1) % 6]!);
        const b = Math.max(corners[i]!, corners[(i + 1) % 6]!);
        const key = `${a}-${b}`;
        if (edgeByKey.has(key)) continue;
        const eid = edges.length;
        edgeByKey.set(key, eid);
        edges.push({ id: eid, a, b });
        vertices[a]!.edges.push(eid);
        vertices[b]!.edges.push(eid);
        vertices[a]!.adjacent.push(b);
        vertices[b]!.adjacent.push(a);
      }
      hexes.push({ id, q, r, x, y, terrain: 'barren', number: null, vertices: corners });
    }
  }
  return { hexes, vertices, edges };
}

export function generateBoard(size: MapSize, seed: number): Board {
  if (size !== 'standard' && size !== 'large') throw new Error(`invalid map size: ${String(size)}`);
  const radius = size === 'standard' ? 2 : 3;
  const rng: Rng = { s: seedToState(seed) };

  // large is the official 5–6 board: rows of 3-4-5-6-5-4-3 (the radius-3 hexagon minus the last hex of every row)
  const { hexes, vertices, edges } = buildGrid(radius, size === 'large' ? (q, r) => q !== Math.min(radius, radius - r) : undefined);

  // Terrain
  const terrainPool: Terrain[] = [];
  for (const t of Object.keys(TERRAIN_COUNTS[size]) as Terrain[]) {
    for (let i = 0; i < (TERRAIN_COUNTS[size][t] ?? 0); i++) terrainPool.push(t);
  }
  const terrains = shuffle(rng, terrainPool);
  hexes.forEach((h, i) => {
    h.terrain = terrains[i]!;
  });

  // Number tokens: reshuffle until no two 6/8 hexes touch (give up after MAX_NUMBER_ATTEMPTS).
  const board: Board = { size, hexes, vertices, edges };
  const productive = hexes.filter((h) => h.terrain !== 'barren');
  const neighbours = hexes.map((h) => hexNeighbours(board, h.id));
  const hot = (n: number | null) => n === 6 || n === 8;
  for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
    const tokens = shuffle(rng, NUMBER_TOKENS[size]);
    productive.forEach((h, i) => {
      h.number = tokens[i]!;
    });
    const clash = hexes.some((h) => hot(h.number) && neighbours[h.id]!.some((n) => hot(hexes[n]!.number)));
    if (!clash) break;
  }

  board.harbors = placeHarbors(board, seed);
  return board;
}

/** Edges that border exactly one hex, in order around the coast (clockwise from the top). */
export function coastalEdges(board: Board): number[] {
  const out: { id: number; ang: number }[] = [];
  for (const e of board.edges) {
    const A = board.vertices[e.a]!;
    const B = board.vertices[e.b]!;
    const shared = A.hexes.filter((h) => B.hexes.includes(h));
    if (shared.length !== 1) continue;
    out.push({ id: e.id, ang: Math.atan2((A.x + B.x) / 2, -(A.y + B.y) / 2) });
  }
  out.sort((p, q) => p.ang - q.ang);
  return out.map((p) => p.id);
}

/**
 * Edges with land on exactly one side (the other side sea, or off the map), ordered along the coast.
 * `landHexes` restricts the land considered (e.g. the home island only). Each connected stretch of
 * coast comes out contiguous, so neighbours in the list share a corner.
 */
export function landCoastEdges(board: Board, landHexes?: number[]): number[] {
  const allowed = landHexes ? new Set(landHexes) : null;
  const isLand = (h: number) => board.hexes[h]!.terrain !== 'sea' && (!allowed || allowed.has(h));
  const coast: number[] = [];
  for (const e of board.edges) {
    const A = board.vertices[e.a]!;
    const B = board.vertices[e.b]!;
    const shared = A.hexes.filter((h) => B.hexes.includes(h));
    const land = shared.filter(isLand).length;
    // one side land; the other is off the map (1 shared hex) or a non-land hex
    if (land === 1) coast.push(e.id);
  }
  // walk the boundary: chain edges through shared corners
  const left = new Set(coast);
  const out: number[] = [];
  for (const startId of coast) {
    if (!left.has(startId)) continue;
    let cur = startId;
    let corner = board.edges[cur]!.b;
    for (;;) {
      left.delete(cur);
      out.push(cur);
      const next = board.vertices[corner]!.edges.find((id) => left.has(id));
      if (next === undefined) break;
      const ne = board.edges[next]!;
      corner = ne.a === corner ? ne.b : ne.a;
      cur = next;
    }
  }
  return out;
}

/**
 * Spread harbours evenly around the coast with a random start and small random shifts.
 * Two harbours never share a corner. Uses its own PRNG stream so terrain and numbers are unchanged.
 */
export function placeHarbors(board: Board, seed: number, coast: number[] = coastalEdges(board)): Harbor[] {
  const rng: Rng = { s: seedToState(seed ^ 0x5bd1e995) };
  const counts = HARBOR_COUNTS[board.size];
  const n = counts.any + counts.specific;
  const m = coast.length;
  const step = m / n;
  const start = nextInt(rng, m);
  const pos = Array.from({ length: n }, (_, k) => Math.round(start + k * step) % m);
  // jitter each by -1/0/+1 while keeping at least one free edge between neighbours (no shared corner)
  const gap = (a: number, b: number) => (((b - a) % m) + m) % m;
  for (let k = 0; k < n; k++) {
    const d = nextInt(rng, 3) - 1;
    const cand = (pos[k]! + d + m) % m;
    const prev = pos[(k - 1 + n) % n]!;
    const next = pos[(k + 1) % n]!;
    if (gap(prev, cand) >= 2 && gap(cand, next) >= 2) pos[k] = cand;
  }
  const kinds: (Resource | 'any')[] = [...RESOURCES];
  // the 5–6 box adds a 2:1 wool (fiber) harbour
  for (let i = RESOURCES.length; i < counts.specific; i++) kinds.push('fiber');
  for (let i = 0; i < counts.any; i++) kinds.push('any');
  const shuffled = shuffle(rng, kinds);
  return pos.map((p, k) => ({ edge: coast[p]!, kind: shuffled[k]! }));
}
