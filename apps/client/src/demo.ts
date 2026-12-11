// ?demo=1 — hand-built fake PlayerView so the game screen can be checked without a server.
// Optional: &step=roll|discard|moveBandit|steal|actions|setup|trade|finished|paused|lobby  &size=large
//   &variant=rush (with step=running|discard; &owe=me makes you owe cards, &mover=N makes seat N the bandit mover)
//   &variant=sea (with step=actions|goldPick|moveBandit|roll|setup): a real engine game; your moves go through the
//   engine and the other seats answer with simple bot moves, so building, moving ships and gold picks all work.
//   &dice=tabletop (face-to-face dice: the host enters each roll)  &host=N (host seat, default 0 = you)  &cur=N (whose turn)
import type { RushClock } from './store';
import {
  DEFAULT_RUSH,
  PLAYER_COLORS,
  RESOURCES,
  applyAction,
  createGame,
  emptyBag,
  getView,
  placeHarbors,
  validBanditHexes,
  validOutpostVertices,
  validRoadEdges,
  validShipEdges,
  type Action,
  type ActionError,
  type Board,
  type ChatMessage,
  type Edge,
  type GameEvent,
  type GameState,
  type Hex,
  type LogEntry,
  type PlayerView,
  type PublicPlayer,
  type RoomInfo,
  type RushState,
  type Seat,
  type Terrain,
  type Vertex,
} from '@kervan/shared';

function demoBoard(large: boolean): Board {
  const radius = large ? 3 : 2;
  const terrains: Terrain[] = ['forest', 'pasture', 'field', 'quarry', 'mine', 'forest', 'field', 'pasture', 'mine', 'quarry'];
  const numbers = [5, 2, 6, 3, 8, 10, 9, 12, 11, 4, 8, 10, 9, 4, 5, 6, 3, 11];
  const hexes: Hex[] = [];
  const vertices: Vertex[] = [];
  const edges: Edge[] = [];
  const vKey = new Map<string, number>();
  const eKey = new Map<string, number>();
  let n = 0;
  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) {
      if (Math.abs(q + r) > radius) continue;
      const id = hexes.length;
      const x = Math.sqrt(3) * (q + r / 2);
      const y = 1.5 * r;
      const barren = q === 0 && r === 0;
      const hv: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const vx = x + Math.sin(a);
        const vy = y - Math.cos(a);
        const key = `${Math.round(vx * 100)}:${Math.round(vy * 100)}`;
        let vid = vKey.get(key);
        if (vid === undefined) {
          vid = vertices.length;
          vKey.set(key, vid);
          vertices.push({ id: vid, x: vx, y: vy, hexes: [], edges: [], adjacent: [] });
        }
        vertices[vid].hexes.push(id);
        hv.push(vid);
      }
      for (let i = 0; i < 6; i++) {
        const a = hv[i];
        const b = hv[(i + 1) % 6];
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (!eKey.has(key)) {
          const eid = edges.length;
          eKey.set(key, eid);
          edges.push({ id: eid, a, b });
          vertices[a].edges.push(eid);
          vertices[b].edges.push(eid);
          vertices[a].adjacent.push(b);
          vertices[b].adjacent.push(a);
        }
      }
      hexes.push({
        id, q, r, x, y,
        terrain: barren ? 'barren' : terrains[n % terrains.length],
        number: barren ? null : numbers[n % numbers.length],
        vertices: hv,
      });
      if (!barren) n++;
    }
  }
  const board: Board = { size: large ? 'large' : 'standard', hexes, vertices, edges };
  board.harbors = placeHarbors(board, 11);
  return board;
}

export interface DemoData {
  room: RoomInfo;
  view: PlayerView;
  chat: ChatMessage[];
  log: LogEntry[];
  /** RUSH: fake server clock so the countdown has something to show. */
  clock: RushClock | null;
}

