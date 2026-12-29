// The bot's move: score the legal actions, look a few own steps ahead with the best ones, say why.
// Input is what a human in that seat gets (PlayerView + remembered events), nothing else.
import {
  bankRate,
  distanceOk,
  outpostSpotOk,
  roadSpotOk,
  routeLength,
  validBanditHexes,
  validOutpostVertices,
  validRoadEdges,
} from '../engine/rules';
import { type Rng, nextFloat, seedToState } from '../engine/rng';
import { type Action, MIN_ROUTE_FOR_BONUS, type PlayerView, RESOURCES, type Resource, type ResourceBag, type Seat, type TradeOffer, emptyBag } from '../types';
import { COST, type Extra, type Vec, covers, geo, plus, raceOf, rivalDistances, rounds, seatExtra, spotValue, sum, vec, yieldAt } from './evaluate';
import { type BotMemory, offerKey } from './memory';
import type { Weights } from './weights.v0';

export type Goal =
  | 'setup'
  | 'roll'
  | 'road'
  | 'outpost'
  | 'keep'
  | 'card'
  | 'raider'
  | 'caravan'
  | 'bounty'
  | 'levy'
  | 'bank'
  | 'offer'
  | 'accept'
  | 'decline'
  | 'confirm'
  | 'cancel'
  | 'discard'
  /** Bandit moves by what weighed most: a rich hex closed, the leader held back, a needed card stolen. */
  | 'banditBlock'
  | 'banditLeader'
  | 'banditNeed'
  | 'steal'
  | 'end';

/** Why a move was made; kept small and plain so a later version can store and count it. */
export interface Why {
  goal: Goal;
  score: number;
  parts: Record<string, number>;
  /** The best few actions compared, best first. */
  top: { action: Action; score: number }[];
}
export interface Decision {
  action: Action;
  why: Why;
}
export interface DecideOptions {
  /** The own open offer waited long enough: take an accepter or drop it. */
  tradeExpired?: boolean;
}

type PublicTurn = Pick<PlayerView, 'phase' | 'current' | 'step' | 'discards' | 'trade'> & { players: readonly { seat: Seat }[] };

/** What the game waits for from `seat`: its move, an answer to an offer, or answers to its own offer (classic). */
export function duty(s: PublicTurn, seat: Seat): 'move' | 'respond' | 'await' | null {
  if (s.phase === 'finished') return null;
  if (s.phase === 'main' && s.step === 'discard') return s.discards[seat] ? 'move' : null;
  if (s.phase === 'main' && s.trade) {
    const t = s.trade;
    if (t.from !== seat) return t.responses[seat] ? null : 'respond';
    return s.players.every((p) => p.seat === seat || t.responses[p.seat]) ? 'move' : 'await';
  }
  return s.current === seat ? 'move' : null;
}

const toBag = (v: Vec): ResourceBag => Object.fromEntries(RESOURCES.map((r, i) => [r, Math.round(v[i]!)])) as ResourceBag;
const one = (i: number, n = 1): Vec => RESOURCES.map((_, k) => (k === i ? n : 0));

/** A position reached in thought during the own turn. */
interface Node {
  view: PlayerView;
  hand: Vec;
  points: number;
  freeRoads: number;
  played: boolean;
  raiders: number;
  raidersPlayed: number;
  /** Cards put to use, and value that the race estimate does not see. */
  used: number;
  bonus: number;
  first: Action | null;
  goal: Goal;
  depth: number;
  score: number;
}

class Thinker {
  readonly me: Seat;
  readonly target: number;
  readonly reach: number[];
  readonly rivals: Seat[];
  private rng: Rng;
  private cached = new Map<Seat, number>();

  readonly view: PlayerView;

