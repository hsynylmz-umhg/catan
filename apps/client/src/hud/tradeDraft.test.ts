import { describe, expect, it } from 'vitest';
import { type GameState, type Variant, PLAYER_COLORS, applyAction, createGame, getView } from '@kervan/shared';
import { bankRate } from '../engineSafe';
import {
  type Draft,
  type Good,
  addGive,
  addWant,
  bankActions,
  credits,
  isReady,
  missingFor,
  newDraft,
  offerAction,
  removeGive,
  removeWant,
  setTab,
} from './tradeDraft';

const rate = (g: Good) => (g === 'fiber' ? 2 : 4);
const have = (g: Good) => ({ timber: 2, stone: 3, grain: 1, fiber: 4, ore: 5, paper: 4 } as Record<string, number>)[g] ?? 0;

describe('trade draft', () => {
  it('tapping the hand adds one want each time', () => {
    let d = newDraft({ timber: 1 });
    d = addWant(d, 'timber') as Draft;
    expect(d.want.timber).toBe(2);
    expect(removeWant(d, 'timber').want.timber).toBe(1);
    expect(removeWant(newDraft(), 'timber').want.timber).toBe(0);
  });

  it('a good cannot be on both sides', () => {
    const d = newDraft({ timber: 1 });
    expect(addGive(d, 'timber', have, rate)).toBe('inWant');
    const d2 = addGive(newDraft(), 'stone', have, rate) as Draft;
    expect(addWant(d2, 'stone')).toBe('inGive');
  });

  it('players give one at a time, capped by the hand', () => {
    let d = newDraft({ timber: 1 });
    d = addGive(d, 'grain', have, rate) as Draft;
    expect(d.give.grain).toBe(1);
    expect(addGive(d, 'grain', have, rate)).toBe('none');
    expect(isReady(d, rate)).toBe(true);
    expect(isReady(newDraft({ timber: 1 }), rate)).toBe(false);
  });

  it('bank gives a whole rate chunk per tap and switching tab clears give', () => {
    let d = setTab(addGive(newDraft({ timber: 1 }), 'stone', have, rate) as Draft, 'bank');
    expect(d.give.stone).toBe(0);
    d = addGive(d, 'fiber', have, rate) as Draft;
    expect(d.give.fiber).toBe(2);
    expect(credits(d, rate)).toBe(1);
    expect(isReady(d, rate)).toBe(true);
    expect(removeGive(d, 'fiber', rate).give.fiber).toBe(0);
    // a chunk needs the whole rate in hand: grain 1 < 4
    expect(addGive(d, 'grain', have, rate)).toBe('none');
  });

  it('bank is not ready until credits match the wants', () => {
    const d = addGive(setTab(newDraft({ timber: 1, grain: 1 }), 'bank'), 'fiber', have, rate) as Draft;
    expect(isReady(d, rate)).toBe(false);
    expect(bankActions(d, rate)).toEqual([]);
    // giving more than asked is not ready either
    const over = addGive(setTab(newDraft({ timber: 1 }), 'bank'), 'fiber', have, rate) as Draft;
    const over2 = addGive(over, 'ore', have, rate) as Draft;
    expect(isReady(over2, rate)).toBe(false);
  });

  it('several bank wants become one bankTrade per card', () => {
    let d = setTab(newDraft({ timber: 1, grain: 1 }), 'bank');
    d = addGive(d, 'fiber', have, rate) as Draft;
    d = addGive(d, 'ore', have, rate) as Draft;
    expect(bankActions(d, rate)).toEqual([
      { give: 'fiber', want: 'timber' },
      { give: 'ore', want: 'grain' },
    ]);
  });

  it('two chunks of one good pay for two wants', () => {
    let d = setTab(newDraft({ timber: 2 }), 'bank');
    d = addGive(d, 'fiber', have, rate) as Draft;
    d = addGive(d, 'fiber', have, rate) as Draft;
    expect(bankActions(d, rate)).toEqual([
      { give: 'fiber', want: 'timber' },
      { give: 'fiber', want: 'timber' },
    ]);
  });

  it('commodities take part like resources (Wardens)', () => {
    let d = setTab(newDraft({ timber: 1 }), 'bank');
    d = addGive(d, 'paper', have, rate) as Draft;
    expect(bankActions(d, rate)).toEqual([{ give: 'paper', want: 'timber' }]);
  });

  it('missingFor lists what a purchase still lacks', () => {
    expect(missingFor({ timber: 1, stone: 0, grain: 0, fiber: 0, ore: 0 }, 'road')).toEqual({ stone: 1 });
    expect(missingFor({ timber: 0, stone: 0, grain: 1, fiber: 0, ore: 1 }, 'keep')).toEqual({ grain: 1, ore: 2 });
    expect(missingFor({ timber: 1, stone: 1, grain: 0, fiber: 0, ore: 0 }, 'road')).toEqual({});
    // Wardens Medicine: a keep costs 1 grain + 2 ore
    expect(missingFor({ timber: 0, stone: 0, grain: 1, fiber: 0, ore: 1 }, 'keep', { grain: 1, ore: 2 })).toEqual({ ore: 1 });
  });
});

