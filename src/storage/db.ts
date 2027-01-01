/** Local-only history in IndexedDB. Nothing here ever leaves the device. */

export interface Sample {
  ts: number;
  soc?: number;
  voltage?: number;
  current?: number;
  power?: number;
  cellMin?: number;
  cellMax?: number;
  cellDelta?: number;
  tempMax?: number;
}

export interface Settings {
  keepHistory: boolean;
  retentionDays: number;
  sampleEverySec: number;
  efficiencyWhPerKm?: number;
  designCapacityAh?: number;
}

export const DEFAULT_SETTINGS: Settings = { keepHistory: true, retentionDays: 30, sampleEverySec: 10 };
const SETTINGS_KEY = 'scooter-bms.settings';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* fall through to defaults */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

const DB_NAME = 'scooter-bms';
const STORE = 'samples';

let dbPromise: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'ts' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local storage'));
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const addSample = (s: Sample) => tx('readwrite', (st) => st.put(s)).then(() => undefined);
export const countSamples = () => tx('readonly', (st) => st.count());
export const clearSamples = () => tx('readwrite', (st) => st.clear()).then(() => undefined);

export function samplesSince(sinceTs: number): Promise<Sample[]> {
  return tx('readonly', (st) => st.getAll(IDBKeyRange.lowerBound(sinceTs)) as IDBRequest<Sample[]>);
}

export function pruneOlderThan(days: number, now = Date.now()): Promise<void> {
  const cutoff = now - days * 86_400_000;
  return open().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        t.objectStore(STORE).delete(IDBKeyRange.upperBound(cutoff));
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      }),
  );
}
