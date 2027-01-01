import { Capacitor } from '@capacitor/core';
import { buildReport } from '../diagnostics/report';
import { adapterById } from '../protocol/registry';
import { Session, friendlyError, type SessionSnapshot } from '../session/session';
import { samplesToCsv } from '../storage/csv';
import { clearSamples, countSamples, loadSettings, pruneOlderThan, saveSettings, samplesSince, type Settings } from '../storage/db';
import { bridgeStatus, bridgeTransport } from '../transport/bridge';
import { nativeTransport } from '../transport/native';
import type { DeviceInfo, Transport } from '../transport/transport';
import { webTransport } from '../transport/web';
import { dashboardView } from './dashboard';
import { discoverView, type DiscoverState } from './discover';
import { esc, morph } from './dom';
import { saveTextFile } from './files';
import { rawView } from './raw';
import { ago } from './format';
import { historyView, type HistoryState } from './history';
import { settingsView } from './settings';

const VERSION = '0.2.0';
type Route = 'dash' | 'discover' | 'history' | 'settings';

const ICONS: Record<Route, string> = {
  dash: '<path d="M4 15a8 8 0 1 1 16 0M12 15l4-5"/>',
  discover: '<circle cx="12" cy="12" r="2"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15"/>',
  history: '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>',
  settings: '<path d="M5 7h14M5 12h14M5 17h14"/><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="8" cy="17" r="1.6"/>',
};
const NAV: [Route, string][] = [['dash', 'Battery'], ['discover', 'Connect'], ['history', 'History'], ['settings', 'Settings']];

export class App {
  private session = new Session();
  private transport: Transport = Capacitor.isNativePlatform() ? nativeTransport : localStorage.getItem('scooter-bms.method') === 'helper' ? bridgeTransport : webTransport;
  private helper: { ok: boolean; reason?: string } | undefined;
  private route: Route = 'dash';
  private settings: Settings = loadSettings();
  private storedCount = 0;
  private scanAbort?: AbortController;
  private confirmDelete = false;
  private toast?: string;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private pending = false;
  private discover: DiscoverState = { devices: new Map(), scanning: false, inspecting: false, includeIds: false, includeFrames: true, onlyNamed: true };
  private history: HistoryState = { rangeH: 24, samples: [], loaded: false };

  constructor(private root: HTMLElement) {
    this.session.setProfile(this.settings);
    this.session.subscribe(() => this.schedule());
    root.addEventListener('click', (e) => void this.onClick(e));
    root.addEventListener('change', (e) => this.onChange(e));
    setInterval(() => this.schedule(), 1000);
    void countSamples().then((n) => ((this.storedCount = n), this.schedule())).catch(() => undefined);
    void pruneOlderThan(this.settings.retentionDays).catch(() => undefined);
    const hash = location.hash.slice(1) as Route;
    if (['dash', 'discover', 'history', 'settings'].includes(hash)) this.route = hash;
    if (this.transport.id === 'bridge') void this.checkHelper();
    this.render();
  }

  private async checkHelper(): Promise<void> {
    this.helper = await bridgeStatus();
    this.schedule();
  }

