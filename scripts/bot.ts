// Test bot: joins a room and plays simple legal moves. For local testing only.
// Usage: npx tsx scripts/bot.ts <ROOM_CODE> [name] [ws-url]
import {
  applyAction,
  canAfford,
  emptyBag,
  RESOURCES,
  movableShips,
  shipTargets,
  validBanditHexes,
  validShipEdges,
  validOutpostVertices,
  validRoadEdges,
  validUpgradeVertices,
  TRACKS,
  type Action,
  type GameState,
  type PlayerView,
  type ResourceBag,
  type ServerMsg,
} from '@kervan/shared';
import { botMove } from '../packages/shared/src/engine/testkit';

const [code, name = 'Bot', url = 'ws://localhost:3000/ws'] = process.argv.slice(2);
/** Pause before each Wardens move (ms); BOT_DELAY=30 makes a fast trial game. */
const DELAY = Number(process.env.BOT_DELAY ?? 600);
if (!code) {
  console.error('usage: [BOT_DELAY=ms] npx tsx scripts/bot.ts <ROOM_CODE> [name] [ws-url]');
  process.exit(1);
}

const ws = new WebSocket(url);
let token: string | null = null;
let lastKey = '';
const send = (m: unknown) => ws.send(JSON.stringify(m));
const act = (action: Action) => {
  console.log('->', JSON.stringify(action));
  send({ t: 'action', action });
};
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

/** Sea: prefer ship spots nearest to a small island (board.islands), so ships actually sail somewhere. */
function seaPick(v: PlayerView, edges: number[]): number {
  const isl = (v.board.islands ?? []).flat().map((h) => v.board.hexes[h]);
  if (!isl.length || Math.random() < 0.2) return pick(edges);
  const d = (e: number) => {
    const E = v.board.edges[e];
    const x = (v.board.vertices[E.a].x + v.board.vertices[E.b].x) / 2;
    const y = (v.board.vertices[E.a].y + v.board.vertices[E.b].y) / 2;
    return Math.min(...isl.map((h) => Math.hypot(h.x - x, h.y - y)));
  };
  return edges.reduce((a, b) => (d(b) < d(a) ? b : a));
}

function discardFor(bag: ResourceBag, count: number): ResourceBag {
  const out = { timber: 0, stone: 0, grain: 0, fiber: 0, ore: 0 } as ResourceBag;
  let need = count;
  const left = { ...bag };
  while (need > 0) {
    const r = RESOURCES.reduce((a, b) => (left[a] >= left[b] ? a : b));
    left[r]--;
    out[r]++;
    need--;
  }
  return out;
}

/** RUSH: nobody has a turn, so react to whatever is open to this seat. Returns true when it acted. */
function playRush(v: PlayerView, me: number): boolean {
  const mine = v.players[me];
  const r = v.rush!;
  if (v.step === 'discard') {
    const owed = v.discards?.[me] ?? 0;
    const key = `discard|${r.rolls}`;
    if (owed > 0 && key !== lastKey) {
      lastKey = key;
      act({ type: 'discard', resources: discardFor(mine.resources!, owed) });
      return true;
    }
    return false; // locked: only debtors may act
  }
  if (r.banditMover === me) {
    const key = `bandit|${r.rolls}|${r.banditStep}`;
    if (key === lastKey) return false;
    lastKey = key;
    if (r.banditStep === 'steal') act({ type: 'steal', victim: pick(v.stealCandidates) });
    else act({ type: 'moveBandit', hex: pick(validBanditHexes(v, me)) });
    return true;
  }
  for (const o of Object.values(r.offers)) {
    if (o.from === me || o.responses[me] !== undefined) continue;
    const key = `offer|${o.from}|${r.rolls}|${JSON.stringify(o.want)}`;
    if (key === lastKey) continue;
    lastKey = key;
    const ok = RESOURCES.every((x) => (mine.resources?.[x] ?? 0) >= o.want[x]);
    act({ type: 'respondTrade', from: o.from, accept: ok });
    return true;
  }
  // Otherwise now and then build the cheapest legal thing.
  if (Math.random() >= 0.3) return false;
  const free = r.freeRoads[me] ?? 0;
  const rd = validRoadEdges(v, me);
  if (rd.length && (free > 0 || canAfford(v, me, 'road'))) return act({ type: 'buildRoad', edge: pick(rd) }), true;
  const op = validOutpostVertices(v, me);
  if (op.length && canAfford(v, me, 'outpost')) return act({ type: 'buildOutpost', vertex: pick(op) }), true;
  const up = validUpgradeVertices(v, me);
  if (up.length && canAfford(v, me, 'keep')) return act({ type: 'upgrade', vertex: up[0], to: 'keep' }), true;
  return false;
}

