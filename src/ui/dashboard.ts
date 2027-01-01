import { formatDuration, type Profile, type Reading } from '../domain/state';
import type { SessionSnapshot } from '../session/session';
import { dial, ring, spark } from './dials';
import { esc } from './dom';
import { ago, fmt, NOT_REPORTED, sourceTag, staleTag } from './format';

interface Ctx {
  profile: Profile;
  s: SessionSnapshot;
  now: number;
  sim: boolean;
}

function stat(c: Ctx, label: string, r: Reading | undefined, unit: string, digits: number, help: string, big = false): string {
  const val = r
    ? `<span class="num ${big ? 'num-lg' : ''}">${fmt(r.value, digits)}</span><span class="unit">${unit}</span>`
    : NOT_REPORTED;
  return `<div class="stat ${r ? '' : 'stat-off'}">
    <div class="stat-head"><span class="label">${esc(label)}</span>${sourceTag(r, c.sim)}${staleTag(r, c.now, c.sim)}</div>
    <div class="stat-val">${val}</div>
    <p class="help">${esc(help)}</p>
  </div>`;
}

function activityText(a: string | undefined): string {
  return a === 'charging' ? 'Charging' : a === 'discharging' ? 'In use' : a === 'idle' ? 'Resting' : 'Status unknown';
}

function instruments(c: Ctx): string {
  const { bms, derived } = c.s;
  const soc = bms.soc;
  const act = derived.activity?.value;
  const power = derived.power;
  const tempTag = sourceTag(derived.tempMax, c.sim);
  const tempProtect = bms.protections?.value.some((f) => f.active && /hot|cold|temp/i.test(f.label));

  const fullWh = bms.fullAh && bms.voltage ? bms.fullAh.value * bms.voltage.value : undefined;
  const eff = c.profile.efficiencyWhPerKm;
  const rangeMax = fullWh && eff ? Math.ceil(fullWh / eff / 10) * 10 : 100;
  const range = dial({
    label: 'Range left',
    value: derived.rangeKm?.value,
    min: 0,
    max: Math.max(10, rangeMax),
    unit: 'km',
    digits: 0,
    tag: sourceTag(derived.rangeKm, c.sim),
    missing: eff ? 'Waiting for charge data' : 'Set your Wh per km',
    sub: derived.rangeKm ? `Estimate at ${fmt(eff!, 0)} Wh per km. Real range depends on speed, load and hills.` : eff ? 'Needs voltage and charge level from the battery.' : 'A battery cannot know your riding. Enter a typical figure in Settings.',
  });
  const scale = power ? Math.max(1500, Math.ceil(Math.abs(power.value) / 500) * 500) : 1500;
  const healthVal = bms.soh?.value ?? derived.healthEst?.value;
  const healthTag = bms.soh ? sourceTag(bms.soh, c.sim) : sourceTag(derived.healthEst, c.sim);
  const healthSub = bms.soh
    ? 'Capacity compared with a new battery.'
    : derived.healthEst
      ? 'Full capacity now compared with the new-battery figure you entered.'
      : 'The battery does not report wear. Enter its new capacity in Settings for an estimate.';

  const eta = derived.timeRemainingH;
  const etaLabel = act === 'charging' ? 'Time to full' : 'Time to empty';
  const wh = derived.energyLeftWh;
  return `<section class="instruments wide" aria-label="Instruments">
    ${dial({
      label: 'Charge left',
      value: soc?.value,
      min: 0,
      max: 100,
      unit: '%',
      digits: 0,
      size: 'lg',
      tone: soc && soc.value <= 20 ? 'bad' : 'accent',
      tag: sourceTag(soc, c.sim) + staleTag(soc, c.now, c.sim),
      sub: wh ? `About ${fmt(wh.value, 0)} Wh stored` : undefined,
    })}
    ${range}
    ${dial({
      label: 'Power',
      value: power?.value,
      min: -scale,
      max: scale,
      unit: 'W',
      digits: 0,
      centered: true,
      tone: act === 'charging' ? 'ok' : 'accent',
      tag: sourceTag(power, c.sim),
      sub: power ? (power.value < -5 ? 'Left: the battery is powering the scooter.' : power.value > 5 ? 'Right: the charger is filling the battery.' : 'Almost nothing flowing.') : undefined,
    })}
    ${dial({
      label: 'Battery temperature',
      value: derived.tempMax?.value,
      min: -10,
      max: 70,
      unit: '°C',
      digits: 1,
      tone: tempProtect ? 'bad' : 'accent',
      tag: tempTag + staleTag(bms.temps, c.now, c.sim),
      missing: 'No temperature sensor reported',
      sub: derived.tempMax ? `Hottest of ${bms.temps?.value.length} sensor${bms.temps!.value.length > 1 ? 's' : ''}. The battery decides its own safe limits.` : undefined,
    })}
    ${ring('Battery health', healthVal, healthTag, healthSub)}
    <figure class="dial dial-md status" aria-label="Charging status">
      <figcaption><span>Status</span></figcaption>
      <div class="status-body">
        <span class="pill pill-${act ?? 'unknown'}"><i></i>${activityText(act)}</span>
        <div class="status-big">${eta ? formatDuration(eta.value) : '—'}</div>
        <div class="label">${etaLabel} ${sourceTag(eta, c.sim)}</div>
        <dl class="mini">
          <div><dt>Voltage</dt><dd>${bms.voltage ? `${fmt(bms.voltage.value, 2)} V` : 'n/a'}</dd></div>
          <div><dt>Current</dt><dd>${bms.current ? `${fmt(bms.current.value, 2)} A` : 'n/a'}</dd></div>
          <div><dt>Charge cycles</dt><dd>${bms.cycles ? fmt(bms.cycles.value, 0) : 'n/a'}</dd></div>
          <div><dt>Distance ridden</dt><dd title="Distance comes from the scooter's controller, not the battery">Not available</dd></div>
        </dl>
      </div>
    </figure>
  </section>`;
}

