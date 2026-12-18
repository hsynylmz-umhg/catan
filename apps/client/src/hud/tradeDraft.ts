import { COMMODITIES, COSTS, RESOURCES, type Action, type Buyable, type Commodity, type Resource, type ResourceBag } from '@kervan/shared';
import { type Goods, emptyGoods, goodsTotal, splitGoods } from '../ui/common';

/**
 * The dock's 4-row trade panel, as pure data: tap the hand to want (+1), tap the pick row to give
 * (+1, or a whole bank-rate chunk on the bank tab), tap the want / give rows to take one back.
 */
export type Good = Resource | Commodity;
export type TradeTab = 'players' | 'bank';
export interface Draft {
  tab: TradeTab;
  want: Goods;
  give: Goods;
  /** The build tile that opened the panel with its missing cards (tapping it again closes the panel). */
  fromBuild: Buyable | null;
}
/** A count per good: what the hand holds, or the bank rate. */
export type CountOf = (g: Good) => number;

const GOODS: Good[] = [...RESOURCES, ...COMMODITIES];

export function newDraft(want: Partial<Goods> = {}, fromBuild: Buyable | null = null): Draft {
  return { tab: 'players', want: { ...emptyGoods(), ...want }, give: emptyGoods(), fromBuild };
}

export function addWant(d: Draft, g: Good): Draft | 'inGive' {
  if (d.give[g] > 0) return 'inGive';
  return { ...d, want: { ...d.want, [g]: d.want[g] + 1 } };
}

export function removeWant(d: Draft, g: Good): Draft {
  return { ...d, want: { ...d.want, [g]: Math.max(0, d.want[g] - 1) } };
}

const step = (d: Draft, g: Good, rate: CountOf) => (d.tab === 'bank' ? rate(g) : 1);

export function addGive(d: Draft, g: Good, have: CountOf, rate: CountOf): Draft | 'inWant' | 'none' {
  if (d.want[g] > 0) return 'inWant';
  const next = d.give[g] + step(d, g, rate);
  if (next > have(g)) return 'none';
  return { ...d, give: { ...d.give, [g]: next } };
}

export function removeGive(d: Draft, g: Good, rate: CountOf): Draft {
  return { ...d, give: { ...d.give, [g]: Math.max(0, d.give[g] - step(d, g, rate)) } };
}

/** A new tab starts with nothing given: player and bank gives are counted differently. */
export function setTab(d: Draft, tab: TradeTab): Draft {
  return { ...d, tab, give: emptyGoods() };
}

/** How many cards the bank owes for what is given. */
export function credits(d: Draft, rate: CountOf): number {
  return GOODS.reduce((n, g) => n + Math.floor(d.give[g] / rate(g)), 0);
}

export function isReady(d: Draft, rate: CountOf): boolean {
  const wants = goodsTotal(d.want);
  if (wants === 0) return false;
  if (d.tab === 'players') return goodsTotal(d.give) > 0;
  return GOODS.every((g) => d.give[g] % rate(g) === 0) && credits(d, rate) === wants;
}

/** One bankTrade per wanted card, paired in goods order with the rate-sized chunks given. */
export function bankActions(d: Draft, rate: CountOf): { give: Good; want: Good }[] {
  if (d.tab !== 'bank' || !isReady(d, rate)) return [];
  const gives = GOODS.flatMap((g) => Array<Good>(d.give[g] / rate(g)).fill(g));
  const wants = GOODS.flatMap((g) => Array<Good>(d.want[g]).fill(g));
  return wants.map((want, i) => ({ give: gives[i]!, want }));
}

/** The engine wants bare resource bags outside Wardens, resources + all three commodities in it. */
export function offerAction(d: Draft, knights: boolean): Action {
  if (knights) return { type: 'offerTrade', give: d.give, want: d.want };
  return { type: 'offerTrade', give: splitGoods(d.give).resources, want: splitGoods(d.want).resources };
}

/** What `item` still lacks; `cost` overrides the price (Wardens: Medicine makes a keep cheaper). */
export function missingFor(bag: ResourceBag, item: Buyable, cost: Partial<ResourceBag> = COSTS[item]): Partial<ResourceBag> {
  const out: Partial<ResourceBag> = {};
  for (const r of RESOURCES) {
    const lack = (cost[r] ?? 0) - bag[r];
    if (lack > 0) out[r] = lack;
  }
  return out;
}
