import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { normalizeUuid } from '../protocol/adapter';
import type { GattService, Link, Transport, TransportSupport } from './transport';

let initialized = false;
async function init(): Promise<void> {
  if (initialized) return;
  // neverForLocation: we never derive location from scans, so no location permission is requested
  await BleClient.initialize({ androidNeverForLocation: true });
  initialized = true;
}

const toBytes = (v: DataView) => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));

export const nativeTransport: Transport = {
  id: 'native',
  label: 'Android Bluetooth',
  supported(): TransportSupport {
    return Capacitor.isNativePlatform()
      ? { ok: true }
      : { ok: false, reason: 'Native Bluetooth is only available in the Android app.' };
  },

  async discover({ onResult, signal }) {
    await init();
    await BleClient.requestLEScan({ allowDuplicates: false }, (r) => {
      onResult({
        id: r.device.deviceId,
        name: r.localName ?? r.device.name,
        rssi: r.rssi,
        services: (r.uuids ?? []).map(normalizeUuid),
      });
    });
    await new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    await BleClient.stopLEScan().catch(() => undefined);
  },

  async connect(deviceId, onDisconnect) {
    await init();
    await BleClient.connect(deviceId, () => onDisconnect());
    const link: Link = {
      async services() {
        const list = await BleClient.getServices(deviceId);
        return list.map<GattService>((s) => ({
          uuid: normalizeUuid(s.uuid),
          characteristics: s.characteristics.map((c) => ({
            uuid: normalizeUuid(c.uuid),
            properties: Object.entries(c.properties)
              .filter(([, on]) => on)
              .map(([k]) => k),
          })),
        }));
      },
      async subscribe(service, characteristic, cb) {
        await BleClient.startNotifications(deviceId, service, characteristic, (v) => cb(toBytes(v)));
      },
      async write(service, characteristic, bytes) {
        const dv = new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        await BleClient.writeWithoutResponse(deviceId, service, characteristic, dv).catch(() =>
          BleClient.write(deviceId, service, characteristic, dv),
        );
      },
      async read(service, characteristic) {
        return toBytes(await BleClient.read(deviceId, service, characteristic));
      },
      async readRssi() {
        try {
          return await BleClient.readRssi(deviceId);
        } catch {
          return undefined;
        }
      },
      async disconnect() {
        await BleClient.disconnect(deviceId).catch(() => undefined);
      },
    };
    return link;
  },
};
