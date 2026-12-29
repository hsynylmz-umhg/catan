// Bots (classic mode): pure functions from what one seat may see to its move. Never import game state or the engine's
// state machine here; `bot.test.ts` checks it.
export { type BotMemory, newMemory, observe } from './memory';
export { type DecideOptions, type Decision, type Goal, type Why, decide, duty, safeMove } from './decide';
export { V0, type Weights } from './weights.v0';
