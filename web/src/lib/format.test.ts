import { describe, expect, it } from 'vitest';
import { fczk, fmoney, fpct, showsZero, signed } from './format.ts';

describe('signed', () => {
  it('a "+" before a positive number', () => {
    expect(signed(fczk(12), 12)).toBe(`+${fczk(12)}`);
    expect(signed(fczk(-12), -12)).toBe(fczk(-12));
  });
  it('no sign on a number that rounds to zero as shown', () => {
    expect(signed(fczk(0.3), 0.3)).toBe(fczk(0));
    expect(signed(fczk(-0.3), -0.3)).toBe(fczk(0));
    expect(signed(fpct(-0.0002), -0.0002)).toBe(fpct(0));
    expect(signed(fmoney(0.001, 'USD'), 0.001)).toBe(fmoney(0, 'USD'));
  });
  it('showsZero', () => {
    expect(showsZero(fczk(-0.4))).toBe(true);
    expect(showsZero(fpct(0.0004))).toBe(true);
    expect(showsZero(fczk(1))).toBe(false);
    expect(showsZero(fpct(0.001))).toBe(false);
  });
});
