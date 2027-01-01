import type { BmsPatch } from '../domain/state';

/**
 * Simulated pack for DEMO MODE ONLY. The UI must label everything fed by this
 * as simulated, and it is never written to the history database.
 */
export class Simulator {
  private t = 0;
  private soc = 78;
  private readonly cellCount = 16;
  private readonly offsets: number[];

  constructor() {
    // fixed, repeatable cell imbalance so the chart has something to show
    this.offsets = Array.from({ length: this.cellCount }, (_, i) => Math.sin(i * 1.7) * 0.006);
  }

  next(): BmsPatch {
    this.t += 1;
    // alternate: ride (discharge), coast, plug-in charge
    const phase = Math.floor(this.t / 40) % 3;
    const ride = -(9 + 7 * Math.sin(this.t / 5) + 3 * Math.sin(this.t / 1.7));
    const current = phase === 0 ? ride : phase === 1 ? -0.02 : 6.2 - Math.min(3, (this.t % 40) / 14);
    this.soc = Math.min(100, Math.max(5, this.soc + (current * 1) / 20 / 3600 * 100 * 40));
    const base = 3.2 + (this.soc / 100) * 0.95 - Math.max(0, -current) * 0.0012 + Math.max(0, current) * 0.0015;
    const cells = this.offsets.map((o) => Math.round((base + o) * 1000) / 1000);
    const voltage = cells.reduce((a, b) => a + b, 0);
    const warm = 27 + (Math.abs(current) / 25) * 9;
    return {
      soc: Math.round(this.soc),
      soh: 96,
      voltage,
      current,
      remainingAh: (this.soc / 100) * 20,
      fullAh: 20,
      cycles: 142,
      cellVoltages: cells,
      cellCount: this.cellCount,
      temps: [
        { label: 'Pack sensor 1', celsius: warm },
        { label: 'Pack sensor 2', celsius: warm - 1.6 },
        { label: 'Board', celsius: warm + 3.1 },
      ],
      chargeFet: true,
      dischargeFet: true,
      balancing: phase === 2 ? [3, 11] : [],
      protections: [
        { code: 'cell_ov', label: 'A cell is over-voltage', active: false },
        { code: 'cell_uv', label: 'A cell is under-voltage', active: false },
        { code: 'dsg_oc', label: 'Discharge current too high', active: false },
        { code: 'chg_ot', label: 'Too hot to charge', active: false },
      ],
      firmware: '1.0',
      productionDate: '2025-03-14',
    };
  }
}
