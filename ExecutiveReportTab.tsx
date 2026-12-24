import React, { useState, useMemo, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import * as XLSX from 'xlsx';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  LabelList,
} from 'recharts';
import {
  Presentation,
  ChevronLeft,
  ChevronRight,
  Sliders,
  Pencil,
  Check,
  X,
  Plus,
  Trash2,
  Download,
  Upload,
  Search,
  Star,
  Calendar,
  TrendingUp,
  ShieldCheck,
  AlertTriangle,
  Users,
  Layers,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  Info,
  Flame,
  Droplet,
  Building,
  Sparkles,
} from 'lucide-react';
import { INDUSTRIAL_STANDARDS, SUNHOUSE_PRODUCTS } from './data';
import {
  AttendanceRecord,
  MonthlyDclreErrorRate,
  MonthlyMetric,
  MonthlyScrapReport,
  ProductDefinition,
  ProductGroup,
  ProductionLog,
  WeeklyDclreErrorRate,
  WeeklyScrapReport,
  Worker,
} from './types';
import {
  FormModelItem,
  getStandardYearWeeks,
  getCanonicalProductKey,
  resolveLogEquivalentFactor,
} from './appUtils';
import {
  DEFAULT_EXEC_NORMS,
  EXEC_REPORT_STORAGE_KEY,
  ExecDivisionKey,
  ExecKpiOverride,
  ExecNormsMap,
  ExecQualityEntry,
  ExecQualityLineKey,
  ExecReportStore,
  ExecScrapItem,
  ExecSlideKey,
  ExecTimeMode,
  formatShortModelLabel,
  formatShortMoney,
  formatVndCompact,
  loadExecReportStore,
} from './executiveReportTypes';

export interface ExecutiveReportTabProps {
  productionLogs: ProductionLog[];
  monthlyPlan: Record<string, Record<string, Record<number, number>>>;
  products: ProductDefinition[];
  workers: Worker[];
  attendanceLogs: AttendanceRecord[];
  processedMetrics2026: MonthlyMetric[];
  metrics2025: MonthlyMetric[];
  chartMonthlyScrap: MonthlyScrapReport[];
  chartWeeklyScrap: WeeklyScrapReport[];
  displayMonthlyDclrError: MonthlyDclreErrorRate[];
  chartWeeklyDclrError: WeeklyDclreErrorRate[];
  filterDivision: ProductGroup | 'ALL';
  selectedYear: number;
  selectedMonth: number;
  setSelectedYear: (y: number) => void;
  setSelectedMonth: (m: number) => void;
  selectedReportWeek: number;
  setSelectedReportWeek: (w: number) => void;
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
    totalEqQtyRO: number;
    totalEqQtyBG: number;
    totalEqQtyRMA: number;
  };
  showToastSuccess?: (msg: string) => void;
  showToastError?: (msg: string) => void;
}

const SLIDES: { key: ExecSlideKey; num: string; title: string }[] = [
  { key: 'cover', num: 'Bìa', title: 'Trang Bìa' },
  { key: 'summary', num: '1', title: 'Tổng Thể' },
  { key: 'productivity', num: '2', title: 'Năng Suất' },
  { key: 'quality', num: '3', title: 'Chất Lượng' },
  { key: 'scrap', num: '4', title: 'Tỉ Lệ Hư Hỏng' },
  { key: 'khsx-manpower', num: '6', title: 'KHSX & Nhân Lực' },
];

function getGroupForProd(p?: Partial<ProductDefinition> | null): 'RO' | 'BG' | 'RMA' {
  if (!p) return 'RO';
  const n = (p.name || '').toLowerCase();
  const c = (p.code || '').toLowerCase();
  const id = (p.id || '').toLowerCase();
  if (p.group === 'RMA' || n.includes('rma') || c.includes('rma') || id.includes('rma')) return 'RMA';
  if (p.group === 'BG') return 'BG';
  return 'RO';
}

