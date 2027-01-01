import type { Settings } from '../storage/db';

export function settingsView(s: Settings, count: number, version: string): string {
  return `<div class="dash">
  <section class="card wide"><div class="card-head"><h2>Your scooter</h2><p class="help">Two optional numbers turn battery readings into range and wear figures. They are estimates and are labelled that way. Leave blank to hide them.</p></div>
    <div class="field"><label for="eff">Typical consumption (Wh per km)</label>
      <input id="eff" type="number" inputmode="decimal" min="1" max="200" step="1" placeholder="e.g. 25" data-set="efficiencyWhPerKm" value="${s.efficiencyWhPerKm ?? ''}"></div>
    <div class="field"><label for="dcap">Battery capacity when new (Ah)</label>
      <input id="dcap" type="number" inputmode="decimal" min="1" max="500" step="0.1" placeholder="from the battery label" data-set="designCapacityAh" value="${s.designCapacityAh ?? ''}"></div>
  </section>
  <section class="card wide"><div class="card-head"><h2>History</h2></div>
    <label class="check"><input type="checkbox" data-set="keepHistory" ${s.keepHistory ? 'checked' : ''}> Save readings on this device while connected</label>
    <div class="field"><label for="ret">Keep readings for</label>
      <select id="ret" data-set="retentionDays">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${s.retentionDays === d ? 'selected' : ''}>${d} days</option>`).join('')}</select></div>
    <div class="field"><label for="int">Save one reading every</label>
      <select id="int" data-set="sampleEverySec">${[5, 10, 30, 60].map((d) => `<option value="${d}" ${s.sampleEverySec === d ? 'selected' : ''}>${d} seconds</option>`).join('')}</select></div>
    <p class="help">${count} readings stored. <button class="link" data-act="delete-history">Delete all history</button></p></section>
  <section class="card wide"><div class="card-head"><h2>Privacy</h2></div>
    <p>Everything stays on this device. No account, no server, no analytics. Battery readings, device IDs and diagnostic reports are never sent anywhere. The only way data leaves is a file you choose to download.</p></section>
  <section class="card wide"><div class="card-head"><h2>Safety</h2></div>
    <p>This app only <b>reads</b> from the battery. It never changes settings, calibration, protection limits, charging or discharging.</p>
    <p>It is informational and does not replace your scooter maker’s safety guidance. If the battery smells, swells, gets very hot or shows a protection warning, stop using it and contact the maker.</p></section>
  <section class="card wide"><div class="card-head"><h2>About</h2></div>
    <p class="muted">Scooter BMS Monitor ${version}. Independent project, not affiliated with any scooter or BMS maker.</p></section></div>`;
}
