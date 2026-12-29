// Room logic, independent of sockets: a "client" is anything that can receive ServerMsg objects.
import { randomBytes, randomInt } from 'node:crypto';
import { BOT_MAX_TARGET, DEFAULT_RUSH, EVENT_FACES, KNIGHTS_TARGET, KNIGHTS_TARGETS, PLAYER_COLORS, RUSH_DISCARD_OVER, RUSH_INTERVALS, V0, applyAction, createGame, decide, duty, eventsFor, getView, newMemory, observe, rushAutoBandit, rushPaused, rushRoll, safeMove } from '@kervan/shared';
import type {
  Action,
  BotMemory,
  ChatMessage,
  FinishedGame,
  GameEvent,
  GameState,
  LobbyConfig,
  MapSize,
  Variant,
  RoomInfo,
  RoomStatus,
  RoomSummary,
  RushConfig,
  Seat,
  ServerErrorCode,
  ServerMsg,
  ThemeId,
} from '@kervan/shared';
import type { Store, StoredMember } from './db';
import { type ClockDeadlines, RushClock, type Timers, defaultTimers } from './rushClock';

export interface Engine {
  createGame: typeof createGame;
  applyAction: typeof applyAction;
  getView: typeof getView;
  rushRoll: typeof rushRoll;
  rushAutoBandit: typeof rushAutoBandit;
  rushPaused: typeof rushPaused;
}
const realEngine: Engine = { createGame, applyAction, getView, rushRoll, rushAutoBandit, rushPaused };

/** One connection. `code`/`seat` are set by the manager while the client sits in a room. */
export interface Client {
  send(msg: ServerMsg): void;
  /** Close the underlying connection (used when a newer connection takes over the seat). */
  close(): void;
  code?: string;
  seat?: Seat;
  /** Short device description shown to the host with a join request. */
  device?: string;
  /** Set while this connection waits for the host's approval. */
  pending?: { code: string; id: string };
}

interface PendingJoin {
  id: string;
  name: string;
  device: string;
  ts: number;
  client: Client;
}

/** What the server keeps about a bot's seat while the room is in memory; rebuilt from the log after a restart. */
interface BotSeat {
  memory: BotMemory;
  /** The running timer and what it is for. */
  timer: { handle: unknown; duty: NonNullable<ReturnType<typeof duty>> } | null;
  /** Moves made in `turn` (stops a turn that would never end). */
  turn: number;
  moves: number;
}

interface Room {
  code: string;
  status: RoomStatus;
  hostSeat: Seat;
  config: LobbyConfig;
  targetTouched: boolean;
  members: StoredMember[];
  state: GameState | null;
  createdAt: number;
  updatedAt: number;
  // runtime only
  clients: Map<Seat, Client>;
  logSeq: number;
  actionSeq: number;
  chatTimes: Map<Seat, number[]>;
  /** Last time a client was attached or detached (for eviction). */
  lastActive: number;
  /** Join requests waiting for the host (runtime only). */
  requests: Map<string, PendingJoin>;
  /** Last RUSH clock deadlines sent to the room (runtime only). */
  clock?: ClockDeadlines;
  /** Bot seats of a running game (runtime only). */
  bots?: Map<Seat, BotSeat>;
}

export interface ManagerOptions {
  engine?: Engine;
  now?: () => number;
  log?: (line: string) => void;
  /** Timer functions for the RUSH clock and the bots (default: setTimeout / clearTimeout). */
  timers?: Timers;
  /** Turn order of the members when a game starts (default: a fair random shuffle). */
  turnOrder?: <T>(members: T[]) => T[];
  /** The bots' judgement (tests replace it). */
  decide?: typeof decide;
}

