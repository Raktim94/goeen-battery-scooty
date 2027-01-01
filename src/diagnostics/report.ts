import type { DeviceInfo, GattService } from '../transport/transport';

export interface RawFrame {
  t: number;
  dir: 'rx' | 'tx';
  hex: string;
}

export interface ReportInput {
  transportLabel: string;
  device?: DeviceInfo;
  gatt?: GattService[];
  adapterTried?: { id: string; verification: string };
  decodeErrors: string[];
  frames: RawFrame[];
  includeIdentifiers: boolean;
  includeFrames: boolean;
  appVersion: string;
  now?: number;
}

/** "Goin-A4F2" -> "Goin-#AF#"-style: keep letters, hide digits and hex-looking tails. */
export function maskName(name: string | undefined): string | undefined {
  if (!name) return name;
  return name.replace(/[0-9]/g, '#').replace(/(?<=[-_ ])[A-Fa-f#]{3,}$/, (m) => '#'.repeat(m.length));
}

/** Keep only the last group of a MAC-style id; hash-like ids are cut. */
export function maskId(id: string | undefined): string | undefined {
  if (!id) return id;
  const parts = id.split(/[:-]/);
  if (parts.length === 6) return `**:**:**:**:**:${parts[5]}`;
  return id.length > 6 ? `${'*'.repeat(id.length - 4)}${id.slice(-4)}` : '****';
}

export function buildReport(i: ReportInput): string {
  const dev = i.device;
  const report = {
    generatedAt: new Date(i.now ?? Date.now()).toISOString(),
    app: { name: 'Scooter BMS Monitor', version: i.appVersion },
    note: 'Generated locally. Nothing was uploaded. Identifiers are masked unless you chose otherwise.',
    identifiersIncluded: i.includeIdentifiers,
    transport: i.transportLabel,
    device: dev
      ? {
          name: i.includeIdentifiers ? dev.name : maskName(dev.name),
          id: i.includeIdentifiers ? dev.id : maskId(dev.id),
          rssiDbm: dev.rssi,
          advertisedServices: dev.services,
        }
      : null,
    gatt: i.gatt ?? [],
    adapterTried: i.adapterTried ?? null,
    decodeErrors: i.decodeErrors.slice(-50),
    frames: i.includeFrames ? i.frames.slice(-200) : 'omitted by choice',
  };
  return JSON.stringify(report, null, 2);
}
