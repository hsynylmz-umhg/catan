// What a bot remembers about the game: only what the events and views of its own seat tell.
import {
  COSTS,
  type DecreeCard,
  type GameEvent,
  type PlayerView,
  RESOURCES,
  type Resource,
  type ResourceBag,
  type Seat,
  TERRAIN_RESOURCE,
  type TradeBag,
  bagTotal,
  emptyBag,
} from '../types';


/** Plain JSON. It can always be folded again from the game log, so it is never saved. */
export interface BotMemory {
  /** Expected hand per seat: exact until a random steal, a discard or a bounty blurs it. */
  est: ResourceBag[];
  /** Decree cards seen played, by kind. */
  played: Partial<Record<DecreeCard, number>>;
  /** The main phase began (setup buildings are free). */
  started: boolean;
  /** Free roads the current player still has from a caravan card. */
  freeRoads: number;
  /** Offers this seat made this turn. */
  offers: number;
  /** This seat's open offer as last seen, and the ones nobody took with the hand it holds now. */
  openOffer: string | null;
  refused: string[];
  /** Hidden setup: where a seat took its starting goods; their kinds become known when the map is shown. */
  blindStart: { seat: Seat; vertex: number; keep: boolean }[];
  lastBuilt: { vertex: number; keep: boolean } | null;
}

export function newMemory(players: number): BotMemory {
  return {
    est: Array.from({ length: players }, emptyBag),
    played: {},
    started: false,
    freeRoads: 0,
    offers: 0,
    openOffer: null,
    refused: [],
    blindStart: [],
    lastBuilt: null,
  };
}

export const offerKey = (give: TradeBag, want: TradeBag, hand: ResourceBag): string =>
  [give, want, hand].map((b) => RESOURCES.map((r) => b[r]).join('')).join('>');

/** Adds `n` cards of unknown kind. */
function blur(bag: ResourceBag, n: number): void {
  for (const r of RESOURCES) bag[r] += n / RESOURCES.length;
}

/** Takes `cost` off an estimate; what it did not know it had comes off the other kinds. */
function spend(bag: ResourceBag, cost: Partial<ResourceBag>): void {
  let short = 0;
  for (const r of RESOURCES) {
    bag[r] -= cost[r] ?? 0;
    if (bag[r] < 0) {
      short -= bag[r];
      bag[r] = 0;
    }
  }
  scaleTo(bag, bagTotal(bag) - short);
}

function scaleTo(bag: ResourceBag, total: number): void {
  const have = bagTotal(bag);
  if (have > 1e-9) for (const r of RESOURCES) bag[r] *= Math.max(0, total) / have;
  else if (total > 0) blur(bag, total);
}

const add = (bag: ResourceBag, more: Partial<ResourceBag>, sign = 1): void => {
  for (const r of RESOURCES) bag[r] += sign * (more[r] ?? 0);
};

/** What a building on `vertex` gave in round 2 of setup. */
function startGoods(view: PlayerView, vertex: number, keep: boolean): ResourceBag {
  const out = emptyBag();
  for (const h of view.board.vertices[vertex]!.hexes) {
    const r = TERRAIN_RESOURCE[view.board.hexes[h]!.terrain];
    if (r) out[r] += keep ? 2 : 1;
  }
  return out;
}