// RUSH actions are spaced 600-1500 ms apart; each one is decided on the freshest view when its timer fires.
let rushView: PlayerView | null = null;
let rushTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRush(v: PlayerView) {
  rushView = v;
  if (rushTimer) return;
  rushTimer = setTimeout(() => {
    rushTimer = null;
    const cur = rushView;
    if (cur && cur.you !== null && cur.phase === 'main' && cur.rush) playRush(cur, cur.you);
  }, 600 + Math.random() * 900);
}

/**
 * Wardens: the whole game as far as this seat can tell, hidden parts filled in with stand-ins of the right size
 * (other hands, decks, goods), so the engine's random test bot (`botMove`, which plays every knights action and
 * answers every pending decision) can pick the move. It only reads what is public or this seat's own.
 */
function asState(v: PlayerView): GameState {
  const { players, you: _you, deckCount, knights, ...rest } = v;
  const { deckCounts, hands, handCounts, commodities, commodityCounts, ...k } = knights!;
  const seats = players.map((p) => p.seat);
  const per = <T>(f: (s: number) => T) => Object.fromEntries(seats.map((s) => [s, f(s)])) as Record<number, T>;
  return {
    ...rest,
    rng: 0,
    deck: Array(deckCount).fill('glory'),
    players: players.map((p) => ({
      seat: p.seat,
      name: p.name,
      color: p.color,
      resources: p.resources ?? { ...emptyBag(), ore: p.resourceCount },
      cards: p.cards ?? [],
      newCards: p.newCards ?? [],
      raidersPlayed: p.raidersPlayed,
      playedCardThisTurn: p.playedCardThisTurn,
    })),
    knights: {
      ...k,
      decks: Object.fromEntries(TRACKS.map((t) => [t, Array(deckCounts[t]).fill('smith')])),
      hands: per((s) => hands[s] ?? Array(handCounts[s]).fill('smith')),
      commodities: per((s) => commodities[s] ?? { paper: commodityCounts[s], cloth: 0, coin: 0 }),
    },
  } as GameState;
}

/** Wardens: on its own turn the bot first grows toward cities and metropolises (improve, then a city) if the rules allow. */
function knightsGoal(s: GameState, me: number): Action | null {
  if (s.phase !== 'main' || s.current !== me || s.step !== 'actions' || s.trade) return null;
  const lv = s.knights!.levels[me]!;
  const tries: Action[] = [
    ...TRACKS.slice().sort((a, b) => lv[b] - lv[a]).map((track): Action => ({ type: 'improve', track })),
    ...validUpgradeVertices(s, me).map((vertex): Action => ({ type: 'upgrade', vertex, to: 'keep' })),
  ];
  return tries.find((a) => applyAction(s, me, a).ok) ?? null;
}

// Wardens moves are decided on the freshest view when the timer fires; a refused move is tried again (new dice).
const rng = { s: (Date.now() ^ (Math.random() * 2 ** 32)) >>> 0 };
let knightsView: PlayerView | null = null;
let knightsTimer: ReturnType<typeof setTimeout> | null = null;
let refused = 0;
function scheduleKnights(v: PlayerView | null) {
  if (v) knightsView = v;
  if (knightsTimer) return;
  knightsTimer = setTimeout(() => {
    knightsTimer = null;
    const cur = knightsView;
    if (!cur || cur.you === null || cur.phase === 'finished') return;
    let m: ReturnType<typeof botMove>;
    try {
      const s = asState(cur);
      const goal = refused === 0 ? knightsGoal(s, cur.you) : null;
      m = goal ? { seat: cur.you, action: goal } : botMove(s, rng);
    } catch (e) {
      return console.log('no move:', (e as Error).message);
    }
    if (m.seat !== cur.you) return; // someone else has to act
    if (refused > 50) {
      // stuck on a move the server keeps refusing: end the turn if we can
      if (cur.current === cur.you && cur.step === 'actions') act({ type: 'endTurn' });
      refused = 0;
      return;
    }
    act(m.action);
  }, DELAY);
}

