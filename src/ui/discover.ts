import { ADAPTERS, findAdapters } from '../protocol/registry';
import type { SessionSnapshot } from '../session/session';
import type { DeviceInfo } from '../transport/transport';
import type { Transport } from '../transport/transport';
import { esc } from './dom';

export interface DiscoverState {
  devices: Map<string, DeviceInfo>;
  scanning: boolean;
  inspecting: boolean;
  selectedId?: string;
  error?: string;
  includeIds: boolean;
  includeFrames: boolean;
  onlyNamed: boolean;
}

function permissions(t: Transport, helper: { ok: boolean; reason?: string } | undefined, canChoose: boolean): string {
  const sup = t.supported();
  const chooser = canChoose
    ? `<div class="seg" role="group" aria-label="Connection method"><button class="${t.id === 'web' ? 'on' : ''}" data-act="method" data-m="chrome" aria-pressed="${t.id === 'web'}">Chrome Bluetooth</button><button class="${t.id === 'bridge' ? 'on' : ''}" data-act="method" data-m="helper" aria-pressed="${t.id === 'bridge'}">Mac helper</button></div>
       <p class="help">Use <b>Mac helper</b> if Chrome says Bluetooth is disabled or blocked. It runs on this Mac while the app is running, reads only, and never sends anything to the scooter.</p>
       ${t.id === 'bridge' ? (helper ? (helper.ok ? '<p class="ok-line"><i class="dot ok"></i>Mac helper is ready.</p>' : `<p class="callout bad" role="alert">${esc(helper.reason ?? 'Helper not available')}</p>`) : '<p class="muted">Checking the helper…</p>') : ''}`
    : '';
  const steps =
    t.id === 'bridge'
      ? `<li>Switch the scooter on and stand within a few metres.</li>
         <li>The first time, macOS may ask to allow Bluetooth for Terminal: choose Allow.</li>
         <li>Close the scooter's own phone app so it is not holding the connection.</li>`
      : t.id === 'web'
      ? `<li>Use <b>Google Chrome</b> or <b>Microsoft Edge</b> on your Mac. Safari cannot do this.</li>
         <li>Keep the address as <code>http://localhost:4173</code>.</li>
         <li>Turn on Bluetooth in the Mac menu bar and switch the scooter on.</li>
         <li>Chrome will ask to choose a device. If macOS asks, allow Bluetooth for Chrome (System Settings → Privacy &amp; Security → Bluetooth).</li>
         <li>Do not pair the battery in macOS settings first. Most batteries need no pairing and a system pairing can stop other apps connecting.</li>`
      : `<li>Android will ask for <b>Nearby devices</b> permission. Allow it. This app never asks for your location.</li>
         <li>Switch Bluetooth on and the scooter on, and stay within a few metres.</li>
         <li>Close the scooter’s own app first. Many batteries accept only one connection at a time.</li>
         <li>Do not pair the battery in Android settings unless the maker says to.</li>`;
  return `<section class="card wide"><div class="card-head"><h2>1 · Before you start</h2></div>
    ${chooser}
    ${sup.ok || t.id === 'bridge' ? '' : `<p class="callout bad" role="alert">${esc(sup.reason ?? '')}</p>`}
    <ul class="steps">${steps}</ul></section>`;
}

function deviceList(t: Transport, d: DiscoverState): string {
  const list = [...d.devices.values()]
    .filter((x) => !d.onlyNamed || x.name)
    .sort((a, b) => (b.rssi ?? -200) - (a.rssi ?? -200));
  const btn =
    t.id === 'web'
      ? `<button class="btn primary" data-act="scan" ${d.scanning || !t.supported().ok ? 'disabled' : ''}>Choose device…</button>`
      : d.scanning
        ? `<button class="btn" data-act="stop-scan">Stop scanning</button>`
        : `<button class="btn primary" data-act="scan" ${t.supported().ok ? '' : 'disabled'}>Scan nearby</button>`;
  const known = (x: DeviceInfo) => findAdapters({ name: x.name, services: x.services }).length > 0;
  const rows = [...list]
    .sort((a, b) => Number(known(b)) - Number(known(a)))
    .map((x) => {
      const hint = findAdapters({ name: x.name, services: x.services });
      return `<li class="dev ${x.id === d.selectedId ? 'sel' : ''}">
        <div><b>${esc(x.name ?? 'Unnamed device')}</b>${hint.length ? ' <span class="tag tag-warn">Battery BMS: supported</span>' : ''}
        <div class="muted mono">${esc(x.id.length > 20 ? x.id.slice(0, 8) + '…' + x.id.slice(-4) : x.id)}${x.rssi !== undefined ? ` · ${x.rssi} dBm` : ''}</div></div>
        <button class="btn" data-act="select" data-id="${esc(x.id)}" ${d.inspecting ? 'disabled' : ''}>${x.id === d.selectedId ? 'Selected' : 'Select'}</button></li>`;
    })
    .join('');
  const empty = d.scanning
    ? `<p class="skeleton-line"></p><p class="muted">Scanning… nothing found yet. The scooter must be switched on.</p>`
    : `<p class="empty">${t.id === 'web' ? 'Press “Choose device…” and pick your scooter’s battery in the Chrome window.' : 'No devices yet. Press “Scan nearby”.'}</p>`;
  return `<section class="card wide"><div class="card-head"><h2>2 · Find your battery</h2>${btn}</div>
    ${t.id !== 'web' ? `<label class="check"><input type="checkbox" data-set="onlyNamed" ${d.onlyNamed ? 'checked' : ''}> Hide devices with no name</label>` : ''}
    ${list.length ? `<ul class="devs">${rows}</ul>` : empty}</section>`;
}

