import { applyPatch, derive, type BmsPatch, type BmsState, type Derived, type Profile } from '../domain/state';
import type { RawFrame } from '../diagnostics/report';
import { Simulator } from '../demo/simulator';
import type { Decoder, ProtocolAdapter } from '../protocol/adapter';
import { findAdapters } from '../protocol/registry';
import { addSample, loadSettings, pruneOlderThan, type Sample } from '../storage/db';
import { CANDIDATE_SERVICES, hex, type DeviceInfo, type GattService, type Link, type Transport } from '../transport/transport';

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
export type Source = 'none' | 'live' | 'demo' | 'raw';
export type LinkQuality = 'good' | 'fair' | 'poor' | 'unknown';

export interface TrendPoint {
  t: number;
  power?: number;
  voltage?: number;
  soc?: number;
  temp?: number;
}

export interface RawLogLine {
  t: number;
  uuid: string;
  hex: string;
  len: number;
}

/** State of the raw live monitor: what the device is doing, before any protocol decoding. */
export interface RawState {
  connectedAt?: number;
  drops: number;
  frames: number;
  bytes: number;
  info: Record<string, string>;
  log: RawLogLine[];
  listening: string[];
}

export interface SessionSnapshot {
  raw?: RawState;
  trend: TrendPoint[];
  status: Status;
  source: Source;
  bms: BmsState;
  derived: Derived;
  device?: DeviceInfo;
  adapter?: ProtocolAdapter;
  gatt?: GattService[];
  error?: string;
  rssi?: number;
  quality: LinkQuality;
  lastFrameAt?: number;
  decodeErrors: string[];
  noAdapterMatch: boolean;
}