export function makeDemo(params: URLSearchParams): DemoData {
  if (params.get('variant') === 'sea') return makeSeaDemo(params);
  const rushMode = params.get('variant') === 'rush';
  const stepParam = params.get('step') ?? (rushMode ? 'running' : 'actions');
  const seatParam = (key: string, max: number) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n >= 0 && n < max ? n : null;
  };
  const large = params.get('size') === 'large';
  const board = demoBoard(large);
  const names = large ? ['Elif', 'Kaan', 'Zeynep', 'Mert', 'Defne'] : ['Elif', 'Kaan', 'Zeynep'];
  const edgeOf = (a: number, b: number) => board.edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))!.id;
  const mid = board.hexes.find((h) => h.terrain === 'barren')!;
  const h = (i: number) => board.hexes[i];

  const buildings: PlayerView['buildings'] = {};
  const roads: PlayerView['roads'] = {};
  const put = (seat: number, hex: number, corner: number, kind: 'outpost' | 'keep', roadTo: number) => {
    const v = h(hex).vertices[corner];
    buildings[v] = { owner: seat, kind };
    roads[edgeOf(v, h(hex).vertices[roadTo])] = seat;
  };
  put(0, mid.id, 0, 'keep', 1);
  put(0, mid.id, 3, 'outpost', 2);
  roads[edgeOf(mid.vertices[1], mid.vertices[2])] = 0;
  put(1, 0, 0, 'outpost', 1);
  put(1, 2, 2, 'keep', 3);
  put(2, board.hexes.length - 1, 3, 'outpost', 4);
  put(2, board.hexes.length - 3, 4, 'keep', 5);

  const players: PublicPlayer[] = names.map((name, seat) => ({
    seat,
    name,
    color: PLAYER_COLORS[seat],
    resources: seat === 0 ? { timber: 3, stone: 2, grain: 4, fiber: 1, ore: 3 } : null,
    resourceCount: seat === 0 ? 13 : seat === 2 && stepParam === 'discard' ? 10 : 3 + seat,
    cards: seat === 0 ? ['raider', 'bounty', 'glory', 'levy'] : null,
    newCards: seat === 0 ? ['caravan'] : null,
    cardCount: seat === 0 ? 5 : seat,
    raidersPlayed: seat === 1 ? 3 : 0,
    playedCardThisTurn: false,
    publicPoints: seat === 0 ? 5 : 2 + seat,
    totalPoints: seat === 0 ? 6 : null,
    piecesLeft: { road: 12, outpost: 3, keep: 3 },
  }));

  const finished = stepParam === 'finished';
  const discard = stepParam === 'discard';
  const setup = stepParam === 'setup';
  const moverSeat = rushMode && params.has('mover') ? seatParam('mover', names.length) : null;
  const rush: RushState | undefined =
    rushMode && !finished && !setup
      ? {
          rolls: 12,
          banditNext: 1,
          banditMover: moverSeat,
          banditStep: moverSeat !== null ? 'moveBandit' : null,
          offers: {
            1: { from: 1, give: { timber: 0, stone: 2, grain: 0, fiber: 0, ore: 0 }, want: { timber: 0, stone: 0, grain: 1, fiber: 0, ore: 0 }, responses: {} },
            0: { from: 0, give: { timber: 0, stone: 0, grain: 0, fiber: 0, ore: 2 }, want: { timber: 1, stone: 0, grain: 0, fiber: 0, ore: 0 }, responses: { 2: 'accept' } },
          },
          freeRoads: {},
          bargain: [],
        }
      : undefined;
  const view: PlayerView = {
    config: { mapSize: board.size, targetPoints: 10, seed: 1, quickStart: params.get('quick') === '1' },
    board,
    players: finished ? players.map((p) => ({ ...p, totalPoints: p.seat === 0 ? 10 : p.publicPoints })) : players,
    phase: finished ? 'finished' : setup ? 'setup' : 'main',
    current: seatParam('cur', names.length) ?? (stepParam === 'trade' ? 1 : 0),
    turn: 7,
    setup: setup ? (params.get('quick') === '1' ? { round: 2, expecting: 'keep', lastVertex: null, roadsLeft: 2, lastRoad: null } : { round: 1, expecting: 'outpost', lastVertex: null, roadsLeft: 1, lastRoad: null }) : null,
    step: rush
      ? stepParam === 'discard' ? 'discard' : 'running'
      : (['roll', 'discard', 'moveBandit', 'steal', 'actions'] as const).find((s) => s === stepParam) ?? 'actions',
    dice: stepParam === 'roll' ? null : discard ? [3, 4] : [3, 5],
    buildings,
    roads,
    bandit: mid.id,
    stealCandidates: stepParam === 'steal' ? [1, 2] : [],
    discards: discard ? (rush && params.get('owe') !== 'me' ? { 2: 5 } : { 0: 6, 2: 4 }) : {},
    freeRoads: 0,
    bargainActive: false,
    trade:
      stepParam === 'trade' && !rush
        ? {
            from: 1,
            give: { timber: 0, stone: 2, grain: 0, fiber: 0, ore: 0 },
            want: { timber: 0, stone: 0, grain: 1, fiber: 0, ore: 0 },
            responses: {},
          }
        : null,
    longestRoute: { owner: 0, length: 5 },
    strongestGuard: { owner: 1, count: 3 },
    winner: finished ? 0 : null,
    ...(rush ? { rush } : {}),
    you: 0,
    deckCount: 14,
  };

  const now = Date.now();
  const room: RoomInfo = {
    code: 'DEMO1',
    status: stepParam === 'lobby' ? 'lobby' : stepParam === 'paused' ? 'paused' : finished ? 'finished' : 'playing',
    hostSeat: seatParam('host', names.length) ?? 0,
    config: { mapSize: board.size, targetPoints: 10, theme: 'anatolia', dice: params.get('dice') === 'tabletop' && !rush ? 'tabletop' : 'digital', quickStart: params.get('quick') === '1', variant: rush ? 'rush' : 'classic', rush: DEFAULT_RUSH },
    members: names.map((name, seat) => ({ seat, name, color: PLAYER_COLORS[seat], connected: seat !== 2 })),
    maxPlayers: large ? 6 : 4,
    createdAt: now - 3600_000,
    updatedAt: now,
  };
  const log: LogEntry[] = [
    { ts: now - 60_000, event: { type: 'turnStarted', seat: 2, turn: 6 } },
    { ts: now - 50_000, event: { type: 'rolled', seat: 2, dice: [4, 4] } },
    { ts: now - 49_000, event: { type: 'produced', gains: { 0: { grain: 2 }, 1: { ore: 1 } } } },
    { ts: now - 40_000, event: { type: 'built', seat: 2, kind: 'road', edge: 3 } },
    { ts: now - 30_000, event: { type: 'bonusChanged', bonus: 'strongestGuard', owner: 1 } },
    { ts: now - 20_000, event: { type: 'turnStarted', seat: 0, turn: 7 } },
    { ts: now - 10_000, event: { type: 'rolled', seat: 0, dice: discard ? [3, 4] : [3, 5] } },
  ];
  if (discard) log.push({ ts: now - 9_000, event: { type: 'mustDiscard', counts: view.discards } });
  if (rush) {
    log.length = 0;
    log.push(
      { ts: now - 40_000, event: { type: 'rolled', seat: -1, dice: [4, 4] } },
      { ts: now - 39_000, event: { type: 'produced', gains: { 0: { grain: 2 }, 1: { ore: 1 } } } },
      { ts: now - 30_000, event: { type: 'built', seat: 2, kind: 'road', edge: 3 } },
      { ts: now - 20_000, event: { type: 'rolled', seat: -1, dice: [3, discard ? 4 : 5] } },
    );
    if (moverSeat !== null) log.push({ ts: now - 5_000, event: { type: 'banditTurn', seat: moverSeat } });
  }
  const chat: ChatMessage[] = [
    { seat: 1, name: 'Kaan', text: 'Taş verecek olan var mı?', ts: now - 45_000 },
    { seat: 2, name: 'Zeynep', text: 'Buğday karşılığı olur.', ts: now - 30_000 },
  ];
  const clock: RushClock | null = rush
    ? { nextRollAt: discard || moverSeat !== null ? null : now + 8_000, banditDeadline: moverSeat !== null ? now + 22_000 : null, offset: 0 }
    : null;
  return { room, view, chat, log, clock };
}

