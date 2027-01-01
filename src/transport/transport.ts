export interface DeviceInfo {
  id: string;
  name?: string;
  /** dBm, when the platform exposes it */
  rssi?: number;
  /** advertised service UUIDs (full 128-bit, lowercase), when known */
  services: string[];
}

export interface GattCharacteristic {
  uuid: string;
  properties: string[]; // read, write, writeNoResponse, notify, indicate
}
export interface GattService {
  uuid: string;
  characteristics: GattCharacteristic[];
}

export interface Link {
  services(): Promise<GattService[]>;
  subscribe(service: string, characteristic: string, cb: (bytes: Uint8Array) => void): Promise<void>;
  write(service: string, characteristic: string, bytes: Uint8Array): Promise<void>;
  read(service: string, characteristic: string): Promise<Uint8Array>;
  readRssi(): Promise<number | undefined>;
  disconnect(): Promise<void>;
}

export interface TransportSupport {
  ok: boolean;
  /** plain-language reason and what to do about it */
  reason?: string;
}

export interface Transport {
  id: 'web' | 'native' | 'bridge';
  label: string;
  supported(): TransportSupport;
  /**
   * Web: opens the browser's own device chooser (one device).
   * Native: scans and streams nearby devices until the signal aborts.
   */
  discover(opts: {
    onResult: (d: DeviceInfo) => void;
    signal: AbortSignal;
    optionalServices: string[];
  }): Promise<void>;
  connect(deviceId: string, onDisconnect: () => void, optionalServices: string[]): Promise<Link>;
}

/** Services commonly used by generic BMS / scooter modules, used so the browser allows inspecting them. */
export const CANDIDATE_SERVICES = [
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ffe5-0000-1000-8000-00805f9b34fb',
  '0000ffb0-0000-1000-8000-00805f9b34fb',
  '0000fe59-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  '0000180a-0000-1000-8000-00805f9b34fb',
  '0000180f-0000-1000-8000-00805f9b34fb',
  '0000181c-0000-1000-8000-00805f9b34fb',
  '0000fee0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
];

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