const POLL_MS = 2000;
/** Only used for the simulator so the range and wear dials can be previewed. */
const DEMO_PROFILE: Profile = { efficiencyWhPerKm: 25, designCapacityAh: 21 };
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000, 15000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Session {
  private s: SessionSnapshot = Session.empty();
  private listeners = new Set<() => void>();
  private link?: Link;
  private transport?: Transport;
  private decoder?: Decoder;
  private pollTimer?: ReturnType<typeof setInterval>;
  private demoTimer?: ReturnType<typeof setInterval>;
  private wantConnected = false;
  private okFrames: number[] = []; // timestamps of good frames
  private badFrames: number[] = [];
  private lastSampleAt = 0;
  private frames: RawFrame[] = [];
  private sim?: Simulator;
  private profile: Profile = {};
  private rawMode = false;

  setProfile(p: Profile): void {
    this.profile = p;
    this.set({ derived: derive(this.s.bms, Date.now(), p) });
  }

  static empty(): SessionSnapshot {
    return { trend: [], status: 'idle', source: 'none', bms: {}, derived: {}, quality: 'unknown', decodeErrors: [], noAdapterMatch: false };
  }

  get snapshot(): SessionSnapshot {
    return this.s;
  }
  get rawFrames(): RawFrame[] {
    return this.frames;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(p: Partial<SessionSnapshot>): void {
    this.s = { ...this.s, ...p };
    this.listeners.forEach((f) => f());
  }

  /* ---------- discovery ---------- */

  async discover(transport: Transport, onResult: (d: DeviceInfo) => void, signal: AbortSignal): Promise<void> {
    await transport.discover({ onResult, signal, optionalServices: CANDIDATE_SERVICES });
  }

  /* ---------- live connection ---------- */

  /** Connect and only inspect services (no data requests). Used by Discovery. */
  async inspect(transport: Transport, device: DeviceInfo): Promise<GattService[]> {
    await this.disconnect();
    this.set({ ...Session.empty(), status: 'connecting', device });
    try {
      this.transport = transport;
      const link = await transport.connect(device.id, () => this.onDrop(), CANDIDATE_SERVICES);
      this.link = link;
      const gatt = await link.services();
      this.set({ status: 'connected', source: 'none', gatt });
      return gatt;
    } catch (e) {
      this.fail(e);
      throw e;
    }
  }

  async connectLive(transport: Transport, device: DeviceInfo, adapter: ProtocolAdapter): Promise<void> {
    await this.disconnect();
    this.wantConnected = true;
    this.transport = transport;
    this.frames = [];
    this.set({ ...Session.empty(), status: 'connecting', source: 'live', device, adapter });
    try {
      await this.open(device, adapter);
    } catch (e) {
      this.wantConnected = false;
      this.fail(e);
      throw e;
    }
  }

  private async open(device: DeviceInfo, adapter: ProtocolAdapter): Promise<void> {
    const transport = this.transport!;
    const link = await transport.connect(device.id, () => this.onDrop(), CANDIDATE_SERVICES);
    this.link = link;
    const gatt = await link.services();
    const hasService = gatt.some((g) => g.uuid === adapter.serviceUuid);
    if (!hasService) {
      await link.disconnect();
      this.link = undefined;
      throw new Error(
        `This device does not offer the service the "${adapter.name}" adapter expects, so it is probably a different BMS. Open Discover to inspect what it does offer.`,
      );
    }
    this.decoder = adapter.createDecoder();
    await link.subscribe(adapter.serviceUuid, adapter.notifyCharacteristic, (b) => this.onBytes(b));
    this.set({ status: 'connected', gatt, error: undefined });
    void this.poll(adapter);
    this.pollTimer = setInterval(() => void this.poll(adapter), POLL_MS);
  }

  private async poll(adapter: ProtocolAdapter): Promise<void> {
    const link = this.link;
    if (!link) return;
    // MONITORING ONLY: the only bytes ever written are the adapter's fixed read requests.
    const allowed = adapter.readRequests();
    for (const req of allowed) {
      if (!allowed.some((a) => a.length === req.length && a.every((v, i) => v === req[i]))) continue;
      try {
        this.frames.push({ t: Date.now(), dir: 'tx', hex: hex(req) });
        await link.write(adapter.serviceUuid, adapter.writeCharacteristic, req);
      } catch (e) {
        this.note(`write failed: ${(e as Error).message}`);
        return;
      }
      await sleep(150);
    }
    const rssi = await link.readRssi();
    if (rssi !== undefined) this.set({ rssi });
    this.updateQuality();
  }

  private onBytes(bytes: Uint8Array): void {
    const now = Date.now();
    this.frames.push({ t: now, dir: 'rx', hex: hex(bytes) });
    if (this.frames.length > 400) this.frames.splice(0, this.frames.length - 400);
    if (!this.decoder) return;
    for (const ev of this.decoder.push(bytes)) {
      if (ev.kind === 'error') {
        this.badFrames.push(now);
        this.note(ev.reason);
      } else {
        this.okFrames.push(now);
        this.ingest(ev.patch, now);
      }
    }
    this.updateQuality();
  }

  private ingest(patch: BmsPatch, now: number): void {
    const bms = applyPatch(this.s.bms, patch, now);
    const derived = derive(bms, now, this.s.source === 'demo' ? DEMO_PROFILE : this.profile);
    const last = this.s.trend[this.s.trend.length - 1];
    let trend = this.s.trend;
    if (!last || now - last.t >= 1000) {
      trend = [...trend, { t: now, power: derived.power?.value, voltage: bms.voltage?.value, soc: bms.soc?.value, temp: derived.tempMax?.value }].slice(-120);
    }
    this.set({ bms, derived, trend, lastFrameAt: now });
    void this.maybeStore(now);
  }

  private async maybeStore(now: number): Promise<void> {
    if (this.s.source !== 'live') return; // demo data is never stored
    const st = loadSettings();
    if (!st.keepHistory || now - this.lastSampleAt < st.sampleEverySec * 1000) return;
    const { bms, derived } = this.s;
    if (!bms.voltage && !bms.soc) return;
    this.lastSampleAt = now;
    const sample: Sample = {
      ts: now,
      soc: bms.soc?.value,
      voltage: bms.voltage?.value,
      current: bms.current?.value,
      power: derived.power?.value,
      cellMin: derived.cellMin?.value,
      cellMax: derived.cellMax?.value,
      cellDelta: derived.cellDelta?.value,
      tempMax: derived.tempMax?.value,
    };
    try {
      await addSample(sample);
      if (Math.random() < 0.02) await pruneOlderThan(st.retentionDays);
    } catch (e) {
      this.note(`could not save history: ${(e as Error).message}`);
    }
  }

  private updateQuality(): void {
    const now = Date.now();
    this.okFrames = this.okFrames.filter((t) => now - t < 30_000);
    this.badFrames = this.badFrames.filter((t) => now - t < 30_000);
    let quality: LinkQuality = 'unknown';
    const total = this.okFrames.length + this.badFrames.length;
    if (this.s.source === 'live' && total >= 2) {
      const bad = this.badFrames.length / total;
      quality = bad > 0.3 ? 'poor' : bad > 0.05 ? 'fair' : 'good';
      if (this.s.rssi !== undefined && this.s.rssi < -90) quality = 'poor';
      else if (this.s.rssi !== undefined && this.s.rssi < -80 && quality === 'good') quality = 'fair';
    }
    if (quality !== this.s.quality) this.set({ quality });
  }

  private note(reason: string): void {
    this.set({ decodeErrors: [...this.s.decodeErrors.slice(-49), reason] });
  }

  private onDrop(): void {
    this.clearTimers();
    this.link = undefined;
    const dev = this.s.device;
    if (!this.wantConnected || !dev) {
      if (this.s.status !== 'idle') this.set({ status: 'idle' });
      return;
    }
    if (this.rawMode) {
      const raw = this.s.raw!;
      this.set({ raw: { ...raw, drops: raw.drops + 1, connectedAt: undefined } });
      void this.reconnect(() => this.openRaw(dev));
    } else if (this.s.adapter) {
      const adapter = this.s.adapter;
      void this.reconnect(() => this.open(dev, adapter));
    }
  }

  private async reconnect(reopen: () => Promise<void>): Promise<void> {
    for (const delay of RECONNECT_DELAYS) {
      if (!this.wantConnected) return;
      this.set({ status: 'reconnecting', error: 'Connection lost. Trying to reconnect…' });
      await sleep(delay);
      if (!this.wantConnected) return;
      try {
        await reopen();
        return;
      } catch {
        /* try again with the next delay */
      }
    }
    this.wantConnected = false;
    this.fail(new Error('Could not reconnect. Make sure the scooter is on and within about 5 metres, then connect again.'));
  }

  /* ---------- raw live monitor ---------- */

  /**
   * Connect and show what the device does, with no protocol decoding. Only passive actions:
   * read the standard Device Information strings, enable notifications, and listen. Nothing is written.
   */
  async monitorRaw(transport: Transport, device: DeviceInfo): Promise<void> {
    await this.disconnect();
    this.wantConnected = true;
    this.rawMode = true;
    this.transport = transport;
    this.frames = [];
    const raw: RawState = { drops: 0, frames: 0, bytes: 0, info: {}, log: [], listening: [] };
    this.set({ ...Session.empty(), status: 'connecting', source: 'raw', device, raw });
    try {
      await this.openRaw(device);
    } catch (e) {
      this.wantConnected = false;
      this.fail(e);
      throw e;
    }
  }

  private async openRaw(device: DeviceInfo): Promise<void> {
    const link = await this.transport!.connect(device.id, () => this.onDrop(), CANDIDATE_SERVICES);
    this.link = link;
    const gatt = await link.services();
    const info: Record<string, string> = { ...(this.s.raw?.info ?? {}) };
    const INFO: [string, string][] = [
      ['2a29', 'Manufacturer'],
      ['2a24', 'Model'],
    ];
    const DIS = '0000180a-0000-1000-8000-00805f9b34fb';
    if (gatt.some((g) => g.uuid === DIS)) {
      for (const [short, label] of INFO) {
        try {
          const b = await link.read(DIS, `0000${short}-0000-1000-8000-00805f9b34fb`);
          info[label] = new TextDecoder().decode(b).replace(/[^\x20-\x7e]/g, '');
        } catch {
          /* optional */
        }
      }
    }
    const listening: string[] = [];
    for (const g of gatt) {
      if (g.uuid.startsWith('00001812')) continue; // HID: subscribing can trigger OS pairing
      for (const c of g.characteristics) {
        if (!c.properties.some((p) => p === 'notify' || p === 'indicate')) continue;
        try {
          await link.subscribe(g.uuid, c.uuid, (b) => this.onRaw(c.uuid, b));
          listening.push(c.uuid);
        } catch (e) {
          this.note(`could not listen on ${c.uuid}: ${(e as Error).message}`);
        }
      }
    }
    const raw = this.s.raw!;
    this.set({ status: 'connected', gatt, error: undefined, raw: { ...raw, info, listening, connectedAt: Date.now() } });
  }

  private onRaw(uuid: string, b: Uint8Array): void {
    const now = Date.now();
    const raw = this.s.raw;
    if (!raw) return;
    const line: RawLogLine = { t: now, uuid: uuid.slice(4, 8), hex: hex(b), len: b.length };
    this.frames.push({ t: now, dir: 'rx', hex: line.hex });
    this.set({
      lastFrameAt: now,
      raw: { ...raw, frames: raw.frames + 1, bytes: raw.bytes + b.length, log: [line, ...raw.log].slice(0, 80) },
    });
  }

  /* ---------- demo ---------- */

  startDemo(): void {
    void this.disconnect();
    this.sim = new Simulator();
    this.set({ ...Session.empty(), status: 'connected', source: 'demo', quality: 'good' });
    const tick = () => this.ingest(this.sim!.next(), Date.now());
    tick();
    this.demoTimer = setInterval(tick, 1000);
  }

  /* ---------- teardown ---------- */

  private clearTimers(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.demoTimer) clearInterval(this.demoTimer);
    this.pollTimer = this.demoTimer = undefined;
  }

  async disconnect(): Promise<void> {
    this.wantConnected = false;
    this.rawMode = false;
    this.clearTimers();
    const link = this.link;
    this.link = undefined;
    if (link) await link.disconnect().catch(() => undefined);
    if (this.s.status !== 'idle') this.set({ ...Session.empty() });
  }

  private fail(e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    this.set({ status: 'error', error: friendlyError(msg) });
  }
}

export function friendlyError(msg: string): string {
  if (/globally disabled/i.test(msg))
    return 'Chrome has Bluetooth for websites switched off. Open chrome://settings/content/bluetoothDevices, choose "Sites can ask to connect to Bluetooth devices", then reload this page. If that option is greyed out, a company or school policy is blocking it (check chrome://policy).';
  if (/user cancelled|NotFoundError.*cancel|cancelled the request/i.test(msg)) return 'No device was chosen.';
  if (/NetworkError|GATT|disconnected/i.test(msg)) return 'The scooter dropped the connection. Move closer, make sure it is on, and try again.';
  if (/NotAllowed|permission/i.test(msg)) return 'Bluetooth permission was refused. Allow it in your browser or Android settings, then try again.';
  if (/turned off|not enabled|powered off/i.test(msg)) return 'Bluetooth is switched off on this device.';
  return msg;
}

export { findAdapters };