function trends(c: Ctx): string {
  const t = c.s.trend;
  return `<section class="card wide" aria-label="Live graphs"><div class="card-head"><h2>Live graphs</h2><p class="help">The last two minutes of real readings from the battery. Gaps are left as gaps.</p></div>
    <div class="sparks">${spark('Power (W)', 'W', 0, t.map((p) => ({ t: p.t, v: p.power })))}${spark('Pack voltage (V)', 'V', 2, t.map((p) => ({ t: p.t, v: p.voltage })))}${spark('Charge left (%)', '%', 0, t.map((p) => ({ t: p.t, v: p.soc })))}${spark('Hottest sensor (°C)', '°C', 1, t.map((p) => ({ t: p.t, v: p.temp })))}</div></section>`;
}

function cellBank(c: Ctx): string {
  const cells = c.s.bms.cellVoltages;
  const d = c.s.derived;
  if (!cells || cells.value.length === 0) {
    return `<section class="card wide" aria-label="Cell voltages"><div class="card-head"><h2>Cells</h2></div>
      <p class="empty">This battery has not reported individual cell voltages.</p></section>`;
  }
  const vals = cells.value;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max(0.01, (hi - lo) * 0.6);
  const axisLo = lo - pad;
  const axisHi = hi + pad;
  const span = axisHi - axisLo;
  const bars = vals
    .map((v, i) => {
      const h = Math.max(4, ((v - axisLo) / span) * 100);
      const cls = v === lo && hi !== lo ? 'lo' : v === hi && hi !== lo ? 'hi' : '';
      const bal = c.s.bms.balancing?.value.includes(i + 1) ? ' bal' : '';
      return `<li class="cell ${cls}${bal}" title="Cell ${i + 1}: ${fmt(v, 3)} V"><span class="bar" style="height:${h.toFixed(1)}%"></span><span class="cv">${fmt(v, 3)}</span><span class="cn">${i + 1}</span></li>`;
    })
    .join('');
  return `<section class="card wide" aria-label="Cell voltages">
    <div class="card-head"><h2>Cells ${sourceTag(cells, c.sim)}${staleTag(cells, c.now, c.sim)}</h2>
      <p class="help">Each column is one cell inside the battery. Uneven columns mean the cells are out of balance.</p></div>
    <ol class="bank" style="--n:${vals.length}">${bars}</ol>
    <p class="axis">Zoomed view: bottom ${fmt(axisLo, 3)} V, top ${fmt(axisHi, 3)} V</p>
    <div class="trio">
      <div><span class="label">Lowest cell</span><span class="num">${d.cellMin ? fmt(d.cellMin.value, 3) : '—'}</span><span class="unit">V</span></div>
      <div><span class="label">Highest cell</span><span class="num">${d.cellMax ? fmt(d.cellMax.value, 3) : '—'}</span><span class="unit">V</span></div>
      <div><span class="label">Difference ${sourceTag(d.cellDelta, c.sim)}</span><span class="num">${d.cellDelta ? fmt(d.cellDelta.value * 1000, 0) : '—'}</span><span class="unit">mV</span></div>
    </div>
  </section>`;
}

function temps(c: Ctx): string {
  const t = c.s.bms.temps;
  const body =
    t && t.value.length
      ? `<ul class="temps">${t.value
          .map((s) => {
            const pct = Math.min(100, Math.max(0, ((s.celsius + 10) / 80) * 100));
            return `<li><span class="label">${esc(s.label)}</span><span class="num">${fmt(s.celsius, 1)}</span><span class="unit">°C</span><span class="track"><span style="width:${pct.toFixed(0)}%"></span></span></li>`;
          })
          .join('')}</ul><p class="axis">Scale −10 °C to 70 °C. Limits are decided by the battery itself.</p>`
      : `<p class="empty">No temperature sensors reported.</p>`;
  return `<section class="card" aria-label="Temperatures"><div class="card-head"><h2>Temperature ${sourceTag(t, c.sim)}${staleTag(t, c.now, c.sim)}</h2></div>${body}</section>`;
}