/** Fisher–Yates with the crypto generator: who plays first is not decided by who joined first. */
export function shuffleOrder<T>(members: T[]): T[] {
  const out = [...members];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** How long the seat moving the bandit has before the server does it (RUSH). */
export const BANDIT_MS = 30_000;
/** Bots take their time like people do: a move, an answer to an offer, and the longest wait for answers to their own. */
const MOVE_MS = [800, 2000] as const;
const ANSWER_MS = [1500, 3500] as const;
export const OFFER_MS = 15_000;
/** Pause after a bot's move could not be made at all (e.g. the database refused it). */
const RETRY_MS = 10_000;
const MAX_BOT_MOVES = 60;
const BOT_NAMES = ['Kâmil', 'Zehra', 'Rıza', 'Nigâr', 'Şakir', 'Feride'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const MAX_SEATS = 6;
const MAX_NAME = 20;
const MAX_CHAT = 300;
const MAX_REQUESTS = 8;
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 3_000;
export const EVICT_MS = 10 * 60_000;
export const LOBBY_TTL_MS = 24 * 60 * 60_000;
const MAP_SIZES: MapSize[] = ['standard', 'large'];
const THEMES: ThemeId[] = ['anatolia', 'archipelago', 'space'];

const maxPlayers = (size: MapSize) => (size === 'large' ? 6 : 4);
const CLASSIC_TARGETS = [8, 14] as const;
const SEA_TARGETS = [10, 16] as const;
const defaultTarget = (size: MapSize, variant: Variant = 'classic') =>
  variant === 'sea' ? 14 : variant === 'knights' ? KNIGHTS_TARGET : size === 'large' ? 11 : 10;
const targetRange = (variant: Variant) => (variant === 'sea' ? SEA_TARGETS : variant === 'knights' ? KNIGHTS_TARGETS : CLASSIC_TARGETS);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export class RoomManager {
  private rooms = new Map<string, Room>();
  private engine: Engine;
  private now: () => number;
  private log: (line: string) => void;
  private clock: RushClock;
  private turnOrder: <T>(members: T[]) => T[];
  private timers: Timers;
  private decide: typeof decide;

  constructor(private store: Store, opts: ManagerOptions = {}) {
    this.engine = opts.engine ?? realEngine;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
    this.timers = opts.timers ?? defaultTimers;
    this.clock = new RushClock(this.timers, this.now);
    this.decide = opts.decide ?? decide;
    this.turnOrder = opts.turnOrder ?? shuffleOrder;
  }

  /** Stop every RUSH and bot timer (shutdown / tests). */
  dispose(): void {
    this.clock.clearAll();
    for (const room of this.rooms.values()) this.stopBots(room);
  }

  // ---------------------------------------------------------------- public API

  /** Handle one already-JSON-parsed client message. Never throws. */
  handle(client: Client, msg: unknown): void {
    try {
      this.dispatch(client, msg);
    } catch (e) {
      this.log(`error handling message: ${(e as Error)?.stack ?? e}`);
      this.err(client, 'internal');
    }
  }

  /** The connection went away. */
  disconnect(client: Client): void {
    if (client.pending) this.cancelPending(client);
    const room = client.code ? this.rooms.get(client.code) : undefined;
    const seat = client.seat;
    client.code = undefined;
    client.seat = undefined;
    if (!room || seat === undefined || room.clients.get(seat) !== client) return;
    room.clients.delete(seat);
    room.lastActive = this.now();
    this.sync(room);
    this.broadcastRoom(room);
  }

  summary(code: unknown): RoomSummary | null {
    const room = this.getRoom(code);
    if (!room) return null;
    return {
      code: room.code,
      status: room.status,
      players: [...room.members].sort((a, b) => a.seat - b.seat).map((m) => m.name),
      turn: room.state?.turn ?? 0,
      updatedAt: room.updatedAt,
    };
  }

  history(limit: number): FinishedGame[] {
    return this.store.history(limit);
  }

  /** Periodic housekeeping: evict idle rooms from memory, delete lobbies untouched for 24 h. */
  sweep(): void {
    const now = this.now();
    for (const room of this.rooms.values()) {
      if (room.clients.size === 0 && now - room.lastActive > EVICT_MS) {
        this.clock.clear(room.code);
        this.rooms.delete(room.code);
      }
    }
    for (const code of this.store.staleLobbies(now - LOBBY_TTL_MS)) {
      const live = this.rooms.get(code);
      if (live && live.clients.size > 0) continue;
      this.clock.clear(code);
      this.rooms.delete(code);
      this.store.deleteRoom(code);
      this.log(`room ${code} deleted (stale lobby)`);
    }
  }

  /** Number of rooms currently held in memory (for tests / diagnostics). */
  get loadedRooms(): number {
    return this.rooms.size;
  }

  // ---------------------------------------------------------------- dispatch

  private dispatch(client: Client, msg: unknown): void {
    if (!isObj(msg) || typeof msg.t !== 'string') return this.err(client, 'badRequest');
    switch (msg.t) {
      case 'ping':
        return client.send({ t: 'pong' });
      case 'create':
        return this.onCreate(client, msg.name);
      case 'join':
        return this.onJoin(client, msg.code, msg.name);
      case 'resume':
        return this.onResume(client, msg.code, msg.token);
      case 'config':
        return this.onConfig(client, msg.config);
      case 'color':
        return this.onColor(client, msg.color);
      case 'start':
        return this.onStart(client);
      case 'action':
        return this.onAction(client, msg.action);
      case 'chat':
        return this.onChat(client, msg.text);
      case 'pause':
        return this.onPause(client, true);
      case 'unpause':
        return this.onPause(client, false);
      case 'leave':
        if (client.pending) return this.cancelPending(client);
        return this.onLeave(client);
      case 'approve':
        return this.onDecide(client, msg.id, true);
      case 'reject':
        return this.onDecide(client, msg.id, false);
      case 'addBot':
        return this.onAddBot(client);
      case 'removeBot':
        return this.onRemoveBot(client, msg.seat);
      default:
        return this.err(client, 'badRequest');
    }
  }

  private onCreate(client: Client, rawName: unknown): void {
    const name = cleanName(rawName);
    if (!name || client.code || client.pending) return this.err(client, 'badRequest');
    let code: string;
    do code = randomCode();
    while (this.rooms.has(code) || this.store.roomExists(code));
    const now = this.now();
    const room: Room = {
      code,
      status: 'lobby',
      hostSeat: 0,
      config: { mapSize: 'standard', targetPoints: defaultTarget('standard'), theme: 'anatolia', dice: 'digital', quickStart: false, hidden: false, variant: 'classic', rush: { ...DEFAULT_RUSH } },
      targetTouched: false,
      members: [{ seat: 0, name, color: PLAYER_COLORS[0], token: newToken() }],
      state: null,
      createdAt: now,
      updatedAt: now,
      clients: new Map(),
      logSeq: 0,
      actionSeq: 0,
      chatTimes: new Map(),
      lastActive: now,
      requests: new Map(),
    };
    this.rooms.set(code, room);
    this.save(room);
    this.attach(room, 0, client);
    this.log(`room ${code} created by "${name}"`);
    this.sendJoined(room, 0);
  }

  /** A join only files a request; the host lets the device in with `approve`. */
  private onJoin(client: Client, rawCode: unknown, rawName: unknown): void {
    const base = cleanName(rawName);
    if (!base || typeof rawCode !== 'string' || client.code || client.pending) return this.err(client, 'badRequest');
    const room = this.getRoom(rawCode);
    if (!room) return this.err(client, 'roomNotFound');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    if (room.members.length >= MAX_SEATS) return this.err(client, 'roomFull');
    if (room.requests.size >= MAX_REQUESTS) return this.err(client, 'roomFull');
    const id = newToken().slice(0, 10);
    room.requests.set(id, { id, name: base, device: client.device ?? '?', ts: this.now(), client });
    client.pending = { code: room.code, id };
    this.log(`room ${room.code}: join request from "${base}" (${client.device ?? '?'})`);
    client.send({ t: 'pending', code: room.code, name: base });
    this.broadcastRoom(room);
  }

  private onDecide(client: Client, rawId: unknown, approve: boolean): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    if (room.hostSeat !== member.seat) return this.err(client, 'notHost');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    const req = typeof rawId === 'string' ? room.requests.get(rawId) : undefined;
    if (!req) return this.err(client, 'requestGone');
    room.requests.delete(req.id);
    req.client.pending = undefined;
    if (!approve) {
      this.log(`room ${room.code}: rejected "${req.name}"`);
      req.client.send({ t: 'error', code: 'rejected' });
      return this.broadcastRoom(room);
    }
    if (room.members.length >= MAX_SEATS) {
      req.client.send({ t: 'error', code: 'roomFull' });
      return this.broadcastRoom(room);
    }
    const { seat, name } = this.addMember(room, req.name, { token: newToken() });
    this.attach(room, seat, req.client);
    this.log(`room ${room.code}: approved "${name}"`);
    this.sendJoined(room, seat);
    this.broadcastRoom(room);
  }

  /** Seats a newcomer: lowest free seat, first free colour, a name nobody has. */
  private addMember(room: Room, wanted: string, extra: Pick<StoredMember, 'token' | 'bot'>): StoredMember {
    const seats = new Set(room.members.map((m) => m.seat));
    let seat = 0;
    while (seats.has(seat)) seat++;
    const used = new Set(room.members.map((m) => m.color));
    const color = PLAYER_COLORS.find((c) => !used.has(c))!;
    const member = { seat, name: uniqueName(wanted, room.members.map((m) => m.name)), color, ...extra };
    room.members.push(member);
    room.members.sort((a, b) => a.seat - b.seat);
    this.touch(room);
    return member;
  }

  private onAddBot(client: Client): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    if (room.hostSeat !== member.seat) return this.err(client, 'notHost');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    if (!botsAllowed(room.config)) return this.err(client, 'botsClassicOnly');
    if (room.members.length >= maxPlayers(room.config.mapSize)) return this.err(client, 'roomFull');
    const taken = new Set(room.members.map((m) => m.name));
    this.addMember(room, BOT_NAMES.find((n) => !taken.has(n)) ?? BOT_NAMES[0]!, { token: '', bot: V0.version });
    this.broadcastRoom(room);
  }

  private onRemoveBot(client: Client, seat: unknown): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    if (room.hostSeat !== member.seat) return this.err(client, 'notHost');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    const bot = room.members.find((m) => m.seat === seat && m.bot);
    if (!bot) return this.err(client, 'badRequest');
    room.members = room.members.filter((m) => m !== bot);
    this.touch(room);
    this.broadcastRoom(room);
  }

  private cancelPending(client: Client): void {
    const p = client.pending;
    client.pending = undefined;
    if (!p) return;
    const room = this.rooms.get(p.code);
    if (room?.requests.delete(p.id)) this.broadcastRoom(room);
  }

  private onResume(client: Client, rawCode: unknown, token: unknown): void {
    if (typeof rawCode !== 'string' || typeof token !== 'string' || client.code || client.pending) return this.err(client, 'badRequest');
    const room = this.getRoom(rawCode);
    if (!room) return this.err(client, 'roomNotFound');
    const member = room.members.find((m) => !m.bot && m.token === token);
    if (!member) return this.err(client, 'badToken');
    const old = room.clients.get(member.seat);
    if (old && old !== client) {
      old.code = undefined;
      old.seat = undefined;
      old.close();
    }
    this.attach(room, member.seat, client);
    this.sync(room);
    this.sendJoined(room, member.seat);
    this.broadcastRoom(room);
  }

  private onConfig(client: Client, patch: unknown): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room } = ctx;
    if (!isObj(patch)) return this.err(client, 'badRequest');
    if (ctx.member.seat !== room.hostSeat) return this.err(client, 'notHost');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    const { mapSize, targetPoints, theme, dice, quickStart, hidden, variant, rush } = patch;
    if (variant !== undefined && variant !== 'classic' && variant !== 'rush' && variant !== 'sea' && variant !== 'knights') return this.err(client, 'badRequest');
    let nextRush: RushConfig | undefined;
    if (rush !== undefined) {
      if (!isObj(rush)) return this.err(client, 'badRequest');
      nextRush = { ...(room.config.rush ?? DEFAULT_RUSH) };
      if (rush.intervalSec !== undefined) {
        if (!(RUSH_INTERVALS as readonly unknown[]).includes(rush.intervalSec)) return this.err(client, 'badRequest');
        nextRush.intervalSec = rush.intervalSec as number;
      }
      if (rush.discardOver !== undefined) {
        if (!(RUSH_DISCARD_OVER as readonly unknown[]).includes(rush.discardOver)) return this.err(client, 'badRequest');
        nextRush.discardOver = rush.discardOver as number;
      }
    }
    const nextVariant = (variant as Variant | undefined) ?? room.config.variant ?? 'classic';
    // rush and knights roll on the server only (knights also needs the event die)
    if (dice === 'tabletop' && (nextVariant === 'rush' || nextVariant === 'knights')) return this.err(client, 'badRequest');
    // sea and knights are separate variants from rush; knights uses its own setup (no quick start)
    if (rush !== undefined && (nextVariant === 'sea' || nextVariant === 'knights')) return this.err(client, 'badRequest');
    const [minTarget, maxTarget] = targetRange(nextVariant);
    if (quickStart !== undefined && typeof quickStart !== 'boolean') return this.err(client, 'badRequest');
    if (hidden !== undefined && typeof hidden !== 'boolean') return this.err(client, 'badRequest');
    if (quickStart === true && nextVariant === 'knights') return this.err(client, 'badRequest');
    if (dice !== undefined && dice !== 'digital' && dice !== 'tabletop') return this.err(client, 'badRequest');
    if (mapSize !== undefined && !MAP_SIZES.includes(mapSize as MapSize)) return this.err(client, 'badRequest');
    if (theme !== undefined && !THEMES.includes(theme as ThemeId)) return this.err(client, 'badRequest');
    if (targetPoints !== undefined && !(Number.isInteger(targetPoints) && (targetPoints as number) >= minTarget && (targetPoints as number) <= maxTarget)) {
      return this.err(client, 'badRequest');
    }
    const next = { ...room.config };
    let touched = room.targetTouched;
    if (targetPoints !== undefined) {
      next.targetPoints = targetPoints as number;
      touched = true;
    }
    if (mapSize !== undefined && mapSize !== next.mapSize) {
      next.mapSize = mapSize as MapSize;
      if (!touched) next.targetPoints = defaultTarget(next.mapSize, nextVariant);
    }
    if (theme !== undefined) next.theme = theme as ThemeId;
    if (dice !== undefined) next.dice = dice;
    if (quickStart !== undefined) next.quickStart = quickStart;
    if (hidden !== undefined) next.hidden = hidden;
    if (variant !== undefined) {
      next.variant = variant;
      if (variant === 'rush') next.dice = 'digital';
      if (variant === 'knights') {
        next.quickStart = false;
        next.dice = 'digital';
      }
      if (!touched) next.targetPoints = defaultTarget(next.mapSize, variant);
    }
    if (next.targetPoints < minTarget || next.targetPoints > maxTarget) {
      next.targetPoints = defaultTarget(next.mapSize, nextVariant); // e.g. 16 carried out of sea
      touched = false;
    }
    if (nextRush) next.rush = nextRush;
    if (!botsAllowed(next) && room.members.some((m) => m.bot)) return this.err(client, 'botsFirst');
    room.config = next;
    room.targetTouched = touched;
    this.touch(room);
    this.broadcastRoom(room);
  }

  private onColor(client: Client, color: unknown): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    if (typeof color !== 'string') return this.err(client, 'badRequest');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    if (!(PLAYER_COLORS as readonly string[]).includes(color)) return this.err(client, 'colorTaken');
    if (room.members.some((m) => m !== member && m.color === color)) return this.err(client, 'colorTaken');
    member.color = color;
    this.touch(room);
    this.broadcastRoom(room);
  }

  private onStart(client: Client): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room } = ctx;
    if (ctx.member.seat !== room.hostSeat) return this.err(client, 'notHost');
    if (room.status !== 'lobby') return this.err(client, 'gameAlreadyStarted');
    if (room.members.length < 2) return this.err(client, 'needMorePlayers');
    if (room.members.length > maxPlayers(room.config.mapSize)) return this.err(client, 'tooManyPlayers');
    const sorted = this.turnOrder([...room.members].sort((a, b) => a.seat - b.seat));

    let state: GameState;
    try {
      state = this.engine.createGame(
        {
          mapSize: room.config.mapSize,
          targetPoints: room.config.targetPoints,
          quickStart: room.config.quickStart === true && room.config.variant !== 'knights',
          hidden: room.config.hidden === true,
          ...(room.config.variant === 'rush'
            ? { variant: 'rush' as const, rush: room.config.rush }
            : room.config.variant === 'sea' || room.config.variant === 'knights'
              ? { variant: room.config.variant }
              : {}),
          seed: randomBytes(4).readUInt32BE(0),
        },
        sorted.map((m) => ({ name: m.name, color: m.color })),
      );
    } catch (e) {
      this.log(`room ${room.code} createGame failed: ${(e as Error)?.message ?? e}`);
      return this.err(client, 'internal', String((e as Error)?.message ?? e));
    }

    // Seats become 0..n-1 in turn order.
    const pairs = sorted.map((m, i) => [m.seat, i] as [Seat, Seat]);
    const map = new Map(pairs);
    const clients = new Map<Seat, Client>();
    for (const [seat, c] of room.clients) {
      c.seat = map.get(seat)!;
      clients.set(c.seat, c);
    }
    room.clients = clients;
    room.hostSeat = map.get(room.hostSeat)!;
    sorted.forEach((m, i) => (m.seat = i));
    room.members = sorted;
    room.chatTimes.clear();
    room.state = state;
    room.status = 'playing';
    this.store.tx(() => {
      this.store.remapChatSeats(room.code, pairs);
      this.touch(room);
    });
    this.log(`room ${room.code} started (${sorted.length} players, ${room.config.mapSize})`);
    for (const seat of room.clients.keys()) this.sendJoined(room, seat);
    this.broadcastRoom(room);
    this.sync(room);
  }

  private onAction(client: Client, action: unknown): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room } = ctx;
    const seat = ctx.member.seat;
    if (!isObj(action) || typeof action.type !== 'string') return this.err(client, 'badRequest');
    if (room.status === 'paused') return this.err(client, 'paused');
    const error = this.play(room, seat, action as Action);
    if (error) this.err(client, error);
  }

  /** One move of a player or a bot: rolls the dice where the server has to, applies and commits it. Returns why it was refused. */
  private play(room: Room, seat: Seat, action: Action): ServerErrorCode | null {
    if (room.status !== 'playing' || !room.state) return 'wrongPhase';

    // Dice never come from a player's own device:
    //  digital  -> the server rolls with Node's CSPRNG (crypto.randomInt: unbiased, unpredictable);
    //  tabletop -> real dice are rolled at the table and only the HOST may enter the result,
    //              which is applied on behalf of whoever's turn it is.
    let actor = seat;
    let act = action;
    if (act.type === 'roll') {
      if ((room.config.dice ?? 'digital') === 'tabletop') {
        if (seat !== room.hostSeat) return 'notHost';
        if (!Array.isArray(act.dice)) return 'badAction';
        actor = room.state.current;
      } else if (room.state.knights) {
        // knights: the event die too; after Alchemy the production dice are the card's, so only the event die rolls
        const event = EVENT_FACES[randomInt(0, EVENT_FACES.length)]!;
        act = room.state.knights.turnFx.fixedDice ? { type: 'roll', event } : { type: 'roll', dice: [randomInt(1, 7), randomInt(1, 7)], event };
      } else {
        act = { type: 'roll', dice: [randomInt(1, 7), randomInt(1, 7)] };
      }
    }

    let res: ReturnType<Engine['applyAction']>;
    try {
      res = this.engine.applyAction(room.state, actor, act);
    } catch (e) {
      this.log(`room ${room.code} applyAction threw: ${(e as Error)?.stack ?? e}`);
      return 'badAction';
    }
    if (!res.ok) return res.error;
    this.commit(room, actor, act, res.state, res.events);
    return null;
  }

  /** Persist an accepted action, broadcast per-seat views, then re-sync the timers. A failed write leaves the room as it was. */
  private commit(room: Room, actor: Seat, act: Action, state: GameState, events: GameEvent[]): void {
    const ts = this.now();
    const finished = state.phase === 'finished';
    const { state: before, status, actionSeq, logSeq, updatedAt } = room;
    room.state = state;
    if (finished) room.status = 'finished';
    try {
      this.store.tx(() => {
        this.store.addAction(room.code, ++room.actionSeq, ts, actor, act);
        for (const event of events) this.store.addLog(room.code, ++room.logSeq, ts, event);
        if (finished) this.store.addFinished(this.finishedRecord(room, state, ts));
        this.touch(room);
      });
    } catch (e) {
      Object.assign(room, { state: before, status, actionSeq, logSeq, updatedAt });
      throw e;
    }
    this.showBots(room, state, events);
    // hidden card names (knights progress cards) only reach the seats allowed to see them
    for (const [s, c] of room.clients) c.send({ t: 'state', view: this.engine.getView(state, s), events: eventsFor(events, s) });
    if (finished) {
      this.log(`room ${room.code} finished (winner seat ${state.winner}, turn ${state.turn})`);
      this.broadcastRoom(room);
    }
    this.sync(room);
  }

  private onChat(client: Client, rawText: unknown): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    if (typeof rawText !== 'string') return this.err(client, 'badRequest');
    const text = rawText.trim().slice(0, MAX_CHAT);
    if (!text) return;
    const now = this.now();
    const times = (room.chatTimes.get(member.seat) ?? []).filter((t) => now - t < CHAT_WINDOW_MS);
    if (times.length >= CHAT_BURST) {
      room.chatTimes.set(member.seat, times);
      return this.err(client, 'rateLimited');
    }
    times.push(now);
    room.chatTimes.set(member.seat, times);
    const msg: ChatMessage = { seat: member.seat, name: member.name, text, ts: now };
    this.store.addChat(room.code, msg);
    this.broadcast(room, { t: 'chat', msg });
  }

  private onPause(client: Client, pause: boolean): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room } = ctx;
    if (ctx.member.seat !== room.hostSeat) return this.err(client, 'notHost');
    if (room.status !== (pause ? 'playing' : 'paused')) return this.err(client, 'badRequest');
    const before = room.status;
    room.status = pause ? 'paused' : 'playing';
    try {
      this.touch(room);
    } catch (e) {
      room.status = before; // not saved: the table goes on as everybody still sees it
      throw e;
    }
    this.log(`room ${room.code} ${pause ? 'paused' : 'resumed'}`);
    this.broadcastRoom(room);
    this.sync(room);
  }

  private onLeave(client: Client): void {
    const ctx = this.ctx(client);
    if (!ctx) return;
    const { room, member } = ctx;
    room.clients.delete(member.seat);
    room.lastActive = this.now();
    client.code = undefined;
    client.seat = undefined;
    if (room.status === 'lobby') {
      room.members = room.members.filter((m) => m !== member);
      room.chatTimes.delete(member.seat);
      const people = room.members.filter((m) => !m.bot);
      if (people.length === 0) {
        this.clock.clear(room.code);
        this.rooms.delete(room.code);
        this.store.deleteRoom(room.code);
        this.log(`room ${room.code} deleted (empty lobby)`);
        return;
      }
      if (room.hostSeat === member.seat) room.hostSeat = Math.min(...people.map((m) => m.seat));
      this.touch(room);
    }
    this.sync(room);
    this.broadcastRoom(room);
  }

  // ---------------------------------------------------------------- helpers

  private err(client: Client, code: ServerErrorCode, message?: string): void {
    client.send(message ? { t: 'error', code, message } : { t: 'error', code });
  }

  /** Room + member for a client, or sends notInRoom. */
  private ctx(client: Client): { room: Room; member: StoredMember } | null {
    const room = client.code ? this.rooms.get(client.code) : undefined;
    const member = room?.members.find((m) => m.seat === client.seat);
    if (!room || !member || room.clients.get(member.seat) !== client) {
      this.err(client, 'notInRoom');
      return null;
    }
    return { room, member };
  }

  /** From memory, else lazily from the DB. */
  private getRoom(rawCode: unknown): Room | null {
    if (typeof rawCode !== 'string') return null;
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return null;
    const live = this.rooms.get(code);
    if (live) return live;
    const stored = this.store.loadRoom(code);
    if (!stored) return null;
    const seqs = this.store.seqs(code);
    const room: Room = {
      ...stored,
      config: { ...stored.config, dice: stored.config.dice ?? 'digital', quickStart: stored.config.quickStart === true, hidden: stored.config.hidden === true, variant: stored.config.variant ?? 'classic', rush: stored.config.rush ?? { ...DEFAULT_RUSH } },
      clients: new Map(),
      logSeq: seqs.log,
      actionSeq: seqs.actions,
      chatTimes: new Map(),
      lastActive: this.now(),
      requests: new Map(),
    };
    this.rooms.set(code, room);
    this.sync(room);
    return room;
  }

  private attach(room: Room, seat: Seat, client: Client): void {
    room.clients.set(seat, client);
    room.lastActive = this.now();
    client.code = room.code;
    client.seat = seat;
  }

  private touch(room: Room): void {
    room.updatedAt = this.now();
    this.save(room);
  }

  private save(room: Room): void {
    const { code, status, hostSeat, config, targetTouched, members, state, createdAt, updatedAt } = room;
    this.store.saveRoom({ code, status, hostSeat, config, targetTouched, members, state, createdAt, updatedAt });
  }

  private info(room: Room): RoomInfo {
    return {
      code: room.code,
      status: room.status,
      hostSeat: room.hostSeat,
      config: room.config,
      members: room.members.map((m) => ({ seat: m.seat, name: m.name, color: m.color, connected: !!m.bot || room.clients.has(m.seat), ...(m.bot ? { bot: m.bot } : {}) })),
      maxPlayers: maxPlayers(room.config.mapSize),
      requests: [...room.requests.values()].map(({ id, name, device, ts }) => ({ id, name, device, ts })),
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
    };
  }

  private broadcast(room: Room, msg: ServerMsg): void {
    for (const c of room.clients.values()) c.send(msg);
  }

  private broadcastRoom(room: Room): void {
    this.broadcast(room, { t: 'room', room: this.info(room) });
  }

  private sendJoined(room: Room, seat: Seat): void {
    const member = room.members.find((m) => m.seat === seat)!;
    room.clients.get(seat)?.send({
      t: 'joined',
      code: room.code,
      seat,
      token: member.token,
      room: this.info(room),
      chat: this.store.chat(room.code, 100),
      log: this.store.log(room.code, 200).map((e) => ({ ts: e.ts, event: eventsFor([e.event], seat)[0]! })),
      view: room.state ? this.engine.getView(room.state, seat) : null,
    });
    if (room.clock) room.clients.get(seat)?.send(this.clockMsg(room.clock));
  }

  /** Make every timer of the room match its state. Call after any change of state, status or connections. */
  private sync(room: Room): void {
    this.syncClock(room);
    this.syncBots(room);
  }

  // ---------------------------------------------------------------- bots

  /** Bots play only while somebody is there to play with. */
  private botsLive(room: Room): boolean {
    return this.rooms.get(room.code) === room && room.status === 'playing' && room.state !== null && room.clients.size > 0;
  }

  private stopBots(room: Room): void {
    for (const b of room.bots?.values() ?? []) this.clearBot(b);
  }

  private clearBot(b: BotSeat): void {
    if (b.timer) this.timers.clear(b.timer.handle);
    b.timer = null;
  }

  /** The room's bot seats; after a restart their memory is folded again from the stored log. */
  private botSeats(room: Room): Map<Seat, BotSeat> {
    if (!room.bots) {
      const seats = room.members.filter((m) => m.bot).map((m) => m.seat);
      const log = seats.length && room.logSeq ? this.store.log(room.code, -1).map((e) => e.event) : [];
      const state = room.state!;
      room.bots = new Map(
        seats.map((seat) => [seat, { memory: observe(newMemory(room.members.length), this.engine.getView(state, seat), eventsFor(log, seat)), timer: null, turn: -1, moves: 0 }]),
      );
    }
    return room.bots;
  }

  /** Bots see what happened the way a player in their seat would. */
  private showBots(room: Room, state: GameState, events: GameEvent[]): void {
    for (const [seat, b] of room.bots ?? []) {
      try {
        b.memory = observe(b.memory, this.engine.getView(state, seat), eventsFor(events, seat));
      } catch (e) {
        this.log(`room ${room.code} bot ${seat} memory failed: ${(e as Error)?.stack ?? e}`);
      }
    }
  }

  /** Each bot that owes the game something gets one timer; a running one for the same duty is kept. */
  private syncBots(room: Room): void {
    if (!room.members.some((m) => m.bot)) return;
    if (!this.botsLive(room)) return this.stopBots(room);
    for (const [seat, b] of this.botSeats(room)) {
      const d = duty(room.state!, seat);
      if (b.timer && b.timer.duty === d) continue;
      this.clearBot(b);
      if (d === null) continue;
      const [least, most] = d === 'respond' ? ANSWER_MS : MOVE_MS;
      this.startBot(room, seat, b, d, d === 'await' ? OFFER_MS : randomInt(least, most));
    }
  }

  private startBot(room: Room, seat: Seat, b: BotSeat, d: NonNullable<ReturnType<typeof duty>>, ms: number): void {
    const handle = this.timers.set(() => {
      if (b.timer?.handle !== handle) return;
      b.timer = null;
      try {
        if (this.botsLive(room)) this.botMove(room, seat, b, d);
      } catch (e) {
        this.log(`room ${room.code} bot ${seat} could not move: ${(e as Error)?.stack ?? e}`);
        if (!b.timer && this.botsLive(room)) this.startBot(room, seat, b, d, RETRY_MS);
      }
    }, ms);
    b.timer = { handle, duty: d };
  }

  private botMove(room: Room, seat: Seat, b: BotSeat, d: ReturnType<typeof duty>): void {
    const view = this.engine.getView(room.state!, seat);
    if (b.turn !== view.turn) [b.turn, b.moves] = [view.turn, 0];
    if (++b.moves <= MAX_BOT_MOVES) {
      let action: Action | undefined;
      try {
        action = this.decide(view, b.memory, V0, randomInt(2 ** 31), { tradeExpired: d === 'await' })?.action;
      } catch (e) {
        this.log(`room ${room.code} bot ${seat} failed: ${(e as Error)?.stack ?? e}`);
      }
      if (action) {
        const error = this.play(room, seat, action);
        if (!error) return;
        this.log(`room ${room.code} bot ${seat} move refused: ${error} ${JSON.stringify(action)}`);
      }
    }
    const safe = safeMove(view);
    const error = safe ? this.play(room, seat, safe) : 'no safe move';
    if (error) throw new Error(`${error} ${JSON.stringify(safe)}`);
  }

  // ---------------------------------------------------------------- RUSH clock

  private clockMsg(c: ClockDeadlines): ServerMsg {
    return { t: 'clock', nextRollAt: c.nextRollAt, banditDeadline: c.banditDeadline, now: this.now() };
  }

  /**
   * Make the room's timers match its state: dice every interval while running and not paused, the 30 s
   * bandit deadline once the mover may move. Tells everyone when a deadline changed. Call after any
   * change of state or status.
   */
  private syncClock(room: Room): void {
    const st = room.state;
    const live = room.status === 'playing' && st !== null && st.phase === 'main' && st.config.variant === 'rush' && room.clients.size > 0;
    let want: ClockDeadlines = { nextRollAt: null, banditDeadline: null };
    if (live) {
      const paused = this.engine.rushPaused(st);
      const interval = (st.config.rush?.intervalSec ?? DEFAULT_RUSH.intervalSec) * 1000;
      want = this.clock.sync(
        room.code,
        {
          rollInMs: paused ? null : interval,
          banditInMs: st.rush?.banditMover != null && st.step === 'running' ? BANDIT_MS : null,
        },
        () => this.onClockRoll(room),
        () => this.onClockBandit(room),
      );
    } else {
      this.clock.clear(room.code);
    }
    const prev = room.clock;
    if (!prev && !live) return; // never a rush clock: stay silent
    room.clock = want;
    if (!prev || prev.nextRollAt !== want.nextRollAt || prev.banditDeadline !== want.banditDeadline) this.broadcast(room, this.clockMsg(want));
  }

  private onClockRoll(room: Room): void {
    this.serverTick(room, (state) => this.engine.rushRoll(state, [randomInt(1, 7), randomInt(1, 7)]), (state) => ({ type: 'roll', dice: state.dice ?? undefined }));
  }

  private onClockBandit(room: Room): void {
    this.serverTick(room, (state) => this.engine.rushAutoBandit(state), () => ({ type: 'rushAutoBandit' }) as unknown as Action);
  }

  /** A server-driven step (actor -1) through the same persist + broadcast path as player actions. */
  private serverTick(room: Room, run: (state: GameState) => ReturnType<Engine['applyAction']>, record: (next: GameState) => Action): void {
    try {
      if (this.rooms.get(room.code) === room && room.status === 'playing' && room.state) {
        const res = run(room.state);
        if (res.ok) return this.commit(room, -1, record(res.state), res.state, res.events);
        this.log(`room ${room.code} server tick refused: ${res.error}`);
      }
    } catch (e) {
      this.log(`room ${room.code} server tick threw: ${(e as Error)?.stack ?? e}`);
    }
    if (this.rooms.get(room.code) === room) this.sync(room);
  }

  private finishedRecord(room: Room, state: GameState, ts: number): FinishedGame {
    const view = this.engine.getView(state, null);
    return {
      code: room.code,
      finishedAt: ts,
      mapSize: room.config.mapSize,
      turns: state.turn,
      winner: state.winner === null ? '' : (state.players[state.winner]?.name ?? ''),
      players: view.players.map((p) => ({ name: p.name, points: p.totalPoints ?? p.publicPoints })),
    };
  }
}

/** Bots know the classic rules and need dice the server rolls. */
const botsAllowed = (c: LobbyConfig) => c.variant === 'classic' && c.dice === 'digital' && c.targetPoints <= BOT_MAX_TARGET;

function randomCode(): string {
  let out = '';
  for (const b of randomBytes(5)) out += CODE_CHARS[b & 31];
  return out;
}

function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Trimmed, whitespace-collapsed, at most 20 chars; '' when unusable. */
function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
}

function uniqueName(base: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`;
    const name = base.slice(0, MAX_NAME - suffix.length).trim() + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}
