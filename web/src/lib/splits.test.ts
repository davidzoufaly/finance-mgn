import { describe, expect, it } from 'vitest';
import type { Trade } from '../../shared/types.ts';
import { adjustForSplits } from './splits';

const t = (source: Trade['source'], date: string, quantity: number, price: number): Trade => ({
  id: 1,
  source,
  broker: 'fio',
  symbol: 'NVDA',
  date,
  side: 'buy',
  quantity,
  price,
  currency: 'USD',
  fee: 7.95,
  feeCurrency: 'USD',
  feeEstimated: false,
});
const splits = {
  NVDA: [
    ['2021-07-20', 4],
    ['2024-06-10', 10],
  ] as [string, number][],
};

describe('adjustForSplits', () => {
  it('a raw trade before splits gets today’s share count and price', () => {
    const [a] = adjustForSplits([t('fio-csv', '2021-12-15', 5, 285)], splits);
    expect(a).toMatchObject({ quantity: 50, price: 28.5, fee: 7.95 });
  });
  it('trades on or after a split day are already in new shares', () => {
    const [a, b] = adjustForSplits([t('fio-csv', '2024-06-10', 9, 120), t('t212', '2021-07-19', 1, 400)], splits);
    expect(a).toMatchObject({ quantity: 9, price: 120 });
    expect(b).toMatchObject({ quantity: 40, price: 10 });
  });
  it('the Yahoo export is already adjusted: left as it is', () => {
    const [a] = adjustForSplits([t('yahoo-csv', '2021-12-15', 50, 28.5)], splits);
    expect(a).toMatchObject({ quantity: 50, price: 28.5 });
  });
});