// ---------------------------------------------------------------- Seferler (sea) demo
// A real engine game: seat 0 is you, the other seats are trivial bots. Kept in a module variable so the
// store can send your actions through `demoSeaAct`.
let seaGame: GameState | null = null;

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const pipsOf = (n: number | null) => (n === null ? 0 : 6 - Math.abs(7 - n));

function centroid(board: Board, hexes: number[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const h of hexes) {
    x += board.hexes[h].x;
    y += board.hexes[h].y;
  }
  return { x: x / Math.max(1, hexes.length), y: y / Math.max(1, hexes.length) };
}
const edgeMid = (board: Board, e: number) => {
  const E = board.edges[e];
  const a = board.vertices[E.a];
  const b = board.vertices[E.b];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/** Apply an action that should work; on failure keep the old state (the demo must never crash). */
function step(st: GameState, seat: Seat, action: Action, log: GameEvent[]): GameState {
  const r = applyAction(st, seat, action);
  if (!r.ok) {
    console.warn('[demo] sea action failed', action, r.error);
    return st;
  }
  log.push(...r.events);
  return r.state;
}

/** Setup turn for any seat: best-yield legal corner (seat 0 first goes to the coast facing `toward`), then a road or ship. */
function setupTurn(st: GameState, toward: { x: number; y: number } | null, log: GameEvent[]): GameState {
  const seat = st.current;
  const board = st.board;
  const coastal = (v: number) => board.vertices[v].hexes.length < 3 || board.vertices[v].hexes.some((h) => board.hexes[h].terrain === 'sea');
  const score = (v: number) => board.vertices[v].hexes.reduce((n, h) => n + pipsOf(board.hexes[h].number), 0);
  const firstOfSeat0 = seat === 0 && toward !== null && !Object.values(st.buildings).some((b) => b.owner === 0);
  let spots = validOutpostVertices(st, seat);
  if (firstOfSeat0 && spots.some(coastal)) spots = spots.filter(coastal);
  if (spots.length === 0) return st;
  const best = [...spots].sort((a, b) =>
    firstOfSeat0 ? dist(board.vertices[a], toward!) - dist(board.vertices[b], toward!) : score(b) - score(a) || a - b,
  )[0];
  st = step(st, seat, { type: 'buildOutpost', vertex: best }, log);
  for (let guard = 0; guard < 3 && st.phase === 'setup' && st.current === seat && st.setup?.expecting === 'road'; guard++) {
    const ships = firstOfSeat0 ? validShipEdges(st, seat) : [];
    if (ships.length) {
      const e = [...ships].sort((a, b) => dist(edgeMid(board, a), toward!) - dist(edgeMid(board, b), toward!))[0];
      st = step(st, seat, { type: 'buildShip', edge: e }, log);
      continue;
    }
    const roads = validRoadEdges(st, seat);
    const alt = roads.length ? null : validShipEdges(st, seat)[0];
    if (roads.length) st = step(st, seat, { type: 'buildRoad', edge: roads[0] }, log);
    else if (alt !== undefined && alt !== null) st = step(st, seat, { type: 'buildShip', edge: alt }, log);
    else break;
  }
  return st;
}

/** Lets the bots act until it is your move again (or you owe something). Your own turn is never touched. */
function settle(st: GameState, log: GameEvent[]): GameState {
  for (let guard = 0; guard < 200 && st.phase !== 'finished'; guard++) {
    if (st.phase === 'setup') {
      if (st.current === 0) return st;
      st = setupTurn(st, null, log);
      continue;
    }
    if (st.step === 'discard') {
      const bot = Object.keys(st.discards).map(Number).find((s) => s !== 0);
      if (bot === undefined) return st;
      const bag = emptyBag();
      let need = st.discards[bot];
      const have = { ...st.players[bot].resources };
      while (need > 0) {
        const r = RESOURCES.find((x) => have[x] > 0);
        if (!r) break;
        have[r]--;
        bag[r]++;
        need--;
      }
      st = step(st, bot, { type: 'discard', resources: bag }, log);
      continue;
    }
    if (st.step === 'goldPick') {
      const bot = Object.keys(st.sea?.goldPicks ?? {}).map(Number).find((s) => s !== 0);
      if (bot === undefined) return st;
      st = step(st, bot, { type: 'pickGold', resources: { ...emptyBag(), grain: st.sea!.goldPicks[bot] } }, log);
      continue;
    }
    if (st.current === 0) return st;
    const seat = st.current;
    const before = st;
    if (st.step === 'roll') st = step(st, seat, { type: 'roll' }, log);
    else if (st.step === 'moveBandit') st = step(st, seat, { type: 'moveBandit', hex: validBanditHexes(st)[0] }, log);
    else if (st.step === 'steal') st = step(st, seat, { type: 'steal', victim: st.stealCandidates[0] }, log);
    else st = step(st, seat, { type: 'endTurn' }, log);
    if (st === before) return st; // a bot got stuck: leave it rather than loop
  }
  return st;
}

function buildSeaGame(large: boolean, stepParam: string, names: string[], log: GameEvent[]): GameState {
  let st = createGame(
    { mapSize: large ? 'large' : 'standard', seed: 11, targetPoints: 14, variant: 'sea' },
    names.map((name, seat) => ({ name, color: PLAYER_COLORS[seat] })),
  );
  const board = st.board;
  const islands = board.islands ?? [];
  const home = centroid(board, islands[0] ?? []);
  const small = islands
    .map((hexes, i) => ({ i, c: centroid(board, hexes) }))
    .filter((x) => x.i > 0)
    .sort((a, b) => dist(a.c, home) - dist(b.c, home));
  const target = small[0];
  if (stepParam === 'setup') return st;

  while (st.phase === 'setup') {
    const before = st;
    st = setupTurn(st, target ? target.c : null, log);
    if (st === before) break;
  }
  if (st.phase !== 'main') return st;

  // A few turns' worth of building, done straight on the state: ships out to the nearest islet and a camp on it.
  const RICH = { timber: 20, stone: 20, grain: 20, fiber: 20, ore: 20 };
  const play = (seat: Seat, fn: () => void) => {
    st.current = seat;
    st.step = 'actions';
    st.dice = [3, 5];
    st.players[seat].resources = { ...RICH };
    fn();
    st.current = 0;
  };
  const onIsland = (v: number, i: number) => board.vertices[v].hexes.some((h) => islands[i]?.includes(h));
  if (target) {
    play(0, () => {
      for (let k = 0; k < 10; k++) {
        const spot = validOutpostVertices(st, 0).find((v) => onIsland(v, target.i));
        if (spot !== undefined) {
          st = step(st, 0, { type: 'buildOutpost', vertex: spot }, log);
          break;
        }
        const ships = validShipEdges(st, 0);
        if (ships.length === 0) break;
        const e = [...ships].sort((a, b) => dist(edgeMid(board, a), target.c) - dist(edgeMid(board, b), target.c))[0];
        st = step(st, 0, { type: 'buildShip', edge: e }, log);
      }
      // one more ship heading for the next islet: an open end, so there is a ship to move
      const next = small[1]?.c ?? home;
      const ships = validShipEdges(st, 0);
      if (ships.length) {
        const e = [...ships].sort((a, b) => dist(edgeMid(board, a), next) - dist(edgeMid(board, b), next))[0];
        st = step(st, 0, { type: 'buildShip', edge: e }, log);
      }
    });
  }
  for (let seat = 1; seat < names.length; seat++) {
    play(seat, () => {
      for (let k = 0; k < 2; k++) {
        const ships = seat === 1 ? validShipEdges(st, seat) : [];
        if (ships.length) st = step(st, seat, { type: 'buildShip', edge: ships[0] }, log);
        else {
          const roads = validRoadEdges(st, seat);
          if (roads.length) st = step(st, seat, { type: 'buildRoad', edge: roads[roads.length - 1] }, log);
        }
      }
    });
  }

  st.current = 0;
  st.turn = 7;
  st.freeRoads = 0;
  st.sea!.builtShips = [];
  st.sea!.shipMoved = false;
  st.players.forEach((p, seat) => {
    p.resources = seat === 0 ? { timber: 4, stone: 2, grain: 3, fiber: 3, ore: 2 } : { timber: 1, stone: seat, grain: 1, fiber: 1, ore: 1 };
  });
  st.players[0].cards = ['raider', 'caravan', 'glory'];
  st.players[0].newCards = [];
  st.players[0].playedCardThisTurn = false;
  if (stepParam === 'goldPick') {
    const gold = board.hexes.find((h) => h.terrain === 'gold' && h.number !== null);
    const n = gold?.number ?? 8;
    st.dice = [Math.min(6, n - 1), n - Math.min(6, n - 1)];
    st.step = 'goldPick';
    st.sea!.goldPicks = names.length > 2 ? { 0: 2, 2: 1 } : { 0: 2 };
    log.push({ type: 'rolled', seat: 0, dice: st.dice }, { type: 'goldOwed', counts: { ...st.sea!.goldPicks } });
  } else if (stepParam === 'moveBandit') {
    st.dice = [3, 4];
    st.step = 'moveBandit';
    log.push({ type: 'rolled', seat: 0, dice: st.dice });
  } else if (stepParam === 'roll') {
    st.dice = null;
    st.step = 'roll';
  } else {
    st.dice = [3, 5];
    st.step = 'actions';
  }
  return st;
}

function makeSeaDemo(params: URLSearchParams): DemoData {
  const large = params.get('size') === 'large';
  const stepParam = params.get('step') ?? 'actions';
  const names = large ? ['Elif', 'Kaan', 'Zeynep', 'Mert', 'Defne'] : ['Elif', 'Kaan', 'Zeynep'];
  const events: GameEvent[] = [];
  seaGame = buildSeaGame(large, stepParam, names, events);
  const view = getView(seaGame, 0);
  const now = Date.now();
  const room: RoomInfo = {
    code: 'DEMO1',
    status: 'playing',
    hostSeat: 0,
    config: { mapSize: view.config.mapSize, targetPoints: 14, theme: 'anatolia', dice: 'digital', quickStart: false, variant: 'sea', rush: DEFAULT_RUSH },
    members: names.map((name, seat) => ({ seat, name, color: PLAYER_COLORS[seat], connected: true })),
    maxPlayers: large ? 6 : 4,
    createdAt: now - 3600_000,
    updatedAt: now,
  };
  const log: LogEntry[] = events.slice(-40).map((event, i, all) => ({ ts: now - (all.length - i) * 5_000, event }));
  const chat: ChatMessage[] = [{ seat: 1, name: 'Kaan', text: 'Adaya ilk kim çıkacak?', ts: now - 45_000 }];
  return { room, view, chat, log, clock: null };
}

/** The demo's stand-in for the server in a sea game: your action through the engine, then the bots. */
export function demoSeaAct(action: Action): { ok: true; view: PlayerView; events: GameEvent[] } | { ok: false; error: ActionError } {
  if (!seaGame) return { ok: false, error: 'badAction' };
  const r = applyAction(seaGame, 0, action);
  if (!r.ok) return { ok: false, error: r.error };
  const events = [...r.events];
  seaGame = settle(r.state, events);
  return { ok: true, view: getView(seaGame, 0), events };
}
