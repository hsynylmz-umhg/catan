// WebSocket protocol (JSON text frames) between client and server. Endpoint: ws(s)://<host>/ws
import type { Action, GameEvent, MapSize, PlayerView, RushConfig, Seat, ThemeId, Variant } from './types';

export type RoomStatus = 'lobby' | 'playing' | 'paused' | 'finished';

export interface LobbyConfig {
  mapSize: MapSize;
  targetPoints: number; // 8..14 (sea, knights: 10..16)
  /** Room's default visual theme. Each client may override it locally. */
  theme: ThemeId;
  /**
   * digital: the server rolls (crypto-secure, unbiased).
   * tabletop ("yüz yüze"): players roll real dice at the table and the HOST enters each roll
   * (`action {type:'roll', dice:[a,b]}`, sent by the host on behalf of whoever's turn it is).
   */
  dice: 'digital' | 'tabletop';
  /** Quick start setup: round 2 places a keep + two roads (double production). Default false. */
  quickStart: boolean;
  /** Gizli: the map stays hidden until setup is over (any variant). Default false. */
  hidden: boolean;
  /** Game variant. Rush forces `dice: 'digital'`. Default 'classic'. */
  variant: Variant;
  /** RUSH options (kept even when variant is not rush). */
  rush: RushConfig;
}

export interface Member {
  seat: Seat;
  name: string;
  color: string;
  connected: boolean;
  /** Version of the bot that plays this seat; missing for people. */
  bot?: string;
}

export interface RoomInfo {
  code: string; // 5 chars, A-Z2-9 without lookalikes
  status: RoomStatus;
  hostSeat: Seat;
  config: LobbyConfig;
  members: Member[];
  /** standard: 4, large: 6 */
  maxPlayers: number;
  /** Join requests waiting for the host's approval (lobby only). */
  requests?: JoinRequest[];
  createdAt: number;
  updatedAt: number;
}

export interface JoinRequest {
  id: string;
  name: string;
  /** Rough device description from the browser, e.g. "Android telefon", "Windows bilgisayar". */
  device: string;
  ts: number;
}

export interface ChatMessage {
  seat: Seat;
  name: string;
  text: string; // max 300 chars
  ts: number;
}

/** Logged game event with a timestamp, kept for the in-game history panel. */
export interface LogEntry {
  ts: number;
  event: GameEvent;
}

// ----- client -> server -----
export type ClientMsg =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  /** Reconnect / resume a seat using the secret token received in `joined`. */
  | { t: 'resume'; code: string; token: string }
  | { t: 'config'; config: Partial<LobbyConfig> } // host, lobby only
  | { t: 'color'; color: string } // lobby only, must be a free PLAYER_COLORS entry
  | { t: 'start' } // host, lobby only, needs 2+ members and members <= maxPlayers
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string }
  | { t: 'pause' } // host: playing -> paused
  | { t: 'unpause' } // host: paused -> playing
  | { t: 'leave' } // lobby: frees the seat. In game: just disconnects (seat is kept). While pending: cancels the request.
  | { t: 'approve'; id: string } // host, lobby only: let a waiting device in
  | { t: 'reject'; id: string } // host, lobby only: turn a waiting device away
  | { t: 'addBot' } // host, lobby only, classic mode with digital dice
  | { t: 'removeBot'; seat: Seat } // host, lobby only
  | { t: 'ping' };

// ----- server -> client -----
export type ServerMsg =
  | {
      t: 'joined';
      code: string;
      seat: Seat;
      /** Secret seat token. Client stores it (localStorage) to resume later. */
      token: string;
      room: RoomInfo;
      chat: ChatMessage[]; // history (last 100)
      log: LogEntry[]; // history (last 200)
      view: PlayerView | null; // null while in lobby
    }
  | { t: 'room'; room: RoomInfo }
  /** `join` was received; the device waits until the host approves (then `joined`) or rejects (error `rejected`). */
  | { t: 'pending'; code: string; name: string }
  | { t: 'state'; view: PlayerView; events: GameEvent[] }
  | { t: 'chat'; msg: ChatMessage }
  | { t: 'error'; code: ServerErrorCode; message?: string }
  /** RUSH dice clock: absolute server times (ms) of the next roll / the bandit mover's deadline; `now` is the server clock for offset. */
  | { t: 'clock'; nextRollAt: number | null; banditDeadline: number | null; now: number }
  | { t: 'pong' };

export type ServerErrorCode =
  | 'roomNotFound'
  | 'roomFull'
  | 'gameAlreadyStarted'
  | 'badToken'
  | 'notHost'
  | 'notInRoom'
  | 'paused'
  | 'needMorePlayers'
  | 'tooManyPlayers'
  | 'colorTaken'
  | 'badRequest'
  | 'rejected'
  | 'requestGone'
  /** Bots play the classic mode with digital dice, to BOT_MAX_TARGET points at most. */
  | 'botsClassicOnly'
  /** That setting needs the bots out of the room first. */
  | 'botsFirst'
  // plus any ActionError code from the engine, forwarded verbatim
  | (string & {});

/** Highest target with a bot in the room: above it the board and the deck can run out before anybody wins. */
export const BOT_MAX_TARGET = 12;

// ----- REST -----
/** GET /api/rooms/:code -> RoomSummary | 404. Used by the home screen to list "my saved games". */
export interface RoomSummary {
  code: string;
  status: RoomStatus;
  players: string[];
  turn: number;
  updatedAt: number;
}
/** GET /api/history?limit=20 -> FinishedGame[] (most recent first). */
export interface FinishedGame {
  code: string;
  finishedAt: number;
  mapSize: MapSize;
  turns: number;
  winner: string;
  players: { name: string; points: number }[];
}