  private schedule(): void {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.render();
    });
  }

  private say(msg: string): void {
    this.toast = msg;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast = undefined;
      this.schedule();
    }, 4000);
    this.schedule();
  }

  /* ---------- rendering ---------- */

  private render(): void {
    const s = this.session.snapshot;
    const now = Date.now();
    const sim = s.source === 'demo';
    const live = s.source === 'live' && s.status === 'connected';
    const raw = s.source === 'raw';
    const nav = NAV.map(
      ([r, label]) =>
        `<button class="nav-item ${r === this.route ? 'on' : ''}" data-act="nav" data-route="${r}" ${r === this.route ? 'aria-current="page"' : ''}>
          <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[r]}</svg><span>${label}</span></button>`,
    ).join('');

    const status = sim
      ? `<div class="banner sim" role="status"><span><b>Demo mode.</b> Everything below is simulated, not your scooter.</span></div>`
      : s.status === 'reconnecting'
        ? `<div class="banner warn" role="status">${esc(s.error ?? 'Reconnecting…')}</div>`
        : raw
          ? `<div class="banner live" role="status"><i class="dot ${s.status === 'connected' ? 'ok pulse' : ''}"></i><span>Live monitor (raw): ${esc(s.device?.name ?? 'device')}${s.lastFrameAt ? ` · last message ${ago(s.lastFrameAt, now)}` : ''}</span></div>`
          : live
          ? `<div class="banner live" role="status"><i class="dot ok pulse"></i><span>Live from ${esc(s.device?.name ?? 'battery')}${s.lastFrameAt ? ` · updated ${ago(s.lastFrameAt, now)}` : ''}</span></div>`
          : '';

    const action =
      s.source !== 'none' && s.status !== 'idle'
        ? `<button class="btn" data-act="disconnect">${sim ? 'Exit demo' : 'Disconnect'}</button>`
        : '';

    const main =
      this.route === 'dash'
        ? this.dashBody(s, now)
        : this.route === 'discover'
          ? discoverView(this.transport, s, this.discover, this.helper, !Capacitor.isNativePlatform())
          : this.route === 'history'
            ? historyView(this.history, now, this.settings.keepHistory)
            : settingsView(this.settings, this.storedCount, VERSION);

    const titles: Record<Route, string> = { dash: 'Battery', discover: 'Connect your scooter', history: 'History', settings: 'Settings' };
    const html = `<div class="shell">
      <nav class="rail" aria-label="Main"><div class="brand"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="16" height="9" rx="2"/><path d="M21 11v3M8 10.5 6.5 13H10l-1.5 2.5"/></svg><span>Scooter BMS</span></div>${nav}
        <p class="rail-note">Read-only monitor.<br>Not a safety device.</p></nav>
      <main id="main"><header class="top"><h1>${titles[this.route]}</h1>${action}</header>${status}${main}</main>
      <div class="toast ${this.toast ? 'show' : ''}" role="status">${esc(this.toast ?? '')}</div></div>`;
    morph(this.root, html);
  }

  private dashBody(s: SessionSnapshot, now: number): string {
    if (s.status === 'connecting') {
      return `<div class="dash"><section class="card hero skel" aria-busy="true"><div class="skeleton-line tall"></div><div class="skeleton-line"></div></section>
        <p class="muted wide">Connecting to ${esc(s.device?.name ?? 'the battery')}…</p></div>`;
    }
    if (s.status === 'error') {
      return `<div class="empty-state"><h2>Could not connect</h2><p>${esc(s.error ?? 'Unknown error')}</p>
        <div class="row"><button class="btn primary" data-act="nav" data-route="discover">Open Connect</button><button class="btn" data-act="demo">Try demo instead</button></div></div>`;
    }
    if (s.source === 'raw') return rawView(s, now);
    if (s.source === 'none' || s.status === 'idle') {
      return `<div class="empty-state"><h2>No battery connected</h2>
        <p>Connect to your scooter’s battery over Bluetooth to see charge, voltage, each cell, temperature and warnings. Only values the battery really reports are shown.</p>
        <div class="row"><button class="btn primary" data-act="nav" data-route="discover">Connect scooter</button><button class="btn" data-act="demo">Explore demo</button></div>
        ${this.transport.supported().ok ? '' : `<p class="callout bad" role="alert">${esc(this.transport.supported().reason ?? '')}</p>`}
        <p class="fine">Informational only. Does not replace your scooter maker’s safety guidance.</p></div>`;
    }
    const noData = s.source === 'live' && Object.keys(s.bms).length === 0;
    return dashboardView(s, now, this.settings) + (noData ? `<p class="callout warn wide" role="status">Connected, but no readings yet. If this stays empty, this battery probably uses a different protocol. Open Connect → Diagnostic report.</p>` : '');
  }

  /* ---------- events ---------- */

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const key = el.dataset.set;
    if (!key) return;
    if (key === 'onlyNamed' || key === 'includeIds' || key === 'includeFrames') {
      (this.discover as unknown as Record<string, boolean>)[key] = (el as HTMLInputElement).checked;
    } else {
      const next = { ...this.settings } as unknown as Record<string, unknown>;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') next[key] = el.checked;
      else if (el instanceof HTMLInputElement && el.type === 'number') next[key] = Number(el.value) > 0 ? Number(el.value) : undefined;
      else next[key] = Number(el.value);
      this.settings = next as unknown as Settings;
      saveSettings(this.settings);
      this.session.setProfile(this.settings);
      void pruneOlderThan(this.settings.retentionDays).catch(() => undefined);
    }
    this.schedule();
  }

  private async onClick(e: Event): Promise<void> {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el) return;
    const act = el.dataset.act!;
    try {
      switch (act) {
        case 'nav':
          this.go(el.dataset.route as Route);
          break;
        case 'demo':
          this.session.startDemo();
          this.go('dash');
          break;
        case 'disconnect':
          await this.session.disconnect();
          break;
        case 'method':
          this.transport = el.dataset.m === 'helper' ? bridgeTransport : webTransport;
          localStorage.setItem('scooter-bms.method', el.dataset.m!);
          this.discover = { ...this.discover, devices: new Map(), selectedId: undefined, error: undefined };
          if (el.dataset.m === 'helper') await this.checkHelper();
          break;
        case 'scan':
          await this.scan();
          break;
        case 'stop-scan':
          this.scanAbort?.abort();
          break;
        case 'select':
          this.discover.selectedId = el.dataset.id;
          this.discover.error = undefined;
          await this.inspect();
          break;
        case 'inspect':
          await this.inspect();
          break;
        case 'watch':
          await this.watch();
          break;
        case 'try':
          await this.tryAdapter(el.dataset.adapter!);
          break;
        case 'export-diag':
          await this.exportDiag();
          break;
        case 'range':
          this.history.rangeH = Number(el.dataset.h);
          await this.loadHistory();
          break;
        case 'export-csv':
          await saveTextFile(`scooter-battery-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv', samplesToCsv(this.history.samples));
          this.say('CSV saved.');
          break;
        case 'delete-history':
          await this.deleteHistory();
          break;
      }
    } catch (err) {
      const msg = friendlyError(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
      this.discover.error = msg;
      this.say(msg);
    }
    this.schedule();
  }

  private go(r: Route): void {
    this.route = r;
    location.hash = r;
    if (r === 'history') void this.loadHistory();
    if (r === 'settings') void countSamples().then((n) => ((this.storedCount = n), this.schedule()));
    window.scrollTo({ top: 0 });
    this.schedule();
  }

  private async scan(): Promise<void> {
    this.discover.error = undefined;
    this.scanAbort = new AbortController();
    this.discover.scanning = true;
    this.schedule();
    const signal = this.scanAbort.signal;
    try {
      const run = this.session.discover(
        this.transport,
        (d) => {
          this.discover.devices.set(d.id, d);
          if (this.transport.id === 'web') this.discover.selectedId = d.id;
          if (this.transport.id !== 'web' && /goeen/i.test(d.name ?? '') && !this.discover.selectedId) this.discover.selectedId = d.id;
          this.schedule();
        },
        signal,
      );
      if (this.transport.id !== 'web') setTimeout(() => this.scanAbort?.abort(), 20_000);
      await run;
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      if (!/cancel/i.test(m)) this.discover.error = friendlyError(m);
    } finally {
      this.discover.scanning = false;
      this.schedule();
    }
    if (this.transport.id === 'web' && this.discover.selectedId && this.discover.devices.size) await this.inspect();
  }

  private selected(): DeviceInfo | undefined {
    return this.discover.selectedId ? this.discover.devices.get(this.discover.selectedId) : undefined;
  }

  private async inspect(): Promise<void> {
    const dev = this.selected();
    if (!dev) return;
    this.scanAbort?.abort();
    this.discover.inspecting = true;
    this.schedule();
    try {
      await this.session.inspect(this.transport, dev);
    } catch (err) {
      this.discover.error = friendlyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.discover.inspecting = false;
    }
  }

  private async watch(): Promise<void> {
    const dev = this.selected();
    if (!dev) return;
    this.discover.error = undefined;
    this.go('dash');
    try {
      await this.session.monitorRaw(this.transport, dev);
    } catch {
      /* session.snapshot carries the error for the dashboard */
    }
  }

  private async tryAdapter(id: string): Promise<void> {
    const dev = this.selected();
    const adapter = adapterById(id);
    if (!dev || !adapter) return;
    this.discover.error = undefined;
    this.go('dash');
    try {
      await this.session.connectLive(this.transport, dev, adapter);
    } catch {
      /* session.snapshot carries the error for the dashboard */
    }
  }

  private async exportDiag(): Promise<void> {
    const s = this.session.snapshot;
    const dev = this.selected() ?? s.device;
    const json = buildReport({
      transportLabel: this.transport.label,
      device: dev,
      gatt: s.gatt,
      adapterTried: s.adapter ? { id: s.adapter.id, verification: s.adapter.verification } : undefined,
      decodeErrors: s.decodeErrors,
      frames: this.session.rawFrames,
      includeIdentifiers: this.discover.includeIds,
      includeFrames: this.discover.includeFrames,
      appVersion: VERSION,
    });
    await saveTextFile(`scooter-bms-diagnostics-${Date.now()}.json`, 'application/json', json);
    this.say(this.discover.includeIds ? 'Report saved with real identifiers.' : 'Report saved with identifiers masked.');
  }

  private async loadHistory(): Promise<void> {
    this.history.loaded = false;
    this.schedule();
    this.history.samples = await samplesSince(Date.now() - this.history.rangeH * 3_600_000);
    this.history.loaded = true;
    this.schedule();
  }

  private async deleteHistory(): Promise<void> {
    if (!this.confirmDelete) {
      this.confirmDelete = true;
      this.say('Press delete again within 5 seconds to erase all stored readings.');
      setTimeout(() => (this.confirmDelete = false), 5000);
      return;
    }
    this.confirmDelete = false;
    await clearSamples();
    this.storedCount = 0;
    this.history.samples = [];
    this.say('History deleted.');
  }
}
