import { describe, expect, it } from 'vitest';
import { generateBoard, hexNeighbours, landCoastEdges } from '../board';
import { generateSeaBoard } from './maps';
import type { Board, MapSize } from '../../types';

const SIZES: MapSize[] = ['standard', 'large'];
const SEEDS = [1, 2, 3, 42, 777, 123456];
const land = (b: Board) => b.hexes.filter((h) => h.terrain !== 'sea');

describe('sea maps', () => {
  it('sea boards are deterministic for a seed', () => {
    for (const size of SIZES) {
      expect(generateSeaBoard(size, 5)).toEqual(generateSeaBoard(size, 5));
      expect(generateSeaBoard(size, 5)).not.toEqual(generateSeaBoard(size, 6));
    }
  });

  it('has the expected hex counts and terrain pools', () => {
    for (const size of SIZES) {
      const b = generateSeaBoard(size, 9);
      expect(b.hexes.length).toBe(size === 'standard' ? 61 : 91);
      const count = (ids: number[], t: string) => ids.filter((i) => b.hexes[i]!.terrain === t).length;
      const main = b.islands![0]!;
      const small = b.islands!.slice(1).flat();
      expect(main.length).toBe(size === 'standard' ? 16 : 24);
      expect(small.length).toBe(size === 'standard' ? 8 : 12);
      expect(b.islands!.length).toBe(5);
      expect(count(small, 'gold')).toBe(2);
      expect(land(b).filter((h) => h.number !== null).length).toBe(size === 'standard' ? 23 : 35);
      // every number fits the boxes it comes from (base + Seafarers, or 5–6 + Seafarers): 2/12 ≤ 2|3, others ≤ 3|4
      const cap = (n: number) => (size === 'standard' ? (n === 2 || n === 12 ? 2 : 3) : n === 2 || n === 12 ? 3 : 4);
      for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]) expect(land(b).filter((h) => h.number === n).length).toBeLessThanOrEqual(cap(n));
      if (size === 'standard') {
        expect([count(main, 'forest'), count(main, 'pasture'), count(main, 'field'), count(main, 'quarry'), count(main, 'mine'), count(main, 'barren')]).toEqual([3, 3, 3, 3, 3, 1]);
      } else {
        expect([count(main, 'forest'), count(main, 'pasture'), count(main, 'field'), count(main, 'quarry'), count(main, 'mine'), count(main, 'barren')]).toEqual([5, 5, 5, 4, 4, 1]);
      }
    }
  });

  it('the outer ring is all sea and every island is surrounded by sea', () => {
    for (const size of SIZES) {
      const b = generateSeaBoard(size, 3);
      const radius = size === 'standard' ? 4 : 5;
      for (const h of b.hexes) {
        const ring = Math.max(Math.abs(h.q), Math.abs(h.r), Math.abs(h.q + h.r)) === radius;
        if (ring) expect(h.terrain).toBe('sea');
      }
      const islandOf = new Map<number, number>();
      b.islands!.forEach((isl, i) => isl.forEach((id) => islandOf.set(id, i)));
      for (const h of land(b)) {
        for (const n of hexNeighbours(b, h.id)) {
          if (b.hexes[n]!.terrain !== 'sea') expect(islandOf.get(n)).toBe(islandOf.get(h.id));
        }
      }
    }
  });

  it('gold only on small islands; the home island has none', () => {
    for (const size of SIZES) {
      for (const seed of SEEDS) {
        const b = generateSeaBoard(size, seed);
        for (const id of b.islands![0]!) expect(b.hexes[id]!.terrain).not.toBe('gold');
        expect(b.hexes.filter((h) => h.terrain === 'gold').length).toBe(2);
      }
    }
  });

  it('each small island has its size (standard 2, large 3) and every island is connected', () => {
    for (const size of SIZES) {
      for (const seed of SEEDS) {
        const b = generateSeaBoard(size, seed);
        for (const isl of b.islands!.slice(1)) expect(isl.length).toBe(size === 'standard' ? 2 : 3);
        for (const isl of b.islands!) {
          const inIsland = new Set(isl);
          const seen = new Set([isl[0]!]);
          const stack = [isl[0]!];
          while (stack.length) {
            for (const n of hexNeighbours(b, stack.pop()!)) {
              if (inIsland.has(n) && !seen.has(n)) {
                seen.add(n);
                stack.push(n);
              }
            }
          }
          expect(seen.size).toBe(isl.length);
        }
      }
    }
  });

  it('islands list covers every land hex exactly once', () => {
    for (const size of SIZES) {
      const b = generateSeaBoard(size, 11);
      const all = b.islands!.flat();
      expect(new Set(all).size).toBe(all.length);
      expect(all.slice().sort((x, y) => x - y)).toEqual(land(b).map((h) => h.id));
    }
  });

  it('no two 6/8 hexes touch', () => {
    const hot = (n: number | null) => n === 6 || n === 8;
    for (const size of SIZES) {
      for (const seed of SEEDS) {
        const b = generateSeaBoard(size, seed);
        for (const h of b.hexes) {
          if (!hot(h.number)) continue;
          for (const n of hexNeighbours(b, h.id)) expect(hot(b.hexes[n]!.number)).toBe(false);
        }
      }
    }
  });

  it('harbours sit on the home island coast', () => {
    for (const size of SIZES) {
      for (const seed of SEEDS) {
        const b = generateSeaBoard(size, seed);
        const home = new Set(b.islands![0]);
        const coast = new Set(landCoastEdges(b, b.islands![0]));
        expect(b.harbors!.length).toBe(size === 'standard' ? 9 : 11);
        const corners = new Set<number>();
        for (const hb of b.harbors!) {
          expect(coast.has(hb.edge)).toBe(true);
          const e = b.edges[hb.edge]!;
          const shared = b.vertices[e.a]!.hexes.filter((h) => b.vertices[e.b]!.hexes.includes(h));
          expect(shared.some((h) => home.has(h))).toBe(true);
          for (const v of [e.a, e.b]) {
            expect(corners.has(v)).toBe(false);
            corners.add(v);
          }
        }
      }
    }
  });

  it('landCoastEdges is contiguous along each island', () => {
    const b = generateSeaBoard('standard', 1);
    const coast = landCoastEdges(b, b.islands![0]);
    let breaks = 0;
    for (let i = 0; i < coast.length; i++) {
      const e = b.edges[coast[i]!]!;
      const f = b.edges[coast[(i + 1) % coast.length]!]!;
      if (![f.a, f.b].some((v) => v === e.a || v === e.b)) breaks++;
    }
    expect(breaks).toBe(0);
  });

  it('bandit starts on the home island barren', () => {
    for (const size of SIZES) {
      const b = generateSeaBoard(size, 8);
      expect('pirateStart' in b).toBe(false); // the pirate starts off the board
      const barren = b.hexes.filter((h) => h.terrain === 'barren');
      expect(barren.length).toBe(1);
      expect(b.islands![0]).toContain(barren[0]!.id);
      expect(barren[0]!.number).toBeNull();
    }
  });

  it('classic boards are untouched', () => {
    expect(generateBoard('standard', 5).hexes.length).toBe(19);
    expect(generateBoard('standard', 5).islands).toBeUndefined();
  });
});
