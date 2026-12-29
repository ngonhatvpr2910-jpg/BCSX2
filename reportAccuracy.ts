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
