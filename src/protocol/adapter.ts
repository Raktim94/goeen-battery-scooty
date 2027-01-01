import type { BmsPatch } from '../domain/state';

export type Verification = 'unverified' | 'verified-on-hardware';

export type DecodeEvent =
  | { kind: 'patch'; patch: BmsPatch }
  | { kind: 'error'; reason: string };

export interface Decoder {
  /** Feed raw notification bytes (may be a partial frame). */
  push(bytes: Uint8Array): DecodeEvent[];
  reset(): void;
}

/**
 * A BMS protocol adapter. MONITORING ONLY: an adapter may expose read
 * requests but must never expose anything that changes BMS settings,
 * calibration, protection limits or MOSFET state.
 */
export interface ProtocolAdapter {
  id: string;
  name: string;
  /** 'unverified' until decoded against a real pack and confirmed. */
  verification: Verification;
  summary: string;
  /** full 128-bit lowercase UUIDs of the services this adapter uses */
  serviceUuid: string;
  notifyCharacteristic: string;
  writeCharacteristic: string;
  /** Names/services that hint at this adapter. A hint is not a guarantee. */
  matches(info: { name?: string; services: string[] }): boolean;
  /** Fixed, read-only request frames sent each poll cycle. */
  readRequests(): Uint8Array[];
  createDecoder(): Decoder;
}

export const uuid16 = (n: number): string =>
  `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

export function normalizeUuid(u: string): string {
  const s = u.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return uuid16(parseInt(s, 16));
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}-0000-1000-8000-00805f9b34fb`;
  return s;
}