function warnings(c: Ctx): string {
  const p = c.s.bms.protections;
  let body: string;
  let state = 'ok';
  if (!p) {
    body = `<p class="empty">This battery has not reported any warning or protection status.</p>`;
    state = 'na';
  } else {
    const active = p.value.filter((f) => f.active);
    if (active.length === 0) {
      body = `<p class="ok-line"><i class="dot ok"></i>No protections active. The battery reports no problems.</p>
        <p class="help">Checked: ${p.value.map((f) => esc(f.label.toLowerCase())).join(', ')}.</p>`;
    } else {
      state = 'bad';
      body = `<ul class="warn-list">${active.map((f) => `<li role="alert"><i class="dot bad"></i>${esc(f.label)} <code>${esc(f.code)}</code></li>`).join('')}</ul>
        <p class="help">The battery has switched on a protection. Stop riding or charging and read your scooter’s manual or contact the maker.</p>`;
    }
  }
  return `<section class="card wide warn-${state}" aria-label="Warnings"><div class="card-head"><h2>Warnings ${sourceTag(p, c.sim)}</h2></div>${body}</section>`;
}

function capacity(c: Ctx): string {
  const b = c.s.bms;
  return `<section class="card wide" aria-label="Capacity and lifetime"><div class="card-head"><h2>Capacity and lifetime</h2></div>
    <div class="grid4">
      ${stat(c, 'Energy left', b.remainingAh, 'Ah', 2, 'Charge still stored, in amp-hours.')}
      ${stat(c, 'Full capacity', b.fullAh, 'Ah', 2, 'What the battery holds when full.')}
      ${stat(c, 'Battery health', b.soh, '%', 0, 'Capacity compared with new.')}
      ${stat(c, 'Charge cycles', b.cycles, '', 0, 'Roughly how many full charges it has had.')}
    </div></section>`;
}

function about(c: Ctx): string {
  const b = c.s.bms;
  const row = (k: string, v: string | undefined) => `<div><dt>${k}</dt><dd>${v === undefined ? NOT_REPORTED : esc(v)}</dd></div>`;
  const fet = (r: Reading<boolean> | undefined, on: string, off: string) => (r ? (r.value ? on : off) : undefined);
  return `<section class="card" aria-label="Other battery details"><div class="card-head"><h2>Battery details</h2></div>
    <dl class="kv">
      ${row('Charging allowed', fet(b.chargeFet, 'Yes', 'No, switched off by the battery'))}
      ${row('Powering scooter allowed', fet(b.dischargeFet, 'Yes', 'No, switched off by the battery'))}
      ${row('Cells balancing', b.balancing ? (b.balancing.value.length ? b.balancing.value.map((n) => `#${n}`).join(', ') : 'None right now') : undefined)}
      ${row('Number of cells', b.cellCount ? String(b.cellCount.value) : undefined)}
      ${row('Made', b.productionDate?.value)}
      ${row('Firmware', b.firmware?.value)}
    </dl></section>`;
}

const Q: Record<string, string> = { good: 'Good', fair: 'Fair', poor: 'Weak', unknown: 'Measuring…' };

function link(c: Ctx): string {
  const s = c.s;
  const last = s.lastFrameAt;
  const adapter = s.adapter;
  return `<section class="card" aria-label="Connection"><div class="card-head"><h2>Connection</h2></div>
    <dl class="kv">
      <div><dt>Link quality</dt><dd><i class="dot q-${s.quality}"></i>${c.sim ? 'Simulated' : Q[s.quality]}</dd></div>
      <div><dt>Signal strength</dt><dd>${s.rssi !== undefined ? `${s.rssi} dBm` : NOT_REPORTED}</dd></div>
      <div><dt>Last reading</dt><dd>${last ? ago(last, c.now) : 'Waiting…'}</dd></div>
      <div><dt>Protocol</dt><dd>${c.sim ? 'Simulator' : adapter ? `${esc(adapter.name)} <span class="tag tag-warn">${adapter.verification === 'unverified' ? 'Not yet verified on your scooter' : 'Verified'}</span>` : '—'}</dd></div>
      <div><dt>Bad frames (30 s)</dt><dd>${s.decodeErrors.length ? `${s.decodeErrors.length} logged, latest: ${esc(s.decodeErrors[s.decodeErrors.length - 1])}` : 'None'}</dd></div>
    </dl></section>`;
}

export function dashboardView(s: SessionSnapshot, now: number, profile: Profile): string {
  const sim = s.source === 'demo';
  const c: Ctx = { s, now, sim, profile: sim ? { efficiencyWhPerKm: 25, designCapacityAh: 21 } : profile };
  return `<div class="dash">${warnings(c)}${instruments(c)}${cellBank(c)}${trends(c)}${temps(c)}${capacity(c)}${about(c)}${link(c)}
    <p class="fine wide">Informational only. This dashboard does not replace your scooter maker’s safety guidance.</p></div>`;
}
