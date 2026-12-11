// Test bot: joins a room and plays simple legal moves. For local testing only.
// Usage: npx tsx scripts/bot.ts <ROOM_CODE> [name] [ws-url]
import {
  bagTotal,
  canAfford,
  RESOURCES,
  validBanditHexes,
  validOutpostVertices,
  validRoadEdges,
  validUpgradeVertices,
  type Action,
  type PlayerView,
  type ResourceBag,
  type ServerMsg,
} from '@kervan/shared';

const [code, name = 'Bot', url = 'ws://localhost:3000/ws'] = process.argv.slice(2);
if (!code) {
  console.error('usage: npx tsx scripts/bot.ts <ROOM_CODE> [name] [ws-url]');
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

function play(v: PlayerView) {
  const me = v.you;
  if (me === null || v.phase === 'finished') return;
  const mine = v.players[me];
  if (v.rush && v.phase === 'main') return scheduleRush(v);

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
  if (v.current !== me) return;

  const key = JSON.stringify([v.phase, v.step, v.setup, v.turn, mine.resourceCount, Object.keys(v.roads).length, Object.keys(v.buildings).length]);
  if (key === lastKey) return; // avoid repeating the same move on duplicate states
  lastKey = key;

  setTimeout(() => {
    if (v.phase === 'setup') {
      if (v.setup!.expecting === 'outpost' || v.setup!.expecting === 'keep') act({ type: 'buildOutpost', vertex: pick(validOutpostVertices(v, me)) });
      else act({ type: 'buildRoad', edge: pick(validRoadEdges(v, me)) });
      return;
    }
    switch (v.step) {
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
    const rd = validRoadEdges(v, me);
    if (rd.length && canAfford(v, me, 'road') && mine.resourceCount > 4) return act({ type: 'buildRoad', edge: pick(rd) });
    act({ type: 'endTurn' });
  }, 600);
}

ws.onopen = () => send({ t: 'join', code, name });
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data)) as ServerMsg;
  if (m.t === 'joined') {
    if (token === null) console.log(`joined ${m.code} as seat ${m.seat}`);
    token = m.token;
    lastKey = '';
    if (m.view) play(m.view);
  } else if (m.t === 'state') {
    for (const ev of m.events) if (ev.type === 'gameWon') console.log('game won by seat', ev.seat);
    play(m.view);
  } else if (m.t === 'error') {
    console.log('error:', m.code);
    lastKey = '';
  }
};
ws.onclose = () => {
  console.log('disconnected');
  process.exit(0);
};