  constructor(
    seen: PlayerView,
    readonly memory: BotMemory,
    readonly w: Weights,
    seed: number,
  ) {
    // nobody holds the longest road while two share it: keep its length, it still has to be beaten
    const shared = seen.longestRoute.owner === null ? Math.max(...seen.players.map((p) => routeLength(seen, p.seat))) : 0;
    const view = shared >= MIN_ROUTE_FOR_BONUS ? { ...seen, longestRoute: { owner: null, length: shared } } : seen;
    this.view = view;
    this.me = view.you!;
    this.target = view.config.targetPoints;
    this.rng = { s: seedToState(seed) };
    this.reach = view.phase === 'setup' ? [] : rivalDistances(view, this.me);
    this.rivals = view.players.map((p) => p.seat).filter((s) => s !== this.me);
  }

  /** Breaks ties without favouring low ids. */
  jitter(): number {
    return nextFloat(this.rng) * 1e-6;
  }

  hand(): Vec {
    return vec(this.view.players[this.me]!.resources!);
  }

  myExtra(hand: Vec): Extra {
    return seatExtra(this.view, this.me, hand);
  }

  myRounds(hand: Vec, view = this.view): number {
    return rounds(raceOf(view, this.me, this.myExtra(hand), this.w, this.reach), this.target, this.w);
  }

  rivalRounds(seat: Seat, hand: Vec = vec(this.memory.est[seat]!)): number {
    return rounds(raceOf(this.view, seat, seatExtra(this.view, seat, hand), this.w), this.target, this.w);
  }

  /** Rounds rival `seat` needs from here (cached). */
  far(seat: Seat): number {
    let t = this.cached.get(seat);
    if (t === undefined) this.cached.set(seat, (t = this.rivalRounds(seat)));
    return t;
  }

  /** 0..1: how much rival `seat` is the one to stop. */
  lead(seat: Seat): number {
    const best = Math.min(...this.rivals.map((s) => this.far(s)));
    return Math.exp((best - this.far(seat)) / 2);
  }

  nearWin(seat: Seat): boolean {
    return this.view.players[seat]!.publicPoints >= this.target - 2;
  }

  /** Cards a 7 is expected to cost before the next own turn, holding `hand` at the end of this one. */
  loss(hand: Vec): number {
    const n = this.view.players.length;
    const held = sum(hand);
    if (held <= 7) return 0;
    return (1 - Math.pow(5 / 6, n)) * Math.floor(held / 2);
  }

  // ---------------------------------------------------------------- own turn

  style(): number {
    const mine = this.far(this.me);
    const best = Math.min(...this.rivals.map((s) => this.far(s)));
    return mine < best - 1 ? this.w.lead : mine > best + 1 ? this.w.trail : 1;
  }

  rate(n: Node, style: number): Node {
    const x: Extra = { points: n.points, raiders: n.raiders, raidersPlayed: n.raidersPlayed, hand: n.hand };
    const race = raceOf(n.view, this.me, x, this.w, this.reach);
    const won = race.points >= this.target;
    n.score = won
      ? 1000 - n.depth
      : -rounds(race, this.target, this.w) + this.w.tempo * n.used + n.bonus - this.w.risk * style * this.loss(n.hand) - 1e-3 * n.depth;
    return n;
  }

  root(): Node {
    const p = this.view.players[this.me]!;
    const x = this.myExtra(this.hand());
    return {
      view: this.view,
      hand: x.hand,
      points: p.totalPoints!,
      freeRoads: this.view.freeRoads,
      played: p.playedCardThisTurn,
      raiders: x.raiders!,
      raidersPlayed: 0,
      used: 0,
      bonus: 0,
      first: null,
      goal: 'end',
      depth: 0,
      score: 0,
    };
  }

