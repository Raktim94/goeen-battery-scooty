import { describe, expect, it } from 'vitest';
import { buildReadRequest, CMD_BASIC, CMD_CELLS, jbdAdapter } from '../src/protocol/jbd';
import type { BmsPatch } from '../src/domain/state';

// ---- fixture builders: frames built independently of the decoder's own code ----
function frame(cmd: number, data: number[], status = 0): Uint8Array {
  let sum = status + data.length;
  for (const b of data) sum += b;
  const chk = (0x10000 - sum) & 0xffff;
  return Uint8Array.from([0xdd, cmd, status, data.length, ...data, chk >> 8, chk & 0xff, 0x77]);
}
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];

function basicData(o: { mv10?: number; ma10?: number; cycles?: number; prot?: number; soc?: number; cells?: number; fet?: number; balLow?: number; temps?: number[] } = {}) {
  const temps = o.temps ?? [2981, 2991]; // 25.0C, 26.0C in 0.1K
  return [
    ...u16(o.mv10 ?? 5120), // 51.20 V
    ...u16(o.ma10 !== undefined ? o.ma10 & 0xffff : 0xfc18), // -10.00 A (two's complement)
    ...u16(1500), // 15.00 Ah remaining
    ...u16(2000), // 20.00 Ah nominal
    ...u16(o.cycles ?? 88),
    ...u16((25 << 9) | (3 << 5) | 14), // 2025-03-14
    ...u16(o.balLow ?? 0),
    ...u16(0),
    ...u16(o.prot ?? 0),
    0x10, // sw 1.0
    o.soc ?? 75,
    o.fet ?? 0x03,
    o.cells ?? 16,
    temps.length,
    ...temps.flatMap(u16),
  ];
}

function decodeAll(chunks: Uint8Array[]) {
  const d = jbdAdapter.createDecoder();
  return chunks.flatMap((c) => d.push(c));
}
const patches = (ev: ReturnType<typeof decodeAll>) =>
  ev.filter((e): e is { kind: 'patch'; patch: BmsPatch } => e.kind === 'patch').map((e) => e.patch);
const errors = (ev: ReturnType<typeof decodeAll>) => ev.filter((e) => e.kind === 'error');

describe('JBD requests (monitoring-only guarantee)', () => {
  it('matches the documented read request bytes', () => {
    expect(Array.from(buildReadRequest(CMD_BASIC))).toEqual([0xdd, 0xa5, 0x03, 0x00, 0xff, 0xfd, 0x77]);
    expect(Array.from(buildReadRequest(CMD_CELLS))).toEqual([0xdd, 0xa5, 0x04, 0x00, 0xff, 0xfc, 0x77]);
  });

  it('only ever sends READ (0xA5) frames, never WRITE (0x5A)', () => {
    for (const r of jbdAdapter.readRequests()) {
      expect(r[1]).toBe(0xa5);
      expect([0x03, 0x04]).toContain(r[2]);
    }
  });

  it('is labelled unverified', () => {
    expect(jbdAdapter.verification).toBe('unverified');
  });
});

describe('JBD basic info decoding', () => {
  it('decodes every field from a complete frame', () => {
    const [p] = patches(decodeAll([frame(CMD_BASIC, basicData())]));
    expect(p.voltage).toBeCloseTo(51.2);
    expect(p.current).toBeCloseTo(-10);
    expect(p.remainingAh).toBeCloseTo(15);
    expect(p.fullAh).toBeCloseTo(20);
    expect(p.cycles).toBe(88);
    expect(p.productionDate).toBe('2025-03-14');
    expect(p.soc).toBe(75);
    expect(p.cellCount).toBe(16);
    expect(p.chargeFet).toBe(true);
    expect(p.dischargeFet).toBe(true);
    expect(p.temps?.map((t) => t.celsius)).toEqual([25, 26]);
    expect(p.protections?.every((f) => !f.active)).toBe(true);
    expect(p.soh).toBeUndefined(); // JBD does not report state of health: never invented
  });

  it('reports protection bits and balancing cells', () => {
    const [p] = patches(decodeAll([frame(CMD_BASIC, basicData({ prot: 0b10000000100, balLow: 0b101 }))]));
    const active = p.protections!.filter((f) => f.active).map((f) => f.code);
    expect(active).toEqual(['pack_ov', 'short']);
    expect(p.balancing).toEqual([1, 3]);
  });

  it('decodes positive (charging) current', () => {
    const [p] = patches(decodeAll([frame(CMD_BASIC, basicData({ ma10: 620 }))]));
    expect(p.current).toBeCloseTo(6.2);
  });

  it('drops implausible temperatures instead of showing them', () => {
    const [p] = patches(decodeAll([frame(CMD_BASIC, basicData({ temps: [0, 2981] }))]));
    expect(p.temps?.map((t) => t.celsius)).toEqual([25]);
  });
});

