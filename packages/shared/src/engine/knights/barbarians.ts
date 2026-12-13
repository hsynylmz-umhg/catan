// Muhafızlar (Wardens): the barbarian attack. Strength = cities + metropolises (villages do not count);
// defence = the active knights of every player, even those without a city. Defenders win ties.
import { type GameEvent, type GameState, type Seat, TRACKS, saviourCap } from '../../types';

/** Seats in turn order, the current one first. */
function turnOrder(st: GameState): Seat[] {
  const n = st.players.length;
  return Array.from({ length: n }, (_, i) => (st.current + i) % n);
}

/** Seats' active knight levels summed. */
function contributions(st: GameState): Record<Seat, number> {
  const out: Record<Seat, number> = {};
  for (const s of st.players.keys()) out[s] = 0;
  for (const kn of Object.values(st.knights!.knights)) if (kn.active) out[kn.owner]! += kn.level;
  return out;
}

/**
 * The ship has reached the last space. Queues `pickDeck` (tied top defenders) or `loseCity` (lowest defenders
 * with a non-metropolis city) in turn order from the roller, then sends the ship home and puts every knight to sleep.
 * Hands no card itself except a lone top defender's saviour point.
 */
export function resolveAttack(st: GameState, ev: GameEvent[]): void {
  const k = st.knights!;
  const mine = contributions(st);
  const order = turnOrder(st);
  const metroVertices = new Set(TRACKS.map((t) => k.metropolis[t]).filter((v): v is number => v !== null));
  let strength = metroVertices.size;
  const spare: Record<Seat, number> = {}; // non-metropolis cities per seat
  for (const s of order) spare[s] = 0;
  for (const [v, b] of Object.entries(st.buildings)) {
    if (b.kind !== 'keep') continue;
    strength += 1;
    if (!metroVertices.has(Number(v))) spare[b.owner]! += 1;
  }
  const defense = Object.values(mine).reduce((a, b) => a + b, 0);
  const won = defense >= strength;
  const losers: Seat[] = [];
  let saviour: Seat | null = null;
  if (won) {
    const top = Math.max(...Object.values(mine));
    const best = order.filter((s) => mine[s] === top);
    if (top > 0) {
      if (best.length === 1) {
        const given = Object.values(k.vp).reduce((a, p) => a + p.saviour, 0);
        if (given < saviourCap(st.players.length)) {
          saviour = best[0]!;
          k.vp[saviour]!.saviour += 1;
        }
      } else {
        for (const s of best) k.pending.push({ seat: s, kind: 'pickDeck' });
      }
    }
  } else {
    const eligible = order.filter((s) => spare[s]! > 0);
    if (eligible.length > 0) {
      const low = Math.min(...eligible.map((s) => mine[s]!));
      for (const s of eligible) if (mine[s] === low) losers.push(s);
      for (const s of losers) k.pending.push({ seat: s, kind: 'loseCity' });
    }
  }
  ev.push({ type: 'barbarianAttack', strength, defense, won, losers, saviour });
  for (const kn of Object.values(k.knights)) kn.active = false;
  k.barbarian = 0;
  k.attacks += 1;
}
