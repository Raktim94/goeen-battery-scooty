import type { SessionSnapshot } from '../session/session';
import { esc } from './dom';
import { ago } from './format';

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });

/** Live view of the raw connection, for devices whose protocol is not decoded yet. */
export function rawView(s: SessionSnapshot, now: number): string {
  const r = s.raw!;
  const up = r.connectedAt ? now - r.connectedAt : 0;
  const state =
    s.status === 'connected' ? 'Connected' : s.status === 'reconnecting' ? 'Reconnecting…' : s.status === 'connecting' ? 'Connecting…' : 'Disconnected';
  const tone = s.status === 'connected' ? 'charging' : s.status === 'reconnecting' || s.status === 'connecting' ? 'unknown' : 'unknown';
  const info = Object.entries(r.info);
  const log = r.log.length
    ? r.log.map((l) => `<li><span class="lt">${time(l.t)}</span><span class="lu">${esc(l.uuid)}</span><span class="lb">${l.len} B</span><code>${esc(l.hex)}</code></li>`).join('')
    : `<li class="empty-log">Nothing received yet. Some modules stay silent until they are asked in their own format.</li>`;
  return `<div class="dash">
    <section class="card wide" aria-label="Live connection"><div class="card-head"><h2>Live connection ${'<span class="tag tag-warn">Raw, not decoded</span>'}</h2></div>
      <div class="raw-stats">
        <div><span class="label">Status</span><span class="pill pill-${tone}"><i></i>${state}</span></div>
        <div><span class="label">Connected for</span><span class="num">${r.connectedAt ? clock(up) : '—'}</span></div>
        <div><span class="label">Times it dropped</span><span class="num">${r.drops}</span></div>
        <div><span class="label">Messages received</span><span class="num">${r.frames}</span></div>
        <div><span class="label">Bytes received</span><span class="num">${r.bytes}</span></div>
        <div><span class="label">Last message</span><span class="num-sm">${s.lastFrameAt ? ago(s.lastFrameAt, now) : 'none yet'}</span></div>
      </div>
      <p class="callout warn">This is the scooter's real Bluetooth link, shown live. Charge, range, temperature and warnings cannot be turned into numbers until this scooter's message format is decoded, and this app will not guess commands. Until then nothing here is shown as a battery value.</p>
    </section>
    <section class="card"><div class="card-head"><h2>The device says</h2></div>
      ${info.length ? `<dl class="kv">${info.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd></div>`).join('')}</dl>` : '<p class="empty">It did not report any identity strings.</p>'}
      <p class="help">Listening on: ${r.listening.length ? r.listening.map((u) => `<code>${esc(u.slice(4, 8))}</code>`).join(', ') : 'nothing yet'}</p>
    </section>
    <section class="card"><div class="card-head"><h2>Link health</h2></div>
      <dl class="kv">
        <div><dt>Device</dt><dd>${esc(s.device?.name ?? '—')}</dd></div>
        <div><dt>Services seen</dt><dd>${s.gatt ? s.gatt.map((g) => `<code>${esc(g.uuid.slice(4, 8))}</code>`).join(' ') : '—'}</dd></div>
        <div><dt>Problems logged</dt><dd>${s.decodeErrors.length ? esc(s.decodeErrors[s.decodeErrors.length - 1]) : 'None'}</dd></div>
      </dl>
      <p class="help">If the count of drops keeps rising, the module is hanging up by itself. That matches what was seen from the Mac.</p>
    </section>
    <section class="card wide"><div class="card-head"><h2>Live data feed</h2><button class="btn" data-act="export-diag">Download report</button></div>
      <ol class="rawlog" aria-live="off">${log}</ol>
      <p class="help">Newest first. Time, characteristic, size, then the bytes in hex.</p>
    </section></div>`;
}