function inspect(s: SessionSnapshot, d: DiscoverState): string {
  const dev = d.selectedId ? d.devices.get(d.selectedId) : undefined;
  if (!dev) return '';
  const hint = findAdapters({ name: dev.name, services: s.gatt?.map((g) => g.uuid) ?? dev.services });
  const services = s.gatt
    ? s.gatt.length
      ? `<table class="gatt"><thead><tr><th>Service</th><th>Characteristic</th><th>Can</th></tr></thead><tbody>${s.gatt
          .flatMap((g) => g.characteristics.map((c, i) => `<tr><td class="mono">${i === 0 ? esc(g.uuid) : ''}</td><td class="mono">${esc(c.uuid)}</td><td>${esc(c.properties.join(', '))}</td></tr>`))
          .join('')}</tbody></table>`
      : `<p class="empty">The device connected but offered no services this browser is allowed to see. In Chrome, only known service IDs can be listed. Use the Android app for a full listing.</p>`
    : '';
  const adapters = ADAPTERS.map((a) => {
    const matched = hint.includes(a);
    const svc = s.gatt?.some((g) => g.uuid === a.serviceUuid);
    return `<li class="dev"><div><b>${esc(a.name)}</b> <span class="tag tag-warn">Unverified</span>
      <div class="muted">${esc(a.summary)}</div>
      <div class="muted">${svc ? 'The device offers the service this protocol uses.' : matched ? 'The name looks similar.' : s.gatt ? 'The device does not offer this protocol’s service.' : 'Inspect the device first.'}</div></div>
      <button class="btn ${svc || matched ? 'primary' : ''}" data-act="try" data-adapter="${esc(a.id)}" ${s.status === 'connecting' ? 'disabled' : ''}>Try reading data</button></li>`;
  }).join('');
  return `<section class="card wide"><div class="card-head"><h2>3 · Look inside ${esc(dev.name ?? 'the device')}</h2>
      <button class="btn" data-act="inspect" ${d.inspecting ? 'disabled' : ''}>${d.inspecting ? 'Connecting…' : s.gatt ? 'Inspect again' : 'Inspect services'}</button></div>
    <p class="help">Inspecting only reads the list of what the device offers. Nothing is sent to it.</p>
    ${d.inspecting ? '<p class="skeleton-line"></p><p class="skeleton-line short"></p>' : services}
    ${s.gatt && s.gatt.length && !ADAPTERS.some((a) => s.gatt!.some((g) => g.uuid === a.serviceUuid)) ? `<p class="callout warn" role="status">None of the protocols this app knows fit this device, so it cannot show live readings from it yet. It will not guess commands. Download the diagnostic report (step 4); it lists exactly what the device offers.</p>` : ''}
    <div class="watch"><div><b>Watch it live</b><div class="muted">Connects and shows the raw link: status, what the device says about itself, and every byte it sends. Read-only, nothing is written.</div></div>
      <button class="btn primary" data-act="watch" ${s.status === 'connecting' ? 'disabled' : ''}>Watch live</button></div>
    <h3>Protocols this app knows</h3>
    <p class="help">“Try reading data” sends only fixed read-only requests, never settings. A protocol is marked unverified until decoded on real hardware.</p>
    <ul class="devs">${adapters}</ul></section>`;
}

function exportCard(d: DiscoverState): string {
  return `<section class="card wide"><div class="card-head"><h2>4 · Diagnostic report</h2><button class="btn" data-act="export-diag">Download report</button></div>
    <p class="help">A small JSON file describing what your battery offers and the raw bytes it sent. Created on this device, not uploaded. Share it when asking for help with an unsupported battery.</p>
    <label class="check"><input type="checkbox" data-set="includeFrames" ${d.includeFrames ? 'checked' : ''}> Include raw data frames (needed to work out an unknown protocol)</label>
    <label class="check"><input type="checkbox" data-set="includeIds" ${d.includeIds ? 'checked' : ''}> Include the real device name and ID (masked when off)</label></section>`;
}

export function discoverView(t: Transport, s: SessionSnapshot, d: DiscoverState, helper: { ok: boolean; reason?: string } | undefined, canChoose: boolean): string {
  return `<div class="dash discover">${permissions(t, helper, canChoose)}${deviceList(t, d)}${inspect(s, d)}${exportCard(d)}
    ${d.error ? `<p class="callout bad wide" role="alert">${esc(d.error)}</p>` : ''}</div>`;
}