  /** Every sensible next step from `n`. */
  steps(n: Node): Node[] {
    const me = this.me;
    const { view, hand } = n;
    const out: Node[] = [];
    const own = this.view.players[me]!;
    const step = (action: Action, goal: Goal, change: Partial<Node>) =>
      out.push({ ...n, ...change, first: n.first ?? action, goal: n.first ? n.goal : goal, depth: n.depth + 1 });
    let outposts = 0;
    let keeps = 0;
    for (const k in view.buildings) if (view.buildings[k]!.owner === me) view.buildings[k]!.kind === 'keep' ? keeps++ : outposts++;
    let roads = 0;
    for (const k in view.roads) if (view.roads[k] === me) roads++;

    if (keeps < 4 && covers(hand, COST.keep)) {
      for (const k in view.buildings) {
        const b = view.buildings[k]!;
        if (b.owner !== me || b.kind !== 'outpost') continue;
        step({ type: 'upgrade', vertex: Number(k), to: 'keep' }, 'keep', {
          view: { ...view, buildings: { ...view.buildings, [k]: { owner: me, kind: 'keep' } } },
          hand: plus(hand, COST.keep, -1),
          points: n.points + 1,
          used: n.used + 5,
        });
      }
    }
    if (outposts < 5 && covers(hand, COST.outpost)) {
      for (const v of view.board.vertices) {
        if (!outpostSpotOk(view, me, v.id)) continue;
        step({ type: 'buildOutpost', vertex: v.id }, 'outpost', {
          view: { ...view, buildings: { ...view.buildings, [v.id]: { owner: me, kind: 'outpost' } } },
          hand: plus(hand, COST.outpost, -1),
          points: n.points + 1,
          used: n.used + 4,
        });
      }
    }
    if (roads < 15 && (n.freeRoads > 0 || covers(hand, COST.road))) {
      const len = routeLength(view, me);
      const holder = view.longestRoute;
      for (const e of view.board.edges) {
        if (!roadSpotOk(view, me, e.id)) continue;
        const next: PlayerView = { ...view, roads: { ...view.roads, [e.id]: me } };
        const now = routeLength(next, me);
        const takes = holder.owner !== me && now >= MIN_ROUTE_FOR_BONUS && now > holder.length;
        if (holder.owner === me || takes) next.longestRoute = { owner: me, length: now };
        step({ type: 'buildRoad', edge: e.id }, 'road', {
          view: next,
          hand: n.freeRoads > 0 ? hand : plus(hand, COST.road, -1),
          freeRoads: Math.max(0, n.freeRoads - 1),
          points: n.points + (takes ? 2 : 0),
          bonus: n.bonus + (now > len ? 1e-3 : 0),
        });
      }
    }
    if (view.deckCount > 0 && covers(hand, COST.card)) {
      const odds = this.deckOdds();
      step({ type: 'buyCard' }, 'card', {
        view: { ...view, deckCount: view.deckCount - 1 },
        hand: plus(hand, COST.card, -1),
        points: n.points + odds.glory,
        raiders: n.raiders + odds.raider,
        used: n.used + 3,
        bonus: n.bonus + this.w.card,
      });
    }
    if (!n.played) {
      const has = (c: string) => (own.cards as string[]).includes(c);
      if (has('caravan') && roads < 15) step({ type: 'playCard', card: 'caravan' }, 'caravan', { played: true, freeRoads: Math.min(2, 15 - roads), bonus: n.bonus - 0.3 });
      if (has('bounty')) {
        for (let i = 0; i < 5; i++) {
          for (let j = i; j < 5; j++) {
            step({ type: 'playCard', card: 'bounty', resources: [RESOURCES[i]!, RESOURCES[j]!] }, 'bounty', {
              played: true,
              hand: plus(plus(hand, one(i)), one(j)),
              bonus: n.bonus - 0.5,
            });
          }
        }
      }
      if (has('levy')) {
        RESOURCES.forEach((r, i) => {
          const total = this.rivals.reduce((q, s) => q + this.memory.est[s]![r], 0);
          step({ type: 'playCard', card: 'levy', resource: r }, 'levy', { played: true, hand: plus(hand, one(i, total)), bonus: n.bonus - 0.8 });
        });
      }
      if (has('raider')) {
        const rob = this.bandit()[0];
        const played = own.raidersPlayed + n.raidersPlayed + 1;
        const takes = view.strongestGuard.owner !== me && played >= 3 && played > view.strongestGuard.count;
        step({ type: 'playCard', card: 'raider' }, 'raider', {
          view: takes ? { ...view, strongestGuard: { owner: me, count: played } } : view,
          played: true,
          raiders: Math.max(0, n.raiders - 1),
          raidersPlayed: n.raidersPlayed + 1,
          points: n.points + (takes ? 2 : 0),
          bonus: n.bonus + this.w.raid * Math.max(0, rob?.score ?? 0) - 0.2,
        });
      }
    }
    // bank: only for a card that some purchase within reach is missing
    const wanted = this.missing(hand);
    if (wanted.size) {
      for (let g = 0; g < 5; g++) {
        const rate = bankRate(view, me, RESOURCES[g]!);
        if (hand[g]! < rate) continue;
        for (const i of wanted) {
          if (i === g) continue;
          step({ type: 'bankTrade', give: RESOURCES[g]!, want: RESOURCES[i]! }, 'bank', { hand: plus(plus(hand, one(g, rate), -1), one(i)) });
        }
      }
    }
    return out;
  }

