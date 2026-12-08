import { describe, expect, it } from 'vitest';
import type { SymbolProfile } from '../../shared/types.ts';
import { exposure, parseProfile, regionOf, sectorsOf } from './profiles';

const stock = (sector: string, country: string, name = 'X'): SymbolProfile => ({ name, kind: 'stock', sector, country });
const fund = (name: string, sectors?: Record<string, number>): SymbolProfile => ({ name, kind: 'fund', sectors });

describe('parseProfile', () => {
  it('a stock: its sector and country', () => {
    expect(
      parseProfile({
        quoteSummary: {
          result: [
            {
              assetProfile: { country: 'United States', sector: 'Technology', industry: 'Semiconductors' },
              quoteType: { quoteType: 'EQUITY', longName: 'Advanced Micro Devices, Inc.' },
            },
          ],
        },
      }),
    ).toEqual({ name: 'Advanced Micro Devices, Inc.', kind: 'stock', sector: 'Technology', country: 'United States' });
  });
  it('a fund: its sector weights', () => {
    expect(
      parseProfile({
        quoteSummary: {
          result: [
            {
              quoteType: { quoteType: 'ETF', longName: 'Vanguard S&P 500 UCITS ETF' },
              topHoldings: { sectorWeightings: [{ technology: { raw: 0.3 } }, { healthcare: { raw: 0.1 } }] },
            },
          ],
        },
      }),
    ).toEqual({ name: 'Vanguard S&P 500 UCITS ETF', kind: 'fund', sectors: { technology: 0.3, healthcare: 0.1 } });
  });
  it('nothing usable', () => {
    expect(parseProfile({ quoteSummary: { result: null } })).toBeNull();
  });
});

describe('sectorsOf', () => {
  it('a stock is all in its sector, in Czech', () => {
    expect(sectorsOf(stock('Technology', 'United States'))).toEqual([{ label: 'Technologie', weight: 1 }]);
  });
  it('a fund is split by its weights, scaled to the whole', () => {
    const parts = sectorsOf(fund('S&P 500', { technology: 0.3, healthcare: 0.1 }));
    expect(parts.map((p) => p.label)).toEqual(['Technologie', 'Zdravotnictví']);
    expect(parts[0]!.weight).toBeCloseTo(0.75);
    expect(parts[1]!.weight).toBeCloseTo(0.25);
  });
  it('gold, bitcoin and the unknown', () => {
    expect(sectorsOf(fund('iShares Physical Gold ETC'))).toEqual([{ label: 'Zlato', weight: 1 }]);
    expect(sectorsOf(fund('21Shares Bitcoin Core ETP'))).toEqual([{ label: 'Krypto', weight: 1 }]);
    expect(sectorsOf(undefined)).toEqual([{ label: 'Nezařazeno', weight: 1 }]);
    // Yahoo lists some ETCs as plain shares without a sector
    expect(sectorsOf({ name: 'iShares Physical Gold ETC', kind: 'stock' })).toEqual([{ label: 'Zlato', weight: 1 }]);
    expect(regionOf({ name: '21Shares Bitcoin Core ETP', kind: 'stock' })).toBe('Ostatní');
  });
});

describe('regionOf', () => {
  it('a stock by its country', () => {
    expect(regionOf(stock('Technology', 'United States'))).toBe('USA');
    expect(regionOf(stock('Utilities', 'Czech Republic'))).toBe('Česko');
    expect(regionOf(stock('Consumer Cyclical', 'Germany'))).toBe('Evropa');
    expect(regionOf(stock('Technology', 'Japan'))).toBe('Asie');
    expect(regionOf(stock('Technology', 'Brazil'))).toBe('Ostatní');
  });
  it('a fund by its name', () => {
    expect(regionOf(fund('Vanguard S&P 500 UCITS ETF'))).toBe('USA');
    expect(regionOf(fund('Vanguard FTSE All-World UCITS ETF'))).toBe('Svět');
    expect(regionOf(fund('Vanguard FTSE Developed Europe UCITS ETF'))).toBe('Evropa');
    expect(regionOf(fund('iShares Physical Gold ETC'))).toBe('Ostatní');
    expect(regionOf(undefined)).toBe('Nezařazeno');
  });
});

describe('exposure', () => {
  it('sums the positions (and their parts) per bucket, biggest first, with the day change', () => {
    const profiles = {
      AMD: stock('Technology', 'United States'),
      CEZ: stock('Utilities', 'Czech Republic'),
      VUSA: fund('Vanguard S&P 500 UCITS ETF', { technology: 0.5, utilities: 0.5 }),
    };
    const positions = [
      { symbol: 'AMD', value: 100, dayGain: 10 },
      { symbol: 'CEZ', value: 50, dayGain: -5 },
      { symbol: 'VUSA', value: 100, dayGain: 0 },
    ];
    expect(exposure(positions, profiles, 'sector')).toEqual([
      { label: 'Technologie', value: 150, dayGain: 10, symbols: ['AMD', 'VUSA'] },
      { label: 'Veřejné služby', value: 100, dayGain: -5, symbols: ['CEZ', 'VUSA'] },
    ]);
    expect(exposure(positions, profiles, 'region')).toEqual([
      { label: 'USA', value: 200, dayGain: 10, symbols: ['AMD', 'VUSA'] },
      { label: 'Česko', value: 50, dayGain: -5, symbols: ['CEZ'] },
    ]);
  });
});
