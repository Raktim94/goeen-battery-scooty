import type { Sample } from './db';

const COLUMNS: { key: keyof Sample; header: string }[] = [
  { key: 'ts', header: 'time_iso' },
  { key: 'soc', header: 'charge_percent' },
  { key: 'voltage', header: 'pack_voltage_v' },
  { key: 'current', header: 'current_a_positive_is_charging' },
  { key: 'power', header: 'power_w' },
  { key: 'cellMin', header: 'lowest_cell_v' },
  { key: 'cellMax', header: 'highest_cell_v' },
  { key: 'cellDelta', header: 'cell_difference_v' },
  { key: 'tempMax', header: 'hottest_sensor_c' },
];

/** Empty cell = the BMS did not report that value. Never a zero. */
export function samplesToCsv(samples: Sample[]): string {
  const lines = [COLUMNS.map((c) => c.header).join(',')];
  for (const s of samples) {
    lines.push(
      COLUMNS.map((c) => {
        const v = s[c.key];
        if (v === undefined || v === null) return '';
        if (c.key === 'ts') return new Date(v).toISOString();
        return Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000);
      }).join(','),
    );
  }
  return lines.join('\n') + '\n';
}