  /** Kinds missing for a purchase that lacks at most two cards. */
  missing(hand: Vec): Set<number> {
    const out = new Set<number>();
    for (const cost of [COST.keep, COST.outpost, COST.card, COST.road]) {
      const lack = cost.map((c, i) => Math.max(0, c - Math.floor(hand[i]! + 1e-9)));
      if (sum(lack) > 0 && sum(lack) <= 2) lack.forEach((q, i) => q > 0 && out.add(i));
    }
    return out;
  }

  /** Chance that the next decree card is a raider / a glory card, from the cards seen so far. */
  deckOdds(): { raider: number; glory: number } {
    const large = this.view.config.mapSize === 'large';
    const own = this.view.players[this.me]!;
    const seen = (c: 'raider' | 'glory') => (this.memory.played[c] ?? 0) + [...own.cards!, ...own.newCards!].filter((x) => x === c).length;
    const total = this.view.deckCount + this.rivals.reduce((q, s) => q + this.view.players[s]!.cardCount, 0);
    const p = (n: number, c: 'raider' | 'glory') => Math.min(1, Math.max(0, n - seen(c)) / Math.max(1, total));
    return { raider: p(large ? 20 : 14, 'raider'), glory: p(5, 'glory') };
  }

  /** Best line of own steps from here; the root itself when nothing beats waiting. */
  search(from: Node = this.root()): { best: Node; ranked: Node[] } {
    const style = this.style();
    this.rate(from, style);
    let best = from;
    const firsts = new Map<string, Node>([['end', from]]);
    let front = [from];
    for (let d = 0; d < this.w.depth && front.length; d++) {
      const next = front.flatMap((n) => this.steps(n)).map((n) => this.rate(n, style));
      next.forEach((n) => (n.score += this.jitter()));
      next.sort((a, b) => b.score - a.score);
      for (const n of next) {
        const key = JSON.stringify(n.first);
        if (!firsts.has(key) || firsts.get(key)!.score < n.score) firsts.set(key, n);
      }
      if (next[0] && next[0].score > best.score) best = next[0];
      // keep the beam varied: at most two lines with the same first step
      const count = new Map<string, number>();
      front = [];
      for (const n of next) {
        const key = JSON.stringify(n.first);
        const c = count.get(key) ?? 0;
        if (c >= 2) continue;
        count.set(key, c + 1);
        front.push(n);
        if (front.length >= this.w.beam) break;
      }
    }
    return { best, ranked: [...firsts.values()].sort((a, b) => b.score - a.score) };
  }

  // ---------------------------------------------------------------- bandit

  private robCache: { hex: number; victim: Seat | null; score: number; parts: Record<string, number> }[] | null = null;

  /** Rounds one more card of each kind saves right now. */
  worth(hand = this.hand()): Vec {
    const now = this.myRounds(hand);
    return RESOURCES.map((_, i) => Math.max(0, now - this.myRounds(plus(hand, one(i)))) + 0.05);
  }

