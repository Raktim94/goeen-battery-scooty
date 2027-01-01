import type { Sample } from '../storage/db';
import { esc } from './dom';
import { fmt } from './format';

export interface HistoryState {
  rangeH: number;
  samples: Sample[];
  loaded: boolean;
}

interface Metric {
  key: keyof Sample;
  title: string;
  unit: string;
  digits: number;
  help: string;
}

const METRICS: Metric[] = [
  { key: 'soc', title: 'Charge left', unit: '%', digits: 0, help: 'How full the battery was over time.' },
  { key: 'voltage', title: 'Pack voltage', unit: 'V', digits: 2, help: 'Drops under load and rises while charging.' },
  { key: 'current', title: 'Current', unit: 'A', digits: 1, help: 'Below zero = powering the scooter, above zero = charging.' },
  { key: 'cellDelta', title: 'Cell difference', unit: 'V', digits: 3, help: 'Gap between the highest and lowest cell.' },
  { key: 'tempMax', title: 'Hottest sensor', unit: '°C', digits: 1, help: 'Highest temperature the battery reported.' },
];

function chart(samples: Sample[], m: Metric, from: number, to: number): string {
  const pts = samples.filter((s) => typeof s[m.key] === 'number') as (Sample & Record<string, number>)[];
  if (pts.length < 2) {
    return `<section class="card"><div class="card-head"><h2>${m.title}</h2></div><p class="empty">Not enough readings of this value in the selected period.</p></section>`;
  }
  const W = 600;
  const H = 160;
  const vals = pts.map((p) => p[m.key as string]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const x = (t: number) => ((t - from) / (to - from)) * W;
  const y = (v: number) => H - 8 - ((v - lo) / (hi - lo)) * (H - 16);
  // break the line where readings are more than 5 minutes apart: no invented bridge over gaps
  let d = '';
  pts.forEach((p, i) => {
    const gap = i > 0 && p.ts - pts[i - 1].ts > 300_000;
    d += `${i === 0 || gap ? 'M' : 'L'}${x(p.ts).toFixed(1)} ${y(p[m.key as string]).toFixed(1)} `;
  });
  const last = vals[vals.length - 1];
  return `<section class="card"><div class="card-head"><h2>${m.title}</h2><span class="num-sm">${fmt(last, m.digits)} ${m.unit}</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(m.title)} over time, from ${fmt(lo, m.digits)} to ${fmt(hi, m.digits)} ${m.unit}" preserveAspectRatio="none">
      <line x1="0" x2="${W}" y1="${H - 8}" y2="${H - 8}" class="grid"/><line x1="0" x2="${W}" y1="8" y2="8" class="grid"/>
      <path d="${d}" class="line" vector-effect="non-scaling-stroke"/></svg>
    <div class="axis row"><span>${fmt(lo, m.digits)} ${m.unit}</span><span>${fmt(hi, m.digits)} ${m.unit}</span></div>
    <p class="help">${m.help}</p></section>`;
}

const RANGES: [number, string][] = [[1, '1 hour'], [24, '24 hours'], [168, '7 days'], [720, '30 days']];

export function historyView(h: HistoryState, now: number, keep: boolean): string {
  const from = now - h.rangeH * 3_600_000;
  const head = `<div class="toolbar wide">
    <div class="seg" role="group" aria-label="Time range">${RANGES.map(([v, l]) => `<button class="${v === h.rangeH ? 'on' : ''}" data-act="range" data-h="${v}" aria-pressed="${v === h.rangeH}">${l}</button>`).join('')}</div>
    <button class="btn" data-act="export-csv" ${h.samples.length ? '' : 'disabled'}>Export CSV</button>
    <button class="btn danger" data-act="delete-history" ${h.samples.length ? '' : 'disabled'}>Delete history</button></div>`;
  if (!h.loaded) return `<div class="dash">${head}<p class="skeleton-line wide"></p></div>`;
  if (!h.samples.length) {
    return `<div class="dash">${head}<section class="card wide"><div class="card-head"><h2>No history yet</h2></div>
      <p class="empty">${keep ? 'History is recorded while your scooter is connected. Connect it from Discover and readings will appear here.' : 'History recording is switched off in Settings.'}</p>
      <p class="help">Demo data is never saved.</p></section></div>`;
  }
  return `<div class="dash">${head}${METRICS.map((m) => chart(h.samples, m, from, now)).join('')}
    <p class="fine wide">${h.samples.length} readings stored on this device only.</p></div>`;
}
