// Reporting helpers: never turn missing observations into zero or a synthetic split.
export type AttendanceObservation = { present: number; roster: number; observed: boolean };

export function attendancePercent(present: number, roster: number, observed: boolean): number | null {
  if (!observed || !Number.isFinite(present) || !Number.isFinite(roster) || roster <= 0 || present < 0 || present > roster) return null;
  return present / roster * 100;
}

export function aggregateAttendance(rows: AttendanceObservation[]): number | null {
  const valid = rows.filter(r => attendancePercent(r.present, r.roster, r.observed) !== null);
  return attendancePercent(valid.reduce((s, r) => s + r.present, 0), valid.reduce((s, r) => s + r.roster, 0), valid.length > 0);
}

export function finiteMetric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
export function roundedMetric(value: number | null, digits = 1): number | null {
  return value === null ? null : Number(value.toFixed(digits));
}
export function observedMean(values: unknown[]): number | null {
  const valid = values.map(finiteMetric).filter((v): v is number => v !== null);
  return valid.length ? valid.reduce((sum, v) => sum + v, 0) / valid.length : null;
}
export function metricLabel(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? 'Chưa có dữ liệu' : `${value.toLocaleString('vi-VN',{maximumFractionDigits:digits})}%`;
}

// Only reporting configuration; never export auth/session credentials.
export const REPORT_CONFIG_KEYS = [
  'sunhouse_auto_daily_overrides_v1', 'sunhouse_auto_daily_roster_v1',
  'sunhouse_auto_daily_cutoffs_v1', 'sunhouse_auto_daily_snapshots_v1',
  'sunhouse_daily_briefing_v1', 'sunhouse_exec_report_store_v1',
] as const;

type ConfigStore = Pick<Storage, 'getItem' | 'setItem'>;
const safeKey = (k: string) => !['__proto__', 'constructor', 'prototype'].includes(k);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function mergeMissing(existing: unknown, incoming: unknown): unknown {
  if (!isObject(existing) || !isObject(incoming)) return existing ?? incoming;
  const result: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    if (safeKey(k)) result[k] = k in result ? mergeMissing(result[k], v) : v;
  }
  return result;
}
export function readReportConfiguration(store: ConfigStore): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const k of REPORT_CONFIG_KEYS) {
    const raw = store.getItem(k);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (isObject(parsed) || Array.isArray(parsed)) result[k] = parsed;
    }
  }
  return result;
}
export function restoreReportConfiguration(store: ConfigStore, incoming: unknown, mode: 'merge' | 'overwrite'): number {
  if (!isObject(incoming)) return 0;
  let restored = 0;
  for (const k of REPORT_CONFIG_KEYS) {
    const value = incoming[k];
    if (!isObject(value) && !Array.isArray(value)) continue; // Old backups must not clear absent keys.
    const raw = store.getItem(k);
    const restoredValue = mode === 'merge' && raw !== null ? mergeMissing(JSON.parse(raw), value) : value;
    store.setItem(k, JSON.stringify(restoredValue));
    restored++;
  }
  return restored;
}

export function operationalNsldTarget(month: number, division: string): number {
  if (month < 7) return 110;
  return division === 'MLN' || division === 'RO' ? 125 : division === 'BG' ? 100 : division === 'RMA' ? 110 : 121;
}

// Compare confirmed, previously cached historical records to a fresh server snapshot.
// Do not use this on initial empty installations or on today's actively edited records.
export type SyncLog = { id: string; date: string; productId?: string; productName?: string; actualUnits?: number; equivalentFactor?: number; equivalentProducts?: number; workersCount?: number; officialWorkers?: number; seasonalWorkers?: number; hourlyActuals?: Record<string, number> };
export type HistoricalConflict = { id: string; date: string; product: string; local?: SyncLog; cloud?: SyncLog; reasons: string[] };
const syncFields = ['actualUnits', 'equivalentFactor', 'equivalentProducts', 'workersCount', 'officialWorkers', 'seasonalWorkers', 'productId'] as const;
const stableSlots = (v: Record<string, number> = {}) => JSON.stringify(Object.entries(v).filter(([,n]) => Number(n) !== 0).sort(([a],[b])=>a.localeCompare(b)));
export function reconcileHistoricalSnapshot<T extends SyncLog>(previous: T[], incoming: T[], today: string): { rows: T[]; conflicts: HistoricalConflict[] } {
  if (!previous.length) return {rows: incoming, conflicts: []};
  const before = new Map(previous.map(x=>[x.id,x]));
  const after = new Map(incoming.map(x=>[x.id,x]));
  const oldDates = new Set(previous.filter(x=>x.date < today).map(x=>x.date));
  const conflicts: HistoricalConflict[] = [];
  const disputed = new Set<string>();
  for (const [id, local] of before) {
    if (local.date >= today) continue;
    const cloud = after.get(id);
    const reasons = !cloud ? ['Không còn trên máy chủ'] : syncFields.filter(k => (local[k] ?? null) !== (cloud[k] ?? null)).map(String);
    if (cloud && stableSlots(local.hourlyActuals) !== stableSlots(cloud.hourlyActuals)) reasons.push('Sản lượng theo giờ');
    if (reasons.length) { disputed.add(id); conflicts.push({id,date:local.date, product:local.productName || local.productId || id,local,cloud,reasons}); }
  }
  for (const [id, cloud] of after) {
    if (!before.has(id) && cloud.date < today && oldDates.has(cloud.date) && Number(cloud.actualUnits) > 0) {
      disputed.add(id); conflicts.push({id,date:cloud.date,product:cloud.productName || cloud.productId || id,cloud,reasons:['Bản ghi lịch sử mới']});
    }
  }
  const rows = incoming.filter(x=>!disputed.has(x.id));
  for (const x of previous) if (disputed.has(x.id)) rows.push(x);
  return {rows,conflicts};
}
