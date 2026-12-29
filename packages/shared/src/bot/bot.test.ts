import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nextInt } from '../engine/rng';
import { deepFreeze, edit } from '../engine/testkit';
import { getView } from '../engine/view';
import { type DecreeCard, type GameConfig, type GameState, RESOURCES, type ResourceBag, type Seat, bagTotal, emptyBag } from '../types';
import { type BrainMaker, playGame } from './arena';
import { decide, duty } from './decide';
import { type BotMemory, newMemory, observe } from './memory';
import { V0 } from './weights.v0';

const config = (seed: number, more: Partial<GameConfig> = {}): GameConfig => ({ mapSize: 'standard', targetPoints: 10, seed, ...more });

/** An expert that also shows its memory and view to the test before every decision. */
const watched =
  (look: (state: GameState, seat: Seat, memory: BotMemory, seed: number) => void): BrainMaker =>
  (n) => {
    let memory = newMemory(n);
    return {
      see: (view, events) => (memory = observe(memory, view, events)),
      move: (state, seat, seed) => {
        look(state, seat, memory, seed);
        return decide(getView(state, seat), memory, V0, seed);
      },
    };
  };

/** The same game as `seat` sees it, with everything `seat` cannot know dealt anew. */
function scramble(s: GameState, seat: Seat, seed: number): GameState {
  const rng = { s: seed };
  const deal = <T>(xs: T[]): T[] => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = nextInt(rng, i + 1);
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  };
  return edit(s, (x) => {
    const hidden: DecreeCard[] = deal([...x.deck, ...x.players.filter((p) => p.seat !== seat).flatMap((p) => [...p.cards, ...p.newCards])]);
    for (const p of x.players) {
      if (p.seat === seat) continue;
      p.cards = hidden.splice(0, p.cards.length);
      p.newCards = hidden.splice(0, p.newCards.length);
      const hand: ResourceBag = emptyBag();
      for (let n = bagTotal(p.resources); n > 0; n--) hand[RESOURCES[nextInt(rng, 5)]!]++;
      p.resources = hand;
    }
    x.deck = hidden;
    x.rng = nextInt(rng, 2 ** 31);
    x.config.seed = nextInt(rng, 2 ** 31);
  });
}

describe('the bot does not cheat', () => {
  it('decides the same when everything it cannot see is dealt anew', () => {
    const steps = new Set<string>();
    let states = 0;
    for (const [seed, more] of [[1, {}], [2, {}], [3, { hidden: true }], [4, { quickStart: true }]] as const) {
      const look = watched((s, seat, memory, n) => {
        const other = scramble(s, seat, n);
        expect(other.config.seed).not.toBe(s.config.seed);
        expect(decide(getView(other, seat), memory, V0, n)).toEqual(decide(getView(s, seat), memory, V0, n));
        steps.add(s.phase === 'setup' ? 'setup' : duty(s, seat) === 'respond' ? 'respond' : s.trade ? 'settle' : s.step);
        states++;
      });
      playGame({ config: config(seed, more), brains: [look, look, look, look] });
    }
    expect(states).toBeGreaterThan(600);
    expect([...steps].sort()).toEqual(['actions', 'discard', 'moveBandit', 'respond', 'roll', 'settle', 'setup', 'steal']);
  });

  it('its files cannot reach the game state', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      if (dirname(file) === here) expect(src, file).not.toMatch(/\b(GameState|Situation|applyAction|createGame)\b/);
      for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'(\.[^']+)';/gms)) visit(resolve(dirname(file), `${m[1]}.ts`));
    };
    visit(resolve(here, 'index.ts'));
    const names = [...seen].map((f) => f.replace(/\\/g, '/').split('/src/')[1]);
    for (const n of ['engine/game.ts', 'engine/view.ts', 'engine/testkit.ts', 'bot/arena.ts']) expect(names).not.toContain(n);
    expect(names).toContain('bot/decide.ts');
  });

  it('is pure: same input, same move, nothing changed', () => {
    const look = watched((s, seat, memory, n) => {
      const view = deepFreeze(getView(s, seat));
      const m = deepFreeze(structuredClone(memory));
      expect(decide(view, m, V0, n)).toEqual(decide(view, m, V0, n));
    });
    playGame({ config: config(9), brains: [look, look, look, look], maxTurns: 40 });
  });
});
