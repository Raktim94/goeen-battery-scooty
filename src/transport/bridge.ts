import { normalizeUuid } from '../protocol/adapter';
import type { DeviceInfo, GattService, Link, Transport } from './transport';

/**
 * Talks to the read-only Bluetooth helper that `npm start` runs on the same Mac
 * (scripts/bridge.mjs). Used when the browser's own Bluetooth is blocked or unavailable.
 * The helper only accepts two fixed read-request frames, so nothing else can be sent to a device.
 */
type Ev =
  | { type: 'device'; id: string; name?: string; rssi?: number; services: string[] }
  | { type: 'notify'; id: string; service: string; characteristic: string; hex: string }
  | { type: 'disconnect'; id: string };

const handlers = new Set<(e: Ev) => void>();
let source: EventSource | undefined;

function events(): void {
  if (source && source.readyState !== EventSource.CLOSED) return;
  source = new EventSource('/ble/events');
  source.onmessage = (m) => {
    const ev = JSON.parse(m.data) as Ev;
    handlers.forEach((h) => h(ev));
  };
}

async function post<T = unknown>(path: string, body: unknown = {}): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

export async function bridgeStatus(): Promise<{ ok: boolean; reason?: string }> {
  try {
    const r = await fetch('/ble/status', { cache: 'no-store' });
    if (!r.ok) return { ok: false, reason: 'The Mac helper is not running. Start the app with: scooter-bms' };
    return (await r.json()) as { ok: boolean; reason?: string };
  } catch {
    return { ok: false, reason: 'The Mac helper is not running. Start the app with: scooter-bms' };
  }
}

export const bridgeTransport: Transport = {
  id: 'bridge',
  label: 'Mac Bluetooth helper',
  supported: () => ({ ok: true }),

  async discover({ onResult, signal }) {
    events();
    const h = (e: Ev) => {
      if (e.type === 'device') onResult({ id: e.id, name: e.name, rssi: e.rssi, services: e.services.map(normalizeUuid) } satisfies DeviceInfo);
    };
    handlers.add(h);
    try {
      await post('/ble/scan', { seconds: 20 });
      await new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      await post('/ble/stop').catch(() => undefined);
    } finally {
      handlers.delete(h);
    }
  },

  async connect(deviceId, onDisconnect) {
    events();
    const services = (await post<{ services: GattService[] }>('/ble/connect', { id: deviceId })).services.map((s) => ({
      uuid: normalizeUuid(s.uuid),
      characteristics: s.characteristics.map((c) => ({ uuid: normalizeUuid(c.uuid), properties: c.properties })),
    }));
    const subs: Array<(e: Ev) => void> = [];
    const drop = (e: Ev) => {
      if (e.type === 'disconnect' && e.id === deviceId) {
        handlers.delete(drop);
        onDisconnect();
      }
    };
    handlers.add(drop);
    const link: Link = {
      services: async () => services,
      async subscribe(service, characteristic, cb) {
        const h = (e: Ev) => {
          if (e.type === 'notify' && e.id === deviceId && normalizeUuid(e.characteristic) === normalizeUuid(characteristic)) cb(fromHex(e.hex));
        };
        handlers.add(h);
        subs.push(h);
        await post('/ble/subscribe', { id: deviceId, service, characteristic });
      },
      async write(service, characteristic, bytes) {
        // The helper refuses anything except two fixed read requests.
        const hex = Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
        await post('/ble/write', { id: deviceId, service, characteristic, hex });
      },
      async read(service, characteristic) {
        return fromHex((await post<{ hex: string }>('/ble/read', { id: deviceId, service, characteristic })).hex);
      },
      readRssi: async () => undefined,
      async disconnect() {
        handlers.delete(drop);
        subs.forEach((h) => handlers.delete(h));
        await post('/ble/disconnect', { id: deviceId }).catch(() => undefined);
      },
    };
    return link;
  },
};