  /** Expected worth of the card stolen from `seat`. */
  loot(seat: Seat, worth: Vec): number {
    const est = vec(this.memory.est[seat]!);
    const n = sum(est);
    return n <= 0 ? 0 : est.reduce((q, x, i) => q + (x / n) * worth[i]!, 0);
  }

  /** Every bandit move, best first. */
  bandit(): NonNullable<Thinker['robCache']> {
    if (this.robCache) return this.robCache;
    const { view, w, me } = this;
    const g = geo(view.board);
    const worth = this.worth();
    const out = [];
    for (const h of view.board.hexes) {
      if (h.id === view.bandit || h.terrain === 'sea') continue;
      const parts: Record<string, number> = { block: 0, leader: 0, need: 0, own: 0 };
      const make = (g.pips[h.id]! / 36) * view.players.length;
      let victim: Seat | null = null;
      let prize = 0;
      for (const v of h.vertices) {
        const b = view.buildings[v];
        if (!b) continue;
        const lost = g.kind[h.id]! < 0 ? 0 : make * (b.kind === 'keep' ? 2 : 1);
        if (b.owner === me) parts.own! -= w.own * lost;
        else {
          parts.block! += w.block * lost;
          parts.leader! += w.leader * lost * this.lead(b.owner);
          if (view.players[b.owner]!.resourceCount > 0) {
            const q = this.prize(b.owner, worth);
            if (victim === null || q > prize) {
              victim = b.owner;
              prize = q;
            }
          }
        }
      }
      parts.need = prize;
      out.push({ hex: h.id, victim, score: parts.block! + parts.leader! + parts.need + parts.own! + this.jitter(), parts });
    }
    return (this.robCache = out.sort((a, b) => b.score - a.score));
  }

  /** Robbing `seat`: the card for us, a little more when it slows the leader. */
  prize(seat: Seat, worth: Vec): number {
    return this.w.need * this.loot(seat, worth) + 0.2 * this.lead(seat);
  }

  // ---------------------------------------------------------------- trade

  /** Rounds rival `seat` gains by getting `get` for `pay`. */
  rivalGain(seat: Seat, get: Vec, pay: Vec): number {
    const est = vec(this.memory.est[seat]!);
    return this.far(seat) - this.rivalRounds(seat, plus(plus(est, get), pay, -1).map((x) => Math.max(0, x)));
  }

  fair(mine: number, seat: Seat, theirs: number): boolean {
    if (this.nearWin(seat)) return false;
    const ahead = this.far(seat) < this.far(this.me) ? this.w.tradeLead : 1;
    return mine >= this.w.tradeMin && mine > theirs * this.w.tradeShare * ahead;
  }

  /** Own gain in rounds of swapping `pay` for `get`: what the turn (or the wait) is worth after and before. */
  ownGain(get: Vec, pay: Vec): number {
    const hand = this.hand();
    const swapped = plus(plus(hand, get), pay, -1);
    if (this.view.current !== this.me) {
      const style = this.w.risk * this.style();
      return this.myRounds(hand) - this.myRounds(swapped) - style * (this.loss(swapped) - this.loss(hand)) + this.w.tempo * (this.ready(swapped) - this.ready(hand));
    }
    const root = this.root();
    return this.search({ ...root, hand: swapped }).best.score - this.search(root).best.score;
  }

  /** Cards the best single purchase would use. */
  ready(hand: Vec): number {
    const me = this.me;
    if (covers(hand, COST.keep) && Object.values(this.view.buildings).some((b) => b.owner === me && b.kind === 'outpost')) return 5;
    return covers(hand, COST.outpost) ? 4 : covers(hand, COST.card) ? 3 : 0;
  }

