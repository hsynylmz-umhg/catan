// Muhafızlar (Wardens): setup rules that differ from classic. A leaf module (types only), so rules.ts can use it
// without pulling in the knights roll/pending graph.
import { type GameConfig, variantOf } from '../../types';

/**
 * What a round-2 setup keep brings: resources per adjacent productive hex and setup roads after it.
 * Knights: the official setup (a city, 1 per hex, one road). Quick start (other variants): 2 per hex, two roads.
 */
export function setupKeep(config: Pick<GameConfig, 'variant'>): { per: number; roads: number } {
  return variantOf(config) === 'knights' ? { per: 1, roads: 1 } : { per: 2, roads: 2 };
}

/** Round 2 of setup places a keep: knights always, other variants with quick start. */
export function roundTwoKeep(config: Pick<GameConfig, 'variant' | 'quickStart'>): boolean {
  return variantOf(config) === 'knights' || config.quickStart === true;
}
