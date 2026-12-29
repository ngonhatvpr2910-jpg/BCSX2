import { attendancePercent, aggregateAttendance, roundedMetric, metricLabel, operationalNsldTarget } from './reportAccuracy';
import React, { useState, useMemo, useEffect } from 'react';
import { motion } from 'motion/react';
import { normalizeShiftKey, getScopedProductKey, resolveProductRecord } from './remainingCalc';
import PptxGenJS from 'pptxgenjs';
import {
  Calendar,
  Pencil,
  Check,
  Plus,
  Trash2,
  RotateCcw,
  Target,
  TrendingUp,
  Package,
  AlertTriangle,
  Network,
  CheckCircle2,
  Settings,
  ClipboardCheck,
  Droplet,
  Flame,
  Building,
  History,
  Presentation,
  X,
} from 'lucide-react';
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
  getProductModelCode,
  getStandardYearWeeks,
  isCorruptedLogProduct,
  isRawInternalProductId,
  resolveLogEquivalentFactor,
} from './appUtils';

export type ImpactLevel = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';

interface BriefingRowOverride {
  productCode?: string;
  planQty?: number;
  planNsld?: number;
  actualQty?: number;
  actualNsld?: number;
  materialStatus?: string;
  issueNote?: string;
  impactLevel?: ImpactLevel;
  actionPlan?: string;
  owner?: string;
  deadline?: string;
}

interface CustomBriefingRow {
  id: string;
  dateStr: string;
  group: 'RO' | 'BG' | 'RMA';
  productCode: string;
  planQty: number;
  planNsld: number;
  actualQty: number;
  actualNsld: number;
  materialStatus: string;
  issueNote: string;
  impactLevel: ImpactLevel;
  actionPlan: string;
  owner: string;
  deadline: string;
}

interface BriefingFooterNote {
  generalAssessment?: string;
  nextDayFocus?: string;
  actualNsldOverride?: number;
}

interface DailyBriefingStore {
  factoryLabel: string;
  rowOverrides: Record<string, BriefingRowOverride>; // key: `${dateStr}__${prodKey}`
  hiddenAutoRows: Record<string, boolean>; // key: `${dateStr}__${prodKey}`
  customRows: CustomBriefingRow[];
  footerByScope: Record<string, BriefingFooterNote>; // key: `${fromDate}_${toDate}_${div}`
}

const STORAGE_KEY = 'sunhouse_daily_briefing_v1';
const AUTO_DAILY_OVERRIDES_KEY = 'sunhouse_auto_daily_overrides_v1';
const AUTO_DAILY_ROSTER_KEY = 'sunhouse_auto_daily_roster_v1';
const AUTO_DAILY_CUTOFFS_KEY = 'sunhouse_auto_daily_cutoffs_v1';

const DEFAULT_NEXT_DAY_FOCUS = [
  '• Đảm bảo đồng bộ vật tư, linh kiện đầu vào trước ca sản xuất.',
  '• Kiểm soát chặt tiến độ chuẩn bị bán thành phẩm và kế hoạch ngày.',
  '• Duy trì NSLĐ đạt mục tiêu và hoàn thành ≥ 100% KHSX ngày.',
].join('\n');

const OWNER_OPTIONS = [
  'TT Khiêm',
  'TT Thịnh',
  'TT Ngân',
  'NT Phước',
  'NT Duyên',
  'NT Dũng',
  'NT Hoài',
  'NT Tiền',
  'NT Út',
] as const;

function loadStore(): DailyBriefingStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyBriefingStore>;
      return {
        factoryLabel: parsed.factoryLabel || 'NHÀ MÁY NMBD - PX LẮP RÁP',
        rowOverrides: parsed.rowOverrides || {},
        hiddenAutoRows: parsed.hiddenAutoRows || {},
        customRows: Array.isArray(parsed.customRows) ? parsed.customRows : [],
        footerByScope: parsed.footerByScope || {},
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return {
    factoryLabel: 'NHÀ MÁY NMBD - PX LẮP RÁP',
    rowOverrides: {},
    hiddenAutoRows: {},
    customRows: [],
    footerByScope: {},
  };
}

