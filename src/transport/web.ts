import { normalizeUuid } from '../protocol/adapter';
import type { DeviceInfo, GattService, Link, Transport, TransportSupport } from './transport';

/* Minimal Web Bluetooth typings (lib.dom does not ship them). */
interface WbChar {
  uuid: string;
  properties: Record<string, boolean>;
  value?: DataView;
  startNotifications(): Promise<WbChar>;
  addEventListener(t: 'characteristicvaluechanged', l: (e: Event) => void): void;
  removeEventListener(t: 'characteristicvaluechanged', l: (e: Event) => void): void;
  readValue(): Promise<DataView>;
  writeValueWithoutResponse?(v: BufferSource): Promise<void>;
  writeValue?(v: BufferSource): Promise<void>;
  writeValueWithResponse?(v: BufferSource): Promise<void>;
}
interface WbService {
  uuid: string;
  getCharacteristics(): Promise<WbChar[]>;
  getCharacteristic(u: string): Promise<WbChar>;
}
interface WbServer {
  getPrimaryServices(): Promise<WbService[]>;
  getPrimaryService(u: string): Promise<WbService>;
  disconnect(): void;
}
interface WbDevice extends EventTarget {
  id: string;
  name?: string;
  gatt?: { connected: boolean; connect(): Promise<WbServer>; disconnect(): void };
}
interface WbNavigator {
  bluetooth?: {
    requestDevice(o: {
      acceptAllDevices: true;
      optionalServices: string[];
    }): Promise<WbDevice>;
  };
}

const devices = new Map<string, WbDevice>();

function supportState(): TransportSupport {
  const nav = navigator as unknown as WbNavigator;
  if (nav.bluetooth) return { ok: true };
  const ua = navigator.userAgent;
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) {
    return {
      ok: false,
      reason: 'Safari and Firefox cannot talk to Bluetooth devices. Open this page in Google Chrome or Microsoft Edge on your Mac.',
    };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      reason: 'Bluetooth needs a secure page. Open it at http://localhost:4173 (not by IP address).',
    };
  }
  return { ok: false, reason: 'This browser has no Web Bluetooth. Use Google Chrome or Microsoft Edge.' };
}

export const webTransport: Transport = {
  id: 'web',
  label: 'Browser Bluetooth',
  supported: supportState,

  async discover({ onResult, optionalServices }) {
    const nav = navigator as unknown as WbNavigator;
    if (!nav.bluetooth) throw new Error(supportState().reason);
    const dev = await nav.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    devices.set(dev.id, dev);
    const info: DeviceInfo = { id: dev.id, name: dev.name, services: [] };
    onResult(info);
  },

  async connect(deviceId, onDisconnect) {
    const dev = devices.get(deviceId);
    if (!dev?.gatt) throw new Error('Device not found. Choose it again from the device list.');
    const onDrop = () => onDisconnect();
    dev.addEventListener('gattserverdisconnected', onDrop);
    const server = await dev.gatt.connect();
    const subs: Array<() => void> = [];

    const link: Link = {
      async services() {
        const out: GattService[] = [];
        let list: WbService[] = [];
        try {
          list = await server.getPrimaryServices();
        } catch {
          return out; // no accessible services
        }
        for (const s of list) {
          const chars = await s.getCharacteristics().catch(() => [] as WbChar[]);
          out.push({
            uuid: normalizeUuid(s.uuid),
            characteristics: chars.map((c) => ({
              uuid: normalizeUuid(c.uuid),
              properties: Object.entries(c.properties)
                .filter(([, on]) => on)
                .map(([k]) => k),
            })),
          });
        }
        return out;
      },
      async subscribe(service, characteristic, cb) {
        const s = await server.getPrimaryService(service);
        const c = await s.getCharacteristic(characteristic);
        const handler = (e: Event) => {
          const v = (e.target as unknown as WbChar).value;
          if (v) cb(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
        };
        c.addEventListener('characteristicvaluechanged', handler);
        subs.push(() => c.removeEventListener('characteristicvaluechanged', handler));
        await c.startNotifications();
      },
      async write(service, characteristic, bytes) {
        const s = await server.getPrimaryService(service);
        const c = await s.getCharacteristic(characteristic);
        if (c.writeValueWithoutResponse && c.properties.writeWithoutResponse)
          await c.writeValueWithoutResponse(bytes as BufferSource);
        else if (c.writeValueWithResponse) await c.writeValueWithResponse(bytes as BufferSource);
        else await c.writeValue!(bytes as BufferSource);
      },
      async read(service, characteristic) {
        const s = await server.getPrimaryService(service);
        const c = await s.getCharacteristic(characteristic);
        const v = await c.readValue();
        return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
      },
      async readRssi() {
        return undefined; // Web Bluetooth does not expose RSSI for a connected device
      },
      async disconnect() {
        subs.forEach((f) => f());
        dev.removeEventListener('gattserverdisconnected', onDrop);
        server.disconnect();
      },
    };
    return link;
  },
};