  /** An offer that would make a purchase possible at once, or null. `now` = score of the best line without it. */
  offer(now: number): { give: ResourceBag; want: ResourceBag; gain: number } | null {
    const { view, me, memory } = this;
    if (memory.offers >= 2 || view.trade) return null;
    const hand = this.hand();
    const root = this.root();
    let best: { give: ResourceBag; want: ResourceBag; gain: number } | null = null;
    const partners = this.rivals.filter((s) => !this.nearWin(s) && view.players[s]!.resourceCount > 0);
    if (!partners.length) return null;
    const spot = view.board.vertices.some((v) => outpostSpotOk(view, me, v.id));
    const own = view.players[me]!.piecesLeft;
    const upgrade = own.keep > 0 && Object.values(view.buildings).some((b) => b.owner === me && b.kind === 'outpost');
    const goals = [upgrade ? COST.keep : null, spot && own.outpost > 0 ? COST.outpost : null, view.deckCount > 0 ? COST.card : null];
    for (const cost of goals) {
      if (!cost) continue;
      const lack = cost.map((c, i) => Math.max(0, c - hand[i]!));
      const kinds = lack.filter((q) => q > 0).length;
      if (kinds !== 1 || sum(lack) > 2) continue;
      const units = sum(lack);
      const holders = partners.filter((s) => lack.every((q, i) => q === 0 || memory.est[s]![RESOURCES[i]!] >= q * 0.6));
      if (!holders.length) continue;
      for (let g = 0; g < 5; g++) {
        if (lack[g]! > 0) continue;
        const spare = hand[g]! - cost[g]!;
        // one for one first; a second try may add a card
        const n = units + (memory.offers > 0 ? 1 : 0);
        if (spare < n) continue;
        const give = one(g, n);
        const key = offerKey(toBag(give), toBag(lack), view.players[me]!.resources!);
        if (memory.refused.includes(key)) continue;
        const gain = this.search({ ...root, hand: plus(plus(hand, lack), give, -1) }).best.score - now;
        if (best && gain <= best.gain) continue;
        const takers = holders.filter((s) => {
          const theirs = this.rivalGain(s, give, lack);
          return theirs > 0 && this.fair(gain, s, theirs);
        });
        if (takers.length) best = { give: toBag(give), want: toBag(lack), gain };
      }
    }
    return best;
  }
}

const why = (goal: Goal, score: number, parts: Record<string, number> = {}, top: Why['top'] = []): Why => ({ goal, score, parts, top });

function setup(t: Thinker): Decision {
  const { view, w, me } = t;
  const have = [0, 0, 0, 0, 0];
  for (const k in view.buildings) {
    if (view.buildings[k]!.owner === me) yieldAt(view, Number(k), 1).forEach((y, i) => (have[i]! += y));
  }
  const s = view.setup!;
  const n = view.players.length;
  if (s.expecting !== 'road') {
    const ranked = validOutpostVertices(view, me)
      .map((v) => {
        const parts = { spot: spotValue(view, v, have, w), next: 0 };
        // room to grow: the best open corner two steps away
        for (const a of view.board.vertices[v]!.adjacent) {
          for (const b of view.board.vertices[a]!.adjacent) if (b !== v && distanceOk(view, b)) parts.next = Math.max(parts.next, w.expansion * spotValue(view, b, have, w));
        }
        return { action: { type: 'buildOutpost', vertex: v } as Action, score: parts.spot + parts.next + t.jitter(), parts };
      })
      .sort((a, b) => b.score - a.score);
    const best = ranked[0]!;
    return { action: best.action, why: why('setup', best.score, best.parts, ranked.slice(0, 3)) };
  }
  // road: toward the best corner that is likely still free when the outposts are down
  const free = view.board.vertices.filter((v) => distanceOk(view, v.id)).map((v) => ({ v: v.id, value: spotValue(view, v.id, have, w) }));
  free.sort((a, b) => b.value - a.value);
  const toCome = s.round === 1 ? 2 * n - 1 - me : me; // outposts still to be placed by anyone
  const value = new Map(free.map((f, i) => [f.v, f.value * (i < toCome ? w.taken : 1)]));
  const ranked = validRoadEdges(view, me)
    .map((e) => {
      const { a, b } = view.board.edges[e]!;
      let next = 0;
      for (const end of [a, b]) {
        if (view.buildings[end]) continue;
        next = Math.max(next, value.get(end) ?? 0);
        for (const x of view.board.vertices[end]!.adjacent) if (!view.buildings[x]) next = Math.max(next, value.get(x) ?? 0);
      }
      return { action: { type: 'buildRoad', edge: e } as Action, score: next + t.jitter() };
    })
    .sort((a, b) => b.score - a.score);
  return { action: ranked[0]!.action, why: why('setup', ranked[0]!.score, { next: ranked[0]!.score }, ranked.slice(0, 3)) };
}

