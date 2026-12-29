// Every number the bot's judgement rests on. A changed set is a new version: copy the file, do not edit a released one.
import type { Resource } from '../types';

export interface Weights {
  version: string;
  // ----- placing (setup) -----
  /** Worth of one pip (1/36 per roll) of each resource. */
  pip: Record<Resource, number>;
  /** < 1: a second source of the same resource is worth less than a new one. */
  variety: number;
  /** Any 3:1 harbour, and a 2:1 harbour per pip of its resource. */
  portAny: number;
  portOwn: number;
  /** Share of the best next spot counted into a spot. */
  expansion: number;
  /** What is left of a next spot that somebody will probably take first. */
  taken: number;
  // ----- race to the target, in rounds -----
  /** Points an extra card per round is worth when choosing what to aim for. */
  growth: number;
  /** Rounds added to every aim, so near and far ones compare sanely. */
  step: number;
  /** Production counted for a hex under the bandit. */
  blocked: number;
  /** Extra cost of a longest road plan (rivals answer it). */
  routeDoubt: number;
  /** Production counted for a spot a rival reaches equally fast. */
  contested: number;
  // ----- own turn, in rounds -----
  /** For every card put to use now rather than later; not for roads: they run out, and most lead nowhere. */
  tempo: number;
  /** Bonus of an unknown decree card beyond points and raiders. */
  card: number;
  /** Per card expected to be lost to a 7; `lead` / `trail` scale it when ahead / behind. */
  risk: number;
  lead: number;
  trail: number;
  /** Share of the bandit's worth counted when a raider is played. */
  raid: number;
  // ----- bandit -----
  /** Per card per round taken from any rival's production. */
  block: number;
  /** The same, for the rival closest to winning. */
  leader: number;
  /** Per round saved by the card probably stolen. */
  need: number;
  /** Per card per round lost by closing an own hex. */
  own: number;
  // ----- trade, in rounds -----
  /** Least own gain worth a trade. */
  tradeMin: number;
  /** Own gain must beat this share of the partner's gain (`tradeLead` times that for one ahead of us). */
  tradeShare: number;
  tradeLead: number;
  // ----- search -----
  depth: number;
  beam: number;
}

export const V0: Weights = {
  version: 'v0',
  pip: { timber: 1, stone: 1, grain: 1.1, fiber: 0.9, ore: 1.05 },
  variety: 0.75,
  portAny: 0.6,
  portOwn: 0.25,
  expansion: 0.12,
  taken: 0.3,
  growth: 0.6,
  step: 1,
  blocked: 0.5,
  routeDoubt: 1.3,
  contested: 0.5,
  tempo: 0.3,
  card: 0.7,
  risk: 0.5,
  lead: 1.3,
  trail: 0.7,
  raid: 0.5,
  block: 1,
  leader: 2,
  need: 1.5,
  own: 3,
  tradeMin: 0.2,
  tradeShare: 0.6,
  tradeLead: 1.6,
  depth: 3,
  beam: 4,
};
