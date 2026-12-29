// Bot against bot, without a server: npm run bots -- --games 1000 --seed 1 --a v0 --b random
// Four seats, one A and three B. Every board is played four times, once with A in each seat, with the same dice per turn.
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { type BrainMaker, expert, greedy, playGame, random } from '../packages/shared/src/bot/arena';
import { V0, type Weights } from '../packages/shared/src/bot/weights.v0';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : (process.argv[i + 1] ?? fallback);
};

/** `random`, `basit`, `v0`, or v0 with changed weights: `v0:risk=0.8,depth=2`. */
function bot(name: string): BrainMaker {
  if (name === 'random') return random;
  if (name === 'basit') return greedy;
  const [base, changes] = name.split(':');
  if (base !== 'v0') throw new Error(`unknown bot "${name}" (random, basit, v0, v0:weight=number,…)`);
  const w: Weights = structuredClone(V0);
  for (const c of changes?.split(',') ?? []) {
    const [k, v] = c.split('=') as [string, string];
    const [group, key] = k.split('.') as [keyof Weights, string | undefined];
    const holder = (key ? w[group] : w) as Record<string, number>;
    const field = key ?? group;
    if (typeof holder?.[field] !== 'number' || !Number.isFinite(Number(v))) throw new Error(`bad weight "${c}"`);
    holder[field] = Number(v);
  }
  return expert(w);
}

interface Tally {
  games: number;
  turns: number;
  stuck: number;
  refused: number;
  /** A few of the refused moves, to show. */
  samples: string[];
  /** Wins of A per board (0..4 of its four games). */
  boards: number[];
  /** Counted for A only. */
  a: Record<string, number>;
  /** Decision times of A in microseconds. */
  us: number[];
  actions: number;
  events: number;
}

function play(a: BrainMaker, b: BrainMaker, seeds: number[], more: { targetPoints: number; hidden?: boolean; quickStart?: boolean }): Tally {
  const t: Tally = { games: 0, turns: 0, stuck: 0, refused: 0, samples: [], boards: [], a: {}, us: [], actions: 0, events: 0 };
  const count = (k: string, n = 1) => (t.a[k] = (t.a[k] ?? 0) + n);
  for (const seed of seeds) {
    let wins = 0;
    for (let seat = 0; seat < 4; seat++) {
      const r = playGame({
        config: { mapSize: 'standard', seed, ...more },
        brains: [0, 1, 2, 3].map((i) => (i === seat ? a : b)),
        onMove: (s, move, events, ms) => {
          t.actions++;
          t.events += events.length;
          if (s === seat) {
            t.us.push(Math.round(ms * 1000));
            if (move.action.type === 'offerTrade') count('offers');
            if (move.why?.goal.startsWith('bandit')) count(move.why.goal);
          }
          for (const e of events) {
            if (e.type === 'built' && e.seat === seat) count(e.kind);
            else if (e.type === 'boughtCard' && e.seat === seat) count('card');
            else if (e.type === 'bankTraded' && e.seat === seat) count('bank');
            else if (e.type === 'tradeCompleted' && (e.seat === seat || e.with === seat)) count('deals');
            else if (e.type === 'discarded' && e.seat === seat) count('lost', e.count);
          }
        },
      });
      t.games++;
      t.turns += r.state.turn;
      if (r.stuck) t.stuck++;
      t.refused += r.refused.length;
      if (t.samples.length < 5) t.samples.push(...r.refused.slice(0, 5));
      if (r.state.winner === seat) wins++;
    }
    t.boards.push(wins);
  }
  return t;
}

const [a, b] = [arg('a', 'v0'), arg('b', 'random')];
const boards = Math.ceil(Number(arg('games', '1000')) / 4);
const first = Number(arg('seed', '1'));
const more = { targetPoints: Number(arg('target', '10')), hidden: process.argv.includes('--hidden'), quickStart: process.argv.includes('--quick') };
if (!(boards > 0) || !Number.isInteger(first)) throw new Error('--games and --seed must be whole numbers');