function play(v: PlayerView) {
  const me = v.you;
  if (me === null || v.phase === 'finished') return;
  const mine = v.players[me];
  if (v.rush && v.phase === 'main') return scheduleRush(v);
  if (v.knights) return scheduleKnights(v);

  // Answer trade offers from others.
  if (v.trade && v.trade.from !== me && v.trade.responses[me] === undefined) {
    const ok = RESOURCES.every((r) => (mine.resources?.[r] ?? 0) >= v.trade!.want[r]);
    act({ type: 'respondTrade', accept: ok });
    return;
  }
  // After a 7 anyone over the limit throws cards away, whoever's turn it is.
  const owed = v.step === 'discard' ? (v.discards?.[me] ?? 0) : 0;
  if (owed > 0) {
    const key = `discard|${v.turn}`;
    if (key !== lastKey) {
      lastKey = key;
      act({ type: 'discard', resources: discardFor(mine.resources!, owed) });
    }
    return;
  }
  // Sea: whoever owes gold picks, whoever's turn it is.
  const goldOwed = v.step === 'goldPick' ? (v.sea?.goldPicks[me] ?? 0) : 0;
  if (goldOwed > 0) {
    const key = `gold|${v.turn}|${v.dice?.join('')}`;
    if (key !== lastKey) {
      lastKey = key;
      const out = { timber: 0, stone: 0, grain: 0, fiber: 0, ore: 0 } as ResourceBag;
      for (let n = goldOwed; n > 0; n--) out[pick(RESOURCES)]++;
      act({ type: 'pickGold', resources: out });
    }
    return;
  }
  if (v.current !== me) return;

  const key = JSON.stringify([v.phase, v.step, v.setup, v.turn, mine.resourceCount, Object.keys(v.roads).length, Object.keys(v.sea?.ships ?? {}).join('.'), v.sea?.pirate, Object.keys(v.buildings).length]);
  if (key === lastKey) return; // avoid repeating the same move on duplicate states
  lastKey = key;

  setTimeout(() => {
    if (v.phase === 'setup') {
      if (v.setup!.expecting === 'outpost' || v.setup!.expecting === 'keep') act({ type: 'buildOutpost', vertex: pick(validOutpostVertices(v, me)) });
      else {
        const ships = v.sea ? validShipEdges(v, me) : [];
        const roads = validRoadEdges(v, me);
        if (ships.length && (!roads.length || Math.random() < 0.5)) act({ type: 'buildShip', edge: pick(ships) });
        else act({ type: 'buildRoad', edge: pick(roads) });
      }
      return;
    }
    switch (v.step) {
      case 'discard':
        return; // waiting for the debtors
      case 'roll':
        return act({ type: 'roll' });
      case 'moveBandit':
        return act({ type: 'moveBandit', hex: pick(validBanditHexes(v)) });
      case 'steal':
        return act({ type: 'steal', victim: pick(v.stealCandidates) });
    }
    const up = validUpgradeVertices(v, me);
    if (up.length && canAfford(v, me, 'keep')) return act({ type: 'upgrade', vertex: up[0], to: 'keep' });
    const op = validOutpostVertices(v, me);
    if (op.length && canAfford(v, me, 'outpost')) return act({ type: 'buildOutpost', vertex: pick(op) });
    if (v.sea) {
      // sea: sail for the islands first (a ship each time it is affordable), roads only with spare cards
      const spots = validShipEdges(v, me);
      // ...but save the cards for a settlement once one is legal
      if (spots.length && canAfford(v, me, 'ship') && (op.length === 0 || mine.resourceCount >= 7)) return act({ type: 'buildShip', edge: seaPick(v, spots) });
    }
    const rd = validRoadEdges(v, me);
    if (rd.length && canAfford(v, me, 'road') && mine.resourceCount > (v.sea ? 7 : 4)) return act({ type: 'buildRoad', edge: pick(rd) });
    if (v.sea) {
      const mv = movableShips(v, me);
      if (mv.length && Math.random() < 0.25) {
        const from = pick(mv);
        const to = shipTargets(v, me, from);
        if (to.length) return act({ type: 'moveShip', from, to: seaPick(v, to) });
      }
    }
    act({ type: 'endTurn' });
  }, 600);
}

// BOT_TOKEN=<seat token> takes over an existing seat (e.g. to drive the host's seat in a browser trial).
ws.onopen = () => send(process.env.BOT_TOKEN ? { t: 'resume', code, token: process.env.BOT_TOKEN } : { t: 'join', code, name });
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data)) as ServerMsg;
  if (m.t === 'joined') {
    if (token === null) console.log(`joined ${m.code} as seat ${m.seat}`);
    token = m.token;
    lastKey = '';
    if (m.view) play(m.view);
  } else if (m.t === 'state') {
    for (const ev of m.events) {
      if (ev.type === 'gameWon') console.log('game won by seat', ev.seat);
      if (['islandBonus', 'goldOwed', 'goldPicked', 'pirateMoved', 'shipMoved'].includes(ev.type)) console.log('event', JSON.stringify(ev));
      if (['barbarianAttack', 'metropolis', 'progressPlayed', 'improved', 'cityLost'].includes(ev.type)) console.log('event', JSON.stringify(ev));
    }
    refused = 0;
    play(m.view);
  } else if (m.t === 'error') {
    console.log('error:', m.code);
    lastKey = '';
    if (knightsView && knightsView.phase !== 'finished') {
      refused++;
      scheduleKnights(null);
    }
  }
};
ws.onclose = () => {
  console.log('disconnected');
  process.exit(0);
};
