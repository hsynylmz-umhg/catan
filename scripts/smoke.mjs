// End-to-end smoke test: plays a short lobby against any deployed URL (Node server, wrangler dev, workers.dev).
// Usage: node scripts/smoke.mjs <baseUrl>   — depends only on the wire protocol, no server internals.
const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/+$/, '');
const wsUrl = base.replace(/^http/, 'ws') + '/ws';
const TIMEOUT_MS = 15_000;

const sockets = [];
/** Exit after the sockets had a moment to close (exiting with live handles trips a libuv assert on Windows). */
const finish = (code) => {
  for (const ws of sockets) {
    try {
      ws.close();
    } catch {}
  }
  process.exitCode = code;
  setTimeout(() => process.exit(code), 100);
};
const fail = (msg) => {
  console.error(`✗ ${msg}`);
  finish(1);
};
const step = (name) => console.log(`✓ ${name}`);
setTimeout(() => fail(`timed out after ${TIMEOUT_MS / 1000}s`), TIMEOUT_MS).unref();

class Client {
  constructor(label, ws) {
    this.label = label;
    this.ws = ws;
    this.log = [];
    this.waiters = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      this.log.push(msg);
      this.waiters = this.waiters.filter((w) => !w(msg));
    });
    ws.addEventListener('close', () => this.waiters.forEach((w) => w(null)));
  }
  static open(label) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch (e) {
        return reject(e);
      }
      sockets.push(ws);
      ws.addEventListener('open', () => resolve(new Client(label, ws)));
      ws.addEventListener('error', () => reject(new Error(`cannot open WebSocket ${wsUrl}`)));
    });
  }
  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }
  /** Resolve with the first message (past or future) matching pred; an `error` message or a close fails fast. */
  wait(pred, what) {
    return new Promise((resolve, reject) => {
      const check = (msg) => {
        if (msg === null) return reject(new Error(`${this.label}: socket closed while waiting for ${what}`)), true;
        if (msg.t === 'error' && !pred(msg)) return reject(new Error(`${this.label}: unexpected error ${msg.code} ${msg.message ?? ''} while waiting for ${what}`)), true;
        if (pred(msg)) return resolve(msg), true;
        return false;
      };
      for (const m of this.log) if (check(m)) return;
      this.waiters.push(check);
    });
  }
  /** Like wait(), but only looks at messages from log index `from` on, and an `error` is a normal result. */
  waitFrom(from, pred, what) {
    return new Promise((resolve, reject) => {
      const check = (msg) => {
        if (msg === null) return reject(new Error(`${this.label}: socket closed while waiting for ${what}`)), true;
        if (pred(msg)) return resolve(msg), true;
        return false;
      };
      for (const m of this.log.slice(from)) if (check(m)) return;
      this.waiters.push(check);
    });
  }
  /** Latest PlayerView this socket has been sent (in `joined` or `state`), or null. */
  view() {
    for (let i = this.log.length - 1; i >= 0; i--) if (this.log[i].view) return this.log[i].view;
    return null;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function run() {
  // 1. health
  let res;
  try {
    res = await fetch(`${base}/api/health`);
  } catch (e) {
    throw new Error(`cannot reach ${base} (${e.cause?.code ?? e.message})`);
  }
  const health = await res.json().catch(() => null);
  if (!res.ok || health?.ok !== true) throw new Error(`/api/health returned ${res.status} ${JSON.stringify(health)}`);
  step('GET /api/health → ok');

  // 2. client index
  res = await fetch(`${base}/`);
  const html = await res.text();
  if (res.status === 200 && html.includes('<div id="root"')) step('GET / → client index');
  else if (res.status === 404) console.log('- GET / → skip (client not built)');
  else throw new Error(`GET / returned ${res.status} without <div id="root"`);

  // 3. A creates a room
  const a = await Client.open('A');
  a.send({ t: 'create', name: 'Smoke A' });
  const joinedA = await a.wait((m) => m.t === 'joined', 'A joined');
  const { code, token } = joinedA;
  if (!code || !token) throw new Error('joined missing code/token');
  step(`A create → joined (room ${code})`);

  // 4. B asks to join, A approves
  const b = await Client.open('B');
  b.send({ t: 'join', code, name: 'Smoke B' });
  await b.wait((m) => m.t === 'pending', 'B pending');
  const withReq = await a.wait((m) => m.t === 'room' && m.room.requests?.length > 0, 'A sees join request');
  step('B join → pending');
  a.send({ t: 'approve', id: withReq.room.requests[0].id });
  const joinedB = await b.wait((m) => m.t === 'joined', 'B joined');
  step('A approve → B joined');

  // 5. rush config + start
  a.send({ t: 'config', config: { variant: 'rush', quickStart: true } });
  await a.wait((m) => m.t === 'room' && m.room.config?.variant === 'rush', 'room with rush config');
  step('A config rush → room');
  const mark = [a.log.length, b.log.length];
  a.send({ t: 'start' });
  // The game opens in `setup`; the server answers `start` with a view per seat (`joined` carrying a view, or `state`).
  const gotView = (m) => (m.t === 'state' || m.t === 'joined') && m.view;
  await Promise.all([a.waitFrom(mark[0], gotView, 'A game view'), b.waitFrom(mark[1], gotView, 'B game view')]);
  step('A start → game view to both');

  // Setup placements. The RUSH clock only starts once setup is over, so play it out: pick legal spots locally
  // from the view for whoever is on turn, falling back to trying candidate ids sequentially (the server answers an
  // illegal one with `error`, a legal one with `state`) if the view offers none.
  // seats are reassigned (turn order is shuffled) when the game starts: map by each socket's own `you`
  const seats = { [a.view().you]: a, [b.view().you]: b };
  let attempts = 0;
  let placements = 0;
  for (let guard = 0; a.view()?.phase === 'setup'; guard++) {
    if (guard > 40) throw new Error('setup did not finish after 40 placements');
    const v = a.view();
    const mover = seats[v.current];
    const outpost = v.setup.expecting !== 'road'; // 'outpost', or 'keep' (second round with quickStart)
    // Candidates are picked locally from the view so a normal run sends ~one message per placement:
    // outposts: free vertex, no occupied neighbour (distance rule), touching land; roads: edges at the vertex/road just placed.
    const taken = (i) => v.buildings[i] !== undefined;
    let ids;
    if (outpost) {
      ids = v.board.vertices
        .filter((x) => !taken(x.id) && !x.adjacent.some(taken) && x.hexes.some((h) => v.board.hexes[h].terrain !== 'sea'))
        .map((x) => x.id);
    } else {
      const from = [v.setup.lastVertex, ...(v.setup.lastRoad != null ? [v.board.edges[v.setup.lastRoad].a, v.board.edges[v.setup.lastRoad].b] : [])].filter((x) => x != null);
      ids = [...new Set(from.flatMap((x) => v.board.vertices[x].edges))].filter((e) => v.roads[e] === undefined);
    }
    const marks = [a.log.length, b.log.length];
    let placed = false;
    for (const id of ids) {
      attempts++;
      const m0 = mover.log.length;
      mover.send({ t: 'action', action: outpost ? { type: 'buildOutpost', vertex: id } : { type: 'buildRoad', edge: id } });
      const reply = await mover.waitFrom(m0, (m) => m.t === 'state' || m.t === 'error', 'placement reply');
      if (reply.t === 'state') {
        placed = true;
        placements++;
        break;
      }
    }
    if (!placed) throw new Error(`no legal ${outpost ? 'outpost' : 'road'} found for seat ${v.current}`);
    // both seats must have seen the new state before the next placement (else a late copy reads as a reply)
    await Promise.all([a.waitFrom(marks[0], (m) => m.t === 'state', 'A sees the placement'), b.waitFrom(marks[1], (m) => m.t === 'state', 'B sees the placement')]);
  }
  step(`setup placements → main phase (${attempts} attempts for ${placements} placements)`);
  const clock = await a.waitFrom(mark[0], (m) => m.t === 'clock' && typeof m.nextRollAt === 'number', 'clock with nextRollAt');
  step(`clock nextRollAt is a number (${clock.nextRollAt})`);

  // 6. REST summary
  res = await fetch(`${base}/api/rooms/${code.toLowerCase()}`);
  const summary = await res.json().catch(() => null);
  if (res.status !== 200 || summary?.status !== 'playing') throw new Error(`/api/rooms/${code.toLowerCase()} returned ${res.status} ${JSON.stringify(summary)}`);
  step('GET /api/rooms/<code> → playing');

  // 7. drop A, resume with token. No wait/retry needed: the server's resume closes a still-attached old socket and takes the seat over.
  const seatA = a.view().you;
  a.close();
  const a2 = await Client.open('A2');
  a2.send({ t: 'resume', code, token });
  const resumed = await a2.wait((m) => m.t === 'joined', 'A resume joined');
  if (resumed.seat !== seatA) throw new Error(`resume seat ${resumed.seat} != ${seatA}`);
  step(`resume → joined, same seat (${resumed.seat})`);

  // 8. leave
  a2.send({ t: 'leave' });
  b.send({ t: 'leave' });
  a2.close();
  b.close();
  step('leave');
}

run()
  .then(() => {
    console.log('smoke OK');
    finish(0);
  })
  .catch((e) => fail(e.message));
