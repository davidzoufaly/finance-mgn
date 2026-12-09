import { describe, expect, it } from 'vitest';
import { athLevel } from './ath.ts';

describe('athLevel', () => {
  it('points up near the high', () => {
    expect(athLevel(0)).toEqual({ dir: 'up', n: 3 });
    expect(athLevel(-0.0304)).toEqual({ dir: 'up', n: 3 }); // shows −3,0 %
    expect(athLevel(-0.031)).toEqual({ dir: 'up', n: 2 });
    expect(athLevel(-0.05)).toEqual({ dir: 'up', n: 2 });
    expect(athLevel(-0.1)).toEqual({ dir: 'up', n: 1 });
  });
  it('shows nothing in between', () => {
    expect(athLevel(-0.101)).toBeUndefined();
    expect(athLevel(-0.199)).toBeUndefined();
  });
  it('points down deep under the high', () => {
    expect(athLevel(-0.2)).toEqual({ dir: 'down', n: 1 });
    expect(athLevel(-0.3)).toEqual({ dir: 'down', n: 2 });
    expect(athLevel(-0.738)).toEqual({ dir: 'down', n: 3 });
  });
});
