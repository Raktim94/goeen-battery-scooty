import { isStale, type Provenance, type Reading } from '../domain/state';
import { esc } from './dom';

export const fmt = (n: number, digits = 1): string =>
  n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 2) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

const SOURCE_LABEL: Record<Provenance, { text: string; tip: string }> = {
  bms: { text: 'From battery', tip: 'Reported directly by the battery management system' },
  derived: { text: 'Calculated', tip: 'Calculated here from values the battery reported' },
  estimated: { text: 'Estimate', tip: 'A rough estimate; real results depend on how you ride' },
};

export function sourceTag(r: Reading<unknown> | undefined, simulated: boolean): string {
  if (!r) return '';
  const s = simulated ? { text: 'Simulated', tip: 'Demo data, not from a real battery' } : SOURCE_LABEL[r.provenance];
  return `<span class="tag tag-${simulated ? 'sim' : r.provenance}" title="${esc(s.tip)}">${s.text}</span>`;
}

export function staleTag(r: Reading<unknown> | undefined, now: number, simulated: boolean): string {
  if (!r || simulated || !isStale(r, now)) return '';
  return `<span class="tag tag-stale" title="No fresh reading for a few seconds">Old · ${ago(r.at, now)}</span>`;
}

export const NOT_REPORTED = '<span class="na">Not reported by this battery</span>';
