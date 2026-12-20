import { describe, expect, it } from 'vitest';
import { DEFAULT_RUSH, type GameState, PLAYER_COLORS, type Variant } from '../types';
import { createGame } from './game';
import { validOutpostVertices } from './rules';
import { vertexOnHome } from './sea/rules';
import { getView } from './view';

const game = (variant: Variant, hidden: boolean): GameState =>
  createGame(
    { mapSize: 'standard', seed: 5, targetPoints: variant === 'sea' ? 14 : variant === 'knights' ? 13 : 10, variant, hidden, ...(variant === 'rush' ? { rush: DEFAULT_RUSH } : {}) },
    [0, 1, 2].map((i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! })),
  );
const landAround = (s: GameState, v: number) => s.board.vertices[v]!.hexes.filter((h) => s.board.hexes[h]!.terrain !== 'sea').length;

describe('hidden map (Gizli)', () => {
  it('keeps the flag in the config', () => {
    expect(game('classic', true).config.hidden).toBe(true);
    expect(game('classic', false).config.hidden).toBeFalsy();
  });

  for (const variant of ['classic', 'rush', 'sea', 'knights'] as const) {
    it(`${variant}: setup shows no terrain, numbers, harbours or bandit; the sea stays sea`, () => {
      const s = game(variant, true);
      const v = getView(s, 0);
      for (const [i, h] of v.board.hexes.entries()) {
        const real = s.board.hexes[i]!;
        expect(h.terrain).toBe(real.terrain === 'sea' ? 'sea' : 'barren');
        expect(h.number).toBeNull();
      }
      expect(v.board.harbors ?? []).toEqual([]);
      expect(v.bandit).toBe(-1);
      expect(getView(s, null).board.hexes.every((h) => h.number === null)).toBe(true);
    });
  }

  it('shows the real map once setup is over, and always when not hidden', () => {
    const s = structuredClone(game('classic', true));
    s.phase = 'main';
    s.setup = null;
    expect(getView(s, 0).board).toEqual(s.board);
    expect(getView(s, 0).bandit).toBe(s.bandit);
    const open = game('classic', false);
    expect(getView(open, 0).board).toEqual(open.board);
  });

  it('sea: in a hidden setup a corner with water on two sides takes no building', () => {
    const open = game('sea', false);
    const hidden = game('sea', true);
    const lonely = open.board.vertices.filter((v) => vertexOnHome(open.board, v.id) && landAround(open, v.id) === 1).map((v) => v.id);
    expect(lonely.length).toBeGreaterThan(0);
    const openSpots = validOutpostVertices(open, open.current);
    const hiddenSpots = validOutpostVertices(hidden, hidden.current);
    expect(lonely.some((v) => openSpots.includes(v))).toBe(true);
    expect(lonely.some((v) => hiddenSpots.includes(v))).toBe(false);
    expect(hiddenSpots.length).toBeGreaterThan(10);
    // the masked view the client sees offers exactly the same corners
    expect(validOutpostVertices(getView(hidden, hidden.current), hidden.current)).toEqual(hiddenSpots);
  });

  it('classic: hiding changes no rule, only what is shown', () => {
    expect(validOutpostVertices(game('classic', true), 0)).toEqual(validOutpostVertices(game('classic', false), 0));
  });
});
