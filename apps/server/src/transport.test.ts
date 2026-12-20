import { describe, expect, it } from 'vitest';
import { MAX_FRAME, describeDevice, parseFrame } from './transport';

describe('parseFrame', () => {
  it('parses JSON text frames', () => {
    expect(parseFrame('{"t":"ping"}')).toEqual({ t: 'ping' });
    expect(parseFrame(new TextEncoder().encode('{"t":"ping"}').buffer as ArrayBuffer)).toBeUndefined();
  });
  it('rejects bad JSON, binary and oversize frames', () => {
    expect(parseFrame('{bad')).toBeUndefined();
    expect(parseFrame(new Uint8Array([1, 2]))).toBeUndefined();
    expect(parseFrame('"' + 'x'.repeat(MAX_FRAME) + '"')).toBeUndefined();
  });
});

describe('describeDevice', () => {
  it('labels OS and browser', () => {
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')).toBe('iPhone · Safari');
    expect(describeDevice('')).toBe('Bilinmeyen cihaz');
  });
});
