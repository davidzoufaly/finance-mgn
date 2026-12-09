import { describe, expect, it } from 'vitest';
import { fczk, fmoney, fpct, fqty, showsZero, signed } from './format.ts';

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

describe('fqty', () => {
  it.each([
    [13.7288, '13,7'],
    [22, '22'],
    [0.1248, '0,1'],
    [0.0312, '0,031'],
    [0, '0'],
  ])('formats %d shares as %s', (n, out) => expect(fqty(n)).toBe(out));
});
