// Seferler (sea mode) maps. Original templates: a home island plus four small islands in open water.
// Template rows run r = -R..R; each row lists the hexes q = max(-R,-R-r)..min(R,R-r) (2R+1-|r| characters).
//   ~ sea   M home island land   a-d small island land
import { type Board, type MapSize, type Terrain } from '../../types';
import { type Rng, seedToState, shuffle } from '../rng';
import { NUMBER_TOKENS, buildGrid, hexNeighbours, landCoastEdges, placeHarbors } from '../board';

interface SeaTemplate {
  radius: number;
  rows: string[];
}

export const SEA_TEMPLATES: Record<MapSize, SeaTemplate> = {
  // 61 hexes: home island 16, four islets of 2
  standard: {
    radius: 4,
    rows: ['~~~~~', '~cc~d~', '~~~~d~~', '~MMM~~a~', '~MMMM~~a~', '~MMMM~~~', '~MMM~b~', '~MM~b~', '~~~~~'],
  },
  // 91 hexes: home island 24, four islands of 3
  large: {
    radius: 5,
    rows: ['~~~~~~', '~c~ddd~', '~~c~~~~~', '~b~c~MMM~', '~b~~~MMMM~', '~~b~~MMMMM~', '~~~~MMMMM~', '~aa~MMMM~', '~a~~MMM~', '~~~~~~~', '~~~~~~'],
  },
};

const HOME_TERRAIN: Record<MapSize, Partial<Record<Terrain, number>>> = {
  standard: { forest: 3, pasture: 3, field: 3, quarry: 3, mine: 3, barren: 1 },
  large: { forest: 5, pasture: 5, field: 5, quarry: 4, mine: 4, barren: 1 },
};
const SMALL_TERRAIN: Record<MapSize, Partial<Record<Terrain, number>>> = {
  standard: { gold: 2, forest: 1, pasture: 2, field: 1, quarry: 1, mine: 1 },
  large: { gold: 2, forest: 2, pasture: 2, field: 2, quarry: 2, mine: 2 },
};
const SEA_TOKENS: Record<MapSize, number[]> = {
  standard: [...NUMBER_TOKENS.standard, 3, 4, 5, 9, 10],
  // 35 discs within the combined 5–6 + Seafarers boxes (at most three 2s/12s and four of every other number)
  large: [2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 9, 10, 10, 10, 10, 11, 11, 11, 11, 12, 12],
};

const MAX_NUMBER_ATTEMPTS = 200;

function pool(counts: Partial<Record<Terrain, number>>): Terrain[] {
  const out: Terrain[] = [];
  for (const t of Object.keys(counts) as Terrain[]) for (let i = 0; i < counts[t]!; i++) out.push(t);
  return out;
}

export function generateSeaBoard(size: MapSize, seed: number): Board {
  if (size !== 'standard' && size !== 'large') throw new Error(`invalid map size: ${String(size)}`);
  const { radius, rows } = SEA_TEMPLATES[size];
  const rng: Rng = { s: seedToState(seed) };
  const { hexes, vertices, edges } = buildGrid(radius);

  // template char per hex id (grid order matches template order: r then q)
  const chars = rows.join('');
  if (chars.length !== hexes.length) throw new Error('sea template does not match the grid');
  const home: number[] = [];
  const small: number[] = [];
  const smallByChar = new Map<string, number[]>();
  hexes.forEach((h, i) => {
    const c = chars[i]!;
    if (c === 'M') home.push(i);
    else if (c === '~') h.terrain = 'sea';
    else {
      small.push(i);
      smallByChar.set(c, [...(smallByChar.get(c) ?? []), i]);
    }
  });

  const homeTerrains = shuffle(rng, pool(HOME_TERRAIN[size]));
  home.forEach((id, i) => {
    hexes[id]!.terrain = homeTerrains[i]!;
  });
  const smallTerrains = shuffle(rng, pool(SMALL_TERRAIN[size]));
  small.forEach((id, i) => {
    hexes[id]!.terrain = smallTerrains[i]!;
  });

  const board: Board = { size, hexes, vertices, edges };

  // Number tokens: reshuffle until no two 6/8 hexes touch.
  const productive = hexes.filter((h) => h.terrain !== 'sea' && h.terrain !== 'barren');
  const neighbours = hexes.map((h) => hexNeighbours(board, h.id));
  const hot = (n: number | null) => n === 6 || n === 8;
  for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
    const tokens = shuffle(rng, SEA_TOKENS[size]);
    productive.forEach((h, i) => {
      h.number = tokens[i]!;
    });
    const clash = hexes.some((h) => hot(h.number) && neighbours[h.id]!.some((n) => hot(hexes[n]!.number)));
    if (!clash) break;
  }

  board.islands = [home, ...['a', 'b', 'c', 'd'].map((c) => smallByChar.get(c) ?? [])];
  board.harbors = placeHarbors(board, seed, landCoastEdges(board, home));
  return board;
}