function discard(t: Thinker): Decision {
  let hand = t.hand();
  const start = t.myRounds(hand);
  const out = [0, 0, 0, 0, 0];
  for (let n = t.view.discards[t.me]!; n > 0; n--) {
    let best = -1;
    let score = -Infinity;
    for (let i = 0; i < 5; i++) {
      if (hand[i]! < 1) continue;
      // a deep pile hides its last cards from the race estimate, so prefer the taller one on a tie
      const s = -t.myRounds(plus(hand, one(i), -1)) + 0.02 * hand[i]!;
      if (s > score) {
        score = s;
        best = i;
      }
    }
    hand = plus(hand, one(best), -1);
    out[best]!++;
  }
  return { action: { type: 'discard', resources: toBag(out) }, why: why('discard', start - t.myRounds(hand)) };
}

function moveBandit(t: Thinker): Decision {
  const ranked = t.bandit();
  const best = ranked[0]!;
  const { block, leader, need } = best.parts as { block: number; leader: number; need: number };
  const goal: Goal = need >= block && need >= leader ? 'banditNeed' : leader >= block ? 'banditLeader' : 'banditBlock';
  return {
    action: { type: 'moveBandit', hex: best.hex },
    why: why(goal, best.score, best.parts, ranked.slice(0, 3).map((r) => ({ action: { type: 'moveBandit', hex: r.hex }, score: r.score }))),
  };
}

function steal(t: Thinker): Decision {
  const worth = t.worth();
  const ranked = t.view.stealCandidates.map((s) => ({ action: { type: 'steal', victim: s } as Action, score: t.prize(s, worth) + t.jitter() })).sort((a, b) => b.score - a.score);
  return { action: ranked[0]!.action, why: why('steal', ranked[0]!.score, {}, ranked) };
}

function respond(t: Thinker, trade: TradeOffer): Decision {
  const get = vec(trade.give);
  const pay = vec(trade.want);
  const no = (score: number, parts = {}): Decision => ({ action: { type: 'respondTrade', accept: false }, why: why('decline', score, parts) });
  if (!covers(t.hand(), pay) || t.nearWin(trade.from)) return no(0);
  const mine = t.ownGain(get, pay);
  const theirs = Math.max(0, t.rivalGain(trade.from, pay, get));
  if (!t.fair(mine, trade.from, theirs)) return no(mine, { mine, theirs });
  return { action: { type: 'respondTrade', accept: true }, why: why('accept', mine, { mine, theirs }) };
}

/** The own offer is answered (or waited long enough): the least dangerous taker, or drop it. */
function settle(t: Thinker, trade: TradeOffer): Decision {
  const [give, want] = [vec(trade.give), vec(trade.want)];
  const accepted = t.rivals.filter((s) => trade.responses[s] === 'accept');
  const mine = accepted.length && covers(t.hand(), give) ? t.ownGain(want, give) : 0;
  // the offer went to everybody, also to those it would help more than us
  const takers = accepted.filter((s) => t.fair(mine, s, Math.max(0, t.rivalGain(s, give, want)))).sort((a, b) => t.far(b) - t.far(a));
  if (takers.length) return { action: { type: 'confirmTrade', with: takers[0]! }, why: why('confirm', 0) };
  return { action: { type: 'cancelTrade' }, why: why('cancel', 0) };
}