function getGroupForLog(log: ProductionLog): 'RO' | 'BG' | 'RMA' {
  const n = (log.productName || '').toLowerCase();
  const id = (log.productId || '').toLowerCase();
  if (
    log.productGroup === 'RMA' ||
    log.lineId === 'line-rma-03' ||
    n.includes('rma') ||
    id.includes('rma')
  ) {
    return 'RMA';
  }
  if (log.productGroup === 'BG' || log.lineId === 'line-bg-02') return 'BG';
  return 'RO';
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

interface DailyAggStats {
  khsx: number;
  actual: number;
  officialMandays: number;
  seasonalMandays: number;
  dinhMucNs: number;
  nsld: number;
  officialPeople: number;
  rosterPeople: number;
  seasonalPeople: number;
  absentPeople: number;
  attendanceRate: number;
}

export const ExecutiveReportTab: React.FC<ExecutiveReportTabProps> = ({
  productionLogs,
  monthlyPlan,
  products,
  workers,
  attendanceLogs,
  processedMetrics2026,
  metrics2025,
  chartMonthlyScrap,
  chartWeeklyScrap,
  displayMonthlyDclrError,
  chartWeeklyDclrError,
  selectedYear,
  selectedMonth,
  setSelectedMonth,
  selectedReportWeek,
  setSelectedReportWeek,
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
  showToastSuccess,
  showToastError,
}) => {
  const [store, setStore] = useState<ExecReportStore>(() => loadExecReportStore());
  const [activeSlide, setActiveSlide] = useState<ExecSlideKey>('summary');

  // Sheet 1 states
  const [summaryTimeMode, setSummaryTimeMode] = useState<ExecTimeMode>('WEEK');
  const [summaryDayStr, setSummaryDayStr] = useState<string>(formDate);
  const [summaryViewMode, setSummaryViewMode] = useState<'cards' | 'table'>('cards');
  const [isNormModalOpen, setIsNormModalOpen] = useState(false);
  const [editingKpiCell, setEditingKpiCell] = useState<{
    div: ExecDivisionKey;
    metric: keyof Omit<ExecKpiOverride, 'rmaNote'>;
  } | null>(null);
  const [kpiDraftVal, setKpiDraftVal] = useState('');

  // Sheet 2 states
  const [prodWindowSize, setProdWindowSize] = useState<3 | 4 | 5 | 6>(4);
  const [prodEndWeek, setProdEndWeek] = useState<number>(selectedReportWeek);
  const [isProdEditOpen, setIsProdEditOpen] = useState(false);

  // Sheet 3 states
  const [qualFilterType, setQualFilterType] = useState<'all' | 'ops' | 'material'>('all');
  const [qualTimeMode, setQualTimeMode] = useState<'MONTH' | 'WEEK' | 'DAY'>('WEEK');
  const [qualEndWeek, setQualEndWeek] = useState<number>(selectedReportWeek);
  const [isQualDailyOpen, setIsQualDailyOpen] = useState(false);
  const [qualEditDate, setQualEditDate] = useState<string>(formDate);
  const [editingQualCell, setEditingQualCell] = useState<{
    line: ExecQualityLineKey;
    periodKey: string;
    field: keyof ExecQualityEntry;
  } | null>(null);
  const [qualDraftVal, setQualDraftVal] = useState('');

  // Sheet 4 states
  const [scrapTimeMode, setScrapTimeMode] = useState<'WEEK' | 'MONTH'>('WEEK');
  const [scrapLineFilter, setScrapLineFilter] = useState<'BOTH' | 'BG' | 'RO' | 'ALL'>('BOTH');
  const [scrapChartRange, setScrapChartRange] = useState<'4T' | '6T' | 'ALL'>('4T');
  const [scrapSearch, setScrapSearch] = useState('');
  const [scrapOnlyKey, setScrapOnlyKey] = useState(false);
  const [isScrapEditOpen, setIsScrapEditOpen] = useState(false);
  const [newScrapItem, setNewScrapItem] = useState<{
    line: 'BG' | 'RO';
    materialCode: string;
    materialName: string;
    qty: string;
    unitPrice: string;
    isKeyItem: boolean;
  }>({
    line: 'BG',
    materialCode: '',
    materialName: '',
    qty: '1',
    unitPrice: '0',
    isKeyItem: false,
  });
  const scrapFileInputRef = useRef<HTMLInputElement | null>(null);

  // Sheet 5 (6. KHSX & Nhân Lực) states
  const [isManpowerEditOpen, setIsManpowerEditOpen] = useState(false);

  // Cover edit mode
  const [isCoverEdit, setIsCoverEdit] = useState(false);

  const persistStore = (updater: (prev: ExecReportStore) => ExecReportStore) => {
    setStore((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(EXEC_REPORT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota issues
      }
      return next;
    });
  };

  useEffect(() => {
    setProdEndWeek(selectedReportWeek);
    setQualEndWeek(selectedReportWeek);
  }, [selectedReportWeek]);

  // Standard Weeks for active year
  const yearWeeks = useMemo(() => getStandardYearWeeks(selectedYear), [selectedYear]);
  const activeWeekObj = useMemo(
    () => yearWeeks.find((w) => w.id === selectedReportWeek) || yearWeeks[yearWeeks.length - 1],
    [yearWeeks, selectedReportWeek]
  );

  // Detect live current week ID
  const currentLiveWeekId = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const todayStr = `${y}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const match = yearWeeks.find((w) =>
      w.days.some((d) => d.dateStr === todayStr)
    );
    return match ? match.id : selectedReportWeek;
  }, [yearWeeks, selectedReportWeek]);

  // Read AutoDailyTracking saved overrides & rosters so everything stays 100% synced
  const autoDailyOverrides = useMemo(
    () =>
      readLocalJson<Record<string, Record<string, Record<string, number>>>>(
        'sunhouse_auto_daily_overrides_v1',
        {}
      ),
    [productionLogs, monthlyPlan, formDate]
  );
  const autoDailyRosters = useMemo(
    () => readLocalJson<Record<string, number>>('sunhouse_auto_daily_roster_v1', {}),
    [productionLogs, workers]
  );

  // Worker official lookup
  const { workerById, officialRosterByGroup } = useMemo(() => {
    const byId = new Map<string, Worker>();
    const counts: Record<'RO' | 'BG' | 'RMA' | 'PXLR', number> = {
      RO: 0,
      BG: 0,
      RMA: 0,
      PXLR: 0,
    };
    workers.forEach((w) => {
      byId.set(w.id, w);
      if (w.type === 'SEASONAL') return;
      counts.PXLR += 1;
      if (w.division === 'BG') counts.BG += 1;
      else if (w.division === 'RMA') counts.RMA += 1;
      else counts.RO += 1;
    });
    return { workerById: byId, officialRosterByGroup: counts };
  }, [workers]);

  // Logs & attendance grouped by dateStr
  const logsByDate = useMemo(() => {
    const map = new Map<string, ProductionLog[]>();
    productionLogs.forEach((l) => {
      if (!l.date) return;
      const arr = map.get(l.date);
      if (arr) arr.push(l);
      else map.set(l.date, [l]);
    });
    return map;
  }, [productionLogs]);

  const attendanceByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord[]>();
    attendanceLogs.forEach((a) => {
      if (!a.date) return;
      const arr = map.get(a.date);
      if (arr) arr.push(a);
      else map.set(a.date, [a]);
    });
    return map;
  }, [attendanceLogs]);

  // O(1) product lookup & factor cache (eliminates O(days * plan * products^2) freeze)
  const productCatalog = useMemo(() => {
    const execPool = [...products, ...SUNHOUSE_PRODUCTS];
    const byIdExact = new Map<string, ProductDefinition>();
    const byCanonicalKey = new Map<string, ProductDefinition>();
    const resolvedCache = new Map<string, ProductDefinition | undefined>();
    const factorCache = new Map<string, number>();

    const indexList = (list: ProductDefinition[]) => {
      for (const p of list) {
        if (!p) continue;
        if (p.id && !byIdExact.has(p.id)) byIdExact.set(p.id, p);
        const key = getCanonicalProductKey(p, execPool);
        if (key && !byCanonicalKey.has(key)) byCanonicalKey.set(key, p);
      }
    };
    indexList(products);
    indexList(SUNHOUSE_PRODUCTS);

    const resolveProduct = (prodId?: string): ProductDefinition | undefined => {
      if (!prodId) return undefined;
      if (resolvedCache.has(prodId)) return resolvedCache.get(prodId);
      let found = byIdExact.get(prodId);
      if (!found) {
        const key = getCanonicalProductKey(prodId, execPool);
        if (key) found = byCanonicalKey.get(key);
      }
      resolvedCache.set(prodId, found);
      return found;
    };

    const resolveFactor = (log: {
      productId?: string;
      productName?: string;
      equivalentFactor?: number;
    }): number => {
      const fKey = `${log.productId || ''}|${log.productName || ''}|${log.equivalentFactor ?? ''}`;
      const cached = factorCache.get(fKey);
      if (cached !== undefined) return cached;
      const val = resolveLogEquivalentFactor(log, products);
      factorCache.set(fKey, val);
      return val;
    };

    return { execPool, resolveProduct, resolveFactor };
  }, [products]);

  // Pre-aggregate monthlyPlan KHSX once per (ymKey, dayNum, line)
  const monthlyPlanKhsxByDay = useMemo(() => {
    const byYm = new Map<string, Map<number, { RO: number; BG: number; RMA: number }>>();
    Object.entries(monthlyPlan).forEach(([ymKey, mPlan]) => {
      if (!mPlan || typeof mPlan !== 'object') return;
      const dayMap = new Map<number, { RO: number; BG: number; RMA: number }>();
      Object.entries(mPlan).forEach(([prodId, dayRec]) => {
        if (!dayRec || typeof dayRec !== 'object') return;
        const pDef = productCatalog.resolveProduct(prodId);
        const grp = getGroupForProd(pDef || { id: prodId, code: prodId });
        const factor = productCatalog.resolveFactor({
          productId: pDef?.id || prodId,
          productName: pDef?.name || prodId,
          equivalentFactor: pDef?.factor || 1,
        });
        Object.entries(dayRec).forEach(([dayKey, rawQty]) => {
          const qty = Number(rawQty) || 0;
          if (qty <= 0) return;
          const dayNum = Number(dayKey);
          if (!dayNum || dayNum < 1 || dayNum > 31) return;
          let entry = dayMap.get(dayNum);
          if (!entry) {
            entry = { RO: 0, BG: 0, RMA: 0 };
            dayMap.set(dayNum, entry);
          }
          entry[grp] += qty * factor;
        });
      });
      byYm.set(ymKey, dayMap);
    });
    return byYm;
  }, [monthlyPlan, productCatalog]);

  // Pre-index scrap items by weekKey
  const scrapItemsByWeek = useMemo(() => {
    const map = new Map<string, ExecScrapItem[]>();
    store.scrapItems.forEach((it) => {
      const arr = map.get(it.weekKey);
      if (arr) arr.push(it);
      else map.set(it.weekKey, [it]);
    });
    return map;
  }, [store.scrapItems]);

  // Per-render caches so each (dateStr, line) is computed at most once per render
  const sharedBgRmaCache = new Map<
    string,
    { officialPeople: number; rosterPeople: number; absentPeople: number; hasSharedData: boolean }
  >();
  const dayLineStatsCache = new Map<string, DailyAggStats>();

  // Helper: peak people in form
  const formLivePeople = useMemo(() => {
    const peak = (map: Record<string, number>) => {
      const vals = formSlots.map((s) => Number(map[s]) || 0).filter((v) => v > 0);
      return vals.length > 0 ? Math.round(Math.max(...vals)) : 0;
    };
    return {
      RO: { off: peak(formOfficialWorkersRO), seas: peak(formSeasonalWorkersRO) },
      BG: { off: peak(formOfficialWorkersBG), seas: peak(formSeasonalWorkersBG) },
      RMA: { off: peak(formOfficialWorkersRMA), seas: peak(formSeasonalWorkersRMA) },
    };
  }, [
    formSlots,
    formOfficialWorkersRO,
    formSeasonalWorkersRO,
    formOfficialWorkersBG,
    formSeasonalWorkersBG,
    formOfficialWorkersRMA,
    formSeasonalWorkersRMA,
  ]);

  // Shared BG + RMA workforce per day (deduplicated since BG and RMA share staff)
  const getSharedBgRmaPeopleForDay = (dateStr: string): {
    officialPeople: number;
    rosterPeople: number;
    absentPeople: number;
    hasSharedData: boolean;
  } => {
    const cachedShared = sharedBgRmaCache.get(dateStr);
    if (cachedShared) return cachedShared;
    const [yStr, mStr] = dateStr.split('-');
    const ymKey = `${yStr}-${mStr}`;
    const bgRmaOv = autoDailyOverrides[`BG_RMA_${ymKey}`]?.[dateStr] || {};
    const bgOv = autoDailyOverrides[`BG_${ymKey}`]?.[dateStr] || {};
    const rmaOv = autoDailyOverrides[`RMA_${ymKey}`]?.[dateStr] || {};

    // QR attendance deduplicated across BG and RMA official workers
    const dayAtt = attendanceByDate.get(dateStr) || [];
    const qrIds = new Set<string>();
    dayAtt.forEach((rec) => {
      const w = workerById.get(rec.workerId);
      if (w && w.type === 'SEASONAL') return;
      const div = (rec.scannedDivision || w?.division || 'RO') as 'RO' | 'BG' | 'RMA';
      if (div === 'BG' || div === 'RMA') qrIds.add(rec.workerId);
    });

    // Shift log hourly slot summation across BG + RMA in the same shift (dedup same shift+lineId first)
    const rawLogs = logsByDate.get(dateStr) || [];
    const perLineShift = new Map<
      string,
      { group: 'BG' | 'RMA'; shift: string; slots: Record<string, number>; fallbackP: number }
    >();
    rawLogs.forEach((log) => {
      const grp = getGroupForLog(log);
      if (grp !== 'BG' && grp !== 'RMA') return;
      const offSlots = Object.values(log.hourlyOfficialWorkers || {})
        .map((v) => Number(v) || 0)
        .filter((v) => v > 0);
      let offP = 0;
      if (offSlots.length > 0) offP = Math.round(Math.max(...offSlots));
      else if (log.officialWorkers !== undefined) offP = Math.round(Number(log.officialWorkers) || 0);
      else if (log.workersCount) offP = Math.round(Number(log.workersCount) || 0);

      const lineKey = `${log.shift}_${log.lineId}_${grp}`;
      const prev = perLineShift.get(lineKey) || {
        group: grp,
        shift: log.shift,
        slots: {},
        fallbackP: 0,
      };
      Object.entries(log.hourlyOfficialWorkers || {}).forEach(([slot, v]) => {
        prev.slots[slot] = Math.max(prev.slots[slot] || 0, Number(v) || 0);
      });
      prev.fallbackP = Math.max(prev.fallbackP, offP);
      perLineShift.set(lineKey, prev);
    });

    const byShift = new Map<string, { slots: Record<string, number>; fallbackBg: number; fallbackRma: number }>();
    perLineShift.forEach((v) => {
      const entry = byShift.get(v.shift) || { slots: {}, fallbackBg: 0, fallbackRma: 0 };
      Object.entries(v.slots).forEach(([slot, cnt]) => {
        entry.slots[slot] = (entry.slots[slot] || 0) + cnt;
      });
      if (v.group === 'BG') entry.fallbackBg = Math.max(entry.fallbackBg, v.fallbackP);
      else entry.fallbackRma = Math.max(entry.fallbackRma, v.fallbackP);
      byShift.set(v.shift, entry);
    });

    let shiftBgRmaPeak = 0;
    byShift.forEach((entry) => {
      const vals = Object.values(entry.slots).filter((v) => v > 0);
      if (vals.length > 0) shiftBgRmaPeak += Math.round(Math.max(...vals));
      else shiftBgRmaPeak += Math.max(entry.fallbackBg, entry.fallbackRma);
    });

    if (dateStr === formDate && !byShift.has(formShift)) {
      const hasBgForm =
        formOfficialCountBG > 0 || formSeasonalCountBG > 0 || formAggregates.totalEqQtyBG > 0;
      const hasRmaForm =
        formOfficialCountRMA > 0 || formSeasonalCountRMA > 0 || formAggregates.totalEqQtyRMA > 0;
      if (hasBgForm || hasRmaForm) {
        const formHourly = formSlots
          .map((s) => (Number(formOfficialWorkersBG[s]) || 0) + (Number(formOfficialWorkersRMA[s]) || 0))
          .filter((v) => v > 0);
        if (formHourly.length > 0) shiftBgRmaPeak += Math.round(Math.max(...formHourly));
      }
    }

    const hasSharedData =
      autoDailyRosters[`BG_RMA_${ymKey}`] !== undefined ||
      autoDailyOverrides[`BG_RMA_${ymKey}`] !== undefined;

    const officialAuto = qrIds.size > 0 ? qrIds.size : shiftBgRmaPeak;
    const officialPeople =
      bgRmaOv.tongNhanSuDiLam !== undefined
        ? bgRmaOv.tongNhanSuDiLam
        : bgOv.tongNhanSuDiLam !== undefined || rmaOv.tongNhanSuDiLam !== undefined
        ? (bgOv.tongNhanSuDiLam || 0) + (rmaOv.tongNhanSuDiLam || 0)
        : officialAuto;

    const legacyBgRmaRoster =
      autoDailyRosters[`BG_${ymKey}`] !== undefined || autoDailyRosters[`RMA_${ymKey}`] !== undefined
        ? (autoDailyRosters[`BG_${ymKey}`] || 0) + (autoDailyRosters[`RMA_${ymKey}`] || 0)
        : undefined;
    let monthRoster =
      autoDailyRosters[`BG_RMA_${ymKey}`] !== undefined
        ? autoDailyRosters[`BG_RMA_${ymKey}`]
        : legacyBgRmaRoster;
    const baseWorkerPool = officialRosterByGroup.BG + officialRosterByGroup.RMA;
    if (monthRoster === undefined && baseWorkerPool === 0) {
      const keys = Object.keys(autoDailyRosters)
        .filter((k) => k.startsWith('BG_RMA_'))
        .sort();
      if (keys.length > 0) monthRoster = autoDailyRosters[keys[keys.length - 1]];
    }

    const rosterPeople =
      bgRmaOv.nhanSuHienHuu !== undefined
        ? bgRmaOv.nhanSuHienHuu
        : monthRoster !== undefined
        ? monthRoster
        : baseWorkerPool;

    const absentAuto =
      (officialPeople > 0 || bgRmaOv.tongNhanSuDiLam !== undefined) && rosterPeople > 0
        ? Math.max(0, Math.round((rosterPeople - officialPeople) * 10) / 10)
        : 0;
    const absentPeople =
      bgRmaOv.tongNhanSuNghi !== undefined ? bgRmaOv.tongNhanSuNghi : absentAuto;

    const sharedRes = { officialPeople, rosterPeople, absentPeople, hasSharedData };
    sharedBgRmaCache.set(dateStr, sharedRes);
    return sharedRes;
  };

  // Compute day stats for a specific line ('RO' | 'BG' | 'RMA')
  const getDayLineStats = (dateStr: string, line: 'RO' | 'BG' | 'RMA'): DailyAggStats => {
    const cacheKey = `${dateStr}|${line}`;
    const cachedStats = dayLineStatsCache.get(cacheKey);
    if (cachedStats) return cachedStats;

    const [yStr, mStr, dStr] = dateStr.split('-');
    const ymKey = `${yStr}-${mStr}`;
    const dayNum = Number(dStr);

    // 1. KHSX from pre-aggregated monthlyPlan
    const khsxAuto = monthlyPlanKhsxByDay.get(ymKey)?.get(dayNum)?.[line] || 0;

    // 2. Production Logs + live form
    const rawLogs = logsByDate.get(dateStr) || [];
    const matching = rawLogs.filter((l) => getGroupForLog(l) === line);

    let actualAuto = 0;
    const shiftLineMap = new Map<
      string,
      { off: number; seas: number; offPeople: number; seasPeople: number }
    >();

    matching.forEach((log) => {
      const factor = productCatalog.resolveFactor(log);
      const eq =
        log.equivalentProducts !== undefined && log.equivalentProducts !== null
          ? Number(log.equivalentProducts) || 0
          : Math.round((Number(log.actualUnits) || 0) * factor);
      actualAuto += eq;

      let offM = 0;
      let seasM = 0;
      if (log.officialWorkers !== undefined || log.seasonalWorkers !== undefined) {
        offM = Number(log.officialWorkers) || 0;
        seasM = Number(log.seasonalWorkers) || 0;
      } else if (log.hourlyOfficialWorkers || log.hourlySeasonalWorkers) {
        offM =
          Object.values(log.hourlyOfficialWorkers || {}).reduce<number>(
            (a, b) => a + (Number(b) || 0),
            0
          ) / 8;
        seasM =
          Object.values(log.hourlySeasonalWorkers || {}).reduce<number>(
            (a, b) => a + (Number(b) || 0),
            0
          ) / 8;
      } else {
        offM = Number(log.workersCount) || 0;
      }

      const offSlots = Object.values(log.hourlyOfficialWorkers || {})
        .map((v) => Number(v) || 0)
        .filter((v) => v > 0);
      const seasSlots = Object.values(log.hourlySeasonalWorkers || {})
        .map((v) => Number(v) || 0)
        .filter((v) => v > 0);
      const offP =
        offSlots.length > 0
          ? Math.round(Math.max(...offSlots))
          : Math.round(offM);
      const seasP =
        seasSlots.length > 0
          ? Math.round(Math.max(...seasSlots))
          : Math.round(seasM);

      const sKey = `${log.shift}_${log.lineId}`;
      const prev = shiftLineMap.get(sKey);
      if (!prev) {
        shiftLineMap.set(sKey, { off: offM, seas: seasM, offPeople: offP, seasPeople: seasP });
      } else {
        shiftLineMap.set(sKey, {
          off: Math.max(prev.off, offM),
          seas: Math.max(prev.seas, seasM),
          offPeople: Math.max(prev.offPeople, offP),
          seasPeople: Math.max(prev.seasPeople, seasP),
        });
      }
    });

    let offMandays = 0;
    let seasMandays = 0;
    let offPeople = 0;
    let seasPeople = 0;
    shiftLineMap.forEach((v) => {
      offMandays += v.off;
      seasMandays += v.seas;
      offPeople += v.offPeople;
      seasPeople += v.seasPeople;
    });

    // Live draft merge
    if (dateStr === formDate) {
      const hasSaved = rawLogs.some((l) => l.shift === formShift && getGroupForLog(l) === line);
      const formHasModel = formModelItems.some((item) => {
        const p = productCatalog.resolveProduct(item.productId);
        return (
          getGroupForProd(p) === line &&
          Object.values(item.hourlyActuals || {}).some((v) => (Number(v) || 0) > 0)
        );
      });
      if (!hasSaved) {
        if (line === 'RO' && (formOfficialCountRO > 0 || formSeasonalCountRO > 0 || formAggregates.totalEqQtyRO > 0 || formHasModel)) {
          offMandays += formOfficialCountRO;
          seasMandays += formSeasonalCountRO;
          actualAuto += formAggregates.totalEqQtyRO;
          offPeople += formLivePeople.RO.off;
          seasPeople += formLivePeople.RO.seas;
        } else if (line === 'BG' && (formOfficialCountBG > 0 || formSeasonalCountBG > 0 || formAggregates.totalEqQtyBG > 0 || formHasModel)) {
          offMandays += formOfficialCountBG;
          seasMandays += formSeasonalCountBG;
          actualAuto += formAggregates.totalEqQtyBG;
          offPeople += formLivePeople.BG.off;
          seasPeople += formLivePeople.BG.seas;
        } else if (line === 'RMA' && (formOfficialCountRMA > 0 || formSeasonalCountRMA > 0 || formAggregates.totalEqQtyRMA > 0 || formHasModel)) {
          offMandays += formOfficialCountRMA;
          seasMandays += formSeasonalCountRMA;
          actualAuto += formAggregates.totalEqQtyRMA;
          offPeople += formLivePeople.RMA.off;
          seasPeople += formLivePeople.RMA.seas;
        }
      }
    }

    // 3. Merge AutoDailyTracking overrides (both per-line and unified BG_RMA_${ymKey})
    const scopedOv = autoDailyOverrides[`${line}_${ymKey}`]?.[dateStr] || {};
    const bgRmaOv =
      line === 'BG' || line === 'RMA'
        ? autoDailyOverrides[`BG_RMA_${ymKey}`]?.[dateStr] || {}
        : {};

    const khsx =
      line === 'BG' && bgRmaOv.khsxNgayBg !== undefined
        ? bgRmaOv.khsxNgayBg
        : line === 'RMA' && bgRmaOv.khsxNgayRma !== undefined
        ? bgRmaOv.khsxNgayRma
        : scopedOv.khsxNgay !== undefined
        ? scopedOv.khsxNgay
        : Math.round(khsxAuto);

    const actual =
      line === 'BG' && bgRmaOv.slQuyDoiBg !== undefined
        ? bgRmaOv.slQuyDoiBg
        : line === 'RMA' && bgRmaOv.slQuyDoiRma !== undefined
        ? bgRmaOv.slQuyDoiRma
        : scopedOv.slQuyDoi !== undefined
        ? scopedOv.slQuyDoi
        : Math.round(actualAuto * 10) / 10;

    const officialMandays =
      line === 'BG' && bgRmaOv.congBg !== undefined
        ? bgRmaOv.congBg
        : line === 'RMA' && bgRmaOv.congRma !== undefined
        ? bgRmaOv.congRma
        : scopedOv.congChinhThuc !== undefined
        ? scopedOv.congChinhThuc
        : offMandays;

    const seasonalMandays =
      scopedOv.congThoiVu !== undefined
        ? scopedOv.congThoiVu
        : line === 'BG' && bgRmaOv.congBg !== undefined
        ? 0
        : line === 'RMA' && bgRmaOv.congRma !== undefined
        ? 0
        : seasMandays;

    // QR attendance & shared BG_RMA resolution
    const dayAtt = attendanceByDate.get(dateStr) || [];
    const qrOfficialIds = new Set<string>();
    dayAtt.forEach((rec) => {
      const w = workerById.get(rec.workerId);
      if (w && w.type === 'SEASONAL') return;
      const div = (rec.scannedDivision || w?.division || 'RO') as 'RO' | 'BG' | 'RMA';
      if (div === line) qrOfficialIds.add(rec.workerId);
    });
    const officialPeopleAuto = qrOfficialIds.size > 0 ? qrOfficialIds.size : offPeople;
    let officialPeople =
      scopedOv.tongNhanSuDiLam !== undefined ? scopedOv.tongNhanSuDiLam : officialPeopleAuto;

    let monthRosterVal = autoDailyRosters[`${line}_${ymKey}`];
    if (monthRosterVal === undefined && officialRosterByGroup[line] === 0) {
      const matchingKeys = Object.keys(autoDailyRosters)
        .filter((k) => k.startsWith(`${line}_`))
        .sort();
      if (matchingKeys.length > 0) {
        monthRosterVal = autoDailyRosters[matchingKeys[matchingKeys.length - 1]];
      }
    }

    let rosterBaseline =
      scopedOv.nhanSuHienHuu !== undefined
        ? scopedOv.nhanSuHienHuu
        : monthRosterVal !== undefined
        ? monthRosterVal
        : officialRosterByGroup[line];

    let absentAuto =
      (officialPeople > 0 || scopedOv.tongNhanSuDiLam !== undefined) && rosterBaseline > 0
        ? Math.max(0, Math.round((rosterBaseline - officialPeople) * 10) / 10)
        : 0;
    let absentPeople =
      scopedOv.tongNhanSuNghi !== undefined ? scopedOv.tongNhanSuNghi : absentAuto;

    // If BG or RMA shares workforce under BG_RMA_${ymKey}, bind shared roster & attendance cleanly
    if ((line === 'BG' || line === 'RMA') && scopedOv.tongNhanSuDiLam === undefined) {
      const shared = getSharedBgRmaPeopleForDay(dateStr);
      if (
        shared.hasSharedData ||
        (shared.officialPeople > 0 && officialPeople === 0) ||
        (shared.rosterPeople > 0 && rosterBaseline === 0)
      ) {
        officialPeople = shared.officialPeople;
        rosterBaseline = shared.rosterPeople;
        absentPeople = shared.absentPeople;
      }
    }

    const dinhMucNs =
      (officialMandays + seasonalMandays) * INDUSTRIAL_STANDARDS.standardQtyPerManday;
    const nsld = dinhMucNs > 0 ? (actual / dinhMucNs) * 100 : 0;
    const attendanceRate =
      officialPeople > 0
        ? Math.max(0, ((officialPeople - absentPeople) / officialPeople) * 100)
        : 0;

    const result: DailyAggStats = {
      khsx,
      actual,
      officialMandays,
      seasonalMandays,
      dinhMucNs,
      nsld,
      officialPeople,
      rosterPeople: rosterBaseline,
      seasonalPeople: seasPeople,
      absentPeople,
      attendanceRate,
    };
    dayLineStatsCache.set(cacheKey, result);
    return result;
  };

  // Aggregate stats over a list of dateStrs
  const aggregateDaysForDivision = (
    dateStrs: string[],
    div: ExecDivisionKey
  ): DailyAggStats => {
    if (div !== 'PXLR') {
      const list = dateStrs.map((d) => getDayLineStats(d, div));
      const khsx = list.reduce((s, x) => s + x.khsx, 0);
      const actual = list.reduce((s, x) => s + x.actual, 0);
      const officialMandays = list.reduce((s, x) => s + x.officialMandays, 0);
      const seasonalMandays = list.reduce((s, x) => s + x.seasonalMandays, 0);
      const dinhMucNs = list.reduce((s, x) => s + x.dinhMucNs, 0);
      const officialPeople = list.reduce((s, x) => s + x.officialPeople, 0);
      const rosterPeople = list.reduce((s, x) => s + x.rosterPeople, 0);
      const seasonalPeople = list.reduce((s, x) => s + x.seasonalPeople, 0);
      const absentPeople = list.reduce((s, x) => s + x.absentPeople, 0);
      return {
        khsx,
        actual,
        officialMandays,
        seasonalMandays,
        dinhMucNs,
        nsld: dinhMucNs > 0 ? (actual / dinhMucNs) * 100 : 0,
        officialPeople,
        rosterPeople,
        seasonalPeople,
        absentPeople,
        attendanceRate:
          officialPeople > 0
            ? Math.max(0, ((officialPeople - absentPeople) / officialPeople) * 100)
            : 0,
      };
    }

    // PXLR sums RO + BG + RMA for output/mandays, while deduplicating shared BG+RMA headcount
    const ro = aggregateDaysForDivision(dateStrs, 'RO');
    const bg = aggregateDaysForDivision(dateStrs, 'BG');
    const rma = aggregateDaysForDivision(dateStrs, 'RMA');
    const sharedBgRmaDays = dateStrs.map((d) => getSharedBgRmaPeopleForDay(d));
    const sharedOfficialPeople = sharedBgRmaDays.reduce((s, x) => s + x.officialPeople, 0);
    const sharedRosterPeople = sharedBgRmaDays.reduce((s, x) => s + x.rosterPeople, 0);
    const sharedAbsentPeople = sharedBgRmaDays.reduce((s, x) => s + x.absentPeople, 0);

    const khsx = ro.khsx + bg.khsx + rma.khsx;
    const actual = ro.actual + bg.actual + rma.actual;
    const officialMandays = ro.officialMandays + bg.officialMandays + rma.officialMandays;
    const seasonalMandays = ro.seasonalMandays + bg.seasonalMandays + rma.seasonalMandays;
    const dinhMucNs = ro.dinhMucNs + bg.dinhMucNs + rma.dinhMucNs;
    const officialPeople = ro.officialPeople + sharedOfficialPeople;
    const rosterPeople = ro.rosterPeople + sharedRosterPeople;
    const seasonalPeople = ro.seasonalPeople + bg.seasonalPeople + rma.seasonalPeople;
    const absentPeople = ro.absentPeople + sharedAbsentPeople;
    return {
      khsx,
      actual,
      officialMandays,
      seasonalMandays,
      dinhMucNs,
      nsld: dinhMucNs > 0 ? (actual / dinhMucNs) * 100 : 0,
      officialPeople,
      rosterPeople,
      seasonalPeople,
      absentPeople,
      attendanceRate:
        officialPeople > 0
          ? Math.max(0, ((officialPeople - absentPeople) / officialPeople) * 100)
          : 0,
    };
  };

  // Helper to resolve Quality 4M values (Auto from daily entries -> fallback legacy -> manual period override)
  const resolveQualityForPeriod = (
    periodKey: string, // `${year}-W${weekNum}` or `${year}-M${month}` or `D:${dateStr}`
    line: ExecQualityLineKey,
    dateStrsForRollup: string[],
    legacyWeekOrMonthNum?: { type: 'WEEK' | 'MONTH'; num: number }
  ): {
    opsError: number;
    materialError: number;
    materialNorm: number;
    totalError: number;
    isManual: boolean;
  } => {
    const defaultNorm = store.norms[line].materialNorm;
    const ov = store.qualityPeriodOverrides[periodKey]?.[line];

    // Rollup from daily manual/synced records if any exist
    const dailyRecs = dateStrsForRollup
      .map((ds) => store.qualityDaily[ds]?.[line])
      .filter((x): x is ExecQualityEntry => !!x && (x.opsError !== undefined || x.materialError !== undefined));

    let opsAuto = 0;
    let matAuto = 0;
    let normAuto = defaultNorm;
    let hasDaily = false;

    if (dailyRecs.length > 0) {
      hasDaily = true;
      const opsVals = dailyRecs.map((x) => x.opsError).filter((v): v is number => v !== undefined);
      const matVals = dailyRecs
        .map((x) => x.materialError)
        .filter((v): v is number => v !== undefined);
      const normVals = dailyRecs
        .map((x) => x.materialNorm)
        .filter((v): v is number => v !== undefined);
      opsAuto =
        opsVals.length > 0 ? opsVals.reduce((a, b) => a + b, 0) / opsVals.length : 0;
      matAuto =
        matVals.length > 0 ? matVals.reduce((a, b) => a + b, 0) / matVals.length : 0;
      if (normVals.length > 0) {
        normAuto = normVals[normVals.length - 1];
      }
    } else if (legacyWeekOrMonthNum?.type === 'WEEK') {
      const wkStr = `W${legacyWeekOrMonthNum.num}`;
      const leg = chartWeeklyDclrError.find((w) => w.week === wkStr);
      if (leg && leg.errorRate !== null) {
        opsAuto = Number((leg.errorRate * 0.7).toFixed(2));
        matAuto = Number((leg.errorRate * 0.3).toFixed(2));
      }
    } else if (legacyWeekOrMonthNum?.type === 'MONTH') {
      const leg = displayMonthlyDclrError.find((m) => m.month === legacyWeekOrMonthNum.num);
      if (leg && leg.errorRate !== null) {
        opsAuto = Number((leg.errorRate * 0.7).toFixed(2));
        matAuto = Number((leg.errorRate * 0.3).toFixed(2));
      }
    }

    const opsError = ov?.opsError !== undefined ? ov.opsError : Number(opsAuto.toFixed(2));
    const materialError =
      ov?.materialError !== undefined ? ov.materialError : Number(matAuto.toFixed(2));
    const materialNorm = ov?.materialNorm !== undefined ? ov.materialNorm : normAuto;
    const totalError =
      ov?.totalError !== undefined
        ? ov.totalError
        : Number((opsError + materialError).toFixed(2));

    return {
      opsError,
      materialError,
      materialNorm,
      totalError,
      isManual: !!ov || hasDaily,
    };
  };

  // Helper to resolve Scrap Cost for a week or month (from detailed items -> legacy -> manual)
  const resolveScrapForWeek = (weekNum: number): { RO: number; BG: number; PXLR: number; hasItems: boolean } => {
    const wkKey = `${selectedYear}-W${weekNum}`;
    const items = scrapItemsByWeek.get(wkKey) || [];
    const manual = store.scrapManual.weekly[wkKey] || {};

    let ro = 0;
    let bg = 0;
    if (items.length > 0) {
      items.forEach((it) => {
        const loss = (Number(it.qty) || 0) * (Number(it.unitPrice) || 0);
        if (it.line === 'RO') ro += loss;
        else bg += loss;
      });
    } else {
      const leg = chartWeeklyScrap.find((w) => w.week === `W${weekNum}`);
      const legTotal = leg?.scrapCost || 0;
      ro = manual.RO !== undefined ? manual.RO : Math.round(legTotal * 0.45);
      bg = manual.BG !== undefined ? manual.BG : Math.round(legTotal * 0.55);
    }

    if (items.length > 0) {
      if (manual.RO !== undefined) ro = manual.RO;
      if (manual.BG !== undefined) bg = manual.BG;
    }

    return { RO: ro, BG: bg, PXLR: ro + bg, hasItems: items.length > 0 };
  };

  const resolveScrapForMonth = (monthNum: number): { RO: number; BG: number; PXLR: number } => {
    const mKey = `${selectedYear}-M${monthNum}`;
    const manual = store.scrapManual.monthly[mKey] || {};
    const weeksInM = yearWeeks.filter((w) => w.days.some((d) => d.monthNum === monthNum));
    let roFromWeeks = 0;
    let bgFromWeeks = 0;
    let anyWeekData = false;
    weeksInM.forEach((w) => {
      const s = resolveScrapForWeek(w.id);
      if (s.PXLR > 0) {
        anyWeekData = true;
        roFromWeeks += s.RO;
        bgFromWeeks += s.BG;
      }
    });

    let ro = roFromWeeks;
    let bg = bgFromWeeks;
    if (!anyWeekData) {
      const leg = chartMonthlyScrap.find((m) => m.month === monthNum);
      const legTotal = leg?.scrapCost || 0;
      ro = Math.round(legTotal * 0.45);
      bg = Math.round(legTotal * 0.55);
    }
    if (manual.RO !== undefined) ro = manual.RO;
    if (manual.BG !== undefined) bg = manual.BG;
    return { RO: ro, BG: bg, PXLR: ro + bg };
  };

  // Resolve Weekly & Monthly Productivity (Sheet 2)
  const resolveWeeklyNsld = (weekNum: number, line: ExecQualityLineKey): { val: number; isManual: boolean } => {
    const wkKey = `${selectedYear}-W${weekNum}`;
    const manualVal = store.productivityManual.weekly[wkKey]?.[line];
    if (manualVal !== undefined) return { val: manualVal, isManual: true };

    const wkObj = yearWeeks.find((w) => w.id === weekNum);
    if (!wkObj) return { val: 0, isManual: false };
    const dates = wkObj.days.map((d) => d.dateStr);
    const stats = aggregateDaysForDivision(dates, line === 'PXLR' ? 'PXLR' : line);
    return { val: Number(stats.nsld.toFixed(1)), isManual: false };
  };

  const resolveMonthlyNsld = (monthNum: number, line: ExecQualityLineKey): { val: number; isManual: boolean } => {
    const mKey = `${selectedYear}-M${monthNum}`;
    const manualVal = store.productivityManual.monthly[mKey]?.[line];
    if (manualVal !== undefined) return { val: manualVal, isManual: true };

    const daysCount = new Date(selectedYear, monthNum, 0).getDate();
    const dates = Array.from({ length: daysCount }).map(
      (_, idx) => `${selectedYear}-${String(monthNum).padStart(2, '0')}-${String(idx + 1).padStart(2, '0')}`
    );
    const stats = aggregateDaysForDivision(dates, line === 'PXLR' ? 'PXLR' : line);
    if (stats.nsld > 0) return { val: Number(stats.nsld.toFixed(1)), isManual: false };

    // Fallback to historical metrics (processedMetrics2026 / metrics2025) if line is PXLR or general
    const histList = selectedYear === 2025 ? metrics2025 : processedMetrics2026;
    const mRow = histList.find((m) => m.month === monthNum);
    if (mRow && mRow.laborProductivityPercent !== null) {
      const base = Number(mRow.laborProductivityPercent) || 0;
      const ratio = line === 'PXLR' ? 1 : line === 'RO' ? 1.03 : 0.85;
      return { val: Number((base * ratio).toFixed(1)), isManual: false };
    }
    return { val: 0, isManual: false };
  };

  // =================== SHEET 1 DATA & SCOPE ===================
  const summaryScopeKey = useMemo(() => {
    if (summaryTimeMode === 'DAY') return `D:${summaryDayStr}`;
    if (summaryTimeMode === 'WEEK') return `W:${selectedYear}-W${selectedReportWeek}`;
    return `M:${selectedYear}-M${selectedMonth}`;
  }, [summaryTimeMode, summaryDayStr, selectedYear, selectedReportWeek, selectedMonth]);

  const summaryDates = useMemo(() => {
    if (summaryTimeMode === 'DAY') return [summaryDayStr];
    if (summaryTimeMode === 'WEEK') return activeWeekObj ? activeWeekObj.days.map((d) => d.dateStr) : [];
    const cnt = new Date(selectedYear, selectedMonth, 0).getDate();
    return Array.from({ length: cnt }).map(
      (_, i) => `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`
    );
  }, [summaryTimeMode, summaryDayStr, activeWeekObj, selectedYear, selectedMonth]);

  const summaryScopeLabel = useMemo(() => {
    if (summaryTimeMode === 'DAY') {
      return `NGÀY ${summaryDayStr.split('-').reverse().join('/')}`;
    }
    if (summaryTimeMode === 'WEEK') {
      return `TUẦN ${selectedReportWeek}`;
    }
    return `THÁNG ${selectedMonth}/${selectedYear}`;
  }, [summaryTimeMode, summaryDayStr, selectedReportWeek, selectedMonth, selectedYear]);

  const getSummaryDivisionData = (div: ExecDivisionKey) => {
    const agg = aggregateDaysForDivision(summaryDates, div);
    const ov = store.kpiOverrides[summaryScopeKey]?.[div] || {};
    const norm = store.norms[div];

    // Quality & Scrap auto sync for PXLR / RO / BG
    let autoErr = 0;
    let autoScrap = 0;
    if (div !== 'RMA') {
      if (summaryTimeMode === 'WEEK') {
        const q = resolveQualityForPeriod(
          `${selectedYear}-W${selectedReportWeek}`,
          div,
          summaryDates,
          { type: 'WEEK', num: selectedReportWeek }
        );
        autoErr = q.totalError;
        const sc = resolveScrapForWeek(selectedReportWeek);
        autoScrap = div === 'PXLR' ? sc.PXLR : div === 'RO' ? sc.RO : sc.BG;
      } else if (summaryTimeMode === 'MONTH') {
        const q = resolveQualityForPeriod(
          `${selectedYear}-M${selectedMonth}`,
          div,
          summaryDates,
          { type: 'MONTH', num: selectedMonth }
        );
        autoErr = q.totalError;
        const sc = resolveScrapForMonth(selectedMonth);
        autoScrap = div === 'PXLR' ? sc.PXLR : div === 'RO' ? sc.RO : sc.BG;
      } else {
        const q = resolveQualityForPeriod(`D:${summaryDayStr}`, div, [summaryDayStr]);
        autoErr = q.totalError;
      }
    }

    // Monthly historical NSLD fallback when month mode has no shift logs
    let autoNsld = Number(agg.nsld.toFixed(1));
    if (summaryTimeMode === 'MONTH' && autoNsld === 0 && div !== 'RMA') {
      autoNsld = resolveMonthlyNsld(selectedMonth, div).val;
    }

    const khsx = ov.khsx !== undefined ? ov.khsx : Math.round(agg.khsx);
    const actual = ov.actual !== undefined ? ov.actual : Math.round(agg.actual);
    const nsld = ov.nsld !== undefined ? ov.nsld : autoNsld;
    const attendance =
      ov.attendance !== undefined ? ov.attendance : Number(agg.attendanceRate.toFixed(1));
    const errorRate = ov.errorRate !== undefined ? ov.errorRate : Number(autoErr.toFixed(2));
    const scrapCost = ov.scrapCost !== undefined ? ov.scrapCost : Math.round(autoScrap);

    return {
      khsx,
      actual,
      nsld,
      attendance,
      errorRate,
      scrapCost,
      norm,
      ov,
      rmaNote: ov.rmaNote,
    };
  };

  const commitKpiCellEdit = (div: ExecDivisionKey, metric: keyof Omit<ExecKpiOverride, 'rmaNote'>) => {
    const trimmed = kpiDraftVal.trim();
    persistStore((prev) => {
      const nextOvs = { ...prev.kpiOverrides };
      const scopeMap = { ...(nextOvs[summaryScopeKey] || {}) };
      const divMap = { ...(scopeMap[div] || {}) };

      if (trimmed === '') {
        delete divMap[metric];
      } else {
        const parsed = Number(trimmed.replace(/,/g, '.'));
        if (!Number.isNaN(parsed) && parsed >= 0) {
          divMap[metric] = parsed;
        }
      }

      if (Object.keys(divMap).length === 0) delete scopeMap[div];
      else scopeMap[div] = divMap;
      if (Object.keys(scopeMap).length === 0) delete nextOvs[summaryScopeKey];
      else nextOvs[summaryScopeKey] = scopeMap;

      return { ...prev, kpiOverrides: nextOvs };
    });
    setEditingKpiCell(null);
  };

  // =================== SHEET 2 DATA (NĂNG SUẤT) ===================
  const prodWeeklyRange = useMemo(() => {
    const end = Math.min(yearWeeks.length, Math.max(prodWindowSize, prodEndWeek));
    const start = Math.max(1, end - prodWindowSize + 1);
    const list = [];
    for (let w = start; w <= end; w++) {
      list.push(w);
    }
    return list;
  }, [yearWeeks.length, prodEndWeek, prodWindowSize]);

  const prodMonthsRange = useMemo(() => {
    const endMonth = selectedMonth >= 5 ? selectedMonth : 12;
    const startMonth = Math.max(1, endMonth - 4);
    const list: number[] = [];
    for (let m = startMonth; m <= endMonth; m++) list.push(m);
    return list;
  }, [selectedMonth]);

  const prodWeeklyChartsData = useMemo(() => {
    const buildForLine = (line: ExecQualityLineKey) =>
      prodWeeklyRange.map((w) => {
        const res = resolveWeeklyNsld(w, line);
        return {
          label: `Tuần ${w}`,
          weekNum: w,
          value: res.val,
          isManual: res.isManual,
          isCurrent: w === currentLiveWeekId || w === selectedReportWeek,
        };
      });
    return {
      PXLR: buildForLine('PXLR'),
      RO: buildForLine('RO'),
      BG: buildForLine('BG'),
    };
  }, [prodWeeklyRange, store.productivityManual.weekly, productionLogs, monthlyPlanKhsxByDay, productCatalog, attendanceLogs, autoDailyOverrides, autoDailyRosters, officialRosterByGroup, selectedYear, currentLiveWeekId, selectedReportWeek]);

  const prodMonthlyChartsData = useMemo(() => {
    const buildForLine = (line: ExecQualityLineKey) =>
      prodMonthsRange.map((m) => {
        const res = resolveMonthlyNsld(m, line);
        return {
          label: `Tháng ${m}`,
          monthNum: m,
          value: res.val,
          isManual: res.isManual,
        };
      });
    return {
      PXLR: buildForLine('PXLR'),
      RO: buildForLine('RO'),
      BG: buildForLine('BG'),
    };
  }, [prodMonthsRange, store.productivityManual.monthly, productionLogs, monthlyPlanKhsxByDay, productCatalog, attendanceLogs, autoDailyOverrides, autoDailyRosters, officialRosterByGroup, processedMetrics2026, metrics2025, selectedYear]);

  // =================== SHEET 3 DATA (CHẤT LƯỢNG 4M) ===================
  const qualPeriods = useMemo(() => {
    if (qualTimeMode === 'MONTH') {
      const endM = Math.max(4, selectedMonth);
      const startM = Math.max(1, endM - 3);
      return Array.from({ length: endM - startM + 1 }).map((_, idx) => {
        const m = startM + idx;
        const cnt = new Date(selectedYear, m, 0).getDate();
        const dates = Array.from({ length: cnt }).map(
          (__, di) => `${selectedYear}-${String(m).padStart(2, '0')}-${String(di + 1).padStart(2, '0')}`
        );
        return {
          key: `${selectedYear}-M${m}`,
          label: `Tháng ${m}`,
          isSelected: m === selectedMonth,
          dates,
          legacy: { type: 'MONTH' as const, num: m },
        };
      });
    }
    if (qualTimeMode === 'DAY') {
      const endDate = new Date(qualEditDate || formDate);
      const result = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(endDate);
        d.setDate(endDate.getDate() - i);
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        result.push({
          key: `D:${ds}`,
          label: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
          isSelected: ds === qualEditDate,
          dates: [ds],
          legacy: undefined,
        });
      }
      return result;
    }
    const end = Math.min(yearWeeks.length, Math.max(4, qualEndWeek));
    const start = Math.max(1, end - 3);
    return Array.from({ length: end - start + 1 }).map((_, idx) => {
      const wNum = start + idx;
      const wk = yearWeeks.find((x) => x.id === wNum);
      return {
        key: `${selectedYear}-W${wNum}`,
        label: `Tuần ${wNum}`,
        isSelected: wNum === selectedReportWeek,
        dates: wk ? wk.days.map((d) => d.dateStr) : [],
        legacy: { type: 'WEEK' as const, num: wNum },
      };
    });
  }, [qualTimeMode, selectedMonth, selectedYear, qualEditDate, formDate, yearWeeks, qualEndWeek, selectedReportWeek]);

  // =================== SHEET 4 DATA (HƯ HỎNG) ===================
  const activeWeekKey = `${selectedYear}-W${selectedReportWeek}`;
  const activeScrapItems = useMemo(() => {
    return store.scrapItems.filter((it) => {
      if (it.weekKey !== activeWeekKey) return false;
      if (scrapOnlyKey && !it.isKeyItem) return false;
      if (scrapSearch.trim()) {
        const q = scrapSearch.trim().toLowerCase();
        if (
          !it.materialCode.toLowerCase().includes(q) &&
          !it.materialName.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [store.scrapItems, activeWeekKey, scrapOnlyKey, scrapSearch]);

  const scrapWeeklyChartSeries = useMemo(() => {
    const count = scrapChartRange === '4T' ? 4 : scrapChartRange === '6T' ? 6 : 12;
    const end = selectedReportWeek;
    const start = Math.max(1, end - count + 1);
    const arr = [];
    for (let w = start; w <= end; w++) {
      const s = resolveScrapForWeek(w);
      arr.push({
        label: `W${w}`,
        weekNum: w,
        costM: Number((s.PXLR / 1_000_000).toFixed(2)),
        totalVnd: s.PXLR,
      });
    }
    return arr;
  }, [scrapChartRange, selectedReportWeek, store.scrapItems, store.scrapManual.weekly, chartWeeklyScrap, selectedYear]);

  const scrapMonthlyChartSeries = useMemo(() => {
    const endM = Math.max(5, selectedMonth);
    const startM = Math.max(1, endM - 4);
    const arr = [];
    for (let m = startM; m <= endM; m++) {
      const s = resolveScrapForMonth(m);
      arr.push({
        label: `Tháng ${m}`,
        monthNum: m,
        costM: Number((s.PXLR / 1_000_000).toFixed(2)),
        totalVnd: s.PXLR,
      });
    }
    return arr;
  }, [selectedMonth, store.scrapItems, store.scrapManual, chartMonthlyScrap, chartWeeklyScrap, selectedYear]);

  const yearTotalScrapVnd = useMemo(() => {
    let total = 0;
    for (let m = 1; m <= 12; m++) {
      total += resolveScrapForMonth(m).PXLR;
    }
    return total;
  }, [store.scrapItems, store.scrapManual, chartMonthlyScrap, chartWeeklyScrap, selectedYear]);

  const currentScrapTotals = useMemo(() => {
    if (scrapTimeMode === 'MONTH') {
      return resolveScrapForMonth(selectedMonth);
    }
    return resolveScrapForWeek(selectedReportWeek);
  }, [scrapTimeMode, selectedMonth, selectedReportWeek, store.scrapItems, store.scrapManual, chartWeeklyScrap, chartMonthlyScrap, selectedYear]);

  const handleExportScrapTemplate = () => {
    const rows = [
      ['MÃ VT', 'TÊN LINH KIỆN VẬT TƯ', 'DÂY CHUYỀN (RO/BG)', 'SL', 'ĐƠN GIÁ', 'TRỌNG ĐIỂM (1/0)', 'ĐÁNH GIÁ'],
      ['VT-BG-001', 'Mặt kính bếp gas dương 700mm', 'BG', 2, 185000, 1, 'Vỡ kính khi ép'],
      ['VT-RO-002', 'Lõi lọc RO 100GPD', 'RO', 1, 210000, 0, 'Lỗi đầu nối'],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 15 }, { wch: 32 }, { wch: 18 }, { wch: 8 }, { wch: 14 }, { wch: 15 }, { wch: 24 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `HuHong_W${selectedReportWeek}`);
    XLSX.writeFile(wb, `Mau_Hu_Hong_W${selectedReportWeek}_${selectedYear}.xlsx`);
    showToastSuccess?.(`Đã xuất file mẫu hư hỏng Tuần W${selectedReportWeek}!`);
  };

  const handleUploadScrapExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const sheetName = wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
      const imported: ExecScrapItem[] = [];
      rows.forEach((row, idx) => {
        const code = String(row['MÃ VT'] || row['Ma VT'] || row['code'] || `VT-${idx + 1}`).trim();
        const name = String(row['TÊN LINH KIỆN VẬT TƯ'] || row['Ten vat tu'] || row['name'] || '').trim();
        const rawLine = String(row['DÂY CHUYỀN (RO/BG)'] || row['Dây chuyền'] || row['line'] || 'BG').toUpperCase();
        const line: 'BG' | 'RO' = rawLine.includes('RO') ? 'RO' : 'BG';
        const qty = Number(row['SL'] || row['qty'] || 0) || 0;
        const unitPrice = Number(row['ĐƠN GIÁ'] || row['unitPrice'] || 0) || 0;
        const isKey = Number(row['TRỌNG ĐIỂM (1/0)'] || row['isKeyItem'] || 0) === 1;
        const evaluation = String(row['ĐÁNH GIÁ'] || row['note'] || '').trim();
        if (name || code) {
          imported.push({
            id: `scr_${Date.now()}_${idx}`,
            weekKey: activeWeekKey,
            line,
            materialCode: code,
            materialName: name || code,
            qty,
            unitPrice,
            isKeyItem: isKey,
            evaluation,
          });
        }
      });
      if (imported.length === 0) {
        showToastError?.('File Excel không có dòng vật tư hợp lệ.');
        return;
      }
      persistStore((prev) => ({
        ...prev,
        scrapItems: [...prev.scrapItems.filter((x) => x.weekKey !== activeWeekKey), ...imported],
      }));
      showToastSuccess?.(`Đã nhập ${imported.length} mục hư hỏng vào Tuần W${selectedReportWeek}!`);
    } catch {
      showToastError?.('Không đọc được file Excel. Vui lòng dùng đúng File Mẫu.');
    } finally {
      e.target.value = '';
    }
  };

  // =================== SHEET 5 (6. KHSX & NHÂN LỰC) DATA ===================
  const manpowerDaysRows = useMemo(() => {
    const days = activeWeekObj ? activeWeekObj.days : [];
    const wkOv = store.manpowerWeeks[activeWeekKey]?.days || {};
    return days.map((d) => {
      const [yStr, mStr, dayStr] = d.dateStr.split('-');
      const ymKey = `${yStr}-${mStr}`;
      const dNum = Number(dayStr);
      const mPlan = monthlyPlan[ymKey];

      const roItems: { label: string; qty: number }[] = [];
      const bgItems: { label: string; qty: number }[] = [];
      const rmaItems: { label: string; qty: number }[] = [];

      const pushPlanItem = (
        target: { label: string; qty: number }[],
        label: string,
        qty: number
      ) => {
        const existing = target.find((x) => x.label === label);
        if (existing) {
          existing.qty += qty;
        } else {
          target.push({ label, qty });
        }
      };

      if (mPlan) {
        Object.entries(mPlan).forEach(([prodId, dayRec]) => {
          const qty = Number(dayRec?.[dNum]) || 0;
          if (qty <= 0) return;
          const pDef = productCatalog.resolveProduct(prodId);
          const grp = getGroupForProd(pDef || { id: prodId, code: prodId });
          const label = formatShortModelLabel(pDef?.name || prodId, pDef?.code || prodId);
          if (grp === 'BG') pushPlanItem(bgItems, label, qty);
          else if (grp === 'RMA') pushPlanItem(rmaItems, label, qty);
          else pushPlanItem(roItems, label, qty);
        });
      }

      // Fallback to productionLogs planQty if monthlyPlan has no entries for a group on that day
      const dayLogs = logsByDate.get(d.dateStr) || [];
      dayLogs.forEach((l) => {
        const qty = Number(l.planQty) || 0;
        if (qty <= 0) return;
        const pDef = productCatalog.resolveProduct(l.productId);
        const grp = getGroupForLog(l);
        const label = formatShortModelLabel(
          pDef?.name || l.productName || l.productId,
          pDef?.code || l.productId
        );
        if (grp === 'BG' && bgItems.length === 0) pushPlanItem(bgItems, label, qty);
        else if (grp === 'RMA' && rmaItems.length === 0) pushPlanItem(rmaItems, label, qty);
        else if (grp === 'RO' && roItems.length === 0) pushPlanItem(roItems, label, qty);
      });

      const formatPlanList = (list: { label: string; qty: number }[]) =>
        list.map((x) => `${x.label} (${x.qty.toLocaleString('vi-VN')})`).join(' + ');

      const autoPlanDetail =
        roItems.length > 0 ? formatPlanList(roItems) : 'Chưa có KHSX';

      const rmaBgParts: string[] = [];
      if (rmaItems.length > 0) {
        rmaBgParts.push(`RMA: ${formatPlanList(rmaItems)}`);
      }
      if (bgItems.length > 0) {
        rmaBgParts.push(`BG: ${formatPlanList(bgItems)}`);
      }
      const autoGroupTag = rmaBgParts.length > 0 ? rmaBgParts.join(' | ') : 'Chưa có KH RMA/BG';

      const roStat = getDayLineStats(d.dateStr, 'RO');
      const bgStat = getDayLineStats(d.dateStr, 'BG');
      const rmaStat = getDayLineStats(d.dateStr, 'RMA');
      const sharedBgRma = getSharedBgRmaPeopleForDay(d.dateStr);

      // NS chính thức theo nhân sự hiện hữu (RO + nhóm dùng chung BG & RMA)
      const roRoster = Math.round(roStat.rosterPeople);
      const bgRoster = Math.round(sharedBgRma.rosterPeople);
      const rmaRoster = bgRoster;

      const lineOff = roRoster + bgRoster;
      const lineSeas = Math.round(
        roStat.seasonalPeople + bgStat.seasonalPeople + rmaStat.seasonalPeople > 0
          ? roStat.seasonalPeople + bgStat.seasonalPeople + rmaStat.seasonalPeople
          : roStat.seasonalMandays + bgStat.seasonalMandays + rmaStat.seasonalMandays
      );
      const autoLineStaff =
        lineOff > 0 || lineSeas > 0 ? `${lineOff} NS CT + ${lineSeas}TV` : '0 NS CT + 0TV';

      const rmaOff = rmaRoster;
      const rmaSeas = Math.round(
        bgStat.seasonalPeople + rmaStat.seasonalPeople > 0
          ? bgStat.seasonalPeople + rmaStat.seasonalPeople
          : bgStat.seasonalMandays + rmaStat.seasonalMandays
      );
      const autoRmaStaff =
        rmaOff > 0 || rmaSeas > 0 ? `${rmaOff} NS CT + ${rmaSeas}TV` : '0 NS CT + 0TV';

      const dayOv = wkOv[d.dateStr] || {};
      return {
        dateStr: d.dateStr,
        displayDate: `${dayStr}/${mStr}/${yStr}`,
        planDetail: dayOv.planDetail !== undefined ? dayOv.planDetail : autoPlanDetail,
        groupTag: dayOv.groupTag !== undefined ? dayOv.groupTag : autoGroupTag,
        lineStaff: dayOv.lineStaff !== undefined ? dayOv.lineStaff : autoLineStaff,
        rmaStaff: dayOv.rmaStaff !== undefined ? dayOv.rmaStaff : autoRmaStaff,
        hasLineOverride: dayOv.lineStaff !== undefined,
        hasRmaOverride: dayOv.rmaStaff !== undefined,
        roRoster,
        bgRoster,
        rmaRoster,
        workingLineOff: Math.round(roStat.officialPeople + sharedBgRma.officialPeople),
        workingRmaOff: Math.round(sharedBgRma.officialPeople),
        lineOff,
        lineSeas,
        rmaOff,
        rmaSeas,
      };
    });
  }, [activeWeekObj, store.manpowerWeeks, activeWeekKey, monthlyPlan, productCatalog, logsByDate, attendanceLogs, autoDailyRosters, autoDailyOverrides, officialRosterByGroup]);

  const manpowerSummaryCards = useMemo(() => {
    const ov = store.manpowerWeeks[activeWeekKey] || {};
    const activeLineDays = manpowerDaysRows.filter((r) => r.lineOff > 0 || r.lineSeas > 0);
    const activeRmaDays = manpowerDaysRows.filter((r) => r.rmaOff > 0 || r.rmaSeas > 0);
    const loggedLineDays = manpowerDaysRows.filter((r) => r.workingLineOff > 0);
    const loggedRmaDays = manpowerDaysRows.filter((r) => r.workingRmaOff > 0);

    const avgLineOff =
      activeLineDays.length > 0
        ? Math.round(activeLineDays.reduce((s, r) => s + r.lineOff, 0) / activeLineDays.length)
        : 0;
    const avgRoRoster =
      activeLineDays.length > 0
        ? Math.round(activeLineDays.reduce((s, r) => s + r.roRoster, 0) / activeLineDays.length)
        : 0;
    const avgBgRoster =
      activeLineDays.length > 0
        ? Math.round(activeLineDays.reduce((s, r) => s + r.bgRoster, 0) / activeLineDays.length)
        : 0;
    const avgWorkingLineOff =
      loggedLineDays.length > 0
        ? Math.round(
            loggedLineDays.reduce((s, r) => s + r.workingLineOff, 0) / loggedLineDays.length
          )
        : avgLineOff;
    const avgLineTotal =
      activeLineDays.length > 0
        ? Math.round(
            activeLineDays.reduce((s, r) => s + r.lineOff + r.lineSeas, 0) / activeLineDays.length
          )
        : 0;

    const avgRmaOff =
      activeRmaDays.length > 0
        ? Math.round(activeRmaDays.reduce((s, r) => s + r.rmaOff, 0) / activeRmaDays.length)
        : 0;
    const avgWorkingRmaOff =
      loggedRmaDays.length > 0
        ? Math.round(loggedRmaDays.reduce((s, r) => s + r.workingRmaOff, 0) / loggedRmaDays.length)
        : avgRmaOff;
    const avgRmaTotal =
      activeRmaDays.length > 0
        ? Math.round(
            activeRmaDays.reduce((s, r) => s + r.rmaOff + r.rmaSeas, 0) / activeRmaDays.length
          )
        : 0;

    const firstDate = manpowerDaysRows[0]?.displayDate || '';
    const lastDate = manpowerDaysRows[manpowerDaysRows.length - 1]?.displayDate || '';

    return {
      lineSummary:
        ov.lineSummary !== undefined
          ? ov.lineSummary
          : avgLineTotal > 0
          ? `${avgWorkingLineOff}/${avgLineTotal} NS Line`
          : 'Chưa có NS Line',
      lineSub: `Hiện hữu: RO ${avgRoRoster} CT • BG/RMA ${avgBgRoster} CT (Tổng ${avgLineOff} CT)`,
      rmaSummary:
        ov.rmaSummary !== undefined
          ? ov.rmaSummary
          : avgRmaTotal > 0
          ? `RMA ${avgWorkingRmaOff}/${avgRmaTotal}NS`
          : 'RMA 0/0NS',
      rmaSub: `Hiện hữu dùng chung BG & RMA: ${avgRmaOff} NS CT`,
      dateRange: firstDate && lastDate ? `${firstDate} → ${lastDate}` : '—',
    };
  }, [store.manpowerWeeks, activeWeekKey, manpowerDaysRows]);

  // Quick slide steppers
  const activeSlideIdx = SLIDES.findIndex((s) => s.key === activeSlide);
  const stepSlide = (delta: number) => {
    const nextIdx = Math.max(0, Math.min(SLIDES.length - 1, activeSlideIdx + delta));
    setActiveSlide(SLIDES[nextIdx].key);
  };

  // Summary Week pills around selectedReportWeek
  const summaryWeekPills = useMemo(() => {
    const minW = Math.max(1, selectedReportWeek - 1);
    const maxW = Math.min(yearWeeks.length, minW + 4);
    const list: number[] = [];
    for (let w = minW; w <= maxW; w++) list.push(w);
    return list;
  }, [selectedReportWeek, yearWeeks.length]);

  return (
    <motion.div
      className="exec-report-shell space-y-4"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      {/* TOP UNIFIED SHEET NAVIGATION RIBBON */}
      <div className="exec-top-ribbon bg-[#005f6b] text-white rounded-xl shadow-lg border border-[#004852] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-lg bg-[#c8102e] text-white shadow shrink-0">
            <Presentation className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-black uppercase tracking-wide text-white truncate">
              BÁO CÁO TỔNG HỢP SẢN XUẤT DCLR ({yearWeeks.length > 0 ? `W${selectedReportWeek}.${selectedYear}` : selectedYear})
            </div>
            <div className="text-[11px] font-semibold text-teal-100/90">
              Tự động tổng hợp dữ liệu hệ thống &amp; cho phép nhập bổ sung thủ công mọi sheet
            </div>
          </div>
        </div>

        {/* 6 Sheet Selector Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {SLIDES.map((s) => {
            const isAct = activeSlide === s.key;
            return (
              <button
                key={s.key}
                type="button"
                data-active={isAct ? 'true' : 'false'}
                onClick={() => setActiveSlide(s.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 border ${
                  isAct
                    ? 'bg-white text-[#005f6b] border-white shadow'
                    : 'bg-white/10 text-white border-white/25 hover:bg-white/20'
                }`}
              >
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                    isAct ? 'bg-[#c8102e] text-white' : 'bg-black/25 text-teal-100'
                  }`}
                >
                  {s.num}
                </span>
                <span>{s.title}</span>
              </button>
            );
          })}
        </div>

        {/* Prev / Next Slide Steppers */}
        <div className="inline-flex items-center gap-1 bg-white/10 border border-white/25 rounded-lg p-1 shrink-0">
          <button
            type="button"
            disabled={activeSlideIdx <= 0}
            onClick={() => stepSlide(-1)}
            className="px-2 py-1 rounded text-xs font-bold text-white hover:bg-white/20 disabled:opacity-40 cursor-pointer flex items-center gap-1"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Trước</span>
          </button>
          <span className="px-2 text-[11px] font-mono font-bold text-teal-100">
            {activeSlideIdx + 1}/{SLIDES.length}
          </span>
          <button
            type="button"
            disabled={activeSlideIdx >= SLIDES.length - 1}
            onClick={() => stepSlide(1)}
            className="px-2 py-1 rounded text-xs font-bold text-white hover:bg-white/20 disabled:opacity-40 cursor-pointer flex items-center gap-1"
          >
            <span>Sau</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ===================================================================
          SLIDE 0: COVER PAGE (Bìa Báo Cáo)
         =================================================================== */}
      {activeSlide === 'cover' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          {/* Red Slanted Sunhouse Header */}
          <div className="relative bg-[#c8102e] h-52 md:h-64 flex items-center px-8 md:px-16 overflow-hidden">
            {/* Diagonal white cut at bottom */}
            <div
              className="absolute bottom-0 left-0 right-0 h-16 bg-white"
              style={{ clipPath: 'polygon(0 0, 100% 95%, 100% 100%, 0 100%)' }}
            />
            <div
              className="absolute bottom-0 left-0 right-0 h-16 bg-[#005f6b]"
              style={{ clipPath: 'polygon(0 0, 100% 85%, 100% 96%, 0 11%)' }}
            />

            {/* Authentic Sunhouse Logo Mark */}
            <div className="relative z-10 flex flex-col items-center">
              <div className="w-28 h-24 rounded-2xl bg-[#006b76] border-4 border-white shadow-lg flex items-center justify-center relative">
                <div className="px-4 py-1.5 rounded-full bg-[#c8102e] border-2 border-white shadow text-white font-black tracking-wider text-base">
                  SUNHOUSE<sup className="text-[9px] ml-0.5">®</sup>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsCoverEdit((v) => !v)}
              className="absolute top-4 right-4 z-10 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isCoverEdit ? 'Xong' : 'Chỉnh sửa Bìa'}</span>
            </button>
          </div>

          {/* Cover Body */}
          <div className="px-8 md:px-16 pt-6 pb-16 space-y-6 bg-white">
            {isCoverEdit ? (
              <div className="max-w-xl space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Tiêu đề báo cáo (để trống để tự động theo tuần)
                  </label>
                  <input
                    type="text"
                    value={store.cover.customTitle || ''}
                    onChange={(e) =>
                      persistStore((p) => ({
                        ...p,
                        cover: { ...p.cover, customTitle: e.target.value },
                      }))
                    }
                    placeholder={`BÁO CÁO SẢN XUẤT DCLR W${selectedReportWeek}.${selectedYear}`}
                    className="w-full px-3 py-2 rounded border border-slate-300 text-sm font-bold text-slate-900 bg-white"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Phòng/ ban</label>
                    <input
                      type="text"
                      value={store.cover.department}
                      onChange={(e) =>
                        persistStore((p) => ({
                          ...p,
                          cover: { ...p.cover, department: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded border border-slate-300 text-sm text-slate-900 bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Trình bày</label>
                    <input
                      type="text"
                      value={store.cover.presenter}
                      onChange={(e) =>
                        persistStore((p) => ({
                          ...p,
                          cover: { ...p.cover, presenter: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded border border-slate-300 text-sm text-slate-900 bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Ngày báo cáo</label>
                    <input
                      type="text"
                      value={store.cover.reportDate}
                      onChange={(e) =>
                        persistStore((p) => ({
                          ...p,
                          cover: { ...p.cover, reportDate: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded border border-slate-300 text-sm text-slate-900 bg-white"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-3xl md:text-4xl font-black text-[#005f6b] tracking-tight">
                  {store.cover.customTitle?.trim() ||
                    `BÁO CÁO SẢN XUẤT DCLR W${selectedReportWeek}.${selectedYear}`}
                </h2>
                <div className="space-y-2 text-base italic text-[#005f6b] max-w-sm">
                  <div className="flex justify-between">
                    <span>Phòng/ ban:</span>
                    <span className="font-semibold">{store.cover.department}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Trình bày:</span>
                    <span className="font-semibold">{store.cover.presenter}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Ngày:</span>
                    <span className="font-semibold">{store.cover.reportDate}</span>
                  </div>
                </div>
              </>
            )}

            <div className="pt-4 flex flex-wrap gap-2">
              {SLIDES.slice(1).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setActiveSlide(s.key)}
                  className="px-4 py-2 rounded-lg bg-[#005f6b] hover:bg-[#004c56] text-white text-xs font-bold cursor-pointer flex items-center gap-2 shadow-sm"
                >
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-black">
                    {s.num}
                  </span>
                  <span>Mở {s.title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          SLIDE 1: EXECUTIVE SUMMARY (Tổng Thể)
         =================================================================== */}
      {activeSlide === 'summary' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          {/* Teal + Red Presentation Title Strip */}
          <div className="flex items-stretch bg-[#005f6b] text-white">
            <div className="w-12 bg-[#c8102e] shrink-0" />
            <div className="px-5 py-3 flex-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-black uppercase tracking-wide text-white">
                BÁO CÁO SẢN XUẤT DCLR ({summaryTimeMode === 'WEEK' ? `W${selectedReportWeek}` : summaryScopeLabel})
              </h2>
              <span className="text-xs font-semibold text-teal-100">
                Nhấp trực tiếp vào số trên từng thẻ để nhập/điều chỉnh thủ công khi chưa có dữ liệu tự động
              </span>
            </div>
          </div>

          {/* Dark Navy Sub-Header Controls */}
          <div className="exec-navy-bar bg-[#132242] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 max-w-md">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-black flex items-center justify-center shrink-0">
                1
              </div>
              <div>
                <div className="text-base font-black uppercase text-white">
                  BÁO CÁO TỔNG THỂ - EXECUTIVE SUMMARY ({summaryTimeMode === 'WEEK' ? `W${selectedReportWeek}` : summaryScopeLabel})
                </div>
                <p className="text-xs text-slate-300 mt-0.5">
                  Báo cáo số liệu chi tiết {summaryScopeLabel}: Kế hoạch, Thực hiện, NSLĐ, Đi làm, Tỉ lệ lỗi và Chi phí hư hỏng.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              {/* Time Mode + Quick Week Strip */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex bg-white/10 border border-white/20 rounded-lg p-1 gap-1">
                  {(['DAY', 'WEEK', 'MONTH'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSummaryTimeMode(mode)}
                      className={`px-3 py-1 rounded text-xs font-bold cursor-pointer transition ${
                        summaryTimeMode === mode
                          ? 'bg-sky-500 text-white shadow'
                          : 'text-slate-200 hover:bg-white/15'
                      }`}
                    >
                      {mode === 'DAY' ? 'Theo Ngày' : mode === 'WEEK' ? 'Theo Tuần' : 'Theo Tháng'}
                    </button>
                  ))}
                </div>

                {summaryTimeMode === 'DAY' && (
                  <input
                    type="date"
                    value={summaryDayStr}
                    onChange={(e) => setSummaryDayStr(e.target.value)}
                    className="px-2.5 py-1 rounded bg-white text-slate-900 text-xs font-bold"
                  />
                )}

                {summaryTimeMode === 'WEEK' && (
                  <div className="inline-flex flex-wrap items-center gap-1 bg-white/10 border border-white/20 rounded-lg p-1">
                    <button
                      type="button"
                      onClick={() => setSelectedReportWeek(Math.max(1, selectedReportWeek - 1))}
                      className="px-1.5 py-1 text-white hover:bg-white/15 rounded cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    {summaryWeekPills.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setSelectedReportWeek(w)}
                        className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                          w === selectedReportWeek
                            ? 'bg-emerald-500 text-white shadow'
                            : 'text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        W{w} {w === currentLiveWeekId ? 'Hiện tại' : ''}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedReportWeek(Math.min(yearWeeks.length, selectedReportWeek + 1))
                      }
                      className="px-1.5 py-1 text-white hover:bg-white/15 rounded cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <select
                      value={selectedReportWeek}
                      onChange={(e) => setSelectedReportWeek(Number(e.target.value))}
                      className="ml-1 px-2 py-1 rounded bg-slate-900 text-white text-xs font-bold border border-white/20"
                    >
                      {yearWeeks.map((w) => (
                        <option key={w.id} value={w.id}>
                          W{w.id} {w.id === currentLiveWeekId ? '(Tuần hiện tại)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {summaryTimeMode === 'MONTH' && (
                  <select
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(Number(e.target.value))}
                    className="px-3 py-1 rounded bg-white text-slate-900 text-xs font-bold"
                  >
                    {Array.from({ length: 12 }).map((_, i) => (
                      <option key={i + 1} value={i + 1}>
                        Tháng {i + 1}/{selectedYear}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* View mode + Norms Modal */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex bg-white/10 border border-white/20 rounded-lg p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setSummaryViewMode('cards')}
                    className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                      summaryViewMode === 'cards'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    Dạng Thẻ Giao Ban
                  </button>
                  <button
                    type="button"
                    onClick={() => setSummaryViewMode('table')}
                    className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                      summaryViewMode === 'table'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    Bảng Định Mức Chuẩn
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsNormModalOpen((v) => !v)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#e11d48] hover:bg-[#be123c] text-white text-xs font-black cursor-pointer flex items-center gap-1.5 shadow"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa Định mức &amp; Mục tiêu</span>
                </button>
              </div>
            </div>
          </div>

          {/* Inline Norm & Target Configurator */}
          {isNormModalOpen && (
            <div className="bg-slate-50 border-b border-slate-200 px-5 py-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-slate-800">
                  Cài đặt Định mức &amp; Mục tiêu Chuẩn các Dây chuyền
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      persistStore((p) => ({
                        ...p,
                        norms: {
                          PXLR: { ...DEFAULT_EXEC_NORMS.PXLR },
                          RO: { ...DEFAULT_EXEC_NORMS.RO },
                          BG: { ...DEFAULT_EXEC_NORMS.BG },
                          RMA: { ...DEFAULT_EXEC_NORMS.RMA },
                        },
                      }));
                      showToastSuccess?.('Đã khôi phục định mức mặc định!');
                    }}
                    className="px-2.5 py-1 rounded bg-slate-200 hover:bg-slate-300 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    Mặc định
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsNormModalOpen(false)}
                    className="px-2.5 py-1 rounded bg-[#005f6b] text-white text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="exec-report-table w-full text-xs border-collapse bg-white rounded-lg overflow-hidden border border-slate-200">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800">
                      <th className="px-3 py-2 text-left border">Phân xưởng / Line</th>
                      <th className="px-3 py-2 text-center border">Mục tiêu NSLĐ (%)</th>
                      <th className="px-3 py-2 text-center border">Mục tiêu Đi làm (%)</th>
                      <th className="px-3 py-2 text-center border">Định mức Lỗi 4M (%)</th>
                      <th className="px-3 py-2 text-center border">Định mức Vật tư (%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['PXLR', 'RO', 'BG', 'RMA'] as ExecDivisionKey[]).map((d) => (
                      <tr key={d} className="border-t">
                        <td className="px-3 py-2 font-black text-slate-900 border">{d}</td>
                        {(
                          ['nsldTarget', 'attendanceTarget', 'errorNorm4M', 'materialNorm'] as const
                        ).map((field) => (
                          <td key={field} className="p-1.5 border text-center">
                            <input
                              type="number"
                              step="0.01"
                              value={store.norms[d][field]}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                persistStore((p) => ({
                                  ...p,
                                  norms: {
                                    ...p.norms,
                                    [d]: { ...p.norms[d], [field]: val },
                                  },
                                }));
                              }}
                              className="w-24 px-2 py-1 text-center font-mono font-bold border border-slate-300 rounded text-slate-900 bg-white"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CARD GRID OR TABLE VIEW */}
          <div className="p-5 bg-slate-50/70">
            {summaryViewMode === 'cards' ? (
              <div className="space-y-3">
                {(['PXLR', 'RO', 'BG', 'RMA'] as ExecDivisionKey[]).map((div) => {
                  const data = getSummaryDivisionData(div);
                  const renderEditableCardValue = (
                    metric: keyof Omit<ExecKpiOverride, 'rmaNote'>,
                    val: number,
                    suffix: string,
                    colorClass: string,
                    formatFn?: (n: number) => string
                  ) => {
                    const isEd = editingKpiCell?.div === div && editingKpiCell?.metric === metric;
                    if (isEd) {
                      return (
                        <input
                          autoFocus
                          type="number"
                          step="any"
                          value={kpiDraftVal}
                          onChange={(e) => setKpiDraftVal(e.target.value)}
                          onBlur={() => commitKpiCellEdit(div, metric)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitKpiCellEdit(div, metric);
                            else if (e.key === 'Escape') setEditingKpiCell(null);
                          }}
                          className="w-28 px-2 py-0.5 text-lg font-mono font-black border-2 border-indigo-500 rounded bg-white text-slate-900 outline-none"
                        />
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingKpiCell({ div, metric });
                          setKpiDraftVal(String(val));
                        }}
                        title="Nhấp để nhập / chỉnh sửa số liệu thủ công (xóa trống để về tự động)"
                        className={`text-2xl font-black tracking-tight tabular-nums cursor-pointer hover:underline decoration-dashed text-left ${colorClass}`}
                      >
                        {formatFn ? formatFn(val) : `${val.toLocaleString('vi-VN')}${suffix}`}
                      </button>
                    );
                  };

                  const isPlanMet = data.khsx > 0 && data.actual >= data.khsx;
                  const isNsldMet = data.nsld >= data.norm.nsldTarget;
                  const isAttMet = data.attendance >= data.norm.attendanceTarget;
                  const isErrMet = data.errorRate <= data.norm.errorNorm4M;

                  return (
                    <div key={div} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                      {/* 1. KHSX */}
                      <div className="bg-white rounded-xl border border-sky-300 p-3.5 shadow-xs flex flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-black uppercase text-slate-800">
                            KHSX {div} {summaryScopeLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px] font-black shrink-0">
                            KẾ HOẠCH
                          </span>
                        </div>
                        <div className="my-2">
                          {renderEditableCardValue('khsx', data.khsx, ' SP', 'text-blue-700')}
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-bold text-blue-600">
                          <span>Kế hoạch giao</span>
                          {data.ov.khsx !== undefined && (
                            <span className="text-indigo-600">Thủ công</span>
                          )}
                        </div>
                      </div>

                      {/* 2. THỰC HIỆN */}
                      <div
                        className={`bg-white rounded-xl border p-3.5 shadow-xs flex flex-col justify-between ${
                          isPlanMet ? 'border-emerald-300' : 'border-rose-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-black uppercase text-slate-800">
                            THỰC HIỆN {div} {summaryScopeLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black shrink-0 ${
                              isPlanMet
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {isPlanMet ? 'Đạt KH' : 'Chưa Đạt'}
                          </span>
                        </div>
                        <div className="my-2">
                          {renderEditableCardValue(
                            'actual',
                            data.actual,
                            ' SP',
                            isPlanMet ? 'text-emerald-700' : 'text-rose-600'
                          )}
                        </div>
                        <div
                          className={`flex items-center justify-between text-[11px] font-bold ${
                            isPlanMet ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          <span>
                            {data.khsx === 0
                              ? 'Chưa có KHSX'
                              : `${Math.round((data.actual / data.khsx) * 100)}% KHSX`}
                          </span>
                          {data.ov.actual !== undefined && (
                            <span className="text-indigo-600">Thủ công</span>
                          )}
                        </div>
                      </div>

                      {/* 3. NSLĐ */}
                      <div
                        className={`bg-white rounded-xl border p-3.5 shadow-xs flex flex-col justify-between ${
                          isNsldMet ? 'border-emerald-300' : 'border-rose-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-black uppercase text-slate-800">
                            NSLĐ {div} {summaryScopeLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black shrink-0 ${
                              isNsldMet
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {isNsldMet
                              ? `Đạt MT ≥${data.norm.nsldTarget}%`
                              : `Chưa Đạt MT ${data.norm.nsldTarget}%`}
                          </span>
                        </div>
                        <div className="my-2">
                          {renderEditableCardValue(
                            'nsld',
                            data.nsld,
                            '%',
                            isNsldMet ? 'text-emerald-700' : 'text-rose-600'
                          )}
                        </div>
                        <div
                          className={`flex items-center justify-between text-[11px] font-bold ${
                            isNsldMet ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          <span>Mục tiêu ≥ {data.norm.nsldTarget}%</span>
                          {data.ov.nsld !== undefined && (
                            <span className="text-indigo-600">Thủ công</span>
                          )}
                        </div>
                      </div>

                      {/* 4. ĐI LÀM */}
                      <div
                        className={`bg-white rounded-xl border p-3.5 shadow-xs flex flex-col justify-between ${
                          data.attendance === 0
                            ? 'border-slate-200'
                            : isAttMet
                            ? 'border-emerald-300'
                            : 'border-amber-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-black uppercase text-slate-800">
                            ĐI LÀM {div} {summaryScopeLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black shrink-0 ${
                              data.attendance === 0
                                ? 'bg-slate-100 text-slate-600'
                                : isAttMet
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {data.attendance === 0
                              ? 'Chưa có'
                              : isAttMet
                              ? `Đạt MT ≥${data.norm.attendanceTarget}%`
                              : 'Chưa đạt'}
                          </span>
                        </div>
                        <div className="my-2">
                          {renderEditableCardValue(
                            'attendance',
                            data.attendance,
                            '%',
                            data.attendance === 0
                              ? 'text-slate-500'
                              : isAttMet
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-bold text-emerald-700">
                          <span>Mục tiêu ≥ {data.norm.attendanceTarget}%</span>
                          {data.ov.attendance !== undefined && (
                            <span className="text-indigo-600">Thủ công</span>
                          )}
                        </div>
                      </div>

                      {/* 5 & 6: For RMA show wide status card if no error/scrap, else show Error & Scrap */}
                      {div === 'RMA' && data.actual === 0 && data.ov.errorRate === undefined && data.ov.scrapCost === undefined ? (
                        <div className="sm:col-span-2 bg-white rounded-xl border border-emerald-300 p-3.5 shadow-xs flex flex-col items-center justify-center text-center gap-1">
                          <span className="px-2.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-black">
                            Không Phát Sinh
                          </span>
                          <div className="text-sm font-black text-emerald-800">
                            {data.rmaNote ||
                              'Không phát sinh sản xuất & không có dữ liệu báo cáo'}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-600">
                              Nhân lực tập trung hỗ trợ các dây chuyền chính
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingKpiCell({ div: 'RMA', metric: 'errorRate' });
                                setKpiDraftVal('0');
                              }}
                              className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                            >
                              + Nhập thủ công
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* 5. TỈ LỆ LỖI */}
                          <div
                            className={`bg-white rounded-xl border p-3.5 shadow-xs flex flex-col justify-between ${
                              isErrMet ? 'border-emerald-300' : 'border-rose-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[11px] font-black uppercase text-slate-800">
                                TỈ LỆ LỖI {div} {summaryScopeLabel}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-black shrink-0 ${
                                  isErrMet
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {isErrMet ? 'Đạt ĐM' : 'Vượt ĐM'}
                              </span>
                            </div>
                            <div className="my-2">
                              {renderEditableCardValue(
                                'errorRate',
                                data.errorRate,
                                '%',
                                isErrMet ? 'text-emerald-700' : 'text-rose-600'
                              )}
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-700">
                              <span>Định mức ≤ {data.norm.errorNorm4M}%</span>
                              {data.ov.errorRate !== undefined && (
                                <span className="text-indigo-600">Thủ công</span>
                              )}
                            </div>
                          </div>

                          {/* 6. HƯ HỎNG */}
                          <div className="bg-white rounded-xl border border-emerald-300 p-3.5 shadow-xs flex flex-col justify-between">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[11px] font-black uppercase text-slate-800">
                                HƯ HỎNG {div} {summaryScopeLabel}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-black shrink-0">
                                {data.scrapCost === 0 ? 'Zero Defect' : 'Có tổn thất'}
                              </span>
                            </div>
                            <div className="my-2">
                              {renderEditableCardValue(
                                'scrapCost',
                                data.scrapCost,
                                ' VNĐ',
                                data.scrapCost === 0 ? 'text-emerald-700' : 'text-rose-600',
                                (v) => formatVndCompact(v)
                              )}
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-700">
                              <span>{data.scrapCost === 0 ? 'Zero Defect (0 lỗi)' : 'Tổng thiệt hại'}</span>
                              {data.ov.scrapCost !== undefined && (
                                <span className="text-indigo-600">Thủ công</span>
                              )}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Bảng Định Mức Chuẩn & Nhập Nhanh Thủ Công */
              <div className="overflow-x-auto bg-white rounded-xl border border-slate-200 shadow">
                <table className="exec-report-table w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#005f6b] text-white">
                      <th className="px-3 py-3 text-left border-r border-teal-700">Bộ phận</th>
                      <th className="px-3 py-3 text-center border-r border-teal-700">KHSX (SP)</th>
                      <th className="px-3 py-3 text-center border-r border-teal-700">Thực hiện (SP)</th>
                      <th className="px-3 py-3 text-center border-r border-teal-700">NSLĐ (%) / MT</th>
                      <th className="px-3 py-3 text-center border-r border-teal-700">Đi làm (%) / MT</th>
                      <th className="px-3 py-3 text-center border-r border-teal-700">Tỉ lệ lỗi (%) / ĐM</th>
                      <th className="px-3 py-3 text-center">Hư hỏng (VNĐ)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(['PXLR', 'RO', 'BG', 'RMA'] as ExecDivisionKey[]).map((div) => {
                      const d = getSummaryDivisionData(div);
                      return (
                        <tr key={div} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-black text-slate-900 border-r border-slate-200">
                            {div}
                          </td>
                          {(
                            ['khsx', 'actual', 'nsld', 'attendance', 'errorRate', 'scrapCost'] as const
                          ).map((metric) => {
                            const val = d[metric];
                            const isManual = d.ov[metric] !== undefined;
                            return (
                              <td key={metric} className="p-2 border-r border-slate-200 text-center">
                                <input
                                  type="number"
                                  step="any"
                                  value={isManual ? val : ''}
                                  placeholder={String(val)}
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    persistStore((prev) => {
                                      const nextOvs = { ...prev.kpiOverrides };
                                      const sMap = { ...(nextOvs[summaryScopeKey] || {}) };
                                      const dMap = { ...(sMap[div] || {}) };
                                      if (raw === '') delete dMap[metric];
                                      else {
                                        const num = Number(raw);
                                        if (!Number.isNaN(num) && num >= 0) dMap[metric] = num;
                                      }
                                      if (Object.keys(dMap).length === 0) delete sMap[div];
                                      else sMap[div] = dMap;
                                      nextOvs[summaryScopeKey] = sMap;
                                      return { ...prev, kpiOverrides: nextOvs };
                                    });
                                  }}
                                  className="w-24 px-2 py-1 text-center font-mono font-bold border border-slate-300 rounded text-slate-900 bg-white"
                                />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================
          SLIDE 2: NĂNG SUẤT (Productivity 6-Chart Grid + Manual Edit)
         =================================================================== */}
      {activeSlide === 'productivity' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="flex items-stretch bg-[#005f6b] text-white">
            <div className="w-12 bg-[#c8102e] shrink-0" />
            <div className="px-5 py-3 flex-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-black uppercase tracking-wide text-white">
                BÁO CÁO SẢN XUẤT DCLR (W{prodWeeklyRange[0]} → W{prodWeeklyRange[prodWeeklyRange.length - 1]})
              </h2>
              <button
                type="button"
                onClick={() => setIsProdEditOpen((v) => !v)}
                className="px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{isProdEditOpen ? 'Đóng nhập số liệu' : 'Chỉnh Sửa Số Liệu'}</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {/* Filter Controls Card */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-1 rounded-full bg-white border border-slate-300 text-xs font-black text-slate-800">
                    2 Năng Suất
                  </span>
                  <button
                    type="button"
                    onClick={() => setProdEndWeek(currentLiveWeekId)}
                    className="px-3 py-1 rounded-full bg-[#00966c] text-white text-xs font-bold cursor-pointer"
                  >
                    Tuần {currentLiveWeekId} (Hiện tại)
                  </button>
                  <div className="inline-flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded-full px-2 py-1">
                    {Array.from({ length: 10 }).map((_, idx) => {
                      const w = Math.max(1, Math.min(yearWeeks.length, currentLiveWeekId - 9 + idx));
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setProdEndWeek(w)}
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold cursor-pointer ${
                            prodEndWeek === w
                              ? 'bg-[#00966c] text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          W{w}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Window Size */}
                <div className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-full px-2 py-1">
                  <span className="text-[11px] font-bold text-slate-500 px-1">Hiển thị:</span>
                  {([3, 4, 5, 6] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setProdWindowSize(sz)}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold cursor-pointer ${
                        prodWindowSize === sz
                          ? 'bg-[#007a87] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {sz} tuần
                    </button>
                  ))}
                </div>
              </div>

              {/* Slider row */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setProdEndWeek((w) => Math.max(prodWindowSize, w - 1))}
                  className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1">
                    <span>TUẦN 1</span>
                    <span className="px-3 py-0.5 rounded-full bg-[#007a87] text-white">
                      ĐANG XEM TUẦN {prodWeeklyRange[0]} → TUẦN {prodWeeklyRange[prodWeeklyRange.length - 1]}
                    </span>
                    <span>TUẦN {yearWeeks.length}</span>
                  </div>
                  <input
                    type="range"
                    min={prodWindowSize}
                    max={yearWeeks.length}
                    value={prodEndWeek}
                    onChange={(e) => setProdEndWeek(Number(e.target.value))}
                    className="w-full accent-[#007a87] cursor-pointer"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setProdEndWeek((w) => Math.min(yearWeeks.length, w + 1))}
                  className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setProdEndWeek(currentLiveWeekId)}
                  className="px-3 py-1.5 rounded-lg bg-[#007a87] hover:bg-[#005f6b] text-white text-xs font-black cursor-pointer"
                >
                  MỚI NHẤT
                </button>
              </div>
            </div>

            {/* Manual Override Drawer for Productivity */}
            {isProdEditOpen && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-4">
                <div className="text-xs font-black text-indigo-950 uppercase">
                  Nhập / Điều chỉnh thủ công NSLĐ (%) Tuần &amp; Tháng (khi chưa có dữ liệu Nhật ký ca)
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Weekly Table */}
                  <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
                    <table className="exec-report-table w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800">
                          <th className="px-3 py-2 text-left border">Line / Tuần</th>
                          {prodWeeklyRange.map((w) => (
                            <th key={w} className="px-2 py-2 text-center border">
                              W{w}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(['PXLR', 'RO', 'BG'] as ExecQualityLineKey[]).map((line) => (
                          <tr key={line}>
                            <td className="px-3 py-1.5 font-black border">{line}</td>
                            {prodWeeklyRange.map((w) => {
                              const wkKey = `${selectedYear}-W${w}`;
                              const manualVal = store.productivityManual.weekly[wkKey]?.[line];
                              const autoVal = resolveWeeklyNsld(w, line).val;
                              return (
                                <td key={w} className="p-1 border text-center">
                                  <input
                                    type="number"
                                    step="0.1"
                                    value={manualVal !== undefined ? manualVal : ''}
                                    placeholder={String(autoVal)}
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      persistStore((prev) => {
                                        const nextWk = { ...prev.productivityManual.weekly };
                                        const row = { ...(nextWk[wkKey] || {}) };
                                        if (raw === '') delete row[line];
                                        else {
                                          const num = Number(raw);
                                          if (!Number.isNaN(num) && num >= 0) row[line] = num;
                                        }
                                        nextWk[wkKey] = row;
                                        return {
                                          ...prev,
                                          productivityManual: {
                                            ...prev.productivityManual,
                                            weekly: nextWk,
                                          },
                                        };
                                      });
                                    }}
                                    className="w-16 px-1.5 py-1 text-center font-mono font-bold border border-slate-300 rounded text-slate-900 bg-white"
                                  />
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Monthly Table */}
                  <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
                    <table className="exec-report-table w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800">
                          <th className="px-3 py-2 text-left border">Line / Tháng</th>
                          {prodMonthsRange.map((m) => (
                            <th key={m} className="px-2 py-2 text-center border">
                              T{m}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(['PXLR', 'RO', 'BG'] as ExecQualityLineKey[]).map((line) => (
                          <tr key={line}>
                            <td className="px-3 py-1.5 font-black border">{line}</td>
                            {prodMonthsRange.map((m) => {
                              const mKey = `${selectedYear}-M${m}`;
                              const manualVal = store.productivityManual.monthly[mKey]?.[line];
                              const autoVal = resolveMonthlyNsld(m, line).val;
                              return (
                                <td key={m} className="p-1 border text-center">
                                  <input
                                    type="number"
                                    step="0.1"
                                    value={manualVal !== undefined ? manualVal : ''}
                                    placeholder={String(autoVal)}
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      persistStore((prev) => {
                                        const nextM = { ...prev.productivityManual.monthly };
                                        const row = { ...(nextM[mKey] || {}) };
                                        if (raw === '') delete row[line];
                                        else {
                                          const num = Number(raw);
                                          if (!Number.isNaN(num) && num >= 0) row[line] = num;
                                        }
                                        nextM[mKey] = row;
                                        return {
                                          ...prev,
                                          productivityManual: {
                                            ...prev.productivityManual,
                                            monthly: nextM,
                                          },
                                        };
                                      });
                                    }}
                                    className="w-16 px-1.5 py-1 text-center font-mono font-bold border border-slate-300 rounded text-slate-900 bg-white"
                                  />
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 6 Charts Grid (Weekly top 3, Monthly bottom 3) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(['PXLR', 'RO', 'BG'] as ExecQualityLineKey[]).map((line) => (
                <div key={`wk_${line}`} className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col">
                  <div className="h-52 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                      <BarChart data={prodWeeklyChartsData[line]} margin={{ top: 24, right: 12, left: 12, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#0f172a', fontWeight: 700 }} />
                        <YAxis hide domain={[0, (max: number) => Math.max(150, Math.ceil(max * 1.18))]} />
                        <Tooltip formatter={(v) => [`${v ?? 0}%`, `NSLĐ ${line}`]} />
                        <Bar isAnimationActive={false} dataKey="value" fill="#00a86b" radius={[3, 3, 0, 0]} maxBarSize={48}>
                          <LabelList
                            dataKey="value"
                            position="top"
                            formatter={(v: unknown) => `${v}%`}
                            style={{ fontSize: 12, fontWeight: 800, fill: '#0f172a' }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 py-1.5 rounded-full border border-sky-200 text-center text-xs font-black text-[#005f6b] uppercase">
                    NSLĐ TUẦN {line === 'BG' ? 'BẾP GA' : line}
                  </div>
                </div>
              ))}

              {(['PXLR', 'RO', 'BG'] as ExecQualityLineKey[]).map((line) => (
                <div key={`mo_${line}`} className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col">
                  <div className="h-52 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                      <BarChart data={prodMonthlyChartsData[line]} margin={{ top: 24, right: 12, left: 12, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#0f172a', fontWeight: 700 }} />
                        <YAxis hide domain={[0, (max: number) => Math.max(150, Math.ceil(max * 1.18))]} />
                        <Tooltip formatter={(v) => [`${v ?? 0}%`, `NSLĐ ${line}`]} />
                        <Bar isAnimationActive={false} dataKey="value" fill="#00a86b" radius={[3, 3, 0, 0]} maxBarSize={46}>
                          <LabelList
                            dataKey="value"
                            position="top"
                            formatter={(v: unknown) => `${v}%`}
                            style={{ fontSize: 12, fontWeight: 800, fill: '#0f172a' }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 py-1.5 rounded-full border border-sky-200 text-center text-xs font-black text-[#005f6b] uppercase">
                    NSLĐ THÁNG {line === 'BG' ? 'BẾP GA' : line}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          SLIDE 3: CHẤT LƯỢNG (Quality 4M - Daily / Weekly / Monthly + Manual)
         =================================================================== */}
      {activeSlide === 'quality' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="flex items-stretch bg-[#005f6b] text-white">
            <div className="w-12 bg-[#c8102e] shrink-0" />
            <div className="px-5 py-3 flex-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-black uppercase tracking-wide text-white">
                BÁO CÁO SẢN XUẤT DCLR ({qualPeriods[0]?.label} → {qualPeriods[qualPeriods.length - 1]?.label})
              </h2>
              <span className="px-3 py-1 rounded-full bg-white/15 border border-white/25 text-xs font-bold text-teal-50 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Tự Động Đồng Bộ Dữ Liệu Ngày → Tuần → Tháng</span>
              </span>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {/* Quality Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-black text-slate-800">
                  3 Chất Lượng ({qualTimeMode === 'MONTH' ? 'Tháng' : qualTimeMode === 'DAY' ? 'Ngày' : 'Tuần'})
                </span>
                <button
                  type="button"
                  onClick={() => setIsQualDailyOpen((v) => !v)}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-400 text-amber-900 text-xs font-black cursor-pointer flex items-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{isQualDailyOpen ? 'Đóng nhập dữ liệu ngày' : 'Nhập Dữ Liệu Ngày'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 gap-1">
                  {([
                    { k: 'all', label: 'Tất cả (4M)' },
                    { k: 'ops', label: 'Lỗi Thao Tác' },
                    { k: 'material', label: 'Lỗi Vật Tư' },
                  ] as const).map((b) => (
                    <button
                      key={b.k}
                      type="button"
                      onClick={() => setQualFilterType(b.k)}
                      className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                        qualFilterType === b.k
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 gap-1">
                  {([
                    { k: 'MONTH', label: 'Theo Tháng' },
                    { k: 'WEEK', label: 'Theo Tuần' },
                    { k: 'DAY', label: 'Theo Ngày (7 ngày)' },
                  ] as const).map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => setQualTimeMode(t.k)}
                      className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                        qualTimeMode === t.k
                          ? 'bg-[#007a87] text-white'
                          : 'text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Week Slider when in WEEK mode */}
            {qualTimeMode === 'WEEK' && (
              <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setQualEndWeek((w) => Math.max(4, w - 1))}
                  className="p-1.5 rounded bg-white border border-slate-300 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex-1">
                  <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                    <span>{qualPeriods[0]?.label}</span>
                    <span className="text-[#007a87] font-black">ĐANG XEM {qualPeriods.length} TUẦN</span>
                    <span>{qualPeriods[qualPeriods.length - 1]?.label}</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={yearWeeks.length}
                    value={qualEndWeek}
                    onChange={(e) => setQualEndWeek(Number(e.target.value))}
                    className="w-full accent-[#007a87] cursor-pointer"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setQualEndWeek((w) => Math.min(yearWeeks.length, w + 1))}
                  className="p-1.5 rounded bg-white border border-slate-300 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setQualEndWeek(currentLiveWeekId)}
                  className="px-3 py-1.5 rounded-lg bg-[#007a87] text-white text-xs font-black cursor-pointer"
                >
                  VỀ HIỆN TẠI
                </button>
              </div>
            )}

            {/* Daily Manual Quality Data Entry Drawer */}
            {isQualDailyOpen && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black text-amber-950 uppercase">
                    Nhập Dữ Liệu Chất Lượng 4M Theo Ngày (Tự động tổng hợp lên Tuần &amp; Tháng)
                  </div>
                  <input
                    type="date"
                    value={qualEditDate}
                    onChange={(e) => setQualEditDate(e.target.value)}
                    className="px-2.5 py-1 rounded border border-amber-400 bg-white text-slate-900 text-xs font-bold"
                  />
                </div>
                <div className="overflow-x-auto bg-white rounded-lg border border-amber-200">
                  <table className="exec-report-table w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800">
                        <th className="px-3 py-2 text-left border">Dây chuyền</th>
                        <th className="px-3 py-2 text-center border">Lỗi thao tác (%)</th>
                        <th className="px-3 py-2 text-center border">Vật tư thực tế (%)</th>
                        <th className="px-3 py-2 text-center border">ĐM vật tư (%)</th>
                        <th className="px-3 py-2 text-center border">Tổng lỗi 4M (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['PXLR', 'RO', 'BG'] as ExecQualityLineKey[]).map((line) => {
                        const rec = store.qualityDaily[qualEditDate]?.[line] || {};
                        const total =
                          (rec.opsError || 0) + (rec.materialError || 0);
                        return (
                          <tr key={line}>
                            <td className="px-3 py-2 font-black border">{line}</td>
                            {(['opsError', 'materialError', 'materialNorm'] as const).map((field) => (
                              <td key={field} className="p-1.5 border text-center">
                                <input
                                  type="number"
                                  step="0.1"
                                  value={rec[field] !== undefined ? rec[field] : ''}
                                  placeholder={
                                    field === 'materialNorm'
                                      ? String(store.norms[line].materialNorm)
                                      : '0'
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    persistStore((prev) => {
                                      const nextD = { ...prev.qualityDaily };
                                      const dayMap = { ...(nextD[qualEditDate] || {}) };
                                      const lineMap = { ...(dayMap[line] || {}) };
                                      if (raw === '') delete lineMap[field];
                                      else {
                                        const num = Number(raw);
                                        if (!Number.isNaN(num) && num >= 0) lineMap[field] = num;
                                      }
                                      dayMap[line] = lineMap;
                                      nextD[qualEditDate] = dayMap;
                                      return { ...prev, qualityDaily: nextD };
                                    });
                                  }}
                                  className="w-24 px-2 py-1 text-center font-mono font-bold border border-slate-300 rounded bg-white text-slate-900"
                                />
                              </td>
                            ))}
                            <td className="px-3 py-2 text-center font-mono font-black text-blue-700 border">
                              {total.toFixed(2)}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3 Quality Line Cards Side-by-Side */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {([
                { line: 'PXLR' as const, title: 'TỶ LỆ LỖI PXLR', lineColor: '#2563eb', badgeBg: 'bg-emerald-600' },
                { line: 'RO' as const, title: 'TỶ LỆ LỖI LINE RO', lineColor: '#dc2626', badgeBg: 'bg-purple-700' },
                { line: 'BG' as const, title: 'TỶ LỆ LỖI LINE BG', lineColor: '#2563eb', badgeBg: 'bg-emerald-600' },
              ]).map((cfg) => {
                const normVal = store.norms[cfg.line].errorNorm4M;
                const series = qualPeriods.map((p) => {
                  const q = resolveQualityForPeriod(p.key, cfg.line, p.dates, p.legacy);
                  const lineVal =
                    qualFilterType === 'ops'
                      ? q.opsError
                      : qualFilterType === 'material'
                      ? q.materialError
                      : q.totalError;
                  return {
                    ...p,
                    ...q,
                    lineVal,
                  };
                });

                const renderEditableQCell = (
                  periodKey: string,
                  field: keyof ExecQualityEntry,
                  val: number,
                  textClass: string
                ) => {
                  const isEd =
                    editingQualCell?.line === cfg.line &&
                    editingQualCell?.periodKey === periodKey &&
                    editingQualCell?.field === field;
                  if (isEd) {
                    return (
                      <input
                        autoFocus
                        type="number"
                        step="0.01"
                        value={qualDraftVal}
                        onChange={(e) => setQualDraftVal(e.target.value)}
                        onBlur={() => {
                          const raw = qualDraftVal.trim();
                          persistStore((prev) => {
                            const nextOvs = { ...prev.qualityPeriodOverrides };
                            const pMap = { ...(nextOvs[periodKey] || {}) };
                            const lMap = { ...(pMap[cfg.line] || {}) };
                            if (raw === '') delete lMap[field];
                            else {
                              const n = Number(raw);
                              if (!Number.isNaN(n) && n >= 0) lMap[field] = n;
                            }
                            pMap[cfg.line] = lMap;
                            nextOvs[periodKey] = pMap;
                            return { ...prev, qualityPeriodOverrides: nextOvs };
                          });
                          setEditingQualCell(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          else if (e.key === 'Escape') setEditingQualCell(null);
                        }}
                        className="w-14 px-1 py-0.5 text-center font-mono font-bold border border-indigo-500 rounded bg-white text-slate-900"
                      />
                    );
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQualCell({ line: cfg.line, periodKey, field });
                        setQualDraftVal(String(val));
                      }}
                      title="Nhấp để sửa thủ công"
                      className={`font-mono font-black cursor-pointer hover:underline ${textClass}`}
                    >
                      {val}%
                    </button>
                  );
                };

                return (
                  <div key={cfg.line} className="rounded-xl border border-slate-200 overflow-hidden bg-white shadow-sm flex flex-col">
                    {/* Dark Slate Header */}
                    <div className="bg-[#0f172a] text-white px-4 py-2.5 flex items-center justify-between">
                      <span className="text-xs font-black uppercase text-white">
                        {cfg.title} ({qualTimeMode === 'MONTH' ? 'THÁNG' : qualTimeMode === 'DAY' ? 'NGÀY' : 'THEO TUẦN'})
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black text-white ${cfg.badgeBg}`}>
                        MỐC ĐM: {normVal}%
                      </span>
                    </div>

                    {/* Composed Chart */}
                    <div className="h-48 w-full min-w-0 px-2 pt-3">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                        <ComposedChart data={series} margin={{ top: 20, right: 12, left: 12, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                          <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                          <YAxis hide domain={[0, (m: number) => Math.max(normVal + 1.5, m + 1.5)]} />
                          <Tooltip />
                          <ReferenceLine y={normVal} stroke="#16a34a" strokeDasharray="4 4" strokeWidth={2} />
                          {qualFilterType !== 'material' && (
                            <Bar isAnimationActive={false} dataKey="opsError" name="Lỗi thao tác" fill="#1e3a8a" barSize={16} />
                          )}
                          {qualFilterType !== 'ops' && (
                            <Bar isAnimationActive={false} dataKey="materialError" name="Vật tư thực tế" fill="#ea580c" barSize={16} />
                          )}
                          <Line
                            isAnimationActive={false}
                            type="monotone"
                            dataKey="lineVal"
                            name="Tỉ lệ lỗi (%)"
                            stroke={cfg.lineColor}
                            strokeWidth={2.5}
                            dot={{ r: 4, fill: cfg.lineColor }}
                          >
                            <LabelList
                              dataKey="lineVal"
                              position="top"
                              formatter={(v: unknown) => `${v}%`}
                              style={{ fontSize: 11, fontWeight: 800, fill: cfg.lineColor }}
                            />
                          </Line>
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>

                    {/* Matrix Table */}
                    <div className="overflow-x-auto border-t border-slate-200">
                      <table className="exec-report-table w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-slate-50 text-slate-800 border-b border-slate-200">
                            <th className="px-2.5 py-2 text-left border-r">CHỈ TIÊU / THỜI GIAN</th>
                            {series.map((s) => (
                              <th
                                key={s.key}
                                className={`px-2 py-2 text-center border-r ${
                                  s.isSelected ? 'bg-[#00a86b] text-white' : ''
                                }`}
                              >
                                <div className="font-black">{s.label}</div>
                                {s.isSelected && (
                                  <div className="text-[9px] font-bold opacity-90">ĐANG CHỌN</div>
                                )}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          <tr>
                            <td className="px-2.5 py-2 font-bold text-slate-800 border-r">Total % lỗi 4M</td>
                            {series.map((s) => (
                              <td key={s.key} className="px-2 py-2 text-center border-r">
                                {renderEditableQCell(s.key, 'totalError', s.totalError, 'text-blue-700')}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-2.5 py-2 font-semibold text-slate-700 border-r">Lỗi thao tác</td>
                            {series.map((s) => (
                              <td key={s.key} className="px-2 py-2 text-center border-r">
                                {renderEditableQCell(s.key, 'opsError', s.opsError, 'text-amber-700')}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-2.5 py-2 font-semibold text-slate-700 border-r">Vật tư thực tế</td>
                            {series.map((s) => (
                              <td key={s.key} className="px-2 py-2 text-center border-r">
                                {renderEditableQCell(s.key, 'materialError', s.materialError, 'text-rose-700')}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-2.5 py-2 font-semibold text-slate-700 border-r">ĐM vật tư</td>
                            {series.map((s) => (
                              <td key={s.key} className="px-2 py-2 text-center border-r">
                                {renderEditableQCell(s.key, 'materialNorm', s.materialNorm, 'text-slate-900')}
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          SLIDE 4: TỈ LỆ HƯ HỎNG (Scrap Loss & Defect Breakdown)
         =================================================================== */}
      {activeSlide === 'scrap' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="flex items-stretch bg-[#005f6b] text-white">
            <div className="w-16 bg-[#c8102e] flex items-center justify-center font-black text-sm shrink-0">
              DCLR
            </div>
            <div className="px-5 py-3 flex-1 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-black uppercase text-white">
                  BÁO CÁO TỔN THẤT &amp; TỈ LỆ HÀNG HƯ HỎNG (W{selectedReportWeek})
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-black">
                  Mục Tiêu Năm {selectedYear}
                </span>
              </div>
              <div className="px-3 py-1 rounded-full bg-white/15 border border-white/25 text-xs font-bold text-white">
                Tổng tổn thất năm: {yearTotalScrapVnd.toLocaleString('vi-VN')} VNĐ
              </div>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-black text-slate-800">
                  4 Tỉ Lệ Hư Hỏng
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={scrapSearch}
                    onChange={(e) => setScrapSearch(e.target.value)}
                    placeholder="Tìm mã VT hoặc tên..."
                    className="pl-8 pr-3 py-1 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white w-44"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setScrapOnlyKey((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer flex items-center gap-1 ${
                    scrapOnlyKey
                      ? 'bg-amber-100 border-amber-400 text-amber-900'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  <Star className="w-3.5 h-3.5" />
                  <span>Mục trọng điểm</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportScrapTemplate}
                  className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-400 text-emerald-900 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất File Mẫu (.xlsx)</span>
                </button>
                <input
                  ref={scrapFileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleUploadScrapExcel}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => scrapFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-[#007a87] hover:bg-[#005f6b] text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upfile Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsScrapEditOpen((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{isScrapEditOpen ? 'Xong chỉnh sửa' : 'Chỉnh Sửa Dữ Liệu'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left 5 cols: Weekly & Monthly Charts */}
              <div className="lg:col-span-5 space-y-4">
                {/* Weekly Chart */}
                <div className="rounded-xl border border-slate-200 p-4 bg-white">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-xs font-black text-slate-900">Theo Dõi Hàng Hỏng Theo Tuần (triệu VNĐ)</div>
                    <div className="inline-flex rounded border border-slate-200 p-0.5 gap-0.5">
                      {(['4T', '6T', 'ALL'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setScrapChartRange(r)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                            scrapChartRange === r ? 'bg-[#0f172a] text-white' : 'text-slate-600'
                          }`}
                        >
                          {r === 'ALL' ? '12T' : r}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="h-52 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                      <BarChart data={scrapWeeklyChartSeries} margin={{ top: 20, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip formatter={(v) => [`${v ?? 0}M VNĐ`, 'Tổn thất']} />
                        <Bar isAnimationActive={false} dataKey="costM" fill="#e11d48" radius={[4, 4, 0, 0]} maxBarSize={36}>
                          <LabelList dataKey="costM" position="top" formatter={(v: unknown) => `${v}M`} style={{ fontSize: 10, fontWeight: 700, fill: '#0f172a' }} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Monthly Chart */}
                <div className="rounded-xl border border-slate-200 p-4 bg-white">
                  <div className="text-xs font-black text-slate-900 mb-2">TL Hư Hỏng Tháng (triệu VNĐ)</div>
                  <div className="h-52 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                      <BarChart data={scrapMonthlyChartSeries} margin={{ top: 20, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip formatter={(v) => [`${v ?? 0}M VNĐ`, 'Tổn thất']} />
                        <Bar isAnimationActive={false} dataKey="costM" fill="#dc2626" radius={[4, 4, 0, 0]} maxBarSize={36}>
                          <LabelList dataKey="costM" position="top" formatter={(v: unknown) => `${v}M`} style={{ fontSize: 10, fontWeight: 700, fill: '#0f172a' }} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Right 7 cols: Selector + Comparison Card + Item Tables */}
              <div className="lg:col-span-7 space-y-3">
                {/* Week / Month Pill Bar */}
                <div className="bg-[#0f172a] text-white rounded-xl px-3 py-2 flex flex-wrap items-center gap-2">
                  <div className="inline-flex bg-white/10 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => setScrapTimeMode('WEEK')}
                      className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                        scrapTimeMode === 'WEEK' ? 'bg-amber-400 text-slate-950' : 'text-white'
                      }`}
                    >
                      Tuần
                    </button>
                    <button
                      type="button"
                      onClick={() => setScrapTimeMode('MONTH')}
                      className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                        scrapTimeMode === 'MONTH' ? 'bg-amber-400 text-slate-950' : 'text-white'
                      }`}
                    >
                      Tháng
                    </button>
                  </div>
                  {scrapTimeMode === 'WEEK' ? (
                    <div className="flex flex-wrap gap-1">
                      {Array.from({ length: 8 }).map((_, i) => {
                        const w = Math.max(1, Math.min(yearWeeks.length, selectedReportWeek - 5 + i));
                        return (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setSelectedReportWeek(w)}
                            className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                              w === selectedReportWeek
                                ? 'bg-white text-slate-950'
                                : 'bg-white/10 text-slate-200 hover:bg-white/20'
                            }`}
                          >
                            W{w}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {Array.from({ length: 6 }).map((_, i) => {
                        const m = Math.max(1, Math.min(12, selectedMonth - 4 + i));
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setSelectedMonth(m)}
                            className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                              m === selectedMonth
                                ? 'bg-white text-slate-950'
                                : 'bg-white/10 text-slate-200 hover:bg-white/20'
                            }`}
                          >
                            T{m}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Comparison Banner Card */}
                <div className="bg-[#0f172a] text-white rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black uppercase text-white">
                      SO SÁNH TỔN THẤT &amp; TRỌNG ĐIỂM HƯ HỎNG 2 DÂY CHUYỀN (
                      {scrapTimeMode === 'WEEK' ? `W${selectedReportWeek}` : `T${selectedMonth}`})
                    </span>
                    <span className="text-xs font-bold text-slate-300">
                      Tổng tổn thất: {currentScrapTotals.PXLR.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3">
                      <div className="text-[11px] font-black text-amber-300">
                        DÂY CHUYỀN BẾP GAS (DCBG)
                      </div>
                      <div className="text-xl font-black text-white mt-1">
                        {formatVndCompact(currentScrapTotals.BG)}
                      </div>
                      {isScrapEditOpen && (
                        <div className="mt-2 flex items-center gap-2">
                          <span className="text-[10px] text-amber-200">Nhập nhanh (VNĐ):</span>
                          <input
                            type="number"
                            value={currentScrapTotals.BG}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              const key = scrapTimeMode === 'WEEK' ? activeWeekKey : `${selectedYear}-M${selectedMonth}`;
                              persistStore((p) => {
                                const target = scrapTimeMode === 'WEEK' ? { ...p.scrapManual.weekly } : { ...p.scrapManual.monthly };
                                target[key] = { ...(target[key] || {}), BG: val };
                                return {
                                  ...p,
                                  scrapManual:
                                    scrapTimeMode === 'WEEK'
                                      ? { ...p.scrapManual, weekly: target }
                                      : { ...p.scrapManual, monthly: target },
                                };
                              });
                            }}
                            className="w-28 px-2 py-0.5 rounded bg-white text-slate-900 text-xs font-mono font-bold"
                          />
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 p-3">
                      <div className="text-[11px] font-black text-cyan-300">
                        DÂY CHUYỀN RO (DCRO)
                      </div>
                      <div className="text-xl font-black text-white mt-1">
                        {formatVndCompact(currentScrapTotals.RO)}
                      </div>
                      {isScrapEditOpen && (
                        <div className="mt-2 flex items-center gap-2">
                          <span className="text-[10px] text-cyan-200">Nhập nhanh (VNĐ):</span>
                          <input
                            type="number"
                            value={currentScrapTotals.RO}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              const key = scrapTimeMode === 'WEEK' ? activeWeekKey : `${selectedYear}-M${selectedMonth}`;
                              persistStore((p) => {
                                const target = scrapTimeMode === 'WEEK' ? { ...p.scrapManual.weekly } : { ...p.scrapManual.monthly };
                                target[key] = { ...(target[key] || {}), RO: val };
                                return {
                                  ...p,
                                  scrapManual:
                                    scrapTimeMode === 'WEEK'
                                      ? { ...p.scrapManual, weekly: target }
                                      : { ...p.scrapManual, monthly: target },
                                };
                              });
                            }}
                            className="w-28 px-2 py-0.5 rounded bg-white text-slate-900 text-xs font-mono font-bold"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Add Scrap Defect Item Form */}
                {isScrapEditOpen && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                    <div className="text-xs font-black text-amber-950">
                      + Thêm chi tiết linh kiện / vật tư hư hỏng (Tuần W{selectedReportWeek})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <select
                        value={newScrapItem.line}
                        onChange={(e) =>
                          setNewScrapItem((s) => ({ ...s, line: e.target.value as 'BG' | 'RO' }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold text-slate-900"
                      >
                        <option value="BG">Bếp Gas</option>
                        <option value="RO">Line RO</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Mã VT"
                        value={newScrapItem.materialCode}
                        onChange={(e) =>
                          setNewScrapItem((s) => ({ ...s, materialCode: e.target.value }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                      />
                      <input
                        type="text"
                        placeholder="Tên linh kiện vật tư"
                        value={newScrapItem.materialName}
                        onChange={(e) =>
                          setNewScrapItem((s) => ({ ...s, materialName: e.target.value }))
                        }
                        className="sm:col-span-2 px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                      />
                      <input
                        type="number"
                        placeholder="SL"
                        value={newScrapItem.qty}
                        onChange={(e) =>
                          setNewScrapItem((s) => ({ ...s, qty: e.target.value }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                      />
                      <div className="flex gap-1">
                        <input
                          type="number"
                          placeholder="Đơn giá"
                          value={newScrapItem.unitPrice}
                          onChange={(e) =>
                            setNewScrapItem((s) => ({ ...s, unitPrice: e.target.value }))
                          }
                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newScrapItem.materialName.trim() && !newScrapItem.materialCode.trim()) return;
                            const item: ExecScrapItem = {
                              id: `scr_${Date.now()}`,
                              weekKey: activeWeekKey,
                              line: newScrapItem.line,
                              materialCode: newScrapItem.materialCode.trim() || 'VT',
                              materialName: newScrapItem.materialName.trim() || newScrapItem.materialCode.trim(),
                              qty: Number(newScrapItem.qty) || 0,
                              unitPrice: Number(newScrapItem.unitPrice) || 0,
                              isKeyItem: newScrapItem.isKeyItem,
                            };
                            persistStore((p) => ({
                              ...p,
                              scrapItems: [...p.scrapItems, item],
                            }));
                            setNewScrapItem({
                              line: newScrapItem.line,
                              materialCode: '',
                              materialName: '',
                              qty: '1',
                              unitPrice: '0',
                              isKeyItem: false,
                            });
                          }}
                          className="px-2.5 py-1 rounded bg-[#005f6b] text-white text-xs font-black cursor-pointer shrink-0"
                        >
                          Thêm
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Filter buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {([
                    { k: 'BOTH', label: 'Phân Rã Cả 2 Dây Chuyền' },
                    { k: 'BG', label: 'Dây Chuyền Bếp Gas' },
                    { k: 'RO', label: 'Dây Chuyền RO' },
                  ] as const).map((b) => (
                    <button
                      key={b.k}
                      type="button"
                      onClick={() => setScrapLineFilter(b.k)}
                      className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer ${
                        scrapLineFilter === b.k
                          ? 'bg-[#0f172a] text-amber-300 border-amber-400'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                {/* Defect Item Tables */}
                {(['BG', 'RO'] as const)
                  .filter((l) => scrapLineFilter === 'BOTH' || scrapLineFilter === l)
                  .map((line) => {
                    const lineItems = activeScrapItems.filter((it) => it.line === line);
                    const lineTotal = lineItems.reduce(
                      (s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0),
                      0
                    );
                    const isBg = line === 'BG';
                    return (
                      <div
                        key={line}
                        className={`rounded-xl border overflow-hidden ${
                          isBg ? 'border-amber-300' : 'border-cyan-300'
                        }`}
                      >
                        <div
                          className={`px-4 py-2 text-xs font-black flex justify-between items-center ${
                            isBg
                              ? 'bg-gradient-to-r from-amber-800 to-amber-600 text-white'
                              : 'bg-gradient-to-r from-cyan-800 to-cyan-600 text-white'
                          }`}
                        >
                          <span>
                            {isBg
                              ? `PHÂN TÍCH TRỌNG HƯ HỎNG - DÂY CHUYỀN BẾP GAS (${lineItems.length} MỤC)`
                              : `PHÂN TÍCH TRỌNG HƯ HỎNG - DÂY CHUYỀN RO (${lineItems.length} MỤC)`}
                          </span>
                          <span>{formatVndCompact(lineTotal)}</span>
                        </div>
                        <div className="overflow-x-auto bg-white">
                          <table className="exec-report-table w-full text-[11px] border-collapse">
                            <thead>
                              <tr className="bg-slate-50 text-slate-700 border-b">
                                <th className="px-2 py-2 text-center border-r">HẠNG</th>
                                <th className="px-2 py-2 text-left border-r">MÃ VT</th>
                                <th className="px-2 py-2 text-left border-r">TÊN LINH KIỆN VẬT TƯ</th>
                                <th className="px-2 py-2 text-center border-r">SL</th>
                                <th className="px-2 py-2 text-right border-r">ĐƠN GIÁ</th>
                                <th className="px-2 py-2 text-right border-r">TỔN THẤT (Đ)</th>
                                <th className="px-2 py-2 text-center border-r">% LINE</th>
                                <th className="px-2 py-2 text-center">ĐÁNH GIÁ</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {lineItems.length === 0 ? (
                                <tr>
                                  <td colSpan={8} className="py-5 text-center text-xs font-semibold text-emerald-700">
                                    ✓ Không ghi nhận linh kiện hư hỏng phát sinh trong W{selectedReportWeek} (Bấm &quot;Chỉnh Sửa Dữ Liệu&quot; hoặc &quot;Upfile Excel&quot; để thêm)
                                  </td>
                                </tr>
                              ) : (
                                lineItems.map((it, idx) => {
                                  const loss = (Number(it.qty) || 0) * (Number(it.unitPrice) || 0);
                                  const pct = lineTotal > 0 ? ((loss / lineTotal) * 100).toFixed(1) : '0';
                                  return (
                                    <tr key={it.id} className="hover:bg-slate-50">
                                      <td className="px-2 py-1.5 text-center font-bold border-r">{idx + 1}</td>
                                      <td className="px-2 py-1.5 font-mono font-bold border-r">{it.materialCode}</td>
                                      <td className="px-2 py-1.5 font-semibold border-r">{it.materialName}</td>
                                      <td className="px-2 py-1.5 text-center font-mono border-r">{it.qty}</td>
                                      <td className="px-2 py-1.5 text-right font-mono border-r">
                                        {it.unitPrice.toLocaleString('vi-VN')}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono font-black text-rose-700 border-r">
                                        {loss.toLocaleString('vi-VN')}
                                      </td>
                                      <td className="px-2 py-1.5 text-center font-mono border-r">{pct}%</td>
                                      <td className="px-2 py-1.5 text-center">
                                        <div className="flex items-center justify-center gap-1">
                                          <span>{it.evaluation || '-'}</span>
                                          {isScrapEditOpen && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                persistStore((p) => ({
                                                  ...p,
                                                  scrapItems: p.scrapItems.filter((x) => x.id !== it.id),
                                                }))
                                              }
                                              className="text-rose-600 hover:text-rose-800 cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          SLIDE 5: 6. KHSX & NHÂN LỰC (Auto Plan & Manpower + Manual)
         =================================================================== */}
      {activeSlide === 'khsx-manpower' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="flex items-stretch bg-[#005f6b] text-white">
            <div className="w-12 bg-[#c8102e] shrink-0" />
            <div className="px-5 py-3 flex-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-black uppercase tracking-wide text-white">
                BÁO CÁO SẢN XUẤT DCLR (TUẦN {selectedReportWeek})
              </h2>
              <button
                type="button"
                onClick={() => setIsManpowerEditOpen((v) => !v)}
                className="px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{isManpowerEditOpen ? 'Lưu & Xong' : 'Chỉnh Sửa'}</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Week Strip */}
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
              <span className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-black text-slate-900">
                6 KHSX W{selectedReportWeek} – NHÂN LỰC
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {Array.from({ length: 8 }).map((_, i) => {
                  const w = Math.max(1, Math.min(yearWeeks.length, selectedReportWeek - 5 + i));
                  const wk = yearWeeks.find((x) => x.id === w);
                  const rangeTxt = wk
                    ? `${String(wk.days[0].dayNum).padStart(2, '0')}/${String(
                        wk.days[0].monthNum
                      ).padStart(2, '0')} - ${String(
                        wk.days[wk.days.length - 1].dayNum
                      ).padStart(2, '0')}/${String(wk.days[wk.days.length - 1].monthNum).padStart(
                        2,
                        '0'
                      )}`
                    : '';
                  return (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setSelectedReportWeek(w)}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                        w === selectedReportWeek
                          ? 'bg-[#005f6b] text-white border-[#005f6b]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Tuần {w} <span className="opacity-75 text-[10px]">{rangeTxt}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3 KPI Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 border-l-4 border-l-blue-600 bg-white p-4 shadow-xs flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <div className="text-[11px] font-bold uppercase text-slate-500">
                    NHÂN LỰC LINE (TUẦN {selectedReportWeek})
                  </div>
                  {isManpowerEditOpen ? (
                    <input
                      type="text"
                      value={manpowerSummaryCards.lineSummary}
                      onChange={(e) =>
                        persistStore((p) => ({
                          ...p,
                          manpowerWeeks: {
                            ...p.manpowerWeeks,
                            [activeWeekKey]: {
                              ...(p.manpowerWeeks[activeWeekKey] || {}),
                              lineSummary: e.target.value,
                            },
                          },
                        }))
                      }
                      className="mt-1 w-full px-2 py-1 rounded border border-blue-400 text-sm font-black text-slate-900 bg-white"
                    />
                  ) : (
                    <div>
                      <div className="text-lg font-black text-slate-900">
                        {manpowerSummaryCards.lineSummary}
                      </div>
                      <div className="text-[11px] font-semibold text-blue-700 mt-0.5">
                        {manpowerSummaryCards.lineSub}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 border-l-4 border-l-indigo-600 bg-white p-4 shadow-xs flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <div className="text-[11px] font-bold uppercase text-slate-500">
                    NHÂN LỰC RMA (TUẦN {selectedReportWeek})
                  </div>
                  {isManpowerEditOpen ? (
                    <input
                      type="text"
                      value={manpowerSummaryCards.rmaSummary}
                      onChange={(e) =>
                        persistStore((p) => ({
                          ...p,
                          manpowerWeeks: {
                            ...p.manpowerWeeks,
                            [activeWeekKey]: {
                              ...(p.manpowerWeeks[activeWeekKey] || {}),
                              rmaSummary: e.target.value,
                            },
                          },
                        }))
                      }
                      className="mt-1 w-full px-2 py-1 rounded border border-indigo-400 text-sm font-black text-slate-900 bg-white"
                    />
                  ) : (
                    <div>
                      <div className="text-lg font-black text-slate-900">
                        {manpowerSummaryCards.rmaSummary}
                      </div>
                      <div className="text-[11px] font-semibold text-indigo-700 mt-0.5">
                        {manpowerSummaryCards.rmaSub}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 border-l-4 border-l-emerald-600 bg-white p-4 shadow-xs flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <ClockIconSafe />
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-500">
                    THỜI GIAN THỰC HIỆN
                  </div>
                  <div className="text-lg font-black text-slate-900">
                    {manpowerSummaryCards.dateRange}
                  </div>
                </div>
              </div>
            </div>

            {/* Detail Plan & Manpower Table */}
            <div className="rounded-xl border border-slate-200 overflow-hidden shadow-sm">
              <div className="bg-[#1e3a8a] text-white px-5 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2 font-black text-sm uppercase text-white">
                  <Calendar className="w-4 h-4" />
                  <span>CHI TIẾT KẾ HOẠCH TUẦN {selectedReportWeek}</span>
                </div>
                <span className="text-xs font-semibold text-blue-100">
                  Hiển thị {manpowerDaysRows.length} ngày sản xuất
                </span>
              </div>
              <div className="overflow-x-auto bg-white">
                <table className="exec-report-table w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-blue-50 text-blue-950 border-b border-blue-100">
                      <th className="exec-nowrap px-4 py-3 text-left font-black">NGÀY SẢN XUẤT</th>
                      <th className="exec-nowrap px-4 py-3 text-center font-black min-w-[230px]">KẾ HOẠCH CHI TIẾT DCLR (RO)</th>
                      <th className="exec-nowrap px-4 py-3 text-center font-black min-w-[240px]">KH CHI TIẾT RMA / BG</th>
                      <th className="exec-nowrap px-4 py-3 text-center font-black">NHÂN LỰC LINE</th>
                      <th className="exec-nowrap px-4 py-3 text-center font-black">NHÂN LỰC RMA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {manpowerDaysRows.map((row) => {
                      const updateDayField = (
                        field: 'planDetail' | 'groupTag' | 'lineStaff' | 'rmaStaff',
                        value: string
                      ) => {
                        persistStore((p) => {
                          const prevWk = p.manpowerWeeks[activeWeekKey] || {};
                          const prevDays = prevWk.days || {};
                          return {
                            ...p,
                            manpowerWeeks: {
                              ...p.manpowerWeeks,
                              [activeWeekKey]: {
                                ...prevWk,
                                days: {
                                  ...prevDays,
                                  [row.dateStr]: {
                                    ...(prevDays[row.dateStr] || {}),
                                    [field]: value,
                                  },
                                },
                              },
                            },
                          };
                        });
                      };

                      const rmaBgSegments = row.groupTag
                        .split('|')
                        .map((s) => s.trim())
                        .filter(Boolean);

                      return (
                        <tr key={row.dateStr} className="hover:bg-slate-50">
                          <td className="exec-nowrap px-4 py-3 font-black text-slate-900">
                            {row.displayDate}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-blue-700">
                            {isManpowerEditOpen ? (
                              <input
                                type="text"
                                value={row.planDetail}
                                onChange={(e) => updateDayField('planDetail', e.target.value)}
                                className="w-full min-w-[200px] px-2 py-1 rounded border border-blue-300 text-center font-bold text-slate-900 bg-white"
                              />
                            ) : (
                              row.planDetail
                            )}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-indigo-700">
                            {isManpowerEditOpen ? (
                              <input
                                type="text"
                                value={row.groupTag}
                                onChange={(e) => updateDayField('groupTag', e.target.value)}
                                placeholder="VD: RMA: ... | BG: ..."
                                className="w-full min-w-[220px] px-2 py-1 rounded border border-indigo-300 text-center font-bold text-slate-900 bg-white"
                              />
                            ) : rmaBgSegments.length > 1 ? (
                              <div className="space-y-1">
                                {rmaBgSegments.map((seg, sIdx) => (
                                  <div
                                    key={sIdx}
                                    className={
                                      seg.startsWith('BG:')
                                        ? 'text-amber-700 font-bold'
                                        : 'text-indigo-700 font-bold'
                                    }
                                  >
                                    {seg}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span
                                className={
                                  row.groupTag.startsWith('BG:')
                                    ? 'text-amber-700 font-bold'
                                    : row.groupTag.startsWith('Chưa có')
                                    ? 'text-slate-400 font-semibold'
                                    : 'text-indigo-700 font-bold'
                                }
                              >
                                {row.groupTag}
                              </span>
                            )}
                          </td>
                          <td className="exec-nowrap px-4 py-3 text-center font-black text-slate-900">
                            {isManpowerEditOpen ? (
                              <input
                                type="text"
                                value={row.lineStaff}
                                onChange={(e) => updateDayField('lineStaff', e.target.value)}
                                className="w-40 px-2 py-1 rounded border border-slate-300 text-center font-bold text-slate-900 bg-white"
                              />
                            ) : (
                              <div>
                                <div>{row.lineStaff}</div>
                                {!row.hasLineOverride && (row.roRoster > 0 || row.bgRoster > 0) && (
                                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                                    RO: {row.roRoster} CT • BG/RMA: {row.bgRoster} CT
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="exec-nowrap px-4 py-3 text-center font-black text-slate-900">
                            {isManpowerEditOpen ? (
                              <input
                                type="text"
                                value={row.rmaStaff}
                                onChange={(e) => updateDayField('rmaStaff', e.target.value)}
                                className="w-40 px-2 py-1 rounded border border-slate-300 text-center font-bold text-slate-900 bg-white"
                              />
                            ) : (
                              <div>
                                <div>{row.rmaStaff}</div>
                                {!row.hasRmaOverride && row.rmaRoster > 0 && (
                                  <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                                    Dùng chung BG &amp; RMA: {row.rmaRoster} CT
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
};

const ClockIconSafe: React.FC = () => (
  <Calendar className="w-5 h-5" />
);
