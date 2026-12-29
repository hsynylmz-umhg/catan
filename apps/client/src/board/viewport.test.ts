import { describe, expect, it } from 'vitest';
import { nextViewport } from './viewport';

describe('nextViewport', () => {
  it('keeps the orientation when only the height changes (trade panel, dice entry, keyboard)', () => {
    const phone = nextViewport(null, 375, 462);
    expect(phone.portrait).toBe(true);
    const offerOpen = nextViewport(phone, 375, 341);
    expect(offerOpen).toBe(phone);
    expect(nextViewport(offerOpen, 375, 462)).toBe(phone);
  });
  it('follows a real rotation or window resize', () => {
    const phone = nextViewport(null, 375, 462);
    const turned = nextViewport(phone, 812, 180);
    expect(turned.portrait).toBe(false);
    expect(nextViewport(turned, 375, 462).portrait).toBe(true);
  });
});