function ownTurn(t: Thinker): Decision {
  const { best, ranked } = t.search();
  const top = ranked.slice(0, 4).map((n) => ({ action: n.first ?? ({ type: 'endTurn' } as Action), score: n.score }));
  const wait = ranked.find((n) => n.first === null)!.score;
  // ask the others before paying the bank or giving up
  if (best.score < 900 && (best.first === null || best.first.type === 'bankTrade')) {
    const o = t.offer(best.score);
    if (o) return { action: { type: 'offerTrade', give: o.give, want: o.want }, why: why('offer', o.gain, { gain: o.gain }, top) };
  }
  if (!best.first) return { action: { type: 'endTurn' }, why: why('end', 0, {}, top) };
  return { action: best.first, why: why(best.goal, best.score - wait, { rounds: best.score, wait }, top) };
}

function beforeRoll(t: Thinker): Decision {
  const roll: Decision = { action: { type: 'roll' }, why: why('roll', 0) };
  const { view, me } = t;
  const p = view.players[me]!;
  if (p.playedCardThisTurn || !p.cards!.includes('raider')) return roll;
  const raid = (goal: number): Decision => ({ action: { type: 'playCard', card: 'raider' }, why: why('raider', goal) });
  const played = p.raidersPlayed + 1;
  const takes = view.strongestGuard.owner !== me && played >= 3 && played > view.strongestGuard.count;
  if (takes && p.totalPoints! + 2 >= t.target) return raid(1000);
  // the bandit sits on an own hex: chase it before the dice
  const g = geo(view.board);
  const hurt = view.board.hexes[view.bandit]!.vertices.some((v) => view.buildings[v]?.owner === me) && g.kind[view.bandit]! >= 0;
  return hurt && t.bandit()[0]!.score > 0 ? raid(t.bandit()[0]!.score) : roll;
}

/**
 * What the seat of `view` does now, or null when it has nothing to do. Pure: the same input gives the same move, and
 * neither argument is changed. `seed` only breaks ties.
 */
export function decide(view: PlayerView, memory: BotMemory, w: Weights, seed: number, opts: DecideOptions = {}): Decision | null {
  const me = view.you;
  if (me === null) return null;
  const d = duty(view, me);
  if (d === null || (d === 'await' && !opts.tradeExpired)) return null;
  const t = new Thinker(view, memory, w, seed);
  if (view.phase === 'setup') return setup(t);
  if (view.step === 'discard') return discard(t);
  if (view.trade) return d === 'respond' ? respond(t, view.trade) : settle(t, view.trade);
  switch (view.step) {
    case 'roll':
      return beforeRoll(t);
    case 'moveBandit':
      return moveBandit(t);
    case 'steal':
      return steal(t);
    case 'actions':
      return ownTurn(t);
  }
  return null;
}

/** A plain legal move without any judgement: the way out when `decide` fails. Null when nothing is asked of the seat. */
export function safeMove(view: PlayerView): Action | null {
  const me = view.you;
  if (me === null) return null;
  const d = duty(view, me);
  if (d === null) return null;
  if (view.phase === 'setup') {
    return view.setup!.expecting === 'road'
      ? { type: 'buildRoad', edge: validRoadEdges(view, me)[0]! }
      : { type: 'buildOutpost', vertex: validOutpostVertices(view, me)[0]! };
  }
  if (view.step === 'discard') {
    const left = { ...view.players[me]!.resources! };
    const out = emptyBag();
    for (let n = view.discards[me]!; n > 0; n--) {
      const r = RESOURCES.reduce((a: Resource, b) => (left[b] > left[a] ? b : a), RESOURCES[0]!);
      left[r]--;
      out[r]++;
    }
    return { type: 'discard', resources: out };
  }
  if (d === 'respond') return { type: 'respondTrade', accept: false };
  switch (view.step) {
    case 'roll':
      return { type: 'roll' };
    case 'moveBandit':
      return { type: 'moveBandit', hex: validBanditHexes(view, me)[0]! };
    case 'steal':
      return { type: 'steal', victim: view.stealCandidates[0]! };
    case 'actions':
      return { type: 'endTurn' };
  }
  return null;
}
