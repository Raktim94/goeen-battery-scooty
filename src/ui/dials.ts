import { esc } from './dom';
import { fmt } from './format';

/** 270° instrument dial. Arc animates via stroke-dasharray because `morph` keeps elements alive. */
export interface DialOpts {
  label: string;
  /** undefined = the value is not available: the dial shows a dashed empty track */
  value?: number;
  min: number;
  max: number;
  unit: string;
  digits?: number;
  /** zero sits at the top; the arc grows left (negative) or right (positive) */
  centered?: boolean;
  tone?: 'accent' | 'ok' | 'warn' | 'bad';
  /** small text under the number */
  sub?: string;
  /** right-hand tag markup (source / estimate chip) */
  tag?: string;
  /** shown instead of the number when value is undefined */
  missing?: string;
  size?: 'lg' | 'md';
}

const R = 84;
const CX = 110;
const CY = 110;
const START = 225; // degrees, clockwise from 12 o'clock: bottom-left, sweeping over the top
const SWEEP = 270;

const pt = (deg: number, r: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
};

function arcPath(): string {
  const [x0, y0] = pt(START, R);
  const [x1, y1] = pt(START + SWEEP, R);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 1 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
const ARC = arcPath();

function ticks(): string {
  let out = '';
  const n = 36;
  for (let i = 0; i <= n; i++) {
    const deg = START + (SWEEP * i) / n;
    const major = i % 6 === 0;
    const [x0, y0] = pt(deg, R + 9);
    const [x1, y1] = pt(deg, R + (major ? 17 : 13));
    out += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="${major ? 'tk major' : 'tk'}"/>`;
  }
  return out;
}
const TICKS = ticks();

export function dial(o: DialOpts): string {
  const has = o.value !== undefined && Number.isFinite(o.value);
  const span = o.max - o.min;
  const clamp = (v: number) => Math.min(o.max, Math.max(o.min, v));
  const pct = has ? ((clamp(o.value!) - o.min) / span) * 100 : 0;
  let dash: string;
  let offset = 0;
  if (o.centered) {
    const zero = ((0 - o.min) / span) * 100;
    offset = -Math.min(zero, pct);
    dash = `${Math.max(0.01, Math.abs(pct - zero)).toFixed(2)} 300`;
  } else {
    dash = `${Math.max(0.01, pct).toFixed(2)} 300`;
  }
  const tone = o.tone ?? 'accent';
  const [kx, ky] = pt(START + (SWEEP * (has ? pct : 0)) / 100, R);
  const read = has
    ? `<span class="d-num">${fmt(o.value!, o.digits ?? 0)}</span><span class="d-unit">${esc(o.unit)}</span>`
    : `<span class="d-na">${esc(o.missing ?? 'Not reported')}</span>`;
  return `<figure class="dial dial-${o.size ?? 'md'} tone-${tone} ${has ? '' : 'dial-off'}" role="img" aria-label="${esc(o.label)}: ${has ? `${fmt(o.value!, o.digits ?? 0)} ${esc(o.unit)}` : esc(o.missing ?? 'not reported')}">
    <figcaption><span>${esc(o.label)}</span>${o.tag ?? ''}</figcaption>
    <div class="d-stage">
      <svg viewBox="0 0 220 200" aria-hidden="true">
        ${TICKS}
        <path d="${ARC}" class="d-track" pathLength="100"/>
        <path d="${ARC}" class="d-fill" pathLength="100" stroke-dasharray="${dash}" stroke-dashoffset="${offset.toFixed(2)}" ${has ? '' : 'opacity="0"'}/>
        ${has ? `<circle cx="${kx.toFixed(1)}" cy="${ky.toFixed(1)}" r="6" class="d-knob"/>` : ''}
      </svg>
      <div class="d-read">${read}</div>
      <div class="d-ends"><span>${fmt(o.min, 0)}</span><span>${fmt(o.max, 0)}</span></div>
    </div>
    ${o.sub ? `<p class="d-sub">${esc(o.sub)}</p>` : '<p class="d-sub">&nbsp;</p>'}
  </figure>`;
}

/** Small filled ring, used for battery health. */
export function ring(label: string, value: number | undefined, tag: string, sub: string): string {
  const has = value !== undefined;
  const pct = has ? Math.min(100, Math.max(0, value!)) : 0;
  const c = 2 * Math.PI * 42;
  const tone = !has ? 'accent' : pct >= 80 ? 'ok' : pct >= 60 ? 'warn' : 'bad';
  return `<figure class="dial dial-md ring tone-${tone} ${has ? '' : 'dial-off'}" role="img" aria-label="${esc(label)}: ${has ? Math.round(pct) + ' percent' : 'not available'}">
    <figcaption><span>${esc(label)}</span>${tag}</figcaption>
    <div class="d-stage d-stage-ring">
      <svg viewBox="0 0 110 110" aria-hidden="true"><circle cx="55" cy="55" r="42" class="d-track"/><circle cx="55" cy="55" r="42" class="d-fill" stroke-dasharray="${((pct / 100) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 55 55)"/></svg>
      <div class="d-read">${has ? `<span class="d-num">${Math.round(pct)}</span><span class="d-unit">%</span>` : '<span class="d-na">Not available</span>'}</div>
    </div>
    <p class="d-sub">${esc(sub)}</p></figure>`;
}

/** Live line graph of recent real readings. Gaps are not bridged. */
export function spark(title: string, unit: string, digits: number, pts: { t: number; v: number | undefined }[]): string {
  const data = pts.filter((p) => p.v !== undefined) as { t: number; v: number }[];
  if (data.length < 2) {
    return `<div class="spark"><div class="label">${esc(title)}</div><p class="empty">Collecting readings…</p></div>`;
  }
  const W = 300;
  const H = 70;
  const t0 = data[0].t;
  const t1 = data[data.length - 1].t;
  let lo = Math.min(...data.map((d) => d.v));
  let hi = Math.max(...data.map((d) => d.v));
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W;
  const y = (v: number) => H - 6 - ((v - lo) / (hi - lo)) * (H - 12);
  let d = '';
  let area = '';
  data.forEach((p, i) => {
    const gap = i > 0 && p.t - data[i - 1].t > 15_000;
    d += `${i === 0 || gap ? 'M' : 'L'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)} `;
  });
  area = `${d} L${x(t1).toFixed(1)} ${H} L0 ${H} Z`;
  const last = data[data.length - 1].v;
  return `<div class="spark"><div class="spark-head"><span class="label">${esc(title)}</span><span class="num-sm">${fmt(last, digits)} ${esc(unit)}</span></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}, last ${Math.round((t1 - t0) / 1000)} seconds, from ${fmt(lo, digits)} to ${fmt(hi, digits)} ${esc(unit)}"><path d="${area}" class="s-area"/><path d="${d}" class="s-line" vector-effect="non-scaling-stroke"/></svg>
    <div class="axis row"><span>${fmt(lo, digits)}</span><span>${fmt(hi, digits)} ${esc(unit)}</span></div></div>`;
}
