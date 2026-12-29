import { auditProductionLogsForReport } from './reportDedupe';
import { attendancePercent, aggregateAttendance, roundedMetric, metricLabel } from './reportAccuracy';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { resolveProductRecord } from './remainingCalc';
import * as XLSX from 'xlsx';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Save,
  Download,
  Flag,
  X,
  Sparkles,
  ExternalLink,
  Droplet,
  Flame,
  Building,
  AlertCircle,
  Pencil,
  Users,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { INDUSTRIAL_STANDARDS, SUNHOUSE_PRODUCTS } from './data';
import {
  AttendanceRecord,
  ProductDefinition,
  ProductGroup,
  ProductionLog,
  Worker,
} from './types';
import {
  FormModelItem,
  getCanonicalProductKey,
  getStandardYearWeeks,
  resolveLogEquivalentFactor,
} from './appUtils';

export type TrackingDivisionKey = 'RO' | 'BG_RMA' | 'ALL';

type EditableMetricKey =
  | 'congChinhThuc'
  | 'congThoiVu'
  | 'slQuyDoi'
  | 'khsxNgay'
  | 'congBg'
  | 'congRma'
  | 'slQuyDoiBg'
  | 'slQuyDoiRma'
  | 'khsxNgayBg'
  | 'khsxNgayRma'
  | 'nhanSuHienHuu'
  | 'tongNhanSuDiLam'
  | 'tongNhanSuNghi';

type DayOverrideMap = Partial<Record<EditableMetricKey, number>>;
type MonthOverridesStore = Record<string, Record<string, DayOverrideMap>>; // key: `${group}_${YYYY-MM}` -> dateStr -> overrides
type CutoffsStore = Record<string, number[]>; // key: `${group}_${YYYY-MM}` -> sorted day numbers
type RosterStore = Record<string, number>; // key: `${group}_${YYYY-MM}` -> baseline daily headcount

const OVERRIDES_STORAGE_KEY = 'sunhouse_auto_daily_overrides_v1';
const CUTOFFS_STORAGE_KEY = 'sunhouse_auto_daily_cutoffs_v1';
const SNAPSHOTS_STORAGE_KEY = 'sunhouse_auto_daily_snapshots_v1';
const ROSTER_STORAGE_KEY = 'sunhouse_auto_daily_roster_v1';

const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const DIVISION_META: Record<
  TrackingDivisionKey,
  {
    shortLabel: string;
    titlePrefix: string;
    outputLabel: string;
    planLabel: string;
    accentBadge: string;
  }
> = {
  RO: {
    shortLabel: 'Nhóm RO (DCRO)',
    titlePrefix: 'Nhóm RO',
    outputLabel: 'SL QUY ĐỔI LINE CHÍNH',
    planLabel: 'SL Line Chính / KHSX Ngày',
    accentBadge: 'text-cyan-700 bg-cyan-50 border-cyan-200',
  },
  BG_RMA: {
    shortLabel: 'Nhóm BG & RMA',
    titlePrefix: 'Nhóm BG & RMA',
    outputLabel: 'SL QUY ĐỔI (BG + RMA)',
    planLabel: '(SL Bếp Ga + SL RMA) / KHSX Ngày',
    accentBadge: 'text-orange-700 bg-orange-50 border-orange-200',
  },
  ALL: {
    shortLabel: 'Tổng hợp PX LR',
    titlePrefix: 'Toàn PX LR',
    outputLabel: 'TỔNG SL QUY ĐỔI PX LR',
    planLabel: 'Tổng SL Quy Đổi / KHSX Ngày',
    accentBadge: 'text-rose-700 bg-rose-50 border-rose-200',
  },
};

export interface AutoDailyTrackingTabProps {
  productionLogs: ProductionLog[];
  monthlyPlan: Record<string, Record<string, Record<number, number>>>;
  products: ProductDefinition[];
  workers: Worker[];
  attendanceLogs: AttendanceRecord[];
  filterDivision: ProductGroup | 'ALL';
  selectedYear: number;
  selectedMonth: number;
  setSelectedYear: (y: number) => void;
  setSelectedMonth: (m: number) => void;
  formDate: string;
  formShift: string;
  formSlots: string[];
  formModelItems: FormModelItem[];
  formOfficialWorkersRO: Record<string, number>;
  formSeasonalWorkersRO: Record<string, number>;
  formOfficialWorkersBG: Record<string, number>;
  formSeasonalWorkersBG: Record<string, number>;
  formOfficialWorkersRMA: Record<string, number>;
  formSeasonalWorkersRMA: Record<string, number>;
  formOfficialCountRO: number;
  formSeasonalCountRO: number;
  formOfficialCountBG: number;
  formSeasonalCountBG: number;
  formOfficialCountRMA: number;
  formSeasonalCountRMA: number;
  formAggregates: {
    totalEqQty: number;
    totalEqQtyRO: number;
    totalEqQtyBG: number;
    totalEqQtyRMA: number;
  };
  setFormDate: (d: string) => void;
  setActiveTab: (
    tab:
      | 'dashboard'
      | 'logging'
      | 'auto-daily-tracking'
      | 'executive-summary-report'
      | 'daily-briefing'
      | 'monthly-plan'
      | 'products'
      | 'analytics'
      | 'history-data'
      | 'system-data'
      | 'weekly-report'
      | 'personnel'
      | 'imei-tracking'
  ) => void;
  showToastSuccess?: (msg: string) => void;
}

interface DayMetrics {
  dayNum: number;
  dateStr: string;
  dayHeader: string;
  dayOfWeek: number; // 0 = Sun, 4 = Thu
  isSunday: boolean;
  isToday: boolean;
  isLiveSyncedFromForm: boolean;
  hasShiftLogs: boolean;
  hasQrAttendance: boolean;
  congChinhThuc: number;
  congThoiVu: number;
  slQuyDoi: number;
  dinhMucSlTheoNs: number;
  nsldTheoNgay: number;
  khsxNgay: number;
  congBg: number;
  congRma: number;
  slQuyDoiBg: number;
  slQuyDoiRma: number;
  khsxNgayBg: number;
  khsxNgayRma: number;
  tiLeHoanThanhKhsx: number;
  nhanSuHienHuu: number;
  tongNhanSuDiLam: number;
  tongNhanSuNghi: number;
  tiLeDiLam: number | null;
  autoBase: Record<EditableMetricKey, number>;
  overrides: DayOverrideMap;
}

interface WeekColumnSummary {
  weekIndex: number;
  weekNum: number;
  startDay: number;
  endDay: number;
  headerTitle: string;
  headerRange: string;
  days: DayMetrics[];
  congChinhThuc: number;
  congThoiVu: number;
  slQuyDoi: number;
  dinhMucSlTheoNs: number;
  nsldTheoNgay: number;
  khsxNgay: number;
  congBg: number;
  congRma: number;
  slQuyDoiBg: number;
  slQuyDoiRma: number;
  khsxNgayBg: number;
  khsxNgayRma: number;
  tiLeHoanThanhKhsx: number;
  nhanSuHienHuu: number;
  nhanSuHienHuuMixed: boolean;
  nhanSuHienHuuRange: string;
  tongNhanSuDiLam: number;
  tongNhanSuNghi: number;
  tiLeDiLam: number | null;
}

function getGroupForProductDef(p?: Partial<ProductDefinition> | null): 'RO' | 'BG' | 'RMA' {
  if (!p) return 'RO';
  const name = (p.name || '').toLowerCase();
  const code = (p.code || '').toLowerCase();
  const id = (p.id || '').toLowerCase();
  if (p.group === 'RMA' || name.includes('rma') || code.includes('rma') || id.includes('rma')) {
    return 'RMA';
  }
  if (p.group === 'BG') return 'BG';
  return 'RO';
}

function getGroupForProductionLog(log: ProductionLog): 'RO' | 'BG' | 'RMA' {
  const name = (log.productName || '').toLowerCase();
  const id = (log.productId || '').toLowerCase();
  if (
    log.productGroup === 'RMA' ||
    log.lineId === 'line-rma-03' ||
    name.includes('rma') ||
    id.includes('rma')
  ) {
    return 'RMA';
  }
  if (log.productGroup === 'BG' || log.lineId === 'line-bg-02') {
    return 'BG';
  }
  return 'RO';
}

function formatDayNumber(val: number, maxDecimals = 3): string {
  if (!Number.isFinite(val) || Math.abs(val) < 1e-9) return '0';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(val * factor) / factor;
  return String(rounded);
}