function readAutoDailyOverrides(): Record<string, Record<string, Record<string, number>>> {
  try {
    const raw = localStorage.getItem(AUTO_DAILY_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function readAutoDailyRoster(): Record<string, number> {
  try {
    const raw = localStorage.getItem(AUTO_DAILY_ROSTER_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function readAutoDailyCutoffs(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(AUTO_DAILY_CUTOFFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function getDefaultSundayCutoffs(year: number, month: number): number[] {
  const daysInMonth = new Date(year, month, 0).getDate();
  const res: number[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(year, month - 1, d).getDay() === 0) res.push(d);
  }
  return res;
}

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

function shiftDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function enumerateDates(fromDate: string, toDate: string): string[] {
  if (!fromDate || !toDate) return [];
  const start = fromDate <= toDate ? fromDate : toDate;
  const end = fromDate <= toDate ? toDate : fromDate;
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const cur = new Date(sy, (sm || 1) - 1, sd || 1);
  const endDt = new Date(ey, (em || 1) - 1, ed || 1);
  const list: string[] = [];
  let safety = 0;
  while (cur <= endDt && safety < 62) {
    list.push(
      `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(
        cur.getDate()
      ).padStart(2, '0')}`
    );
    cur.setDate(cur.getDate() + 1);
    safety += 1;
  }
  return list;
}

function formatViDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  return d && m && y ? `${d}/${m}/${y}` : dateStr;
}

function formatShortViDate(dateStr: string): string {
  const [, m, d] = dateStr.split('-');
  return d && m ? `${d}/${m}` : dateStr;
}

function formatViNum(val: number, maxDec = 1): string {
  if (!Number.isFinite(val)) return '0';
  const f = Math.pow(10, maxDec);
  const rounded = Math.round(val * f) / f;
  return rounded.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDec,
  });
}

export interface DailyBriefingTabProps {
  productionLogs: ProductionLog[];
  monthlyPlan: Record<string, Record<string, Record<number, number>>>;
  products: ProductDefinition[];
  workers: Worker[];
  attendanceLogs: AttendanceRecord[];
  monthlyTargets: Record<string, number>;
  filterDivision: ProductGroup | 'ALL';
  selectedYear: number;
  selectedMonth: number;
  selectedReportWeek: number;
  formDate: string;
  formShift: string;
  formSlots: string[];
  formModelItems: FormModelItem[];
  formOfficialWorkersRO: Record<string, number>;
  formOfficialWorkersBG: Record<string, number>;
  formOfficialWorkersRMA: Record<string, number>;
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
}

interface ComputedBriefingRow {
  rowKey: string;
  isCustom: boolean;
  customId?: string;
  dateStr: string;
  group: 'RO' | 'BG' | 'RMA';
  productCode: string;
  productName: string;
  planQty: number;
  planNsld: number;
  actualQty: number;
  diffQty: number;
  completionRate: number;
  actualNsld: number;
  materialStatus: string;
  issueNote: string;
  impactLevel: ImpactLevel;
  actionPlan: string;
  owner: string;
  deadline: string;
  autoBase: {
    planQty: number;
    planNsld: number;
    actualQty: number;
    actualNsld: number;
  };
  hasAutoOverrides: boolean;
}

export const DailyBriefingTab: React.FC<DailyBriefingTabProps> = ({
  productionLogs,
  monthlyPlan,
  products,
  workers,
  attendanceLogs,
  monthlyTargets,
  filterDivision,
  selectedYear,
  selectedMonth,
  selectedReportWeek,
  formDate,
  formShift,
  formSlots,
  formModelItems,
  formOfficialWorkersRO,
  formOfficialWorkersBG,
  formOfficialWorkersRMA,
  formOfficialCountRO,
  formSeasonalCountRO,
  formOfficialCountBG,
  formSeasonalCountBG,
  formOfficialCountRMA,
  formSeasonalCountRMA,
  formAggregates,
  showToastSuccess,
}) => {
  const [store, setStore] = useState<DailyBriefingStore>(() => loadStore());
  const [division, setDivision] = useState<ProductGroup | 'ALL'>(filterDivision);
  const [fromDate, setFromDate] = useState<string>(() => shiftDateStr(formDate, -3));
  const [toDate, setToDate] = useState<string>(formDate);
  const [isQuickEditMode, setIsQuickEditMode] = useState(false);
  const [isEditingFactory, setIsEditingFactory] = useState(false);
  const [factoryDraft, setFactoryDraft] = useState(store.factoryLabel);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditingGeneralNote, setIsEditingGeneralNote] = useState(false);
  const [isEditingFocusNote, setIsEditingFocusNote] = useState(false);
  const [editingCell, setEditingCell] = useState<{
    rowKey: string;
    field: keyof BriefingRowOverride;
  } | null>(null);
  const [cellDraft, setCellDraft] = useState<string>('');
  const [isEditingTopNsld, setIsEditingTopNsld] = useState(false);
  const [topNsldDraft, setTopNsldDraft] = useState('');
  const [isExportingPptx, setIsExportingPptx] = useState(false);
  const [customOwnerRowKey, setCustomOwnerRowKey] = useState<string | null>(null);

  // New custom row modal state
  const [newRowDate, setNewRowDate] = useState(formDate);
  const [newRowGroup, setNewRowGroup] = useState<'RO' | 'BG' | 'RMA'>('RO');
  const [newRowCode, setNewRowCode] = useState('');
  const [newRowPlanQty, setNewRowPlanQty] = useState('');
  const [newRowPlanNsld, setNewRowPlanNsld] = useState('120');
  const [newRowActualQty, setNewRowActualQty] = useState('');
  const [newRowActualNsld, setNewRowActualNsld] = useState('');

  // Sync local division with global filter when user switches global division
  useEffect(() => {
    setDivision(filterDivision);
  }, [filterDivision]);

  const persistStore = (updater: (prev: DailyBriefingStore) => DailyBriefingStore) => {
    setStore((prev) => {
      const next = updater(prev);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const autoDailyOverrides = useMemo(
    () => readAutoDailyOverrides(),
    [productionLogs, monthlyPlan, formDate, selectedYear, selectedMonth]
  );

  const autoDailyRoster = useMemo(
    () => readAutoDailyRoster(),
    [workers, attendanceLogs, productionLogs, formDate, selectedYear, selectedMonth]
  );

  const autoDailyCutoffs = useMemo(
    () => readAutoDailyCutoffs(),
    [selectedYear, selectedMonth, toDate, formDate]
  );

  const { workerById, rosterCountByGroup } = useMemo(() => {
    const byId = new Map<string, Worker>();
    const counts = { RO: 0, BG_RMA: 0, ALL: 0 };
    workers.forEach((w) => {
      byId.set(w.id, w);
      if (w.type === 'SEASONAL') return;
      counts.ALL += 1;
      if (w.division === 'BG' || w.division === 'RMA') counts.BG_RMA += 1;
      else counts.RO += 1;
    });
    return { workerById: byId, rosterCountByGroup: counts };
  }, [workers]);

  const formLivePersonCountByGroup = useMemo(() => {
    const calcOfficialPeople = (offMap: Record<string, number>): number => {
      const slotTotals = formSlots.map((s) => Number(offMap[s]) || 0).filter((v) => v > 0);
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
  }, [formSlots, formOfficialWorkersRO, formOfficialWorkersBG, formOfficialWorkersRMA]);

  // Pre-group production logs by date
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

  // Pre-group attendance logs by date
  const attendanceByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord[]>();
    attendanceLogs.forEach((rec) => {
      if (!rec.date) return;
      const arr = map.get(rec.date);
      if (arr) arr.push(rec);
      else map.set(rec.date, [rec]);
    });
    return map;
  }, [attendanceLogs]);

  // Compute group daily NSLĐ (%) on a given date (syncs with Nhật ký ca + live form + AutoDailyTracking overrides)
  const getGroupDailyStats = (
    dateStr: string,
    grp: 'RO' | 'BG' | 'RMA'
  ): { nsld: number; eqQty: number; mandays: number } => {
    const [yStr, mStr] = dateStr.split('-');
    const ymKey = `${yStr}-${mStr}`;
    const rawLogs = logsByDate.get(dateStr) || [];
    const matching = rawLogs.filter((l) => getGroupForLog(l) === grp);

    let eqAuto = 0;
    const shiftLineMandays = new Map<string, number>();

    matching.forEach((log) => {
      const factor = resolveLogEquivalentFactor(log, products);
      const eq =
        log.equivalentProducts !== undefined && log.equivalentProducts !== null
          ? Number(log.equivalentProducts) || 0
          : Math.round((Number(log.actualUnits) || 0) * factor);
      eqAuto += eq;

      let mandays = 0;
      if (log.officialWorkers !== undefined || log.seasonalWorkers !== undefined) {
        mandays = (Number(log.officialWorkers) || 0) + (Number(log.seasonalWorkers) || 0);
      } else if (log.hourlyOfficialWorkers || log.hourlySeasonalWorkers) {
        const off = Object.values(log.hourlyOfficialWorkers || {}).reduce<number>(
          (a, b) => a + (Number(b) || 0),
          0
        );
        const seas = Object.values(log.hourlySeasonalWorkers || {}).reduce<number>(
          (a, b) => a + (Number(b) || 0),
          0
        );
        mandays = (off + seas) / 8;
      } else {
        mandays = Number(log.workersCount) || 0;
      }

      const key = `${log.shift}_${log.lineId}`;
      shiftLineMandays.set(key, Math.max(shiftLineMandays.get(key) || 0, mandays));
    });

    let totalMandaysAuto = 0;
    shiftLineMandays.forEach((m) => {
      totalMandaysAuto += m;
    });

    // Live shift form merge if unsaved
    if (dateStr === formDate) {
      const hasSaved = rawLogs.some((l) => l.shift === formShift && getGroupForLog(l) === grp);
      if (!hasSaved) {
        if (grp === 'RO') {
          totalMandaysAuto += formOfficialCountRO + formSeasonalCountRO;
          eqAuto += formAggregates.totalEqQtyRO;
        } else if (grp === 'BG') {
          totalMandaysAuto += formOfficialCountBG + formSeasonalCountBG;
          eqAuto += formAggregates.totalEqQtyBG;
        } else {
          totalMandaysAuto += formOfficialCountRMA + formSeasonalCountRMA;
          eqAuto += formAggregates.totalEqQtyRMA;
        }
      }
    }

    // Apply overrides from AutoDailyTrackingTab if present
    const scopedOv = autoDailyOverrides[`${grp}_${ymKey}`]?.[dateStr] || {};
    const bgRmaOv =
      grp === 'BG' || grp === 'RMA' ? autoDailyOverrides[`BG_RMA_${ymKey}`]?.[dateStr] || {} : {};

    let effectiveEq = eqAuto;
    let effectiveMandays = totalMandaysAuto;

    if (grp === 'RO') {
      if (scopedOv.slQuyDoi !== undefined) effectiveEq = scopedOv.slQuyDoi;
      if (scopedOv.congChinhThuc !== undefined || scopedOv.congThoiVu !== undefined) {
        effectiveMandays =
          (scopedOv.congChinhThuc ?? totalMandaysAuto) + (scopedOv.congThoiVu ?? 0);
      }
    } else if (grp === 'BG') {
      if (bgRmaOv.slQuyDoiBg !== undefined) effectiveEq = bgRmaOv.slQuyDoiBg;
      else if (scopedOv.slQuyDoi !== undefined) effectiveEq = scopedOv.slQuyDoi;
      if (bgRmaOv.congBg !== undefined) effectiveMandays = bgRmaOv.congBg;
      else if (scopedOv.congChinhThuc !== undefined || scopedOv.congThoiVu !== undefined) {
        effectiveMandays =
          (scopedOv.congChinhThuc ?? totalMandaysAuto) + (scopedOv.congThoiVu ?? 0);
      }
    } else {
      if (bgRmaOv.slQuyDoiRma !== undefined) effectiveEq = bgRmaOv.slQuyDoiRma;
      else if (scopedOv.slQuyDoi !== undefined) effectiveEq = scopedOv.slQuyDoi;
      if (bgRmaOv.congRma !== undefined) effectiveMandays = bgRmaOv.congRma;
      else if (scopedOv.congChinhThuc !== undefined || scopedOv.congThoiVu !== undefined) {
        effectiveMandays =
          (scopedOv.congChinhThuc ?? totalMandaysAuto) + (scopedOv.congThoiVu ?? 0);
      }
    }

    const norm = effectiveMandays * INDUSTRIAL_STANDARDS.standardQtyPerManday;
    const nsld = norm > 0 ? (effectiveEq / norm) * 100 : 0;
    return {
      nsld: Math.round(nsld * 10) / 10,
      eqQty: effectiveEq,
      mandays: effectiveMandays,
    };
  };

  const activeDates = useMemo(() => enumerateDates(fromDate, toDate), [fromDate, toDate]);

  // Build unified briefing rows grouped by date
  const dayGroups = useMemo(() => {
    const groups: {
      tt: number;
      dateStr: string;
      displayDate: string;
      rows: ComputedBriefingRow[];
    }[] = [];

    let ttCounter = 1;

    activeDates.forEach((dateStr) => {
      const [yStr, mStr, dStr] = dateStr.split('-');
      const ymKey = `${yStr}-${mStr}`;
      const dayNum = Number(dStr);
      const targetNsldDefault = operationalNsldTarget(Number(mStr), division);

      const rawLogs = logsByDate.get(dateStr) || [];
      const mPlan = monthlyPlan[ymKey] || {};

      // Collect unique canonical product entries for this date
      const prodBucket = new Map<
        string,
        {
          prodKey: string;
          product?: ProductDefinition;
          code: string;
          name: string;
          group: 'RO' | 'BG' | 'RMA';
          planQty: number;
          actualQty: number;
          fallbackLogPlanQty: number;
          ownEqQty: number;
          ownMandays: number;
          logNslds: number[];
        }
      >();

      const lookupInProducts = (
        val: string,
        hintName?: string,
        hintGroup?: ProductGroup
      ): ProductDefinition | undefined => {
        if (!val && !hintName) return undefined;
        const baseId = val ? val.split('::SCOPE:')[0] : '';
        return (
          resolveProductRecord(
            hintName || hintGroup
              ? { productId: baseId, productName: hintName, productGroup: hintGroup }
              : baseId,
            products
          ) ?? undefined
        );
      };
      const lookupInCatalog = (
        val: string,
        hintName?: string,
        hintGroup?: ProductGroup
      ): ProductDefinition | undefined => {
        if (!val && !hintName) return undefined;
        const baseId = val ? val.split('::SCOPE:')[0] : '';
        return (
          resolveProductRecord(
            hintName || hintGroup
              ? { productId: baseId, productName: hintName, productGroup: hintGroup }
              : baseId,
            SUNHOUSE_PRODUCTS
          ) ?? undefined
        );
      };

      const logFallbackNameByProdId = new Map<string, string>();
      productionLogs.forEach((l) => {
        if (l.productId && l.productName && !isCorruptedLogProduct({ id: l.productId, name: l.productName })) {
          if (!logFallbackNameByProdId.has(l.productId)) {
            logFallbackNameByProdId.set(l.productId, l.productName);
          }
        }
      });

      const resolveCache = new Map<
        string,
        { key: string; match: ProductDefinition | undefined; grp: 'RO' | 'BG' | 'RMA'; code: string; name: string; isOrphanRawId: boolean }
      >();

      const resolveCanonicalProduct = (
        rawProdId: string,
        fallbackName?: string,
        fallbackGroup?: ProductGroup
      ) => {
        const cacheKey = `${rawProdId}|${fallbackName || ''}|${fallbackGroup || ''}`;
        const cached = resolveCache.get(cacheKey);
        if (cached) return cached;

        const effectiveFallbackName = fallbackName || logFallbackNameByProdId.get(rawProdId);
        const directMatch = lookupInProducts(rawProdId, effectiveFallbackName, fallbackGroup);
        const catalogMatch =
          directMatch ||
          lookupInCatalog(rawProdId, effectiveFallbackName, fallbackGroup) ||
          (effectiveFallbackName
            ? lookupInProducts('', effectiveFallbackName, fallbackGroup) ||
              lookupInCatalog('', effectiveFallbackName, fallbackGroup)
            : undefined);
        const canonicalInProducts = catalogMatch
          ? lookupInProducts(catalogMatch.id, catalogMatch.name, catalogMatch.group) || catalogMatch
          : undefined;
        const grp = canonicalInProducts ? getGroupForProd(canonicalInProducts) : fallbackGroup || 'RO';
        const key = canonicalInProducts ? canonicalInProducts.id : rawProdId;
        const extractedFromFallback = effectiveFallbackName ? getProductModelCode(effectiveFallbackName) : '';
        const code = (
          canonicalInProducts?.code ||
          (extractedFromFallback && !isRawInternalProductId(extractedFromFallback) ? extractedFromFallback : '') ||
          effectiveFallbackName ||
          rawProdId
        ).trim();
        const name = (canonicalInProducts?.name || effectiveFallbackName || rawProdId).trim();
        const isOrphanRawId =
          !canonicalInProducts &&
          (isCorruptedLogProduct({ id: rawProdId, code, name }) || isRawInternalProductId(code));
        const res = { key, match: canonicalInProducts, grp: grp === 'MLN' ? ('RO' as const) : grp, code, name, isOrphanRawId };
        resolveCache.set(cacheKey, res);
        return res;
      };

      const matchesDivisionFilter = (grp: 'RO' | 'BG' | 'RMA') => {
        if (division === 'ALL') return true;
        if (division === 'MLN') return grp === 'RO';
        return grp === division;
      };

      // 1. From monthlyPlan
      Object.entries(mPlan).forEach(([prodId, dayRec]) => {
        if (!dayRec || typeof dayRec !== 'object') return;
        const qty = Number(dayRec[dayNum]) || 0;
        if (qty <= 0) return;
        const info = resolveCanonicalProduct(prodId);
        if (info.isOrphanRawId) return;
        if (!matchesDivisionFilter(info.grp)) return;
        const existing = prodBucket.get(info.key);
        if (existing) {
          existing.planQty += qty;
        } else {
          prodBucket.set(info.key, {
            prodKey: info.key,
            product: info.match,
            code: info.code,
            name: info.name,
            group: info.grp,
            planQty: qty,
            actualQty: 0,
            fallbackLogPlanQty: 0,
            ownEqQty: 0,
            ownMandays: 0,
            logNslds: [],
          });
        }
      });

      // 2. From productionLogs
      rawLogs.forEach((log) => {
        const grp = getGroupForLog(log);
        const info = resolveCanonicalProduct(
          log.productId,
          log.productName,
          grp === 'RO' ? 'MLN' : grp
        );
        if (!matchesDivisionFilter(info.grp)) return;
        const actual = Number(log.actualUnits) || 0;
        const logPlan = Number((log as { planQty?: number }).planQty) || 0;
        const factor = resolveLogEquivalentFactor(log, products);
        const eq =
          log.equivalentProducts !== undefined && log.equivalentProducts !== null
            ? Number(log.equivalentProducts) || 0
            : Math.round(actual * factor);
        const workersM = Number(log.workersCount) || 0;
        const logNsld =
          Number(log.laborProductivityPercent) ||
          (workersM > 0 ? (eq / (workersM * INDUSTRIAL_STANDARDS.standardQtyPerManday)) * 100 : 0);

        const existing = prodBucket.get(info.key);
        if (existing) {
          existing.actualQty += actual;
          existing.fallbackLogPlanQty += logPlan;
          existing.ownEqQty += eq;
          existing.ownMandays += workersM;
          if (logNsld > 0) existing.logNslds.push(logNsld);
        } else {
          prodBucket.set(info.key, {
            prodKey: info.key,
            product: info.match,
            code: info.code,
            name: info.name,
            group: info.grp,
            planQty: 0,
            actualQty: actual,
            fallbackLogPlanQty: logPlan,
            ownEqQty: eq,
            ownMandays: workersM,
            logNslds: logNsld > 0 ? [logNsld] : [],
          });
        }
      });

      // 3. From live Shift Form (unsaved draft on formDate)
      if (dateStr === formDate) {
        formModelItems.forEach((item) => {
          const info = resolveCanonicalProduct(item.productId);
          if (!matchesDivisionFilter(info.grp)) return;
          const formShiftKey = normalizeShiftKey(formShift);
          const itemScopedKey = getScopedProductKey(item, products);
          const hasSavedShift = rawLogs.some(
            (l) =>
              normalizeShiftKey(l.shift) === formShiftKey &&
              getScopedProductKey(l, products) === itemScopedKey
          );
          if (hasSavedShift) return;

          const formActual = Object.values(item.hourlyActuals || {}).reduce<number>(
            (s, v) => s + (Number(v) || 0),
            0
          );
          const formPlan = Number(item.dailyPlan) || 0;
          if (formActual <= 0 && formPlan <= 0) return;

          const existing = prodBucket.get(info.key);
          if (existing) {
            existing.actualQty += formActual;
            if (existing.planQty === 0 && formPlan > 0) existing.fallbackLogPlanQty += formPlan;
          } else {
            prodBucket.set(info.key, {
              prodKey: info.key,
              product: info.match,
              code: info.code,
              name: info.name,
              group: info.grp,
              planQty: 0,
              actualQty: formActual,
              fallbackLogPlanQty: formPlan,
              ownEqQty: 0,
              ownMandays: 0,
              logNslds: [],
            });
          }
        });
      }

      // Precompute daily group NSLĐ for RO / BG / RMA once per date
      const groupDailyStatsMap: Record<'RO' | 'BG' | 'RMA', number> = {
        RO: getGroupDailyStats(dateStr, 'RO').nsld,
        BG: getGroupDailyStats(dateStr, 'BG').nsld,
        RMA: getGroupDailyStats(dateStr, 'RMA').nsld,
      };

      const rowsForDay: ComputedBriefingRow[] = [];

      // Convert auto products into ComputedBriefingRow[]
      Array.from(prodBucket.values())
        .sort((a, b) => a.group.localeCompare(b.group) || a.code.localeCompare(b.code))
        .forEach((b) => {
          const rowKey = `${dateStr}__${b.prodKey}`;
          if (store.hiddenAutoRows[rowKey]) return;

          const ov = store.rowOverrides[rowKey] || {};
          const planQtyAuto =
            b.planQty > 0 ? Math.round(b.planQty) : Math.round(b.fallbackLogPlanQty);
          const actualQtyAuto = Math.round(b.actualQty);
          const groupNsld = groupDailyStatsMap[b.group] || 0;
          const actualNsldAuto =
            groupNsld > 0
              ? Math.round(groupNsld * 10) / 10
              : b.logNslds.length > 0
              ? Math.round(
                  (b.logNslds.reduce((s, x) => s + x, 0) / b.logNslds.length) * 10
                ) / 10
              : 0;

          const planQty = ov.planQty !== undefined ? ov.planQty : planQtyAuto;
          const planNsld = ov.planNsld !== undefined ? ov.planNsld : targetNsldDefault;
          const actualQty = ov.actualQty !== undefined ? ov.actualQty : actualQtyAuto;
          const actualNsld = ov.actualNsld !== undefined ? ov.actualNsld : actualNsldAuto;
          const diffQty = actualQty - planQty;
          const completionRate =
            planQty > 0
              ? Math.round((actualQty / planQty) * 1000) / 10
              : actualQty > 0
              ? 100
              : 0;

          rowsForDay.push({
            rowKey,
            isCustom: false,
            dateStr,
            group: b.group,
            productCode: ov.productCode !== undefined ? ov.productCode : b.code,
            productName: b.name,
            planQty,
            planNsld,
            actualQty,
            diffQty,
            completionRate,
            actualNsld,
            materialStatus: ov.materialStatus !== undefined ? ov.materialStatus : '',
            issueNote: ov.issueNote !== undefined ? ov.issueNote : '',
            impactLevel: ov.impactLevel || 'NONE',
            actionPlan: ov.actionPlan !== undefined ? ov.actionPlan : '',
            owner: ov.owner !== undefined ? ov.owner : '',
            deadline: ov.deadline !== undefined ? ov.deadline : '',
            autoBase: {
              planQty: planQtyAuto,
              planNsld: targetNsldDefault,
              actualQty: actualQtyAuto,
              actualNsld: actualNsldAuto,
            },
            hasAutoOverrides:
              ov.planQty !== undefined ||
              ov.planNsld !== undefined ||
              ov.actualQty !== undefined ||
              ov.actualNsld !== undefined ||
              ov.productCode !== undefined,
          });
        });

      // Append any custom manually-added rows for this date
      store.customRows
        .filter((c) => c.dateStr === dateStr && matchesDivisionFilter(c.group))
        .forEach((c) => {
          const diffQty = c.actualQty - c.planQty;
          const completionRate =
            c.planQty > 0
              ? Math.round((c.actualQty / c.planQty) * 1000) / 10
              : c.actualQty > 0
              ? 100
              : 0;
          rowsForDay.push({
            rowKey: `CUSTOM__${c.id}`,
            isCustom: true,
            customId: c.id,
            dateStr,
            group: c.group,
            productCode: c.productCode,
            productName: c.productCode,
            planQty: c.planQty,
            planNsld: c.planNsld,
            actualQty: c.actualQty,
            diffQty,
            completionRate,
            actualNsld: c.actualNsld,
            materialStatus: c.materialStatus,
            issueNote: c.issueNote,
            impactLevel: c.impactLevel,
            actionPlan: c.actionPlan,
            owner: c.owner,
            deadline: c.deadline,
            autoBase: {
              planQty: c.planQty,
              planNsld: c.planNsld,
              actualQty: c.actualQty,
              actualNsld: c.actualNsld,
            },
            hasAutoOverrides: false,
          });
        });

      if (rowsForDay.length > 0) {
        groups.push({
          tt: ttCounter,
          dateStr,
          displayDate: formatViDate(dateStr),
          rows: rowsForDay,
        });
        ttCounter += 1;
      }
    });

    return groups;
  }, [
    activeDates,
    division,
    monthlyPlan,
    monthlyTargets,
    logsByDate,
    products,
    formDate,
    formShift,
    formModelItems,
    formOfficialCountRO,
    formSeasonalCountRO,
    formOfficialCountBG,
    formSeasonalCountBG,
    formOfficialCountRMA,
    formSeasonalCountRMA,
    formAggregates,
    autoDailyOverrides,
    store.rowOverrides,
    store.hiddenAutoRows,
    store.customRows,
  ]);

  const flatRows = useMemo(() => dayGroups.flatMap((g) => g.rows), [dayGroups]);

  const scopeKey = `${fromDate}_${toDate}_${division}`;
  const currentFooter = store.footerByScope[scopeKey] || {};

  // Aggregate 4 Top KPI Cards
  const summaryKpis = useMemo(() => {
    const totalPlan = flatRows.reduce((s, r) => s + r.planQty, 0);
    const totalActual = flatRows.reduce((s, r) => s + r.actualQty, 0);
    const completionPct =
      totalPlan > 0 ? Math.round((totalActual / totalPlan) * 1000) / 10 : totalActual > 0 ? 100 : 0;

    // Average NSLĐ thực tế across active rows (prefer weighted by mandays if auto logs have mandays across dates & no manual NSLĐ overrides, else mean of active rows)
    const nsldRows = flatRows.filter((r) => r.actualNsld > 0);
    const meanRowNsld =
      nsldRows.length > 0
        ? Math.round((nsldRows.reduce((s, r) => s + r.actualNsld, 0) / nsldRows.length) * 10) / 10
        : 0;
    const planNsldRows = flatRows.filter((r) => r.planNsld > 0);
    const meanPlanNsld =
      planNsldRows.length > 0
        ? Math.round(
            (planNsldRows.reduce((s, r) => s + r.planNsld, 0) / planNsldRows.length) * 10
          ) / 10
        : 120;

    const avgActualNsld =
      currentFooter.actualNsldOverride !== undefined
        ? currentFooter.actualNsldOverride
        : meanRowNsld;

    return {
      totalPlan,
      totalActual,
      completionPct,
      avgActualNsld,
      meanPlanNsld,
    };
  }, [flatRows, currentFooter.actualNsldOverride]);

  // Aggregate full-month app data & attendance rates (Day/Week/Month) for "ĐÁNH GIÁ CHUNG"
  const monthlySummaryKpis = useMemo(() => {
    const refDate = toDate || formDate;
    const [yStr, mStr, dStr] = refDate.split('-');
    const yearNum = Number(yStr) || selectedYear;
    const monthNum = Number(mStr) || selectedMonth;
    const ymKey = `${yearNum}-${String(monthNum).padStart(2, '0')}`;
    const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
    const refDayNum = Math.min(daysInMonth, Math.max(1, Number(dStr) || daysInMonth));

    const activeGroups: ('RO' | 'BG' | 'RMA')[] =
      division === 'ALL'
        ? ['RO', 'BG', 'RMA']
        : division === 'MLN'
        ? ['RO']
        : [division];

    const matchesDivGroup = (grp: 'RO' | 'BG' | 'RMA') => activeGroups.includes(grp);

    // 1. Sum monthlyPlan for the selected month & division
    const resolveMonthProd = (id: string): ProductDefinition | undefined => {
      const baseId = id ? id.split('::SCOPE:')[0] : '';
      return (
        resolveProductRecord(baseId, products) ||
        resolveProductRecord(baseId, SUNHOUSE_PRODUCTS) ||
        undefined
      );
    };

    let totalPlanFromMonthly = 0;
    const mPlan = monthlyPlan[ymKey] || {};
    Object.entries(mPlan).forEach(([prodId, dayRec]) => {
      if (!dayRec || typeof dayRec !== 'object') return;
      const match = resolveMonthProd(prodId);
      if (!match && isRawInternalProductId(prodId)) return;
      const grp = match ? getGroupForProd(match) : 'RO';
      if (!matchesDivGroup(grp)) return;
      for (let d = 1; d <= daysInMonth; d++) {
        totalPlanFromMonthly += Number(dayRec[d]) || 0;
      }
    });

    // 2. Sum actualUnits & fallback planQty across all productionLogs in month (merging unsaved live form)
    let totalActual = 0;
    let totalPlanFallbackLogs = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${ymKey}-${String(d).padStart(2, '0')}`;
      const rawLogs = logsByDate.get(dateStr) || [];
      rawLogs.forEach((log) => {
        const grp = getGroupForLog(log);
        if (!matchesDivGroup(grp)) return;
        totalActual += Number(log.actualUnits) || 0;
        totalPlanFallbackLogs += Number((log as { planQty?: number }).planQty) || 0;
      });

      if (dateStr === formDate) {
        formModelItems.forEach((item) => {
          const match = resolveMonthProd(item.productId);
          const grp = match ? getGroupForProd(match) : 'RO';
          if (!matchesDivGroup(grp)) return;
          const formShiftKey = normalizeShiftKey(formShift);
          const itemScopedKey = getScopedProductKey(item, products);
          const hasSavedShift = rawLogs.some(
            (l) =>
              normalizeShiftKey(l.shift) === formShiftKey &&
              getScopedProductKey(l, products) === itemScopedKey
          );
          if (hasSavedShift) return;
          const formActual = Object.values(item.hourlyActuals || {}).reduce<number>(
            (s, v) => s + (Number(v) || 0),
            0
          );
          totalActual += formActual;
          totalPlanFallbackLogs += Number(item.dailyPlan) || 0;
        });
      }
    }

    // Include custom briefing rows added in this month
    store.customRows
      .filter((c) => c.dateStr.startsWith(`${ymKey}-`) && matchesDivGroup(c.group))
      .forEach((c) => {
        totalActual += Number(c.actualQty) || 0;
        if (totalPlanFromMonthly === 0) totalPlanFallbackLogs += Number(c.planQty) || 0;
      });

    const totalPlan = Math.round(
      totalPlanFromMonthly > 0 ? totalPlanFromMonthly : totalPlanFallbackLogs
    );
    const roundedActual = Math.round(totalActual);
    const completionPct =
      totalPlan > 0
        ? Math.round((roundedActual / totalPlan) * 1000) / 10
        : roundedActual > 0
        ? 100
        : 0;

    // 3. Weighted monthly NSLĐ across all days & active groups (syncs with Bảng NSLĐ & Công tự động)
    let monthEqQty = 0;
    let monthMandays = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${ymKey}-${String(d).padStart(2, '0')}`;
      activeGroups.forEach((grp) => {
        const st = getGroupDailyStats(dateStr, grp);
        monthEqQty += st.eqQty;
        monthMandays += st.mandays;
      });
    }

    const monthNorm = monthMandays * INDUSTRIAL_STANDARDS.standardQtyPerManday;
    const avgNsld =
      monthNorm > 0 ? Math.round((monthEqQty / monthNorm) * 1000) / 10 : 0;
    const targetNsld = operationalNsldTarget(monthNum, division);

    // 4. Daily, Weekly, and Monthly Attendance Rates (Tỷ lệ đi làm Ngày / Tuần / Tháng)
    // Strictly matches AutoDailyTrackingTab logic (BG & RMA combined under BG_RMA, official workers only)
    const attGroup: 'RO' | 'BG_RMA' | 'ALL' =
      division === 'ALL' ? 'ALL' : division === 'MLN' ? 'RO' : 'BG_RMA';
    const attScopeKey = `${attGroup}_${ymKey}`;
    const attMonthOverrides = autoDailyOverrides[attScopeKey] || {};

    const savedCutoffs = autoDailyCutoffs[attScopeKey];
    const activeCutoffs =
      Array.isArray(savedCutoffs) && savedCutoffs.length > 0
        ? [...savedCutoffs].filter((d) => d >= 1 && d <= daysInMonth).sort((a, b) => a - b)
        : getDefaultSundayCutoffs(yearNum, monthNum);

    const legacyBgRmaRoster =
      autoDailyRoster[`BG_${ymKey}`] !== undefined ||
      autoDailyRoster[`RMA_${ymKey}`] !== undefined
        ? (autoDailyRoster[`BG_${ymKey}`] || 0) + (autoDailyRoster[`RMA_${ymKey}`] || 0)
        : undefined;
    const roMonthDefaultRoster =
      autoDailyRoster[`RO_${ymKey}`] !== undefined
        ? autoDailyRoster[`RO_${ymKey}`]
        : rosterCountByGroup.RO || 0;
    const bgRmaMonthDefaultRoster =
      autoDailyRoster[`BG_RMA_${ymKey}`] !== undefined
        ? autoDailyRoster[`BG_RMA_${ymKey}`]
        : legacyBgRmaRoster !== undefined
        ? legacyBgRmaRoster
        : rosterCountByGroup.BG_RMA || 0;
    const monthDefaultRoster =
      autoDailyRoster[attScopeKey] !== undefined
        ? autoDailyRoster[attScopeKey]
        : attGroup === 'BG_RMA' && legacyBgRmaRoster !== undefined
        ? legacyBgRmaRoster
        : attGroup === 'ALL' &&
          (autoDailyRoster[`RO_${ymKey}`] !== undefined ||
            autoDailyRoster[`BG_RMA_${ymKey}`] !== undefined ||
            legacyBgRmaRoster !== undefined)
        ? roMonthDefaultRoster + bgRmaMonthDefaultRoster
        : rosterCountByGroup[attGroup] || 0;

    const formLiveHasData = {
      RO: formOfficialCountRO > 0 || formSeasonalCountRO > 0 || formAggregates.totalEqQtyRO > 0,
      BG: formOfficialCountBG > 0 || formSeasonalCountBG > 0 || formAggregates.totalEqQtyBG > 0,
      RMA: formOfficialCountRMA > 0 || formSeasonalCountRMA > 0 || formAggregates.totalEqQtyRMA > 0,
    };

    type DayAttEntry = {
      dayNum: number;
      dateStr: string;
      diLam: number;
      nghi: number;
      rate: number | null;
      roster: number;
      hasActivity: boolean;
    };
    const attDays: DayAttEntry[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${ymKey}-${String(d).padStart(2, '0')}`;
      const rawLogs = logsByDate.get(dateStr) || [];
      const matchingLogs = rawLogs.filter((l) => {
        const g = getGroupForLog(l);
        if (attGroup === 'ALL') return true;
        if (attGroup === 'RO') return g === 'RO';
        return g === 'BG' || g === 'RMA';
      });

      const shiftLineMap = new Map<
        string,
        {
          group: 'RO' | 'BG' | 'RMA';
          shift: string;
          shiftPeople: number;
          hourlyOff: Record<string, number>;
        }
      >();

      matchingLogs.forEach((log) => {
        const logGroup = getGroupForLog(log);
        let offVal = 0;
        if (log.officialWorkers !== undefined || log.seasonalWorkers !== undefined) {
          offVal = Number(log.officialWorkers) || 0;
        } else if (log.hourlyOfficialWorkers) {
          const sumOff = Object.values(log.hourlyOfficialWorkers).reduce<number>(
            (a, b) => a + (Number(b) || 0),
            0
          );
          offVal = sumOff / 8;
        } else {
          offVal = Number(log.workersCount) || 0;
        }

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
        const prev = shiftLineMap.get(key);
        if (!prev) {
          shiftLineMap.set(key, {
            group: logGroup,
            shift: log.shift,
            shiftPeople: peopleInShift,
            hourlyOff,
          });
        } else {
          const mergedHourly = { ...prev.hourlyOff };
          Object.entries(hourlyOff).forEach(([slot, v]) => {
            mergedHourly[slot] = Math.max(mergedHourly[slot] || 0, v);
          });
          shiftLineMap.set(key, {
            group: prev.group,
            shift: prev.shift,
            shiftPeople: Math.max(prev.shiftPeople, peopleInShift),
            hourlyOff: mergedHourly,
          });
        }
      });

      let shiftPeopleRoAuto = 0;
      const bgRmaByShift = new Map<
        string,
        { slots: Record<string, number>; fallbackBg: number; fallbackRma: number }
      >();

      shiftLineMap.forEach((v) => {
        if (v.group === 'RO') {
          shiftPeopleRoAuto += v.shiftPeople;
        } else {
          const entry = bgRmaByShift.get(v.shift) || {
            slots: {},
            fallbackBg: 0,
            fallbackRma: 0,
          };
          Object.entries(v.hourlyOff).forEach(([slot, cnt]) => {
            entry.slots[slot] = (entry.slots[slot] || 0) + cnt;
          });
          if (v.group === 'BG') entry.fallbackBg = Math.max(entry.fallbackBg, v.shiftPeople);
          else entry.fallbackRma = Math.max(entry.fallbackRma, v.shiftPeople);
          bgRmaByShift.set(v.shift, entry);
        }
      });

      let shiftPeopleBgRmaAuto = 0;
      bgRmaByShift.forEach((entry) => {
        const slotVals = Object.values(entry.slots).filter((x) => x > 0);
        if (slotVals.length > 0) shiftPeopleBgRmaAuto += Math.round(Math.max(...slotVals));
        else shiftPeopleBgRmaAuto += Math.max(entry.fallbackBg, entry.fallbackRma);
      });

      if (dateStr === formDate) {
        const hasSavedRo = rawLogs.some(
          (l) => l.shift === formShift && getGroupForLog(l) === 'RO'
        );
        const hasSavedBg = rawLogs.some(
          (l) => l.shift === formShift && getGroupForLog(l) === 'BG'
        );
        const hasSavedRma = rawLogs.some(
          (l) => l.shift === formShift && getGroupForLog(l) === 'RMA'
        );
        if ((attGroup === 'RO' || attGroup === 'ALL') && !hasSavedRo && formLiveHasData.RO) {
          shiftPeopleRoAuto += formLivePersonCountByGroup.RO;
        }
        if (attGroup === 'BG_RMA' || attGroup === 'ALL') {
          const addedBgRma =
            (!hasSavedBg && formLiveHasData.BG) || (!hasSavedRma && formLiveHasData.RMA);
          if (addedBgRma && !bgRmaByShift.has(formShift)) {
            shiftPeopleBgRmaAuto += formLivePersonCountByGroup.BG_RMA;
          }
        }
      }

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
          attGroup === 'ALL' ||
          (attGroup === 'RO' && div === 'RO') ||
          (attGroup === 'BG_RMA' && (div === 'BG' || div === 'RMA'))
        ) {
          uniquePresentIds.add(rec.workerId);
        }
      });

      const roSubOv = attGroup === 'ALL' ? autoDailyOverrides[`RO_${ymKey}`]?.[dateStr] || {} : {};
      const bgRmaSubOv =
        attGroup === 'ALL' ? autoDailyOverrides[`BG_RMA_${ymKey}`]?.[dateStr] || {} : {};

      const nhanSuHienHuuAuto =
        attGroup === 'ALL' &&
        (roSubOv.nhanSuHienHuu !== undefined || bgRmaSubOv.nhanSuHienHuu !== undefined)
          ? (roSubOv.nhanSuHienHuu !== undefined ? roSubOv.nhanSuHienHuu : roMonthDefaultRoster) +
            (bgRmaSubOv.nhanSuHienHuu !== undefined
              ? bgRmaSubOv.nhanSuHienHuu
              : bgRmaMonthDefaultRoster)
          : monthDefaultRoster;

      const shiftPeopleCombined =
        attGroup === 'RO'
          ? shiftPeopleRoAuto
          : attGroup === 'BG_RMA'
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
        attGroup === 'ALL' &&
        (roSubOv.tongNhanSuDiLam !== undefined || bgRmaSubOv.tongNhanSuDiLam !== undefined)
          ? roDiLamBase + bgRmaDiLamBase
          : uniquePresentIds.size > 0
          ? uniquePresentIds.size
          : shiftPeopleCombined;

      const dayOv = attMonthOverrides[dateStr] || {};
      const nhanSuHienHuu =
        dayOv.nhanSuHienHuu !== undefined ? dayOv.nhanSuHienHuu : nhanSuHienHuuAuto;
      const diLam =
        dayOv.tongNhanSuDiLam !== undefined ? dayOv.tongNhanSuDiLam : tongNhanSuDiLamAuto;
      const hasActivity = diLam > 0 || dayOv.tongNhanSuDiLam !== undefined;
      const nghiAuto =
        hasActivity && nhanSuHienHuu > 0
          ? Math.max(0, Math.round((nhanSuHienHuu - diLam) * 10) / 10)
          : 0;
      const nghi = dayOv.tongNhanSuNghi !== undefined ? dayOv.tongNhanSuNghi : nghiAuto;
      const rate = attendancePercent(diLam, nhanSuHienHuu, hasActivity && dateStr <= refDate);

      attDays.push({
        dayNum: d,
        dateStr,
        diLam,
        nghi,
        rate,
        roster: nhanSuHienHuu,
        hasActivity,
      });
    }

    // Split attDays into weekly segments identical to AutoDailyTrackingTab
    const standardWeeks = getStandardYearWeeks(yearNum);
    const cutoffSet = new Set(activeCutoffs);
    const weekSegs: { weekNum: number; days: DayAttEntry[]; weekRate: number | null }[] = [];
    let wBuf: DayAttEntry[] = [];
    const flushAttWeek = (days: DayAttEntry[]) => {
      if (days.length === 0) return;
      const last = days[days.length - 1];
      const match = standardWeeks.find((w) => w.days.some((dw) => dw.dateStr === last.dateStr));
      const weekNum = match ? match.id : weekSegs.length + 1;
      const wDiLam = days.reduce((s, x) => s + x.diLam, 0);
      const wNghi = days.reduce((s, x) => s + x.nghi, 0);
      const weekRate = aggregateAttendance(days.map(d => ({present: d.diLam, roster: d.roster, observed: d.rate !== null})));
      weekSegs.push({ weekNum, days, weekRate });
    };
    attDays.forEach((day) => {
      wBuf.push(day);
      if (cutoffSet.has(day.dayNum)) {
        flushAttWeek(wBuf);
        wBuf = [];
      }
    });
    if (wBuf.length > 0) flushAttWeek(wBuf);

    // Pick target reference day: toDate if it has attendance, otherwise latest active day <= toDate, else toDate
    const exactRefDay = attDays.find((x) => x.dayNum === refDayNum);
    const activeUpToRef = [...attDays]
      .filter((x) => x.dayNum <= refDayNum && x.rate !== null)
      .pop();
    const targetDay =
      exactRefDay && exactRefDay.rate !== null
        ? exactRefDay
        : activeUpToRef || exactRefDay || attDays[attDays.length - 1];

    const targetWeek =
      weekSegs.find((w) => w.days.some((d) => d.dayNum === targetDay?.dayNum)) || weekSegs[0];
    const mDiLam = attDays.reduce((s, x) => s + x.diLam, 0);
    const mNghi = attDays.reduce((s, x) => s + x.nghi, 0);
    const monthRate = aggregateAttendance(attDays.map(d => ({present: d.diLam, roster: d.roster, observed: d.rate !== null})));

    return {
      year: yearNum,
      month: monthNum,
      totalPlan,
      totalActual: roundedActual,
      completionPct,
      avgNsld,
      targetNsld,
      attendance: {
        refDateStr: targetDay?.dateStr || refDate,
        dayRate: roundedMetric(targetDay?.rate ?? null),
        weekNum: targetWeek?.weekNum || selectedReportWeek,
        weekRange: targetWeek ? `${formatShortViDate(targetWeek.days[0].dateStr)}–${formatShortViDate(targetWeek.days[targetWeek.days.length-1].dateStr)}` : "",
        weekRate: roundedMetric(targetWeek?.weekRate ?? null),
        weekValidDays: targetWeek?.days.filter(d => d.rate !== null).length ?? 0,
        weekDays: targetWeek?.days.length ?? 0,
        monthRate: roundedMetric(monthRate),
        monthValidDays: attDays.filter(d => d.rate !== null).length,
        monthDays: attDays.length,
      },
    };
  }, [
    toDate,
    formDate,
    selectedYear,
    selectedMonth,
    selectedReportWeek,
    division,
    monthlyPlan,
    monthlyTargets,
    products,
    logsByDate,
    attendanceByDate,
    workerById,
    rosterCountByGroup,
    autoDailyRoster,
    autoDailyCutoffs,
    formShift,
    formModelItems,
    formOfficialCountRO,
    formSeasonalCountRO,
    formOfficialCountBG,
    formSeasonalCountBG,
    formOfficialCountRMA,
    formSeasonalCountRMA,
    formAggregates,
    formLivePersonCountByGroup,
    autoDailyOverrides,
    store.customRows,
  ]);

  const autoGeneralAssessment = useMemo(() => {
    const divLabel =
      division === 'ALL'
        ? 'Toàn PX'
        : division === 'MLN'
        ? 'DCRO'
        : division === 'BG'
        ? 'DCBG'
        : 'DCRMA';
    const att = monthlySummaryKpis.attendance;

    if (
      monthlySummaryKpis.totalPlan === 0 &&
      monthlySummaryKpis.totalActual === 0 &&
      monthlySummaryKpis.avgNsld === 0 &&
      att.dayRate === null &&
      att.monthRate === null
    ) {
      return `• Chưa có dữ liệu sản xuất Tháng ${monthlySummaryKpis.month}/${monthlySummaryKpis.year} (${divLabel}).\n• Cập nhật KHSX Tháng hoặc Nhật ký ca để tự động tổng hợp.`;
    }

    const statusText =
      monthlySummaryKpis.avgNsld >= monthlySummaryKpis.targetNsld
        ? 'vượt mục tiêu'
        : monthlySummaryKpis.avgNsld > 0
        ? 'chưa đạt mục tiêu'
        : 'chưa ghi nhận NSLĐ';

    return [
      `• Lũy kế Tháng ${monthlySummaryKpis.month}/${monthlySummaryKpis.year} (${divLabel}): Thực hiện ${formatViNum(
        monthlySummaryKpis.totalActual,
        0
      )} / ${formatViNum(monthlySummaryKpis.totalPlan, 0)} SP, đạt ${formatViNum(
        monthlySummaryKpis.completionPct,
        1
      )}% KHSX tháng.`,
      `• NSLĐ bình quân Tháng ${monthlySummaryKpis.month}/${monthlySummaryKpis.year}: ${formatViNum(
        monthlySummaryKpis.avgNsld,
        1
      )}% (${statusText} ${formatViNum(monthlySummaryKpis.targetNsld, 0)}%).`,
      `• Tỷ lệ đi làm: Ngày ${formatShortViDate(att.refDateStr)}: ${metricLabel(att.dayRate)} | Tuần chốt W${att.weekNum} (${att.weekRange}): ${metricLabel(att.weekRate)} (${att.weekValidDays}/${att.weekDays} ngày có số) | Tháng ${
        monthlySummaryKpis.month
      }: ${metricLabel(att.monthRate)} (${att.monthValidDays}/${att.monthDays} ngày có số).`,
    ].join('\n');
  }, [division, monthlySummaryKpis]);

  const displayedGeneralAssessment =
    currentFooter.generalAssessment !== undefined
      ? currentFooter.generalAssessment
      : autoGeneralAssessment;
  const displayedNextDayFocus =
    currentFooter.nextDayFocus !== undefined ? currentFooter.nextDayFocus : DEFAULT_NEXT_DAY_FOCUS;

  // Quick range selectors
  const handleSelectToday = () => {
    setFromDate(formDate);
    setToDate(formDate);
  };

  const handleSelectLast4Days = () => {
    setFromDate(shiftDateStr(formDate, -3));
    setToDate(formDate);
  };

  const handleSelectCurrentWeek = () => {
    const weeks = getStandardYearWeeks(selectedYear);
    const wk = weeks.find((w) => w.id === selectedReportWeek) || weeks[0];
    if (wk && wk.days.length > 0) {
      setFromDate(wk.days[0].dateStr);
      setToDate(wk.days[wk.days.length - 1].dateStr);
    }
  };

  // Update field helper (works for both auto-override rows & custom rows)
  const updateRowField = (
    row: ComputedBriefingRow,
    field: keyof BriefingRowOverride,
    rawVal: string | ImpactLevel
  ) => {
    const numericFields: (keyof BriefingRowOverride)[] = [
      'planQty',
      'planNsld',
      'actualQty',
      'actualNsld',
    ];

    if (row.isCustom && row.customId) {
      persistStore((prev) => ({
        ...prev,
        customRows: prev.customRows.map((c) => {
          if (c.id !== row.customId) return c;
          if (numericFields.includes(field)) {
            const parsed = Number(String(rawVal).replace(',', '.'));
            return { ...c, [field]: Number.isNaN(parsed) ? 0 : Math.max(0, parsed) };
          }
          return { ...c, [field]: rawVal };
        }),
      }));
      return;
    }

    persistStore((prev) => {
      const prevOv = prev.rowOverrides[row.rowKey] || {};
      const nextOv = { ...prevOv };

      if (numericFields.includes(field)) {
        const trimmed = String(rawVal).trim();
        if (trimmed === '') {
          delete nextOv[field];
        } else {
          const parsed = Number(trimmed.replace(',', '.'));
          if (Number.isNaN(parsed) || parsed < 0) return prev;
          const baseVal = row.autoBase[field as keyof typeof row.autoBase];
          if (Math.abs(parsed - baseVal) < 1e-6) {
            delete nextOv[field];
          } else {
            (nextOv as Record<string, unknown>)[field] = parsed;
          }
        }
      } else if (field === 'impactLevel') {
        if (rawVal === 'NONE') delete nextOv.impactLevel;
        else nextOv.impactLevel = rawVal as ImpactLevel;
      } else {
        const strVal = String(rawVal);
        if (strVal.trim() === '') delete nextOv[field];
        else (nextOv as Record<string, unknown>)[field] = strVal;
      }

      const nextRowOverrides = { ...prev.rowOverrides };
      if (Object.keys(nextOv).length === 0) delete nextRowOverrides[row.rowKey];
      else nextRowOverrides[row.rowKey] = nextOv;
      return { ...prev, rowOverrides: nextRowOverrides };
    });
  };

  const startCellEdit = (row: ComputedBriefingRow, field: keyof BriefingRowOverride) => {
    setEditingCell({ rowKey: row.rowKey, field });
    const val = row[field as keyof ComputedBriefingRow];
    setCellDraft(val !== undefined && val !== null ? String(val) : '');
  };

  const commitCellEdit = (row: ComputedBriefingRow, field: keyof BriefingRowOverride) => {
    updateRowField(row, field, cellDraft);
    setEditingCell(null);
  };

  const handleDeleteOrHideRow = (row: ComputedBriefingRow) => {
    if (row.isCustom && row.customId) {
      persistStore((prev) => ({
        ...prev,
        customRows: prev.customRows.filter((c) => c.id !== row.customId),
      }));
      showToastSuccess?.(`Đã xóa dòng ${row.productCode} (${formatViDate(row.dateStr)})`);
      return;
    }
    persistStore((prev) => ({
      ...prev,
      hiddenAutoRows: { ...prev.hiddenAutoRows, [row.rowKey]: true },
    }));
    showToastSuccess?.(`Đã ẩn dòng ${row.productCode} (${formatViDate(row.dateStr)})`);
  };

  const handleResetRangeToAuto = () => {
    persistStore((prev) => {
      const nextOverrides = { ...prev.rowOverrides };
      const nextHidden = { ...prev.hiddenAutoRows };
      activeDates.forEach((d) => {
        Object.keys(nextOverrides).forEach((k) => {
          if (k.startsWith(`${d}__`)) {
            const cleaned = { ...nextOverrides[k] };
            delete cleaned.planQty;
            delete cleaned.planNsld;
            delete cleaned.actualQty;
            delete cleaned.actualNsld;
            delete cleaned.productCode;
            if (Object.keys(cleaned).length === 0) delete nextOverrides[k];
            else nextOverrides[k] = cleaned;
          }
        });
        Object.keys(nextHidden).forEach((k) => {
          if (k.startsWith(`${d}__`)) delete nextHidden[k];
        });
      });
      const nextFooter = { ...prev.footerByScope };
      if (nextFooter[scopeKey]) {
        const cleanedFooter = { ...nextFooter[scopeKey] };
        delete cleanedFooter.generalAssessment;
        delete cleanedFooter.actualNsldOverride;
        nextFooter[scopeKey] = cleanedFooter;
      }
      return {
        ...prev,
        rowOverrides: nextOverrides,
        hiddenAutoRows: nextHidden,
        footerByScope: nextFooter,
      };
    });
    showToastSuccess?.('Đã đồng bộ lại toàn bộ số liệu KHSX & Thực hiện tự động!');
  };

  const handleFillMaterialEnough = () => {
    let changed = 0;
    flatRows.forEach((r) => {
      if (!r.materialStatus.trim()) {
        updateRowField(r, 'materialStatus', 'Đủ');
        changed += 1;
      }
    });
    showToastSuccess?.(
      changed > 0
        ? `Đã điền nhanh "Đủ" cho ${changed} dòng chưa có tình trạng vật tư.`
        : 'Tất cả các dòng đã có thông tin vật tư.'
    );
  };

  const handleAddCustomRow = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newRowCode.trim();
    if (!code) return;
    const item: CustomBriefingRow = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dateStr: newRowDate || formDate,
      group: newRowGroup,
      productCode: code,
      planQty: Number(newRowPlanQty) || 0,
      planNsld: Number(newRowPlanNsld) || 120,
      actualQty: Number(newRowActualQty) || 0,
      actualNsld: Number(newRowActualNsld) || 0,
      materialStatus: '',
      issueNote: '',
      impactLevel: 'NONE',
      actionPlan: '',
      owner: '',
      deadline: '',
    };
    persistStore((prev) => ({
      ...prev,
      customRows: [...prev.customRows, item],
    }));
    // Expand range if needed so new row is visible right away
    if (item.dateStr < fromDate) setFromDate(item.dateStr);
    if (item.dateStr > toDate) setToDate(item.dateStr);

    setNewRowCode('');
    setNewRowPlanQty('');
    setNewRowActualQty('');
    setNewRowActualNsld('');
    setIsAddModalOpen(false);
    showToastSuccess?.(`Đã thêm dòng ${code} cho ngày ${formatViDate(item.dateStr)}.`);
  };

  const handleExportPowerPoint = async () => {
    if (isExportingPptx) return;
    setIsExportingPptx(true);
    try {
      const pptx = new PptxGenJS();
      pptx.layout = 'LAYOUT_WIDE'; // 13.333" x 7.5"
      pptx.author = 'SUNHOUSE NMBD MES';
      pptx.title = `Báo Cáo Giao Ban Ngày (${formatShortViDate(fromDate)} - ${formatViDate(toDate)})`;

      const impactLabel = (lv: ImpactLevel) =>
        lv === 'HIGH' ? 'Cao' : lv === 'MEDIUM' ? 'Trung bình' : lv === 'LOW' ? 'Thấp' : '—';

      const FONT_NAME = 'Arial';
      const MARGIN_X = 0.18;
      const TABLE_W = 13.333 - MARGIN_X * 2; // 12.973"
      const CELL_PAD: [number, number, number, number] = [2.5, 3, 2.5, 3]; // pt [top, right, bottom, left]

      // 1. Auto-compute balanced column widths based on actual content lengths so codes & labels never clip
      const maxCodeLen = Math.max(8, ...flatRows.map((r) => (r.productCode || '').length));
      const maxMatLen = Math.max(8, ...flatRows.map((r) => (r.materialStatus || '').length));
      const maxIssueLen = Math.max(12, ...flatRows.map((r) => (r.issueNote || '').length));
      const maxActionLen = Math.max(14, ...flatRows.map((r) => (r.actionPlan || '').length));
      const maxOwnerLen = Math.max(6, ...flatRows.map((r) => (r.owner || '').length));
      const maxDeadlineLen = Math.max(8, ...flatRows.map((r) => (r.deadline || '').length));

      const wTT = 0.38;
      const wDate = 0.94;
      const wCode = Math.max(1.04, Math.min(1.52, maxCodeLen * 0.082 + 0.18));
      const wPlanQty = 0.76;
      const wPlanNsld = 0.64;
      const wActQty = 0.76;
      const wDiff = 0.68;
      const wPct = 0.72;
      const wActNsld = 0.64;
      const wImpact = 0.86; // Fits "Trung bình" on 1 line cleanly

      const fixedSum =
        wTT + wDate + wCode + wPlanQty + wPlanNsld + wActQty + wDiff + wPct + wActNsld + wImpact;
      const flexBudget = Math.max(4.5, TABLE_W - fixedSum);

      // Weighted proportional distribution for text columns with sensible minimums
      const minFlex = {
        mat: 0.96,
        issue: 1.28,
        action: 1.48,
        owner: 0.78,
        deadline: 0.84,
      };
      const minFlexSum =
        minFlex.mat + minFlex.issue + minFlex.action + minFlex.owner + minFlex.deadline;
      const extraFlex = Math.max(0, flexBudget - minFlexSum);

      const weightSum =
        Math.min(28, maxMatLen) * 0.7 +
        Math.min(80, maxIssueLen) * 1.35 +
        Math.min(100, maxActionLen) * 1.55 +
        Math.min(20, maxOwnerLen) * 0.45 +
        Math.min(22, maxDeadlineLen) * 0.45;

      const alloc = (minW: number, rawWeight: number) =>
        Number((minW + (weightSum > 0 ? (extraFlex * rawWeight) / weightSum : extraFlex / 5)).toFixed(3));

      const wMat = alloc(minFlex.mat, Math.min(28, maxMatLen) * 0.7);
      const wIssue = alloc(minFlex.issue, Math.min(80, maxIssueLen) * 1.35);
      const wAction = alloc(minFlex.action, Math.min(100, maxActionLen) * 1.55);
      const wOwner = alloc(minFlex.owner, Math.min(20, maxOwnerLen) * 0.45);
      const wDeadline = Number(
        Math.max(
          minFlex.deadline,
          TABLE_W -
            (wTT +
              wDate +
              wCode +
              wPlanQty +
              wPlanNsld +
              wActQty +
              wDiff +
              wPct +
              wActNsld +
              wMat +
              wIssue +
              wImpact +
              wAction +
              wOwner)
        ).toFixed(3)
      );

      const colWidths = [
        wTT,
        wDate,
        wCode,
        wPlanQty,
        wPlanNsld,
        wActQty,
        wDiff,
        wPct,
        wActNsld,
        wMat,
        wIssue,
        wImpact,
        wAction,
        wOwner,
        wDeadline,
      ];

      // 2. Estimate wrapped line count & exact row height in inches so nothing clips or collides with footer
      const estimateLines = (text: string, colW: number, fontSizePt: number): number => {
        const clean = (text || '').trim();
        if (!clean) return 1;
        const innerW = Math.max(0.25, colW - 0.09); // subtract horizontal padding
        const charW = (fontSizePt * 0.56) / 72; // avg glyph width in inches
        const charsPerLine = Math.max(4, Math.floor(innerW / charW));
        return clean.split('\n').reduce((acc, para) => {
          const p = para.trim();
          if (!p) return acc + 1;
          return acc + Math.max(1, Math.ceil(p.length / charsPerLine));
        }, 0);
      };

      const estimateRowHeight = (r: ComputedBriefingRow): number => {
        const maxLines = Math.max(
          estimateLines(r.productCode, wCode, 8),
          estimateLines(r.materialStatus, wMat, 7.8),
          estimateLines(r.issueNote, wIssue, 7.6),
          estimateLines(r.actionPlan, wAction, 7.6),
          estimateLines(r.owner, wOwner, 7.8),
          estimateLines(r.deadline, wDeadline, 7.8)
        );
        return Math.max(0.36, Number((maxLines * 0.145 + 0.14).toFixed(2)));
      };

      type FlatEntry = {
        tt: number;
        displayDate: string;
        dayKey: string;
        row: ComputedBriefingRow;
        estH: number;
      };

      const allFlatItems: FlatEntry[] = [];
      dayGroups.forEach((grp) => {
        grp.rows.forEach((r) => {
          allFlatItems.push({
            tt: grp.tt,
            displayDate: grp.displayDate,
            dayKey: `${grp.tt}_${grp.dateStr}`,
            row: r,
            estH: estimateRowHeight(r),
          });
        });
      });

      type SlideRowItem = {
        tt: number;
        displayDate: string;
        showDayCell: boolean;
        daySpanOnSlide: number;
        row: ComputedBriefingRow;
        estH: number;
      };

      const HEADER_Y = 1.15;
      const HEADER_H_1 = 0.3;
      const HEADER_H_2 = 0.38;
      const MAX_TABLE_BOTTOM_NO_FOOTER = 7.22;
      const TABLE_DATA_BUDGET = MAX_TABLE_BOTTOM_NO_FOOTER - HEADER_Y - HEADER_H_1 - HEADER_H_2;

      const rawSlices: FlatEntry[][] = [];
      if (allFlatItems.length === 0) {
        rawSlices.push([]);
      } else {
        let curSlice: FlatEntry[] = [];
        let curH = 0;
        allFlatItems.forEach((item) => {
          if (curSlice.length > 0 && curH + item.estH > TABLE_DATA_BUDGET) {
            rawSlices.push(curSlice);
            curSlice = [item];
            curH = item.estH;
          } else {
            curSlice.push(item);
            curH += item.estH;
          }
        });
        if (curSlice.length > 0) rawSlices.push(curSlice);
      }

      const chunks: SlideRowItem[][] = rawSlices.map((slice) => {
        const spanMap = new Map<string, number>();
        slice.forEach((it) => {
          spanMap.set(it.dayKey, (spanMap.get(it.dayKey) || 0) + 1);
        });
        const seen = new Set<string>();
        return slice.map((it) => {
          const isFirst = !seen.has(it.dayKey);
          seen.add(it.dayKey);
          return {
            tt: it.tt,
            displayDate: it.displayDate,
            showDayCell: isFirst,
            daySpanOnSlide: spanMap.get(it.dayKey) || 1,
            row: it.row,
            estH: it.estH,
          };
        });
      });

      const drawHeaderBanner = (slide: PptxGenJS.Slide, pageIdx: number, totalPages: number) => {
        // Dark Navy Hero Background
        slide.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 0,
          w: 13.333,
          h: 1.02,
          fill: { color: '083576' },
          line: { color: '083576' },
        });
        // Gold/Amber Accent Bottom Line
        slide.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 1.02,
          w: 13.333,
          h: 0.045,
          fill: { color: 'F59E0B' },
          line: { color: 'F59E0B' },
        });

        // Brand Mark Left
        slide.addText('NMBD', {
          x: 0.2,
          y: 0.16,
          w: 0.92,
          h: 0.34,
          fontFace: FONT_NAME,
          fontSize: 15,
          bold: true,
          color: 'FCD34D',
          margin: 0,
        });
        slide.addText('SUNHOUSE', {
          x: 0.2,
          y: 0.51,
          w: 0.92,
          h: 0.22,
          fontFace: FONT_NAME,
          fontSize: 8.5,
          bold: true,
          color: 'BAE6FD',
          margin: 0,
        });

        // Vertical Divider
        slide.addShape(pptx.ShapeType.rect, {
          x: 1.15,
          y: 0.18,
          w: 0.02,
          h: 0.66,
          fill: { color: '60A5FA' },
          line: { color: '60A5FA' },
        });

        // Main Title
        slide.addText('BÁO CÁO GIAO BAN ĐIỀU HÀNH SẢN XUẤT', {
          x: 1.29,
          y: 0.11,
          w: 5.95,
          h: 0.38,
          fontFace: FONT_NAME,
          fontSize: 16.5,
          bold: true,
          color: 'FFFFFF',
          margin: 0,
        });

        // Auto-sized Factory Pill Badge
        const pillW = Math.max(2.2, Math.min(3.15, store.factoryLabel.length * 0.088 + 0.45));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 1.29,
          y: 0.56,
          w: pillW,
          h: 0.3,
          rectRadius: 0.4,
          fill: { color: '1D5BB8' },
          line: { color: '93C5FD', width: 0.8 },
        });
        slide.addText(store.factoryLabel, {
          x: 1.33,
          y: 0.56,
          w: pillW - 0.08,
          h: 0.3,
          fontFace: FONT_NAME,
          fontSize: 8.3,
          bold: true,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
          margin: 0,
        });

        // Tracking Date Range
        const pageSuffix = totalPages > 1 ? `  (Trang ${pageIdx + 1}/${totalPages})` : '';
        const dateLabelX = 1.29 + pillW + 0.16;
        slide.addText(
          `Thời gian theo dõi: ${formatShortViDate(fromDate)} – ${formatViDate(toDate)}${pageSuffix}`,
          {
            x: dateLabelX,
            y: 0.56,
            w: Math.max(2.4, 7.35 - dateLabelX),
            h: 0.3,
            fontFace: FONT_NAME,
            fontSize: 9.2,
            bold: true,
            color: 'E0F2FE',
            valign: 'middle',
            margin: 0,
          }
        );

        // 4 White KPI Cards on Top Right
        const kpiCards = [
          {
            label: 'Tổng KH',
            value: `${formatViNum(summaryKpis.totalPlan, 0)} SP`,
            valColor: '0F172A',
            labelColor: '1D4ED8',
          },
          {
            label: 'Tổng TH',
            value: `${formatViNum(summaryKpis.totalActual, 0)} SP`,
            valColor: '0F172A',
            labelColor: '047857',
          },
          {
            label: 'Tỷ lệ HT',
            value: `${formatViNum(summaryKpis.completionPct, 1)}%`,
            valColor:
              summaryKpis.completionPct >= 100
                ? '047857'
                : summaryKpis.completionPct >= 95
                ? 'B45309'
                : 'BE123C',
            labelColor: '0369A1',
          },
          {
            label: 'NSLĐ TH',
            value: `${formatViNum(summaryKpis.avgActualNsld, 1)}%`,
            valColor: '0F172A',
            labelColor: '4338CA',
          },
        ];

        kpiCards.forEach((card, idx) => {
          const cx = 7.42 + idx * 1.44;
          slide.addShape(pptx.ShapeType.roundRect, {
            x: cx,
            y: 0.15,
            w: 1.37,
            h: 0.72,
            rectRadius: 0.12,
            fill: { color: 'FFFFFF' },
            line: { color: 'E2E8F0', width: 0.6 },
          });
          slide.addText(card.label, {
            x: cx + 0.08,
            y: 0.2,
            w: 1.21,
            h: 0.22,
            fontFace: FONT_NAME,
            fontSize: 8.5,
            bold: true,
            color: card.labelColor,
            margin: 0,
          });
          slide.addText(card.value, {
            x: cx + 0.08,
            y: 0.44,
            w: 1.21,
            h: 0.36,
            fontFace: FONT_NAME,
            fontSize: 13.5,
            bold: true,
            color: card.valColor,
            margin: 0,
          });
        });
      };

      const drawFooterSection = (slide: PptxGenJS.Slide, yPos: number) => {
        const footerH = 1.54;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: MARGIN_X,
          y: yPos,
          w: TABLE_W,
          h: footerH,
          rectRadius: 0.08,
          fill: { color: 'F8FAFC' },
          line: { color: 'CBD5E1', width: 0.8 },
        });

        // 1. ĐÁNH GIÁ CHUNG
        slide.addShape(pptx.ShapeType.roundRect, {
          x: MARGIN_X + 0.14,
          y: yPos + 0.1,
          w: 1.75,
          h: 0.25,
          rectRadius: 0.12,
          fill: { color: '083576' },
          line: { color: '083576' },
        });
        slide.addText('ĐÁNH GIÁ CHUNG', {
          x: MARGIN_X + 0.16,
          y: yPos + 0.1,
          w: 1.71,
          h: 0.25,
          fontFace: FONT_NAME,
          fontSize: 8.5,
          bold: true,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
        slide.addText(displayedGeneralAssessment, {
          x: MARGIN_X + 0.14,
          y: yPos + 0.4,
          w: 4.2,
          h: footerH - 0.45,
          fontFace: FONT_NAME,
          fontSize: 7.8,
          color: '1E293B',
          valign: 'top',
          margin: 0,
        });

        // Divider line 1
        slide.addShape(pptx.ShapeType.rect, {
          x: MARGIN_X + 4.4,
          y: yPos + 0.14,
          w: 0.015,
          h: footerH - 0.28,
          fill: { color: 'CBD5E1' },
          line: { color: 'CBD5E1' },
        });

        // 2. TRỌNG TÂM NGÀY TỚI
        slide.addShape(pptx.ShapeType.roundRect, {
          x: MARGIN_X + 4.54,
          y: yPos + 0.11,
          w: 1.95,
          h: 0.26,
          rectRadius: 0.12,
          fill: { color: '0B4EA2' },
          line: { color: '0B4EA2' },
        });
        slide.addText('TRỌNG TÂM NGÀY TỚI', {
          x: MARGIN_X + 4.56,
          y: yPos + 0.11,
          w: 1.91,
          h: 0.26,
          fontFace: FONT_NAME,
          fontSize: 8.5,
          bold: true,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
        slide.addText(displayedNextDayFocus, {
          x: MARGIN_X + 4.54,
          y: yPos + 0.42,
          w: 4.95,
          h: footerH - 0.48,
          fontFace: FONT_NAME,
          fontSize: 8.3,
          color: '1E293B',
          valign: 'top',
          margin: 0,
        });

        // 3. GHI CHÚ MỨC ĐỘ ẢNH HƯỞNG
        const legendX = MARGIN_X + 9.6;
        const legendW = TABLE_W - 9.72;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: legendX,
          y: yPos + 0.1,
          w: legendW,
          h: footerH - 0.2,
          rectRadius: 0.08,
          fill: { color: 'FFFFFF' },
          line: { color: 'CBD5E1', width: 0.7 },
        });
        slide.addText('Ghi chú mức độ ảnh hưởng:', {
          x: legendX + 0.12,
          y: yPos + 0.15,
          w: legendW - 0.24,
          h: 0.22,
          fontFace: FONT_NAME,
          fontSize: 8.4,
          bold: true,
          color: '0F172A',
          margin: 0,
        });

        const legendItems = [
          { tag: 'Cao', bg: 'FECACA', fg: '991B1B', desc: 'Ảnh hưởng trực tiếp tiến độ LSX', yOff: 0.41 },
          { tag: 'Trung bình', bg: 'FDE68A', fg: '78350F', desc: 'Có nguy cơ chậm tiến độ', yOff: 0.71 },
          { tag: 'Thấp', bg: 'A7F3D0', fg: '064E3B', desc: 'Ảnh hưởng không đáng kể', yOff: 1.01 },
        ];
        legendItems.forEach((lg) => {
          slide.addShape(pptx.ShapeType.roundRect, {
            x: legendX + 0.12,
            y: yPos + lg.yOff,
            w: 0.78,
            h: 0.24,
            rectRadius: 0.06,
            fill: { color: lg.bg },
            line: { color: lg.bg },
          });
          slide.addText(lg.tag, {
            x: legendX + 0.12,
            y: yPos + lg.yOff,
            w: 0.78,
            h: 0.24,
            fontFace: FONT_NAME,
            fontSize: 7.4,
            bold: true,
            color: lg.fg,
            align: 'center',
            valign: 'middle',
            margin: 0,
          });
          slide.addText(lg.desc, {
            x: legendX + 0.96,
            y: yPos + lg.yOff,
            w: legendW - 1.06,
            h: 0.24,
            fontFace: FONT_NAME,
            fontSize: 7.6,
            bold: lg.tag === 'Cao',
            color: '334155',
            valign: 'middle',
            margin: 0,
          });
        });
      };

      const hasFooterSlideExtra = (() => {
        if (chunks.length === 0) return false;
        const last = chunks[chunks.length - 1];
        const lastDataH =
          last.length === 0 ? 0.5 : last.reduce((sum, r) => sum + r.estH, 0);
        return HEADER_Y + HEADER_H_1 + HEADER_H_2 + lastDataH + 0.15 + 1.54 > 7.36;
      })();
      const totalSlides = chunks.length + (hasFooterSlideExtra ? 1 : 0);

      chunks.forEach((chunk, idx) => {
        const slide = pptx.addSlide();
        slide.background = { color: 'FFFFFF' };
        drawHeaderBanner(slide, idx, totalSlides);

        const tblBorder = { pt: 0.6, color: 'CBD5E1' };

        const headerRow1: PptxGenJS.TableCell[] = [
          {
            text: 'TT',
            options: {
              rowspan: 2,
              fill: { color: '083576' },
              color: 'FFFFFF',
              bold: true,
              fontSize: 8.5,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'Ngày\nsản xuất',
            options: {
              rowspan: 2,
              fill: { color: '083576' },
              color: 'FFFFFF',
              bold: true,
              fontSize: 8.5,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'KẾ HOẠCH SẢN XUẤT',
            options: {
              colspan: 3,
              fill: { color: 'CFE2F3' },
              color: '083576',
              bold: true,
              fontSize: 8.8,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'KẾT QUẢ THỰC HIỆN',
            options: {
              colspan: 4,
              fill: { color: 'D9EAD3' },
              color: '0F5132',
              bold: true,
              fontSize: 8.8,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'VẬT TƯ',
            options: {
              colspan: 1,
              fill: { color: 'FFF2CC' },
              color: '664D03',
              bold: true,
              fontSize: 8.8,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'VẤN ĐỀ / RỦI RO',
            options: {
              colspan: 2,
              fill: { color: 'FCE5CD' },
              color: '7C2D12',
              bold: true,
              fontSize: 8.8,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
          {
            text: 'PHƯƠNG ÁN ĐIỀU HÀNH',
            options: {
              colspan: 3,
              fill: { color: 'E9D8FD' },
              color: '3B0764',
              bold: true,
              fontSize: 8.8,
              align: 'center',
              valign: 'middle',
              fontFace: FONT_NAME,
              border: tblBorder,
              margin: CELL_PAD,
            },
          },
        ];

        const subHeaders: { title: string; bg: string }[] = [
          { title: 'Mã sản phẩm', bg: 'E8F1FA' },
          { title: 'SL kế hoạch\n(SP)', bg: 'E8F1FA' },
          { title: 'NSLĐ KH\n(%)', bg: 'E8F1FA' },
          { title: 'SL thực tế\n(SP)', bg: 'EDF6EA' },
          { title: 'Chênh lệch\n(SP)', bg: 'EDF6EA' },
          { title: 'Tỷ lệ HT\n(%)', bg: 'EDF6EA' },
          { title: 'NSLĐ TH\n(%)', bg: 'EDF6EA' },
          { title: 'Tình trạng\nvật tư', bg: 'FFF9E6' },
          { title: 'Vấn đề / Rủi ro', bg: 'FEF2E4' },
          { title: 'Mức độ\nảnh hưởng', bg: 'FEF2E4' },
          { title: 'Phương án xử lý', bg: 'F3EBFD' },
          { title: 'Người\nphụ trách', bg: 'F3EBFD' },
          { title: 'Thời hạn\nhoàn thành', bg: 'F3EBFD' },
        ];

        const headerRow2: PptxGenJS.TableCell[] = subHeaders.map((sh) => ({
          text: sh.title,
          options: {
            fill: { color: sh.bg },
            color: '0F172A',
            bold: true,
            fontSize: 7.6,
            align: 'center',
            valign: 'middle',
            fontFace: FONT_NAME,
            border: tblBorder,
            margin: [2, 2, 2, 2],
          },
        }));

        const dataRows: PptxGenJS.TableRow[] =
          chunk.length === 0
            ? [
                [
                  {
                    text: 'Chưa có dữ liệu sản xuất trong khoảng ngày đang chọn.',
                    options: {
                      colspan: 15,
                      align: 'center',
                      valign: 'middle',
                      fontSize: 10,
                      color: '64748B',
                      fontFace: FONT_NAME,
                      border: tblBorder,
                      margin: CELL_PAD,
                    },
                  },
                ],
              ]
            : chunk.map((item) => {
                const { row, tt, displayDate, showDayCell, daySpanOnSlide } = item;
                const rowCells: PptxGenJS.TableCell[] = [];

                if (showDayCell) {
                  rowCells.push({
                    text: String(tt),
                    options: {
                      rowspan: daySpanOnSlide,
                      align: 'center',
                      valign: 'middle',
                      bold: true,
                      fontSize: 8.5,
                      color: '0F172A',
                      fill: { color: 'FFFFFF' },
                      fontFace: FONT_NAME,
                      border: tblBorder,
                      margin: CELL_PAD,
                    },
                  });
                  rowCells.push({
                    text: displayDate,
                    options: {
                      rowspan: daySpanOnSlide,
                      align: 'center',
                      valign: 'middle',
                      bold: true,
                      fontSize: 8.1,
                      color: '0F172A',
                      fill: { color: 'FFFFFF' },
                      fontFace: FONT_NAME,
                      border: tblBorder,
                      margin: CELL_PAD,
                    },
                  });
                }

                const diffColor =
                  row.diffQty < 0 ? 'DC2626' : row.diffQty > 0 ? '047857' : '0F172A';
                const diffStr =
                  row.diffQty > 0
                    ? `+${formatViNum(row.diffQty, 0)}`
                    : formatViNum(row.diffQty, 0);

                const pctBg =
                  row.planQty <= 0 && row.completionRate <= 0
                    ? 'F8FAFC'
                    : row.completionRate >= 100
                    ? 'D1FAE5'
                    : row.completionRate >= 95
                    ? 'FEF3C7'
                    : 'FECDD3';
                const pctColor =
                  row.planQty <= 0 && row.completionRate <= 0
                    ? '64748B'
                    : row.completionRate >= 100
                    ? '065F46'
                    : row.completionRate >= 95
                    ? '92400E'
                    : '9F1239';

                const nsldColor =
                  row.actualNsld >= row.planNsld
                    ? '047857'
                    : row.actualNsld > 0
                    ? 'B45309'
                    : '64748B';

                const impactBg =
                  row.impactLevel === 'HIGH'
                    ? 'FECACA'
                    : row.impactLevel === 'MEDIUM'
                    ? 'FDE68A'
                    : row.impactLevel === 'LOW'
                    ? 'A7F3D0'
                    : 'FFFFFF';
                const impactColor =
                  row.impactLevel === 'HIGH'
                    ? '991B1B'
                    : row.impactLevel === 'MEDIUM'
                    ? '78350F'
                    : row.impactLevel === 'LOW'
                    ? '064E3B'
                    : '94A3B8';

                const cellStyle = (
                  opts: Partial<PptxGenJS.TableCellProps> = {}
                ): PptxGenJS.TableCellProps => ({
                  fontFace: FONT_NAME,
                  fontSize: 8.0,
                  valign: 'middle',
                  align: 'center',
                  color: '0F172A',
                  fill: { color: 'FFFFFF' },
                  border: tblBorder,
                  margin: CELL_PAD,
                  ...opts,
                });

                rowCells.push(
                  {
                    text: row.productCode,
                    options: cellStyle({ bold: true, fontSize: 7.9, margin: [2.5, 2.5, 2.5, 2.5] }),
                  },
                  { text: formatViNum(row.planQty, 0), options: cellStyle({ bold: true }) },
                  { text: `${formatViNum(row.planNsld, 0)}%`, options: cellStyle({ bold: true }) },
                  { text: formatViNum(row.actualQty, 0), options: cellStyle({ bold: true }) },
                  { text: diffStr, options: cellStyle({ bold: true, color: diffColor }) },
                  {
                    text: `${formatViNum(row.completionRate, 1)}%`,
                    options: cellStyle({ bold: true, color: pctColor, fill: { color: pctBg } }),
                  },
                  {
                    text: `${formatViNum(row.actualNsld, 0)}%`,
                    options: cellStyle({ bold: true, color: nsldColor }),
                  },
                  {
                    text: row.materialStatus || '',
                    options: cellStyle({
                      align: (row.materialStatus || '').length > 16 ? 'left' : 'center',
                      fontSize: 7.8,
                    }),
                  },
                  {
                    text: row.issueNote || '',
                    options: cellStyle({ align: 'left', fontSize: 7.6, margin: [2.5, 3.5, 2.5, 3.5] }),
                  },
                  {
                    text: impactLabel(row.impactLevel),
                    options: cellStyle({
                      bold: row.impactLevel !== 'NONE',
                      color: impactColor,
                      fill: { color: impactBg },
                      fontSize: 7.8,
                    }),
                  },
                  {
                    text: row.actionPlan || '',
                    options: cellStyle({ align: 'left', fontSize: 7.6, margin: [2.5, 3.5, 2.5, 3.5] }),
                  },
                  {
                    text: row.owner || '',
                    options: cellStyle({ align: 'center', bold: Boolean(row.owner), fontSize: 7.8 }),
                  },
                  {
                    text: row.deadline || '',
                    options: cellStyle({ align: 'center', fontSize: 7.8 }),
                  }
                );

                return rowCells;
              });

        const rowHeights = [
          HEADER_H_1,
          HEADER_H_2,
          ...(chunk.length === 0 ? [0.5] : chunk.map((it) => it.estH)),
        ];

        slide.addTable([headerRow1, headerRow2, ...dataRows], {
          x: MARGIN_X,
          y: HEADER_Y,
          w: TABLE_W,
          colW: colWidths,
          rowH: rowHeights,
          autoPage: false,
        });

        const isLastSlide = idx === chunks.length - 1;
        if (isLastSlide) {
          const tableBottomY = HEADER_Y + rowHeights.reduce((s, h) => s + h, 0);
          if (!hasFooterSlideExtra) {
            drawFooterSection(slide, Math.min(5.78, Math.max(tableBottomY + 0.14, 5.7)));
          } else {
            const footerSlide = pptx.addSlide();
            footerSlide.background = { color: 'FFFFFF' };
            drawHeaderBanner(footerSlide, idx + 1, totalSlides);
            drawFooterSection(footerSlide, 1.32);
          }
        }
      });

      await pptx.writeFile({ fileName: `Bao_cao_giao_ban_${fromDate}_den_${toDate}.pptx` });
      showToastSuccess?.('Đã xuất file PowerPoint (.pptx) Báo cáo Giao ban ngày để trình chiếu!');
    } catch (err) {
      console.error('Export PowerPoint failed:', err);
    } finally {
      setIsExportingPptx(false);
    }
  };

  const renderImpactBadgeStyle = (lv: ImpactLevel) => {
    if (lv === 'HIGH') return 'bg-rose-200/90 text-rose-800 font-black';
    if (lv === 'MEDIUM') return 'bg-amber-200/85 text-amber-900 font-black';
    if (lv === 'LOW') return 'bg-emerald-200/85 text-emerald-900 font-black';
    return 'bg-slate-50 text-slate-400 font-medium';
  };

  const renderImpactLabel = (lv: ImpactLevel) =>
    lv === 'HIGH' ? 'Cao' : lv === 'MEDIUM' ? 'Trung bình' : lv === 'LOW' ? 'Thấp' : '—';

  const renderCompletionStyle = (pct: number, planQty: number) => {
    if (planQty <= 0 && pct <= 0) return 'bg-slate-50 text-slate-500';
    if (pct >= 100) return 'bg-emerald-100 text-emerald-800 font-black';
    if (pct >= 95) return 'bg-amber-100 text-amber-800 font-black';
    return 'bg-rose-200/85 text-rose-800 font-black';
  };

  return (
    <motion.div
      key="daily-briefing"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.2 }}
      className="daily-briefing-shell space-y-4"
    >
      {/* MAIN CONTAINER */}
      <div className="rounded-xl overflow-hidden border border-slate-300 shadow-xl bg-white">
        {/* TOP EXECUTIVE BRIEFING BANNER */}
        <div
          className="briefing-hero-banner px-5 py-4 text-white border-b-4 border-amber-400"
          style={{
            background: 'linear-gradient(100deg, #062f6b 0%, #0d4ea6 52%, #0a3c85 100%)',
          }}
        >
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* Brand + Title + Tracking Range */}
            <div className="flex items-start gap-4 min-w-0">
              <div className="hidden sm:flex items-center gap-2 pr-4 border-r border-white/25 shrink-0 py-1">
                <Building className="w-7 h-7 text-amber-300" />
                <div className="leading-none">
                  <div className="text-lg font-black tracking-wider text-white">NMBD</div>
                  <div className="text-[10px] font-bold text-sky-200 uppercase">SUNHOUSE</div>
                </div>
              </div>

              <div className="min-w-0 space-y-1.5">
                <h2 className="text-xl md:text-2xl font-black tracking-wide text-white uppercase leading-tight">
                  BÁO CÁO GIAO BAN ĐIỀU HÀNH SẢN XUẤT
                </h2>
                <div className="flex flex-wrap items-center gap-3">
                  {isEditingFactory ? (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="text"
                        value={factoryDraft}
                        onChange={(e) => setFactoryDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            persistStore((p) => ({
                              ...p,
                              factoryLabel: factoryDraft.trim() || 'NHÀ MÁY NMBD',
                            }));
                            setIsEditingFactory(false);
                          } else if (e.key === 'Escape') {
                            setFactoryDraft(store.factoryLabel);
                            setIsEditingFactory(false);
                          }
                        }}
                        className="px-2.5 py-0.5 rounded bg-white text-slate-900 text-xs font-black uppercase"
                        autoFocus
                      />
                      <button
                        type="button"
                        data-tone="solid-dark"
                        onClick={() => {
                          persistStore((p) => ({
                            ...p,
                            factoryLabel: factoryDraft.trim() || 'NHÀ MÁY NMBD',
                          }));
                          setIsEditingFactory(false);
                        }}
                        className="p-1 rounded bg-emerald-400 text-slate-950 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-tone="ghost"
                      onClick={() => {
                        setFactoryDraft(store.factoryLabel);
                        setIsEditingFactory(true);
                      }}
                      title="Nhấp để sửa tiêu đề đơn vị"
                      className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-sky-400/25 border border-sky-200/40 text-xs font-black tracking-wide text-white uppercase hover:bg-sky-400/35 cursor-pointer"
                    >
                      <span>{store.factoryLabel}</span>
                      <Pencil className="w-3 h-3 opacity-75" />
                    </button>
                  )}

                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-100">
                    <Calendar className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>
                      Thời gian theo dõi: {formatShortViDate(fromDate)} – {formatViDate(toDate)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Top Executive KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
              <div className="briefing-kpi-card bg-white text-slate-900 rounded-xl px-3.5 py-2 shadow-md border border-white/80 min-w-[125px]">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  <ClipboardCheck className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                  <span>Tổng KH</span>
                </div>
                <div className="text-lg font-black text-slate-950 font-mono tabular-nums mt-0.5">
                  {formatViNum(summaryKpis.totalPlan, 0)}{' '}
                  <span className="text-xs font-bold text-slate-600">SP</span>
                </div>
              </div>

              <div className="briefing-kpi-card bg-white text-slate-900 rounded-xl px-3.5 py-2 shadow-md border border-white/80 min-w-[125px]">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Tổng TH</span>
                </div>
                <div className="text-lg font-black text-slate-950 font-mono tabular-nums mt-0.5">
                  {formatViNum(summaryKpis.totalActual, 0)}{' '}
                  <span className="text-xs font-bold text-slate-600">SP</span>
                </div>
              </div>

              <div className="briefing-kpi-card bg-white text-slate-900 rounded-xl px-3.5 py-2 shadow-md border border-white/80 min-w-[120px]">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  <TrendingUp className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <span>Tỷ lệ HT</span>
                </div>
                <div
                  className={`text-lg font-black font-mono tabular-nums mt-0.5 ${
                    summaryKpis.completionPct >= 100
                      ? 'text-emerald-700'
                      : summaryKpis.completionPct >= 95
                      ? 'text-amber-700'
                      : 'text-rose-700'
                  }`}
                >
                  {formatViNum(summaryKpis.completionPct, 1)}%
                </div>
              </div>

              <div
                onClick={() => {
                  if (!isEditingTopNsld) {
                    setTopNsldDraft(String(summaryKpis.avgActualNsld));
                    setIsEditingTopNsld(true);
                  }
                }}
                title="Tự động tính bình quân NSLĐ thực tế (nhấp để tùy chỉnh thủ công)"
                className="briefing-kpi-card bg-white text-slate-900 rounded-xl px-3.5 py-2 shadow-md border border-white/80 min-w-[120px] cursor-pointer hover:ring-2 hover:ring-amber-300"
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Settings className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    <span>NSLĐ TH</span>
                  </span>
                  {currentFooter.actualNsldOverride !== undefined && (
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
                  )}
                </div>
                {isEditingTopNsld ? (
                  <input
                    type="number"
                    step="0.1"
                    value={topNsldDraft}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setTopNsldDraft(e.target.value)}
                    onBlur={() => {
                      const trimmed = topNsldDraft.trim();
                      persistStore((p) => {
                        const prevF = p.footerByScope[scopeKey] || {};
                        const nextF = { ...prevF };
                        if (trimmed === '') delete nextF.actualNsldOverride;
                        else {
                          const n = Number(trimmed.replace(',', '.'));
                          if (!Number.isNaN(n) && n >= 0) nextF.actualNsldOverride = n;
                        }
                        return { ...p, footerByScope: { ...p.footerByScope, [scopeKey]: nextF } };
                      });
                      setIsEditingTopNsld(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                      else if (e.key === 'Escape') setIsEditingTopNsld(false);
                    }}
                    autoFocus
                    className="w-20 mt-0.5 px-1.5 py-0.5 text-sm font-black font-mono rounded border border-indigo-500 text-slate-900"
                  />
                ) : (
                  <div className="text-lg font-black text-slate-950 font-mono tabular-nums mt-0.5">
                    {formatViNum(summaryKpis.avgActualNsld, 1)}%
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* FILTER & WORKFLOW TOOLBAR */}
        <div className="briefing-toolbar bg-slate-100 border-b border-slate-300 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Date Range + Presets + Division Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1 shadow-2xs">
              <span className="text-xs font-bold text-slate-600">Từ:</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label="Từ ngày"
                className="text-xs font-bold text-slate-900 bg-transparent outline-none cursor-pointer"
              />
              <span className="text-xs font-bold text-slate-500">→ Đến:</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                aria-label="Đến ngày"
                className="text-xs font-bold text-slate-900 bg-transparent outline-none cursor-pointer"
              />
            </div>

            <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg p-0.5 gap-0.5">
              <button
                type="button"
                onClick={handleSelectToday}
                className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  fromDate === formDate && toDate === formDate
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Hôm nay
              </button>
              <button
                type="button"
                onClick={handleSelectLast4Days}
                className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  fromDate === shiftDateStr(formDate, -3) && toDate === formDate
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                4 ngày gần nhất
              </button>
              <button
                type="button"
                onClick={handleSelectCurrentWeek}
                className="px-2.5 py-1 rounded-md text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer transition"
              >
                Tuần W{selectedReportWeek}
              </button>
            </div>

            {/* Division Switcher */}
            <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg p-0.5 gap-0.5">
              <button
                type="button"
                onClick={() => setDivision('ALL')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  division === 'ALL' ? 'bg-[#083576] text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Building className="w-3.5 h-3.5" />
                <span>Tất cả</span>
              </button>
              <button
                type="button"
                onClick={() => setDivision('MLN')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  division === 'MLN' ? 'bg-cyan-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Droplet className="w-3.5 h-3.5" />
                <span>DCRO</span>
              </button>
              <button
                type="button"
                onClick={() => setDivision('BG')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  division === 'BG' ? 'bg-orange-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>DCBG</span>
              </button>
              <button
                type="button"
                onClick={() => setDivision('RMA')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition ${
                  division === 'RMA' ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>DCRMA</span>
              </button>
            </div>
          </div>

          {/* Right: Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsQuickEditMode((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold border transition cursor-pointer ${
                isQuickEditMode
                  ? 'bg-indigo-700 text-white border-indigo-800 shadow-sm'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-indigo-50'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isQuickEditMode ? 'Đang bật nhập trực tiếp' : 'Nhập nhanh toàn bảng'}</span>
            </button>

            <button
              type="button"
              onClick={handleFillMaterialEnough}
              title="Điền nhanh chữ 'Đủ' vào các ô Tình trạng vật tư còn trống"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-bold transition cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
              <span>Điền Vật tư "Đủ"</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setNewRowDate(toDate || formDate);
                setNewRowPlanNsld(String(summaryKpis.meanPlanNsld || 120));
                setIsAddModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold transition cursor-pointer shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm dòng mã SP</span>
            </button>

            <button
              type="button"
              onClick={handleResetRangeToAuto}
              title="Khôi phục số liệu KHSX & Kết quả thực hiện từ Nhật ký ca & KHSX Tháng"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-bold transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Đồng bộ lại Auto</span>
            </button>

            <button
              type="button"
              onClick={handleExportPowerPoint}
              disabled={isExportingPptx}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#c2410c] hover:bg-[#ea580c] disabled:opacity-60 text-white text-xs font-extrabold transition cursor-pointer shadow-2xs"
            >
              <Presentation className="w-3.5 h-3.5" />
              <span>{isExportingPptx ? 'Đang xuất Slide...' : 'Xuất PowerPoint'}</span>
            </button>
          </div>
        </div>

        {/* BRIEFING DATA TABLE */}
        <div className="overflow-x-auto bg-white">
          <table className="briefing-table w-full border-collapse text-xs text-slate-900">
            <thead>
              {/* Row 1: Grouped Pillar Banners */}
              <tr className="border-b border-slate-300">
                <th
                  rowSpan={2}
                  className="bg-[#083576] text-white font-black text-center px-2 py-2.5 border-r border-white/25 min-w-[44px]"
                >
                  TT
                </th>
                <th
                  rowSpan={2}
                  className="bg-[#083576] text-white font-black text-center px-3 py-2.5 border-r border-slate-300 min-w-[106px]"
                >
                  Ngày sản xuất
                </th>
                <th
                  colSpan={3}
                  className="bg-[#cfe2f3] text-[#083576] font-black text-center px-3 py-2 border-r border-slate-300 uppercase tracking-wide"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Target className="w-4 h-4 text-blue-700" />
                    <span>KẾ HOẠCH SẢN XUẤT</span>
                  </span>
                </th>
                <th
                  colSpan={4}
                  className="bg-[#d9ead3] text-[#0f5132] font-black text-center px-3 py-2 border-r border-slate-300 uppercase tracking-wide"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-emerald-700" />
                    <span>KẾT QUẢ THỰC HIỆN</span>
                  </span>
                </th>
                <th
                  colSpan={1}
                  className="bg-[#fff2cc] text-[#664d03] font-black text-center px-3 py-2 border-r border-slate-300 uppercase tracking-wide"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-amber-700" />
                    <span>VẬT TƯ</span>
                  </span>
                </th>
                <th
                  colSpan={2}
                  className="bg-[#fce5cd] text-[#7c2d12] font-black text-center px-3 py-2 border-r border-slate-300 uppercase tracking-wide"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-orange-700" />
                    <span>VẤN ĐỀ / RỦI RO</span>
                  </span>
                </th>
                <th
                  colSpan={isQuickEditMode ? 4 : 3}
                  className="bg-[#e9d8fd] text-[#3b0764] font-black text-center px-3 py-2 uppercase tracking-wide"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Network className="w-4 h-4 text-purple-800" />
                    <span>PHƯƠNG ÁN ĐIỀU HÀNH</span>
                  </span>
                </th>
              </tr>

              {/* Row 2: Individual Sub-Column Headers */}
              <tr className="border-b-2 border-slate-400 text-[11px] font-black text-slate-900">
                <th className="bg-[#e8f1fa] px-2.5 py-2 border-r border-slate-300 text-center min-w-[122px] whitespace-nowrap">
                  Mã sản phẩm
                </th>
                <th className="bg-[#e8f1fa] px-2 py-2 border-r border-slate-300 text-center min-w-[84px]">
                  SL kế hoạch (SP)
                </th>
                <th className="bg-[#e8f1fa] px-2 py-2 border-r border-slate-300 text-center min-w-[76px]">
                  NSLĐ KH (%)
                </th>

                <th className="bg-[#edf6ea] px-2 py-2 border-r border-slate-300 text-center min-w-[84px]">
                  SL thực tế (SP)
                </th>
                <th className="bg-[#edf6ea] px-2 py-2 border-r border-slate-300 text-center min-w-[76px]">
                  Chênh lệch (SP)
                </th>
                <th className="bg-[#edf6ea] px-2 py-2 border-r border-slate-300 text-center min-w-[82px]">
                  Tỷ lệ HT (%)
                </th>
                <th className="bg-[#edf6ea] px-2 py-2 border-r border-slate-300 text-center min-w-[76px]">
                  NSLĐ TH (%)
                </th>

                <th className="bg-[#fff9e6] px-2.5 py-2 border-r border-slate-300 text-center min-w-[120px]">
                  Tình trạng vật tư
                </th>

                <th className="bg-[#fef2e4] px-2.5 py-2 border-r border-slate-300 text-center min-w-[175px]">
                  Vấn đề / Rủi ro
                </th>
                <th className="bg-[#fef2e4] px-2 py-2 border-r border-slate-300 text-center min-w-[96px]">
                  Mức độ ảnh hưởng
                </th>

                <th className="bg-[#f3ebfd] px-2.5 py-2 border-r border-slate-300 text-center min-w-[210px]">
                  Phương án xử lý
                </th>
                <th className="bg-[#f3ebfd] px-2 py-2 border-r border-slate-300 text-center min-w-[92px]">
                  Người phụ trách
                </th>
                <th className="bg-[#f3ebfd] px-2 py-2 border-r border-slate-300 text-center min-w-[102px]">
                  Thời hạn hoàn thành
                </th>
                {isQuickEditMode && (
                  <th className="bg-[#f3ebfd] px-2 py-2 text-center min-w-[46px]">Xóa</th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-300">
              {dayGroups.length === 0 ? (
                <tr>
                  <td
                    colSpan={isQuickEditMode ? 16 : 15}
                    className="px-6 py-10 text-center text-slate-500 text-sm font-semibold"
                  >
                    Chưa có KHSX hoặc Nhật ký ca trong khoảng ngày{' '}
                    <span className="font-bold text-slate-800">
                      {formatViDate(fromDate)} – {formatViDate(toDate)}
                    </span>
                    . Bạn có thể chọn khoảng ngày khác hoặc bấm{' '}
                    <button
                      type="button"
                      onClick={() => setIsAddModalOpen(true)}
                      className="text-blue-700 font-bold underline cursor-pointer"
                    >
                      + Thêm dòng mã SP
                    </button>{' '}
                    để nhập dữ liệu thủ công.
                  </td>
                </tr>
              ) : (
                dayGroups.map((grp) =>
                  grp.rows.map((row, rIdx) => {
                    const renderNumCell = (
                      field: 'planQty' | 'planNsld' | 'actualQty' | 'actualNsld',
                      suffix = '',
                      extraClass = 'text-slate-900 font-bold'
                    ) => {
                      const val = row[field];
                      const isOverridden =
                        !row.isCustom &&
                        store.rowOverrides[row.rowKey]?.[field] !== undefined;
                      const isEditing =
                        isQuickEditMode ||
                        (editingCell?.rowKey === row.rowKey && editingCell?.field === field);

                      if (isEditing) {
                        return (
                          <td className="p-1 border-r border-slate-300 bg-indigo-50/40 text-center">
                            <input
                              type="number"
                              step={field === 'planNsld' || field === 'actualNsld' ? '0.1' : '1'}
                              value={
                                editingCell?.rowKey === row.rowKey && editingCell?.field === field
                                  ? cellDraft
                                  : val
                              }
                              onChange={(e) => {
                                if (isQuickEditMode) {
                                  updateRowField(row, field, e.target.value);
                                } else {
                                  setCellDraft(e.target.value);
                                }
                              }}
                              onBlur={() => {
                                if (!isQuickEditMode) commitCellEdit(row, field);
                              }}
                              onKeyDown={(e) => {
                                if (!isQuickEditMode) {
                                  if (e.key === 'Enter') commitCellEdit(row, field);
                                  else if (e.key === 'Escape') setEditingCell(null);
                                }
                              }}
                              autoFocus={!isQuickEditMode}
                              className="w-full px-1.5 py-1 text-center font-mono font-bold tabular-nums text-xs border border-indigo-400 rounded bg-white text-slate-900"
                            />
                          </td>
                        );
                      }

                      return (
                        <td
                          onClick={() => startCellEdit(row, field)}
                          title={
                            isOverridden
                              ? `Đã sửa thủ công (Tự động: ${formatViNum(
                                  row.autoBase[field],
                                  1
                                )}${suffix}). Nhấp để sửa hoặc xóa trống để về gốc.`
                              : `Đồng bộ tự động. Nhấp để chỉnh sửa thủ công.`
                          }
                          className={`relative px-2 py-2.5 border-r border-slate-300 text-center font-mono tabular-nums cursor-pointer hover:bg-sky-50 transition-colors ${extraClass} ${
                            isOverridden ? 'ring-1 ring-inset ring-indigo-300 bg-indigo-50/30' : ''
                          }`}
                        >
                          {isOverridden && (
                            <span
                              className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-indigo-600"
                              aria-hidden="true"
                            />
                          )}
                          {formatViNum(val, suffix === '%' ? 1 : 0)}
                          {suffix}
                        </td>
                      );
                    };

                    const renderTextCell = (
                      field: 'productCode' | 'materialStatus' | 'issueNote' | 'actionPlan' | 'owner' | 'deadline',
                      placeholder: string,
                      multiline = false,
                      alignClass = 'text-left'
                    ) => {
                      const val = row[field];
                      const isEditing =
                        isQuickEditMode ||
                        (editingCell?.rowKey === row.rowKey && editingCell?.field === field);

                      if (isEditing) {
                        return (
                          <td className="p-1 border-r border-slate-300 bg-amber-50/20 align-middle">
                            {multiline ? (
                              <textarea
                                rows={2}
                                value={
                                  editingCell?.rowKey === row.rowKey &&
                                  editingCell?.field === field
                                    ? cellDraft
                                    : val
                                }
                                placeholder={placeholder}
                                onChange={(e) => {
                                  if (isQuickEditMode) {
                                    updateRowField(row, field, e.target.value);
                                  } else {
                                    setCellDraft(e.target.value);
                                  }
                                }}
                                onBlur={() => {
                                  if (!isQuickEditMode) commitCellEdit(row, field);
                                }}
                                onKeyDown={(e) => {
                                  if (!isQuickEditMode && e.key === 'Escape') setEditingCell(null);
                                }}
                                autoFocus={!isQuickEditMode}
                                className="w-full px-2 py-1 text-xs font-semibold text-slate-900 bg-white border border-indigo-400 rounded resize-y leading-snug"
                              />
                            ) : (
                              <input
                                type="text"
                                list={
                                  field === 'owner'
                                    ? 'briefing-owner-suggestions'
                                    : field === 'materialStatus'
                                    ? 'briefing-material-suggestions'
                                    : undefined
                                }
                                value={
                                  editingCell?.rowKey === row.rowKey &&
                                  editingCell?.field === field
                                    ? cellDraft
                                    : val
                                }
                                placeholder={placeholder}
                                onChange={(e) => {
                                  if (isQuickEditMode) {
                                    updateRowField(row, field, e.target.value);
                                  } else {
                                    setCellDraft(e.target.value);
                                  }
                                }}
                                onBlur={() => {
                                  if (!isQuickEditMode) commitCellEdit(row, field);
                                }}
                                onKeyDown={(e) => {
                                  if (!isQuickEditMode) {
                                    if (e.key === 'Enter') commitCellEdit(row, field);
                                    else if (e.key === 'Escape') setEditingCell(null);
                                  }
                                }}
                                autoFocus={!isQuickEditMode}
                                className={`w-full px-2 py-1 text-xs font-semibold text-slate-900 bg-white border border-indigo-400 rounded ${
                                  alignClass === 'text-center' ? 'text-center' : 'text-left'
                                }`}
                              />
                            )}
                          </td>
                        );
                      }

                      return (
                        <td
                          onClick={() => startCellEdit(row, field)}
                          title="Nhấp để nhập hoặc chỉnh sửa"
                          className={`px-2.5 py-2.5 border-r border-slate-300 cursor-pointer hover:bg-slate-50 transition-colors align-middle ${alignClass}`}
                        >
                          {val ? (
                            <span className="whitespace-pre-line text-xs font-semibold text-slate-900 leading-snug">
                              {val}
                            </span>
                          ) : (
                            <span className="text-[11px] italic text-slate-400 select-none">
                              {placeholder}
                            </span>
                          )}
                        </td>
                      );
                    };

                    return (
                      <tr
                        key={row.rowKey}
                        className="hover:bg-slate-50/60 transition-colors"
                      >
                        {rIdx === 0 && (
                          <>
                            <td
                              rowSpan={grp.rows.length}
                              className="px-2 py-2.5 border-r border-slate-300 text-center font-black text-sm text-slate-900 bg-white align-middle"
                            >
                              {grp.tt}
                            </td>
                            <td
                              rowSpan={grp.rows.length}
                              className="px-2.5 py-2.5 border-r border-slate-300 text-center font-black text-xs text-slate-900 bg-white align-middle whitespace-nowrap"
                            >
                              {grp.displayDate}
                            </td>
                          </>
                        )}

                        {/* Mã sản phẩm */}
                        {isQuickEditMode ||
                        (editingCell?.rowKey === row.rowKey &&
                          editingCell?.field === 'productCode') ? (
                          renderTextCell('productCode', 'Mã SP', false, 'text-center')
                        ) : (
                          <td
                            onClick={() => startCellEdit(row, 'productCode')}
                            title={`${row.productName} (${row.group}) — Nhấp để chỉnh mã`}
                            className="px-2.5 py-2.5 border-r border-slate-300 text-center font-black text-slate-900 cursor-pointer hover:bg-sky-50 whitespace-nowrap"
                          >
                            {row.productCode}
                          </td>
                        )}

                        {/* Sản lượng kế hoạch (SP) */}
                        {renderNumCell('planQty', '', 'text-slate-900 font-bold')}

                        {/* NSLĐ kế hoạch (%) */}
                        {renderNumCell('planNsld', '%', 'text-slate-800 font-bold')}

                        {/* Sản lượng thực tế (SP) */}
                        {renderNumCell('actualQty', '', 'text-slate-950 font-black')}

                        {/* Chênh lệch (SP) */}
                        <td
                          className={`px-2 py-2.5 border-r border-slate-300 text-center font-mono font-black tabular-nums ${
                            row.diffQty < 0
                              ? 'text-rose-600'
                              : row.diffQty > 0
                              ? 'text-emerald-700'
                              : 'text-slate-800'
                          }`}
                        >
                          {row.diffQty > 0 ? `+${formatViNum(row.diffQty, 0)}` : formatViNum(row.diffQty, 0)}
                        </td>

                        {/* Tỷ lệ hoàn thành (%) */}
                        <td
                          className={`px-2 py-2.5 border-r border-slate-300 text-center font-mono tabular-nums ${renderCompletionStyle(
                            row.completionRate,
                            row.planQty
                          )}`}
                        >
                          {formatViNum(row.completionRate, 1)}%
                        </td>

                        {/* NSLĐ thực tế (%) */}
                        {renderNumCell(
                          'actualNsld',
                          '%',
                          row.actualNsld >= row.planNsld
                            ? 'text-emerald-700 font-black'
                            : row.actualNsld > 0
                            ? 'text-amber-700 font-black'
                            : 'text-slate-400 font-semibold'
                        )}

                        {/* Tình trạng vật tư (Manual) */}
                        {renderTextCell('materialStatus', 'Nhập vật tư...', false, 'text-center')}

                        {/* Vấn đề / Rủi ro (Manual) */}
                        {renderTextCell('issueNote', 'Nhập vấn đề / rủi ro...', true, 'text-left')}

                        {/* Mức độ ảnh hưởng (Manual dropdown) */}
                        <td
                          className={`p-1.5 border-r border-slate-300 text-center align-middle ${renderImpactBadgeStyle(
                            row.impactLevel
                          )}`}
                        >
                          {isQuickEditMode ||
                          (editingCell?.rowKey === row.rowKey &&
                            editingCell?.field === 'impactLevel') ? (
                            <select
                              value={row.impactLevel}
                              onChange={(e) => {
                                updateRowField(row, 'impactLevel', e.target.value as ImpactLevel);
                                if (!isQuickEditMode) setEditingCell(null);
                              }}
                              onBlur={() => {
                                if (!isQuickEditMode) setEditingCell(null);
                              }}
                              autoFocus={!isQuickEditMode}
                              aria-label="Mức độ ảnh hưởng"
                              className="w-full px-1.5 py-1 rounded text-xs font-bold bg-white text-slate-900 border border-indigo-400 cursor-pointer"
                            >
                              <option value="NONE">—</option>
                              <option value="HIGH">Cao</option>
                              <option value="MEDIUM">Trung bình</option>
                              <option value="LOW">Thấp</option>
                            </select>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCell({ rowKey: row.rowKey, field: 'impactLevel' })
                              }
                              className="w-full py-1 px-2 text-xs font-inherit cursor-pointer rounded hover:opacity-80"
                            >
                              {renderImpactLabel(row.impactLevel)}
                            </button>
                          )}
                        </td>

                        {/* Phương án xử lý (Manual) */}
                        {renderTextCell('actionPlan', 'Nhập phương án xử lý...', true, 'text-left')}

                        {/* Người phụ trách (Manual dropdown with 8 PICs + custom input) */}
                        <td className="p-1.5 border-r border-slate-300 text-center align-middle">
                          {customOwnerRowKey === row.rowKey ? (
                            <input
                              type="text"
                              list="briefing-owner-suggestions"
                              value={cellDraft}
                              placeholder="Nhập tên..."
                              onChange={(e) => setCellDraft(e.target.value)}
                              onBlur={() => {
                                updateRowField(row, 'owner', cellDraft);
                                setCustomOwnerRowKey(null);
                                setEditingCell(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  updateRowField(row, 'owner', cellDraft);
                                  setCustomOwnerRowKey(null);
                                  setEditingCell(null);
                                } else if (e.key === 'Escape') {
                                  setCustomOwnerRowKey(null);
                                  setEditingCell(null);
                                }
                              }}
                              autoFocus
                              className="w-full px-1.5 py-1 text-xs font-semibold text-center bg-white text-slate-900 border border-indigo-400 rounded"
                            />
                          ) : isQuickEditMode ||
                            (editingCell?.rowKey === row.rowKey &&
                              editingCell?.field === 'owner') ? (
                            <select
                              value={row.owner}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '__CUSTOM__') {
                                  setCellDraft(row.owner);
                                  setCustomOwnerRowKey(row.rowKey);
                                } else {
                                  updateRowField(row, 'owner', val);
                                  if (!isQuickEditMode) setEditingCell(null);
                                }
                              }}
                              onBlur={() => {
                                if (!isQuickEditMode && customOwnerRowKey !== row.rowKey) {
                                  setEditingCell(null);
                                }
                              }}
                              autoFocus={!isQuickEditMode}
                              aria-label="Người phụ trách"
                              className="w-full px-1.5 py-1 rounded text-xs font-bold bg-white text-slate-900 border border-indigo-400 cursor-pointer text-center"
                            >
                              <option value="">-- Chọn --</option>
                              {OWNER_OPTIONS.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                              {row.owner &&
                                !(OWNER_OPTIONS as readonly string[]).includes(row.owner) && (
                                  <option value={row.owner}>{row.owner}</option>
                                )}
                              <option value="__CUSTOM__">Khác (nhập tay)...</option>
                            </select>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCell({ rowKey: row.rowKey, field: 'owner' })
                              }
                              title="Nhấp để chọn người phụ trách"
                              className="w-full py-1 px-1.5 text-xs font-semibold cursor-pointer rounded hover:bg-slate-50 text-center"
                            >
                              {row.owner ? (
                                <span className="font-bold text-slate-900">{row.owner}</span>
                              ) : (
                                <span className="text-[11px] italic text-slate-400 select-none">
                                  Chọn phụ trách...
                                </span>
                              )}
                            </button>
                          )}
                        </td>

                        {/* Thời hạn hoàn thành (Manual) */}
                        {renderTextCell('deadline', 'VD: 20:00 - 16/12', false, 'text-center')}

                        {isQuickEditMode && (
                          <td className="px-1.5 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteOrHideRow(row)}
                              title={row.isCustom ? 'Xóa dòng này' : 'Ẩn dòng khỏi báo cáo'}
                              className="p-1.5 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )
              )}
            </tbody>
          </table>
        </div>

        {/* BOTTOM INSIGHTS & LEGEND FOOTER */}
        <div className="bg-slate-50 border-t-2 border-slate-300 px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 1. ĐÁNH GIÁ CHUNG */}
          <div className="lg:col-span-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#083576] text-white text-xs font-black uppercase tracking-wide shadow-2xs">
                <TrendingUp className="w-3.5 h-3.5 text-amber-300" />
                <span>ĐÁNH GIÁ CHUNG</span>
              </div>
              {currentFooter.generalAssessment !== undefined && (
                <button
                  type="button"
                  onClick={() =>
                    persistStore((p) => {
                      const prevF = { ...(p.footerByScope[scopeKey] || {}) };
                      delete prevF.generalAssessment;
                      return { ...p, footerByScope: { ...p.footerByScope, [scopeKey]: prevF } };
                    })
                  }
                  className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                >
                  Dùng đánh giá tự động
                </button>
              )}
            </div>

            {isEditingGeneralNote ? (
              <textarea
                rows={3}
                value={displayedGeneralAssessment}
                onChange={(e) =>
                  persistStore((p) => ({
                    ...p,
                    footerByScope: {
                      ...p.footerByScope,
                      [scopeKey]: {
                        ...(p.footerByScope[scopeKey] || {}),
                        generalAssessment: e.target.value,
                      },
                    },
                  }))
                }
                onBlur={() => setIsEditingGeneralNote(false)}
                autoFocus
                className="w-full p-2.5 rounded-lg border border-blue-400 bg-white text-xs font-semibold text-slate-900 leading-relaxed"
              />
            ) : (
              <div
                onClick={() => setIsEditingGeneralNote(true)}
                title="Nhấp để chỉnh sửa đánh giá chung"
                className="p-2.5 rounded-lg bg-white border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-800 whitespace-pre-line leading-relaxed cursor-pointer min-h-[74px]"
              >
                {displayedGeneralAssessment}
              </div>
            )}
          </div>

          {/* 2. TRỌNG TÂM NGÀY TỚI */}
          <div className="lg:col-span-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#0b4ea2] text-white text-xs font-black uppercase tracking-wide shadow-2xs">
                <Target className="w-3.5 h-3.5 text-amber-300" />
                <span>TRỌNG TÂM NGÀY TỚI</span>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                Nhấp nội dung bên dưới để cập nhật
              </span>
            </div>

            {isEditingFocusNote ? (
              <textarea
                rows={3}
                value={displayedNextDayFocus}
                onChange={(e) =>
                  persistStore((p) => ({
                    ...p,
                    footerByScope: {
                      ...p.footerByScope,
                      [scopeKey]: {
                        ...(p.footerByScope[scopeKey] || {}),
                        nextDayFocus: e.target.value,
                      },
                    },
                  }))
                }
                onBlur={() => setIsEditingFocusNote(false)}
                autoFocus
                className="w-full p-2.5 rounded-lg border border-blue-400 bg-white text-xs font-semibold text-slate-900 leading-relaxed"
              />
            ) : (
              <div
                onClick={() => setIsEditingFocusNote(true)}
                title="Nhấp để chỉnh sửa trọng tâm ngày tới"
                className="p-2.5 rounded-lg bg-white border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-800 whitespace-pre-line leading-relaxed cursor-pointer min-h-[74px]"
              >
                {displayedNextDayFocus}
              </div>
            )}
          </div>

          {/* 3. GHI CHÚ MỨC ĐỘ ẢNH HƯỞNG */}
          <div className="lg:col-span-3 bg-white rounded-xl border border-slate-300 p-3 space-y-1.5 shadow-2xs">
            <div className="text-xs font-black text-slate-900">Ghi chú mức độ ảnh hưởng:</div>
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-block w-14 py-0.5 rounded bg-rose-200 text-rose-800 font-black text-center shrink-0">
                Cao
              </span>
              <span className="font-bold text-slate-800">Ảnh hưởng trực tiếp tiến độ LSX</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-block w-14 py-0.5 rounded bg-amber-200 text-amber-900 font-black text-center shrink-0">
                Trung bình
              </span>
              <span className="font-semibold text-slate-700">Có nguy cơ chậm tiến độ</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-block w-14 py-0.5 rounded bg-emerald-200 text-emerald-900 font-black text-center shrink-0">
                Thấp
              </span>
              <span className="font-semibold text-slate-700">Ảnh hưởng không đáng kể</span>
            </div>
          </div>
        </div>
      </div>

      {/* Datalists for quick manual input suggestions */}
      <datalist id="briefing-owner-suggestions">
        {OWNER_OPTIONS.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="briefing-material-suggestions">
        <option value="Đủ" />
        <option value="Thiếu linh kiện" />
        <option value="Chờ cấp bổ sung" />
      </datalist>

      {/* MODAL: THÊM DÒNG MÃ SẢN PHẨM THỦ CÔNG */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-300 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#083576] text-white flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wide">
                Thêm dòng Báo cáo Giao ban thủ công
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddCustomRow} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Ngày sản xuất</label>
                  <input
                    type="date"
                    required
                    value={newRowDate}
                    onChange={(e) => setNewRowDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Nhóm Line</label>
                  <select
                    value={newRowGroup}
                    onChange={(e) => setNewRowGroup(e.target.value as 'RO' | 'BG' | 'RMA')}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-bold text-slate-900"
                  >
                    <option value="RO">DCRO (RO)</option>
                    <option value="BG">DCBG (Bếp Gas)</option>
                    <option value="RMA">DCRMA (RMA)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Mã sản phẩm</label>
                <input
                  type="text"
                  required
                  list="briefing-product-codes"
                  placeholder="VD: 76222, 8800, 8896..."
                  value={newRowCode}
                  onChange={(e) => setNewRowCode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-bold text-slate-900"
                />
                <datalist id="briefing-product-codes">
                  {products.map((p) => (
                    <option key={p.id} value={p.code || p.name}>
                      {p.name}
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">SL Kế hoạch (SP)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={newRowPlanQty}
                    onChange={(e) => setNewRowPlanQty(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">NSLĐ Kế hoạch (%)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={newRowPlanNsld}
                    onChange={(e) => setNewRowPlanNsld(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">SL Thực tế (SP)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={newRowActualQty}
                    onChange={(e) => setNewRowActualQty(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">NSLĐ Thực tế (%)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    placeholder="0"
                    value={newRowActualNsld}
                    onChange={(e) => setNewRowActualNsld(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 font-bold text-white cursor-pointer"
                >
                  Thêm vào báo cáo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </motion.div>
  );
};
