import { describe, expect, it } from 'vitest';
import { applyAction } from '../engine/game';
import { outpostSpotOk } from '../engine/rules';
import { bag, blankMain, checkInvariants, edit } from '../engine/testkit';
import { eventsFor, getView } from '../engine/view';
import type { GameConfig, GameState, Seat } from '../types';
import { expert, playGame, random } from './arena';
import { decide, duty, safeMove } from './decide';
import { newMemory, observe } from './memory';
import { V0 } from './weights.v0';

const config = (seed: number, more: Partial<GameConfig> = {}): GameConfig => ({ mapSize: 'standard', targetPoints: 10, seed, ...more });
const v0 = expert(V0);
const COST_OUTPOST = ['timber', 'stone', 'grain', 'fiber'] as const;

describe('whole games', () => {
  const cases: [string, number, Partial<GameConfig>][] = [
    ['2 players', 2, {}],
    ['3 players', 3, {}],
    ['4 players', 4, {}],
    ['6 players, large map', 6, { mapSize: 'large', targetPoints: 11 }],
    ['quick start', 4, { quickStart: true }],
    ['hidden map', 4, { hidden: true }],
    ['hidden map, quick start', 3, { hidden: true, quickStart: true }],
    ['a long game', 4, { targetPoints: 14 }],
  ];
  it.each(cases)('%s: finishes, every move legal', (_name, n, more) => {
    for (let seed = 1; seed <= 3; seed++) {
      const r = playGame({ config: config(seed, more), brains: Array.from({ length: n }, () => v0), onMove: (_s, _m, _e, _t, state) => checkInvariants(state) });
      expect(r.refused).toEqual([]);
      expect(r.stuck).toBe(false);
    }
  });

  it('beats random players', () => {
    let wins = 0;
    for (let g = 0; g < 12; g++) {
      const r = playGame({ config: config(50 + g), brains: [0, 1, 2, 3].map((i) => (i === g % 4 ? v0 : random)) });
      if (r.state.winner === g % 4) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(11);
  });

  it('safeMove is legal whenever a seat has something to do, and null otherwise', () => {
    let n = 0;
    const onAsk = (s: GameState) => {
      for (const p of s.players) {
        const a = safeMove(getView(s, p.seat));
        expect(a === null).toBe(duty(s, p.seat) === null);
        // while others still answer, dropping or keeping the own offer is the server's choice
        if (a && duty(s, p.seat) !== 'await') expect(applyAction(s, p.seat, a), JSON.stringify(a)).toMatchObject({ ok: true });
        n++;
      }
    };
    for (let seed = 1; seed <= 3; seed++) playGame({ config: config(seed), brains: [v0, random, random, random], onAsk });
    expect(n).toBeGreaterThan(500);
  });
});

describe('longest road', () => {
  it('a shared longest road is nobody\'s: the bot does not take itself for the winner', () => {
    // both once ended with everybody passing for ever
    for (const seed of [10363, 11482]) {
      const r = playGame({ config: config(seed), brains: [v0, v0, v0, v0], maxTurns: 300 });
      expect(r.stuck, `seed ${seed}`).toBe(false);
    }
  });
});

describe('the last corners', () => {
  it('takes the point an outpost gives although it closes the corner next to it', () => {
    // each once ended with a bot holding the cards and a legal corner, and passing for ever
    for (const [seed, targetPoints] of [[30011, 14], [30015, 14], [30136, 13]] as const) {
      const idle = new Map<Seat, number>();
      playGame({
        config: config(seed, { targetPoints }),
        brains: [v0, v0, v0, v0],
        maxTurns: 300,
        onMove: (seat, { action }, _e, _t, s) => {
          if (action.type !== 'endTurn') return;
          const could = s.players[seat]!.resources;
          const open = s.board.vertices.some((v) => outpostSpotOk(getView(s, seat), seat, v.id)) && COST_OUTPOST.every((r) => could[r] > 0) && Object.values(s.buildings).filter((b) => b.owner === seat && b.kind === 'outpost').length < 5;
          idle.set(seat, open ? (idle.get(seat) ?? 0) + 1 : 0);
          expect(idle.get(seat), `seed ${seed} seat ${seat} turn ${s.turn}`).toBeLessThan(5);
        },
      });
    }
  });
});

describe('trade manners', () => {
  it('offers at most twice a turn, never repeats a refused offer, never deals with a rival about to win', () => {
    let offers = 0;
    let deals = 0;
    for (let seed = 1; seed <= 25; seed++) {
      let turn = -1;
      let made: string[] = [];
      const last: Record<Seat, { hand: string; no: string[] }> = {};
      playGame({
        config: config(seed),
        brains: [v0, v0, v0, v0],
        onMove: (seat, { action }, _e, _t, s) => {
          if (s.turn !== turn) [turn, made] = [s.turn, []];
          for (const p of s.players) {
            const hand = JSON.stringify(p.resources);
            if (last[p.seat]?.hand !== hand) last[p.seat] = { hand, no: [] };
          }
          if (action.type === 'offerTrade') {
            const deal = JSON.stringify([action.give, action.want]);
            expect(last[seat]!.no, `seed ${seed} turn ${s.turn}`).not.toContain(deal);
            last[seat]!.no.push(deal);
            const key = JSON.stringify([action.give, action.want, s.players[seat]!.resources]);
            expect(made).not.toContain(key);
            made.push(key);
            expect(made.length).toBeLessThanOrEqual(2);
            offers++;
          }
          const near = (x: Seat) => getView(s, null).players[x]!.publicPoints >= s.config.targetPoints - 2;
          if (action.type === 'confirmTrade') {
            expect(near(action.with)).toBe(false);
            deals++;
          }
          if (action.type === 'respondTrade' && action.accept) expect(near(s.current)).toBe(false);
        },
      });
    }
    expect(offers).toBeGreaterThan(20);
    expect(deals).toBeGreaterThan(5);
  });

  it('waits for the answers to its own offer, and drops it when told that time is up', () => {
    const s = edit(blankMain(3), (x) => {
      x.players[0]!.resources = bag({ timber: 2 });
      x.trade = { from: 0, give: bag({ timber: 1 }), want: bag({ ore: 1 }), responses: { 1: 'decline' } };
    });
    const view = getView(s, 0);
    const memory = observe(newMemory(3), view, eventsFor([], 0));
    expect(decide(view, memory, V0, 1)).toBeNull();
    expect(decide(view, memory, V0, 1, { tradeExpired: true })!.action).toEqual({ type: 'cancelTrade' });
    const taken = edit(s, (x) => void (x.trade!.responses = { 1: 'decline', 2: 'accept' }));
    // nothing to build with it: a taker alone does not make the deal good
    expect(decide(getView(taken, 0), memory, V0, 1)!.action).toEqual({ type: 'cancelTrade' });
    const useful = edit(taken, (x) => {
      x.buildings[0] = { owner: 0, kind: 'outpost' };
      x.players[0]!.resources = bag({ timber: 1, grain: 2, ore: 2 });
    });
    expect(decide(getView(useful, 0), memory, V0, 1)!.action).toEqual({ type: 'confirmTrade', with: 2 });
  });
});