function formatViNumber(val: number, maxDecimals = 1): string {
  if (!Number.isFinite(val) || Math.abs(val) < 1e-9) return '0';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(val * factor) / factor;
  return rounded.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

function formatPercent(val: number): string {
  if (!Number.isFinite(val) || Math.abs(val) < 0.05) return '0%';
  const rounded = Math.round(val * 10) / 10;
  return `${rounded.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })}%`;
}

function getDefaultCutoffs(year: number, month: number, mode: 'SUNDAY' | 'THURSDAY'): number[] {
  const daysInMonth = new Date(year, month, 0).getDate();
  const targetDow = mode === 'SUNDAY' ? 0 : 4;
  const result: number[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(year, month - 1, d).getDay() === targetDow) {
      result.push(d);
    }
  }
  return result;
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const AutoDailyTrackingTab: React.FC<AutoDailyTrackingTabProps> = ({
  productionLogs,
  monthlyPlan,
  products,
  workers,
  attendanceLogs,
  filterDivision,
  selectedYear,
  selectedMonth,
  setSelectedYear,
  setSelectedMonth,
  formDate,
  formShift,
  formSlots,
  formModelItems,
  formOfficialWorkersRO,
  formSeasonalWorkersRO,
  formOfficialWorkersBG,
  formSeasonalWorkersBG,
  formOfficialWorkersRMA,
  formSeasonalWorkersRMA,
  formOfficialCountRO,
  formSeasonalCountRO,
  formOfficialCountBG,
  formSeasonalCountBG,
  formOfficialCountRMA,
  formSeasonalCountRMA,
  formAggregates,
  setFormDate,
  setActiveTab,
  showToastSuccess,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<TrackingDivisionKey>(() => {
    if (filterDivision === 'BG' || filterDivision === 'RMA') return 'BG_RMA';
    return 'RO';
  });

  // Keep group synced when user toggles global header division filter
  useEffect(() => {
    if (filterDivision === 'BG' || filterDivision === 'RMA') setSelectedGroup('BG_RMA');
    else if (filterDivision === 'MLN') setSelectedGroup('RO');
  }, [filterDivision]);

  const [overridesStore, setOverridesStore] = useState<MonthOverridesStore>(() =>
    loadJsonStorage<MonthOverridesStore>(OVERRIDES_STORAGE_KEY, {})
  );
  const [cutoffsStore, setCutoffsStore] = useState<CutoffsStore>(() =>
    loadJsonStorage<CutoffsStore>(CUTOFFS_STORAGE_KEY, {})
  );
  const [rosterStore, setRosterStore] = useState<RosterStore>(() =>
    loadJsonStorage<RosterStore>(ROSTER_STORAGE_KEY, {})
  );
  const [rosterScope, setRosterScope] = useState<string>('MONTH');
  const [rosterInputDraft, setRosterInputDraft] = useState<string>('');
  const [isCutoffPopoverOpen, setIsCutoffPopoverOpen] = useState(false);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [editingCell, setEditingCell] = useState<{
    scope: 'day' | 'week' | 'month';
    dateStr?: string;
    weekIndex?: number;
    field: EditableMetricKey;
  } | null>(null);
  const [editDraftValue, setEditDraftValue] = useState<string>('');
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const rosterInputRef = useRef<HTMLInputElement | null>(null);
  const rosterBarRef = useRef<HTMLDivElement | null>(null);
  const cutoffPopoverRef = useRef<HTMLDivElement | null>(null);

  const monthPadded = String(selectedMonth).padStart(2, '0');
  const yearMonthKey = `${selectedYear}-${monthPadded}`;
  const scopedStorageKey = `${selectedGroup}_${yearMonthKey}`;
  const daysInMonth = useMemo(
    () => new Date(selectedYear, selectedMonth, 0).getDate(),
    [selectedYear, selectedMonth]
  );
  const monthShort = MONTH_SHORT_NAMES[selectedMonth - 1] || `T${selectedMonth}`;
  const divMeta = DIVISION_META[selectedGroup];

  // Active cutoffs for this month + group (default to Sundays if not customized)
  const activeCutoffs = useMemo(() => {
    const saved = cutoffsStore[scopedStorageKey];
    if (Array.isArray(saved) && saved.length > 0) {
      return [...saved]
        .filter((d) => d >= 1 && d <= daysInMonth)
        .sort((a, b) => a - b);
    }
    return getDefaultCutoffs(selectedYear, selectedMonth, 'SUNDAY');
  }, [cutoffsStore, scopedStorageKey, selectedYear, selectedMonth, daysInMonth]);

  const isThursdayCutoffPreset = useMemo(() => {
    const thuCutoffs = getDefaultCutoffs(selectedYear, selectedMonth, 'THURSDAY');
    return (
      thuCutoffs.length === activeCutoffs.length &&
      thuCutoffs.every((d, idx) => d === activeCutoffs[idx])
    );
  }, [selectedYear, selectedMonth, activeCutoffs]);

  const monthOverrides = overridesStore[scopedStorageKey] || {};
  const hasCustomMonthRoster = rosterStore[scopedStorageKey] !== undefined;
  const overrideCount = useMemo(() => {
    const cellCount = Object.values(monthOverrides).reduce<number>(
      (sum, dayMap) => sum + Object.keys(dayMap || {}).length,
      0
    );
    return cellCount + (hasCustomMonthRoster ? 1 : 0);
  }, [monthOverrides, hasCustomMonthRoster]);

  // Close cutoff settings popover on outside click
  useEffect(() => {
    if (!isCutoffPopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        cutoffPopoverRef.current &&
        !cutoffPopoverRef.current.contains(e.target as Node)
      ) {
        setIsCutoffPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isCutoffPopoverOpen]);

  // Focus input when inline cell editor opens
  useEffect(() => {
    if (editingCell && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingCell]);

  // Pre-build worker lookup map & group official roster sizes for fast attendance resolution
  // (RMA & BG share workforce under BG_RMA)
  const { workerById, rosterCountByGroup } = useMemo(() => {
    const byId = new Map<string, Worker>();
    const counts: Record<TrackingDivisionKey, number> = {
      RO: 0,
      BG_RMA: 0,
      ALL: 0,
    };
    workers.forEach((w) => {
      byId.set(w.id, w);
      if (w.type === 'SEASONAL') return;
      counts.ALL += 1;
      if (w.division === 'BG' || w.division === 'RMA') counts.BG_RMA += 1;
      else counts.RO += 1;
    });
    return { workerById: byId, rosterCountByGroup: counts };
  }, [workers]);

  // Group live shift form official headcount (chỉ tính nhân sự chính thức; BG & RMA dùng chung nên cộng theo từng khung giờ rồi lấy đỉnh)
  const formLivePersonCountByGroup = useMemo(() => {
    const calcOfficialPeople = (offMap: Record<string, number>): number => {
      const slotTotals = formSlots
        .map((s) => Number(offMap[s]) || 0)
        .filter((v) => v > 0);
      if (slotTotals.length === 0) return 0;
      return Math.round(Math.max(...slotTotals));
    };
    const ro = calcOfficialPeople(formOfficialWorkersRO);
    const bgRmaHourly = formSlots
      .map(
        (s) => (Number(formOfficialWorkersBG[s]) || 0) + (Number(formOfficialWorkersRMA[s]) || 0)
      )
      .filter((v) => v > 0);
    const bgRma = bgRmaHourly.length > 0 ? Math.round(Math.max(...bgRmaHourly)) : 0;
    return { RO: ro, BG_RMA: bgRma, ALL: ro + bgRma };
  }, [
    formSlots,
    formOfficialWorkersRO,
    formOfficialWorkersBG,
    formOfficialWorkersRMA,
  ]);

  // Reconcile obsolete model IDs for report display only; never mutate source logs.
  const journalAudit = useMemo(() => auditProductionLogsForReport(productionLogs.filter(log => log.date?.startsWith(yearMonthKey)), products), [productionLogs, products, yearMonthKey]);
  const relevantDuplicateIssues = journalAudit.duplicates.filter(d => selectedGroup === 'ALL' || (selectedGroup === 'RO' ? d.lineId === 'line-mln-01' : d.lineId !== 'line-mln-01'));
  // Pre-group reconciled productionLogs by dateStr for selected month
  const logsByDate = useMemo(() => {
    const map = new Map<string, ProductionLog[]>();
    journalAudit.rows.forEach((log) => {
      if (!log.date || !log.date.startsWith(yearMonthKey)) return;
      const list = map.get(log.date);
      if (list) list.push(log);
      else map.set(log.date, [log]);
    });
    return map;
  }, [journalAudit, yearMonthKey]);

  // Pre-group attendanceLogs by dateStr for selected month
  const attendanceByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord[]>();
    attendanceLogs.forEach((rec) => {
      if (!rec.date || !rec.date.startsWith(yearMonthKey)) return;
      const list = map.get(rec.date);
      if (list) list.push(rec);
      else map.set(rec.date, [rec]);
    });
    return map;
  }, [attendanceLogs, yearMonthKey]);

  // Pre-compute daily KHSX (equivalent units) split by RO / BG / RMA (keeps mockup, finished good, and RMA separate)
  const productLookup = useMemo(() => {
    const resolved = new Map<string, ProductDefinition | undefined>();
    return (prodId?: string): ProductDefinition | undefined => {
      if (!prodId) return undefined;
      if (resolved.has(prodId)) return resolved.get(prodId);
      const found =
        resolveProductRecord(prodId, products) ||
        resolveProductRecord(prodId, SUNHOUSE_PRODUCTS) ||
        undefined;
      resolved.set(prodId, found);
      return found;
    };
  }, [products]);

  const dailyKhsxMap = useMemo(() => {
    const total: Record<number, number> = {};
    const ro: Record<number, number> = {};
    const bg: Record<number, number> = {};
    const rma: Record<number, number> = {};
    const monthPlanObj = monthlyPlan[yearMonthKey];
    if (!monthPlanObj) return { total, ro, bg, rma };

    Object.entries(monthPlanObj).forEach(([planProdId, dayRecord]) => {
      if (!dayRecord || typeof dayRecord !== 'object') return;
      const prodDef = productLookup(planProdId);
      const group = getGroupForProductDef(prodDef || { id: planProdId, code: planProdId });

      const factor = resolveLogEquivalentFactor(
        {
          productId: prodDef?.id || planProdId,
          productName: prodDef?.name || planProdId,
          equivalentFactor: prodDef?.factor || 1,
        },
        products
      );

      Object.entries(dayRecord).forEach(([dayKey, rawQty]) => {
        const dayNum = Number(dayKey);
        const qty = Number(rawQty) || 0;
        if (dayNum >= 1 && dayNum <= 31 && qty > 0) {
          const eq = qty * factor;
          if (group === 'RO') ro[dayNum] = (ro[dayNum] || 0) + eq;
          else if (group === 'BG') bg[dayNum] = (bg[dayNum] || 0) + eq;
          else rma[dayNum] = (rma[dayNum] || 0) + eq;

          if (
            selectedGroup === 'ALL' ||
            (selectedGroup === 'RO' && group === 'RO') ||
            (selectedGroup === 'BG_RMA' && (group === 'BG' || group === 'RMA'))
          ) {
            total[dayNum] = (total[dayNum] || 0) + eq;
          }
        }
      });
    });
    return { total, ro, bg, rma };
  }, [monthlyPlan, yearMonthKey, products, productLookup, selectedGroup]);

  // Check if live Shift Logging form currently has unsaved data for a specific group
  const formLiveHasData = useMemo(() => {
    const hasModelOutput = (grp: 'RO' | 'BG' | 'RMA') => {
      return formModelItems.some((item) => {
        const p = productLookup(item.productId);
        if (getGroupForProductDef(p) !== grp) return false;
        return Object.values(item.hourlyActuals || {}).some((v) => (Number(v) || 0) > 0);
      });
    };

    return {
      RO:
        formOfficialCountRO > 0 ||
        formSeasonalCountRO > 0 ||
        formAggregates.totalEqQtyRO > 0 ||
        hasModelOutput('RO'),
      BG:
        formOfficialCountBG > 0 ||
        formSeasonalCountBG > 0 ||
        formAggregates.totalEqQtyBG > 0 ||
        hasModelOutput('BG'),
      RMA:
        formOfficialCountRMA > 0 ||
        formSeasonalCountRMA > 0 ||
        formAggregates.totalEqQtyRMA > 0 ||
        hasModelOutput('RMA'),
    };
  }, [
    formModelItems,
    products,
    formOfficialCountRO,
    formSeasonalCountRO,
    formAggregates,
    formOfficialCountBG,
    formSeasonalCountBG,
    formOfficialCountRMA,
    formSeasonalCountRMA,
  ]);

  // Compute day-by-day rows/columns for the entire month
  const dayColumns: DayMetrics[] = useMemo(() => {
    const todayNow = new Date();
    const todayStr = `${todayNow.getFullYear()}-${String(todayNow.getMonth() + 1).padStart(2, '0')}-${String(todayNow.getDate()).padStart(2, '0')}`;
    const result: DayMetrics[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${yearMonthKey}-${String(d).padStart(2, '0')}`;
      const dateObj = new Date(selectedYear, selectedMonth - 1, d);
      const dayOfWeek = dateObj.getDay();
      const dayHeader = `${String(d).padStart(2, '0')}-${monthShort}`;

      const rawLogs = logsByDate.get(dateStr) || [];
      const matchingLogs = rawLogs.filter((l) => {
        const grp = getGroupForProductionLog(l);
        if (selectedGroup === 'ALL') return true;
        if (selectedGroup === 'RO') return grp === 'RO';
        return grp === 'BG' || grp === 'RMA';
      });

      // Deduplicate mandays by (shift + lineId) AND track per-hour official headcount
      const shiftLineMandays = new Map<
        string,
        {
          group: 'RO' | 'BG' | 'RMA';
          shift: string;
          official: number;
          seasonal: number;
          shiftPeople: number;
          hourlyOff: Record<string, number>;
        }
      >();
      let slQuyDoiRoAuto = 0;
      let slQuyDoiBgAuto = 0;
      let slQuyDoiRmaAuto = 0;

      matchingLogs.forEach((log) => {
        const logGroup = getGroupForProductionLog(log);
        const factor = resolveLogEquivalentFactor(log, products);
        const eq =
          log.equivalentProducts !== undefined && log.equivalentProducts !== null
            ? Number(log.equivalentProducts) || 0
            : Math.round((Number(log.actualUnits) || 0) * factor);
        if (logGroup === 'BG') slQuyDoiBgAuto += eq;
        else if (logGroup === 'RMA') slQuyDoiRmaAuto += eq;
        else slQuyDoiRoAuto += eq;

        let offVal = 0;
        let seasVal = 0;
        if (log.officialWorkers !== undefined || log.seasonalWorkers !== undefined) {
          offVal = Number(log.officialWorkers) || 0;
          seasVal = Number(log.seasonalWorkers) || 0;
        } else if (log.hourlyOfficialWorkers || log.hourlySeasonalWorkers) {
          const sumOff = Object.values(log.hourlyOfficialWorkers || {}).reduce<number>(
            (a, b) => a + (Number(b) || 0),
            0
          );
          const sumSeas = Object.values(log.hourlySeasonalWorkers || {}).reduce<number>(
            (a, b) => a + (Number(b) || 0),
            0
          );
          offVal = sumOff / 8;
          seasVal = sumSeas / 8;
        } else {
          offVal = Number(log.workersCount) || 0;
        }

        // Tổng nhân sự đi làm chỉ tính nhân sự chính thức (không tính nhân sự thời vụ)
        let peopleInShift = 0;
        const officialHourlySlots = Object.values(log.hourlyOfficialWorkers || {})
          .map((v) => Number(v) || 0)
          .filter((v) => v > 0);
        if (officialHourlySlots.length > 0) {
          peopleInShift = Math.round(Math.max(...officialHourlySlots));
        } else if (log.officialWorkers !== undefined) {
          peopleInShift = Math.round(Number(log.officialWorkers) || 0);
        } else if (
          log.hourlyWorkers &&
          Object.keys(log.hourlyWorkers).length > 0 &&
          log.seasonalWorkers === undefined
        ) {
          const nonZeroSlots = Object.values(log.hourlyWorkers)
            .map((v) => Number(v) || 0)
            .filter((v) => v > 0);
          if (nonZeroSlots.length > 0) {
            peopleInShift = Math.round(Math.max(...nonZeroSlots));
          }
        } else if (offVal > 0) {
          peopleInShift = Math.round(offVal);
        }

        const hourlyOff: Record<string, number> = {};
        Object.entries(log.hourlyOfficialWorkers || {}).forEach(([slot, v]) => {
          hourlyOff[slot] = Math.max(hourlyOff[slot] || 0, Number(v) || 0);
        });

        const key = `${log.shift}_${log.lineId}`;
        const prev = shiftLineMandays.get(key);
        if (!prev) {
          shiftLineMandays.set(key, {
            group: logGroup,
            shift: log.shift,
            official: offVal,
            seasonal: seasVal,
            shiftPeople: peopleInShift,
            hourlyOff,
          });
        } else {
          const mergedHourly = { ...prev.hourlyOff };
          Object.entries(hourlyOff).forEach(([slot, v]) => {
            mergedHourly[slot] = Math.max(mergedHourly[slot] || 0, v);
          });
          shiftLineMandays.set(key, {
            group: prev.group,
            shift: prev.shift,
            official: Math.max(prev.official, offVal),
            seasonal: Math.max(prev.seasonal, seasVal),
            shiftPeople: Math.max(prev.shiftPeople, peopleInShift),
            hourlyOff: mergedHourly,
          });
        }
      });

      let congRoAuto = 0;
      let congBgOffAuto = 0;
      let congBgSeasAuto = 0;
      let congRmaOffAuto = 0;
      let congRmaSeasAuto = 0;
      let congThoiVuRoAuto = 0;
      let shiftPeopleRoAuto = 0;

      // For BG + RMA shared headcount per shift: sum hourly slots (BG[slot] + RMA[slot]) and take peak
      const bgRmaByShift = new Map<
        string,
        { slots: Record<string, number>; fallbackBg: number; fallbackRma: number }
      >();

      shiftLineMandays.forEach((v) => {
        if (v.group === 'RO') {
          congRoAuto += v.official;
          congThoiVuRoAuto += v.seasonal;
          shiftPeopleRoAuto += v.shiftPeople;
        } else {
          if (v.group === 'BG') {
            congBgOffAuto += v.official;
            congBgSeasAuto += v.seasonal;
          } else {
            congRmaOffAuto += v.official;
            congRmaSeasAuto += v.seasonal;
          }

          const entry = bgRmaByShift.get(v.shift) || {
            slots: {},
            fallbackBg: 0,
            fallbackRma: 0,
          };
          Object.entries(v.hourlyOff).forEach(([slot, cnt]) => {
            entry.slots[slot] = (entry.slots[slot] || 0) + cnt;
          });
          if (v.group === 'BG') {
            entry.fallbackBg = Math.max(entry.fallbackBg, v.shiftPeople);
          } else {
            entry.fallbackRma = Math.max(entry.fallbackRma, v.shiftPeople);
          }
          bgRmaByShift.set(v.shift, entry);
        }
      });

      let shiftPeopleBgRmaAuto = 0;
      bgRmaByShift.forEach((entry) => {
        const slotVals = Object.values(entry.slots).filter((x) => x > 0);
        if (slotVals.length > 0) {
          shiftPeopleBgRmaAuto += Math.round(Math.max(...slotVals));
        } else {
          shiftPeopleBgRmaAuto += Math.max(entry.fallbackBg, entry.fallbackRma);
        }
      });

      // Live merge from Ghi Nhật Ký Ca draft when viewing formDate and shift has no saved log for that group
      let isLiveSyncedFromForm = false;
      if (dateStr === formDate) {
        const hasSavedRo = rawLogs.some(
          (l) => l.shift === formShift && getGroupForProductionLog(l) === 'RO'
        );
        const hasSavedBg = rawLogs.some(
          (l) => l.shift === formShift && getGroupForProductionLog(l) === 'BG'
        );
        const hasSavedRma = rawLogs.some(
          (l) => l.shift === formShift && getGroupForProductionLog(l) === 'RMA'
        );

        if ((selectedGroup === 'RO' || selectedGroup === 'ALL') && !hasSavedRo && formLiveHasData.RO) {
          isLiveSyncedFromForm = true;
          congRoAuto += formOfficialCountRO;
          congThoiVuRoAuto += formSeasonalCountRO;
          slQuyDoiRoAuto += formAggregates.totalEqQtyRO;
          shiftPeopleRoAuto += formLivePersonCountByGroup.RO;
        }

        if (selectedGroup === 'BG_RMA' || selectedGroup === 'ALL') {
          let addedBgRma = false;
          if (!hasSavedBg && formLiveHasData.BG) {
            isLiveSyncedFromForm = true;
            addedBgRma = true;
            congBgOffAuto += formOfficialCountBG;
            congBgSeasAuto += formSeasonalCountBG;
            slQuyDoiBgAuto += formAggregates.totalEqQtyBG;
          }
          if (!hasSavedRma && formLiveHasData.RMA) {
            isLiveSyncedFromForm = true;
            addedBgRma = true;
            congRmaOffAuto += formOfficialCountRMA;
            congRmaSeasAuto += formSeasonalCountRMA;
            slQuyDoiRmaAuto += formAggregates.totalEqQtyRMA;
          }
          if (addedBgRma && !bgRmaByShift.has(formShift)) {
            shiftPeopleBgRmaAuto += formLivePersonCountByGroup.BG_RMA;
          }
        }
      }

      // BG_RMA uses total mandays (official + seasonal combined) directly in CÔNG BẾP GA and CÔNG RMA
      const congBgAuto = congBgOffAuto + congBgSeasAuto;
      const congRmaAuto = congRmaOffAuto + congRmaSeasAuto;

      // When viewing ALL (Tổng PX LR), also respect manual overrides entered in RO and BG_RMA tabs
      const roSubOv = selectedGroup === 'ALL' ? overridesStore[`RO_${yearMonthKey}`]?.[dateStr] || {} : {};
      const bgRmaSubOv =
        selectedGroup === 'ALL' ? overridesStore[`BG_RMA_${yearMonthKey}`]?.[dateStr] || {} : {};

      const effRoCong = roSubOv.congChinhThuc !== undefined ? roSubOv.congChinhThuc : congRoAuto;
      const effBgCongAll = bgRmaSubOv.congBg !== undefined ? bgRmaSubOv.congBg : congBgOffAuto;
      const effRmaCongAll = bgRmaSubOv.congRma !== undefined ? bgRmaSubOv.congRma : congRmaOffAuto;
      const effBgTvAll = bgRmaSubOv.congBg !== undefined ? 0 : congBgSeasAuto;
      const effRmaTvAll = bgRmaSubOv.congRma !== undefined ? 0 : congRmaSeasAuto;

      const congChinhThucAutoRaw =
        selectedGroup === 'RO'
          ? congRoAuto
          : selectedGroup === 'BG_RMA'
          ? congBgAuto + congRmaAuto
          : effRoCong + effBgCongAll + effRmaCongAll;

      const congThoiVuAuto =
        selectedGroup === 'RO'
          ? congThoiVuRoAuto
          : selectedGroup === 'BG_RMA'
          ? 0
          : (roSubOv.congThoiVu !== undefined ? roSubOv.congThoiVu : congThoiVuRoAuto) +
            effBgTvAll +
            effRmaTvAll;

      const effRoSl = roSubOv.slQuyDoi !== undefined ? roSubOv.slQuyDoi : slQuyDoiRoAuto;
      const effBgSl = bgRmaSubOv.slQuyDoiBg !== undefined ? bgRmaSubOv.slQuyDoiBg : slQuyDoiBgAuto;
      const effRmaSl = bgRmaSubOv.slQuyDoiRma !== undefined ? bgRmaSubOv.slQuyDoiRma : slQuyDoiRmaAuto;

      const slQuyDoiAutoRaw =
        selectedGroup === 'RO'
          ? slQuyDoiRoAuto
          : selectedGroup === 'BG_RMA'
          ? slQuyDoiBgAuto + slQuyDoiRmaAuto
          : effRoSl + effBgSl + effRmaSl;

      // Clean float rounding on auto sums
      const congBgAutoRound = Math.round(congBgAuto * 1000) / 1000;
      const congRmaAutoRound = Math.round(congRmaAuto * 1000) / 1000;
      const congChinhThucAuto = Math.round(congChinhThucAutoRaw * 1000) / 1000;
      const congThoiVuAutoRound = Math.round(congThoiVuAuto * 1000) / 1000;
      const slQuyDoiBgAutoRound = Math.round(slQuyDoiBgAuto * 10) / 10;
      const slQuyDoiRmaAutoRound = Math.round(slQuyDoiRmaAuto * 10) / 10;
      const slQuyDoiAuto = Math.round(slQuyDoiAutoRaw * 10) / 10;

      const khsxNgayBgAuto = Math.round((dailyKhsxMap.bg[d] || 0) * 100) / 100;
      const khsxNgayRmaAuto = Math.round((dailyKhsxMap.rma[d] || 0) * 100) / 100;
      const effRoKhsx = roSubOv.khsxNgay !== undefined ? roSubOv.khsxNgay : (dailyKhsxMap.ro[d] || 0);
      const effBgKhsx = bgRmaSubOv.khsxNgayBg !== undefined ? bgRmaSubOv.khsxNgayBg : khsxNgayBgAuto;
      const effRmaKhsx = bgRmaSubOv.khsxNgayRma !== undefined ? bgRmaSubOv.khsxNgayRma : khsxNgayRmaAuto;
      const khsxNgayAuto =
        selectedGroup === 'BG_RMA'
          ? Math.round((khsxNgayBgAuto + khsxNgayRmaAuto) * 10) / 10
          : selectedGroup === 'ALL'
          ? Math.round(effRoKhsx + effBgKhsx + effRmaKhsx)
          : Math.round(dailyKhsxMap.total[d] || 0);

      // Attendance & Current Line Roster resolution (chỉ tính nhân sự chính thức)
      const dayAttendance = attendanceByDate.get(dateStr) || [];
      const uniquePresentIds = new Set<string>();
      const roPresentIds = new Set<string>();
      const bgRmaPresentIds = new Set<string>();
      dayAttendance.forEach((rec) => {
        const w = workerById.get(rec.workerId);
        if (w && w.type === 'SEASONAL') return;
        const div = (rec.scannedDivision || w?.division || 'RO') as 'RO' | 'BG' | 'RMA';
        if (div === 'RO') roPresentIds.add(rec.workerId);
        else bgRmaPresentIds.add(rec.workerId);
        if (
          selectedGroup === 'ALL' ||
          (selectedGroup === 'RO' && div === 'RO') ||
          (selectedGroup === 'BG_RMA' && (div === 'BG' || div === 'RMA'))
        ) {
          uniquePresentIds.add(rec.workerId);
        }
      });

      const hasQrAttendance = uniquePresentIds.size > 0;
      const legacyBgRmaRoster =
        rosterStore[`BG_${yearMonthKey}`] !== undefined || rosterStore[`RMA_${yearMonthKey}`] !== undefined
          ? (rosterStore[`BG_${yearMonthKey}`] || 0) + (rosterStore[`RMA_${yearMonthKey}`] || 0)
          : undefined;
      const roMonthDefaultRoster =
        rosterStore[`RO_${yearMonthKey}`] !== undefined
          ? rosterStore[`RO_${yearMonthKey}`]
          : rosterCountByGroup.RO || 0;
      const bgRmaMonthDefaultRoster =
        rosterStore[`BG_RMA_${yearMonthKey}`] !== undefined
          ? rosterStore[`BG_RMA_${yearMonthKey}`]
          : legacyBgRmaRoster !== undefined
          ? legacyBgRmaRoster
          : rosterCountByGroup.BG_RMA || 0;
      const monthDefaultRoster =
        rosterStore[scopedStorageKey] !== undefined
          ? rosterStore[scopedStorageKey]
          : selectedGroup === 'BG_RMA' && legacyBgRmaRoster !== undefined
          ? legacyBgRmaRoster
          : selectedGroup === 'ALL' &&
            (rosterStore[`RO_${yearMonthKey}`] !== undefined ||
              rosterStore[`BG_RMA_${yearMonthKey}`] !== undefined ||
              legacyBgRmaRoster !== undefined)
          ? roMonthDefaultRoster + bgRmaMonthDefaultRoster
          : rosterCountByGroup[selectedGroup] || 0;
      const nhanSuHienHuuAuto =
        selectedGroup === 'ALL' &&
        (roSubOv.nhanSuHienHuu !== undefined || bgRmaSubOv.nhanSuHienHuu !== undefined)
          ? (roSubOv.nhanSuHienHuu !== undefined ? roSubOv.nhanSuHienHuu : roMonthDefaultRoster) +
            (bgRmaSubOv.nhanSuHienHuu !== undefined ? bgRmaSubOv.nhanSuHienHuu : bgRmaMonthDefaultRoster)
          : monthDefaultRoster;

      const shiftPeopleCombined =
        selectedGroup === 'RO'
          ? shiftPeopleRoAuto
          : selectedGroup === 'BG_RMA'
          ? shiftPeopleBgRmaAuto
          : shiftPeopleRoAuto + shiftPeopleBgRmaAuto;

      const roDiLamBase =
        roSubOv.tongNhanSuDiLam !== undefined
          ? roSubOv.tongNhanSuDiLam
          : roPresentIds.size > 0
          ? roPresentIds.size
          : shiftPeopleRoAuto;
      const bgRmaDiLamBase =
        bgRmaSubOv.tongNhanSuDiLam !== undefined
          ? bgRmaSubOv.tongNhanSuDiLam
          : bgRmaPresentIds.size > 0
          ? bgRmaPresentIds.size
          : shiftPeopleBgRmaAuto;

      const tongNhanSuDiLamAuto =
        selectedGroup === 'ALL' &&
        (roSubOv.tongNhanSuDiLam !== undefined || bgRmaSubOv.tongNhanSuDiLam !== undefined)
          ? roDiLamBase + bgRmaDiLamBase
          : hasQrAttendance
          ? uniquePresentIds.size
          : shiftPeopleCombined;

      const dayOverrides = monthOverrides[dateStr] || {};
      const congBg =
        dayOverrides.congBg !== undefined ? dayOverrides.congBg : congBgAutoRound;
      const congRma =
        dayOverrides.congRma !== undefined ? dayOverrides.congRma : congRmaAutoRound;
      const congChinhThuc =
        selectedGroup === 'BG_RMA'
          ? Math.round((congBg + congRma) * 1000) / 1000
          : dayOverrides.congChinhThuc !== undefined
          ? dayOverrides.congChinhThuc
          : congChinhThucAuto;

      const congThoiVu =
        selectedGroup === 'BG_RMA'
          ? 0
          : dayOverrides.congThoiVu !== undefined
          ? dayOverrides.congThoiVu
          : congThoiVuAutoRound;

      const slQuyDoiBg =
        dayOverrides.slQuyDoiBg !== undefined
          ? dayOverrides.slQuyDoiBg
          : slQuyDoiBgAutoRound;
      const slQuyDoiRma =
        dayOverrides.slQuyDoiRma !== undefined
          ? dayOverrides.slQuyDoiRma
          : slQuyDoiRmaAutoRound;
      const slQuyDoi =
        selectedGroup === 'BG_RMA'
          ? Math.round((slQuyDoiBg + slQuyDoiRma) * 10) / 10
          : dayOverrides.slQuyDoi !== undefined
          ? dayOverrides.slQuyDoi
          : slQuyDoiAuto;

      const khsxNgayBg =
        dayOverrides.khsxNgayBg !== undefined ? dayOverrides.khsxNgayBg : khsxNgayBgAuto;
      const khsxNgayRma =
        dayOverrides.khsxNgayRma !== undefined
          ? dayOverrides.khsxNgayRma
          : khsxNgayRmaAuto;
      const khsxNgay =
        selectedGroup === 'BG_RMA'
          ? Math.round((khsxNgayBg + khsxNgayRma) * 10) / 10
          : dayOverrides.khsxNgay !== undefined
          ? dayOverrides.khsxNgay
          : khsxNgayAuto;

      const nhanSuHienHuu =
        dayOverrides.nhanSuHienHuu !== undefined
          ? dayOverrides.nhanSuHienHuu
          : nhanSuHienHuuAuto;
      const tongNhanSuDiLam =
        dayOverrides.tongNhanSuDiLam !== undefined
          ? dayOverrides.tongNhanSuDiLam
          : tongNhanSuDiLamAuto;

      // Tổng nhân sự nghỉ = Nhân sự hiện hữu - Nhân sự đi làm
      const hasAttendanceActivity =
        tongNhanSuDiLam > 0 || dayOverrides.tongNhanSuDiLam !== undefined;
      const tongNhanSuNghiAuto =
        hasAttendanceActivity && nhanSuHienHuu > 0
          ? Math.max(0, Math.round((nhanSuHienHuu - tongNhanSuDiLam) * 10) / 10)
          : 0;

      const autoBase: Record<EditableMetricKey, number> = {
        congChinhThuc: congChinhThucAuto,
        congThoiVu: congThoiVuAutoRound,
        slQuyDoi: slQuyDoiAuto,
        khsxNgay: khsxNgayAuto,
        congBg: congBgAutoRound,
        congRma: congRmaAutoRound,
        slQuyDoiBg: slQuyDoiBgAutoRound,
        slQuyDoiRma: slQuyDoiRmaAutoRound,
        khsxNgayBg: khsxNgayBgAuto,
        khsxNgayRma: khsxNgayRmaAuto,
        nhanSuHienHuu: nhanSuHienHuuAuto,
        tongNhanSuDiLam: tongNhanSuDiLamAuto,
        tongNhanSuNghi: tongNhanSuNghiAuto,
      };

      const tongNhanSuNghi =
        dayOverrides.tongNhanSuNghi !== undefined
          ? dayOverrides.tongNhanSuNghi
          : autoBase.tongNhanSuNghi;

      const dinhMucSlTheoNs =
        Math.round((congChinhThuc + congThoiVu) * INDUSTRIAL_STANDARDS.standardQtyPerManday * 10) /
        10;
      const nsldTheoNgay =
        dinhMucSlTheoNs > 0 ? (slQuyDoi / dinhMucSlTheoNs) * 100 : 0;
      const tiLeHoanThanhKhsx = khsxNgay > 0 ? (slQuyDoi / khsxNgay) * 100 : 0;
      const tiLeDiLam = attendancePercent(tongNhanSuDiLam, nhanSuHienHuu, hasAttendanceActivity && dateStr <= todayStr && (tongNhanSuDiLam > 0 || khsxNgay > 0 || slQuyDoi > 0 || congChinhThuc + congThoiVu > 0));

      result.push({
        dayNum: d,
        dateStr,
        dayHeader,
        dayOfWeek,
        isSunday: dayOfWeek === 0,
        isToday: dateStr === todayStr,
        isLiveSyncedFromForm,
        hasShiftLogs: matchingLogs.length > 0 || isLiveSyncedFromForm,
        hasQrAttendance,
        congChinhThuc,
        congThoiVu,
        slQuyDoi,
        dinhMucSlTheoNs,
        nsldTheoNgay,
        khsxNgay,
        congBg,
        congRma,
        slQuyDoiBg,
        slQuyDoiRma,
        khsxNgayBg,
        khsxNgayRma,
        tiLeHoanThanhKhsx,
        nhanSuHienHuu,
        tongNhanSuDiLam,
        tongNhanSuNghi,
        tiLeDiLam,
        autoBase,
        overrides: dayOverrides,
      });
    }

    return result;
  }, [
    daysInMonth,
    yearMonthKey,
    scopedStorageKey,
    selectedYear,
    selectedMonth,
    monthShort,
    logsByDate,
    selectedGroup,
    products,
    formDate,
    formShift,
    formLiveHasData,
    formOfficialCountRO,
    formSeasonalCountRO,
    formOfficialCountBG,
    formSeasonalCountBG,
    formOfficialCountRMA,
    formSeasonalCountRMA,
    formAggregates,
    formLivePersonCountByGroup,
    dailyKhsxMap,
    attendanceByDate,
    workerById,
    rosterCountByGroup,
    rosterStore,
    overridesStore,
    monthOverrides,
  ]);

  // Split days into weekly groups using activeCutoffs & match standard ISO/factory week numbers
  const weekSegments: WeekColumnSummary[] = useMemo(() => {
    const standardWeeks = getStandardYearWeeks(selectedYear);
    const findWeekNum = (dateStr: string, fallbackIndex: number): number => {
      const match = standardWeeks.find((w) => w.days.some((d) => d.dateStr === dateStr));
      return match ? match.id : fallbackIndex;
    };

    const cutoffSet = new Set(activeCutoffs);
    const segments: WeekColumnSummary[] = [];
    let buffer: DayMetrics[] = [];

    const flushSegment = (days: DayMetrics[]) => {
      if (days.length === 0) return;
      const first = days[0];
      const last = days[days.length - 1];
      const weekIdx = segments.length + 1;
      const weekNum = findWeekNum(last.dateStr, weekIdx);

      const congChinhThuc = days.reduce((s, x) => s + x.congChinhThuc, 0);
      const congThoiVu = days.reduce((s, x) => s + x.congThoiVu, 0);
      const slQuyDoi = days.reduce((s, x) => s + x.slQuyDoi, 0);
      const dinhMucSlTheoNs = days.reduce((s, x) => s + x.dinhMucSlTheoNs, 0);
      const khsxNgay = days.reduce((s, x) => s + x.khsxNgay, 0);
      const congBg = days.reduce((s, x) => s + x.congBg, 0);
      const congRma = days.reduce((s, x) => s + x.congRma, 0);
      const slQuyDoiBg = days.reduce((s, x) => s + x.slQuyDoiBg, 0);
      const slQuyDoiRma = days.reduce((s, x) => s + x.slQuyDoiRma, 0);
      const khsxNgayBg = days.reduce((s, x) => s + x.khsxNgayBg, 0);
      const khsxNgayRma = days.reduce((s, x) => s + x.khsxNgayRma, 0);
      const tongNhanSuDiLam = days.reduce((s, x) => s + x.tongNhanSuDiLam, 0);
      const tongNhanSuNghi = days.reduce((s, x) => s + x.tongNhanSuNghi, 0);

      const activeWeekRosters = days
        .filter((d) => d.tongNhanSuDiLam > 0 || d.overrides.nhanSuHienHuu !== undefined || d.nhanSuHienHuu > 0)
        .map((d) => d.nhanSuHienHuu)
        .filter((v) => v > 0);
      const uniqueWeekRosters = Array.from(new Set(activeWeekRosters));
      const nhanSuHienHuu =
        activeWeekRosters.length === 0
          ? 0
          : uniqueWeekRosters.length === 1
          ? uniqueWeekRosters[0]
          : Math.round(
              (activeWeekRosters.reduce((a, b) => a + b, 0) / activeWeekRosters.length) * 10
            ) / 10;
      const nhanSuHienHuuMixed = uniqueWeekRosters.length > 1;
      const nhanSuHienHuuRange =
        uniqueWeekRosters.length > 1
          ? `${Math.min(...uniqueWeekRosters)}–${Math.max(...uniqueWeekRosters)}`
          : String(nhanSuHienHuu);

      const nsldTheoNgay = dinhMucSlTheoNs > 0 ? (slQuyDoi / dinhMucSlTheoNs) * 100 : 0;
      const tiLeHoanThanhKhsx = khsxNgay > 0 ? (slQuyDoi / khsxNgay) * 100 : 0;
      const tiLeDiLam = aggregateAttendance(days.map(d => ({ present: d.tongNhanSuDiLam, roster: d.nhanSuHienHuu, observed: d.tiLeDiLam !== null })));

      const sDD = String(first.dayNum).padStart(2, '0');
      const eDD = String(last.dayNum).padStart(2, '0');

      segments.push({
        weekIndex: weekIdx,
        weekNum,
        startDay: first.dayNum,
        endDay: last.dayNum,
        headerTitle: `W${weekNum} ${sDD} - ${eDD}/${monthShort}`,
        headerRange: `${sDD} - ${eDD}/${monthShort}`,
        days,
        congChinhThuc,
        congThoiVu,
        slQuyDoi,
        dinhMucSlTheoNs,
        nsldTheoNgay,
        khsxNgay,
        congBg,
        congRma,
        slQuyDoiBg,
        slQuyDoiRma,
        khsxNgayBg,
        khsxNgayRma,
        tiLeHoanThanhKhsx,
        nhanSuHienHuu,
        nhanSuHienHuuMixed,
        nhanSuHienHuuRange,
        tongNhanSuDiLam,
        tongNhanSuNghi,
        tiLeDiLam,
      });
    };

    dayColumns.forEach((day) => {
      buffer.push(day);
      if (cutoffSet.has(day.dayNum)) {
        flushSegment(buffer);
        buffer = [];
      }
    });
    if (buffer.length > 0) {
      flushSegment(buffer);
    }

    return segments;
  }, [dayColumns, activeCutoffs, selectedYear, monthShort]);

  // Monthly Grand Totals
  const monthlyTotals = useMemo(() => {
    const congChinhThuc = dayColumns.reduce((s, x) => s + x.congChinhThuc, 0);
    const congThoiVu = dayColumns.reduce((s, x) => s + x.congThoiVu, 0);
    const slQuyDoi = dayColumns.reduce((s, x) => s + x.slQuyDoi, 0);
    const dinhMucSlTheoNs = dayColumns.reduce((s, x) => s + x.dinhMucSlTheoNs, 0);
    const khsxNgay = dayColumns.reduce((s, x) => s + x.khsxNgay, 0);
    const congBg = dayColumns.reduce((s, x) => s + x.congBg, 0);
    const congRma = dayColumns.reduce((s, x) => s + x.congRma, 0);
    const slQuyDoiBg = dayColumns.reduce((s, x) => s + x.slQuyDoiBg, 0);
    const slQuyDoiRma = dayColumns.reduce((s, x) => s + x.slQuyDoiRma, 0);
    const khsxNgayBg = dayColumns.reduce((s, x) => s + x.khsxNgayBg, 0);
    const khsxNgayRma = dayColumns.reduce((s, x) => s + x.khsxNgayRma, 0);
    const tongNhanSuDiLam = dayColumns.reduce((s, x) => s + x.tongNhanSuDiLam, 0);
    const tongNhanSuNghi = dayColumns.reduce((s, x) => s + x.tongNhanSuNghi, 0);

    const activeMonthRosters = dayColumns.map((d) => d.nhanSuHienHuu).filter((v) => v > 0);
    const nhanSuHienHuu =
      rosterStore[scopedStorageKey] !== undefined
        ? rosterStore[scopedStorageKey]
        : activeMonthRosters.length > 0
        ? Math.round(
            (activeMonthRosters.reduce((a, b) => a + b, 0) / activeMonthRosters.length) * 10
          ) / 10
        : rosterCountByGroup[selectedGroup] || 0;

    const nsldTheoNgay = dinhMucSlTheoNs > 0 ? (slQuyDoi / dinhMucSlTheoNs) * 100 : 0;
    const tiLeHoanThanhKhsx = khsxNgay > 0 ? (slQuyDoi / khsxNgay) * 100 : 0;
    const tiLeDiLam = aggregateAttendance(dayColumns.map(d => ({ present: d.tongNhanSuDiLam, roster: d.nhanSuHienHuu, observed: d.tiLeDiLam !== null })));

    const syncedDaysCount = dayColumns.filter((d) => d.hasShiftLogs).length;

    return {
      congChinhThuc,
      congThoiVu,
      slQuyDoi,
      dinhMucSlTheoNs,
      nsldTheoNgay,
      khsxNgay,
      congBg,
      congRma,
      slQuyDoiBg,
      slQuyDoiRma,
      khsxNgayBg,
      khsxNgayRma,
      tiLeHoanThanhKhsx,
      nhanSuHienHuu,
      tongNhanSuDiLam,
      tongNhanSuNghi,
      tiLeDiLam,
      syncedDaysCount,
    };
  }, [dayColumns, rosterStore, scopedStorageKey, rosterCountByGroup, selectedGroup]);

  const scopedRosterDisplayValue = useMemo(() => {
    if (rosterScope.startsWith('WEEK:')) {
      const idx = Number(rosterScope.slice(5));
      const wk = weekSegments.find((w) => w.weekIndex === idx);
      return wk ? wk.nhanSuHienHuu : monthlyTotals.nhanSuHienHuu;
    }
    if (rosterScope.startsWith('DAY:')) {
      const dStr = rosterScope.slice(4);
      const dayMatch = dayColumns.find((d) => d.dateStr === dStr);
      return dayMatch ? dayMatch.nhanSuHienHuu : monthlyTotals.nhanSuHienHuu;
    }
    return monthlyTotals.nhanSuHienHuu;
  }, [rosterScope, weekSegments, dayColumns, monthlyTotals.nhanSuHienHuu]);

  // Keep rosterScope valid when switching months or changing weekly cutoffs
  useEffect(() => {
    if (rosterScope.startsWith('WEEK:')) {
      const idx = Number(rosterScope.slice(5));
      if (!weekSegments.some((w) => w.weekIndex === idx)) {
        setRosterScope('MONTH');
      }
    } else if (rosterScope.startsWith('DAY:')) {
      const dStr = rosterScope.slice(4);
      if (!dayColumns.some((d) => d.dateStr === dStr)) {
        setRosterScope('MONTH');
      }
    }
  }, [rosterScope, weekSegments, dayColumns]);

  // Sync toolbar NS hiện hữu draft only on scope/month/value changes, never while editing
  useEffect(() => {
    if (document.activeElement === rosterInputRef.current) return;
    setRosterInputDraft(
      scopedRosterDisplayValue > 0 ? String(scopedRosterDisplayValue) : ''
    );
  }, [rosterScope, scopedStorageKey, scopedRosterDisplayValue]);

  // Month Navigation
  const handleStepMonth = (delta: number) => {
    let nextM = selectedMonth + delta;
    let nextY = selectedYear;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    setSelectedYear(nextY);
    setSelectedMonth(nextM);
    setEditingCell(null);
  };

  const handleJumpToday = () => {
    const now = new Date();
    setSelectedYear(now.getFullYear());
    setSelectedMonth(now.getMonth() + 1);
    setEditingCell(null);
  };

  // Cutoff Actions
  const saveCutoffs = (nextCutoffs: number[]) => {
    const sorted = Array.from(new Set(nextCutoffs))
      .filter((d) => d >= 1 && d <= daysInMonth)
      .sort((a, b) => a - b);
    const updated = { ...cutoffsStore, [scopedStorageKey]: sorted };
    setCutoffsStore(updated);
    localStorage.setItem(CUTOFFS_STORAGE_KEY, JSON.stringify(updated));
  };

  const handleToggleDayCutoff = (dayNum: number) => {
    if (activeCutoffs.includes(dayNum)) {
      saveCutoffs(activeCutoffs.filter((d) => d !== dayNum));
    } else {
      saveCutoffs([...activeCutoffs, dayNum]);
    }
  };

  const handleApplyCutoffPreset = (mode: 'SUNDAY' | 'THURSDAY') => {
    saveCutoffs(getDefaultCutoffs(selectedYear, selectedMonth, mode));
    showToastSuccess?.(
      mode === 'THURSDAY'
        ? `Đã áp dụng chốt tuần vào Thứ 5 hàng tuần (Tháng ${selectedMonth}/${selectedYear})`
        : `Đã áp dụng chốt tuần vào Chủ Nhật hàng tuần (Tháng ${selectedMonth}/${selectedYear})`
    );
  };

  // Inline Editing & Roster Update Handlers
  const applyDayRosterValue = (day: DayMetrics, rawVal: string, notify = false) => {
    const trimmed = rawVal.trim();
    const nextStore = { ...overridesStore };
    const monthMap = { ...(nextStore[scopedStorageKey] || {}) };
    const dayMap = { ...(monthMap[day.dateStr] || {}) };

    if (trimmed === '') {
      delete dayMap.nhanSuHienHuu;
    } else {
      const parsed = Number(trimmed.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) return;
      if (Math.abs(parsed - day.autoBase.nhanSuHienHuu) < 1e-6) {
        delete dayMap.nhanSuHienHuu;
      } else {
        dayMap.nhanSuHienHuu = parsed;
      }
      if (notify) {
        showToastSuccess?.(
          `Đã cập nhật Nhân sự hiện hữu ngày ${day.dayHeader} = ${parsed} người.`
        );
      }
    }

    if (Object.keys(dayMap).length === 0) delete monthMap[day.dateStr];
    else monthMap[day.dateStr] = dayMap;

    if (Object.keys(monthMap).length === 0) delete nextStore[scopedStorageKey];
    else nextStore[scopedStorageKey] = monthMap;

    setOverridesStore(nextStore);
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextStore));
  };

  const applyWeekRosterValue = (week: WeekColumnSummary, rawVal: string, notify = true) => {
    const trimmed = rawVal.trim();
    const nextStore = { ...overridesStore };
    const monthMap = { ...(nextStore[scopedStorageKey] || {}) };

    if (trimmed === '') {
      week.days.forEach((day) => {
        const dayMap = { ...(monthMap[day.dateStr] || {}) };
        delete dayMap.nhanSuHienHuu;
        if (Object.keys(dayMap).length === 0) delete monthMap[day.dateStr];
        else monthMap[day.dateStr] = dayMap;
      });
    } else {
      const parsed = Number(trimmed.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) return;
      week.days.forEach((day) => {
        const dayMap = { ...(monthMap[day.dateStr] || {}) };
        if (Math.abs(parsed - day.autoBase.nhanSuHienHuu) < 1e-6) {
          delete dayMap.nhanSuHienHuu;
        } else {
          dayMap.nhanSuHienHuu = parsed;
        }
        if (Object.keys(dayMap).length === 0) delete monthMap[day.dateStr];
        else monthMap[day.dateStr] = dayMap;
      });
      if (notify) {
        showToastSuccess?.(
          `Đã cập nhật Nhân sự hiện hữu Tuần W${week.weekNum} (${week.headerRange}) = ${parsed} người.`
        );
      }
    }

    if (Object.keys(monthMap).length === 0) delete nextStore[scopedStorageKey];
    else nextStore[scopedStorageKey] = monthMap;

    setOverridesStore(nextStore);
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextStore));
  };

  const applyMonthRosterValue = (rawVal: string, notify = true) => {
    const trimmed = rawVal.trim();
    const nextRosterStore = { ...rosterStore };
    const nextOverrides = { ...overridesStore };
    const monthMap = { ...(nextOverrides[scopedStorageKey] || {}) };

    // Clear per-day nhanSuHienHuu overrides so whole month aligns cleanly to baseline
    Object.keys(monthMap).forEach((dStr) => {
      const dayMap = { ...(monthMap[dStr] || {}) };
      delete dayMap.nhanSuHienHuu;
      if (Object.keys(dayMap).length === 0) delete monthMap[dStr];
      else monthMap[dStr] = dayMap;
    });

    if (trimmed === '') {
      delete nextRosterStore[scopedStorageKey];
      if (notify) {
        showToastSuccess?.(
          `Đã đưa Nhân sự hiện hữu Tháng ${monthPadded}/${selectedYear} về danh sách gốc.`
        );
      }
    } else {
      const parsed = Number(trimmed.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) return;
      nextRosterStore[scopedStorageKey] = parsed;
      if (notify) {
        showToastSuccess?.(
          `Đã cập nhật Nhân sự hiện hữu Tháng ${monthPadded}/${selectedYear} = ${parsed} người.`
        );
      }
    }

    if (Object.keys(monthMap).length === 0) delete nextOverrides[scopedStorageKey];
    else nextOverrides[scopedStorageKey] = monthMap;

    setRosterStore(nextRosterStore);
    localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(nextRosterStore));
    setOverridesStore(nextOverrides);
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextOverrides));
  };

  const handleApplyToolbarRoster = (overrideRawVal?: string) => {
    const valToApply = overrideRawVal !== undefined ? overrideRawVal : rosterInputDraft;
    if (rosterScope === 'MONTH') {
      applyMonthRosterValue(valToApply, true);
      return;
    }
    if (rosterScope.startsWith('WEEK:')) {
      const weekIdx = Number(rosterScope.slice(5));
      const wk = weekSegments.find((w) => w.weekIndex === weekIdx);
      if (wk) applyWeekRosterValue(wk, valToApply, true);
      return;
    }
    if (rosterScope.startsWith('DAY:')) {
      const dStr = rosterScope.slice(4);
      const dayMatch = dayColumns.find((d) => d.dateStr === dStr);
      if (dayMatch) applyDayRosterValue(dayMatch, valToApply, true);
    }
  };

  const handleStepToolbarRoster = (delta: number) => {
    const trimmed = rosterInputDraft.trim();
    const parsed = Number(trimmed.replace(',', '.'));
    const base =
      trimmed !== '' && !Number.isNaN(parsed) ? parsed : scopedRosterDisplayValue;
    const nextVal = Math.max(0, Math.round((base + delta) * 10) / 10);
    const nextStr = String(nextVal);
    setRosterInputDraft(nextStr);
    handleApplyToolbarRoster(nextStr);
  };

  const startCellEdit = (day: DayMetrics, field: EditableMetricKey) => {
    setEditingCell({ scope: 'day', dateStr: day.dateStr, field });
    setEditDraftValue(String(day[field]));
  };

  const startWeekRosterEdit = (week: WeekColumnSummary) => {
    setEditingCell({
      scope: 'week',
      weekIndex: week.weekIndex,
      field: 'nhanSuHienHuu',
    });
    setEditDraftValue(week.nhanSuHienHuu > 0 ? String(week.nhanSuHienHuu) : '');
  };

  const startMonthRosterEdit = () => {
    setEditingCell({ scope: 'month', field: 'nhanSuHienHuu' });
    setEditDraftValue(
      monthlyTotals.nhanSuHienHuu > 0 ? String(monthlyTotals.nhanSuHienHuu) : ''
    );
  };

  const commitCellEdit = (day: DayMetrics, field: EditableMetricKey) => {
    const trimmed = editDraftValue.trim();
    const nextStore = { ...overridesStore };
    const monthMap = { ...(nextStore[scopedStorageKey] || {}) };
    const dayMap = { ...(monthMap[day.dateStr] || {}) };

    if (trimmed === '') {
      // Empty clears override and restores live auto-sync
      delete dayMap[field];
    } else {
      const parsed = Number(trimmed.replace(',', '.'));
      if (!Number.isNaN(parsed) && parsed >= 0) {
        if (Math.abs(parsed - day.autoBase[field]) < 1e-6) {
          delete dayMap[field];
        } else {
          dayMap[field] = parsed;
        }
      }
    }

    if (Object.keys(dayMap).length === 0) {
      delete monthMap[day.dateStr];
    } else {
      monthMap[day.dateStr] = dayMap;
    }

    if (Object.keys(monthMap).length === 0) {
      delete nextStore[scopedStorageKey];
    } else {
      nextStore[scopedStorageKey] = monthMap;
    }

    setOverridesStore(nextStore);
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextStore));
    setEditingCell(null);
  };

  const commitWeekRosterEdit = (week: WeekColumnSummary) => {
    applyWeekRosterValue(week, editDraftValue, true);
    setEditingCell(null);
  };

  const commitMonthRosterEdit = () => {
    applyMonthRosterValue(editDraftValue, true);
    setEditingCell(null);
  };

  const handleRestoreOrigin = () => {
    const nextStore = { ...overridesStore };
    delete nextStore[scopedStorageKey];
    setOverridesStore(nextStore);
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextStore));

    const nextRosterStore = { ...rosterStore };
    delete nextRosterStore[scopedStorageKey];
    setRosterStore(nextRosterStore);
    localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(nextRosterStore));

    setConfirmRestoreOpen(false);
    showToastSuccess?.(
      `Đã khôi phục toàn bộ số liệu gốc tự động từ Nhật ký ca & KHSX cho ${divMeta.titlePrefix} Tháng ${selectedMonth}/${selectedYear}!`
    );
  };

  const handleSaveMonthData = () => {
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(overridesStore));
    localStorage.setItem(CUTOFFS_STORAGE_KEY, JSON.stringify(cutoffsStore));
    localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(rosterStore));
    const existingSnapshots = loadJsonStorage<Record<string, unknown>>(SNAPSHOTS_STORAGE_KEY, {});
    existingSnapshots[scopedStorageKey] = {
      updatedAt: new Date().toISOString(),
      group: selectedGroup,
      year: selectedYear,
      month: selectedMonth,
      totals: monthlyTotals,
    };
    localStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(existingSnapshots));
    showToastSuccess?.(
      `Đã lưu dữ liệu ${divMeta.titlePrefix} Tháng ${monthPadded}/${selectedYear} thành công!`
    );
  };

  const handleOpenShiftLogForDay = (dateStr: string) => {
    setFormDate(dateStr);
    setActiveTab('logging');
  };

  // Excel Export matching exact visual columns
  const handleExportExcel = () => {
    const headerRow: (string | number)[] = ['CHỈ TIÊU / NGÀY'];
    weekSegments.forEach((week) => {
      week.days.forEach((d) => {
        headerRow.push(d.isSunday ? `${d.dayHeader} (CN)` : d.dayHeader);
      });
      headerRow.push(week.headerTitle);
    });
    headerRow.push(`TỔNG T${monthPadded}`);

    const buildRow = (
      label: string,
      getDayVal: (d: DayMetrics) => string | number,
      getWeekVal: (w: WeekColumnSummary) => string | number,
      totalVal: string | number
    ) => {
      const r: (string | number)[] = [label];
      weekSegments.forEach((week) => {
        week.days.forEach((d) => r.push(getDayVal(d)));
        r.push(getWeekVal(week));
      });
      r.push(totalVal);
      return r;
    };

    const aoa: (string | number)[][] = [
      [`${divMeta.titlePrefix} – BẢNG THEO DÕI NĂNG SUẤT & CÔNG (THÁNG ${monthPadded}/${selectedYear})`],
      [`Định mức SL theo NS = SUM(Công) × ${INDUSTRIAL_STANDARDS.standardQtyPerManday}`],
      [],
      headerRow,
      ...(selectedGroup === 'BG_RMA'
        ? [
            buildRow(
              'CÔNG BẾP GA',
              (d) => Number(d.congBg.toFixed(3)),
              (w) => Number(w.congBg.toFixed(1)),
              Number(monthlyTotals.congBg.toFixed(1))
            ),
            buildRow(
              'CÔNG RMA',
              (d) => Number(d.congRma.toFixed(3)),
              (w) => Number(w.congRma.toFixed(1)),
              Number(monthlyTotals.congRma.toFixed(1))
            ),
            buildRow(
              'SẢN LƯỢNG QUY ĐỔI Bếp Ga',
              (d) => Number(d.slQuyDoiBg.toFixed(2)),
              (w) => Number(w.slQuyDoiBg.toFixed(1)),
              Number(monthlyTotals.slQuyDoiBg.toFixed(1))
            ),
            buildRow(
              'SẢN LƯỢNG QUY ĐỔI RMA',
              (d) => Number(d.slQuyDoiRma.toFixed(2)),
              (w) => Number(w.slQuyDoiRma.toFixed(1)),
              Number(monthlyTotals.slQuyDoiRma.toFixed(1))
            ),
            buildRow(
              'ĐỊNH MỨC SL THEO NS',
              (d) => Number(d.dinhMucSlTheoNs.toFixed(1)),
              (w) => Number(w.dinhMucSlTheoNs.toFixed(1)),
              Number(monthlyTotals.dinhMucSlTheoNs.toFixed(1))
            ),
            buildRow(
              'NSLĐ THEO NGÀY (%)',
              (d) => Number(d.nsldTheoNgay.toFixed(1)),
              (w) => Number(w.nsldTheoNgay.toFixed(1)),
              Number(monthlyTotals.nsldTheoNgay.toFixed(1))
            ),
            buildRow(
              'KHSX NGÀY BG',
              (d) => Number(d.khsxNgayBg.toFixed(2)),
              (w) => Number(w.khsxNgayBg.toFixed(1)),
              Number(monthlyTotals.khsxNgayBg.toFixed(1))
            ),
            buildRow(
              'KHSX NGÀY RMA',
              (d) => Number(d.khsxNgayRma.toFixed(2)),
              (w) => Number(w.khsxNgayRma.toFixed(1)),
              Number(monthlyTotals.khsxNgayRma.toFixed(1))
            ),
            buildRow(
              'KHSX NGÀY (= BG + RMA)',
              (d) => Number(d.khsxNgay.toFixed(1)),
              (w) => Number(w.khsxNgay.toFixed(1)),
              Number(monthlyTotals.khsxNgay.toFixed(1))
            ),
            buildRow(
              'TỈ LỆ HOÀN THÀNH KHSX (%)',
              (d) => Number(d.tiLeHoanThanhKhsx.toFixed(1)),
              (w) => Number(w.tiLeHoanThanhKhsx.toFixed(1)),
              Number(monthlyTotals.tiLeHoanThanhKhsx.toFixed(1))
            ),
          ]
        : [
            buildRow(
              'CÔNG CHÍNH THỨC',
              (d) => Number(d.congChinhThuc.toFixed(3)),
              (w) => Number(w.congChinhThuc.toFixed(1)),
              Number(monthlyTotals.congChinhThuc.toFixed(1))
            ),
            buildRow(
              'CÔNG THỜI VỤ',
              (d) => Number(d.congThoiVu.toFixed(3)),
              (w) => Number(w.congThoiVu.toFixed(1)),
              Number(monthlyTotals.congThoiVu.toFixed(1))
            ),
            buildRow(
              divMeta.outputLabel,
              (d) => Number(d.slQuyDoi.toFixed(1)),
              (w) => Number(w.slQuyDoi.toFixed(1)),
              Number(monthlyTotals.slQuyDoi.toFixed(1))
            ),
            buildRow(
              'ĐỊNH MỨC SL THEO NS',
              (d) => Number(d.dinhMucSlTheoNs.toFixed(1)),
              (w) => Number(w.dinhMucSlTheoNs.toFixed(1)),
              Number(monthlyTotals.dinhMucSlTheoNs.toFixed(1))
            ),
            buildRow(
              'NSLĐ THEO NGÀY (%)',
              (d) => Number(d.nsldTheoNgay.toFixed(1)),
              (w) => Number(w.nsldTheoNgay.toFixed(1)),
              Number(monthlyTotals.nsldTheoNgay.toFixed(1))
            ),
            buildRow(
              'KHSX NGÀY',
              (d) => Number(d.khsxNgay.toFixed(0)),
              (w) => Number(w.khsxNgay.toFixed(0)),
              Number(monthlyTotals.khsxNgay.toFixed(0))
            ),
            buildRow(
              'TỈ LỆ HOÀN THÀNH KHSX (%)',
              (d) => Number(d.tiLeHoanThanhKhsx.toFixed(1)),
              (w) => Number(w.tiLeHoanThanhKhsx.toFixed(1)),
              Number(monthlyTotals.tiLeHoanThanhKhsx.toFixed(1))
            ),
          ]),
      buildRow(
        'NHÂN SỰ HIỆN HỮU',
        (d) => d.nhanSuHienHuu,
        (w) => w.nhanSuHienHuu,
        monthlyTotals.nhanSuHienHuu
      ),
      buildRow(
        selectedGroup === 'BG_RMA' ? 'TỔNG NHÂN SỰ LINE' : 'TỔNG NHÂN SỰ LINE ĐI LÀM',
        (d) => d.tongNhanSuDiLam,
        (w) => w.tongNhanSuDiLam,
        monthlyTotals.tongNhanSuDiLam
      ),
      buildRow(
        selectedGroup === 'BG_RMA' ? 'Nhân sự nghỉ' : 'TỔNG NHÂN SỰ NGHỈ',
        (d) => d.tongNhanSuNghi,
        (w) => w.tongNhanSuNghi,
        monthlyTotals.tongNhanSuNghi
      ),
      buildRow(
        'TỈ LỆ ĐI LÀM (%)',
        (d) => roundedMetric(d.tiLeDiLam) ?? "Chưa có dữ liệu",
        (w) => roundedMetric(w.tiLeDiLam) ?? "Chưa có dữ liệu",
        roundedMetric(monthlyTotals.tiLeDiLam) ?? "Chưa có dữ liệu"
      ),
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 30 },
      ...Array.from({ length: headerRow.length - 1 }).map(() => ({ wch: 13 })),
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `NSLD_${selectedGroup}_T${monthPadded}`);
    XLSX.writeFile(
      wb,
      `Theo_doi_NSLD_Cong_${selectedGroup}_T${monthPadded}_${selectedYear}.xlsx`
    );
    showToastSuccess?.(
      `Đã xuất file Excel Bảng theo dõi NSLĐ & Công (${divMeta.titlePrefix} T${monthPadded}/${selectedYear})!`
    );
  };

  // Render helper for inline editable metric cell
  const renderEditableDayCell = (
    day: DayMetrics,
    field: EditableMetricKey,
    rowIsLightBg = true
  ) => {
    const isEditing =
      editingCell?.scope === 'day' &&
      editingCell?.dateStr === day.dateStr &&
      editingCell?.field === field;
    const hasOverride = day.overrides[field] !== undefined;
    const val = day[field];

    const sundayCellClass = day.isSunday
      ? 'bg-yellow-100/90 text-amber-950 font-bold'
      : rowIsLightBg
      ? 'bg-white text-slate-800'
      : 'bg-slate-50/70 text-slate-800';

    if (isEditing) {
      return (
        <td
          key={`${day.dateStr}_${field}`}
          className={`p-1 border-r border-slate-200 text-center min-w-[78px] ${
            day.isSunday ? 'bg-yellow-100' : 'bg-indigo-50'
          }`}
        >
          <input
            ref={editInputRef}
            type="number"
            step="any"
            value={editDraftValue}
            onChange={(e) => setEditDraftValue(e.target.value)}
            onBlur={() => commitCellEdit(day, field)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitCellEdit(day, field);
              } else if (e.key === 'Escape') {
                setEditingCell(null);
              }
            }}
            aria-label={`Chỉnh sửa ${field} ngày ${day.dayHeader}`}
            className="w-full px-1.5 py-1 text-center text-xs font-mono font-bold tabular-nums bg-white text-slate-900 border-2 border-indigo-500 rounded outline-none shadow-sm"
          />
        </td>
      );
    }

    return (
      <td
        key={`${day.dateStr}_${field}`}
        onClick={() => startCellEdit(day, field)}
        title={
          hasOverride
            ? `Đã chỉnh sửa thủ công (Giá trị tự động: ${formatDayNumber(
                day.autoBase[field]
              )}). Nhấp để sửa hoặc xóa trống để về gốc.`
            : `Tự động đồng bộ (${formatDayNumber(
                day.autoBase[field]
              )}). Nhấp để chỉnh sửa trực tiếp.`
        }
        className={`relative px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono tabular-nums cursor-pointer transition-colors hover:bg-indigo-50/70 select-none ${sundayCellClass} ${
          hasOverride ? 'ring-1 ring-inset ring-indigo-300 font-bold text-indigo-800' : ''
        }`}
      >
        {hasOverride && (
          <span
            className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-indigo-500"
            aria-hidden="true"
          />
        )}
        {formatDayNumber(val)}
      </td>
    );
  };

  return (
    <motion.div
      key="auto-daily-tracking"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.2 }}
      className="space-y-4"
    >
      {/* MAIN CONTAINER CARD */}
      <div className="auto-tracking-shell rounded-xl overflow-hidden border border-slate-300 shadow-xl bg-white">
        {/* COMPACT HIGH-CONTRAST HEADER */}
        <div className="auto-tracking-header bg-indigo-950 text-white px-5 py-3.5 space-y-3">
          {/* Row 1: Clean Title + Division Switcher + Month Nav */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base md:text-lg font-black tracking-wide text-white">
              {divMeta.titlePrefix} – BẢNG THEO DÕI NĂNG SUẤT &amp; CÔNG (THÁNG{' '}
              {monthPadded}/{selectedYear})
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center bg-white/10 border border-white/25 rounded-lg p-1 gap-1">
                <button
                  type="button"
                  data-tone={selectedGroup === 'RO' ? 'solid-dark' : 'ghost'}
                  onClick={() => setSelectedGroup('RO')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedGroup === 'RO'
                      ? 'bg-cyan-300 text-slate-950 shadow'
                      : 'text-white hover:bg-white/20'
                  }`}
                >
                  <Droplet className="w-3.5 h-3.5" />
                  <span>Nhóm RO</span>
                </button>
                <button
                  type="button"
                  data-tone={selectedGroup === 'BG_RMA' ? 'solid-dark' : 'ghost'}
                  onClick={() => setSelectedGroup('BG_RMA')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedGroup === 'BG_RMA'
                      ? 'bg-orange-300 text-slate-950 shadow'
                      : 'text-white hover:bg-white/20'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>Nhóm BG &amp; RMA</span>
                </button>
                <button
                  type="button"
                  data-tone={selectedGroup === 'ALL' ? 'solid-white' : 'ghost'}
                  onClick={() => setSelectedGroup('ALL')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedGroup === 'ALL'
                      ? 'bg-rose-600 text-white shadow'
                      : 'text-white hover:bg-white/20'
                  }`}
                >
                  <Building className="w-3.5 h-3.5" />
                  <span>Tổng PX LR</span>
                </button>
              </div>

              {/* Month Navigation (< Hôm nay >) */}
              <div className="inline-flex items-center bg-white text-indigo-950 rounded-lg shadow-sm border border-white/40 overflow-hidden shrink-0">
                <button
                  type="button"
                  data-tone="nav-light"
                  onClick={() => handleStepMonth(-1)}
                  title="Tháng trước"
                  className="px-2.5 py-1.5 hover:bg-slate-100 text-indigo-950 transition cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  data-tone="nav-light"
                  onClick={handleJumpToday}
                  className="px-3 py-1.5 text-xs font-extrabold text-indigo-950 hover:bg-indigo-50 border-x border-slate-200 transition cursor-pointer whitespace-nowrap"
                >
                  Hôm nay
                </button>
                <button
                  type="button"
                  data-tone="nav-light"
                  onClick={() => handleStepMonth(1)}
                  title="Tháng sau"
                  className="px-2.5 py-1.5 hover:bg-slate-100 text-indigo-950 transition cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Row 2: Essential Actions Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-tone="solid-dark"
                onClick={() =>
                  handleApplyCutoffPreset(isThursdayCutoffPreset ? 'SUNDAY' : 'THURSDAY')
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-300 hover:bg-amber-200 text-slate-950 text-xs font-extrabold transition shadow-sm cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-rose-700" />
                <span>
                  {isThursdayCutoffPreset
                    ? `Chốt Chủ Nhật (${getDefaultCutoffs(selectedYear, selectedMonth, 'SUNDAY').length} tuần)`
                    : `Chốt Thứ 5 (W${weekSegments[0]?.weekNum ?? ''})`}
                </span>
              </button>

              {/* Cutoff Config Popover */}
              <div className="relative" ref={cutoffPopoverRef}>
                <button
                  type="button"
                  data-tone="ghost"
                  onClick={() => setIsCutoffPopoverOpen((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold transition shadow-sm cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Cài đặt ngày chốt tuần ({weekSegments.length} tuần)</span>
                </button>

                <AnimatePresence>
                  {isCutoffPopoverOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 6 }}
                      className="absolute left-0 top-full mt-2 z-50 w-80 bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-xs font-black uppercase text-slate-800">
                          Chọn ngày chốt tuần (T{monthPadded}/{selectedYear})
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsCutoffPopoverOpen(false)}
                          className="p-1 hover:bg-slate-100 rounded text-slate-500 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleApplyCutoffPreset('SUNDAY')}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold cursor-pointer"
                        >
                          Chốt Chủ Nhật
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyCutoffPreset('THURSDAY')}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-950 text-[11px] font-bold cursor-pointer"
                        >
                          Chốt Thứ 5
                        </button>
                      </div>

                      <div className="grid grid-cols-7 gap-1 pt-1">
                        {dayColumns.map((d) => {
                          const isCutoff = activeCutoffs.includes(d.dayNum);
                          return (
                            <button
                              key={d.dayNum}
                              type="button"
                              onClick={() => handleToggleDayCutoff(d.dayNum)}
                              className={`py-1 rounded text-[11px] font-mono font-bold transition cursor-pointer ${
                                isCutoff
                                  ? 'bg-amber-500 text-white shadow-sm'
                                  : d.isSunday
                                  ? 'bg-yellow-100 text-amber-950 hover:bg-yellow-200'
                                  : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                              }`}
                            >
                              {d.dayNum}
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Restore Origin */}
              <div className="relative">
                <button
                  type="button"
                  data-tone="ghost"
                  onClick={() => {
                    if (overrideCount === 0) {
                      showToastSuccess?.(
                        `Bảng đang hiển thị 100% số liệu gốc tự động đồng bộ từ Nhật ký ca.`
                      );
                    } else {
                      setConfirmRestoreOpen((prev) => !prev);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    Khôi phục gốc T{selectedMonth}
                    {overrideCount > 0 ? ` (${overrideCount})` : ''}
                  </span>
                </button>

                {confirmRestoreOpen && (
                  <div className="absolute left-0 top-full mt-2 z-50 w-72 bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2 text-xs text-slate-700">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Xóa <strong>{overrideCount}</strong> ô chỉnh sửa thủ công và đồng bộ
                        lại theo Nhật ký ca Tháng {selectedMonth}?
                      </span>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreOpen(false)}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={handleRestoreOrigin}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer"
                      >
                        Xác nhận
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Save Month Snapshot */}
              <button
                type="button"
                data-tone="solid-dark"
                onClick={handleSaveMonthData}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition shadow-sm cursor-pointer whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu Dữ Liệu Tháng {selectedMonth}</span>
              </button>

              {/* Export Excel */}
              <button
                type="button"
                data-tone="solid-dark"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black transition shadow-sm cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Xuất Excel</span>
              </button>
              {/* Quick Current Roster Input (Day / Week / Month) */}
              <div
                ref={rosterBarRef}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/15 border border-white/30 shrink-0"
              >
                <Users className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="text-xs font-bold text-white whitespace-nowrap">
                  NS hiện hữu:
                </span>
                <div className="roster-stepper inline-flex items-center rounded overflow-hidden border border-slate-300 bg-white">
                  <button
                    type="button"
                    data-tone="nav-light"
                    onClick={() => handleStepToolbarRoster(-1)}
                    title="Giảm 1 nhân sự"
                    aria-label="Giảm 1 nhân sự hiện hữu"
                    className="px-2 py-0.5 text-xs font-black bg-slate-100 hover:bg-slate-200 text-slate-900 border-r border-slate-300 cursor-pointer select-none"
                  >
                    -
                  </button>
                  <input
                    ref={rosterInputRef}
                    type="text"
                    inputMode="decimal"
                    value={rosterInputDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^[0-9]*([.,][0-9]*)?$/.test(val)) {
                        setRosterInputDraft(val);
                      }
                    }}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      const nextTarget = e.relatedTarget as Node | null;
                      if (nextTarget && rosterBarRef.current?.contains(nextTarget)) return;
                      const trimmed = rosterInputDraft.trim();
                      const parsed = Number(trimmed.replace(',', '.'));
                      if (
                        trimmed !== '' &&
                        !Number.isNaN(parsed) &&
                        parsed >= 0 &&
                        Math.abs(parsed - scopedRosterDisplayValue) > 1e-6
                      ) {
                        handleApplyToolbarRoster(trimmed);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleApplyToolbarRoster();
                        rosterInputRef.current?.blur();
                      } else if (e.key === 'Escape') {
                        setRosterInputDraft(
                          scopedRosterDisplayValue > 0
                            ? String(scopedRosterDisplayValue)
                            : ''
                        );
                        rosterInputRef.current?.blur();
                      }
                    }}
                    placeholder="0"
                    aria-label="Nhập nhân sự hiện hữu"
                    className="w-16 text-center font-mono font-bold tabular-nums !border-0 !rounded-none"
                  />
                  <button
                    type="button"
                    data-tone="nav-light"
                    onClick={() => handleStepToolbarRoster(1)}
                    title="Tăng 1 nhân sự"
                    aria-label="Tăng 1 nhân sự hiện hữu"
                    className="px-2 py-0.5 text-xs font-black bg-slate-100 hover:bg-slate-200 text-slate-900 border-l border-slate-300 cursor-pointer select-none"
                  >
                    +
                  </button>
                </div>
                <select
                  value={rosterScope}
                  onChange={(e) => setRosterScope(e.target.value)}
                  aria-label="Phạm vi cập nhật nhân sự hiện hữu"
                  className="rounded font-bold max-w-[165px]"
                >
                  <option value="MONTH">Cả tháng T{selectedMonth}</option>
                  {weekSegments.map((w) => (
                    <option key={`opt_w_${w.weekIndex}`} value={`WEEK:${w.weekIndex}`}>
                      Tuần W{w.weekNum} ({w.headerRange})
                    </option>
                  ))}
                  {dayColumns.map((d) => (
                    <option key={`opt_d_${d.dateStr}`} value={`DAY:${d.dateStr}`}>
                      Ngày {d.dayHeader}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-tone="solid-dark"
                  onClick={() => handleApplyToolbarRoster()}
                  className="px-2.5 py-1 rounded bg-cyan-300 hover:bg-cyan-200 text-slate-950 text-xs font-black transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  Áp dụng
                </button>
              </div>
            </div>

            <button
              type="button"
              data-tone="ghost"
              onClick={() => setActiveTab('logging')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Mở Ghi Nhật Ký Ca</span>
            </button>
          </div>
        </div>

        {relevantDuplicateIssues.length > 0 && <details className="border-b border-amber-400 bg-amber-50 px-4 py-2 text-amber-950">
          <summary className="cursor-pointer font-bold text-sm">ĐỐI CHIẾU NHẬT KÝ: {relevantDuplicateIssues.length} dòng trùng mã lịch sử không cộng hai lần vào NSLĐ · giữ nguyên dữ liệu gốc.</summary>
          <div className="mt-2 text-xs overflow-auto max-h-56"><table className="w-full text-left"><thead><tr><th>Ngày</th><th>Model</th><th>SL trùng</th><th>SPQĐ không cộng</th><th>Nguyên nhân</th></tr></thead><tbody>{relevantDuplicateIssues.map(d=><tr key={d.ignoredId} className="border-t border-amber-200"><td>{d.date}</td><td>{d.model}</td><td>{d.quantity}</td><td>{d.equivalent}</td><td>{d.reason}{d.timingConflict?' — cần đối chiếu giờ gốc':''}</td></tr>)}</tbody></table><p className="mt-1">Chỉ đối chiếu nhật ký thuộc cùng ngày, ca, chuyền, model, loại thành phẩm/mô hình và phạm vi LSX; số KHSX và công giữ nguyên nguồn. Ô chỉnh tay trước đây vẫn được giữ nguyên.</p></div>
        </details>}
        {/* MATRIX TABLE */}
        <div className="overflow-x-auto bg-white">
          <table className="auto-tracking-table w-full border-collapse text-xs text-slate-900">
            <thead>
              <tr className="border-b border-slate-300">
                {/* Sticky Metric Header */}
                <th className="sticky left-0 z-30 bg-[#e2e8f0] text-slate-900 px-4 py-3 text-left border-r-2 border-slate-300 min-w-[235px] shadow-[2px_0_6px_rgba(0,0,0,0.06)]">
                  <span className="font-black text-xs tracking-wide uppercase">NGÀY</span>
                </th>

                {weekSegments.map((week) => (
                  <React.Fragment key={`hdr_week_${week.weekIndex}`}>
                    {week.days.map((day) => {
                      const isCutoff = activeCutoffs.includes(day.dayNum);
                      return (
                        <th
                          key={day.dateStr}
                          className={`px-2 py-2.5 border-r border-slate-200 text-center min-w-[82px] align-middle transition-colors ${
                            day.isSunday
                              ? 'bg-[#fae858] text-amber-950'
                              : day.isToday
                              ? 'bg-indigo-50 text-indigo-950'
                              : 'bg-[#f1f4f8] text-slate-900'
                          }`}
                        >
                          <div className="flex flex-col items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenShiftLogForDay(day.dateStr)}
                              title={`Nhấp để mở Ghi Nhật Ký Ca ngày ${day.dateStr}`}
                              className="inline-flex items-center gap-1 font-extrabold text-[12px] hover:text-indigo-700 cursor-pointer"
                            >
                              <span>{day.dayHeader}</span>
                              {day.isLiveSyncedFromForm && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse"
                                  title="Đang nhận số liệu trực tiếp từ biểu mẫu ca"
                                />
                              )}
                            </button>

                            {day.isSunday && (
                              <span className="text-[9px] font-black uppercase tracking-wider text-amber-900 leading-none">
                                CHỦ NHẬT
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => handleToggleDayCutoff(day.dayNum)}
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                isCutoff
                                  ? 'bg-amber-600 text-white shadow-sm'
                                  : 'bg-slate-200/70 hover:bg-amber-200 text-slate-600 hover:text-amber-950 opacity-75 hover:opacity-100'
                              }`}
                              title={
                                isCutoff
                                  ? 'Nhấp để bỏ điểm chốt tuần tại ngày này'
                                  : 'Nhấp để chốt tuần tại ngày này'
                              }
                            >
                              {isCutoff ? (
                                <>
                                  <Flag className="w-2.5 h-2.5 fill-current" />
                                  <span>Chốt</span>
                                </>
                              ) : (
                                <span>+Chốt</span>
                              )}
                            </button>
                          </div>
                        </th>
                      );
                    })}

                    {/* Week Summary Header Column */}
                    <th className="px-3 py-2.5 border-r-2 border-amber-500/70 bg-gradient-to-b from-[#fcd34d] to-[#f59e0b] text-[#451a03] text-center min-w-[104px] align-middle">
                      <div className="flex flex-col items-center leading-tight">
                        <span className="font-black text-[12px]">
                          W{week.weekNum} {String(week.startDay).padStart(2, '0')} -
                        </span>
                        <span className="font-black text-[12px]">
                          {String(week.endDay).padStart(2, '0')}/{monthShort}
                        </span>
                        <span className="text-[10px] font-bold opacity-85 mt-0.5">
                          {week.headerRange}
                        </span>
                      </div>
                    </th>
                  </React.Fragment>
                ))}

                {/* Monthly Grand Total Header */}
                <th className="px-3 py-2.5 bg-gradient-to-b from-indigo-700 to-purple-800 text-white text-center min-w-[112px] align-middle border-l-2 border-indigo-900">
                  <div className="flex flex-col items-center leading-tight">
                    <span className="font-black text-[12px] uppercase tracking-wider">
                      TỔNG THÁNG
                    </span>
                    <span className="text-[11px] font-bold text-amber-300 mt-0.5">
                      T{monthPadded}/{selectedYear}
                    </span>
                  </div>
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200">
              {selectedGroup === 'BG_RMA' ? (
                <>
                  {/* 1. CÔNG BẾP GA */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      CÔNG BẾP GA
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_cbg_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'congBg', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.congBg, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.congBg, 1)}
                    </td>
                  </tr>

                  {/* 2. CÔNG RMA */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      CÔNG RMA
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_crma_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'congRma', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.congRma, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.congRma, 1)}
                    </td>
                  </tr>

                  {/* 4. SẢN LƯỢNG QUY ĐỔI BẾP GA */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      SẢN LƯỢNG QUY ĐỔI Bếp Ga
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_slbg_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'slQuyDoiBg', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.slQuyDoiBg, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.slQuyDoiBg, 1)}
                    </td>
                  </tr>

                  {/* 5. SẢN LƯỢNG QUY ĐỔI RMA */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      SẢN LƯỢNG QUY ĐỔI RMA
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_slrma_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'slQuyDoiRma', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.slQuyDoiRma, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.slQuyDoiRma, 1)}
                    </td>
                  </tr>

                  {/* 6. ĐỊNH MỨC SL THEO NS */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-slate-900 leading-tight">
                          ĐỊNH MỨC SL THEO NS
                        </span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-700 whitespace-nowrap">
                          = SUM(Công)×{INDUSTRIAL_STANDARDS.standardQtyPerManday}
                        </span>
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_dm_bg_${week.weekIndex}`}>
                        {week.days.map((day) => (
                          <td
                            key={`${day.dateStr}_dm_bg`}
                            className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono tabular-nums ${
                              day.isSunday
                                ? 'bg-yellow-100/90 text-amber-950 font-bold'
                                : 'bg-white text-slate-700'
                            }`}
                          >
                            {formatDayNumber(day.dinhMucSlTheoNs, 1)}
                          </td>
                        ))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.dinhMucSlTheoNs, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.dinhMucSlTheoNs, 1)}
                    </td>
                  </tr>

                  {/* 7. NSLĐ THEO NGÀY */}
                  <tr>
                    <td className="sticky left-0 z-20 bg-[#cdf5df] px-4 py-2.5 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-emerald-950 leading-tight">
                          NSLĐ THEO NGÀY
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-200/80 border border-emerald-400 text-[10px] font-bold text-emerald-950 whitespace-nowrap">
                          = (SL / ĐịnhMức)
                        </span>
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_nsld_bg_${week.weekIndex}`}>
                        {week.days.map((day) => {
                          const val = day.nsldTheoNgay;
                          const colorClass =
                            val >= 100
                              ? 'text-emerald-700'
                              : val > 0
                              ? 'text-amber-600'
                              : 'text-orange-700';
                          return (
                            <td
                              key={`${day.dateStr}_nsld_bg`}
                              className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                                day.isSunday ? 'bg-yellow-100/90' : 'bg-[#f4fbf7]'
                              } ${colorClass}`}
                            >
                              {formatPercent(val)}
                            </td>
                          );
                        })}
                        <td
                          className={`px-2.5 py-2.5 border-r-2 border-amber-500/70 bg-[#fbbf24] text-center font-mono font-black text-[13px] tabular-nums ${
                            week.nsldTheoNgay >= 100 ? 'text-emerald-950' : 'text-amber-950'
                          }`}
                        >
                          {formatPercent(week.nsldTheoNgay)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td
                      className={`px-3 py-2.5 bg-emerald-100 text-center font-mono font-black text-[13px] tabular-nums border-l-2 border-emerald-300 ${
                        monthlyTotals.nsldTheoNgay >= 100
                          ? 'text-emerald-900'
                          : 'text-amber-800'
                      }`}
                    >
                      {formatPercent(monthlyTotals.nsldTheoNgay)}
                    </td>
                  </tr>

                  {/* 8. KHSX NGÀY BG */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-emerald-800 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      KHSX NGÀY BG
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_khsx_bg_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'khsxNgayBg', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-emerald-800 tabular-nums">
                          {formatViNumber(week.khsxNgayBg, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-emerald-900 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.khsxNgayBg, 1)}
                    </td>
                  </tr>

                  {/* 9. KHSX NGÀY RMA */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-purple-800 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      KHSX NGÀY RMA
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_khsx_rma_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'khsxNgayRma', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-800 tabular-nums">
                          {formatViNumber(week.khsxNgayRma, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.khsxNgayRma, 1)}
                    </td>
                  </tr>

                  {/* 10. KHSX NGÀY (= BG + RMA) */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-slate-50 px-4 py-2.5 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-slate-900 leading-tight">
                          KHSX NGÀY
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200/80 border border-slate-300 text-[10px] font-bold text-slate-700 whitespace-nowrap">
                          = BG + RMA
                        </span>
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_khsx_tot_${week.weekIndex}`}>
                        {week.days.map((day) => (
                          <td
                            key={`${day.dateStr}_khsx_tot`}
                            className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                              day.isSunday
                                ? 'bg-yellow-100/90 text-amber-950'
                                : 'bg-slate-50/60 text-slate-900'
                            }`}
                          >
                            {formatViNumber(day.khsxNgay, 1)}
                          </td>
                        ))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-100/80 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.khsxNgay, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-100/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.khsxNgay, 1)}
                    </td>
                  </tr>

                  {/* 11. TỈ LỆ HOÀN THÀNH KHSX */}
                  <tr>
                    <td className="sticky left-0 z-20 bg-[#cde2f7] px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="font-black text-sky-950 leading-tight">
                        TỈ LỆ HOÀN THÀNH KHSX
                      </div>
                      <div className="text-[11px] font-bold text-blue-700 mt-0.5">
                        = {divMeta.planLabel}
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_htkh_bg_${week.weekIndex}`}>
                        {week.days.map((day) => {
                          const val = day.tiLeHoanThanhKhsx;
                          const colorClass =
                            val >= 100
                              ? 'text-blue-700'
                              : val > 0
                              ? 'text-amber-600'
                              : 'text-orange-700';
                          return (
                            <td
                              key={`${day.dateStr}_htkh_bg`}
                              className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                                day.isSunday ? 'bg-yellow-100/90' : 'bg-[#f4f9fe]'
                              } ${colorClass}`}
                            >
                              {formatPercent(val)}
                            </td>
                          );
                        })}
                        <td
                          className={`px-2.5 py-2.5 border-r-2 border-amber-500/70 bg-[#fbbf24] text-center font-mono font-black text-[13px] tabular-nums ${
                            week.tiLeHoanThanhKhsx >= 100 ? 'text-blue-950' : 'text-amber-950'
                          }`}
                        >
                          {formatPercent(week.tiLeHoanThanhKhsx)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td
                      className={`px-3 py-2.5 bg-sky-100 text-center font-mono font-black text-[13px] tabular-nums border-l-2 border-sky-300 ${
                        monthlyTotals.tiLeHoanThanhKhsx >= 100
                          ? 'text-blue-900'
                          : 'text-amber-800'
                      }`}
                    >
                      {formatPercent(monthlyTotals.tiLeHoanThanhKhsx)}
                    </td>
                  </tr>
                </>
              ) : (
                <>
                  {/* 1. CÔNG CHÍNH THỨC */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      CÔNG CHÍNH THỨC
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_ct_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'congChinhThuc', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.congChinhThuc, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.congChinhThuc, 1)}
                    </td>
                  </tr>

                  {/* 2. CÔNG THỜI VỤ */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      CÔNG THỜI VỤ
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_tv_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'congThoiVu', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.congThoiVu, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.congThoiVu, 1)}
                    </td>
                  </tr>

                  {/* 3. SL QUY ĐỔI */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      {divMeta.outputLabel}
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_sl_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'slQuyDoi', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.slQuyDoi, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.slQuyDoi, 1)}
                    </td>
                  </tr>

                  {/* 4. ĐỊNH MỨC SL THEO NS */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="font-black text-slate-900 leading-tight">
                        ĐỊNH MỨC SL THEO NS
                      </div>
                      <div className="text-[11px] font-bold text-purple-600 mt-0.5">
                        = (Công CT + Công TV) × {INDUSTRIAL_STANDARDS.standardQtyPerManday}
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_dm_${week.weekIndex}`}>
                        {week.days.map((day) => (
                          <td
                            key={`${day.dateStr}_dm`}
                            className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono tabular-nums ${
                              day.isSunday
                                ? 'bg-yellow-100/90 text-amber-950 font-bold'
                                : 'bg-white text-slate-700'
                            }`}
                          >
                            {formatDayNumber(day.dinhMucSlTheoNs, 1)}
                          </td>
                        ))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.dinhMucSlTheoNs, 1)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.dinhMucSlTheoNs, 1)}
                    </td>
                  </tr>

                  {/* 5. NSLĐ THEO NGÀY */}
                  <tr>
                    <td className="sticky left-0 z-20 bg-[#cdf5df] px-4 py-2.5 border-r-2 border-slate-300 font-black text-emerald-950 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      NSLĐ THEO NGÀY
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_nsld_${week.weekIndex}`}>
                        {week.days.map((day) => {
                          const val = day.nsldTheoNgay;
                          const colorClass =
                            val >= 100
                              ? 'text-emerald-700'
                              : val > 0
                              ? 'text-amber-600'
                              : 'text-orange-700';
                          return (
                            <td
                              key={`${day.dateStr}_nsld`}
                              className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                                day.isSunday ? 'bg-yellow-100/90' : 'bg-white'
                              } ${colorClass}`}
                            >
                              {formatPercent(val)}
                            </td>
                          );
                        })}
                        <td
                          className={`px-2.5 py-2.5 border-r-2 border-amber-500/70 bg-[#fbbf24] text-center font-mono font-black text-[13px] tabular-nums ${
                            week.nsldTheoNgay >= 100 ? 'text-emerald-950' : 'text-amber-950'
                          }`}
                        >
                          {formatPercent(week.nsldTheoNgay)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td
                      className={`px-3 py-2.5 bg-emerald-100 text-center font-mono font-black text-[13px] tabular-nums border-l-2 border-emerald-300 ${
                        monthlyTotals.nsldTheoNgay >= 100
                          ? 'text-emerald-900'
                          : 'text-amber-800'
                      }`}
                    >
                      {formatPercent(monthlyTotals.nsldTheoNgay)}
                    </td>
                  </tr>

                  {/* 6. KHSX NGÀY */}
                  <tr className="hover:bg-slate-50/70 transition-colors">
                    <td className="sticky left-0 z-20 bg-white px-4 py-2.5 border-r-2 border-slate-300 font-black text-slate-900 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      KHSX NGÀY
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_khsx_${week.weekIndex}`}>
                        {week.days.map((day) => renderEditableDayCell(day, 'khsxNgay', true))}
                        <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                          {formatViNumber(week.khsxNgay, 0)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                      {formatViNumber(monthlyTotals.khsxNgay, 0)}
                    </td>
                  </tr>

                  {/* 7. TỈ LỆ HOÀN THÀNH KHSX */}
                  <tr>
                    <td className="sticky left-0 z-20 bg-[#cde2f7] px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                      <div className="font-black text-sky-950 leading-tight">
                        TỈ LỆ HOÀN THÀNH KHSX
                      </div>
                      <div className="text-[11px] font-bold text-blue-700 mt-0.5">
                        = {divMeta.planLabel}
                      </div>
                    </td>
                    {weekSegments.map((week) => (
                      <React.Fragment key={`row_htkh_${week.weekIndex}`}>
                        {week.days.map((day) => {
                          const val = day.tiLeHoanThanhKhsx;
                          const colorClass =
                            val >= 100
                              ? 'text-blue-700'
                              : val > 0
                              ? 'text-amber-600'
                              : 'text-orange-700';
                          return (
                            <td
                              key={`${day.dateStr}_htkh`}
                              className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                                day.isSunday ? 'bg-yellow-100/90' : 'bg-white'
                              } ${colorClass}`}
                            >
                              {formatPercent(val)}
                            </td>
                          );
                        })}
                        <td
                          className={`px-2.5 py-2.5 border-r-2 border-amber-500/70 bg-[#fbbf24] text-center font-mono font-black text-[13px] tabular-nums ${
                            week.tiLeHoanThanhKhsx >= 100 ? 'text-blue-950' : 'text-amber-950'
                          }`}
                        >
                          {formatPercent(week.tiLeHoanThanhKhsx)}
                        </td>
                      </React.Fragment>
                    ))}
                    <td
                      className={`px-3 py-2.5 bg-sky-100 text-center font-mono font-black text-[13px] tabular-nums border-l-2 border-sky-300 ${
                        monthlyTotals.tiLeHoanThanhKhsx >= 100
                          ? 'text-blue-900'
                          : 'text-amber-800'
                      }`}
                    >
                      {formatPercent(monthlyTotals.tiLeHoanThanhKhsx)}
                    </td>
                  </tr>
                </>
              )}

              {/* 8. NHÂN SỰ HIỆN HỮU (Chỉnh theo Ngày / Tuần / Tháng) */}
              <tr className="hover:bg-indigo-50/40 transition-colors">
                <td className="sticky left-0 z-20 bg-[#eef2ff] px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                  <div className="font-black text-indigo-950 leading-tight">
                    NHÂN SỰ HIỆN HỮU
                  </div>
                  <div className="text-[11px] font-bold text-indigo-700 mt-0.5">
                    Nhấp ô Ngày / Tuần để chỉnh
                  </div>
                </td>
                {weekSegments.map((week) => {
                  const isEditingWeek =
                    editingCell?.scope === 'week' &&
                    editingCell?.weekIndex === week.weekIndex &&
                    editingCell?.field === 'nhanSuHienHuu';
                  return (
                    <React.Fragment key={`row_nshh_${week.weekIndex}`}>
                      {week.days.map((day) => renderEditableDayCell(day, 'nhanSuHienHuu', true))}
                      {isEditingWeek ? (
                        <td className="p-1 border-r-2 border-amber-400/60 bg-amber-100 text-center min-w-[104px]">
                          <input
                            ref={editInputRef}
                            type="number"
                            min={0}
                            step="any"
                            value={editDraftValue}
                            onChange={(e) => setEditDraftValue(e.target.value)}
                            onBlur={() => commitWeekRosterEdit(week)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitWeekRosterEdit(week);
                              else if (e.key === 'Escape') setEditingCell(null);
                            }}
                            aria-label={`Chỉnh nhân sự hiện hữu Tuần W${week.weekNum}`}
                            className="w-full px-1.5 py-1 text-center text-xs font-mono font-bold tabular-nums bg-white text-slate-900 border-2 border-indigo-500 rounded outline-none shadow-sm"
                          />
                        </td>
                      ) : (
                        <td
                          onClick={() => startWeekRosterEdit(week)}
                          title={
                            week.nhanSuHienHuuMixed
                              ? `Giá trị trong tuần: ${week.nhanSuHienHuuRange}. Nhấp để đồng bộ Nhân sự hiện hữu cho cả Tuần W${week.weekNum}.`
                              : `Nhấp để cập nhật Nhân sự hiện hữu cho cả Tuần W${week.weekNum} (${week.headerRange}).`
                          }
                          className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/90 hover:bg-amber-100 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums cursor-pointer select-none transition-colors"
                        >
                          <span>{formatViNumber(week.nhanSuHienHuu, 1)}</span>
                          <Pencil className="w-3 h-3 inline-block ml-1 opacity-60" />
                        </td>
                      )}
                    </React.Fragment>
                  );
                })}
                {editingCell?.scope === 'month' && editingCell?.field === 'nhanSuHienHuu' ? (
                  <td className="p-1 bg-indigo-100 text-center border-l-2 border-indigo-200 min-w-[112px]">
                    <input
                      ref={editInputRef}
                      type="number"
                      min={0}
                      step="any"
                      value={editDraftValue}
                      onChange={(e) => setEditDraftValue(e.target.value)}
                      onBlur={commitMonthRosterEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitMonthRosterEdit();
                        else if (e.key === 'Escape') setEditingCell(null);
                      }}
                      aria-label={`Chỉnh nhân sự hiện hữu Tháng ${monthPadded}/${selectedYear}`}
                      className="w-full px-1.5 py-1 text-center text-xs font-mono font-bold tabular-nums bg-white text-slate-900 border-2 border-indigo-500 rounded outline-none shadow-sm"
                    />
                  </td>
                ) : (
                  <td
                    onClick={startMonthRosterEdit}
                    title={`Nhấp để cập nhật Nhân sự hiện hữu mặc định cho cả Tháng ${monthPadded}/${selectedYear}.`}
                    className="px-3 py-2.5 bg-indigo-50/90 hover:bg-indigo-100 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200 cursor-pointer select-none transition-colors"
                  >
                    <span>{formatViNumber(monthlyTotals.nhanSuHienHuu, 1)}</span>
                    <Pencil className="w-3 h-3 inline-block ml-1 opacity-60" />
                  </td>
                )}
              </tr>

              {/* 9. TỔNG NHÂN SỰ LINE ĐI LÀM */}
              <tr className="hover:bg-slate-50/70 transition-colors">
                <td className="sticky left-0 z-20 bg-white px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                  <div className="font-black text-slate-900 leading-tight">
                    {selectedGroup === 'BG_RMA' ? 'Tổng nhân sự Line' : 'TỔNG NHÂN SỰ LINE ĐI LÀM'}
                  </div>
                  <div className="text-[11px] font-bold text-slate-600 mt-0.5">
                    {selectedGroup === 'BG_RMA'
                      ? 'Nhân sự chính thức dùng chung (BG + RMA)'
                      : 'Chỉ tính nhân sự chính thức'}
                  </div>
                </td>
                {weekSegments.map((week) => (
                  <React.Fragment key={`row_nsdl_${week.weekIndex}`}>
                    {week.days.map((day) =>
                      renderEditableDayCell(day, 'tongNhanSuDiLam', true)
                    )}
                    <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                      {formatViNumber(week.tongNhanSuDiLam, 0)}
                    </td>
                  </React.Fragment>
                ))}
                <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                  {formatViNumber(monthlyTotals.tongNhanSuDiLam, 0)}
                </td>
              </tr>

              {/* 10. TỔNG NHÂN SỰ NGHỈ */}
              <tr className="hover:bg-slate-50/70 transition-colors">
                <td className="sticky left-0 z-20 bg-white px-4 py-2 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                  <div className="font-black text-slate-900 leading-tight">
                    {selectedGroup === 'BG_RMA' ? 'Nhân sự nghỉ' : 'TỔNG NHÂN SỰ NGHỈ'}
                  </div>
                  <div className="text-[11px] font-bold text-rose-700 mt-0.5">
                    = Nhân sự hiện hữu - Đi làm
                  </div>
                </td>
                {weekSegments.map((week) => (
                  <React.Fragment key={`row_nsn_${week.weekIndex}`}>
                    {week.days.map((day) => renderEditableDayCell(day, 'tongNhanSuNghi', true))}
                    <td className="px-2.5 py-2.5 border-r-2 border-amber-400/60 bg-amber-50/70 text-center font-mono font-black text-[13px] text-purple-900 tabular-nums">
                      {formatViNumber(week.tongNhanSuNghi, 1)}
                    </td>
                  </React.Fragment>
                ))}
                <td className="px-3 py-2.5 bg-indigo-50/80 text-center font-mono font-black text-[13px] text-indigo-950 tabular-nums border-l-2 border-indigo-200">
                  {formatViNumber(monthlyTotals.tongNhanSuNghi, 1)}
                </td>
              </tr>

              {/* 10. TỈ LỆ ĐI LÀM */}
              <tr>
                <td className="sticky left-0 z-20 bg-[#efe2fa] px-4 py-2.5 border-r-2 border-slate-300 shadow-[2px_0_6px_rgba(0,0,0,0.04)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-purple-950 leading-tight">
                      TỈ LỆ ĐI LÀM
                    </span>
                    <span className="px-2 py-0.5 rounded bg-purple-200/80 border border-purple-300 text-[10px] font-bold text-purple-900 whitespace-nowrap">
                      = Đi làm / NS hiện hữu
                    </span>
                  </div>
                </td>
                {weekSegments.map((week) => (
                  <React.Fragment key={`row_tldl_${week.weekIndex}`}>
                    {week.days.map((day) => {
                      const val = day.tiLeDiLam;
                      const colorClass =
                        (val ?? 0) > 0 ? 'text-purple-700' : 'text-orange-700';
                      return (
                        <td
                          key={`${day.dateStr}_tldl`}
                          className={`px-2 py-2.5 border-r border-slate-200 text-center text-[13px] font-mono font-black tabular-nums ${
                            day.isSunday ? 'bg-yellow-100/90' : 'bg-white'
                          } ${colorClass}`}
                        >
                          {day.tongNhanSuDiLam > day.nhanSuHienHuu && day.nhanSuHienHuu > 0 ? 'Cần đối chiếu' : metricLabel(val)}
                        </td>
                      );
                    })}
                    <td
                      className={`px-2.5 py-2.5 border-r-2 border-amber-500/70 bg-[#fbbf24] text-center font-mono font-black text-[13px] tabular-nums ${
                        (week.tiLeDiLam ?? 0) > 0 ? 'text-purple-950' : 'text-amber-950'
                      }`}
                    >
                      {metricLabel(week.tiLeDiLam)}
                      <div className="text-[9px] font-normal" title="Chỉ tính ngày có dữ liệu nhân sự hợp lệ, loại ngày chưa có số hoặc đi làm vượt hiện hữu">{week.days.filter(d => d.tiLeDiLam !== null).length}/{week.days.length} ngày có số</div>
                    </td>
                  </React.Fragment>
                ))}
                <td
                  className={`px-3 py-2.5 bg-purple-100 text-center font-mono font-black text-[13px] tabular-nums border-l-2 border-purple-300 ${
                    (monthlyTotals.tiLeDiLam ?? 0) > 0 ? 'text-purple-950' : 'text-amber-800'
                  }`}
                >
                  {metricLabel(monthlyTotals.tiLeDiLam)}
                  <div className="text-[9px] font-normal" title="Chỉ tính ngày có dữ liệu nhân sự hợp lệ">{dayColumns.filter(d => d.tiLeDiLam !== null).length}/{dayColumns.length} ngày có số</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
};
