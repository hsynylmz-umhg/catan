// SQLite persistence over a small synchronous `Sql` interface (node:sqlite adapter: db-node.ts; Durable Object adapter elsewhere).
import type {
  Action,
  ChatMessage,
  FinishedGame,
  GameEvent,
  GameState,
  LobbyConfig,
  LogEntry,
  RoomStatus,
  Seat,
} from '@kervan/shared';

export interface StoredMember {
  seat: Seat;
  name: string;
  color: string;
  /** '' for a bot: nobody resumes its seat. */
  token: string;
  /** Bot version ('v0'); missing for people. */
  bot?: string;
}

export interface StoredRoom {
  code: string;
  status: RoomStatus;
  hostSeat: Seat;
  config: LobbyConfig;
  /** True once the host picked targetPoints explicitly (so a map size change keeps it). */
  targetTouched: boolean;
  members: StoredMember[];
  state: GameState | null;
  createdAt: number;
  updatedAt: number;
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY, status TEXT NOT NULL, host_seat INTEGER NOT NULL,
  config TEXT NOT NULL, members TEXT NOT NULL, state TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, seat INTEGER NOT NULL,
  name TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS chat_room ON chat(room, id);
CREATE TABLE IF NOT EXISTS log (
  room TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, event TEXT NOT NULL,
  PRIMARY KEY (room, seq));
CREATE TABLE IF NOT EXISTS actions (
  room TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, seat INTEGER NOT NULL, action TEXT NOT NULL,
  PRIMARY KEY (room, seq));
CREATE TABLE IF NOT EXISTS finished (
  code TEXT NOT NULL, finished_at INTEGER NOT NULL, map_size TEXT NOT NULL,
  turns INTEGER NOT NULL, winner TEXT NOT NULL, players TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS finished_at ON finished(finished_at);
`;

export type Row = Record<string, any>;

/** The only thing Store needs from a database. Synchronous on both node:sqlite and Durable Object storage. */
export interface Sql {
  /** For logs: the db file path, or 'durable-object'. */
  readonly label: string;
  /** No parameters, may hold several statements (the schema). */
  exec(sql: string): void;
  all(sql: string, ...params: unknown[]): Row[];
  run(sql: string, ...params: unknown[]): void;
  /** Run fn in one transaction; rolls back if fn throws. */
  tx<T>(fn: () => T): T;
  close(): void;
}

export class Store {
  readonly file: string;

  constructor(private sql: Sql) {
    this.file = sql.label;
    sql.exec(SCHEMA);
  }

  /** Run fn inside one transaction. */
  tx<T>(fn: () => T): T {
    return this.sql.tx(fn);
  }

  close(): void {
    this.sql.close();
  }

  // ----- rooms -----
  saveRoom(r: StoredRoom): void {
    this.sql.run(
      `INSERT INTO rooms (code, status, host_seat, config, members, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET status = excluded.status, host_seat = excluded.host_seat,
         config = excluded.config, members = excluded.members, state = excluded.state,
         updated_at = excluded.updated_at`,
      r.code,
      r.status,
      r.hostSeat,
      JSON.stringify({ ...r.config, targetTouched: r.targetTouched }),
      JSON.stringify(r.members),
      r.state ? JSON.stringify(r.state) : null,
      r.createdAt,
      r.updatedAt,
    );
  }

  loadRoom(code: string): StoredRoom | null {
    const row = this.sql.all('SELECT * FROM rooms WHERE code = ?', code)[0];
    if (!row) return null;
    const { targetTouched, ...config } = JSON.parse(row.config);
    return {
      code: row.code,
      status: row.status,
      hostSeat: row.host_seat,
      config,
      targetTouched: !!targetTouched,
      members: JSON.parse(row.members),
      state: row.state ? JSON.parse(row.state) : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  roomExists(code: string): boolean {
    return this.sql.all('SELECT 1 FROM rooms WHERE code = ?', code).length > 0;
  }

  /** Remove a room that never started, with its lobby chat. */
  deleteRoom(code: string): void {
    this.sql.run('DELETE FROM rooms WHERE code = ?', code);
    this.sql.run('DELETE FROM chat WHERE room = ?', code);
  }

  /** Codes of lobby-status rooms not updated since `cutoff`. */
  staleLobbies(cutoff: number): string[] {
    const rows = this.sql.all(`SELECT code FROM rooms WHERE status = 'lobby' AND updated_at < ?`, cutoff);
    return rows.map((r) => r.code);
  }

  // ----- chat -----
  addChat(room: string, m: ChatMessage): void {
    this.sql.run('INSERT INTO chat (room, seat, name, text, ts) VALUES (?, ?, ?, ?, ?)', room, m.seat, m.name, m.text, m.ts);
  }

  chat(room: string, limit = 100): ChatMessage[] {
    const rows = this.sql.all('SELECT seat, name, text, ts FROM chat WHERE room = ? ORDER BY id DESC LIMIT ?', room, limit);
    return rows.reverse().map((r) => ({ seat: r.seat, name: r.name, text: r.text, ts: r.ts }));
  }

  /** Seats are renumbered (turn order) when a game starts; keep lobby chat pointing at the right seats. Any permutation. */
  remapChatSeats(room: string, pairs: [from: Seat, to: Seat][]): void {
    // two passes through a parking range, so a swap (0→1, 1→0) cannot merge two players' lines
    const PARK = 1000;
    for (const [from, to] of pairs) this.sql.run('UPDATE chat SET seat = ? WHERE room = ? AND seat = ?', PARK + to, room, from);
    this.sql.run('UPDATE chat SET seat = seat - ? WHERE room = ? AND seat >= ?', PARK, room, PARK);
  }

  // ----- log + actions -----
  addLog(room: string, seq: number, ts: number, event: GameEvent): void {
    this.sql.run('INSERT INTO log (room, seq, ts, event) VALUES (?, ?, ?, ?)', room, seq, ts, JSON.stringify(event));
  }

  /** The last `limit` events, oldest first (-1: all). */
  log(room: string, limit = 200): LogEntry[] {
    const rows = this.sql.all('SELECT ts, event FROM log WHERE room = ? ORDER BY seq DESC LIMIT ?', room, limit);
    return rows.reverse().map((r) => ({ ts: r.ts, event: JSON.parse(r.event) }));
  }

  /** actor -1 rows are server-driven rush steps: a dice roll, or the server-only record `{ type: 'rushAutoBandit' }` (not an `Action`). */
  addAction(room: string, seq: number, ts: number, seat: Seat, action: Action): void {
    this.sql.run('INSERT INTO actions (room, seq, ts, seat, action) VALUES (?, ?, ?, ?, ?)', room, seq, ts, seat, JSON.stringify(action));
  }

  actions(room: string): { seq: number; ts: number; seat: Seat; action: Action }[] {
    const rows = this.sql.all('SELECT seq, ts, seat, action FROM actions WHERE room = ? ORDER BY seq', room);
    return rows.map((r) => ({ seq: r.seq, ts: r.ts, seat: r.seat, action: JSON.parse(r.action) }));
  }

  /** Highest used sequence numbers, to continue counting after a reload. */
  seqs(room: string): { log: number; actions: number } {
    const l = this.sql.all('SELECT COALESCE(MAX(seq), 0) AS n FROM log WHERE room = ?', room)[0];
    const a = this.sql.all('SELECT COALESCE(MAX(seq), 0) AS n FROM actions WHERE room = ?', room)[0];
    return { log: l.n, actions: a.n };
  }

  // ----- finished games -----
  addFinished(g: FinishedGame): void {
    this.sql.run('INSERT INTO finished (code, finished_at, map_size, turns, winner, players) VALUES (?, ?, ?, ?, ?, ?)',
      g.code,
      g.finishedAt,
      g.mapSize,
      g.turns,
      g.winner,
      JSON.stringify(g.players),
    );
  }

  history(limit = 20): FinishedGame[] {
    const rows = this.sql.all('SELECT * FROM finished ORDER BY finished_at DESC, rowid DESC LIMIT ?', limit);
    return rows.map((r) => ({
      code: r.code,
      finishedAt: r.finished_at,
      mapSize: r.map_size,
      turns: r.turns,
      winner: r.winner,
      players: JSON.parse(r.players),
    }));
  }
}
