import { afterEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../src/session/session';
import type { DeviceInfo, Link, Transport } from '../src/transport/transport';

const DIS = '0000180a-0000-1000-8000-00805f9b34fb';
const VENDOR = '0000fff0-0000-1000-8000-00805f9b34fb';
const HID = '00001812-0000-1000-8000-00805f9b34fb';
const dev: DeviceInfo = { id: 'x', name: 'Goeen-BLE_test', services: [] };

function fake() {
  const writes: Uint8Array[] = [];
  const subs: Record<string, (b: Uint8Array) => void> = {};
  let drop: () => void = () => undefined;
  let connects = 0;
  const link: Link = {
    services: async () => [
      { uuid: DIS, characteristics: [{ uuid: '00002a29-0000-1000-8000-00805f9b34fb', properties: ['read'] }] },
      { uuid: VENDOR, characteristics: [{ uuid: '0000fff1-0000-1000-8000-00805f9b34fb', properties: ['notify'] }, { uuid: '0000fff2-0000-1000-8000-00805f9b34fb', properties: ['write'] }] },
      { uuid: HID, characteristics: [{ uuid: '00002a4d-0000-1000-8000-00805f9b34fb', properties: ['notify'] }] },
    ],
    subscribe: async (_s, c, cb) => void (subs[c] = cb),
    write: async (_s, _c, b) => void writes.push(b),
    read: async () => new TextEncoder().encode('POLYC'),
    readRssi: async () => undefined,
    disconnect: async () => undefined,
  };
  const t: Transport = {
    id: 'web',
    label: 'fake',
    supported: () => ({ ok: true }),
    discover: async () => undefined,
    connect: async (_id, onDrop) => {
      connects++;
      drop = onDrop;
      return link;
    },
  };
  return { t, writes, subs, drop: () => drop(), connects: () => connects };
}

afterEach(() => vi.useRealTimers());

describe('raw live monitor', () => {
  it('connects, reads identity, listens passively, never writes, skips HID', async () => {
    const f = fake();
    const s = new Session();
    await s.monitorRaw(f.t, dev);
    const snap = s.snapshot;
    expect(snap.status).toBe('connected');
    expect(snap.source).toBe('raw');
    expect(snap.raw!.info.Manufacturer).toBe('POLYC');
    expect(Object.keys(f.subs)).toEqual(['0000fff1-0000-1000-8000-00805f9b34fb']);
    expect(f.writes).toHaveLength(0);
    await s.disconnect();
  });

  it('logs incoming bytes exactly and counts them', async () => {
    const f = fake();
    const s = new Session();
    await s.monitorRaw(f.t, dev);
    f.subs['0000fff1-0000-1000-8000-00805f9b34fb'](Uint8Array.from([0xde, 0xad, 0x01]));
    const raw = s.snapshot.raw!;
    expect(raw.frames).toBe(1);
    expect(raw.bytes).toBe(3);
    expect(raw.log[0].hex).toBe('de ad 01');
    expect(Object.keys(s.snapshot.bms)).toHaveLength(0); // raw bytes never become battery values
    await s.disconnect();
  });

  it('reconnects after the device hangs up and counts the drop', async () => {
    vi.useFakeTimers();
    const f = fake();
    const s = new Session();
    await s.monitorRaw(f.t, dev);
    f.drop();
    expect(s.snapshot.raw!.drops).toBe(1);
    expect(s.snapshot.status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1200);
    expect(f.connects()).toBe(2);
    expect(s.snapshot.status).toBe('connected');
    await s.disconnect();
  });
});
