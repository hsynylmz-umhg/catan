import { describe, expect, it } from 'vitest';
import { type GameState, PLAYER_COLORS, applyAction, createGame, getView } from '@kervan/shared';
import { myPendingHead } from './engineSafe';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

/** Knights main phase, seat 0 to roll a science gate: seat 0 is a point short and draws printing, seat 1 a fifth card. */
function gateRoll(saviour: number): GameState {
  const s: GameState = structuredClone(createGame({ mapSize: 'standard', seed: 1, targetPoints: 13, variant: 'knights' }, players(3)));
  s.phase = 'main';
  s.setup = null;
  s.turn = 1;
  s.current = 0;
  s.step = 'roll';
  s.dice = null;
  const k = s.knights!;
  k.vp[0]!.saviour = saviour;
  k.levels[0]!.science = 1;
  k.levels[1]!.science = 1;
  k.hands[1] = ['crane', 'smith', 'medicine', 'mining'];
  k.decks.science.push('alchemy', 'printing');
  const r = applyAction(s, 0, { type: 'roll', dice: [1, 3], event: 'science' });
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe('myPendingHead', () => {
  it("is the head decision when it is the seat's to answer", () => {
    const st = gateRoll(0);
    expect(st.phase).toBe('main');
    expect(myPendingHead(getView(st, 1), 1)).toEqual({ seat: 1, kind: 'discardProgress' });
    expect(myPendingHead(getView(st, 0), 0)).toBeUndefined();
  });

  it('is nothing once the game is over, even with a decision left in the queue', () => {
    const st = gateRoll(12);
    expect(st.phase).toBe('finished');
    const v = getView(st, 1);
    expect(v.knights!.pending[0]).toEqual({ seat: 1, kind: 'discardProgress' });
    expect(myPendingHead(v, 1)).toBeUndefined();
  });
});
