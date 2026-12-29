export interface Viewport {
  width: number;
  portrait: boolean;
}

/**
 * The board's orientation. Only a new width (rotation, window resize) may change it: the dock growing or shrinking
 * (trade offers, dice entry, keyboard) changes the height alone and must not count as a rotation.
 */
export function nextViewport(prev: Viewport | null, width: number, height: number): Viewport {
  return prev && prev.width === width ? prev : { width, portrait: width < height };
}
