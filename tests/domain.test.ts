import { describe, expect, it } from 'vitest';
import { applyPatch, derive, formatDuration, isStale, STALE_AFTER_MS } from '../src/domain/state';
import { samplesToCsv } from '../src/storage/csv';
import { buildReport, maskId, maskName } from '../src/diagnostics/report';

describe('derived values', () => {
  it('computes nothing when the BMS reported nothing', () => {
    expect(derive({}, 0)).toEqual({});
  });

  it('derives power, activity and cell spread, labelled as derived', () => {
    const s = applyPatch({}, { voltage: 50, current: -10, cellVoltages: [3.9, 3.8, 3.85] }, 1000);
    const d = derive(s, 1000);
    expect(d.power?.value).toBe(-500);
    expect(d.power?.provenance).toBe('derived');
    expect(d.activity?.value).toBe('discharging');
    expect(d.cellDelta?.value).toBeCloseTo(0.1);
  });

  it('marks runtime as estimated and only when inputs exist', () => {
    const s = applyPatch({}, { current: -10, remainingAh: 15 }, 1);
    expect(derive(s, 1).timeRemainingH).toMatchObject({ value: 1.5, provenance: 'estimated' });
    expect(derive(applyPatch({}, { current: -10 }, 1), 1).timeRemainingH).toBeUndefined();
  });

  it('reports idle near zero current and no runtime', () => {
    const d = derive(applyPatch({}, { current: 0.01, remainingAh: 10 }, 1), 1);
    expect(d.activity?.value).toBe('idle');
    expect(d.timeRemainingH).toBeUndefined();
  });

  it('ignores zero-volt cell readings for min/max', () => {
    const d = derive(applyPatch({}, { cellVoltages: [0, 3.7, 3.8] }, 1), 1);
    expect(d.cellMin?.value).toBe(3.7);
  });
});

describe('staleness and formatting', () => {
  it('flags old readings as stale', () => {
    const r = { value: 1, provenance: 'bms' as const, at: 0 };
    expect(isStale(r, STALE_AFTER_MS - 1)).toBe(false);
    expect(isStale(r, STALE_AFTER_MS + 1)).toBe(true);
    expect(isStale(undefined, 99999)).toBe(false);
  });
  it('formats durations', () => {
    expect(formatDuration(1.5)).toBe('1 h 30 min');
    expect(formatDuration(0.2)).toBe('12 min');
    expect(formatDuration(NaN)).toBe('—');
  });
});

describe('CSV export', () => {
  it('leaves unreported values empty, never zero', () => {
    const csv = samplesToCsv([{ ts: 0, soc: 50, voltage: 48.123456 }]);
    const [head, row] = csv.trim().split('\n');
    expect(head.split(',')).toHaveLength(9);
    expect(row).toBe('1970-01-01T00:00:00.000Z,50,48.1235,,,,,,');
  });
});

describe('diagnostic report privacy', () => {
  it('masks ids and names by default', () => {
    expect(maskId('AA:BB:CC:DD:EE:FF')).toBe('**:**:**:**:**:FF');
    expect(maskName('Goin-A4F2')).toBe('Goin-####');
    const json = buildReport({
      transportLabel: 'x',
      device: { id: 'AA:BB:CC:DD:EE:FF', name: 'Goin-1234', services: [] },
      decodeErrors: [],
      frames: [{ t: 1, dir: 'rx', hex: 'dd 03' }],
      includeIdentifiers: false,
      includeFrames: true,
      appVersion: '0',
    });
    expect(json).not.toContain('AA:BB:CC:DD:EE');
    expect(json).not.toContain('1234');
    expect(json).toContain('dd 03');
  });

  it('can omit raw frames', () => {
    const json = buildReport({ transportLabel: 'x', decodeErrors: [], frames: [{ t: 1, dir: 'rx', hex: 'aa' }], includeIdentifiers: false, includeFrames: false, appVersion: '0' });
    expect(json).not.toContain('"aa"');
  });
});

import { friendlyError } from '../src/session/session';
describe('friendly errors', () => {
  it('explains Chrome\'s globally-disabled Web Bluetooth', () => {
    const m = friendlyError('NotFoundError: Web Bluetooth API globally disabled.');
    expect(m).toContain('chrome://settings/content/bluetoothDevices');
  });
});