describe('JBD cell voltages', () => {
  it('decodes cells in volts', () => {
    const data = [3800, 3795, 3802].flatMap(u16);
    const [p] = patches(decodeAll([frame(CMD_CELLS, data)]));
    expect(p.cellVoltages).toEqual([3.8, 3.795, 3.802]);
  });

  it('rejects an odd-length cell payload', () => {
    const ev = decodeAll([frame(CMD_CELLS, [0x0e, 0xd8, 0x0e])]);
    expect(patches(ev)).toHaveLength(0);
    expect(errors(ev)).toHaveLength(1);
  });
});

describe('incomplete and invalid data', () => {
  const good = frame(CMD_BASIC, basicData());

  it('reassembles a frame split across BLE notifications', () => {
    const ev = decodeAll([good.slice(0, 20), good.slice(20, 40), good.slice(40)]);
    expect(patches(ev)).toHaveLength(1);
    expect(errors(ev)).toHaveLength(0);
  });

  it('emits nothing for a truncated frame', () => {
    const ev = decodeAll([good.slice(0, 15)]);
    expect(ev).toHaveLength(0);
  });

  it('discards a frame with a bad checksum and reports it', () => {
    const bad = Uint8Array.from(good);
    bad[6] ^= 0xff;
    const ev = decodeAll([bad]);
    expect(patches(ev)).toHaveLength(0);
    expect(errors(ev)[0]).toMatchObject({ reason: expect.stringContaining('checksum') });
  });

  it('resyncs after garbage bytes and decodes the next good frame', () => {
    const ev = decodeAll([Uint8Array.from([0x00, 0x13, 0x99]), good]);
    expect(patches(ev)).toHaveLength(1);
  });

  it('survives a bad frame followed by a good one in one burst', () => {
    const bad = Uint8Array.from(good);
    bad[10] ^= 0x55;
    const both = Uint8Array.from([...bad, ...good]);
    const ev = decodeAll([both]);
    expect(patches(ev)).toHaveLength(1);
    expect(errors(ev)).toHaveLength(1);
  });

  it('reports a BMS error status without producing values', () => {
    const ev = decodeAll([frame(CMD_BASIC, [], 0x80)]);
    expect(patches(ev)).toHaveLength(0);
    expect(errors(ev)).toHaveLength(1);
  });

  it('rejects a basic-info frame that is too short', () => {
    const ev = decodeAll([frame(CMD_BASIC, [1, 2, 3, 4])]);
    expect(patches(ev)).toHaveLength(0);
    expect(errors(ev)).toHaveLength(1);
  });

  it('ignores an SOC above 100 rather than showing it', () => {
    const [p] = patches(decodeAll([frame(CMD_BASIC, basicData({ soc: 200 }))]));
    expect(p.soc).toBeUndefined();
  });

  it('does not throw on random noise', () => {
    const d = jbdAdapter.createDecoder();
    for (let i = 0; i < 200; i++) {
      const n = Uint8Array.from({ length: 1 + (i % 30) }, (_, k) => (i * 31 + k * 17) & 0xff);
      expect(() => d.push(n)).not.toThrow();
    }
  });
});

describe('adapter matching', () => {
  it('matches by service or name hint, not by anything else', () => {
    expect(jbdAdapter.matches({ name: 'xiaoxiang BMS', services: [] })).toBe(true);
    expect(jbdAdapter.matches({ name: 'SP15S001', services: [] })).toBe(true);
    expect(jbdAdapter.matches({ name: 'Goin-1234', services: [] })).toBe(false);
    expect(jbdAdapter.matches({ name: undefined, services: ['0000ff00-0000-1000-8000-00805f9b34fb'] })).toBe(true);
  });
});