/** Folds the events a seat received (with the view that came with them) into its memory. The input is not changed. */
export function observe(memory: BotMemory, view: PlayerView, events: readonly GameEvent[]): BotMemory {
  const m = structuredClone(memory);
  const you = view.you;
  const steals: Extract<GameEvent, { type: 'stole' }>[] = [];
  const reveal = () => {
    for (const b of m.blindStart) m.est[b.seat] = startGoods(view, b.vertex, b.keep);
    m.blindStart = [];
  };
  for (const e of events) {
    switch (e.type) {
      case 'turnStarted':
        if (!m.started && view.phase !== 'setup') reveal();
        m.started = true;
        m.freeRoads = 0;
        m.offers = 0;
        break;
      case 'built':
        if (!m.started) {
          if (e.kind === 'outpost' || e.kind === 'keep') m.lastBuilt = { vertex: e.vertex, keep: e.kind === 'keep' };
        } else if (e.kind === 'road' && m.freeRoads > 0) m.freeRoads--;
        else spend(m.est[e.seat]!, COSTS[e.kind]);
        break;
      case 'startingGoods':
        if (m.lastBuilt) m.blindStart.push({ seat: e.seat, ...m.lastBuilt });
        blur(m.est[e.seat]!, e.count);
        break;
      case 'produced':
        for (const k in e.gains) add(m.est[Number(k)]!, e.gains[k]!);
        break;
      case 'boughtCard':
        spend(m.est[e.seat]!, COSTS.card);
        break;
      case 'playedCard':
        m.played[e.card] = (m.played[e.card] ?? 0) + 1;
        if (e.card === 'caravan') m.freeRoads = 2;
        if (e.card === 'bounty') blur(m.est[e.seat]!, 2);
        break;
      case 'levied':
        for (const k in e.from) {
          const bag = m.est[Number(k)]!;
          const total = bagTotal(bag);
          bag[e.resource] = 0;
          scaleTo(bag, total - e.from[k]!);
        }
        m.est[e.seat]![e.resource] += e.total;
        break;
      case 'bankTraded': {
        const bag = m.est[e.seat]!;
        spend(bag, { [e.give]: e.giveCount });
        bag[e.want as Resource] += 1;
        break;
      }
      case 'tradeCompleted':
        spend(m.est[e.seat]!, e.give);
        spend(m.est[e.with]!, e.want);
        add(m.est[e.seat]!, e.want);
        add(m.est[e.with]!, e.give);
        m.openOffer = null;
        break;
      case 'tradeOffered':
        if (e.seat === you) m.offers++;
        break;
      case 'tradeCancelled':
        if (e.seat === you && m.openOffer) m.refused.push(m.openOffer);
        m.openOffer = null;
        break;
      case 'discarded': {
        const bag = m.est[e.seat]!;
        scaleTo(bag, bagTotal(bag) - e.count);
        break;
      }
      case 'stole': {
        steals.push(e);
        const from = m.est[e.victim]!;
        const n = bagTotal(from);
        if (n <= 0) break;
        const part = { ...from };
        for (const r of RESOURCES) {
          from[r] -= part[r] / n;
          m.est[e.seat]![r] += part[r] / n;
        }
        break;
      }
    }
  }
  if (view.phase !== 'setup') reveal();
  // One theft with this seat in it, seen as it happened: the own hand shows which card it was.
  const s = steals[0];
  if (you !== null && steals.length === 1 && events.length <= 3 && s && (s.seat === you || s.victim === you)) {
    const other = s.seat === you ? s.victim : s.seat;
    const before = memory.est[you]!;
    const now = view.players[you]!.resources!;
    const kind = RESOURCES.find((r) => Math.abs(now[r] - before[r]) > 0.5);
    if (kind) {
      m.est[other] = { ...memory.est[other]! };
      if (s.seat === you) spend(m.est[other]!, { [kind]: 1 });
      else m.est[other]![kind] += 1;
    }
  }
  // Hand sizes are public, and the own hand is known.
  for (const p of view.players) {
    if (p.seat === you) m.est[p.seat] = { ...p.resources! };
    else if (Math.abs(bagTotal(m.est[p.seat]!) - p.resourceCount) > 1e-6) scaleTo(m.est[p.seat]!, p.resourceCount);
  }
  // a refused offer stays refused until the own hand changes
  if (you !== null && RESOURCES.some((r) => m.est[you]![r] !== memory.est[you]![r])) m.refused = [];
  if (you !== null && view.trade?.from === you) m.openOffer = offerKey(view.trade.give, view.trade.want, view.players[you]!.resources!);
  return m;
}