/** The actions the panel sends must be accepted by the real engine in every mode it appears in. */
describe.each<Variant>(['classic', 'sea', 'knights'])('engine accepts the draft (%s)', (variant) => {
  const players = Array.from({ length: 3 }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
  const start = (): GameState => {
    const s: GameState = structuredClone(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10, variant }, players));
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.current = 0;
    s.step = 'actions';
    s.players[0]!.resources = { timber: 0, stone: 4, grain: 1, fiber: 4, ore: 4 };
    if (s.knights) s.knights.commodities[0] = { paper: 4, cloth: 0, coin: 0 };
    return s;
  };

  it('bank trades, rates from the engine', () => {
    let s = start();
    const r = (g: Good) => bankRate(getView(s, 0), 0, g);
    let d = setTab(newDraft({ timber: 1, grain: 1 }), 'bank');
    d = addGive(d, 'stone', (g) => (g === 'stone' ? 4 : 0), r) as Draft;
    d = addGive(d, 'ore', (g) => (g === 'ore' ? 4 : 0), r) as Draft;
    const list = bankActions(d, r);
    expect(list).toHaveLength(2);
    for (const a of list) {
      const res = applyAction(s, 0, { type: 'bankTrade', ...a });
      if (!res.ok) throw new Error(res.error);
      s = res.state;
    }
    expect(s.players[0]!.resources).toMatchObject({ timber: 1, grain: 2, stone: 0, ore: 0 });
  });

  it('player offer', () => {
    const s = start();
    let d = newDraft({ timber: 1 });
    d = addGive(d, 'grain', (g) => (g === 'grain' ? 1 : 0), rate) as Draft;
    const res = applyAction(s, 0, offerAction(d, variant === 'knights'));
    if (!res.ok) throw new Error(res.error);
    expect(res.state.trade).toMatchObject({ from: 0, give: { grain: 1 }, want: { timber: 1 } });
  });

  if (variant === 'knights') {
    it('commodities trade with the bank and in offers', () => {
      let s = start();
      const r = (g: Good) => bankRate(getView(s, 0), 0, g);
      const d = addGive(setTab(newDraft({ timber: 1 }), 'bank'), 'paper', () => 4, r) as Draft;
      const res = applyAction(s, 0, { type: 'bankTrade', ...bankActions(d, r)[0]! });
      if (!res.ok) throw new Error(res.error);
      s = res.state;
      expect(s.knights!.commodities[0]!.paper).toBe(0);
      const o = addGive(newDraft({ cloth: 1 }), 'grain', () => 1, rate) as Draft;
      const res2 = applyAction(s, 0, offerAction(o, true));
      if (!res2.ok) throw new Error(res2.error);
      expect(res2.state.trade?.want.cloth).toBe(1);
    });
  }
});
