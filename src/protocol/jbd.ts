import type { BmsPatch, ProtectionFlag } from '../domain/state';
import { uuid16, type DecodeEvent, type Decoder, type ProtocolAdapter } from './adapter';

/**
 * JBD / Xiaoxiang ("xiaoxiang BMS", "SP04S", "SP15S"...) smart BMS.
 * Publicly documented protocol used by many generic lithium packs.
 * UNVERIFIED for any Goin scooter: a Goin pack may use something else.
 *
 * Frame: DD <cmd|status> <status|cmd> <len> <data...> <chk hi> <chk lo> 77
 * Request: DD A5 <cmd> 00 <chk hi> <chk lo> 77 (A5 = READ). 0x5A would be WRITE and
 * is deliberately never generated here.
 */

const START = 0xdd;
const END = 0x77;
const READ = 0xa5;
export const CMD_BASIC = 0x03;
export const CMD_CELLS = 0x04;

function checksum(bytes: number[] | Uint8Array): number {
  let sum = 0;
  for (const b of bytes) sum += b;
  return (0x10000 - sum) & 0xffff;
}

export function buildReadRequest(cmd: number): Uint8Array {
  const body = [cmd, 0x00];
  const chk = checksum(body);
  return Uint8Array.from([START, READ, cmd, 0x00, chk >> 8, chk & 0xff, END]);
}

const PROTECTIONS: [string, string][] = [
  ['cell_ov', 'A cell is over-voltage'],
  ['cell_uv', 'A cell is under-voltage'],
  ['pack_ov', 'Pack is over-voltage'],
  ['pack_uv', 'Pack is under-voltage'],
  ['chg_ot', 'Too hot to charge'],
  ['chg_ut', 'Too cold to charge'],
  ['dsg_ot', 'Too hot to discharge'],
  ['dsg_ut', 'Too cold to discharge'],
  ['chg_oc', 'Charge current too high'],
  ['dsg_oc', 'Discharge current too high'],
  ['short', 'Short circuit protection'],
  ['afe', 'Front-end chip error'],
  ['mos_lock', 'Locked by software'],
];

function decodeBasic(d: Uint8Array): BmsPatch {
  const u16 = (o: number) => (d[o] << 8) | d[o + 1];
  const i16 = (o: number) => {
    const v = u16(o);
    return v & 0x8000 ? v - 0x10000 : v;
  };
  if (d.length < 23) throw new Error(`basic info too short (${d.length} bytes)`);

  const patch: BmsPatch = {
    voltage: u16(0) / 100,
    current: i16(2) / 100,
    remainingAh: u16(4) / 100,
    fullAh: u16(6) / 100,
    cycles: u16(8),
  };

  const date = u16(10);
  const day = date & 0x1f;
  const month = (date >> 5) & 0x0f;
  const year = 2000 + (date >> 9);
  if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
    patch.productionDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const prot = u16(16);
  patch.protections = PROTECTIONS.map(([code, label], bit) => ({
    code,
    label,
    active: !!(prot & (1 << bit)),
  })) satisfies ProtectionFlag[];

  const cellCount = d[21];
  if (cellCount > 0 && cellCount <= 32) {
    patch.cellCount = cellCount;
    const bal = (u16(14) << 16) | u16(12); // bit0 = cell 1 (low word first)
    const balancing: number[] = [];
    for (let c = 0; c < cellCount; c++) if (bal & (1 << c)) balancing.push(c + 1);
    patch.balancing = balancing;
  }

  const soc = d[19];
  if (soc <= 100) patch.soc = soc;
  patch.firmware = `${d[18] >> 4}.${d[18] & 0x0f}`;
  patch.chargeFet = !!(d[20] & 0x01);
  patch.dischargeFet = !!(d[20] & 0x02);

  const ntc = d[22];
  if (ntc > 0 && d.length >= 23 + ntc * 2) {
    const temps = [];
    for (let n = 0; n < ntc; n++) {
      const celsius = (u16(23 + n * 2) - 2731) / 10;
      if (celsius > -60 && celsius < 150) temps.push({ label: `Sensor ${n + 1}`, celsius });
    }
    if (temps.length) patch.temps = temps;
  }
  return patch;
}

function decodeCells(d: Uint8Array): BmsPatch {
  if (d.length < 2 || d.length % 2 !== 0) throw new Error(`cell frame has odd length ${d.length}`);
  const cells: number[] = [];
  for (let o = 0; o < d.length; o += 2) cells.push(((d[o] << 8) | d[o + 1]) / 1000);
  return { cellVoltages: cells };
}

class JbdDecoder implements Decoder {
  private buf: number[] = [];

  reset(): void {
    this.buf = [];
  }

  push(bytes: Uint8Array): DecodeEvent[] {
    const out: DecodeEvent[] = [];
    for (const b of bytes) this.buf.push(b);

    for (;;) {
      const start = this.buf.indexOf(START);
      if (start < 0) {
        this.buf = [];
        return out;
      }
      if (start > 0) this.buf.splice(0, start); // drop noise before a frame
      if (this.buf.length < 4) return out; // need header
      const len = this.buf[3];
      const total = 4 + len + 3;
      if (len > 64) {
        out.push({ kind: 'error', reason: `implausible frame length ${len}` });
        this.buf.shift();
        continue;
      }
      if (this.buf.length < total) return out; // wait for the rest of the frame

      const frame = this.buf.splice(0, total);
      if (frame[total - 1] !== END) {
        out.push({ kind: 'error', reason: 'frame did not end with 0x77' });
        // put back everything after the bad start byte so we can resync
        this.buf = frame.slice(1).concat(this.buf);
        continue;
      }
      const cmd = frame[1];
      const status = frame[2];
      const data = Uint8Array.from(frame.slice(4, 4 + len));
      const got = (frame[4 + len] << 8) | frame[5 + len];
      const want = checksum([status, len, ...data]);
      if (got !== want) {
        out.push({ kind: 'error', reason: 'checksum mismatch, frame discarded' });
        continue;
      }
      if (status !== 0x00) {
        out.push({ kind: 'error', reason: `BMS answered with error status 0x${status.toString(16)}` });
        continue;
      }
      try {
        if (cmd === CMD_BASIC) out.push({ kind: 'patch', patch: decodeBasic(data) });
        else if (cmd === CMD_CELLS) out.push({ kind: 'patch', patch: decodeCells(data) });
        // other commands are ignored on purpose
      } catch (e) {
        out.push({ kind: 'error', reason: (e as Error).message });
      }
    }
  }
}

export const jbdAdapter: ProtocolAdapter = {
  id: 'jbd',
  name: 'JBD / Xiaoxiang smart BMS',
  verification: 'unverified',
  summary:
    'Open, publicly documented protocol used by many generic lithium packs. Not confirmed for your scooter.',
  serviceUuid: uuid16(0xff00),
  notifyCharacteristic: uuid16(0xff01),
  writeCharacteristic: uuid16(0xff02),
  matches({ name, services }) {
    if (services.includes(uuid16(0xff00))) return true;
    return !!name && /^(xiaoxiang|sp\d{2}[a-z]|jbd|dp\d{2}[a-z])/i.test(name);
  },
  readRequests: () => [buildReadRequest(CMD_BASIC), buildReadRequest(CMD_CELLS)],
  createDecoder: () => new JbdDecoder(),
};