if (process.send) {
  const [k, n] = arg('part', '0/1').split('/').map(Number) as [number, number];
  const seeds = Array.from({ length: boards }, (_, i) => first + i).filter((_, i) => i % n === k);
  process.send(play(bot(a), bot(b), seeds, more), () => process.disconnect());
} else {
  bot(a); // a bad name fails here, once
  bot(b);
  const started = Date.now();
  const n = Math.min(boards, Math.max(1, availableParallelism() - 2));
  const parts = await Promise.all(
    Array.from(
      { length: n },
      (_, k) =>
        new Promise<Tally>((done, fail) => {
          const child = fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--part', `${k}/${n}`]);
          let got: Tally | null = null;
          child.on('message', (m) => (got = m as Tally));
          child.on('exit', (code) => (got ? done(got) : fail(new Error(`worker ${k} stopped (${code})`))));
        }),
    ),
  );
  const sum = (f: (t: Tally) => number) => parts.reduce((q, t) => q + f(t), 0);
  const wins = parts.flatMap((t) => t.boards).map((w) => w / 4);
  const mean = wins.reduce((q, w) => q + w, 0) / wins.length;
  // the four games of a board belong together, so the interval is taken over boards
  const sd = Math.sqrt(wins.reduce((q, w) => q + (w - mean) ** 2, 0) / Math.max(1, wins.length - 1));
  const half = (1.96 * sd) / Math.sqrt(wins.length);
  // all boards won (or lost) says nothing about the spread: Wilson's bound for that many equal results
  const sure = wins.length / (wins.length + 1.96 ** 2);
  const [low, high] = mean === 1 ? [sure, 1] : mean === 0 ? [0, 1 - sure] : [mean - half, mean + half];
  const us = parts.flatMap((t) => t.us).sort((x, y) => x - y);
  const games = sum((t) => t.games);
  const per = (k: string) => (sum((t) => t.a[k] ?? 0) / games).toFixed(2);
  const pct = (x: number) => `${(100 * Math.min(1, Math.max(0, x))).toFixed(1)}%`;
  const raids = ['banditBlock', 'banditLeader', 'banditNeed'].map((k) => sum((t) => t.a[k] ?? 0));
  const share = (i: number) => pct(raids[i]! / Math.max(1, raids[0]! + raids[1]! + raids[2]!));
  const refused = sum((t) => t.refused);
  const samples = [...new Set(parts.flatMap((t) => t.samples))].slice(0, 5);
  console.log(`${a} (1) vs ${b} (3): ${games} games on ${wins.length} boards, seed ${first}, ${((Date.now() - started) / 1000).toFixed(0)} s
  A wins         ${pct(mean)}  (95% CI ${pct(low)} – ${pct(high)}; an equal player wins 25%)
  turns          ${(sum((t) => t.turns) / games).toFixed(1)} per game
  A builds       road ${per('road')}, oba ${per('outpost')}, kale ${per('keep')}, decree ${per('card')}
  A trades       bank ${per('bank')}, offers ${per('offers')}, done with players ${per('deals')}
  A's robber     rich hex ${share(0)}, leader ${share(1)}, needed card ${share(2)}
  A loses to 7   ${per('lost')} cards
  A decides in   ${(us.reduce((q, x) => q + x, 0) / us.length / 1000).toFixed(2)} ms mean, ${(us[Math.floor(us.length * 0.99)]! / 1000).toFixed(2)} ms p99, ${(us[us.length - 1]! / 1000).toFixed(1)} ms max
  log            ${(sum((t) => t.actions) / games).toFixed(0)} actions, ${(sum((t) => t.events) / games).toFixed(0)} events per game
  stuck          ${sum((t) => t.stuck)}
  refused moves  ${refused}${samples.map((x) => `\n    ${x}`).join('')}`);
}
