/**
 * Domain model. Every value carries where it came from and when it was read.
 * Nothing here ever fabricates a value: absent means the BMS did not report it.
 */

export type Provenance = 'bms' | 'derived' | 'estimated';

export interface Reading<T = number> {
  value: T;
  provenance: Provenance;
  /** epoch ms when the value was last received or computed */
  at: number;
}

export interface TempSensor {
  label: string;
  celsius: number;
}

export interface ProtectionFlag {
  code: string;
  /** plain-language label */
  label: string;
  active: boolean;
}

export type Activity = 'charging' | 'discharging' | 'idle';

/** Raw values a BMS adapter can report. All optional: adapters report only what exists. */
export interface BmsValues {
  soc: number; // %
  soh: number; // %
  voltage: number; // V
  current: number; // A, positive = charging, negative = discharging
  remainingAh: number;
  fullAh: number;
  cycles: number;
  cellVoltages: number[]; // V
  temps: TempSensor[];
  protections: ProtectionFlag[];
  chargeFet: boolean; // charge MOSFET enabled
  dischargeFet: boolean;
  balancing: number[]; // 1-based cell numbers currently balancing
  cellCount: number;
  firmware: string;
  productionDate: string;
}

export type BmsPatch = Partial<BmsValues>;

export type ValueKey = keyof BmsValues;

export type BmsState = { [K in ValueKey]?: Reading<BmsValues[K]> };

export interface Profile {
  /** user-entered typical consumption, Wh per km. Without it no range is shown. */
  efficiencyWhPerKm?: number;
  /** user-entered capacity when new, Ah. Lets wear be estimated when the BMS gives no health value. */
  designCapacityAh?: number;
}

export interface Derived {
  rangeKm?: Reading;
  energyLeftWh?: Reading;
  healthEst?: Reading;
  power?: Reading;
  cellMin?: Reading;
  cellMax?: Reading;
  cellDelta?: Reading;
  activity?: Reading<Activity>;
  /** hours until empty (discharging) or full (charging) */
  timeRemainingH?: Reading;
  tempMax?: Reading;
}

export function applyPatch(state: BmsState, patch: BmsPatch, at: number): BmsState {
  const next: BmsState = { ...state };
  for (const key of Object.keys(patch) as ValueKey[]) {
    const v = patch[key];
    if (v === undefined) continue;
    (next as Record<string, Reading<unknown>>)[key] = { value: v, provenance: 'bms', at };
  }
  return next;
}

const IDLE_CURRENT_A = 0.05;

export function derive(state: BmsState, at: number, profile: Profile = {}): Derived {
  const d: Derived = {};
  const v = state.voltage;
  const i = state.current;

  if (v && i) {
    d.power = { value: v.value * i.value, provenance: 'derived', at: Math.min(v.at, i.at) };
  }

  const cells = state.cellVoltages;
  if (cells && cells.value.length > 0) {
    const vals = cells.value.filter((x) => Number.isFinite(x) && x > 0);
    if (vals.length > 0) {
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      d.cellMin = { value: min, provenance: 'derived', at: cells.at };
      d.cellMax = { value: max, provenance: 'derived', at: cells.at };
      d.cellDelta = { value: max - min, provenance: 'derived', at: cells.at };
    }
  }

  if (i) {
    const a: Activity =
      i.value > IDLE_CURRENT_A ? 'charging' : i.value < -IDLE_CURRENT_A ? 'discharging' : 'idle';
    d.activity = { value: a, provenance: 'derived', at: i.at };

    const rem: Reading | undefined =
      state.remainingAh ??
      (state.soc && state.fullAh
        ? { value: (state.soc.value / 100) * state.fullAh.value, provenance: 'derived', at: Math.min(state.soc.at, state.fullAh.at) }
        : undefined);
    const full = state.fullAh;
    if (a === 'discharging' && rem && rem.value > 0) {
      d.timeRemainingH = {
        value: rem.value / Math.abs(i.value),
        provenance: 'estimated',
        at: Math.min(i.at, rem.at),
      };
    } else if (a === 'charging' && rem && full && full.value > rem.value) {
      d.timeRemainingH = {
        value: (full.value - rem.value) / i.value,
        provenance: 'estimated',
        at: Math.min(i.at, rem.at, full.at),
      };
    }
  }

  // Energy left: prefer the BMS's own remaining amp-hours, else charge% of full capacity.
  if (v) {
    let ah: Reading | undefined = state.remainingAh;
    if (!ah && state.soc && state.fullAh)
      ah = { value: (state.soc.value / 100) * state.fullAh.value, provenance: 'derived', at: Math.min(state.soc.at, state.fullAh.at) };
    if (ah) {
      const at2 = Math.min(ah.at, v.at);
      d.energyLeftWh = { value: ah.value * v.value, provenance: 'derived', at: at2 };
      if (profile.efficiencyWhPerKm && profile.efficiencyWhPerKm > 0)
        d.rangeKm = { value: (ah.value * v.value) / profile.efficiencyWhPerKm, provenance: 'estimated', at: at2 };
    }
  }

  if (!state.soh && state.fullAh && profile.designCapacityAh && profile.designCapacityAh > 0) {
    d.healthEst = {
      value: Math.min(100, (state.fullAh.value / profile.designCapacityAh) * 100),
      provenance: 'estimated',
      at: state.fullAh.at,
    };
  }

  const t = state.temps;
  if (t && t.value.length > 0) {
    d.tempMax = {
      value: Math.max(...t.value.map((s) => s.celsius)),
      provenance: 'derived',
      at: t.at,
    };
  }
  void at;
  return d;
}

export const STALE_AFTER_MS = 6000;

export function isStale(r: Reading<unknown> | undefined, now: number): boolean {
  return !!r && now - r.at > STALE_AFTER_MS;
}

export function formatDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return '—';
  const totalMin = Math.round(hours * 60);
  if (totalMin < 1) return '< 1 min';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} h ${m.toString().padStart(2, '0')} min` : `${m} min`;
}
