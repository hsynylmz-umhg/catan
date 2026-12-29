import { describe, expect, it } from 'vitest';
import { bag, must, newGame, runSetup } from '../engine/testkit';
import { eventsFor, getView } from '../engine/view';
import { type GameConfig, type GameEvent, type GameState, RESOURCES, bagTotal } from '../types';
import { expert, playGame, random } from './arena';
import { type BotMemory, newMemory, observe } from './memory';
import { V0 } from './weights.v0';

const config = (seed: number, more: Partial<GameConfig> = {}): GameConfig => ({ mapSize: 'standard', targetPoints: 10, seed, ...more });

/** Plays a game and hands every step to `check`, with a memory per seat folded as the seat would. */
function follow(cfg: GameConfig, check: (state: GameState, mem: BotMemory[], events: GameEvent[], blurred: Set<number>) => void) {
  const mem = [0, 1, 2, 3].map(() => newMemory(4));
  const blurred = new Set<number>();
  const log: GameEvent[] = [];
  playGame({
    config: cfg,
    brains: [expert(V0), random, random, random],
    maxTurns: 60,
    onMove: (_seat, _move, events, _ms, state) => {
      log.push(...events);
      for (const e of events) {
        if (e.type === 'stole') blurred.add(e.seat).add(e.victim);
        if (e.type === 'discarded') blurred.add(e.seat);
        if (e.type === 'playedCard' && e.card === 'bounty') blurred.add(e.seat);
        // a trade or a levy takes known cards out of a blurred hand and puts known ones in: the other side stays exact
      }
      mem.forEach((m, i) => (mem[i] = observe(m, getView(state, i), eventsFor(events, i))));
      check(state, mem, log, blurred);
    },
  });
}

describe('bot memory', () => {
  it('always adds up to the public hand sizes, and knows a hand exactly until a hidden card moves', () => {
    let exact = 0;
    for (let seed = 1; seed <= 8; seed++) {
      follow(config(seed), (s, mem, _log, blurred) => {
        mem.forEach((m, me) => {
          for (const p of s.players) {
            expect(bagTotal(m.est[p.seat]!)).toBeCloseTo(bagTotal(p.resources), 5);
            for (const r of RESOURCES) expect(m.est[p.seat]![r]).toBeGreaterThanOrEqual(-1e-6);
            if (p.seat !== me && blurred.has(p.seat)) continue;
            for (const r of RESOURCES) expect(m.est[p.seat]![r]).toBeCloseTo(p.resources[r], 5);
            exact++;
          }
        });
      });
    }
    expect(exact).toBeGreaterThan(500);
  });

  it('can be folded again from the whole log at once (after a restart)', () => {
    follow(config(3), (s, _mem, log) => {
      if (s.turn % 7 !== 0) return;
      const m = observe(newMemory(4), getView(s, 1), eventsFor(log, 1));
      for (const p of s.players) expect(bagTotal(m.est[p.seat]!)).toBeCloseTo(bagTotal(p.resources), 5);
    });
  });

  it('hidden map: guesses the starting goods during setup, works them out once the map is shown', () => {
    for (const quickStart of [false, true]) {
      let seen = 0;
      follow(config(5, { hidden: true, quickStart }), (s, mem) => {
        if (s.phase !== 'main' || s.turn !== 1 || s.step !== 'roll') return;
        for (const p of s.players) for (const r of RESOURCES) expect(mem[(p.seat + 1) % 4]!.est[p.seat]![r]).toBeCloseTo(p.resources[r], 5);
        seen++;
      });
      expect(seen).toBeGreaterThan(0);
    }
  });

  it('sees which card its own theft or loss was, and keeps the input unchanged', () => {
    let s = runSetup(newGame(3));
    s = structuredClone(s);
    s.players[0]!.resources = bag({ timber: 1 });
    s.players[1]!.resources = bag({ ore: 1, grain: 1 });
    s.players[2]!.resources = bag({});
    const before: BotMemory = { ...newMemory(3), started: true, est: s.players.map((p) => ({ ...p.resources })) };
    s.phase = 'main';
    s.current = 0;
    s.step = 'steal';
    s.stealCandidates = [1];
    const frozen = JSON.stringify(before);
    const r = must(s, 0, { type: 'steal', victim: 1 });
    const mine = observe(before, getView(r.state, 0), eventsFor(r.events, 0));
    const theirs = observe(before, getView(r.state, 1), eventsFor(r.events, 1));
    const other = observe(before, getView(r.state, 2), eventsFor(r.events, 2));
    expect(mine.est[1]).toEqual(r.state.players[1]!.resources);
    expect(theirs.est[0]).toEqual(r.state.players[0]!.resources);
    expect(other.est[1]).toMatchObject({ ore: 0.5, grain: 0.5 });
    expect(JSON.stringify(before)).toBe(frozen);
  });
});
