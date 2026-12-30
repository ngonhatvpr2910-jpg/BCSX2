import { buildReportDays, summarizeReportDays, reportProductivity } from './reportTotals';
import { auditProductionLogsForReport } from './reportDedupe';
import { finiteMetric, readReportConfiguration, restoreReportConfiguration, operationalNsldTarget, reconcileHistoricalSnapshot, type HistoricalConflict } from './reportAccuracy';
import { calculateCurrentWeeklyProgress, getMonthlyWeeklyCutoffs, calculateMonthlyWeeklyBalances, sumMonthlyWeeklyBalances, formatMonthlyWeeklyBalancesForExcel } from './weeklyBalance';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  MonthlyMetric, ProductDefinition, ProductionLine, ProductionLog, ProductGroup, WeeklyAttendance, MonthlyScrapReport, WeeklyScrapReport, WeeklyDclreErrorRate, MonthlyDclreErrorRate, DailyReportRowGas, DailyReportRowAssembly, CombinedDailyReportRow, Worker, AttendanceRecord, WorkerDivision, WorkerType
} from './types';
import {
  INDUSTRIAL_STANDARDS, SUNHOUSE_PRODUCTS, SUNHOUSE_LINES, HISTORICAL_2025, HISTORICAL_2026, CURRENT_STATE_SUMMARY, INITIAL_PRODUCTION_LOGS, WEEKLY_ATTENDANCE, MONTHLY_SCRAP_REPORT, WEEKLY_SCRAP_REPORT, WEEKLY_DCLR_ERROR_RATE, MONTHLY_DCLR_ERROR_RATE, INITIAL_GAS_DAILY_REPORTS, INITIAL_ASSEMBLY_DAILY_REPORTS, INITIAL_WORKERS, INITIAL_ATTENDANCE
} from './data';
import { getFridayToThursdayWeeksForMonth, getStandardYearWeeks, getYearWeeks, getWeeksInMonth, getShiftSlots, EXCEL_STANDARD_SLOTS, formatSlotLabel, getProductModelCode, FormModelItem, isValidHourlySlot, isSameProduct, isCorruptedLogProduct, deduplicateFormModelItems, deduplicateProductDefinitions, cleanModelCode, getCanonicalProductKey, getModelSlotActual, calculateModelTotalActual, areSlotsOverlapping, deduplicateAndSortSlots, parseSlotRange, canonicalizeHourlyActuals, resolveLogEquivalentFactor } from './appUtils';
import {
  buildProductionLogsAggIndex,
  calculateDateActualWithDraft,
  calculatePreviousDaysTotals,
  calculateRowRemaining,
  calculateMonthlyRemaining,
  getDraftItemActualUnits,
  getScopedPlanTotalForMonth,
  getScopedPlanValueForDay,
  getScopedProductKey,
  isSameScopedProduct,
  resolveProductRecord,
  type PrevDaysTotals,
} from './remainingCalc';
import * as storage from './storage';
import { supabase, isSupabaseConfigured } from './supabaseClient';

export const useAppLogic = () => {
  // Trạng thái đồng bộ Supabase Cloud
  const isLoadedRef = useRef(false);
  const syncHistoryRef = useRef<((logs: ProductionLog[]) => void) | null>(null);
  // Nếu đã có dữ liệu cache trong localStorage thì vào app ngay lập tức (0ms), không để người dùng chờ đợi hay giật lag
  const [isInitialLoading, setIsInitialLoading] = useState(isSupabaseConfigured);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'local' | 'error'>(
    isSupabaseConfigured ? 'syncing' : 'local'
  );
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<number | null>(null);
  const [syncMessage, setSyncMessage] = useState<string>(
    isSupabaseConfigured ? 'Đang lấy dữ liệu máy chủ; số liệu tạm thời từ cache' : 'Chế độ Local (Chưa cấu hình Supabase)'
  );

  const [historicalConflicts, setHistoricalConflicts] = useState<HistoricalConflict[]>([]);
  const conflictRef = useRef<HistoricalConflict[]>([]);
  // Khóa chống Echo Loop và chống ghi đè dữ liệu vô hạn lên Supabase
  const lastSavedMetrics2025Ref = useRef<string>('');
  const lastSavedMetrics2026Ref = useRef<string>('');
  const lastSavedTargetsRef = useRef<string>('');
  const lastSavedPlanRef = useRef<string>('');
  const lastSavedGasRef = useRef<string>('');
  const lastSavedAssemblyRef = useRef<string>('');
  const lastSavedMonthlyScrapRef = useRef<string>('');
  const lastSavedWeeklyScrapRef = useRef<string>('');
  const lastSavedWeeklyDclrRef = useRef<string>('');
  const lastSavedMonthlyDclrRef = useRef<string>('');

  // Quản lý dung lượng lưu trữ & tối ưu hóa bộ nhớ tránh nặng app
  const [storageInfo, setStorageInfo] = useState<storage.StorageUsageInfo>(() => storage.getStorageUsage());

  const handleOptimizeStorage = useCallback(() => {
    const result = storage.cleanupAndOptimizeStorage();
    const updated = storage.getStorageUsage();
    setStorageInfo(updated);
    const freedKb = (result.freedBytes / 1024).toFixed(1);
    setFormMessage(`🧹 Đã tối ưu dung lượng bộ nhớ thành công! Giải phóng ${freedKb} KB, dọn dẹp ${result.removedKeys.length} khóa đệm cũ. Ứng dụng đã được tối ưu siêu nhẹ.`);
    setTimeout(() => setFormMessage(''), 4500);
  }, []);

  const [workers, setWorkers] = useState<Worker[]>(() => {
    const saved = localStorage.getItem("sunhouse_workers");
    return saved ? JSON.parse(saved) : INITIAL_WORKERS;
  });
  
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceRecord[]>(() => {
    const saved = localStorage.getItem("sunhouse_attendance_logs");
    return saved ? JSON.parse(saved) : INITIAL_ATTENDANCE;
  });

  useEffect(() => {
    localStorage.setItem("sunhouse_workers", JSON.stringify(workers));
  }, [workers]);

  useEffect(() => {
    localStorage.setItem("sunhouse_attendance_logs", JSON.stringify(attendanceLogs));
  }, [attendanceLogs]);


const [isScrolled, setIsScrolled] = useState(false);
  const [showHeader, setShowHeader] = useState(true);
  const lastScrollY = useRef(0);

  useEffect(() => {
    let ticking = false;
    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentScrollY = window.scrollY;
          const shouldBeScrolled = currentScrollY > 40;
          setIsScrolled((prev) => (prev !== shouldBeScrolled ? shouldBeScrolled : prev));
          setShowHeader(true);
          ticking = false;
        });
        ticking = true;
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const [selectedYear, setSelectedYear] = useState<number>(2026);
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  const [laborViewMode, setLaborViewMode] = useState<"daily" | "weekly" | "monthly" | "yearly">("daily");
  const [filterDivision, setFilterDivision] = useState<ProductGroup | "ALL">("ALL");
  const [activeTab, setActiveTab] = useState<"dashboard" | "logging" | "auto-daily-tracking" | "executive-summary-report" | "daily-briefing" | "monthly-plan" | "products" | "analytics" | "history-data" | "system-data" | "weekly-report" | "personnel" | "imei-tracking">("dashboard");
  const [selectedReportWeek, setSelectedReportWeek] = useState<number>(() => {
    const now = new Date();
    const weeks = getYearWeeks(now.getFullYear());
    const dateStr = now.toISOString().split('T')[0];
    const currentWeek = weeks.find(w => w.days.some(d => d.dateStr === dateStr));
    return currentWeek ? currentWeek.id : 1;
  });
  const [isRevenueVisible, setIsRevenueVisible] = useState(false);
  const [isPasswordInputVisible, setIsPasswordInputVisible] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [revenuePasswordError, setRevenuePasswordError] = useState("");
  const [dashboardSubTab, setDashboardSubTab] = useState<"standard" | "scrap-quality" | "charts">("standard");
  const [scrapQualityMonth, setScrapQualityMonth] = useState<number>(new Date().getMonth() + 1);
  const [chartTimeDimension, setChartTimeDimension] = useState<"daily" | "weekly" | "monthly" | "yearly">("monthly");
  const [historyYear, setHistoryYear] = useState<2025 | 2026>(2026);
  const [focusedField, setFocusedField] = useState<{ month: number; year: number; field: string } | null>(null);
  const [executionFilterType, setExecutionFilterType] = useState<"MONTH" | "WEEK" | "DAY">("MONTH");
  const [executionFilterWeek, setExecutionFilterWeek] = useState<number>(1);
  const [executionFilterDay, setExecutionFilterDay] = useState<number>(() => {
    const today = new Date();
    return today.getDate();
  });

  // State cho Đặt mục tiêu NSLĐ và giả lập dữ liệu lịch sử
  const [monthlyTargets, setMonthlyTargets] = useState<Record<string, number>>(() => {
    const saved = localStorage.getItem("sunhouse_monthly_targets_v2");
    if (saved) return JSON.parse(saved);
    const defaults: Record<string, number> = {};
    for (const y of [2025, 2026]) {
      for (let m = 1; m <= 12; m++) {
        defaults[`${y}-${m}`] = 110;
      }
    }
    return defaults;
  });

  const [selectedTargetMonth, setSelectedTargetMonth] = useState<number>(1);

  const processedMetrics2026Ref = useRef<MonthlyMetric[]>([]);

  const updateHistoryMetric = (year: 2025 | 2026, month: number, field: keyof MonthlyMetric, value: string) => {
    const numericValue = value === "" ? null : Number(value);
    if (value !== "" && Number.isNaN(numericValue)) return;

    const updateMetricsList = (prev: MonthlyMetric[]) => {
      return prev.map(m => {
        if (m.month === month) {
          let baseItem = { ...m };
          // Khi bắt đầu chỉnh sửa thủ công một tháng đang tự động đồng bộ, giữ lại các giá trị hiện tại đang hiển thị ở các cột chưa sửa
          if (year === 2026 && !baseItem.manualOverride) {
            const displayed = processedMetrics2026Ref.current.find(pm => pm.month === month);
            if (displayed) {
              baseItem = {
                ...baseItem,
                actualProducts: displayed.actualProducts ?? baseItem.actualProducts ?? null,
                equivalentProducts: displayed.equivalentProducts ?? baseItem.equivalentProducts ?? null,
                productionMandays: displayed.productionMandays ?? baseItem.productionMandays ?? null,
                laborProductivityPercent: displayed.laborProductivityPercent ?? baseItem.laborProductivityPercent ?? null,
              };
            }
          }

          const updatedItem: MonthlyMetric = {
            ...baseItem,
            [field]: numericValue,
            manualOverride: true,
          };

          // Chỉ tự động tính lại NSLĐ (%) khi người dùng sửa SP Quy đổi hoặc Tổng Công;
          // Nếu người dùng tự nhập NSLĐ (%) trực tiếp thì giữ nguyên giá trị nhập.
          if (field === "equivalentProducts" || field === "productionMandays") {
            const eq = updatedItem.equivalentProducts;
            const mandays = updatedItem.productionMandays;
            if (eq !== null && mandays !== null && mandays > 0) {
              updatedItem.laborProductivityPercent = Number(((eq / mandays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2));
            } else {
              updatedItem.laborProductivityPercent = null;
            }
          }
          return updatedItem;
        }
        return m;
      });
    };

    if (year === 2025) {
      setMetrics2025(prev => updateMetricsList(prev));
    } else {
      setMetrics2026(prev => updateMetricsList(prev));
    }
  };

  const resetManualHistoryMetric = useCallback((year: 2025 | 2026, month: number) => {
    const clearOverride = (prev: MonthlyMetric[]) =>
      prev.map(m => (m.month === month ? { ...m, manualOverride: false } : m));

    if (year === 2025) {
      setMetrics2025(prev => clearOverride(prev));
    } else {
      setMetrics2026(prev => clearOverride(prev));
    }
  }, []);

  const updateMonthlyTarget = (year: number, month: number, targetValue: number) => {
    setMonthlyTargets(prev => ({
      ...prev,
      [`${year}-${month}`]: targetValue
    }));
  };

  const updateScrapMetric = (type: "monthly" | "weekly", identifier: number | string, value: string) => {
    const numericValue = value === "" ? null : Number(value);
    if (filterDivision !== "ALL" || (numericValue !== null && (!Number.isFinite(numericValue) || numericValue < 0))) return;
    if (type === "monthly") {
      setMonthlyScrap(prev => {
        const next = [...prev];
        next[identifier as number] = { ...next[identifier as number], scrapCost: numericValue };
        return next;
      });
    } else {
      setWeeklyScrap(prev => {
        const next = [...prev];
        const idx = next.findIndex(w => w.week === identifier);
        if (idx !== -1) next[idx] = { ...next[idx], scrapCost: numericValue };
        return next;
      });
    }
  };

  const updateDclrErrorMetric = (type: "monthly" | "weekly", identifier: number | string, value: string) => {
    const numericValue = value === "" ? null : Number(value);
    if (filterDivision !== "ALL" || (numericValue !== null && (!Number.isFinite(numericValue) || numericValue < 0))) return;
    if (type === "monthly") {
      setMonthlyDclrError(prev => {
        const next = [...prev];
        next[identifier as number] = { ...next[identifier as number], errorRate: numericValue };
        return next;
      });
    } else {
      setWeeklyDclrError(prev => {
        const next = [...prev];
        const idx = next.findIndex(w => w.week === identifier);
        if (idx !== -1) next[idx] = { ...next[idx], errorRate: numericValue };
        return next;
      });
    }
  };

  // Dữ liệu tháng (sao lưu trong localStorage để cho phép thêm bản ghi thực tế)
  const [metrics2025, setMetrics2025] = useState<MonthlyMetric[]>(() => {
    const saved = localStorage.getItem("sunhouse_metrics_2025_v2");
    return saved ? JSON.parse(saved) : HISTORICAL_2025;
  });

  const [metrics2026, setMetrics2026] = useState<MonthlyMetric[]>(() => {
    const saved = localStorage.getItem("sunhouse_metrics_2026_v2");
    const rawList: MonthlyMetric[] = saved ? JSON.parse(saved) : HISTORICAL_2026;
    return rawList.map((m) => {
      if (m.year === 2026) {
        if (m.month === 1) return { ...m, laborProductivityPercent: 90.14, productionMandays: 1790.86, equivalentProducts: 14577, actualProducts: 12747 };
        if (m.month === 2) return { ...m, laborProductivityPercent: 96.69, productionMandays: 1277.2, equivalentProducts: 11151, actualProducts: 7704 };
        if (m.month === 3) return { ...m, laborProductivityPercent: 93.95, productionMandays: 2770.55, equivalentProducts: 23503, actualProducts: 16609 };
        if (m.month === 4) return { ...m, laborProductivityPercent: 94.41, productionMandays: 2416.591, equivalentProducts: 20601, actualProducts: 15070 };
        if (m.month === 5) return { ...m, laborProductivityPercent: 108.4, productionMandays: 2498.403, equivalentProducts: 24456, actualProducts: 13311 };
        if (m.month === 6) return { ...m, laborProductivityPercent: 131.6, productionMandays: 1848, equivalentProducts: 21962, actualProducts: 13000 };
        if (m.month === 7) return { ...m, laborProductivityPercent: 135.5, actualProducts: 13025, equivalentProducts: 17233, productionMandays: 1408 };
        if (m.month === 8) return { ...m, laborProductivityPercent: 133.6, actualProducts: 12615, equivalentProducts: 19601, productionMandays: 1625 };
        if (m.month === 9) return { ...m, laborProductivityPercent: 130.98, actualProducts: 15456, equivalentProducts: 22667, productionMandays: 1916.46 };
      }
      return m;
    });
  });

  const [monthlyScrap, setMonthlyScrap] = useState<MonthlyScrapReport[]>(() => {
    const saved = localStorage.getItem("sunhouse_monthly_scrap_v2");
    if (saved) return JSON.parse(saved);
    const initial = JSON.parse(JSON.stringify(MONTHLY_SCRAP_REPORT)) as MonthlyScrapReport[];
    initial[0].scrapCost = 7819247;
    initial[1].scrapCost = 7064628;
    initial[2].scrapCost = 28391248;
    initial[3].scrapCost = 17490855;
    initial[4].scrapCost = 10099929;
    initial[5].scrapCost = 5085125;
    return initial;
  });

  const [weeklyScrap, setWeeklyScrap] = useState<WeeklyScrapReport[]>(() => {
    const saved = localStorage.getItem("sunhouse_weekly_scrap_v2");
    let arr = saved ? JSON.parse(saved) : [];
    let full = Array.from({ length: 53 }).map((_, i) => ({ week: "W" + (1 + i), scrapCost: null }));
    arr.forEach(a => {
      const idx = full.findIndex(f => f.week === a.week);
      if (idx !== -1) full[idx].scrapCost = a.scrapCost;
    });
    if (!saved) {
      const d = [1820000, 2150000, 1480000, 3420000, 2900000, 1120000];
      d.forEach((v, i) => {
        const idx = full.findIndex(f => f.week === "W" + (23 + i));
        if (idx !== -1) full[idx].scrapCost = v;
      });
    }
    return full;
  });

  const [weeklyDclrError, setWeeklyDclrError] = useState<WeeklyDclreErrorRate[]>(() => {
    const saved = localStorage.getItem("sunhouse_weekly_dclr_error_v2");
    let arr = saved ? JSON.parse(saved) : [];
    let full = Array.from({ length: 53 }).map((_, i) => ({ week: "W" + (1 + i), errorRate: null }));
    arr.forEach(a => {
      const idx = full.findIndex(f => f.week === a.week);
      if (idx !== -1) full[idx].errorRate = finiteMetric(a.errorRate);
    });
    return full;
  });

  const [monthlyDclrError, setMonthlyDclrError] = useState<MonthlyDclreErrorRate[]>(() => {
    const saved = localStorage.getItem("sunhouse_monthly_dclr_error_v2");
    return saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(MONTHLY_DCLR_ERROR_RATE));
  });

  const [products, setProducts] = useState<ProductDefinition[]>(() => {
    const defaultProducts = SUNHOUSE_PRODUCTS.map(p => ({
      ...p,
      price: (p.price === null || Number.isNaN(Number(p.price))) ? (p.group === "MLN" ? 4500000 : 1800000) : Number(p.price)
    }));

    const saved = localStorage.getItem("sunhouse_products_v2");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const normalized = deduplicateProductDefinitions(
            parsed
              .filter((p: any) => !isCorruptedLogProduct(p))
              .map((p: any) => {
                const isSHA76656 = String(p.name || "").includes("SHA76656") || String(p.code || "").includes("SHA76656") || p.id === "mln-11";
                return {
                  ...p,
                  price: (p.price === null || Number.isNaN(Number(p.price))) ? (p.group === "MLN" ? 4500000 : 1800000) : Number(p.price),
                  factor: isSHA76656 ? 2.40 : ((p.factor === null || Number.isNaN(Number(p.factor))) ? 1 : Number(p.factor))
                };
              })
          );
          if (normalized.length > 0) return normalized;
        }
      } catch (e) {
        // ignore
      }
    }
    return defaultProducts;
  });

  const [monthlyPlan, setMonthlyPlan] = useState<{ [yearMonth: string]: { [productId: string]: { [day: number]: number } } }>(() => {
    const saved = localStorage.getItem("sunhouse_monthly_plan_v2");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Simple heuristic to check if it's the new format
        if (Object.keys(parsed).length > 0 && typeof Object.values(parsed)[0] === 'object' && !Array.isArray(Object.values(parsed)[0])) {
           const firstVal = Object.values(parsed)[0];
           const keys = Object.keys(firstVal);
           if (keys.length > 0 && typeof Object.values(firstVal)[0] === 'object') {
             return parsed;
           }
        }
      } catch (e) {}
    }

    const today = new Date();
    const currentYearMonthStr = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, '0');
    const initial: { [yearMonth: string]: { [productId: string]: { [day: number]: number } } } = {
      [currentYearMonthStr]: {}
    };
    
    // No longer seeding data to avoid user confusion
    return initial;
  });

  const [productionLogs, setProductionLogs] = useState<ProductionLog[]>(() => {
    // Clear legacy storage keys
    localStorage.removeItem("sunhouse_production_logs");
    const saved = localStorage.getItem("sunhouse_production_logs_v2");
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as ProductionLog[];
        return parsed.map(log => {
          let lineName = log.lineName;
          const nameLower = (log.lineName || "").toLowerCase();
          if (nameLower.includes("mln") || nameLower.includes("lắp ráp ro") || nameLower.includes("dcro")) {
            lineName = "DCRO";
          } else if (nameLower.includes("kín ga") || nameLower.includes("bếp gas") || nameLower.includes("lr bg") || nameLower.includes("dcbg")) {
            lineName = "DCBG";
          }
          const cleanHourly = canonicalizeHourlyActuals(log.hourlyActuals);
          const hourlySum = calculateModelTotalActual(cleanHourly);
          const actualUnits = hourlySum > 0 ? hourlySum : (Number(log.actualUnits) || 0);
          const factor = resolveLogEquivalentFactor(log, SUNHOUSE_PRODUCTS);
          const equivalentProducts = finiteMetric(log.equivalentProducts) ?? Math.round(actualUnits * factor);
          return {
            ...log,
            lineName,
            equivalentFactor: factor,
            hourlyActuals: cleanHourly,
            actualUnits,
            equivalentProducts,
          };
        });
      } catch (e) {
        return INITIAL_PRODUCTION_LOGS;
      }
    }
    return INITIAL_PRODUCTION_LOGS;
  });

  // Dữ liệu báo cáo chi tiết Excel cho 2 chuyền (Bếp Gas & Lắp ráp)
  const [gasDailyReports, setGasDailyReports] = useState<DailyReportRowGas[]>(() => {
    const saved = localStorage.getItem("sunhouse_gas_daily_reports_v2");
    return saved ? JSON.parse(saved) : INITIAL_GAS_DAILY_REPORTS;
  });

  const [assemblyDailyReports, setAssemblyDailyReports] = useState<DailyReportRowAssembly[]>(() => {
    const saved = localStorage.getItem("sunhouse_assembly_daily_reports_v2");
    return saved ? JSON.parse(saved) : INITIAL_ASSEMBLY_DAILY_REPORTS;
  });



  const [dailyReportsSubTab, setDailyReportsSubTab] = useState<"combined" | "gas" | "assembly">("combined");
  const [loggingSubTab, setLoggingSubTab] = useState<"records" | "hourly" | "daily">("records");
  const [recordsFilterDate, setRecordsFilterDate] = useState<string>("ALL");
  const [excelMessage, setExcelMessage] = useState<string>("");

  // === TRẠNG THÁI FORM CẬP NHẬT BÁO CÁO HÀNG NGÀY ===
  const [editorLine, setEditorLine] = useState<"gas" | "assembly">("gas");
  const [editorDate, setEditorDate] = useState<string>("12-Jun");
  
  // Các field của Gas Stove
  const [egGasStove, setEgGasStove] = useState<number>(4.0);
  const [egSeasonalGas, setEgSeasonalGas] = useState<number>(3.0);
  const [egRmaGas, setEgRmaGas] = useState<number>(8.0);
  const [egOutputStove, setEgOutputStove] = useState<number>(56);
  const [egOutputRma, setEgOutputRma] = useState<number>(42);
  const [egNhanSuLineGas, setEgNhanSuLineGas] = useState<number>(10);
  const [egNhanSuNghiGas, setEgNhanSuNghiGas] = useState<number>(1);

  // Các field của Assembly line
  const [egAssemblyChinh, setEgAssemblyChinh] = useState<number>(53.0);
  const [egAssemblyThoiVu, setEgAssemblyThoiVu] = useState<number>(16.0);
  const [egAssemblyOutputLine, setEgAssemblyOutputLine] = useState<number>(572);
  const [egAssemblyKhsx, setEgAssemblyKhsx] = useState<number>(738);
  const [egAssemblyNhanSuDiLam, setEgAssemblyNhanSuDiLam] = useState<number>(54);
  const [egAssemblyNhanSuNghi, setEgAssemblyNhanSuNghi] = useState<number>(3);

  // === TRẠNG THÁI CẤU HÌNH SẢN PHẨM ===
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [prodFormName, setProdFormName] = useState<string>("");
  const [prodFormCode, setProdFormCode] = useState<string>("");
  const [prodFormGroup, setProdFormGroup] = useState<ProductGroup>("MLN");
  const [prodFormFactor, setProdFormFactor] = useState<number>(1.0);
  const [prodFormPrice, setProdFormPrice] = useState<number>(2000000);
  const [prodFormDescription, setProdFormDescription] = useState<string>("");
  const [prodFormMessage, setProdFormMessage] = useState<string>("");

  // States cho Excel upload
  const [excelImportError, setExcelImportError] = useState<string>("");
  const [excelImportSuccess, setExcelImportSuccess] = useState<string>("");
  const [parsedExcelProducts, setParsedExcelProducts] = useState<ProductDefinition[]>([]);

  // Modal lựa chọn xóa KHSX tháng (2 phương án)
  const [deletePlanModal, setDeletePlanModal] = useState<{ isOpen: boolean; prodId: string; code: string } | null>(null);

  // Modal thêm kế hoạch sản xuất tháng từ cấu hình sản phẩm
  const [isAddPlanModalOpen, setIsAddPlanModalOpen] = useState<boolean>(false);
  const [selectedProductToAdd, setSelectedProductToAdd] = useState<string>("");

  // Auto đồng bộ form khi thay đổi Line & Ngày chọn
  useEffect(() => {
    if (editorLine === "gas") {
      const row = gasDailyReports.find((r) => r.date === editorDate);
      if (row) {
        setEgGasStove(Number(row.congGasStove || 0));
        setEgSeasonalGas(Number(row.congSeasonal || 0));
        setEgRmaGas(Number(row.congRma || 0));
        setEgOutputStove(Number(row.outputStove || 0));
        setEgOutputRma(Number(row.outputRma || 0));
        setEgNhanSuLineGas(Number(row.tongNhanSuLine || 0));
        setEgNhanSuNghiGas(Number(row.nhansuNghi || 0));
      }
    } else {
      const row = assemblyDailyReports.find((r) => r.date === editorDate);
      if (row) {
        setEgAssemblyChinh(Number(row.congChinhThuc || 0));
        setEgAssemblyThoiVu(Number(row.congThoiVu || 0));
        setEgAssemblyOutputLine(Number(row.outputLineChinh || 0));
        setEgAssemblyKhsx(Number(row.khsxNgay || 0));
        setEgAssemblyNhanSuDiLam(Number(row.tongNhanSuLineDiLam || 0));
        setEgAssemblyNhanSuNghi(Number(row.tongNhansuNghi || 0));
      }
    }
  }, [editorLine, editorDate, gasDailyReports, assemblyDailyReports]);

  // Trợ lý thông minh AI
  const [aiAnalysis, setAiAnalysis] = useState<string>("");
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string>("");

  // Helpers lấy bản nháp chưa lưu (Draft) từ LocalStorage
  const getInitialActiveDraft = (): storage.FormDraftData | null => {
    try {
      const todayStr = storage.getTodayDateString();
      const raw = localStorage.getItem("sunhouse_last_active_form_draft");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          // Nếu dữ liệu ca chưa ghi nhận thuộc về ngày hôm trước -> tự động xóa bỏ khi qua ngày mới
          if (parsed.date && parsed.date < todayStr) {
            localStorage.removeItem("sunhouse_last_active_form_draft");
            if (parsed.shift) {
              storage.clearFormDraft(parsed.date, parsed.shift);
            }
            return null;
          }
          return parsed;
        }
      }
    } catch (e) {}
    return null;
  };

  const getDraftForDateAndShift = (date: string, shift: string): storage.FormDraftData | null => {
    try {
      const todayStr = storage.getTodayDateString();
      // Nếu ngày được chọn nhỏ hơn ngày hôm nay (dữ liệu ca hôm trước không được ghi nhận), tự động xóa sạch
      if (date < todayStr) {
        storage.clearFormDraft(date, shift);
        return null;
      }

      const key = `sunhouse_draft_${date}_${shift}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.date === date && parsed.shift === shift) {
          if (parsed.date < todayStr) {
            storage.clearFormDraft(date, shift);
            return null;
          }
          return parsed;
        }
      }
      const active = getInitialActiveDraft();
      if (active && active.date === date && active.shift === shift) return active;
    } catch (e) {}
    return null;
  };

  // Điều khiển Form thêm nhật ký mới (Hỗ trợ Nhiều Model & Chia Khung giờ 1h-2h/lần)
  const [formDate, setFormDate] = useState<string>(() => {
    const draft = getInitialActiveDraft();
    if (draft && draft.date) return draft.date;
    const today = new Date();
    // Use local time instead of UTC to avoid timezone issues where it might be one day behind
    return today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, '0') + "-" + String(today.getDate()).padStart(2, '0');
  });
  const [pendingPastDate, setPendingPastDate] = useState<string | null>(null);
  const currentYearMonth = useMemo(() => {
    const parts = formDate.split("-");
    return `${parts[0]}-${parts[1]}`;
  }, [formDate]);

  useEffect(() => {
    if (!formDate) return;
    const parts = formDate.split("-");
    if (parts.length < 3) return;
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (isNaN(year) || isNaN(month) || isNaN(day)) return;

    setExecutionFilterDay(day);

    const weeks = getYearWeeks(year);
    const matchedWeek = weeks.find(w => w.days.some(d => d.monthNum === month && d.dayNum === day));
    if (matchedWeek) {
      setExecutionFilterWeek(matchedWeek.id);
    }
  }, [formDate]);
  const [formLineId, setFormLineId] = useState<string>(SUNHOUSE_LINES[0].id);
  const [formShift, setFormShift] = useState<"Ca HC (08:00 - 17:00)" | "Ca HC (08:00 - 19h)" | "Ca HC (08:00 - 20h00)">(() => {
    const draft = getInitialActiveDraft();
    if (draft && draft.shift) return draft.shift as any;
    return "Ca HC (08:00 - 17:00)";
  });
  const [formSlots, setFormSlots] = useState<string[]>(() => {
    const draft = getInitialActiveDraft();
    if (draft && Array.isArray(draft.slots) && draft.slots.length > 0) {
      const valid = deduplicateAndSortSlots(draft.slots);
      if (valid.length >= 15) return valid;
    }
    return [...EXCEL_STANDARD_SLOTS];
  });
  const formSlotsRef = useRef(formSlots);
  formSlotsRef.current = formSlots;
  const [newSlotInput, setNewSlotInput] = useState<string>("");
  const [scanInput, setScanInput] = useState<string>("");

  // Trạng thái Toast thông báo lỗi Supabase (hiển thị Toast đỏ chứa error.message)
  const [toastError, setToastError] = useState<string | null>(null);
  const showToastError = useCallback((msg: string) => {
    if (!msg) return;
    // Bỏ qua lỗi gián đoạn mạng hoặc timeout tạm thời để tránh làm phiền người dùng khi dữ liệu đã lưu an toàn vào LocalStorage
    const isTransient =
      msg.includes('Failed to fetch') ||
      msg.includes('NetworkError') ||
      msg.includes('Load failed') ||
      msg.includes('timeout') ||
      msg.includes('57014') ||
      msg.includes('AbortError');

    if (isTransient) {
      console.warn('[Network] Kết nối máy chủ tạm thời gián đoạn. Dữ liệu đã được lưu an toàn tại máy cục bộ.');
      return;
    }

    setToastError(msg);
    setTimeout(() => {
      setToastError((prev) => (prev === msg ? null : prev));
    }, 8000);
  }, []);

  // Trạng thái Toast thông báo thành công (ví dụ: đã lưu lên Supabase khi nhấn Enter)
  const [toastSuccess, setToastSuccess] = useState<string | null>(null);
  const showToastSuccess = useCallback((msg: string) => {
    if (!msg) return;
    setToastSuccess(msg);
    setTimeout(() => {
      setToastSuccess((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const sanitizedProductsSigRef = useRef<string>('');
  const sanitizedLogsSigRef = useRef<string>('');

  // Vệ sinh dữ liệu an toàn (tách side effect gọi mạng khỏi updater setState để tránh gọi lặp trong React StrictMode)
  useEffect(() => {
    setFormSlots((prev) => {
      const cleaned = deduplicateAndSortSlots(prev);
      if (cleaned.length < 15 || !cleaned.includes("6h-7h")) {
        return [...EXCEL_STANDARD_SLOTS];
      }
      const isDiff = cleaned.length !== prev.length || cleaned.some((s, i) => s !== prev[i]);
      return isDiff ? cleaned : prev;
    });

    setFormModelItems((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        const cleanedHourly = canonicalizeHourlyActuals(item.hourlyActuals);
        const originalKeys = Object.keys(item.hourlyActuals || {});
        const cleanedKeys = Object.keys(cleanedHourly);
        if (originalKeys.length !== cleanedKeys.length || originalKeys.some(k => item.hourlyActuals[k] !== cleanedHourly[k])) {
          changed = true;
          return { ...item, hourlyActuals: cleanedHourly };
        }
        return item;
      });
      return changed ? next : prev;
    });

    // Vệ sinh danh mục sản phẩm (chỉ ghi lên Supabase khi thực sự có thay đổi mới)
    const prodSig = products.map((p) => `${p.id}:${p.factor}`).join('|');
    if (prodSig !== sanitizedProductsSigRef.current) {
      const corruptedIds = products.filter((p) => isCorruptedLogProduct(p)).map((p) => p.id).filter(Boolean);
      let prodChanged = corruptedIds.length > 0;
      const validOnly = products.filter((p) => !isCorruptedLogProduct(p));
      const updatedProds = validOnly.map((p) => {
        const isSHA76656 = String(p.name || "").includes("SHA76656") || String(p.code || "").includes("SHA76656") || p.id === "mln-11";
        if (isSHA76656 && p.factor !== 2.40) {
          prodChanged = true;
          return { ...p, factor: 2.40 };
        }
        return p;
      });
      const deduped = deduplicateProductDefinitions<ProductDefinition>(updatedProds);
      if (deduped.length !== products.length) prodChanged = true;

      if (prodChanged) {
        const nextList: ProductDefinition[] = deduped.length > 0 ? deduped : SUNHOUSE_PRODUCTS.map((p) => ({
          ...p,
          price: (p.price === null || Number.isNaN(Number(p.price))) ? (p.group === "MLN" ? 4500000 : 1800000) : Number(p.price),
        }));
        sanitizedProductsSigRef.current = nextList.map((p) => `${p.id}:${p.factor}`).join('|');
        setProducts(nextList);
        // Normalize display only; deployment or refresh must not mutate product master records.
      } else {
        sanitizedProductsSigRef.current = prodSig;
      }
    }

    // Không tự động đổi productId hay migrate/ghi đè ngược các bản ghi production_logs/monthly_plan cũ lên Supabase khi tải app.
    const logSig = `${products.length}:${productionLogs.length}`;
    if (logSig !== sanitizedLogsSigRef.current && productionLogs.length > 0) {
      sanitizedLogsSigRef.current = logSig;
      let logsChanged = false;
      const sanitized = productionLogs.map((log) => {
        const cleanHourly = canonicalizeHourlyActuals(log.hourlyActuals);
        const hourlySum = calculateModelTotalActual(cleanHourly);
        const actualUnits = hourlySum > 0 ? hourlySum : (Number(log.actualUnits) || 0);
        if (
          actualUnits !== log.actualUnits ||
          Object.keys(cleanHourly).length !== Object.keys(log.hourlyActuals || {}).length
        ) {
          logsChanged = true;
          const factor = Number(log.equivalentFactor) || 1;
          return {
            ...log,
            hourlyActuals: cleanHourly,
            actualUnits,
            equivalentProducts: Math.round(actualUnits * factor),
          };
        }
        return log;
      });
      if (logsChanged) {
        setProductionLogs(sanitized);
      }
    }

    setMonthlyPlan((prev) => {
      let changed = false;
      const nextPlan: Record<string, Record<string, Record<number, number>>> = {};
      for (const [ym, monthObj] of Object.entries(prev || {})) {
        if (!monthObj || typeof monthObj !== "object") continue;
        const nextMonth: Record<string, Record<number, number>> = {};
        for (const [prodId, dayRec] of Object.entries(monthObj)) {
          if (isCorruptedLogProduct({ id: prodId })) {
            changed = true;
            continue;
          }
          // Giữ nguyên chính xác khóa prodId để không tự ý gộp/migration key cũ (ví dụ mln-01 vs mln-05)
          nextMonth[prodId] = { ...(dayRec || {}) };
        }
        nextPlan[ym] = nextMonth;
      }
      return changed ? nextPlan : prev;
    });
  }, [products]);

  // Debounce ref cho cập nhật khung giờ để tránh spam mạng và khóa hàng trên Supabase
  const hourlySyncDebounceRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  interface ScannedImei {
    id: string;
    imei: string;
    productId: string;
    timestamp: string;
    slot: string;
  }

  interface DeclaredImei { imei: string; productId: string; date: string; }
  // Dấu thời gian thao tác cuối cùng (Last-Action-Wins) để giải quyết xung đột đồng bộ giữa nhiều thiết bị
  const lastScannedImeisActionTimeRef = useRef<number>(
    (() => {
      const s = localStorage.getItem("sunhouse_scanned_imeis_ts");
      return s ? Number(s) : 0;
    })()
  );
  const lastDeclaredImeisActionTimeRef = useRef<number>(
    (() => {
      const s = localStorage.getItem("sunhouse_declared_imeis_ts");
      return s ? Number(s) : 0;
    })()
  );
  const isRemoteSyncRef = useRef<boolean>(false);

  const [declaredImeis, setDeclaredImeis] = useState<DeclaredImei[]>(() => {
    const saved = localStorage.getItem("sunhouse_declared_imeis");
    if (saved) {
      try { return JSON.parse(saved); } catch(e){}
    }
    return [];
  });

  const [scannedImeis, setScannedImeis] = useState<ScannedImei[]>(() => {
    const saved = localStorage.getItem("sunhouse_scanned_imeis");
    if (saved) {
      try { 
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
          return parsed.filter((item: any) => new Date(item.timestamp).getTime() > thirtyDaysAgo);
        }
      } catch(e){}
    }
    return [];
  });

  const [imeiSearchTerm, setImeiSearchTerm] = useState("");
  const [imeiFilterDate, setImeiFilterDate] = useState(new Date().toISOString().slice(0, 10));
  
  // NEW Sub-tab & filtering states for IMEI Tracking
  const [imeiSubTab, setImeiSubTab] = useState<"scanned" | "declared" | "compare">("scanned");
  const [declareSearchTerm, setDeclareSearchTerm] = useState("");
  const [declareFilterDate, setDeclareFilterDate] = useState(new Date().toISOString().slice(0, 10));
  const [compareStatusFilter, setCompareStatusFilter] = useState<"all" | "matched" | "missing" | "un-declared">("all");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteDeclareConfirmImei, setDeleteDeclareConfirmImei] = useState<string | null>(null);
  const [declareImeiInput, setDeclareImeiInput] = useState("");
  const [selectedDeclareDate, setSelectedDeclareDate] = useState(formDate);
  const [selectedDeclareProductId, setSelectedDeclareProductId] = useState("");

  const filteredDeclareProducts = useMemo(() => {
    if (!selectedDeclareDate) return [];
    const dateParts = selectedDeclareDate.split("-");
    if (dateParts.length < 3) return [];
    const ym = `${dateParts[0]}-${dateParts[1]}`;
    const dNum = parseInt(dateParts[2], 10);
    
    return products.filter(p => {
      const plan = monthlyPlan[ym]?.[p.id]?.[dNum] || 0;
      return plan > 0;
    });
  }, [selectedDeclareDate, monthlyPlan, products]);

  useEffect(() => {
    if (filteredDeclareProducts.length > 0) {
      if (!selectedDeclareProductId || !filteredDeclareProducts.find(p => p.id === selectedDeclareProductId)) {
        setSelectedDeclareProductId(filteredDeclareProducts[0].id);
      }
    } else {
      setSelectedDeclareProductId("");
    }
  }, [filteredDeclareProducts, selectedDeclareProductId]);

  const filteredScannedImeis = useMemo(() => {
    let filtered = scannedImeis;
    if (imeiFilterDate) {
      filtered = filtered.filter(item => {
        try {
          return new Date(item.timestamp).toISOString().slice(0, 10) === imeiFilterDate;
        } catch (e) {
          return false;
        }
      });
    }
    if (imeiSearchTerm) {
      const searchLower = imeiSearchTerm.toLowerCase();
      filtered = filtered.filter(item => {
        const prod = products.find(p => p.id === item.productId);
        return item.imei.toLowerCase().includes(searchLower) ||
               (prod && prod.code.toLowerCase().includes(searchLower)) ||
               (prod && prod.name.toLowerCase().includes(searchLower));
      });
    }
    return filtered;
  }, [scannedImeis, imeiSearchTerm, imeiFilterDate, products]);

  const filteredDeclaredImeis = useMemo(() => {
    let filtered = declaredImeis;
    if (declareFilterDate) {
      filtered = filtered.filter(item => item.date === declareFilterDate);
    }
    if (declareSearchTerm) {
      const searchLower = declareSearchTerm.toLowerCase();
      filtered = filtered.filter(item => {
        const prod = products.find(p => p.id === item.productId);
        return item.imei.toLowerCase().includes(searchLower) ||
               (prod && prod.code.toLowerCase().includes(searchLower)) ||
               (prod && prod.name.toLowerCase().includes(searchLower));
      });
    }
    return filtered;
  }, [declaredImeis, declareSearchTerm, declareFilterDate, products]);

  interface ComparisonRecord {
    imei: string;
    productId: string;
    declareDate?: string;
    scanTimestamp?: string;
    scanSlot?: string;
    status: "matched" | "missing" | "un-declared";
  }

  const comparisonRecords = useMemo(() => {
    const allImeiMap = new Map<string, ComparisonRecord>();

    declaredImeis.forEach(d => {
      allImeiMap.set(d.imei, {
        imei: d.imei,
        productId: d.productId,
        declareDate: d.date,
        status: "missing"
      });
    });

    scannedImeis.forEach(s => {
      const existing = allImeiMap.get(s.imei);
      if (existing) {
        existing.scanTimestamp = s.timestamp;
        existing.scanSlot = s.slot;
        existing.status = "matched";
      } else {
        allImeiMap.set(s.imei, {
          imei: s.imei,
          productId: s.productId,
          scanTimestamp: s.timestamp,
          scanSlot: s.slot,
          status: "un-declared"
        });
      }
    });

    return Array.from(allImeiMap.values());
  }, [declaredImeis, scannedImeis]);

  const filteredComparisonRecords = useMemo(() => {
    let records = comparisonRecords;
    
    if (imeiFilterDate) {
      records = records.filter(r => {
        if (r.declareDate === imeiFilterDate) return true;
        if (r.scanTimestamp) {
          try {
            return new Date(r.scanTimestamp).toISOString().slice(0, 10) === imeiFilterDate;
          } catch (e) {}
        }
        return false;
      });
    }
    
    if (compareStatusFilter !== "all") {
      records = records.filter(r => r.status === compareStatusFilter);
    }
    
    if (imeiSearchTerm) {
      const searchLower = imeiSearchTerm.toLowerCase();
      records = records.filter(r => {
        const prod = products.find(p => p.id === r.productId);
        return r.imei.toLowerCase().includes(searchLower) ||
               (prod && prod.code.toLowerCase().includes(searchLower)) ||
               (prod && prod.name.toLowerCase().includes(searchLower));
      });
    }
    
    return records;
  }, [comparisonRecords, imeiFilterDate, compareStatusFilter, imeiSearchTerm, products]);



  const handleScanSubmit = (scannedValue?: any) => {
    let rawVal = typeof scannedValue === 'string' ? scannedValue : scanInput;
    if (!rawVal || typeof rawVal !== 'string' || !rawVal.trim()) return;
    
    // Chuẩn hóa chuỗi quét: loại bỏ mã định danh đầu đọc (AIM code prefix như ]C1, ]e0...), khoảng trắng và chuyển chữ hoa
    let val = rawVal.trim().replace(/^\][A-Za-z0-9]{2}/, '').trim().toUpperCase();
    if (!val) return;
    
    // (1) Tự động xác định khung giờ làm việc hiện tại
    const currentHour = new Date().getHours();
    let currentSlot = `${currentHour}H - ${currentHour + 1}H`;
    
    if (formSlots && formSlots.length > 0 && !formSlots.includes(currentSlot)) {
      const availableHours = formSlots
        .map(s => parseInt((s || "").split("H")[0], 10))
        .filter(h => !isNaN(h));
      const closestPastHour = availableHours.slice().reverse().find(h => h <= currentHour) ?? availableHours[0];
      if (closestPastHour !== undefined) {
         currentSlot = formSlots.find(s => s.startsWith(`${closestPastHour}H`)) || formSlots[0];
      } else {
         currentSlot = formSlots[0];
      }
    }
    if (!currentSlot) {
      setFormMessage(`❌ Không tìm thấy khung giờ phù hợp để ghi nhận.`);
      setScanInput("");
      return;
    }
    
    // (2) TỰ ĐỘNG NHẬN DIỆN MODEL ĐA TẦNG (MULTI-STRATEGY AUTO-DETECTION)
    // Nạp danh sách IMEI khai báo mới nhất (từ state hoặc bộ nhớ cục bộ nếu vừa nhận từ link khác)
    let currentDeclaredList = declaredImeis;
    if (!currentDeclaredList || currentDeclaredList.length === 0) {
      try {
        const local = localStorage.getItem("sunhouse_declared_imeis");
        if (local) currentDeclaredList = JSON.parse(local);
      } catch(e) {}
    }

    // Chiến lược A: Tìm trong danh sách IMEI đã khai báo (Ưu tiên ngày hiện tại, sau đó toàn bộ)
    let declaration = currentDeclaredList.find(d => d.imei.toUpperCase() === val && d.date === formDate);
    if (!declaration) {
      declaration = currentDeclaredList.find(d => d.imei.toUpperCase() === val);
    }
    if (!declaration) {
      declaration = currentDeclaredList.find(d => {
        const dImei = d.imei.toUpperCase();
        return (dImei.length >= 6 && val.includes(dImei)) || (val.length >= 6 && dImei.includes(val));
      });
    }

    let matchedProduct: ProductDefinition | undefined;
    let targetModelId = "";

    if (declaration) {
      targetModelId = declaration.productId;
      matchedProduct = products.find(p => isSameProduct(p.id, declaration!.productId));
    } else {
      // Chiến lược B: Quét trực tiếp Mã Model / Barcode / Tên Model sản phẩm
      // Hỗ trợ cả 2 chiều: chuỗi quét chứa mã Model (khi quét IMEI có mã Model) HOẶC mã Model chứa chuỗi quét
      matchedProduct = products.find(p => {
        const modelCode = (getProductModelCode(p.name) || '').toUpperCase();
        const codeUpper = (p.code || '').toUpperCase();
        const idUpper = (p.id || '').toUpperCase();

        // 1. So khớp chính xác hoàn toàn
        if (codeUpper === val || idUpper === val || (modelCode && modelCode === val)) return true;

        // 2. Chuỗi quét chứa mã Model / Code sản phẩm (rất phổ biến khi máy quét đọc mã Barcode/IMEI dài)
        if (codeUpper.length >= 3 && val.includes(codeUpper)) return true;
        if (modelCode.length >= 3 && val.includes(modelCode)) return true;

        // 3. Chuỗi quét ngắn là tiền tố hoặc chuỗi con của mã sản phẩm (nhập tắt)
        if (val.length >= 4 && codeUpper.includes(val)) return true;
        if (val.length >= 4 && modelCode && modelCode.includes(val)) return true;

        // 4. So khớp dạng chuẩn hóa (loại bỏ dấu gạch ngang, dấu cách, ký tự đặc biệt)
        const cleanVal = val.replace(/[^A-Z0-9]/g, '');
        const cleanCode = codeUpper.replace(/[^A-Z0-9]/g, '');
        const cleanModel = modelCode.replace(/[^A-Z0-9]/g, '');
        if (cleanCode.length >= 3 && cleanVal.includes(cleanCode)) return true;
        if (cleanModel.length >= 3 && cleanVal.includes(cleanModel)) return true;

        return false;
      });

      // Chiến lược C: So khớp với các hàng Model đang có sẵn trên bảng biểu ca hiện tại
      if (!matchedProduct) {
        const existingItem = formModelItems.find(it => {
          if (it.productId.toUpperCase() === val) return true;
          const p = products.find(prod => isSameProduct(prod.id, it.productId));
          if (p) {
            const pCode = (p.code || '').toUpperCase();
            const pModel = (getProductModelCode(p.name) || '').toUpperCase();
            if (pCode === val || pModel === val) return true;
            if (pCode.length >= 3 && val.includes(pCode)) return true;
            if (pModel.length >= 3 && val.includes(pModel)) return true;
          }
          return false;
        });
        if (existingItem) {
          targetModelId = existingItem.productId;
          matchedProduct = products.find(p => isSameProduct(p.id, existingItem.productId));
        }
      }
    }

    if (!matchedProduct && !targetModelId) {
      setFormMessage(`❌ Không nhận diện được Model từ mã "${val}". Vui lòng kiểm tra mã IMEI hoặc khai báo trước.`);
      setScanInput("");
      return;
    }

    const resolvedProductId = matchedProduct?.id || targetModelId;
    const productDisplayName = matchedProduct 
      ? (getProductModelCode(matchedProduct.name) || matchedProduct.code || matchedProduct.name) 
      : resolvedProductId;

    // (3) KIỂM TRA TRÙNG LẶP MÃ IMEI (Chỉ cảnh báo nếu là mã IMEI và đã quét rồi)
    const isAlreadyScanned = scannedImeis.some(s => s.imei.toUpperCase() === val);
    if (isAlreadyScanned && (!matchedProduct?.code || !matchedProduct.code.toUpperCase().includes(val))) {
      setFormMessage(`❌ IMEI ${val} đã được quét thành công trước đó (trùng lặp).`);
      setScanInput("");
      return;
    }

    // (4) CẬP NHẬT HOẶC THÊM MODEL VÀO BẢNG FORM NHẬT KÝ CA (ĐẢM BẢO KHÔNG CÓ 2 MODEL TRÙNG NHAU)
    let updatedItems = deduplicateFormModelItems([...formModelItems], products);
    let itemIndex = updatedItems.findIndex(m => isSameProduct(m.productId, resolvedProductId, products));
    
    if (itemIndex === -1) {
      // Tự động thêm hàng model mới vào bảng nếu chưa có
      const dateParts = formDate.split("-");
      const checkYearMonth = `${dateParts[0]}-${dateParts[1]}`;
      const checkDay = parseInt(dateParts[2], 10);
      const planForToday = monthlyPlan[checkYearMonth]?.[resolvedProductId]?.[checkDay] || 0;

      const newRow: FormModelItem = {
        id: `row-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        productId: resolvedProductId,
        dailyPlan: planForToday,
        hourlyActuals: {}
      };
      updatedItems.push(newRow);
      itemIndex = updatedItems.length - 1;
    }
    
    // (5) CỘNG DỒN SẢN LƯỢNG THỰC TẾ CHO KHUNG GIỜ HIỆN TẠI
    const existingActuals = updatedItems[itemIndex].hourlyActuals || {};
    const currentQty = parseInt((existingActuals[currentSlot] ?? 0) as any, 10) || 0;
    const updatedQty = currentQty + 1;
    
    updatedItems[itemIndex] = {
      ...updatedItems[itemIndex],
      hourlyActuals: {
        ...existingActuals,
        [currentSlot]: updatedQty,
      }
    };
    
    updatedItems = deduplicateFormModelItems(updatedItems, products);
    setFormModelItems(updatedItems);
    
    // (6) LƯU VÀO DANH SÁCH IMEI ĐÃ QUÉT & ĐỒNG BỘ SUPABASE
    const newImei: ScannedImei = {
      id: `imei-${Date.now()}-${Math.random().toString(36).substring(2,9)}`,
      imei: val,
      productId: resolvedProductId,
      timestamp: new Date().toISOString(),
      slot: currentSlot
    };
    const ts = Date.now();
    lastScannedImeisActionTimeRef.current = ts;
    const nextScannedList = [newImei, ...scannedImeis.filter(s => s.imei.toUpperCase() !== val)];
    setScannedImeis(nextScannedList);
    localStorage.setItem("sunhouse_scanned_imeis", JSON.stringify(nextScannedList));
    localStorage.setItem("sunhouse_scanned_imeis_ts", String(ts));

    // (7) TẠO GÓI DRAFT VÀ PHÁT BROADCAST ĐỒNG THỜI LƯU LÊN SUPABASE (ĐỒNG BỘ 2 CHIỀU ĐA LINK)
    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: formSlots,
      items: updatedItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      updatedAt: new Date().toISOString(),
    };

    // Lưu cục bộ ngay lập tức
    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));

    // 1. PHÁT BROADCAST REALTIME TỨC THÌ (< 30ms) ĐỂ TẤT CẢ CÁC MÁY TÍNH ĐANG MỞ ĐỀU THẤY SỐ LIỆU NHẢY NGAY
    storage.sendImeiScannedBroadcast({
      date: formDate,
      shift: formShift,
      slot: currentSlot,
      productId: resolvedProductId,
      productName: productDisplayName,
      imei: val,
      newQty: updatedQty,
      updatedItems,
      draftData,
      scannedImei: newImei,
    });
    storage.sendLiveFormBroadcast(draftData);

    // 2. LƯU LÊN SUPABASE CLOUD CHẠY SONG SONG TRONG NỀN
    Promise.all([
      storage.saveFormDraft(draftData),
      storage.saveScannedImeis(nextScannedList, ts),
    ]).catch((err) => console.warn('Lỗi lưu Supabase khi quét IMEI:', err));

    // 3. ĐỒNG BỘ LUÔN VÀO PRODUCTION_LOGS NẾU CA ĐÃ ĐƯỢC LƯU TRƯỚC ĐÓ
    setProductionLogs((prev) => {
      const matchIdx = prev.findIndex(
        (l) => l.date === formDate && l.shift === formShift && isSameProduct(l.productId, resolvedProductId, products)
      );
      if (matchIdx !== -1) {
        const cur = prev[matchIdx];
        const nextActuals = { ...(cur.hourlyActuals || {}), [currentSlot]: updatedQty };
        const nextUnits = Object.values(nextActuals).reduce((sum: number, v: any) => sum + (Number(v) || 0), 0);
        const nextEq = Math.round(Number(nextUnits) * Number(cur.equivalentFactor || 1));
        const updatedLog: ProductionLog = {
          ...cur,
          hourlyActuals: nextActuals,
          actualUnits: nextUnits,
          equivalentProducts: nextEq,
        };
        const updatedList = [...prev];
        updatedList[matchIdx] = updatedLog;
        storage.upsertProductionLogs([updatedLog]).catch((e) => console.warn('Lỗi sync log khi scan:', e));
        return updatedList;
      }
      return prev;
    });

    setFormMessage(`⚡ Đã quét IMEI [${val}] → +1 ${productDisplayName} (${currentSlot}) & đồng bộ Supabase thành công!`);
    setScanInput("");
  };

  const handleDeclareImeiSubmit = (val: string) => {
    const trimmed = val.trim().toUpperCase();
    if (!trimmed) return;
    
    const date = selectedDeclareDate;
    const productId = selectedDeclareProductId;
    if (!date || !productId) {
      alert('Vui lòng chọn ngày và sản phẩm (có kế hoạch sản xuất) trước khi quét!');
      return;
    }

    // --- CHECK KHSX PLAN ---
    const dateParts = date.split("-");
    const ym = `${dateParts[0]}-${dateParts[1]}`;
    const dNum = parseInt(dateParts[2], 10);
    const planLimit = monthlyPlan[ym]?.[productId]?.[dNum] || 0;

    const currentCount = declaredImeis.filter(d => isSameProduct(d.productId, productId) && d.date === date).length;

    if (planLimit > 0 && currentCount >= planLimit) {
      alert(`❌ Đã đạt giới hạn khai báo KHSX (${currentCount}/${planLimit}) cho model này ngày ${date}. Không thể khai báo thêm.`);
      return;
    }
    
    const newDecl = { imei: trimmed, productId, date };
    let isDuplicate = false;
    
    const exists = declaredImeis.some(p => p.imei.toUpperCase() === trimmed);
    if (exists) {
      alert(`❌ IMEI ${trimmed} đã được khai báo trước đó! Không thể khai báo lại.`);
      setDeclareImeiInput('');
      return;
    }

    const ts = Date.now();
    lastDeclaredImeisActionTimeRef.current = ts;
    const nextDeclaredList = [newDecl, ...declaredImeis];
    setDeclaredImeis(nextDeclaredList);
    localStorage.setItem("sunhouse_declared_imeis", JSON.stringify(nextDeclaredList));
    localStorage.setItem("sunhouse_declared_imeis_ts", String(ts));
    storage.saveDeclaredImeis(nextDeclaredList, ts);
    
    setDeclareImeiInput('');
    
    // Switch to declared tab and sync date filter to show the new record directly
    setImeiSubTab("declared");
    setDeclareFilterDate(date);
    
    // Highlight the scan was successful
    const scanInputEl = document.getElementById('declareImeiInputEl');
    if (scanInputEl) {
      scanInputEl.classList.add('bg-emerald-900/50');
      setTimeout(() => {
        scanInputEl.classList.remove('bg-emerald-900/50');
      }, 300);
    }
  };

  // Thao tác xóa IMEI có bảo vệ Timestamp (Last-Action-Wins) - Đảm bảo lệnh xóa từ thiết bị này ghi đè hoàn toàn trên mọi máy khác
  const handleDeleteScannedImei = useCallback((id: string) => {
    const ts = Date.now();
    lastScannedImeisActionTimeRef.current = ts;
    setScannedImeis(prev => {
      const next = prev.filter(x => x.id !== id);
      localStorage.setItem("sunhouse_scanned_imeis", JSON.stringify(next));
      localStorage.setItem("sunhouse_scanned_imeis_ts", String(ts));
      storage.saveScannedImeis(next, ts);
      return next;
    });
    setDeleteConfirmId(null);
  }, []);

  const handleClearAllScannedImeis = useCallback(() => {
    if (!window.confirm("Bạn có chắc chắn muốn xóa toàn bộ lịch sử quét IMEI? Thao tác này sẽ đồng bộ tức thì tới tất cả các thiết bị khác.")) return;
    const ts = Date.now();
    lastScannedImeisActionTimeRef.current = ts;
    setScannedImeis([]);
    localStorage.setItem("sunhouse_scanned_imeis", JSON.stringify([]));
    localStorage.setItem("sunhouse_scanned_imeis_ts", String(ts));
    storage.saveScannedImeis([], ts);
  }, []);

  const handleDeleteDeclaredImei = useCallback((imei: string) => {
    const ts = Date.now();
    lastDeclaredImeisActionTimeRef.current = ts;
    setDeclaredImeis(prev => {
      const next = prev.filter(x => x.imei !== imei);
      localStorage.setItem("sunhouse_declared_imeis", JSON.stringify(next));
      localStorage.setItem("sunhouse_declared_imeis_ts", String(ts));
      storage.saveDeclaredImeis(next, ts);
      return next;
    });
    setDeleteDeclareConfirmImei(null);
  }, []);

  const handleClearAllDeclaredImeis = useCallback(() => {
    if (!window.confirm("Bạn có chắc chắn muốn xóa toàn bộ danh sách khai báo IMEI? Thao tác này sẽ đồng bộ tức thì tới tất cả các thiết bị khác.")) return;
    const ts = Date.now();
    lastDeclaredImeisActionTimeRef.current = ts;
    setDeclaredImeis([]);
    localStorage.setItem("sunhouse_declared_imeis", JSON.stringify([]));
    localStorage.setItem("sunhouse_declared_imeis_ts", String(ts));
    storage.saveDeclaredImeis([], ts);
  }, []);

  const [formOfficialWorkersRO, setFormOfficialWorkersRO] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.officialRO && Object.keys(draft.officialRO).length > 0) return draft.officialRO;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });
  const [formSeasonalWorkersRO, setFormSeasonalWorkersRO] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.seasonalRO && Object.keys(draft.seasonalRO).length > 0) return draft.seasonalRO;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });
  const [formOfficialWorkersRMA, setFormOfficialWorkersRMA] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.officialRMA && Object.keys(draft.officialRMA).length > 0) return draft.officialRMA;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });
  const [formSeasonalWorkersRMA, setFormSeasonalWorkersRMA] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.seasonalRMA && Object.keys(draft.seasonalRMA).length > 0) return draft.seasonalRMA;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });
  const [formOfficialWorkersBG, setFormOfficialWorkersBG] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.officialBG && Object.keys(draft.officialBG).length > 0) return draft.officialBG;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });
  const [formSeasonalWorkersBG, setFormSeasonalWorkersBG] = useState<{ [slotName: string]: number }>(() => {
    const draft = getInitialActiveDraft();
    if (draft?.seasonalBG && Object.keys(draft.seasonalBG).length > 0) return draft.seasonalBG;
    return {
      "8H - 9H": 0,
      "9H - 10H": 0,
      "10H - 11H": 0,
      "11H - 12H": 0,
      "13H - 14H": 0,
      "14H - 15H": 0,
      "15H - 16H": 0,
      "16H - 17H": 0,
      "17H - 18H": 0,
      "18H - 19H": 0,
      "19H - 20H": 0,
    };
  });

  // calculate hourly workers for RO and BG
  const formHourlyWorkersRO = useMemo(() => {
    const hw: { [slot: string]: number } = {};
    formSlots.forEach((s) => {
      hw[s] = (formOfficialWorkersRO[s] || 0) + (formSeasonalWorkersRO[s] || 0);
    });
    return hw;
  }, [formOfficialWorkersRO, formSeasonalWorkersRO, formSlots]);

  const formHourlyWorkersBG = useMemo(() => {
    const hw: { [slot: string]: number } = {};
    formSlots.forEach((s) => {
      hw[s] = (formOfficialWorkersBG[s] || 0) + (formSeasonalWorkersBG[s] || 0);
    });
    return hw;
  }, [formOfficialWorkersBG, formSeasonalWorkersBG, formSlots]);

  const formHourlyWorkersRMA = useMemo(() => {
    const hw: { [slot: string]: number } = {};
    formSlots.forEach((s) => {
      hw[s] = (formOfficialWorkersRMA[s] || 0) + (formSeasonalWorkersRMA[s] || 0);
    });
    return hw;
  }, [formOfficialWorkersRMA, formSeasonalWorkersRMA, formSlots]);

  // calculate combined formHourlyWorkers dynamically
  const formHourlyWorkers = useMemo(() => {
    const hw: { [slot: string]: number } = {};
    formSlots.forEach((s) => {
      hw[s] = (formHourlyWorkersRO[s] || 0) + (formHourlyWorkersBG[s] || 0) + (formHourlyWorkersRMA[s] || 0);
    });
    return hw;
  }, [formHourlyWorkersRO, formHourlyWorkersBG, formHourlyWorkersRMA, formSlots]);

  const [formModelItems, setFormModelItems] = useState<FormModelItem[]>(() => {
    const draft = getInitialActiveDraft();
    if (draft && Array.isArray(draft.items) && draft.items.length > 0) {
      return draft.items;
    }
    return [
      {
        id: "item-init",
        productId: "mln-05",
        dailyPlan: 0,
        hourlyActuals: {
          "8H - 9H": 0,
          "9H - 10H": 0,
          "10H - 11H": 0,
          "11H - 12H": 0,
          "13H - 14H": 0,
          "14H - 15H": 0,
          "15H - 16H": 0,
          "16H - 17H": 0,
        }
      }
    ];
  });

  const {
    formOfficialCountRO,
    formSeasonalCountRO,
    formWorkersCountRO,
    formOfficialCountRMA,
    formSeasonalCountRMA,
    formWorkersCountRMA,
    formOfficialCountBG,
    formSeasonalCountBG,
    formWorkersCountBG,
    formWorkersCount
  } = useMemo(() => {
    let offRO = 0;
    let seasRO = 0;
    let offRMA = 0;
    let seasRMA = 0;
    let offBG = 0;
    let seasBG = 0;

    const todayStr = new Date().toISOString().split("T")[0];
    const isPast = formDate < todayStr;
    const isToday = formDate === todayStr;
    const currentHour = new Date().getHours();

    // LUÔN TÍNH TOÀN BỘ KHUNG GIỜ TRONG FORM ĐỂ ĐẢM BẢO TỔNG CÔNG CHÍNH XÁC (KHÔNG LỌC THEO GIỜ HIỆN TẠI)
    const activeSlots = formSlots;

    const divisor = activeSlots.length > 0 ? activeSlots.length : 1;

    activeSlots.forEach(slot => {
      // Tính cho RO & RMA (MLN Group)
      let sumEqRO = 0;
      let sumEqRMA = 0;
      
      formModelItems.forEach(item => {
        const p = resolveProductRecord(item, products);
        if (!p) return;
        if (p.group === "RMA") {
          sumEqRMA += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
        } else if (p.group === "MLN") {
          // Check for RMA keyword in name or code
          const isRMA = p.name.toLowerCase().includes("rma") || p.code.toLowerCase().includes("rma") || p.id.toLowerCase().includes("rma");
          if (isRMA) {
            sumEqRMA += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
          } else {
            sumEqRO += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
          }
        }
      });

      const workersRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
      if (workersRO > 0) {
        offRO += (formOfficialWorkersRO[slot] || 0);
        seasRO += (formSeasonalWorkersRO[slot] || 0);
      }

      const workersRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
      if (workersRMA > 0) {
        offRMA += (formOfficialWorkersRMA[slot] || 0);
        seasRMA += (formSeasonalWorkersRMA[slot] || 0);
      }

      // Tính cho BG
      let sumEqBG = 0;
      formModelItems.forEach(item => {
        const p = resolveProductRecord(item, products);
        if (!p) return;
        if (p.group === "BG") {
          sumEqBG += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
        }
      });
      const workersBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
      if (workersBG > 0) {
        offBG += (formOfficialWorkersBG[slot] || 0);
        seasBG += (formSeasonalWorkersBG[slot] || 0);
      }
    });

    return {
      formOfficialCountRO: Number((offRO / 8).toFixed(3)) || 0,
      formSeasonalCountRO: Number((seasRO / 8).toFixed(3)) || 0,
      formWorkersCountRO: Number(((offRO + seasRO) / 8).toFixed(3)) || 0,
      formOfficialCountRMA: Number((offRMA / 8).toFixed(3)) || 0,
      formSeasonalCountRMA: Number((seasRMA / 8).toFixed(3)) || 0,
      formWorkersCountRMA: Number(((offRMA + seasRMA) / 8).toFixed(3)) || 0,
      formOfficialCountBG: Number((offBG / 8).toFixed(3)) || 0,
      formSeasonalCountBG: Number((seasBG / 8).toFixed(3)) || 0,
      formWorkersCountBG: Number(((offBG + seasBG) / 8).toFixed(3)) || 0,
      formWorkersCount: Number(((offRO + seasRO + offRMA + seasRMA + offBG + seasBG) / 8).toFixed(3)) || 0,
      // Tính Số người trung bình (Actual people count) để tránh nhầm lẫn với Công (Man-days)
      formPersonCountRO: divisor > 0 ? Number(((offRO + seasRO) / divisor).toFixed(1)) : 0,
      formPersonCountRMA: divisor > 0 ? Number(((offRMA + seasRMA) / divisor).toFixed(1)) : 0,
      formPersonCountBG: divisor > 0 ? Number(((offBG + seasBG) / divisor).toFixed(1)) : 0,
      formPersonCount: divisor > 0 ? Number(((offRO + seasRO + offRMA + seasRMA + offBG + seasBG) / divisor).toFixed(1)) : 0,
    };
  }, [formDate, formSlots, formModelItems, formOfficialWorkersRO, formSeasonalWorkersRO, formOfficialWorkersRMA, formSeasonalWorkersRMA, formOfficialWorkersBG, formSeasonalWorkersBG, products]);
  const [formTechnician, setFormTechnician] = useState<string>(() => {
    const draft = getInitialActiveDraft();
    if (draft && draft.technician) return draft.technician;
    return "Nguyễn Minh Hoàng Khiêm ( DCLR )";
  });
  const [formMessage, setFormMessage] = useState<string>("");

  // Quản lý đồng bộ trực tiếp hai chiều & Realtime cho Form Nhật ký ca
  const formDateRef = useRef(formDate);
  const formShiftRef = useRef(formShift);
  const formModelItemsRef = useRef(formModelItems);
  const productsRef = useRef(products);
  formDateRef.current = formDate;
  formShiftRef.current = formShift;
  formModelItemsRef.current = formModelItems;
  productsRef.current = products;
  const isSyncingFromExternalRef = useRef(false);
  const syncExternalResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLoadedDateShiftRef = useRef<string>("");
  const lastLocalDraftTsByKeyRef = useRef<Record<string, number>>({});
  const localDirtyKeysRef = useRef<Set<string>>(new Set());
  const draftLoadRequestIdRef = useRef(0);
  const activeEditingCellRef = useRef<{ id: string; slotName: string; timestamp: number; dateShiftKey?: string } | null>(null);
  const broadcastDebounceRef = useRef<any>(null);
  const monthlyPlanRef = useRef(monthlyPlan);
  monthlyPlanRef.current = monthlyPlan;
  const lastFetchedDateDeptRef = useRef<string>("");

  const beginExternalSync = useCallback((durationMs = 200) => {
    isSyncingFromExternalRef.current = true;
    if (syncExternalResetTimerRef.current) {
      clearTimeout(syncExternalResetTimerRef.current);
    }
    syncExternalResetTimerRef.current = setTimeout(() => {
      syncExternalResetTimerRef.current = null;
      isSyncingFromExternalRef.current = false;
    }, durationMs);
  }, []);

  const markLocalDraftDirty = useCallback((date: string, shift: string, updatedAtIso?: string) => {
    if (!date || !shift) return;
    const key = `${date}_${shift}`;
    const parsedTs = updatedAtIso ? Date.parse(updatedAtIso) : NaN;
    const ts = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : Date.now();
    lastLocalDraftTsByKeyRef.current[key] = Math.max(lastLocalDraftTsByKeyRef.current[key] || 0, ts);
    localDirtyKeysRef.current.add(key);
    storage.markFormDraftDirty(date, shift, ts);
  }, []);

  const getLocalDraftTimestamp = useCallback((date: string, shift: string): number => {
    if (!date || !shift) return 0;
    const key = `${date}_${shift}`;
    const memTs = lastLocalDraftTsByKeyRef.current[key] || 0;
    const storedTs = storage.getFormDraftTimestamp(storage.getLocalFormDraft(date, shift));
    return Math.max(memTs, storedTs);
  }, []);

  const applyIncomingDraftSafely = useCallback((
    incomingDraft: Partial<storage.FormDraftData> | null | undefined,
    options?: {
      allowEqualTs?: boolean;
      saveToLocal?: boolean;
      replaceItems?: boolean;
      forceIfNotDirty?: boolean;
      targetDate?: string;
      targetShift?: string;
    }
  ): boolean => {
    if (!incomingDraft) return false;
    const draftDate = String(incomingDraft.date || options?.targetDate || '').trim();
    const draftShift = String(incomingDraft.shift || options?.targetShift || '').trim();
    if (!draftDate || !draftShift) return false;
    if (storage.isDraftFromPastDay(draftDate)) return false;

    const key = `${draftDate}_${draftShift}`;
    const incomingTs = storage.getFormDraftTimestamp(incomingDraft);
    const localTs = getLocalDraftTimestamp(draftDate, draftShift);
    const isLocalDirty = localDirtyKeysRef.current.has(key) || storage.isFormDraftDirty(draftDate, draftShift);

    // Chỉ chặn bản Cloud/incoming khi local thực sự có chỉnh sửa mới hơn (hoặc forceIfNotDirty tắt)
    const shouldCheckLocalTs = isLocalDirty || !options?.forceIfNotDirty;
    if (shouldCheckLocalTs) {
      if (localTs > 0 && incomingTs > 0 && localTs > incomingTs) return false;
      if (!options?.allowEqualTs && localTs > 0 && incomingTs > 0 && incomingTs <= localTs) return false;
    }

    const currentProducts = productsRef.current;
    const localKey = `sunhouse_draft_${draftDate}_${draftShift}`;
    const isCurrentForm =
      draftDate === String(formDateRef.current || '').trim() &&
      draftShift.replace(/\s+/g, '').toUpperCase() === String(formShiftRef.current || '').replace(/\s+/g, '').toUpperCase();

    if (options?.saveToLocal !== false && incomingDraft.items && Array.isArray(incomingDraft.items)) {
      try {
        const existingLocal = storage.getLocalFormDraft(draftDate, draftShift);
        const existingTs = storage.getFormDraftTimestamp(existingLocal);
        if (!isLocalDirty || incomingTs >= existingTs || !existingLocal) {
          const toStore = incomingDraft.updatedAt
            ? incomingDraft
            : { ...incomingDraft, updatedAt: new Date(incomingTs || Date.now()).toISOString() };
          localStorage.setItem(localKey, JSON.stringify(toStore));
          if (isCurrentForm) {
            localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(toStore));
          }
          if (incomingTs > 0) {
            lastLocalDraftTsByKeyRef.current[key] = Math.max(
              isLocalDirty ? (lastLocalDraftTsByKeyRef.current[key] || 0) : 0,
              incomingTs
            );
          }
          if (!isLocalDirty || incomingTs >= existingTs) {
            localDirtyKeysRef.current.delete(key);
            storage.clearFormDraftDirty(draftDate, draftShift, incomingTs || undefined);
          }
        }
      } catch (e) {}
    }

    if (!isCurrentForm) return false;

    const active = activeEditingCellRef.current;
    const isActiveForCurrent = Boolean(
      active &&
      Date.now() - active.timestamp < 15000 &&
      (!active.dateShiftKey || active.dateShiftKey === key)
    );

    beginExternalSync(250);

    if (Array.isArray(incomingDraft.items)) {
      const cleanItems = (incomingDraft.items as FormModelItem[]).map((it) => {
        const cleanHourly: Record<string, number> = {};
        Object.entries(it.hourlyActuals || {}).forEach(([k, v]) => {
          if (isValidHourlySlot(k)) cleanHourly[k] = Number(v) || 0;
        });
        return {
          ...it,
          id: it.id || `item_${it.productId}`,
          hourlyActuals: cleanHourly,
        };
      });

      setFormModelItems((prev) => {
        const mergedList = cleanItems.map((incoming) => {
          const localItem = prev.find(
            (li) => li.id === incoming.id || isSameScopedProduct(li, incoming, currentProducts)
          );
          if (!localItem) return incoming;

          const isSameActiveItem =
            isActiveForCurrent &&
            active &&
            (active.id === localItem.id || isSameProduct(active.id, localItem.productId, currentProducts));

          const mergedHourly = { ...incoming.hourlyActuals };
          let mergedDailyPlan = incoming.dailyPlan !== undefined ? incoming.dailyPlan : localItem.dailyPlan;
          let mergedProductId = incoming.productId;

          if (isSameActiveItem && active) {
            if (active.slotName === '__model_select') {
              mergedProductId = localItem.productId;
              mergedDailyPlan = localItem.dailyPlan;
              return { ...localItem, ...incoming, productId: mergedProductId, dailyPlan: mergedDailyPlan, hourlyActuals: localItem.hourlyActuals };
            } else if (active.slotName === '__daily_plan') {
              mergedDailyPlan = localItem.dailyPlan;
            } else if (!active.slotName.startsWith('__')) {
              const activeParsed = parseSlotRange(active.slotName);
              const activeCanonical = activeParsed ? activeParsed.canonical : active.slotName;
              const localActiveKey = Object.keys(localItem.hourlyActuals || {}).find(
                (k) =>
                  k === active.slotName ||
                  k === activeCanonical ||
                  areSlotsOverlapping(k, activeCanonical) ||
                  k.toLowerCase().trim() === activeCanonical.toLowerCase().trim()
              );
              // Xóa các key trùng lặp của ô đang nhập rồi giữ nguyên giá trị local
              Object.keys(mergedHourly).forEach((k) => {
                if (
                  k === active.slotName ||
                  k === activeCanonical ||
                  areSlotsOverlapping(k, activeCanonical) ||
                  k.toLowerCase().trim() === activeCanonical.toLowerCase().trim()
                ) {
                  delete mergedHourly[k];
                }
              });
              if (localActiveKey !== undefined && localItem.hourlyActuals[localActiveKey] !== undefined) {
                mergedHourly[localActiveKey] = localItem.hourlyActuals[localActiveKey];
              }
            }
          }

          return {
            ...localItem,
            ...incoming,
            productId: mergedProductId,
            dailyPlan: mergedDailyPlan,
            hourlyActuals: mergedHourly,
          };
        });

        // Khi replaceItems=true (bản nháp chính thức từ Supabase), chỉ giữ dòng local nếu người dùng đang trực tiếp nhập/thêm đúng dòng đó
        prev.forEach((localItem) => {
          const exists = mergedList.some(
            (mi) => mi.id === localItem.id || isSameScopedProduct(mi, localItem, currentProducts)
          );
          if (!exists) {
            const isActivelyEditingRow = Boolean(
              isActiveForCurrent &&
              active &&
              (active.id === localItem.id || isSameProduct(active.id, localItem.productId, currentProducts))
            );
            if (!options?.replaceItems || isActivelyEditingRow) {
              mergedList.push(localItem);
            }
          }
        });

        return deduplicateFormModelItems(mergedList, currentProducts);
      });
    }

    if (Array.isArray(incomingDraft.slots)) {
      const cleanSlots = incomingDraft.slots.filter(isValidHourlySlot);
      if (cleanSlots.length > 0) {
        setFormSlots((prev) => {
          const isDiff = cleanSlots.length !== prev.length || cleanSlots.some((s, i) => s !== prev[i]);
          return isDiff ? cleanSlots : prev;
        });
      }
    }

    const mergeWorkerMap = (
      prev: Record<string, number>,
      incoming: Record<string, number>,
      workerGroup: string
    ): Record<string, number> => {
      const next = { ...prev, ...incoming };
      if (isActiveForCurrent && active?.slotName?.startsWith(`__worker:${workerGroup}:`)) {
        const editingSlot = active.slotName.slice(`__worker:${workerGroup}:`.length);
        if (prev[editingSlot] !== undefined) {
          next[editingSlot] = prev[editingSlot];
        }
      }
      return next;
    };

    if (incomingDraft.officialRO) {
      setFormOfficialWorkersRO((prev) => mergeWorkerMap(prev, incomingDraft.officialRO!, 'officialRO'));
    }
    if (incomingDraft.seasonalRO) {
      setFormSeasonalWorkersRO((prev) => mergeWorkerMap(prev, incomingDraft.seasonalRO!, 'seasonalRO'));
    }
    if (incomingDraft.officialBG) {
      setFormOfficialWorkersBG((prev) => mergeWorkerMap(prev, incomingDraft.officialBG!, 'officialBG'));
    }
    if (incomingDraft.seasonalBG) {
      setFormSeasonalWorkersBG((prev) => mergeWorkerMap(prev, incomingDraft.seasonalBG!, 'seasonalBG'));
    }
    if (incomingDraft.officialRMA) {
      setFormOfficialWorkersRMA((prev) => mergeWorkerMap(prev, incomingDraft.officialRMA!, 'officialRMA'));
    }
    if (incomingDraft.seasonalRMA) {
      setFormSeasonalWorkersRMA((prev) => mergeWorkerMap(prev, incomingDraft.seasonalRMA!, 'seasonalRMA'));
    }
    if (incomingDraft.technician) setFormTechnician(incomingDraft.technician);
    if (incomingTs > 0) {
      lastLocalDraftTsByKeyRef.current[key] = Math.max(lastLocalDraftTsByKeyRef.current[key] || 0, incomingTs);
    }
    return true;
  }, [beginExternalSync, getLocalDraftTimestamp]);

  const syncLatestDraftForDateShift = useCallback(async (targetDate: string, targetShift: string) => {
    if (!targetDate || !targetShift) return;
    if (storage.isDraftFromPastDay(targetDate)) return;
    const reqId = ++draftLoadRequestIdRef.current;
    try {
      const cloudDraft = await storage.getFormDraft(targetDate, targetShift);
      if (reqId !== draftLoadRequestIdRef.current) return;
      if (targetDate !== formDateRef.current || targetShift !== formShiftRef.current) return;
      if (!cloudDraft || !Array.isArray(cloudDraft.items) || cloudDraft.items.length === 0) return;

      applyIncomingDraftSafely(cloudDraft, {
        allowEqualTs: true,
        saveToLocal: true,
        replaceItems: true,
        forceIfNotDirty: true,
        targetDate,
        targetShift,
      });
    } catch (err) {
      console.warn('[sync] Không thể tải bản nháp mới nhất từ Supabase:', err);
    }
  }, [applyIncomingDraftSafely]);

  // 14. TỰ ĐỘNG NẠP LẠI DỮ LIỆU KHI THAY ĐỔI NGÀY/CA TRONG FORM NHẬT KÝ CA
  // Đảm bảo dữ liệu luôn được đồng bộ và "cố định" theo Database, không bị mất nhân công khi bổ sung/chỉnh sửa.
  useEffect(() => {
    if (!formDate || !formShift || isSyncingFromExternalRef.current) return;

    const dateShiftKey = `${formDate}_${formShift}`;
    const isDateShiftChanged = lastLoadedDateShiftRef.current !== dateShiftKey;
    const isLocalTypingOnSameKey = Boolean(
      !isDateShiftChanged &&
      activeEditingCellRef.current &&
      Date.now() - activeEditingCellRef.current.timestamp < 15000 &&
      (!activeEditingCellRef.current.dateShiftKey || activeEditingCellRef.current.dateShiftKey === dateShiftKey)
    );
    if (isLocalTypingOnSameKey) return;

    if (!isDateShiftChanged && formModelItems.length > 0) {
      return;
    }
    lastLoadedDateShiftRef.current = dateShiftKey;

    // 1. Kiểm tra Bản Nháp (Draft) cục bộ để hiển thị ngay (0ms), sau đó tải ngay bản mới nhất từ Supabase
    const draft = getDraftForDateAndShift(formDate, formShift);
    if (draft && Array.isArray(draft.items) && draft.items.length > 0) {
      if (draft.slots && Array.isArray(draft.slots) && draft.slots.length > 0) {
        const cleanSlots = draft.slots.filter(isValidHourlySlot);
        if (cleanSlots.length > 0) setFormSlots(cleanSlots);
      }

      const [year, month, day] = formDate.split("-");
      const ym = `${year}-${month}`;
      const dayNum = parseInt(day, 10);

      const cleanItems = draft.items.map(it => {
        const cleanHourly: Record<string, number> = {};
        Object.entries(it.hourlyActuals || {}).forEach(([k, v]) => {
          if (isValidHourlySlot(k)) cleanHourly[k] = Number(v) || 0;
        });
        const currentPlan = (!isNaN(dayNum) && monthlyPlan[ym]?.[it.productId]?.[dayNum]) || 0;
        return { 
          ...it, 
          id: it.id || `item_${it.productId}`,
          dailyPlan: (it.dailyPlan !== undefined && it.dailyPlan > 0) ? it.dailyPlan : (currentPlan > 0 ? currentPlan : it.dailyPlan || 0),
          hourlyActuals: cleanHourly 
        };
      });

      // Không tự chèn thêm model từ KHSX đè lên bản nháp đã lưu (giữ đúng danh sách model giống Web/Supabase)

      beginExternalSync(250);
      setFormModelItems(deduplicateFormModelItems(cleanItems, products));
      if (draft.officialRO) setFormOfficialWorkersRO(draft.officialRO);
      if (draft.seasonalRO) setFormSeasonalWorkersRO(draft.seasonalRO);
      if (draft.officialBG) setFormOfficialWorkersBG(draft.officialBG);
      if (draft.seasonalBG) setFormSeasonalWorkersBG(draft.seasonalBG);
      if (draft.officialRMA) setFormOfficialWorkersRMA(draft.officialRMA);
      if (draft.seasonalRMA) setFormSeasonalWorkersRMA(draft.seasonalRMA);
      if (draft.technician) setFormTechnician(draft.technician);
      // Tải ngay bản nháp mới nhất từ Supabase (thay đúng danh sách model, giữ nguyên ô đang nhập)
      syncLatestDraftForDateShift(formDate, formShift);
      return;
    }
    
    // 2. Nếu đã có bản ghi trong productionLogs -> nạp lại để "cố định" số liệu
    const logsForDate = productionLogs.filter(l => l.date === formDate && l.shift === formShift);
    if (logsForDate.length > 0) {
      beginExternalSync(250);
      handleEditLog(formDate, formShift);
      syncLatestDraftForDateShift(formDate, formShift);
      return;
    }

    // 3. Nếu chưa có gì -> khởi tạo trắng hoặc từ KHSX rồi tải ngay bản nháp mới nhất từ Supabase
    beginExternalSync(250);
    const [year, month, day] = formDate.split("-");
    const ym = `${year}-${month}`;
    const dayNum = parseInt(day, 10);
    const shiftSlots = getShiftSlots(formShift).filter(isValidHourlySlot);
    setFormSlots(shiftSlots);

    const initialWorkers: Record<string, number> = {};
    shiftSlots.forEach(s => { initialWorkers[s] = 0; });
    setFormOfficialWorkersRO(initialWorkers);
    setFormSeasonalWorkersRO(initialWorkers);
    setFormOfficialWorkersBG(initialWorkers);
    setFormSeasonalWorkersBG(initialWorkers);
    setFormOfficialWorkersRMA(initialWorkers);
    setFormSeasonalWorkersRMA(initialWorkers);

    if (!isNaN(dayNum) && monthlyPlan[ym]) {
      const plannedProducts = products.filter(p => {
        const planVal = monthlyPlan[ym]?.[p.id]?.[dayNum] || 0;
        const leftover = getPrevDayLeftover(p.id, formDate);
        return planVal > 0 || leftover > 0;
      });

      if (plannedProducts.length > 0) {
        const newItems: FormModelItem[] = plannedProducts.map(p => {
          const initialHrs: Record<string, number> = {};
          shiftSlots.forEach(s => { initialHrs[s] = 0; });
          return {
            id: `item_${p.id}`,
            productId: p.id,
            dailyPlan: monthlyPlan[ym]?.[p.id]?.[dayNum] || 0,
            hourlyActuals: initialHrs,
          };
        });
        setFormModelItems(deduplicateFormModelItems(newItems, products));
      } else {
        const initialHrs: Record<string, number> = {};
        shiftSlots.forEach(s => { initialHrs[s] = 0; });
        setFormModelItems(deduplicateFormModelItems([
          {
            id: `item_${products[0]?.id || 'default'}`,
            productId: products[0]?.id || 'default',
            dailyPlan: monthlyPlan[ym]?.[products[0]?.id]?.[dayNum] || 0,
            hourlyActuals: initialHrs,
          }
        ], products));
      }
    }
    syncLatestDraftForDateShift(formDate, formShift);
  }, [formDate, formShift, productionLogs, syncLatestDraftForDateShift]);

  // Khi mở tab Ghi Nhật Ký Ca, tải ngay bản nháp mới nhất từ Supabase cho ngày/ca hiện tại
  useEffect(() => {
    if (activeTab === 'logging' && formDateRef.current && formShiftRef.current) {
      syncLatestDraftForDateShift(formDateRef.current, formShiftRef.current);
    }
  }, [activeTab, syncLatestDraftForDateShift]);

  // --------------------------------------------------------------------
  // 1. KHỞI TẠO VÀ TẢI DỮ LIỆU BAN ĐẦU TỪ SUPABASE CHO TAB 'GHI NHẬT KÝ CA'
  // --------------------------------------------------------------------
  const fetchShiftLogsAndMapToMatrix = useCallback(async (selectedDate: string, selectedDept: string) => {
    if (!supabase || !isSupabaseConfigured) return;

    try {
      const { data: rows, error } = await storage.fetchShiftProductionLogs(selectedDate, selectedDept);
      if (error) {
        console.warn("[storage] Lỗi query production_logs theo ngày:", error);
        showToastError(error.message || "Lỗi tải dữ liệu nhật ký ca từ Supabase");
        return;
      }

      if (!rows || rows.length === 0) return;

      const matchSlotName = (shiftStr: string, currentSlots: string[]) => {
        if (!shiftStr) return '';
        const clean = String(shiftStr).replace(/\s+/g, '').toUpperCase();
        const found = (currentSlots || []).find(s => s && String(s).replace(/\s+/g, '').toUpperCase() === clean);
        return found || shiftStr;
      };

      let newSlotsToSet: string[] | null = null;
      setFormModelItems((prevItems) => {
        const itemMap = new Map<string, FormModelItem>();
        prevItems.forEach((it) => {
          itemMap.set(it.productId, {
            ...it,
            hourlyActuals: { ...it.hourlyActuals }
          });
        });

        const activeSlots = new Set<string>(formSlotsRef.current.filter(isValidHourlySlot));
        const active = activeEditingCellRef.current;
        const isRecentEdit = active && Date.now() - active.timestamp < 3000;

        rows.forEach((row: any) => {
          const code = row.product_code || row.productId || row.product_id;
          const matchedProd = products.find(
            (p) => p.code === code || getProductModelCode(p.name) === code || p.id === code
          );
          if (!matchedProd) return;

          if (selectedDept !== 'ALL') {
            const rowDept = row.department || row.product_group || matchedProd.group;
            if (rowDept && rowDept !== selectedDept) return;
          }

          const prodId = matchedProd.id;
          let item = itemMap.get(prodId);
          if (!item) {
            // Nếu đã có bản nháp hợp lệ cho ngày/ca này, không tự chèn thêm model ngoài bản nháp
            const currentDraft = storage.getLocalFormDraft(selectedDate, formShiftRef.current);
            if (currentDraft && Array.isArray(currentDraft.items) && currentDraft.items.length > 0) {
              return;
            }
            const [year, month, day] = selectedDate.split('-');
            const ym = `${year}-${month}`;
            const dayNum = parseInt(day, 10);
            const planVal = (monthlyPlanRef.current[ym]?.[prodId]?.[dayNum]) || 0;
            item = {
              id: `item_${prodId}`,
              productId: prodId,
              dailyPlan: planVal,
              hourlyActuals: {},
            };
            itemMap.set(prodId, item);
          }

          // Granular row (work_date, product_code, shift, quantity)
          const isHourlySlotShift = Boolean(row.shift && isValidHourlySlot(row.shift));
          if (isHourlySlotShift && (row.quantity !== undefined || row.actual_units !== undefined)) {
            const slot = matchSlotName(row.shift, Array.from(activeSlots));
            if (isValidHourlySlot(slot)) {
              activeSlots.add(slot);
              // Giữ lại số người dùng đang gõ dở nếu ô đang được sửa gần đây
              const isCellActive = isRecentEdit && active && (active.id === item.id || active.id === item.productId) && active.slotName === slot;
              if (!isCellActive && (item.hourlyActuals[slot] === undefined || item.hourlyActuals[slot] === 0)) {
                item.hourlyActuals[slot] = Number(row.quantity ?? row.actual_units ?? 0);
              }
            }
          }

          // Legacy / Standard hourly_actuals JSONB
          if (row.hourly_actuals && typeof row.hourly_actuals === 'object') {
            Object.entries(row.hourly_actuals).forEach(([slotKey, val]) => {
              if (isValidHourlySlot(slotKey)) {
                const slot = matchSlotName(slotKey, Array.from(activeSlots));
                if (isValidHourlySlot(slot)) {
                  activeSlots.add(slot);
                  const isCellActive = isRecentEdit && active && (active.id === item!.id || active.id === item!.productId) && active.slotName === slot;
                  if (!isCellActive && (item!.hourlyActuals[slot] === undefined || item!.hourlyActuals[slot] === 0)) {
                    item!.hourlyActuals[slot] = Number(val || 0);
                  }
                }
              }
            });
          }
        });

        const sortedSlots = deduplicateAndSortSlots(Array.from(activeSlots));
        if (sortedSlots.length > 0) {
          const currentSlots = formSlotsRef.current;
          const isDiff = sortedSlots.length !== currentSlots.length || sortedSlots.some((s, idx) => s !== currentSlots[idx]);
          if (isDiff) {
            newSlotsToSet = sortedSlots;
          }
        }

        return deduplicateFormModelItems(Array.from(itemMap.values()), products);
      });

      if (newSlotsToSet) {
        setFormSlots(newSlotsToSet);
      }
    } catch (err: any) {
      console.error("[storage] Ngoại lệ khi fetchShiftLogsAndMapToMatrix:", err);
    }
  }, [products, showToastError]);

  // Tự động tải lại ma trận khi chọn Ngày hoặc Bộ phận (chỉ khi giá trị thay đổi thực sự)
  useEffect(() => {
    const fetchKey = `${formDate}_${filterDivision}`;
    if (lastFetchedDateDeptRef.current === fetchKey) return;
    lastFetchedDateDeptRef.current = fetchKey;
    fetchShiftLogsAndMapToMatrix(formDate, filterDivision);
  }, [formDate, filterDivision, fetchShiftLogsAndMapToMatrix]);

  // Lưu trữ LocalStorage tức thì CHỈ khi người dùng thực sự chỉnh sửa cục bộ (không gắn timestamp mới giả khi đổi ngày/ca)
  useEffect(() => {
    if (!isLoadedRef.current || !formDate || !formShift || isSyncingFromExternalRef.current) return;

    const key = `${formDate}_${formShift}`;
    if (!localDirtyKeysRef.current.has(key)) return;

    const updatedAtIso = new Date().toISOString();
    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: formSlots,
      items: formModelItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: updatedAtIso,
    };

    const draftTs = storage.getFormDraftTimestamp(draftData);
    // Ghi nhận timestamp local ngay trong bộ nhớ để chặn draft cũ từ Cloud trong lúc debounce 200ms
    lastLocalDraftTsByKeyRef.current[key] = Math.max(lastLocalDraftTsByKeyRef.current[key] || 0, draftTs);
    storage.markFormDraftDirty(formDate, formShift, draftTs);

    // Lưu LocalStorage có debounce nhẹ (200ms) để không nghẽn luồng giao diện khi gõ phím nhanh
    const timer = setTimeout(() => {
      try {
        const existingLocal = storage.getLocalFormDraft(formDate, formShift);
        const existingTs = storage.getFormDraftTimestamp(existingLocal);
        if (draftTs >= existingTs) {
          localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
          localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
        }
      } catch (e) {}
    }, 200);

    return () => clearTimeout(timer);
  }, [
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
    formTechnician,
  ]);

  // Lưu trữ dữ liệu khi có thay đổi (LocalStorage cache 0ms + tự động đồng bộ lên Supabase Cloud)
  useEffect(() => {
    localStorage.setItem("sunhouse_metrics_2025", JSON.stringify(metrics2025));
    localStorage.setItem("sunhouse_metrics_2025_v2", JSON.stringify(metrics2025));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(metrics2025);
      if (currentJson === lastSavedMetrics2025Ref.current) return;
      lastSavedMetrics2025Ref.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyMetrics(2025, metrics2025), 1500);
      return () => clearTimeout(timer);
    }
  }, [metrics2025]);

  useEffect(() => {
    localStorage.setItem("sunhouse_metrics_2026", JSON.stringify(metrics2026));
    localStorage.setItem("sunhouse_metrics_2026_v2", JSON.stringify(metrics2026));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(metrics2026);
      if (currentJson === lastSavedMetrics2026Ref.current) return;
      lastSavedMetrics2026Ref.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyMetrics(2026, metrics2026), 1500);
      return () => clearTimeout(timer);
    }
  }, [metrics2026]);

  useEffect(() => {
    localStorage.setItem("sunhouse_monthly_targets", JSON.stringify(monthlyTargets));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(monthlyTargets);
      if (currentJson === lastSavedTargetsRef.current) return;
      lastSavedTargetsRef.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyTargets(monthlyTargets), 1500);
      return () => clearTimeout(timer);
    }
  }, [monthlyTargets]);

  useEffect(() => {
    localStorage.setItem("sunhouse_monthly_plan_v2", JSON.stringify(monthlyPlan));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(monthlyPlan);
      if (currentJson === lastSavedPlanRef.current) return;
      lastSavedPlanRef.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyPlan(monthlyPlan), 1500);
      return () => clearTimeout(timer);
    }
  }, [monthlyPlan]);

  useEffect(() => {
    localStorage.setItem("sunhouse_gas_daily_reports_v2", JSON.stringify(gasDailyReports));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(gasDailyReports);
      if (currentJson === lastSavedGasRef.current) return;
      lastSavedGasRef.current = currentJson;
      const timer = setTimeout(() => storage.saveGasDailyReports(gasDailyReports), 1500);
      return () => clearTimeout(timer);
    }
  }, [gasDailyReports]);

  useEffect(() => {
    localStorage.setItem("sunhouse_assembly_daily_reports_v2", JSON.stringify(assemblyDailyReports));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(assemblyDailyReports);
      if (currentJson === lastSavedAssemblyRef.current) return;
      lastSavedAssemblyRef.current = currentJson;
      const timer = setTimeout(() => storage.saveAssemblyDailyReports(assemblyDailyReports), 1500);
      return () => clearTimeout(timer);
    }
  }, [assemblyDailyReports]);

  useEffect(() => {
    if (!isLoadedRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("sunhouse_production_logs_v2", JSON.stringify(productionLogs));
      } catch (e) {}
    }, 600);
    return () => clearTimeout(timer);
  }, [productionLogs]);

  useEffect(() => {
    if (!isLoadedRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("sunhouse_products_v2", JSON.stringify(products));
      } catch (e) {}
    }, 600);
    return () => clearTimeout(timer);
  }, [products]);

  useEffect(() => {
    localStorage.setItem("sunhouse_monthly_scrap_v2", JSON.stringify(monthlyScrap));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(monthlyScrap);
      if (currentJson === lastSavedMonthlyScrapRef.current) return;
      lastSavedMonthlyScrapRef.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyScrapReport(monthlyScrap), 1500);
      return () => clearTimeout(timer);
    }
  }, [monthlyScrap]);

  useEffect(() => {
    localStorage.setItem("sunhouse_weekly_scrap_v2", JSON.stringify(weeklyScrap));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(weeklyScrap);
      if (currentJson === lastSavedWeeklyScrapRef.current) return;
      lastSavedWeeklyScrapRef.current = currentJson;
      const timer = setTimeout(() => storage.saveWeeklyScrapReport(weeklyScrap), 1500);
      return () => clearTimeout(timer);
    }
  }, [weeklyScrap]);

  useEffect(() => {
    localStorage.setItem("sunhouse_weekly_dclr_error_v2", JSON.stringify(weeklyDclrError));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(weeklyDclrError);
      if (currentJson === lastSavedWeeklyDclrRef.current) return;
      lastSavedWeeklyDclrRef.current = currentJson;
      const timer = setTimeout(() => storage.saveWeeklyDclrErrorRate(weeklyDclrError), 1500);
      return () => clearTimeout(timer);
    }
  }, [weeklyDclrError]);

  useEffect(() => {
    localStorage.setItem("sunhouse_monthly_dclr_error_v2", JSON.stringify(monthlyDclrError));
    if (isLoadedRef.current) {
      const currentJson = JSON.stringify(monthlyDclrError);
      if (currentJson === lastSavedMonthlyDclrRef.current) return;
      lastSavedMonthlyDclrRef.current = currentJson;
      const timer = setTimeout(() => storage.saveMonthlyDclrErrorRate(monthlyDclrError), 1500);
      return () => clearTimeout(timer);
    }
  }, [monthlyDclrError]);

  useEffect(() => {
    if (isRemoteSyncRef.current || !isLoadedRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("sunhouse_declared_imeis", JSON.stringify(declaredImeis));
      } catch (e) {}
    }, 600);
    return () => clearTimeout(timer);
  }, [declaredImeis]);

  useEffect(() => {
    if (isRemoteSyncRef.current || !isLoadedRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("sunhouse_scanned_imeis", JSON.stringify(scannedImeis));
      } catch (e) {}
    }, 600);
    return () => clearTimeout(timer);
  }, [scannedImeis]);

  // Đồng bộ số liệu lịch sử các tháng từ toàn bộ danh sách nhật ký ca
  const syncHistoricalMetricsWithLogs = useCallback((currentLogs: ProductionLog[]) => {
    syncHistoryRef.current = syncHistoricalMetricsWithLogs;
    const yearMonthMap: { [year: number]: { [month: number]: ProductionLog[] } } = {
      2025: {},
      2026: {},
    };

    currentLogs.forEach((log) => {
      const parts = log.date.split("-");
      if (parts.length >= 2) {
        const yr = parseInt(parts[0], 10);
        const mo = parseInt(parts[1], 10);
        if (yr === 2025 || yr === 2026) {
          if (!yearMonthMap[yr][mo]) {
            yearMonthMap[yr][mo] = [];
          }
          yearMonthMap[yr][mo].push(log);
        }
      }
    });

    const updateYearMetrics = (year: 2025 | 2026, setMetrics: React.Dispatch<React.SetStateAction<MonthlyMetric[]>>) => {
      setMetrics((prevMetrics) => {
        const updated = prevMetrics.map((m) => {
          if (year === 2026 && m.month <= 9) {
            let res = { ...m };
            if (m.month === 1) { res.laborProductivityPercent = 90.14; res.productionMandays = 1790.86; res.equivalentProducts = 14577; res.actualProducts = 12747; }
            else if (m.month === 2) { res.laborProductivityPercent = 96.69; res.productionMandays = 1277.2; res.equivalentProducts = 11151; res.actualProducts = 7704; }
            else if (m.month === 3) { res.laborProductivityPercent = 93.95; res.productionMandays = 2770.55; res.equivalentProducts = 23503; res.actualProducts = 16609; }
            else if (m.month === 4) { res.laborProductivityPercent = 94.41; res.productionMandays = 2416.591; res.equivalentProducts = 20601; res.actualProducts = 15070; }
            else if (m.month === 5) { res.laborProductivityPercent = 108.4; res.productionMandays = 2498.403; res.equivalentProducts = 24456; res.actualProducts = 13311; }
            else if (m.month === 6) { res.laborProductivityPercent = 131.6; res.productionMandays = 1848; res.equivalentProducts = 21962; res.actualProducts = 13000; }
            else if (m.month === 7) { res.laborProductivityPercent = 135.5; res.productionMandays = 1408; res.equivalentProducts = 17233; res.actualProducts = 13025; }
            else if (m.month === 8) { res.laborProductivityPercent = 133.6; res.productionMandays = 1625; res.equivalentProducts = 19601; res.actualProducts = 12615; }
            else if (m.month === 9) { res.laborProductivityPercent = 130.98; res.productionMandays = 1916.46; res.equivalentProducts = 22667; res.actualProducts = 15456; }
            return res;
          }
          // Giữ nguyên số liệu tháng đã được cập nhật thủ công (ví dụ: Tháng 10/2026)
          if (m.manualOverride) {
            return m;
          }
          const monthLogs = yearMonthMap[year]?.[m.month];
          if (!monthLogs || monthLogs.length === 0) {
            return m;
          }
          const totalActual = monthLogs.reduce((acc, curr) => acc + (curr.actualUnits || 0), 0);
          const totalEq = monthLogs.reduce((acc, curr) => acc + (curr.equivalentProducts || 0), 0);

          // Tính công lao động thực tế duy nhất theo ca và chuyền
          const uniqueShiftWorkersMap: { [key: string]: number } = {};
          monthLogs.forEach((log) => {
            const key = `${log.date}_${log.shift}_${log.lineId}`;
            uniqueShiftWorkersMap[key] = Math.max(uniqueShiftWorkersMap[key] || 0, log.workersCount || 0);
          });
          const totalMandays = Object.values(uniqueShiftWorkersMap).reduce((acc, val) => acc + (val || 0), 0);

          const calculatedProductivity = (totalMandays > 0 && !Number.isNaN(Number(totalEq)))
            ? Number(((totalEq / totalMandays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2))
            : (filterDivision === "ALL" ? m.laborProductivityPercent : null);

          return {
            ...m,
            actualProducts: totalActual,
            equivalentProducts: totalEq,
            productionMandays: totalMandays,
            laborProductivityPercent: calculatedProductivity,
          };
        });
        return updated;
      });
    };

    if (Object.keys(yearMonthMap[2026]).length > 0) {
      updateYearMetrics(2026, setMetrics2026);
    }
    if (Object.keys(yearMonthMap[2025]).length > 0) {
      updateYearMetrics(2025, setMetrics2025);
    }
  }, []);

  const syncHistoryFromLogs = useCallback(() => {
    syncHistoricalMetricsWithLogs(productionLogs);
    setFormMessage("✅ Đã đồng bộ toàn bộ dữ liệu lịch sử và chỉ tiêu từ Nhật ký ca!");
    setTimeout(() => {
      setFormMessage("");
    }, 3500);
  }, [productionLogs, syncHistoricalMetricsWithLogs]);

  const isRefreshingCloudRef = useRef<boolean>(false);
  const cloudRefreshPromiseRef = useRef<Promise<boolean> | null>(null);
  const todayRefreshInFlightRef = useRef(false);
  const productionSnapshotRef = useRef(productionLogs);
  productionSnapshotRef.current = productionLogs;
  const syncBusy = () => storage.hasPendingProductionWrites() ||
    !!(activeEditingCellRef.current && Date.now() - activeEditingCellRef.current.timestamp < 15000);


  // Hàm tải / làm mới dữ liệu từ Supabase Cloud (chia 2 đợt chống nghẽn kết nối và chống gọi trùng)
  const lastUserInput = useRef(0);
  const refreshFromCloud = useCallback((isDeepSync = false): Promise<boolean> => {
    if (cloudRefreshPromiseRef.current) return cloudRefreshPromiseRef.current;
    isRefreshingCloudRef.current = true;
    const inputAtStart = lastUserInput.current;
    const initialLogs = productionSnapshotRef.current;
    const initialCache = localStorage.getItem("sunhouse_production_logs_v2");
    const operation = (async () => {
    try {
      if (isSupabaseConfigured) {
        setIsInitialLoading(true);
        setSyncStatus('syncing');
        setSyncMessage('Đang lấy dữ liệu máy chủ; số liệu tạm thời từ cache');
      } else {
        setSyncStatus('local');
        setSyncMessage('Chế độ Local (Chưa cấu hình Supabase)');
      }

      // Retain the last confirmed cache and drafts until both cloud datasets load.

      // Đợt 1: Tải các bảng cấu hình / kế hoạch / chỉ tiêu nhẹ trước để UI sẵn sàng nhanh
      if (isSupabaseConfigured && !supabase) throw new Error('Cloud client unavailable');
      const [wave1, wave2] = await Promise.all([
        Promise.allSettled([
          storage.getProducts(true),
          storage.getMonthlyPlan(true),
          storage.getMonthlyTargets(isSupabaseConfigured),
          storage.getMonthlyMetrics(2025, isSupabaseConfigured),
          storage.getMonthlyMetrics(2026, isSupabaseConfigured),
        ]),
        Promise.allSettled([
          storage.getWorkers(isSupabaseConfigured),
          storage.getAttendanceLogs(1000, isSupabaseConfigured),
          storage.getProductionLogs(undefined, true),
          storage.getAllDailyReports(isSupabaseConfigured),
        ]),
      ]);

      const loadedProducts = wave1[0].status === 'fulfilled' ? wave1[0].value : null;
      const loadedPlan = wave1[1].status === 'fulfilled' ? wave1[1].value : null;
      const loadedTargets = wave1[2].status === 'fulfilled' ? wave1[2].value : null;
      const loaded2025 = wave1[3].status === 'fulfilled' ? wave1[3].value : null;
      const loaded2026 = wave1[4].status === 'fulfilled' ? wave1[4].value : null;

      const loadedWorkers = wave2[0].status === 'fulfilled' ? wave2[0].value : null;
      const loadedAttendance = wave2[1].status === 'fulfilled' ? wave2[1].value : null;
      let loadedLogs = wave2[2].status === 'fulfilled' ? wave2[2].value : null;
      const allDaily = wave2[3].status === 'fulfilled' ? wave2[3].value : null;

      if (isSupabaseConfigured && (wave1[0].status !== 'fulfilled' || wave1[1].status !== 'fulfilled' || wave2[2].status !== 'fulfilled' || !allDaily)) {
        throw new Error('Chưa xác nhận đồng bộ đầy đủ kế hoạch, nhật ký và báo cáo ngày');
      }
      // Optional snapshots can be absent or temporarily unavailable. Apply confirmed core
      // data, preserve those local values, and report partial success instead of blocking startup.
      const partialCloud = isSupabaseConfigured && [...wave1, ...wave2].some(result => result.status !== 'fulfilled');
      if (syncBusy() || inputAtStart !== lastUserInput.current || initialLogs !== productionSnapshotRef.current ||
          initialCache !== localStorage.getItem("sunhouse_production_logs_v2")) {
        throw new Error('Có nhật ký đang thay đổi; giữ nguyên dữ liệu trên máy và đồng bộ lại sau');
      }

      // Reload must never silently replace quantities already recorded for past days.
      // Compare only an existing cache, never seeded demo data on a clean installation.
      if (loadedLogs && isSupabaseConfigured) {
        const raw = localStorage.getItem("sunhouse_production_logs_v2");
        const prior: ProductionLog[] = raw ? JSON.parse(raw) : [];
        const checked = reconcileHistoricalSnapshot(Array.isArray(prior) ? prior : [], loadedLogs, storage.getTodayDateString());
        // Never feed a reconciled local working copy back into reports. Keep a
        // separate recovery copy of displaced records before replacing the cache.
        const localRows = checked.conflicts.map(c => c.local).filter(Boolean);
        if (localRows.length) {
          const key = 'sunhouse_local_conflict_archive_v1';
          const archive = JSON.parse(localStorage.getItem(key) || '[]');
          if (!Array.isArray(archive)) throw new Error('Invalid local recovery archive');
          const seen = new Set(archive.map(row => JSON.stringify(row)));
          for (const row of localRows) {
            const signature = JSON.stringify(row);
            if (!seen.has(signature)) { archive.push(row); seen.add(signature); }
          }
          localStorage.setItem(key, JSON.stringify(archive));
        }
        localStorage.setItem('sunhouse_production_logs_v2', JSON.stringify(loadedLogs));
        conflictRef.current = [];
        setHistoricalConflicts([]);
      }

      // Commit the local cache only when the critical cloud reads have all completed.
      try {
        if (loadedProducts) localStorage.setItem("sunhouse_products_v2", JSON.stringify(loadedProducts));
        if (loadedPlan) localStorage.setItem("sunhouse_monthly_plan_v2", JSON.stringify(loadedPlan));
        if (loadedLogs && !isSupabaseConfigured) localStorage.setItem("sunhouse_production_logs_v2", JSON.stringify(loadedLogs));
        if (loadedWorkers) localStorage.setItem("sunhouse_workers", JSON.stringify(loadedWorkers));
        if (loadedAttendance) localStorage.setItem("sunhouse_attendance_logs", JSON.stringify(loadedAttendance));
        if (loadedTargets) localStorage.setItem("sunhouse_monthly_targets_v2", JSON.stringify(loadedTargets));
        if (loaded2025) localStorage.setItem("sunhouse_metrics_2025_v2", JSON.stringify(loaded2025));
        if (loaded2026) localStorage.setItem("sunhouse_metrics_2026_v2", JSON.stringify(loaded2026));
      } catch (cacheError) { console.warn("Local cache unavailable", cacheError); }

      // Cập nhật State & Local Cache đồng nhất
      if (loadedWorkers) setWorkers(loadedWorkers);
      if (loadedAttendance) setAttendanceLogs(loadedAttendance);
      if (loadedProducts) setProducts(loadedProducts);
      
      if (loadedLogs) {
        setProductionLogs(loadedLogs);
        // Monthly metrics are loaded from the server below; never auto-save recalculated
        // historical figures during a read-only refresh.

      }
      
      if (loadedPlan) {
        lastSavedPlanRef.current = JSON.stringify(loadedPlan);
        setMonthlyPlan(loadedPlan);
      }
      if (loadedTargets) {
        lastSavedTargetsRef.current = JSON.stringify(loadedTargets);
        setMonthlyTargets(loadedTargets);
      }
      
      if (loaded2025) {
        lastSavedMetrics2025Ref.current = JSON.stringify(loaded2025);
        setMetrics2025(loaded2025);
      }
      
      if (loaded2026) {
        const guarded2026 = loaded2026.map(m => {
          if (m.year === 2026) {
            if (m.month === 1) return { ...m, laborProductivityPercent: 90.14, productionMandays: 1790.86, equivalentProducts: 14577, actualProducts: 12747 };
            if (m.month === 2) return { ...m, laborProductivityPercent: 96.69, productionMandays: 1277.2, equivalentProducts: 11151, actualProducts: 7704 };
            if (m.month === 3) return { ...m, laborProductivityPercent: 93.95, productionMandays: 2770.55, equivalentProducts: 23503, actualProducts: 16609 };
            if (m.month === 4) return { ...m, laborProductivityPercent: 94.41, productionMandays: 2416.591, equivalentProducts: 20601, actualProducts: 15070 };
            if (m.month === 5) return { ...m, laborProductivityPercent: 108.4, productionMandays: 2498.403, equivalentProducts: 24456, actualProducts: 13311 };
            if (m.month === 6) return { ...m, laborProductivityPercent: 131.6, productionMandays: 1848, equivalentProducts: 21962, actualProducts: 13000 };
            if (m.month === 7) return { ...m, laborProductivityPercent: 135.5, actualProducts: 13025, equivalentProducts: 17233, productionMandays: 1408 };
            if (m.month === 8) return { ...m, laborProductivityPercent: 133.6, actualProducts: 12615, equivalentProducts: 19601, productionMandays: 1625 };
            if (m.month === 9) return { ...m, laborProductivityPercent: 130.98, actualProducts: 15456, equivalentProducts: 22667, productionMandays: 1916.46 };
          }
          return m;
        });
        lastSavedMetrics2026Ref.current = JSON.stringify(guarded2026);
        setMetrics2026(guarded2026);
      }

      if (allDaily?.gas) {
        lastSavedGasRef.current = JSON.stringify(allDaily.gas);
        setGasDailyReports(allDaily.gas);
      }
      if (allDaily?.assembly) {
        lastSavedAssemblyRef.current = JSON.stringify(allDaily.assembly);
        setAssemblyDailyReports(allDaily.assembly);
      }
      
      if (allDaily?.declaredImeis !== undefined && Array.isArray(allDaily.declaredImeis)) {
        const cloudTs = allDaily.declaredImeisUpdatedAt ? new Date(allDaily.declaredImeisUpdatedAt).getTime() : 0;
        lastDeclaredImeisActionTimeRef.current = Math.max(lastDeclaredImeisActionTimeRef.current, cloudTs);
        setDeclaredImeis(allDaily.declaredImeis);
        localStorage.setItem('sunhouse_declared_imeis', JSON.stringify(allDaily.declaredImeis));
        localStorage.setItem('sunhouse_declared_imeis_ts', String(lastDeclaredImeisActionTimeRef.current));
      }

      if (allDaily?.scannedImeis !== undefined && Array.isArray(allDaily.scannedImeis)) {
        const cloudTs = allDaily.scannedImeisUpdatedAt ? new Date(allDaily.scannedImeisUpdatedAt).getTime() : 0;
        lastScannedImeisActionTimeRef.current = Math.max(lastScannedImeisActionTimeRef.current, cloudTs);
        setScannedImeis(allDaily.scannedImeis);
        localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(allDaily.scannedImeis));
        localStorage.setItem('sunhouse_scanned_imeis_ts', String(lastScannedImeisActionTimeRef.current));
      }

      if (allDaily?.monthlyScrap) {
        lastSavedMonthlyScrapRef.current = JSON.stringify(allDaily.monthlyScrap);
        setMonthlyScrap(allDaily.monthlyScrap);
      }
      if (allDaily?.weeklyScrap) {
        lastSavedWeeklyScrapRef.current = JSON.stringify(allDaily.weeklyScrap);
        setWeeklyScrap(allDaily.weeklyScrap);
      }
      if (allDaily?.weeklyDclr) {
        lastSavedWeeklyDclrRef.current = JSON.stringify(allDaily.weeklyDclr);
        setWeeklyDclrError(allDaily.weeklyDclr);
      }
      if (allDaily?.monthlyDclr) {
        lastSavedMonthlyDclrRef.current = JSON.stringify(allDaily.monthlyDclr);
        setMonthlyDclrError(allDaily.monthlyDclr);
      }

      if (isDeepSync && conflictRef.current.length === 0 && !partialCloud) {
        setFormMessage("✅ Đã xác nhận dữ liệu máy chủ trên máy này; đang thông báo các máy khác tải lại.");
        storage.sendSyncSignal(); // Phát tín hiệu để các máy khác cũng tự động làm mới
        setTimeout(() => setFormMessage(""), 4000);
      }

      setTimeout(() => { isLoadedRef.current = true; }, 400);
      setIsInitialLoading(false);
      if (isSupabaseConfigured) {
        if (!conflictRef.current.length && !partialCloud) setLastCloudSyncAt(Date.now());
        setSyncStatus(conflictRef.current.length || partialCloud ? 'error' : 'synced');
        setSyncMessage(conflictRef.current.length ? `CẦN ĐỐI CHIẾU ${conflictRef.current.length} nhật ký lịch sử: giữ số trên máy, không ghi đè máy chủ`
          : partialCloud ? 'Đã tải kế hoạch và nhật ký; một số bảng bổ sung chưa xác nhận, giữ dữ liệu trên máy'
          : 'Đã đồng bộ trực tuyến với Supabase');
      }
      return conflictRef.current.length === 0 && !partialCloud;
    } catch (err: any) {
      console.warn('[Supabase] Lỗi khi nạp dữ liệu từ Cloud:', err?.message || err);
      setTimeout(() => { isLoadedRef.current = true; }, 400);
      setIsInitialLoading(false);
      setSyncStatus(isSupabaseConfigured ? 'error' : 'local');
      setSyncMessage(isSupabaseConfigured ? 'Chưa xác nhận đồng bộ đầy đủ; giữ nguyên dữ liệu trên máy' : 'Đang dùng bộ nhớ máy cục bộ');
      return false;
    } finally {
      isRefreshingCloudRef.current = false;
    }
    })();
    cloudRefreshPromiseRef.current = operation;
    void operation.finally(() => {
      if (cloudRefreshPromiseRef.current === operation) cloudRefreshPromiseRef.current = null;
    });
    return operation;
  }, [isSupabaseConfigured]);

  // Explicit, per-row read-only acceptance after a manager verifies the original report.
  // This changes the local view, never the server record.
  const acceptHistoricalCloudRow = (id: string) => {
    const conflict = conflictRef.current.find(c => c.id === id);
    if (!conflict || !window.confirm(`Chấp nhận số liệu máy chủ của ${conflict.product}, ${conflict.date}, sau khi đã đối chiếu báo cáo gốc? Chỉ thay đổi bản xem trên máy, không ghi máy chủ.`)) return;
    const current = productionLogs.filter(l => l.id !== id);
    if (conflict.cloud) current.push(conflict.cloud as ProductionLog);
    try { localStorage.setItem("sunhouse_production_logs_v2", JSON.stringify(current)); }
    catch { setFormMessage("Không thể lưu kết quả đối chiếu trên máy. Chưa chấp nhận dòng này."); return; }
    conflictRef.current = conflictRef.current.filter(c => c.id !== id);
    setHistoricalConflicts(conflictRef.current);
    setProductionLogs(current);
    setSyncStatus(conflictRef.current.length ? 'error' : 'local');
    setSyncMessage(conflictRef.current.length ? `Cần đối chiếu ${conflictRef.current.length} nhật ký lịch sử` : 'Đã đối chiếu trên máy; tải lại để xác nhận máy chủ');
  };

  const handleDeepSync = () => {
    refreshFromCloud(true);
  };

  // Tải lại danh sách nhân sự trực tiếp từ Supabase Cloud
  const fetchWorkers = useCallback(async () => {
    try {
      const fresh = await storage.getWorkers();
      if (fresh) {
        setWorkers(fresh);
      }
    } catch (err: any) {
      console.warn('[Realtime] Lỗi khi nạp danh sách workers:', err?.message || err);
    }
  }, []);

  // Khởi chạy khi khởi động ứng dụng & Đăng ký Realtime
  useEffect(() => {
    // Do not discard unsaved drafts during startup or deployment.

    // Tải ngầm từ Cloud sau khi đã hiển thị tức thì giao diện từ localStorage cache (0ms delay)
    let autoTimer: ReturnType<typeof setTimeout> | undefined;
    let lastAccess = 0;
    let attempts = 0;
    const noteInput = () => { lastUserInput.current = Date.now(); };
    const schedule = (delay: number) => {
      if (autoTimer) clearTimeout(autoTimer);
      autoTimer = setTimeout(async () => {
        if (isRealtimeUnmounted || document.hidden) return;
        if (isSupabaseConfigured && !navigator.onLine) {
          isLoadedRef.current = true;
          setIsInitialLoading(false);
          setSyncStatus('error');
          setSyncMessage('Mất kết nối. Sẽ tự tải lại Cloud khi có mạng.');
          return;
        }
        const field = document.activeElement;
        if (syncBusy() || Date.now() - lastUserInput.current < 3000 ||
            (lastUserInput.current > 0 && field?.matches('input, textarea, [contenteditable=true]') && Date.now() - lastUserInput.current < 15000)) {
          schedule(2000); return;
        }
        lastAccess = Date.now();
        const ok = await refreshFromCloud().catch(() => false);
        if (!isRealtimeUnmounted && !ok && navigator.onLine && attempts < 3) {
          attempts++;
          schedule(5000 * attempts);
        }
      }, delay);
    };
    const returned = (event: Event) => {
      if (document.hidden || !isSupabaseConfigured) return;
      if (event.type === 'focus' && Date.now() - lastAccess < 5000) return;
      attempts = 0;
      schedule(350);
    };
    window.addEventListener('input', noteInput, true);
    window.addEventListener('online', returned);
    window.addEventListener('pageshow', returned);
    window.addEventListener('focus', returned);
    document.addEventListener('visibilitychange', returned);
    schedule(150);
    let isRealtimeUnmounted = false;
    const pendingLogUpsertIds = new Set<string>();
    const pendingLogDeleteIds = new Set<string>();
    let pendingLogFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const tableRefreshTimers: Record<string, ReturnType<typeof setTimeout>> = {};
    let syncSignalTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleTableRefresh = (key: string, fn: () => void | Promise<void>, delayMs = 300) => {
      if (tableRefreshTimers[key]) {
        clearTimeout(tableRefreshTimers[key]);
      }
      tableRefreshTimers[key] = setTimeout(() => {
        delete tableRefreshTimers[key];
        if (!isRealtimeUnmounted) {
          Promise.resolve(fn()).catch((err) => {
            console.warn('[Realtime] Lỗi đồng bộ batch:', key, err);
          });
        }
      }, delayMs);
    };

    const applyLogsBatchToStateAndForm = (incomingList: ProductionLog[]) => {
      if (incomingList.length === 0) return;
      const incomingById = new Map<string, ProductionLog>();
      for (const inc of incomingList) {
        if (inc?.id) incomingById.set(inc.id, inc);
      }
      if (incomingById.size === 0) return;

      setProductionLogs((prev) => {
        const updated = prev.map((l) => {
          const inc = incomingById.get(l.id);
          return inc ? { ...l, ...inc } : l;
        });
        const existingIds = new Set(prev.map((l) => l.id));
        const additions: ProductionLog[] = [];
        incomingById.forEach((inc, id) => {
          if (!existingIds.has(id)) additions.push(inc);
        });
        return additions.length > 0 ? [...additions, ...updated] : updated;
      });

      const currentFormDate = formDateRef.current;
      const matchingFormLogs = incomingList.filter((inc) => inc.date === currentFormDate && inc.hourlyActuals);
      if (matchingFormLogs.length > 0) {
        const prodIndex = new Map<string, string>();
        for (const p of products) {
          prodIndex.set(p.id, p.id);
          if (p.code) prodIndex.set(p.code, p.id);
          if (p.name) {
            const mc = getProductModelCode(p.name);
            if (mc && !prodIndex.has(mc)) prodIndex.set(mc, p.id);
          }
        }
        const hourlyUpdatesByProdId = new Map<string, Record<string, any>>();
        for (const inc of matchingFormLogs) {
          const targetProdId = prodIndex.get(inc.productId) || inc.productId;
          hourlyUpdatesByProdId.set(targetProdId, {
            ...(hourlyUpdatesByProdId.get(targetProdId) || {}),
            ...inc.hourlyActuals,
          });
        }
        setFormModelItems((prevItems) => {
          let anyItemChanged = false;
          const nextItems = prevItems.map((it) => {
            const mergedIncoming = hourlyUpdatesByProdId.get(it.productId);
            if (!mergedIncoming) return it;
            const nextHourly = { ...it.hourlyActuals };
            let changed = false;
            const active = activeEditingCellRef.current;
            const activeSlotNorm = active?.slotName ? String(active.slotName).replace(/\s+/g, '').toUpperCase() : '';
            const isActiveForItem = !!(
              active &&
              (active.id === it.id || active.id === it.productId) &&
              activeSlotNorm &&
              Date.now() - active.timestamp < 15000
            );
            Object.entries(mergedIncoming).forEach(([slotK, slotVal]) => {
              if (!isValidHourlySlot(slotK)) return;
              const cleanK = String(slotK).replace(/\s+/g, '').toUpperCase();
              if (isActiveForItem && activeSlotNorm === cleanK) return;
              const numVal = Number(slotVal) || 0;
              if (nextHourly[slotK] !== numVal) {
                nextHourly[slotK] = numVal;
                changed = true;
              }
            });
            if (changed) {
              anyItemChanged = true;
              return { ...it, hourlyActuals: nextHourly };
            }
            return it;
          });
          return anyItemChanged ? nextItems : prevItems;
        });
      }
    };

    const scheduleLogQueueFlush = () => {
      if (pendingLogFlushTimer) clearTimeout(pendingLogFlushTimer);
      pendingLogFlushTimer = setTimeout(async () => {
        pendingLogFlushTimer = null;
        if (isRealtimeUnmounted) return;
        const deleteIds = Array.from(pendingLogDeleteIds);
        const upsertIds = Array.from(pendingLogUpsertIds);
        pendingLogDeleteIds.clear();
        pendingLogUpsertIds.clear();

        if (deleteIds.length > 0) {
          const deleted = new Set(deleteIds);
          const today = storage.getTodayDateString();
          const historicalDelete = productionSnapshotRef.current.some(l => deleted.has(l.id) && l.date !== today);
          if (historicalDelete) { scheduleTableRefresh('production_logs_full', async () => { await refreshFromCloud(); }); }
          else if (!syncBusy() && !isRefreshingCloudRef.current) {
            setProductionLogs(prev => prev.filter(l => l.date !== today || !deleted.has(l.id)));
          }
        }
        if (upsertIds.length > 0) {
          try {
            const freshLogs = upsertIds.length === 1
              ? await storage.getProductionLogById(upsertIds[0]).then((r) => (r ? [r] : []))
              : await storage.getProductionLogsByIds(upsertIds);
            if (!isRealtimeUnmounted && freshLogs.length > 0) {
              const today = storage.getTodayDateString();
              if (freshLogs.some(l => l.date !== today)) {
                scheduleTableRefresh('production_logs_full', async () => { await refreshFromCloud(); });
                return;
              }
              if (!syncBusy() && !isRefreshingCloudRef.current) applyLogsBatchToStateAndForm(freshLogs);
              // If editing/refreshing, the next scoped heartbeat reconciles today safely.
            }
          } catch (err) {
            console.warn('[Realtime] Lỗi tải batch production_logs:', err);
          }
        }
      }, 250);
    };

    // 1. Đăng ký Realtime đa bảng với cơ chế Update State trực tiếp từ Payload (Egress = 0 khi nhận thay đổi)
    const unsubscribe = storage.subscribeToRealtime({
      // (1) Bảng workers: Cập nhật state trực tiếp
      onWorkersChange: (payload) => {
        const mapPayloadToWorker = (row: any): Worker => {
          const id = String(row.id || row.worker_code || '');
          return {
            id,
            name: String(row.name || row.full_name || ''),
            division: (row.division || row.department || 'RO') as WorkerDivision,
            type: (row.type || row.status || 'OFFICIAL') as WorkerType,
            qrCode: String(row.qr_code || row.worker_code || id),
            imageUrl: row.image_url || undefined,
          };
        };

        if (payload.eventType === 'INSERT' && payload.new) {
          const newWorker = mapPayloadToWorker(payload.new);
          if (newWorker.id) {
            setWorkers((prev) => {
              if (prev.some((w) => w.id === newWorker.id)) {
                return prev.map((w) => (w.id === newWorker.id ? { ...w, ...newWorker } : w));
              }
              return [newWorker, ...prev];
            });
          }
        } else if (payload.eventType === 'UPDATE' && payload.new) {
          const updatedWorker = mapPayloadToWorker(payload.new);
          if (updatedWorker.id) {
            setWorkers((prev) => {
              const exists = prev.some((w) => w.id === updatedWorker.id);
              if (exists) {
                return prev.map((w) => (w.id === updatedWorker.id ? { ...w, ...updatedWorker } : w));
              }
              return [updatedWorker, ...prev];
            });
          }
        } else if (payload.eventType === 'DELETE') {
          const deleteId = String(payload.old?.id || (payload.old as any)?.worker_code || '');
          if (deleteId) {
            setWorkers((prev) => prev.filter((w) => w.id !== deleteId));
          }
        }
      },

      // (2) Bảng products: Cập nhật state trực tiếp
      onProductsChange: (payload) => {
        const mapPayloadToProduct = (row: any): ProductDefinition => ({
          id: String(row.id || ''),
          name: String(row.name || ''),
          group: (row.group || 'MLN') as ProductGroup,
          code: String(row.code || ''),
          factor: Number(row.factor ?? 1),
          price: row.price !== null && row.price !== undefined ? Number(row.price) : undefined,
          description: String(row.description || ''),
        });

        if (payload.eventType === 'INSERT' && payload.new) {
          const newProd = mapPayloadToProduct(payload.new);
          if (newProd.id && !isCorruptedLogProduct(newProd)) {
            setProducts((prev) => {
              if (prev.some((p) => p.id === newProd.id)) {
                return prev.map((p) => (p.id === newProd.id ? { ...p, ...newProd } : p));
              }
              return deduplicateProductDefinitions([...prev, newProd]);
            });
          }
        } else if (payload.eventType === 'UPDATE' && payload.new) {
          const updatedProd = mapPayloadToProduct(payload.new);
          if (updatedProd.id && !isCorruptedLogProduct(updatedProd)) {
            setProducts((prev) => {
              const exists = prev.some((p) => p.id === updatedProd.id);
              if (exists) {
                return prev.map((p) => (p.id === updatedProd.id ? { ...p, ...updatedProd } : p));
              }
              return deduplicateProductDefinitions([...prev, updatedProd]);
            });
          }
        } else if (payload.eventType === 'DELETE') {
          const deleteId = String(payload.old?.id || '');
          if (deleteId) {
            setProducts((prev) => prev.filter((p) => p.id !== deleteId));
          }
        }
      },

      // (3) Bảng production_logs: Cập nhật state trực tiếp
      onProductionLogsChange: (payload) => {
        const mapPayloadToProductionLog = (row: any): ProductionLog => {
          const hw = row.hourly_workers || row.hourlyWorkers || {};
          let official = row.hourly_official_workers || row.hourlyOfficialWorkers || hw["__official"];
          let seasonal = row.hourly_seasonal_workers || row.hourlySeasonalWorkers || hw["__seasonal"];
          
          const cleanedHw = { ...hw };
          delete cleanedHw["__official"];
          delete cleanedHw["__seasonal"];

          return {
            id: String(row.id || ''),
            date: String(row.date || ''),
            lineId: String(row.line_id || row.lineId || ''),
            lineName: String(row.line_name || row.lineName || ''),
            productId: String(row.product_id || row.productId || ''),
            productName: String(row.product_name || row.productName || ''),
            productGroup: (row.product_group || row.productGroup || 'MLN') as ProductGroup,
            actualUnits: Number(row.actual_units ?? row.actualUnits ?? 0),
            workersCount: Number(row.workers_count ?? row.workersCount ?? 0),
            officialWorkers: row.official_workers !== null && row.official_workers !== undefined ? Number(row.official_workers) : undefined,
            seasonalWorkers: row.seasonal_workers !== null && row.seasonal_workers !== undefined ? Number(row.seasonal_workers) : undefined,
            equivalentFactor: Number(row.equivalent_factor ?? row.equivalentFactor ?? 1),
            equivalentProducts: Number(row.equivalent_products ?? row.equivalentProducts ?? 0),
            laborProductivityPercent: Number(row.labor_productivity_percent ?? row.laborProductivityPercent ?? 0),
            shift: (row.shift || 'Ca HC (08:00 - 17:00)') as ProductionLog['shift'],
            technicianName: String(row.technician_name || row.technicianName || ''),
            hourlyActuals: row.hourly_actuals || row.hourlyActuals || {},
            hourlyWorkers: cleanedHw,
            hourlyOfficialWorkers: official || {},
            hourlySeasonalWorkers: seasonal || {},
          };
        };

        if (payload.eventType === 'INSERT' && payload.new) {
          const newLog = mapPayloadToProductionLog(payload.new);
          if (newLog.id) {
            setProductionLogs((prev) => {
              if (prev.some((l) => l.id === newLog.id)) {
                return prev.map((l) => (l.id === newLog.id ? { ...l, ...newLog } : l));
              }
              return [newLog, ...prev];
            });
          }
        } else if (payload.eventType === 'UPDATE' && payload.new) {
          const updatedLog = mapPayloadToProductionLog(payload.new);
          if (updatedLog.id) {
            setProductionLogs((prev) => {
              const exists = prev.some((l) => l.id === updatedLog.id);
              if (exists) {
                return prev.map((l) => (l.id === updatedLog.id ? { ...l, ...updatedLog } : l));
              }
              return [updatedLog, ...prev];
            });
          }
        } else if (payload.eventType === 'DELETE') {
          const deleteId = String(payload.old?.id || '');
          if (deleteId) {
            setProductionLogs((prev) => prev.filter((l) => l.id !== deleteId));
          }
        }

        // 3. ĐỒNG BỘ REALTIME GRANULAR CHO MA TRẬN NHẬT KÝ CA (CHỈ CẬP NHẬT ĐÚNG Ô ĐÓ, KHÔNG FETCH LẠI CẢ MA TRẬN):
        if ((payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') && payload.new) {
          const row = payload.new;
          const rowDate = row.work_date || row.date;
          const rowProdCode = row.product_code || row.productId || row.product_id;
          const rowShift = row.shift;
          const rowQty = Number(row.quantity ?? row.actual_units ?? 0);

          if (rowDate === formDateRef.current && rowProdCode) {
            const cleanShift = rowShift ? String(rowShift).replace(/\s+/g, '').toUpperCase() : '';
            const matchedProd = products.find(
              (p) => p.code === rowProdCode || (p.name && getProductModelCode(p.name) === rowProdCode) || p.id === rowProdCode
            );
            const targetProdId = matchedProd?.id || rowProdCode;

            // Xử lý cập nhật granular theo dòng đơn (work_date, product_code, shift, quantity)
            if (rowShift && isValidHourlySlot(rowShift)) {
              setFormSlots((prevSlots) => {
                const cleanPrev = prevSlots.filter(isValidHourlySlot);
                const hasSlot = cleanPrev.some((s) => s && String(s).replace(/\s+/g, '').toUpperCase() === cleanShift);
                if (!hasSlot) {
                  return [...cleanPrev, rowShift].sort((a, b) => {
                    const hourA = parseInt(a.match(/^(\d+)/)?.[1] || '0', 10);
                    const hourB = parseInt(b.match(/^(\d+)/)?.[1] || '0', 10);
                    return hourA - hourB;
                  });
                }
                return cleanPrev;
              });

              setFormModelItems((prevItems) => {
                const itemIdx = prevItems.findIndex((it) => it.productId === targetProdId);
                if (itemIdx !== -1) {
                  return prevItems.map((it, idx) => {
                    if (idx !== itemIdx) return it;
                    // Bỏ qua nếu ô này đang được người dùng thao tác trong vòng 3s
                    const active = activeEditingCellRef.current;
                    if (
                      active &&
                      (active.id === it.id || active.id === it.productId) &&
                      active.slotName &&
                      String(active.slotName).replace(/\s+/g, '').toUpperCase() === cleanShift &&
                      Date.now() - active.timestamp < 15000
                    ) {
                      return it;
                    }

                    const actualKey = Object.keys(it.hourlyActuals || {}).find(
                      (k) => k && String(k).replace(/\s+/g, '').toUpperCase() === cleanShift
                    ) || rowShift;

                    if (it.hourlyActuals[actualKey] === rowQty) return it;

                    return {
                      ...it,
                      hourlyActuals: {
                        ...it.hourlyActuals,
                        [actualKey]: rowQty,
                      },
                    };
                  });
                } else {
                  return [
                    ...prevItems,
                    {
                      id: `item_${targetProdId}`,
                      productId: targetProdId,
                      dailyPlan: 0,
                      hourlyActuals: {
                        [rowShift]: rowQty,
                      },
                    },
                  ];
                }
              });
            }

            // Xử lý cập nhật standard hourly_actuals JSONB
            if (row.hourly_actuals && typeof row.hourly_actuals === 'object') {
              setFormModelItems((prevItems) => {
                const itemIdx = prevItems.findIndex((it) => it.productId === targetProdId);
                if (itemIdx === -1) return prevItems;
                return prevItems.map((it, idx) => {
                  if (idx !== itemIdx) return it;
                  const nextHourly = { ...it.hourlyActuals };
                  let changed = false;
                  Object.entries(row.hourly_actuals).forEach(([slotK, slotVal]) => {
                    if (isValidHourlySlot(slotK)) {
                      const cleanK = slotK ? String(slotK).replace(/\s+/g, '').toUpperCase() : '';
                      const active = activeEditingCellRef.current;
                      if (
                        active &&
                        (active.id === it.id || active.id === it.productId) &&
                        active.slotName &&
                        String(active.slotName).replace(/\s+/g, '').toUpperCase() === cleanK &&
                        Date.now() - active.timestamp < 15000
                      ) {
                        return;
                      }
                      const numVal = Number(slotVal) || 0;
                      if (nextHourly[slotK] !== numVal) {
                        nextHourly[slotK] = numVal;
                        changed = true;
                      }
                    }
                  });
                  return changed ? { ...it, hourlyActuals: nextHourly } : it;
                });
              });
            }

            // 4. ĐỒNG BỘ NHÂN SỰ REALTIME CHO FORM:
            // Chỉ cập nhật nếu user không đang trong phiên nhập liệu (tránh gián đoạn)
            const off = row.hourly_official_workers || row.hourlyOfficialWorkers;
            const seas = row.hourly_seasonal_workers || row.hourlySeasonalWorkers;
            
            if ((off || seas) && !isSyncingFromExternalRef.current) {
              const isRMA = row.department === "RMA" || row.line_id === "line-rma-03" || row.product_group === "RMA";
              const isBG = row.department === "BG" || row.line_id === "line-bg-02" || row.product_group === "BG";
              const isRO = !isRMA && !isBG;

              if (isRO) {
                if (off) setFormOfficialWorkersRO(prev => ({ ...prev, ...off }));
                if (seas) setFormSeasonalWorkersRO(prev => ({ ...prev, ...seas }));
              } else if (isBG) {
                if (off) setFormOfficialWorkersBG(prev => ({ ...prev, ...off }));
                if (seas) setFormSeasonalWorkersBG(prev => ({ ...prev, ...seas }));
              } else if (isRMA) {
                if (off) setFormOfficialWorkersRMA(prev => ({ ...prev, ...off }));
                if (seas) setFormSeasonalWorkersRMA(prev => ({ ...prev, ...seas }));
              }
            }
          }
        }
      },

      // (4) Bảng attendance_records: Cập nhật state trực tiếp
      onAttendanceChange: (payload) => {
        const mapPayloadToAttendance = (row: any): AttendanceRecord => ({
          id: String(row.id || ''),
          workerId: String(row.worker_id || row.workerId || ''),
          date: String(row.date || ''),
          slot: row.slot || undefined,
          checkInTime: String(row.check_in_time || row.checkInTime || ''),
          checkOutTime: row.check_out_time || row.checkOutTime || undefined,
          scannedDivision: (row.scanned_division || row.scannedDivision || undefined) as WorkerDivision | undefined,
        });

        if (payload.eventType === 'INSERT' && payload.new) {
          const newAtt = mapPayloadToAttendance(payload.new);
          if (newAtt.id) {
            setAttendanceLogs((prev) => {
              if (prev.some((a) => a.id === newAtt.id)) {
                return prev.map((a) => (a.id === newAtt.id ? { ...a, ...newAtt } : a));
              }
              return [...prev, newAtt];
            });
          }
        } else if (payload.eventType === 'UPDATE' && payload.new) {
          const updatedAtt = mapPayloadToAttendance(payload.new);
          if (updatedAtt.id) {
            setAttendanceLogs((prev) => {
              const exists = prev.some((a) => a.id === updatedAtt.id);
              if (exists) {
                return prev.map((a) => (a.id === updatedAtt.id ? { ...a, ...updatedAtt } : a));
              }
              return [...prev, updatedAtt];
            });
          }
        } else if (payload.eventType === 'DELETE') {
          const deleteId = String(payload.old?.id || '');
          if (deleteId) {
            setAttendanceLogs((prev) => prev.filter((a) => a.id !== deleteId));
          }
        }
      },

      // (5) Bảng monthly_plan: Cập nhật state trực tiếp
      onMonthlyPlanChange: (payload) => {
        if (payload.new && payload.new.plan_data) {
          const json = JSON.stringify(payload.new.plan_data);
          if (json !== lastSavedPlanRef.current) {
            lastSavedPlanRef.current = json;
            setMonthlyPlan(payload.new.plan_data);
            localStorage.setItem('sunhouse_monthly_plan_v2', json);
          }
        }
      },

      // (6) Bảng monthly_targets: Cập nhật state trực tiếp
      onMonthlyTargetsChange: (payload) => {
        if (payload.new && payload.new.targets_data) {
          const json = JSON.stringify(payload.new.targets_data);
          if (json !== lastSavedTargetsRef.current) {
            lastSavedTargetsRef.current = json;
            setMonthlyTargets(payload.new.targets_data);
            localStorage.setItem('sunhouse_monthly_targets_v2', json);
          }
        }
      },

      // (7) Bảng monthly_metrics: Cập nhật state trực tiếp
      onMonthlyMetricsChange: (payload) => {
        if (payload.new && payload.new.metrics_data) {
          const yr = Number(payload.new.year);
          const json = JSON.stringify(payload.new.metrics_data);
          if (yr === 2025) {
            if (json !== lastSavedMetrics2025Ref.current) {
              lastSavedMetrics2025Ref.current = json;
              setMetrics2025(payload.new.metrics_data);
              localStorage.setItem('sunhouse_metrics_2025_v2', json);
            }
          } else if (yr === 2026) {
            if (json !== lastSavedMetrics2026Ref.current) {
              lastSavedMetrics2026Ref.current = json;
              setMetrics2026(payload.new.metrics_data);
              localStorage.setItem('sunhouse_metrics_2026_v2', json);
            }
          }
        }
      },

      // (8) Bảng daily_reports (Bếp Gas, Lắp ráp, IMEI, Phế phẩm, Lỗi): Cập nhật state trực tiếp
      onDailyReportsChange: (payload) => {
        if (payload.new && payload.new.report_data) {
          const id = payload.new.id;
          const repType = payload.new.report_type;
          const json = JSON.stringify(payload.new.report_data);
          if (id === 'gas_daily_reports' || repType === 'gas') {
            if (json !== lastSavedGasRef.current) {
              lastSavedGasRef.current = json;
              setGasDailyReports(payload.new.report_data);
              localStorage.setItem('sunhouse_gas_daily_reports_v2', json);
            }
          } else if (id === 'assembly_daily_reports' || repType === 'assembly') {
            if (json !== lastSavedAssemblyRef.current) {
              lastSavedAssemblyRef.current = json;
              setAssemblyDailyReports(payload.new.report_data);
              localStorage.setItem('sunhouse_assembly_daily_reports_v2', json);
            }
          } else if (id === 'monthly_scrap_report' || repType === 'scrap') {
            if (json !== lastSavedMonthlyScrapRef.current) {
              lastSavedMonthlyScrapRef.current = json;
              setMonthlyScrap(payload.new.report_data);
              localStorage.setItem('sunhouse_monthly_scrap_v2', json);
            }
          } else if (id === 'weekly_scrap_report') {
            if (json !== lastSavedWeeklyScrapRef.current) {
              lastSavedWeeklyScrapRef.current = json;
              setWeeklyScrap(payload.new.report_data);
              localStorage.setItem('sunhouse_weekly_scrap_v2', json);
            }
          } else if (id === 'weekly_dclr_error' || repType === 'dclr_error') {
            if (json !== lastSavedWeeklyDclrRef.current) {
              lastSavedWeeklyDclrRef.current = json;
              setWeeklyDclrError(payload.new.report_data);
              localStorage.setItem('sunhouse_weekly_dclr_error_v2', json);
            }
          } else if (id === 'monthly_dclr_error') {
            if (json !== lastSavedMonthlyDclrRef.current) {
              lastSavedMonthlyDclrRef.current = json;
              setMonthlyDclrError(payload.new.report_data);
              localStorage.setItem('sunhouse_monthly_dclr_error_v2', json);
            }
          } else if (id === 'declared_imeis' || repType === 'declared_imei') {
            const rowTs = payload.new.updated_at ? new Date(payload.new.updated_at).getTime() : Date.now();
            if (rowTs >= lastDeclaredImeisActionTimeRef.current) {
              lastDeclaredImeisActionTimeRef.current = rowTs;
              isRemoteSyncRef.current = true;
              const records = Array.isArray(payload.new.report_data) ? payload.new.report_data : [];
              setDeclaredImeis(records);
              localStorage.setItem('sunhouse_declared_imeis', JSON.stringify(records));
              localStorage.setItem('sunhouse_declared_imeis_ts', String(rowTs));
              setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
            }
          } else if (id === 'scanned_imeis' || repType === 'scanned_imei') {
            const rowTs = payload.new.updated_at ? new Date(payload.new.updated_at).getTime() : Date.now();
            if (rowTs >= lastScannedImeisActionTimeRef.current) {
              lastScannedImeisActionTimeRef.current = rowTs;
              isRemoteSyncRef.current = true;
              const records = Array.isArray(payload.new.report_data) ? payload.new.report_data : [];
              setScannedImeis(records);
              localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(records));
              localStorage.setItem('sunhouse_scanned_imeis_ts', String(rowTs));
              setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
            }
          } else if (id?.startsWith('draft_') || repType === 'form_draft') {
            // ĐỒNG BỘ REALTIME TỨC THÌ KHI MÁY KHÁC QUÉT IMEI HOẶC LƯU DRAFT LÊN SUPABASE
            const rawDraft = payload.new.report_data as storage.FormDraftData;
            if (rawDraft?.senderId === storage.CLIENT_SESSION_ID) return;
            const incomingDraft = rawDraft?.updatedAt
              ? rawDraft
              : { ...rawDraft, updatedAt: payload.new.updated_at || new Date().toISOString() };
            applyIncomingDraftSafely(incomingDraft, { saveToLocal: true, replaceItems: true, forceIfNotDirty: true });
          }
        }
      },

      // (8.5) Lắng nghe broadcast quét mã IMEI tức thì từ các máy khác (< 30ms)
      onImeiScannedChange: (payload) => {
        const data = payload?.payload;
        if (!data) return;
        if (data.senderId === storage.CLIENT_SESSION_ID) return;

        // 1. Cập nhật danh sách IMEI đã quét
        if (data.scannedImei) {
          const incomingImei: ScannedImei = data.scannedImei;
          setScannedImeis((prev) => {
            if (prev.some((s) => s.imei.toUpperCase() === incomingImei.imei.toUpperCase())) return prev;
            const updated = [incomingImei, ...prev];
            localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(updated));
            return updated;
          });
        }

        // 2. Lưu bản nháp vào bộ nhớ cục bộ
        if (data.draftData && data.date && data.shift) {
          const draftKey = `sunhouse_draft_${data.date}_${data.shift}`;
          localStorage.setItem(draftKey, JSON.stringify(data.draftData));
          localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(data.draftData));
        }

        // 3. Nếu máy này đang mở đúng Ngày và Ca được quét: CẬP NHẬT TRỰC TIẾP FORM NGAY LẬP TỨC (0ms)
        const isSameDate = String(data.date).trim() === String(formDateRef.current).trim();
        const isSameShift = String(data.shift || '').replace(/\s+/g, '').toUpperCase() === String(formShiftRef.current || '').replace(/\s+/g, '').toUpperCase();

        if (isSameDate && isSameShift) {
          if (data.updatedItems && Array.isArray(data.updatedItems)) {
            setFormModelItems(deduplicateFormModelItems(data.updatedItems, products));
          } else if (data.productId && data.slot) {
            setFormModelItems((prev) =>
              deduplicateFormModelItems(
                prev.map((item) => {
                  if (isSameProduct(item.productId, data.productId, products)) {
                    return {
                      ...item,
                      hourlyActuals: {
                        ...item.hourlyActuals,
                        [data.slot]: data.newQty,
                      },
                    };
                  }
                  return item;
                }),
                products
              )
            );
          }
          setFormMessage(`⚡ Máy khác vừa quét IMEI [${data.imei}] cho [${data.productName || data.productId}] (+1 vào ${data.slot})`);
          setTimeout(() => setFormMessage(''), 4000);
        }

        // 4. Cập nhật productionLogs nếu bản ghi ca này đã tồn tại
        if (data.date && data.shift && data.productId && data.slot) {
          setProductionLogs((prev) => {
            const logIdx = prev.findIndex(
              (l) => l.date === data.date && l.shift === data.shift && isSameProduct(l.productId, data.productId, products)
            );
            if (logIdx !== -1) {
              const cur = prev[logIdx];
              const nextActuals = { ...(cur.hourlyActuals || {}), [data.slot]: data.newQty };
              const nextUnits = Object.values(nextActuals).reduce((sum: number, v: any) => sum + (Number(v) || 0), 0);
              const nextEq = Math.round(Number(nextUnits) * Number(cur.equivalentFactor || 1));
              const updated = {
                ...cur,
                hourlyActuals: nextActuals,
                actualUnits: nextUnits,
                equivalentProducts: nextEq,
              };
              const copy = [...prev];
              copy[logIdx] = updated;
              return copy;
            }
            return prev;
          });
        }
      },

      // (9) Lắng nghe live broadcast thao tác nhập liệu ô trực tiếp từ các máy khác
      onLiveFormChange: (payload) => {
        const data = payload?.payload;
        if (!data || !data.date || !data.shift) return;
        // Bỏ qua nếu tin nhắn xuất phát từ chính phiên trình duyệt / tab này
        if (data.senderId === storage.CLIENT_SESSION_ID) return;

        const isSameDate = String(data.date).trim() === String(formDateRef.current).trim();
        const isSameShift = String(data.shift || '').replace(/\s+/g, '').toUpperCase() === String(formShiftRef.current || '').replace(/\s+/g, '').toUpperCase();

        if (isSameDate && isSameShift) {
          applyIncomingDraftSafely(data, { saveToLocal: false });
        }
      },

      // (10) Lắng nghe broadcast đồng bộ tức thì các bảng khi có thay đổi từ máy/tab khác
      // Đảm bảo dữ liệu đồng nhất 100% giữa các máy trạm với chi phí Egress thấp nhất (chỉ tải đúng dòng thay đổi)
      onTableSyncChange: async (table, extraPayload) => {
        try {
          if (extraPayload?.senderId === storage.CLIENT_SESSION_ID) return;

          if (table === 'production_logs') {
            const action = extraPayload?.action;
            if (action === 'delete' && extraPayload?.id) {
              const delId = String(extraPayload.id);
              pendingLogUpsertIds.delete(delId);
              pendingLogDeleteIds.add(delId);
              scheduleLogQueueFlush();
            } else if (action === 'delete_many' && Array.isArray(extraPayload?.ids)) {
              extraPayload.ids.forEach((rawId: any) => {
                const delId = String(rawId);
                pendingLogUpsertIds.delete(delId);
                pendingLogDeleteIds.add(delId);
              });
              scheduleLogQueueFlush();
            } else if ((action === 'upsert' || action === 'hourly_upsert') && extraPayload?.id) {
              const upId = String(extraPayload.id);
              pendingLogDeleteIds.delete(upId);
              pendingLogUpsertIds.add(upId);
              scheduleLogQueueFlush();
            } else if (action === 'upsert_many' && Array.isArray(extraPayload?.ids) && extraPayload.ids.length > 0) {
              extraPayload.ids.forEach((rawId: any) => {
                const upId = String(rawId);
                pendingLogDeleteIds.delete(upId);
                pendingLogUpsertIds.add(upId);
              });
              scheduleLogQueueFlush();
            } else {
              scheduleTableRefresh('production_logs_full', async () => {
                await refreshFromCloud();
              }, 350);
            }
          } else if (table === 'monthly_plan') {
            if (extraPayload?.data) {
              setMonthlyPlan(extraPayload.data);
            } else {
              scheduleTableRefresh('monthly_plan', async () => {
                const fresh = await storage.getMonthlyPlan();
                if (!isRealtimeUnmounted && fresh && Object.keys(fresh).length > 0) setMonthlyPlan(fresh);
              });
            }
          } else if (table === 'monthly_targets') {
            if (extraPayload?.data) {
              setMonthlyTargets(extraPayload.data);
            } else {
              scheduleTableRefresh('monthly_targets', async () => {
                const fresh = await storage.getMonthlyTargets();
                if (!isRealtimeUnmounted && fresh && Object.keys(fresh).length > 0) setMonthlyTargets(fresh);
              });
            }
          } else if (table === 'monthly_metrics') {
            if (extraPayload?.year && extraPayload?.data) {
              if (extraPayload.year === 2025) setMetrics2025(extraPayload.data);
              if (extraPayload.year === 2026) setMetrics2026(extraPayload.data);
            } else {
              scheduleTableRefresh('monthly_metrics', async () => {
                const [m25, m26] = await Promise.all([
                  storage.getMonthlyMetrics(2025),
                  storage.getMonthlyMetrics(2026),
                ]);
                if (!isRealtimeUnmounted) {
                  if (m25 && m25.length > 0) setMetrics2025(m25);
                  if (m26 && m26.length > 0) setMetrics2026(m26);
                }
              });
            }
          } else if (table === 'scanned_imeis' || extraPayload?.subType === 'scanned_imeis') {
            const senderTs = extraPayload?.timestamp || Date.now();
            if (senderTs >= lastScannedImeisActionTimeRef.current) {
              lastScannedImeisActionTimeRef.current = senderTs;
              isRemoteSyncRef.current = true;
              if (extraPayload?.data !== undefined) {
                const records = Array.isArray(extraPayload.data) ? extraPayload.data : [];
                setScannedImeis(records);
                localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(records));
                localStorage.setItem('sunhouse_scanned_imeis_ts', String(senderTs));
                setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
              } else {
                scheduleTableRefresh('scanned_imeis', async () => {
                  const incoming = await storage.getScannedImeis();
                  if (isRealtimeUnmounted) return;
                  const records = Array.isArray(incoming) ? incoming : [];
                  setScannedImeis(records);
                  localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(records));
                  localStorage.setItem('sunhouse_scanned_imeis_ts', String(senderTs));
                  setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
                });
              }
            }
          } else if (table === 'declared_imeis' || extraPayload?.subType === 'declared_imeis') {
            const senderTs = extraPayload?.timestamp || Date.now();
            if (senderTs >= lastDeclaredImeisActionTimeRef.current) {
              lastDeclaredImeisActionTimeRef.current = senderTs;
              isRemoteSyncRef.current = true;
              if (extraPayload?.data !== undefined) {
                const records = Array.isArray(extraPayload.data) ? extraPayload.data : [];
                setDeclaredImeis(records);
                localStorage.setItem('sunhouse_declared_imeis', JSON.stringify(records));
                localStorage.setItem('sunhouse_declared_imeis_ts', String(senderTs));
                setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
              } else {
                scheduleTableRefresh('declared_imeis', async () => {
                  const incoming = await storage.getDeclaredImeis();
                  if (isRealtimeUnmounted) return;
                  const records = Array.isArray(incoming) ? incoming : [];
                  setDeclaredImeis(records);
                  localStorage.setItem('sunhouse_declared_imeis', JSON.stringify(records));
                  localStorage.setItem('sunhouse_declared_imeis_ts', String(senderTs));
                  setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
                });
              }
            }
          } else if (table === 'daily_reports') {
            if (extraPayload?.subType === 'form_draft') {
              const incomingDraft = extraPayload.data as storage.FormDraftData;
              if (incomingDraft?.senderId === storage.CLIENT_SESSION_ID || extraPayload?.senderId === storage.CLIENT_SESSION_ID) return;
              applyIncomingDraftSafely(incomingDraft, { saveToLocal: true, replaceItems: true, forceIfNotDirty: true });
              return;
            }
            // Gộp các broadcast cập nhật daily_reports dồn dập thành 1 lần tải
            scheduleTableRefresh('daily_reports', async () => {
              const allDaily = await storage.getAllDailyReports(true);
              if (isRealtimeUnmounted) return;
              if (Array.isArray(allDaily.gas)) { lastSavedGasRef.current = JSON.stringify(allDaily.gas); setGasDailyReports(allDaily.gas); }
              if (Array.isArray(allDaily.assembly)) { lastSavedAssemblyRef.current = JSON.stringify(allDaily.assembly); setAssemblyDailyReports(allDaily.assembly); }
              if (Array.isArray(allDaily.declaredImeis)) {
                const cloudTs = allDaily.declaredImeisUpdatedAt ? new Date(allDaily.declaredImeisUpdatedAt).getTime() : 0;
                if (cloudTs >= lastDeclaredImeisActionTimeRef.current) {
                  lastDeclaredImeisActionTimeRef.current = cloudTs;
                  isRemoteSyncRef.current = true;
                  setDeclaredImeis(allDaily.declaredImeis);
                  localStorage.setItem('sunhouse_declared_imeis', JSON.stringify(allDaily.declaredImeis));
                  localStorage.setItem('sunhouse_declared_imeis_ts', String(cloudTs));
                  setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
                }
              }
              if (Array.isArray(allDaily.scannedImeis)) {
                const cloudTs = allDaily.scannedImeisUpdatedAt ? new Date(allDaily.scannedImeisUpdatedAt).getTime() : 0;
                if (cloudTs >= lastScannedImeisActionTimeRef.current) {
                  lastScannedImeisActionTimeRef.current = cloudTs;
                  isRemoteSyncRef.current = true;
                  setScannedImeis(allDaily.scannedImeis);
                  localStorage.setItem('sunhouse_scanned_imeis', JSON.stringify(allDaily.scannedImeis));
                  localStorage.setItem('sunhouse_scanned_imeis_ts', String(cloudTs));
                  setTimeout(() => { isRemoteSyncRef.current = false; }, 300);
                }
              }
              if (Array.isArray(allDaily.monthlyScrap)) { lastSavedMonthlyScrapRef.current = JSON.stringify(allDaily.monthlyScrap); setMonthlyScrap(allDaily.monthlyScrap); }
              if (Array.isArray(allDaily.weeklyScrap)) { lastSavedWeeklyScrapRef.current = JSON.stringify(allDaily.weeklyScrap); setWeeklyScrap(allDaily.weeklyScrap); }
              if (Array.isArray(allDaily.weeklyDclr)) { lastSavedWeeklyDclrRef.current = JSON.stringify(allDaily.weeklyDclr); setWeeklyDclrError(allDaily.weeklyDclr); }
              if (Array.isArray(allDaily.monthlyDclr)) { lastSavedMonthlyDclrRef.current = JSON.stringify(allDaily.monthlyDclr); setMonthlyDclrError(allDaily.monthlyDclr); }
            }, 350);
          } else if (table === 'workers') {
            if (extraPayload?.action === 'delete' && extraPayload?.id) {
              const delId = String(extraPayload.id);
              setWorkers((prev) => prev.filter((w) => w.id !== delId));
            } else {
              scheduleTableRefresh('workers', async () => {
                const freshWorkers = await storage.getWorkers();
                if (!isRealtimeUnmounted && freshWorkers && freshWorkers.length > 0) setWorkers(freshWorkers);
              });
            }
          } else if (table === 'products') {
            scheduleTableRefresh('products', async () => {
              const freshProducts = await storage.getProducts();
              if (!isRealtimeUnmounted && freshProducts && freshProducts.length > 0) setProducts(freshProducts);
            });
          } else if (table === 'attendance_records') {
            scheduleTableRefresh('attendance_records', async () => {
              const freshAtt = await storage.getAttendanceLogs(1000);
              if (!isRealtimeUnmounted && freshAtt && freshAtt.length > 0) setAttendanceLogs(freshAtt);
            });
          }
        } catch (err) {
          console.warn('[Realtime] Lỗi đồng bộ bảng từ broadcast:', table, err);
        }
      },
      onSyncSignal: () => {
        if (syncSignalTimer) clearTimeout(syncSignalTimer);
        syncSignalTimer = setTimeout(() => {
          syncSignalTimer = null;
          if (!isRealtimeUnmounted) {
            console.info('[Realtime] Nhận tín hiệu làm mới toàn hệ thống từ máy khác. Đang tự động đồng bộ...');
            refreshFromCloud();
          }
        }, 400);
      },
    });

    return () => {
      isRealtimeUnmounted = true;
      if (autoTimer) clearTimeout(autoTimer);
      window.removeEventListener('input', noteInput, true);
      window.removeEventListener('online', returned);
      window.removeEventListener('pageshow', returned);
      window.removeEventListener('focus', returned);
      document.removeEventListener('visibilitychange', returned);
      if (pendingLogFlushTimer) clearTimeout(pendingLogFlushTimer);
      if (syncSignalTimer) clearTimeout(syncSignalTimer);
      Object.values(tableRefreshTimers).forEach((t) => clearTimeout(t));
      unsubscribe();
    };
  }, [refreshFromCloud]);

  // Cơ chế đồng bộ nhịp tim (Heartbeat pulse) định kỳ (mỗi 30 giây) & khi người dùng quay lại tab (focus)
  // Đảm bảo không nghẽn mạng, không giật lag trình duyệt nhưng vẫn đảm bảo dữ liệu mới nhất
  useEffect(() => {
    let isCancelled = false;

    const performHeartbeatSync = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!isSupabaseConfigured || isRefreshingCloudRef.current || todayRefreshInFlightRef.current || syncBusy()) return;
      todayRefreshInFlightRef.current = true;
      try {
        const today = storage.getTodayDateString();
        const before = productionSnapshotRef.current;
        const beforeCache = localStorage.getItem("sunhouse_production_logs_v2");
        const fresh = await storage.getProductionLogsForDate(today);
        if (!isCancelled && !isRefreshingCloudRef.current && !syncBusy() &&
            today === storage.getTodayDateString() && before === productionSnapshotRef.current &&
            beforeCache === localStorage.getItem("sunhouse_production_logs_v2")) {
          const incoming = new Map(fresh.map(row => [row.id, row]));
          setProductionLogs(prev => {
            if (prev !== before) return prev;
            let changed = false;
            const next = prev.map(row => {
              if (row.date !== today) return row;
              const cloud = incoming.get(row.id);
              if (!cloud) return row; // retain local-only rows until full reconciliation
              incoming.delete(row.id);
              if (JSON.stringify(row) === JSON.stringify(cloud)) return row;
              changed = true;
              return cloud;
            });
            return changed || incoming.size ? [...incoming.values(), ...next] : prev;
          });
        }
        // Kiểm tra bản nháp ca hiện tại trên Supabase khi đang mở form ghi ca
        if (!isCancelled && !isRefreshingCloudRef.current && !syncBusy() &&
            formDateRef.current && formShiftRef.current && !isSyncingFromExternalRef.current) {
          const targetDate = formDateRef.current;
          const targetShift = formShiftRef.current;
          const cloudDraft = await storage.getFormDraft(targetDate, targetShift);
          if (cloudDraft && !isCancelled && targetDate === formDateRef.current && targetShift === formShiftRef.current) {
            applyIncomingDraftSafely(cloudDraft, {
              saveToLocal: true,
              replaceItems: true,
              forceIfNotDirty: true,
              targetDate,
              targetShift,
            });
          }
        }
      } catch (err) {
        if (!isCancelled && !isRefreshingCloudRef.current) {
          setSyncStatus('error');
          setSyncMessage('Chưa xác nhận nhật ký mới từ máy chủ; giữ dữ liệu hiện có');
        }
      } finally {
        todayRefreshInFlightRef.current = false;
      }
    };

    // Chỉ tải nhật ký hôm nay, mỗi 30 giây hoặc khi trở lại cửa sổ.
    const intervalId = setInterval(performHeartbeatSync, 30000);

    // Full access sync handles foreground events.

    return () => {
      isCancelled = true;
      clearInterval(intervalId);

    };
  }, [products]);

  // === DỮ LIỆU TÍNH TỔNG CHUNG 2 DÂY CHUYỀN ===
  const combinedDailyReports = useMemo<CombinedDailyReportRow[]>(() => {
    // 1. Lọc các ngày thực tế từ 2 bảng (bỏ các hàng tổng hợp tuần)
    const gasDays = gasDailyReports.filter((r) => !r.isSummary && !r.isOff);
    const assemblyDays = assemblyDailyReports.filter((r) => !r.isSummary);

    // 2. Tìm tất cả các ngày duy nhất
    const allDatesSet = new Set<string>();
    gasDays.forEach((r) => allDatesSet.add(r.date));
    assemblyDays.forEach((r) => allDatesSet.add(r.date));

    const uniqueDates = Array.from(allDatesSet).sort((a, b) => {
      const getDay = (d: string) => {
        const match = d.match(/^(\d+)/);
        return match ? parseInt(match[1], 10) : 999;
      };
      return getDay(a) - getDay(b);
    });

    // 3. Với mỗi ngày, tính tổng hợp dữ liệu của 2 dây chuyền
    return uniqueDates.map((dateString) => {
      const gasRow = gasDays.find((r) => r.date === dateString);
      const assemRow = assemblyDays.find((r) => r.date === dateString);

      // --- GAS METRICS ---
      const gasCong = gasRow
        ? Number(gasRow.congGasStove || 0) +
          Number(gasRow.congSeasonal || 0) +
          Number(gasRow.congRma || 0)
        : 0;

      const gasOutput = gasRow
        ? Number(gasRow.outputStove || 0) + Number(gasRow.outputRma || 0)
        : 0;
      const actualGasOutput = gasRow
        ? Number(gasRow.actualStove || 0) + Number(gasRow.actualRma || 0)
        : 0;
      const gasDm = gasRow ? Number(gasRow.dinhmucSlTheoNs || 0) : 0;
      const gasWorkerPresent = gasRow ? Number(gasRow.tongNhanSuLine || 0) : 0;
      const gasWorkerAbsent = gasRow ? Number(gasRow.nhansuNghi || 0) : 0;

      // --- ASSEMBLY METRICS ---
      const assemCong = assemRow
        ? Number(assemRow.congChinhThuc || 0) + Number(assemRow.congThoiVu || 0)
        : 0;

      const assemOutput = assemRow ? Number(assemRow.outputLineChinh || 0) : 0;
      const actualAssemOutput = assemRow ? Number(assemRow.actualLineChinh || 0) : 0;
      const assemDm = assemRow ? Number(assemRow.dinhmucSlTheoNs || 0) : 0;
      const assemWorkerPresent = assemRow ? Number(assemRow.tongNhanSuLineDiLam || 0) : 0;
      const assemWorkerAbsent = assemRow ? Number(assemRow.tongNhansuNghi || 0) : 0;
      const assemKhsx = assemRow ? Number(assemRow.khsxNgay || 0) : 0;

      // --- COMBINED RESULTS ---
      const totalCong = Number((gasCong + assemCong).toFixed(3));
      const totalOutput = gasOutput + assemOutput;
      const totalActualOutput = actualGasOutput + actualAssemOutput;
      const totalDinhmucSlTheoNs = Number((gasDm + assemDm).toFixed(3));

      // NSLĐ Phân Xưởng LR (%) = (totalOutput / totalCong) / 9.03 * 100%
      const combinedNsld = totalCong > 0
        ? Number(((totalOutput / totalCong) / 9.03 * 100).toFixed(1))
        : 0;

      const totalNhanSuDiLam = gasWorkerPresent + assemWorkerPresent;
      const totalNhanSuNghi = gasWorkerAbsent + assemWorkerAbsent;

      const combinedTileDiLam = (totalNhanSuDiLam + totalNhanSuNghi) > 0
        ? Number((totalNhanSuDiLam / (totalNhanSuDiLam + totalNhanSuNghi) * 100).toFixed(1))
        : 100;

      const khsxDailyCombined = assemKhsx; // Lấy theo line chính
      const tileHoanThanhKhsxCombined = khsxDailyCombined > 0
        ? Number((totalOutput / khsxDailyCombined * 100).toFixed(1))
        : 0;

      return {
        date: dateString,
        totalCong,
        totalOutput,
        totalActualOutput,
        totalDinhmucSlTheoNs,
        combinedNsld,
        totalNhanSuDiLam,
        totalNhanSuNghi,
        combinedTileDiLam,
        khsxDailyCombined,
        tileHoanThanhKhsxCombined,
      };
    });
  }, [gasDailyReports, assemblyDailyReports]);


  // 1. Chỉ mục O(1) tổng hợp sản lượng thực tế theo ngày đã khử trùng lặp (KHÔNG cộng đôi productId và canonicalKey)
  const productionLogsAggIndex = useMemo(() => {
    return buildProductionLogsAggIndex(productionLogs, products);
  }, [productionLogs, products]);

  // 2. Bộ nhớ cache kết quả tính lũy kế nợ tồn (đầy đủ KH/TH quá khứ) để không quét mảng trùng lặp khi nhập ô
  const prevDayLeftoverCache = useMemo(() => {
    return new Map<string, PrevDaysTotals>();
  }, [productionLogsAggIndex, monthlyPlan]);

  // Helper tính đầy đủ tổng KH/TH quá khứ và chênh lệch lũy kế (KHSX quá khứ - Thực tế quá khứ)
  // Hỗ trợ tách biệt phạm vi LSX/lô khi truyền targetItem.
  const getPrevDayTotals = useCallback((productId: string, currentDateStr: string, targetItem?: FormModelItem): PrevDaysTotals => {
    if (!productId || !currentDateStr) {
      return { totalPlanPast: 0, totalActualPast: 0, netPastBalance: 0, priorLeftover: 0 };
    }
    const target = targetItem || productId;
    const scopeKey = getScopedProductKey(target, products);
    const cacheKey = `net_${scopeKey || productId}_${currentDateStr}`;
    const cached = prevDayLeftoverCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const totals = calculatePreviousDaysTotals({
      target,
      currentDateStr,
      monthlyPlan,
      products,
      aggIndex: productionLogsAggIndex,
    });
    prevDayLeftoverCache.set(cacheKey, totals);
    return totals;
  }, [monthlyPlan, productionLogsAggIndex, prevDayLeftoverCache, products]);

  // Helper tính chênh lệch lũy kế kế hoạch quá khứ và thực tế quá khứ (KHSX quá khứ - Thực tế quá khứ)
  // Hỗ trợ tách biệt phạm vi LSX/lô khi truyền targetItem.
  // Nếu net > 0: nợ KH (trễ KH)
  // Nếu net < 0: chạy trước KHSX (đã sản xuất trước KHSX)
  const getPrevDayNetBalance = useCallback((productId: string, currentDateStr: string, targetItem?: FormModelItem): number => {
    return getPrevDayTotals(productId, currentDateStr, targetItem).netPastBalance;
  }, [getPrevDayTotals]);

  // Helper cho ô hiển thị "Trễ KH" (chỉ lấy nợ > 0, không hiển thị âm)
  const getPrevDayLeftover = useCallback((productId: string, currentDateStr: string, targetItem?: FormModelItem): number => {
    const net = getPrevDayNetBalance(productId, currentDateStr, targetItem);
    return Math.max(0, net);
  }, [getPrevDayNetBalance]);


  // Một công thức duy nhất cho từng dòng và tổng Nhật ký ca.
  const getFormRowRemaining = useCallback((item: FormModelItem) => {
    const prior = getPrevDayTotals(item.productId, formDate, item);
    const monthPlan = getScopedPlanTotalForMonth({
      monthPlan: monthlyPlan[formDate.slice(0, 7)], target: item, products,
    });
    const todayActual = calculateDateActualWithDraft({
      targetDate: formDate, target: item, officialLogs: productionLogsAggIndex.dedupedLogs,
      products, liveDraftDate: formDate, liveDraftShift: formShift,
      liveDraftItems: formModelItems, liveDraftSlots: formSlots,
      preferLiveDraftForCurrentShift: true, aggIndex: productionLogsAggIndex,
    });
    if (monthPlan > 0) {
      const monthly = calculateMonthlyRemaining(monthPlan, prior.totalActualPast, todayActual);
      return { remaining: monthly.remaining, hasPlan: true,
        detail: `KH tháng: ${monthly.plan} | TH lũy kế: ${monthly.actual} | Còn lại: ${monthly.remaining} | Vượt: ${monthly.overage}` };
    }
    // Model chưa có KHSX tháng: giữ nguyên quy tắc nhập kế hoạch ngày.
    const daily = calculateRowRemaining({
      rowPlan: Number(item.dailyPlan) || 0, priorPlan: prior.totalPlanPast,
      priorActual: prior.totalActualPast, todayActual, manualDelayedOverride: item.delayedWeeklyQty,
    });
    return { remaining: daily.remaining, hasPlan: daily.hasPlanOrDelay,
      detail: 'Chưa có KHSX tháng; tạm tính theo kế hoạch ngày và số trễ KH.' };
  }, [getPrevDayTotals, formDate, formShift, formModelItems, formSlots, monthlyPlan, products, productionLogsAggIndex]);

  // --- FORM DYNAMICS ---
  const formAggregates = useMemo(() => {
    let totalActualQty = 0;
    let totalEqQty = 0;
    let totalPlanQty = 0;
    let totalRemainingQty = 0;
    let totalActualQtyRO = 0;
    let totalEqQtyRO = 0;
    let totalPlanQtyRO = 0;
    let totalRemainingQtyRO = 0;
    let totalActualQtyRMA = 0;
    let totalEqQtyRMA = 0;
    let totalPlanQtyRMA = 0;
    let totalRemainingQtyRMA = 0;
    let totalActualQtyBG = 0;
    let totalEqQtyBG = 0;
    let totalPlanQtyBG = 0;
    let totalRemainingQtyBG = 0;
    let totalRevenue = 0;

    const dedupedFormItems = deduplicateFormModelItems(formModelItems, products);

    dedupedFormItems.forEach((item) => {
      const prodDef = resolveProductRecord(item, products);
      const effectiveGroup = prodDef?.group || "MLN";
      const effectiveFactor = Number(prodDef?.factor) || 1;
      const effectivePrice = Number(prodDef?.price) || 0;
      const modelActual = getDraftItemActualUnits(item, formSlots);
      const modelEq = Math.round(modelActual * effectiveFactor);
      const revenue = modelActual * effectivePrice;
      totalActualQty += modelActual;
      totalEqQty += modelEq;
      totalRevenue += revenue;
      totalPlanQty += (Number(item.dailyPlan) || 0);

      const remaining = getFormRowRemaining(item).remaining;
      totalRemainingQty += remaining;

      const isRMA = effectiveGroup === "RMA" ||
                    (effectiveGroup === "MLN" && prodDef && (
                      prodDef.name.toLowerCase().includes("rma") || 
                      prodDef.code.toLowerCase().includes("rma") || 
                      prodDef.id.toLowerCase().includes("rma")
                    ));

      if (isRMA) {
        totalActualQtyRMA += modelActual;
        totalEqQtyRMA += modelEq;
        totalPlanQtyRMA += (Number(item.dailyPlan) || 0);
        totalRemainingQtyRMA += remaining;
      } else if (effectiveGroup === "MLN") {
        totalActualQtyRO += modelActual;
        totalEqQtyRO += modelEq;
        totalPlanQtyRO += (Number(item.dailyPlan) || 0);
        totalRemainingQtyRO += remaining;
      } else {
        totalActualQtyBG += modelActual;
        totalEqQtyBG += modelEq;
        totalPlanQtyBG += (Number(item.dailyPlan) || 0);
        totalRemainingQtyBG += remaining;
      }
    });

    const todayStr = new Date().toISOString().split("T")[0];
    const isPast = formDate < todayStr;
    const isToday = formDate === todayStr;
    const currentHour = new Date().getHours();

    const activeSlots = formSlots.filter(slot => {
      if (!isValidHourlySlot(slot)) return false;
      const wRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
      const wRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
      const wBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
      if (wRO > 0 || wRMA > 0 || wBG > 0) return true;
      const hasActual = formModelItems.some(item => (item.hourlyActuals[slot] || 0) > 0);
      if (hasActual) return true;

      if (isPast) return true;
      if (!isToday) return true;
      const slotStartHour = parseInt(slot.split("H")[0]);
      return !isNaN(slotStartHour) && slotStartHour <= currentHour;
    });

    let totalStandardRO = 0;
    let totalStandardRMA = 0;
    let totalStandardBG = 0;

    activeSlots.forEach((slot) => {
      const wRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
      const wRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
      const wBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
      totalStandardRO += wRO * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8);
      totalStandardRMA += wRMA * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8);
      totalStandardBG += wBG * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8);
    });

    const avgProductivityRO = totalStandardRO > 0 ? Number(((totalEqQtyRO / totalStandardRO) * 100).toFixed(1)) : 0;
    const avgProductivityRMA = totalStandardRMA > 0 ? Number(((totalEqQtyRMA / totalStandardRMA) * 100).toFixed(1)) : 0;
    const avgProductivityBG = totalStandardBG > 0 ? Number(((totalEqQtyBG / totalStandardBG) * 100).toFixed(1)) : 0;

    const totalStandardCombined = totalStandardRO + totalStandardRMA + totalStandardBG;
    const avgProductivity = totalStandardCombined > 0 ? Number(((totalEqQty / totalStandardCombined) * 100).toFixed(1)) : 0;

    return {
      totalActualQty,
      totalEqQty,
      totalPlanQty,
      totalRemainingQty,
      totalWorkers: formWorkersCount,
      totalWorkersRO: formWorkersCountRO,
      totalWorkersRMA: formWorkersCountRMA,
      totalWorkersBG: formWorkersCountBG,
      totalActualQtyRO,
      totalEqQtyRO,
      totalPlanQtyRO,
      totalRemainingQtyRO,
      totalActualQtyRMA,
      totalEqQtyRMA,
      totalPlanQtyRMA,
      totalRemainingQtyRMA,
      totalActualQtyBG,
      totalEqQtyBG,
      totalPlanQtyBG,
      totalRemainingQtyBG,
      avgProductivity,
      avgProductivityRO,
      avgProductivityRMA,
      avgProductivityBG,
      totalRevenue,
    };
  }, [formModelItems, formOfficialWorkersRO, formSeasonalWorkersRO, formOfficialWorkersRMA, formSeasonalWorkersRMA, formOfficialWorkersBG, formSeasonalWorkersBG, formSlots, formWorkersCount, formWorkersCountRO, formWorkersCountRMA, formWorkersCountBG, products, monthlyPlan, productionLogsAggIndex, getPrevDayTotals, getFormRowRemaining, formDate]);
  // One read-only reporting snapshot for Dashboard and its charts. Saved shifts always win.
  const dashboardReportLogs = useMemo(() => auditProductionLogsForReport(productionLogs, products).rows, [productionLogs, products]);
  const dashboardReportDays = useMemo(() => {
    let overrides = {};
    try { overrides = JSON.parse(localStorage.getItem('sunhouse_auto_daily_overrides_v1') || '{}') || {}; } catch {}
    return buildReportDays(dashboardReportLogs, products, [
      { date: formDate, shift: formShift, group: 'MLN', actual: formAggregates.totalActualQtyRO, eq: formAggregates.totalEqQtyRO, official: formOfficialCountRO, seasonal: formSeasonalCountRO },
      { date: formDate, shift: formShift, group: 'BG', actual: formAggregates.totalActualQtyBG, eq: formAggregates.totalEqQtyBG, official: formOfficialCountBG, seasonal: formSeasonalCountBG },
      { date: formDate, shift: formShift, group: 'RMA', actual: formAggregates.totalActualQtyRMA, eq: formAggregates.totalEqQtyRMA, official: formOfficialCountRMA, seasonal: formSeasonalCountRMA }
    ], overrides);
  }, [dashboardReportLogs, products, formDate, formShift, formAggregates, formOfficialCountRO, formSeasonalCountRO, formOfficialCountBG, formSeasonalCountBG, formOfficialCountRMA, formSeasonalCountRMA, activeTab]);

  // Annual KPI is temporarily the whole assembly workshop, as requested.
  // Preserve the confirmed/locked monthly totals; use the reconciled journal for open months.
  const dashboardWholeYear2026 = useMemo(() => metrics2026.map(m => {
    if (m.month <= 9 || m.manualOverride) return m;
    const scope = summarizeReportDays(dashboardReportDays, 'ALL', `2026-${String(m.month).padStart(2, '0')}`);
    const mandays = scope.official+scope.seasonal;
    if (mandays > 0 || scope.eq > 0) return {...m,equivalentProducts:scope.eq,actualProducts:scope.actual,productionMandays:mandays,laborProductivityPercent:mandays>0?reportProductivity(scope):null};
    return m;
  }), [metrics2026, dashboardReportDays]);

  // --- LOGIC TÍNH TOÁN DỰA TRÊN NHẬT KÝ CA MỚI
  const processedMetrics2026 = useMemo(() => {
    // Clone số liệu 2026 từ biểu đồ đã cập nhật
    const baseMetrics = JSON.parse(JSON.stringify(metrics2026)) as MonthlyMetric[];

    const formDateParts = formDate.split("-");
    const formYear = parseInt(formDateParts[0]);
    const formMonth = parseInt(formDateParts[1]);

    const hasSavedFormDate = productionLogs.some(log => log.date === formDate);

    const getMonthFromDateString = (dStr: string): number => {
      const parts = dStr.split("-");
      if (parts.length < 2) return 0;
      const mStr = parts[1].toLowerCase();
      if (mStr.startsWith("jan")) return 1;
      if (mStr.startsWith("feb")) return 2;
      if (mStr.startsWith("mar")) return 3;
      if (mStr.startsWith("apr")) return 4;
      if (mStr.startsWith("may")) return 5;
      if (mStr.startsWith("jun")) return 6;
      if (mStr.startsWith("jul")) return 7;
      if (mStr.startsWith("aug")) return 8;
      if (mStr.startsWith("sep")) return 9;
      if (mStr.startsWith("oct")) return 10;
      if (mStr.startsWith("nov")) return 11;
      if (mStr.startsWith("dec")) return 12;
      return 0;
    };

    const updated = baseMetrics.map((m) => {
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      const isPast = m.year < currentYear || (m.year === currentYear && m.month < currentMonth);
      const isCurrent = m.year === currentYear && m.month === currentMonth;
      // Tháng 9 năm 2026 (các tháng 1-9) được khóa theo yêu cầu
      const isLocked = (m.year === 2026 && m.month <= 9);
      const isAutoReportMonth = isLocked;

      // Các tháng 1-9 năm 2026 được khóa và giữ nguyên dữ liệu chuẩn theo yêu cầu
      if (m.year === 2026 && m.month <= 9) {
        let res = { ...m };
        if (m.month === 1) { res.laborProductivityPercent = 90.14; res.productionMandays = 1790.86; res.equivalentProducts = 14577; res.actualProducts = 12747; }
        else if (m.month === 2) { res.laborProductivityPercent = 96.69; res.productionMandays = 1277.2; res.equivalentProducts = 11151; res.actualProducts = 7704; }
        else if (m.month === 3) { res.laborProductivityPercent = 93.95; res.productionMandays = 2770.55; res.equivalentProducts = 23503; res.actualProducts = 16609; }
        else if (m.month === 4) { res.laborProductivityPercent = 94.41; res.productionMandays = 2416.591; res.equivalentProducts = 20601; res.actualProducts = 15070; }
        else if (m.month === 5) { res.laborProductivityPercent = 108.4; res.productionMandays = 2498.403; res.equivalentProducts = 24456; res.actualProducts = 13311; }
        else if (m.month === 6) { res.laborProductivityPercent = 131.6; res.productionMandays = 1848; res.equivalentProducts = 21962; res.actualProducts = 13000; }
        else if (m.month === 7) { res.laborProductivityPercent = 135.5; res.productionMandays = 1408; res.equivalentProducts = 17233; res.actualProducts = 13025; }
        else if (m.month === 8) { res.laborProductivityPercent = 133.6; res.productionMandays = 1625; res.equivalentProducts = 19601; res.actualProducts = 12615; }
        else if (m.month === 9) { res.laborProductivityPercent = 130.98; res.productionMandays = 1916.46; res.equivalentProducts = 22667; res.actualProducts = 15456; }
        return filterDivision === "ALL" ? res : { ...res, laborProductivityPercent: null, productionMandays: null, equivalentProducts: null, actualProducts: null, attendanceRatePercent: null };
      }

      // Ưu tiên số liệu cập nhật thủ công khi xem toàn phân xưởng (cho phép cập nhật thủ công Tháng 10/2026)
      if (m.manualOverride && filterDivision === "ALL") {
        return { ...m };
      }

      const prefix = `${m.year}-${String(m.month).padStart(2, '0')}`;
      const report = summarizeReportDays(dashboardReportDays, filterDivision, prefix);
      const mandays = report.official + report.seasonal;
      if (report.eq > 0 || report.actual > 0 || mandays > 0) {
        return { ...m, equivalentProducts: report.eq, actualProducts: report.actual, productionMandays: mandays, laborProductivityPercent: mandays > 0 ? reportProductivity(report) : null };
      } else {

        // Fallback to daily reports if available for this month (e.g. June 2026)
        const getValues = (item: any, gasRow: any) => {
          let totalCong = 0;
          let totalOutput = 0;
          let totalActualOutput = 0;
          
          if (filterDivision === "ALL" || filterDivision === "MLN") {
            const ratio = 1;
            totalCong += (item.congChinhThuc + item.congThoiVu) * ratio;
            totalOutput += item.outputLineChinh * ratio;
            totalActualOutput += item.actualLineChinh * ratio;
          }
          if (filterDivision === "ALL") {
            totalCong += gasRow.congGasStove + gasRow.congSeasonal + gasRow.congRma;
            totalOutput += gasRow.outputStove + gasRow.outputRma;
            totalActualOutput += gasRow.actualStove + gasRow.actualRma;
          }
          return { totalCong, totalOutput, totalActualOutput };
        };

        const assemMonthReports = assemblyDailyReports.filter((r) => !r.isSummary && getMonthFromDateString(r.date) === m.month && r.date.startsWith(m.year.toString()));
        if (assemMonthReports.length > 0 && (filterDivision === "ALL" || filterDivision === "MLN")) {
          let finalEq = 0;
          let finalActual = 0;
          let finalMandays = 0;

          assemMonthReports.forEach(item => {
             const gasRow = gasDailyReports.find(g => g.date === item.date) || { congGasStove: 0, congSeasonal: 0, congRma: 0, outputStove: 0, outputRma: 0, actualStove: 0, actualRma: 0 } as any;
             const { totalCong, totalOutput, totalActualOutput } = getValues(item, gasRow);
             finalEq += totalOutput;
             finalActual += totalActualOutput;
             finalMandays += totalCong;
          });

          const calculatedProductivity = finalMandays > 0
            ? Number(((finalEq / finalMandays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2))
            : (filterDivision === "ALL" ? m.laborProductivityPercent : null);

          return {
            ...m,
            equivalentProducts: finalEq,
            actualProducts: finalActual,
            productionMandays: finalMandays,
            laborProductivityPercent: calculatedProductivity,
          };
        }
      }
      
      // Áp dụng bộ lọc cho các tháng quá khứ chưa có dữ liệu thực tế từ nhật ký ca
      return {
        ...m,
        ...(filterDivision === "ALL" ? {} : { laborProductivityPercent: null, productionMandays: null, equivalentProducts: null, actualProducts: null, attendanceRatePercent: null })
      };
    });

    processedMetrics2026Ref.current = updated;
    return updated;
  }, [metrics2026, dashboardReportDays, filterDivision, assemblyDailyReports, gasDailyReports]);

  // Lọc/chia tỉ lệ dữ liệu tĩnh dựa trên bộ lọc
  const displayWeeklyAttendance = useMemo(() => {
    return WEEKLY_ATTENDANCE.map(w => ({
      ...w,
      rate: filterDivision === "ALL" ? finiteMetric(w.rate) : null
    }));
  }, [filterDivision]);

  const getProductionMonthFromWeek = (weekStr: string): number => {
    if (!weekStr) return 1;
    const weekNum = parseInt(String(weekStr).replace("W", ""), 10) || 1;
    let w1Start = new Date(selectedYear, 0, 1);
    while (w1Start.getDay() !== 5) {
      w1Start.setDate(w1Start.getDate() - 1);
    }
    
    let weekStart = new Date(w1Start);
    weekStart.setDate(w1Start.getDate() + (weekNum - 1) * 7);
    
    const monthCounts: Record<number, number> = {};
    for (let d = 0; d < 7; d++) {
      let curr = new Date(weekStart);
      curr.setDate(weekStart.getDate() + d);
      let m = curr.getMonth() + 1;
      monthCounts[m] = (monthCounts[m] || 0) + 1;
    }
    
    const majorityMonth = Object.keys(monthCounts).reduce((a, b) => monthCounts[Number(a)] > monthCounts[Number(b)] ? a : b);
    return Number(majorityMonth);
  };

  const displayMonthlyScrap = useMemo(() => {
    const computedFromWeeks = Array(12).fill(null);
    weeklyScrap.forEach(w => {
      if (finiteMetric(w.scrapCost) !== null) {
        const month = getProductionMonthFromWeek(w.week);
        if (month >= 1 && month <= 12) {
          if (computedFromWeeks[month - 1] === null) {
            computedFromWeeks[month - 1] = 0;
          }
          computedFromWeeks[month - 1] += finiteMetric(w.scrapCost)!;
        }
      }
    });

    return Array.from({ length: 12 }).map((_, i) => {
      const existing = monthlyScrap.find(m => m.month === i + 1);
      let scrapCost = finiteMetric(existing?.scrapCost);
      
      if (computedFromWeeks[i] !== null) {
        scrapCost = computedFromWeeks[i];
      }


      return {
        month: i + 1,
        scrapCost: filterDivision === "ALL" ? finiteMetric(scrapCost) : null
      };
    });
  }, [filterDivision, monthlyScrap, weeklyScrap]);

  // A monthly defect rate must be an observed monthly rate; weekly percentages cannot
  // be averaged into a monthly rate without the inspected denominators.
  const displayMonthlyDclrError = useMemo(() => Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    errorRate: filterDivision === "ALL" ? finiteMetric(monthlyDclrError.find(m => m.month === i + 1)?.errorRate) : null,
  })), [filterDivision, monthlyDclrError]);

  const displayWeeklyScrap = useMemo(() => {
    const validWeeks = getFridayToThursdayWeeksForMonth(selectedYear, scrapQualityMonth);
    return weeklyScrap
      .filter(r => validWeeks.includes(r.week))
      .map(r => ({
        ...r,
        scrapCost: filterDivision === "ALL" ? finiteMetric(r.scrapCost) : null
      }));
  }, [filterDivision, weeklyScrap, selectedYear, scrapQualityMonth]);

  const displayWeeklyDclrError = useMemo(() => {
    const validWeeks = getFridayToThursdayWeeksForMonth(selectedYear, scrapQualityMonth);
    return weeklyDclrError
      .filter(r => validWeeks.includes(r.week))
      .map(r => ({
        ...r,
        errorRate: filterDivision === "ALL" ? finiteMetric(r.errorRate) : null
      }));
  }, [filterDivision, weeklyDclrError, selectedYear, scrapQualityMonth]);

  const chartValidWeeks = useMemo(() => {
    const valid = getFridayToThursdayWeeksForMonth(selectedYear, scrapQualityMonth);
    if (valid.length === 0) return [];
    const firstWeekStr = valid[0];
    const firstWeekNum = parseInt(String(firstWeekStr || '').replace("W", ""), 10) || 1;
    const pastWeeks = [];
    if (firstWeekNum > 2) {
      pastWeeks.push("W" + (firstWeekNum - 2));
      pastWeeks.push("W" + (firstWeekNum - 1));
    } else if (firstWeekNum > 1) {
      pastWeeks.push("W" + (firstWeekNum - 1));
    }
    return [...pastWeeks, ...valid];
  }, [selectedYear, scrapQualityMonth]);

  const chartMonthlyScrap = useMemo(() => displayMonthlyScrap, [displayMonthlyScrap]);
  
  const chartWeeklyScrap = useMemo(() => {
    return weeklyScrap
      .filter(r => chartValidWeeks.includes(r.week))
      .map(r => ({
        ...r,
        scrapCost: filterDivision === "ALL" ? finiteMetric(r.scrapCost) : null
      }));
  }, [filterDivision, weeklyScrap, chartValidWeeks]);

  const chartWeeklyDclrError = useMemo(() => {
    return weeklyDclrError
      .filter(r => chartValidWeeks.includes(r.week))
      .map(r => ({
        ...r,
        errorRate: filterDivision === "ALL" ? finiteMetric(r.errorRate) : null
      }));
  }, [filterDivision, weeklyDclrError, chartValidWeeks]);

  const isWeeklyReportActive = activeTab === "weekly-report";
  const reportAsOfDate = storage.getTodayDateString();
  // Keep reporting independent of the editable, reconciled local working set.
  type WeekSource = { products: ProductDefinition[]; monthlyPlan: Awaited<ReturnType<typeof storage.getMonthlyPlan>>; productionLogs: ProductionLog[]; time: number };
  const [weekSource, setWeekSource] = useState<WeekSource | null>(null);
  const [weekFailed, setWeekFailed] = useState(false);
  const [weekAttempt, setWeekAttempt] = useState(0);
  const retryCloud = useCallback(() => setWeekAttempt(v => v + 1), []);
  useEffect(() => {
    if (!isWeeklyReportActive) { setWeekSource(null); setWeekFailed(false); return; }
    let disposed = false;
    let request = 0;
    let pending = false;
    const offline = () => {
      request++; pending = false; setWeekSource(null); setWeekFailed(true);
    };
    const load = async () => {
      if (disposed || pending) return;
      if (!navigator.onLine || !isSupabaseConfigured || !supabase) { offline(); return; }
      pending = true;
      const token = ++request;
      setWeekFailed(false);
      try {
        const [products, monthlyPlan, productionLogs] = await Promise.all([
          storage.getProducts(true), storage.getMonthlyPlan(true), storage.getProductionLogs(undefined, true)
        ]);
        if (disposed || token !== request) return;
        if (!products?.length || !monthlyPlan || !Array.isArray(productionLogs)) throw new Error('Incomplete weekly source');
        setWeekSource({ products, monthlyPlan, productionLogs, time: Date.now() });
      } catch {
        if (!disposed && token === request) { setWeekSource(null); setWeekFailed(true); }
      } finally { if (token === request) pending = false; }
    };
    const visible = () => { if (!document.hidden) void load(); };
    setWeekSource(null);
    void load();
    const timer = window.setInterval(visible, 90000);
    window.addEventListener('online', load);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    return () => {
      disposed = true; window.clearInterval(timer);
      window.removeEventListener('online', load);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [isWeeklyReportActive, weekAttempt, syncStatus === 'syncing']);
  const weeklyReportData = useMemo(() => {
    if (!isWeeklyReportActive || !weekSource) return { cloudState: weekFailed ? 'error' : 'loading', retryCloud, rows: [], dayTotals: [], grandTotal: {} };
    const { products, monthlyPlan, productionLogs } = weekSource;
    const productionLogsAggIndex = buildProductionLogsAggIndex(productionLogs, products);
    const weeks = getStandardYearWeeks(selectedYear);
    const weekObj = weeks.find(w => w.id === selectedReportWeek);
    if (!weekObj) return { cloudState: 'error', retryCloud, rows: [], dayTotals: [], grandTotal: {} };

    const dedupedProducts = deduplicateProductDefinitions(products);
    const filteredProducts = dedupedProducts.filter(p => filterDivision === "ALL" || p.group === filterDivision);
    
    const monthlyCutoffs = getMonthlyWeeklyCutoffs(
      weekObj.days.map(day => day.dateStr), reportAsOfDate,
      month => Object.prototype.hasOwnProperty.call(monthlyPlan, month),
    );
    const rows = filteredProducts.map(product => {
      const dateCache = new Map<string, { plan: number; actual: number }>();
      const readDate = (dateStr: string) => {
        const cached = dateCache.get(dateStr);
        if (cached) return cached;
        const yearMonth = dateStr.slice(0, 7);
        const plan = getScopedPlanValueForDay({
          monthPlan: monthlyPlan[yearMonth],
          target: product,
          dayNum: Number(dateStr.slice(-2)),
          products,
        });
        
        const actual = calculateDateActualWithDraft({
          targetDate: dateStr,
          target: product,
          officialLogs: productionLogsAggIndex.dedupedLogs,
          products,
          preferLiveDraftForCurrentShift: false,
          aggIndex: productionLogsAggIndex,
        });
        
        const value = { plan, actual };
        dateCache.set(dateStr, value);
        return value;
      };
      const dayData = weekObj.days.map(day => readDate(day.dateStr));

      // Dùng KHSX tháng phiên bản hiện hành trong chính tuần đang xem. BP KHSX tự
      // điều chỉnh kế hoạch tuần sau, nên không cộng/trừ lại số dư từ các tuần trước.
      const { totalPlan, totalActual, progressDiff, diff, planToDate, actualToDate } =
        calculateCurrentWeeklyProgress(dayData.map((d, i) => ({ ...d, date: weekObj.days[i].dateStr })), reportAsOfDate);
      // No extra historical reads for rows filtered out of the approved weekly form.
      const monthlyBalances = totalPlan !== 0 || totalActual !== 0
        ? calculateMonthlyWeeklyBalances(monthlyCutoffs, readDate) : [];
      const factor = Number(product.factor ?? 1);
      return {
        product, dayData, totalPlan, totalActual, monthlyBalances,
        progressDiff, diff, planToDate, actualToDate,
        totalPlanEq: totalPlan * factor,
        totalActualEq: totalActual * factor,
        progressDiffEq: Number((progressDiff * factor).toFixed(2)),
        diffEq: Number((diff * factor).toFixed(2)),
      };
    }).filter(row => row.totalPlan !== 0 || row.totalActual !== 0);

    const dayTotals = weekObj.days.map((_, i) => {
      const plan = rows.reduce((sum, r) => sum + r.dayData[i].plan, 0);
      const actual = rows.reduce((sum, r) => sum + r.dayData[i].actual, 0);
      const planEq = rows.reduce((sum, r) => sum + r.dayData[i].plan * Number(r.product.factor ?? 1), 0);
      const actualEq = rows.reduce((sum, r) => sum + r.dayData[i].actual * Number(r.product.factor ?? 1), 0);
      
      const dayLogs = productionLogsAggIndex.dedupedLogs.filter(log => log.date === weekObj.days[i].dateStr);
      
      let filteredDayLogsForWorkers = dayLogs;
      if (filterDivision !== "ALL") {
        filteredDayLogsForWorkers = dayLogs.filter(l => l.productGroup === filterDivision);
      }

      const uniqueShiftWorkersMap: { [key: string]: number } = {};
      filteredDayLogsForWorkers.forEach((log) => {
        const key = `${log.shift}_${log.lineId}`;
        uniqueShiftWorkersMap[key] = Math.max(uniqueShiftWorkersMap[key] || 0, log.workersCount || 0);
      });
      const workers = Object.values(uniqueShiftWorkersMap).reduce((acc, val) => acc + (val || 0), 0);

      return { plan, actual, planEq, actualEq, workers };
    });

    const grandTotal = {
      monthlyBalances: sumMonthlyWeeklyBalances(monthlyCutoffs, rows),
      monthlyBalancesEq: sumMonthlyWeeklyBalances(monthlyCutoffs, rows.map(r => ({
        monthlyBalances: r.monthlyBalances, factor: Number(r.product.factor ?? 1),
      }))),
      progressDiff: rows.reduce((sum, r) => sum + r.progressDiff, 0),
      progressDiffEq: Number(rows.reduce((sum, r) => sum + r.progressDiffEq, 0).toFixed(2)),
      plan: rows.reduce((sum: number, r) => sum + r.totalPlan, 0),
      actual: rows.reduce((sum: number, r) => sum + r.totalActual, 0),
      planEq: rows.reduce((sum: number, r) => sum + r.totalPlanEq, 0),
      actualEq: rows.reduce((sum: number, r) => sum + r.totalActualEq, 0),
      workers: dayTotals.reduce((sum: number, d) => sum + (d.workers as number), 0),
      diff: rows.reduce((sum, r) => sum + r.diff, 0),
      diffEq: Number(rows.reduce((sum, r) => sum + r.diffEq, 0).toFixed(2)),
    };

    const cumulativePlanEq = rows.reduce((sum, r) => sum + r.planToDate * Number(r.product.factor ?? 1), 0);
    const cumulativeActualEq = rows.reduce((sum, r) => sum + r.actualToDate * Number(r.product.factor ?? 1), 0);

    return { cloudState: 'ready', cloudTime: weekSource.time, conflictCount: historicalConflicts.length, weekObj, rows, dayTotals, grandTotal, monthlyCutoffs, cumulativePlanEq, cumulativeActualEq, reportAsOfDate };
  }, [isWeeklyReportActive, selectedYear, selectedReportWeek, weekSource, weekFailed, retryCloud, historicalConflicts.length, filterDivision, reportAsOfDate]);

  const handleExportWeeklyExcel = () => {
    const { weekObj, rows } = weeklyReportData;
    if (!weekObj || weeklyReportData.cloudState !== 'ready' || !navigator.onLine) return;

    const workbook = XLSX.utils.book_new();
    const excelData = rows.map((r, idx) => {
      const row: any = {
        "STT": idx + 1,
        "Mã SP": r.product.code,
        "Tên sản phẩm": r.product.name,
        "ĐVT": r.product.unit || "Cái",
        "Hệ số quy đổi": r.product.factor,
      };
      
      weekObj.days.forEach((day, i) => {
        const dayNames = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
        const dayName = dayNames[new Date(day.dateStr).getDay()];
        row[`${dayName} ${day.dayNum}/${day.monthNum} KH`] = r.dayData[i].plan;
        row[`${dayName} ${day.dayNum}/${day.monthNum} TT`] = r.dayData[i].actual;
      });
      
      row["KHSX tuần"] = r.totalPlan;
      row["Tổng thực hiện tuần"] = r.totalActual;
      // Keep one result column in Excel. A cross-month week contains two independent
      // month balances rather than netting one month's overage against another.
      row["Chênh lệch lũy kế KHSX tháng"] = formatMonthlyWeeklyBalancesForExcel(r.monthlyBalances);
      
      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
    const balanceHeader = worksheet[XLSX.utils.encode_cell({ r: 0, c: range.e.c })];
    if (balanceHeader) balanceHeader.c = [{ a: 'BCSX', t: (weeklyReportData.monthlyCutoffs ?? []).map(c =>
      `${c.month}: KHSX từ ngày 01 đến ${c.planThrough}; TH đã lưu từ ngày 01 đến ${c.actualThrough ?? 'chưa đến tháng này'}`
    ).join('\n') + '\nDương: còn so với KH lũy kế tháng; âm: vượt KH. Không phải số còn LSX.' }];
    XLSX.utils.book_append_sheet(workbook, worksheet, "Báo cáo Tuần");
    XLSX.writeFile(workbook, `Bao_cao_tuan_W${selectedReportWeek}_${selectedYear}.xlsx`);
  };

  const displayMetrics = useMemo(() => {
    const baseMetrics = historyYear === 2025 ? metrics2025 : processedMetrics2026;

    if (historyYear === 2026) {
      // processedMetrics2026 already handles logs and filterDivision internally
      return baseMetrics;
    }

    // For 2025, handle logs (this part might still be needed if 2025 doesn't have a processed version)
    const formDateParts = formDate.split("-");
    const formYear = parseInt(formDateParts[0]);
    const formMonth = parseInt(formDateParts[1]);

    const hasSavedFormDate = productionLogs.some(log => log.date === formDate);

    const getMonthFromDateString = (dStr) => {
      const parts = dStr.split("-");
      if (parts.length < 2) return 0;
      const mStr = parts[1].toLowerCase();
      if (mStr.startsWith("jan")) return 1;
      if (mStr.startsWith("feb")) return 2;
      if (mStr.startsWith("mar")) return 3;
      if (mStr.startsWith("apr")) return 4;
      if (mStr.startsWith("may")) return 5;
      if (mStr.startsWith("jun")) return 6;
      if (mStr.startsWith("jul")) return 7;
      if (mStr.startsWith("aug")) return 8;
      if (mStr.startsWith("sep")) return 9;
      if (mStr.startsWith("oct")) return 10;
      if (mStr.startsWith("nov")) return 11;
      if (mStr.startsWith("dec")) return 12;
      return 0;
    };

    return baseMetrics.map(m => {
      let eqQty = m.equivalentProducts;
      let actualQty = m.actualProducts;
      
      const filteredAssemblyLogs = filterDivision === "ALL" 
        ? assemblyDailyReports 
        : assemblyDailyReports.filter(row => row.group === filterDivision);
        
      const filteredGasLogs = filterDivision === "ALL" || filterDivision === "BG"
        ? gasDailyReports
        : [];
        
      const targetAssemblyLogs = filteredAssemblyLogs.filter(log => log.date.startsWith(`${m.year}-${m.month.toString().padStart(2, "0")}`));
      const targetGasLogs = filteredGasLogs.filter(log => log.date.startsWith(`${m.year}-${m.month.toString().padStart(2, "0")}`));

      const uniqueShiftWorkersMap: Record<string, number> = {};
      targetAssemblyLogs.forEach(log => {
        if (!uniqueShiftWorkersMap[log.date] || log.workersCount > uniqueShiftWorkersMap[log.date]) {
          uniqueShiftWorkersMap[log.date] = log.workersCount;
        }
      });
      targetGasLogs.forEach(log => {
        if (!uniqueShiftWorkersMap[log.date]) uniqueShiftWorkersMap[log.date] = 0;
        uniqueShiftWorkersMap[log.date] += log.workersCount;
      });

      const workdays = Object.values(uniqueShiftWorkersMap).reduce((acc, val) => acc + val, 0);

      const isFormMonth = m.year === formYear && m.month === formMonth;

      if (filterDivision === "ALL") {
        const addedEqQty = eqQty + (isFormMonth && !hasSavedFormDate ? formAggregates.totalEqQty : 0);
        const addedActualQty = actualQty + (isFormMonth && !hasSavedFormDate ? formAggregates.totalActualQty : 0);
        const addedWorkdays = workdays + (isFormMonth && !hasSavedFormDate ? formWorkersCount : 0);

        if (addedEqQty > 0 || addedActualQty > 0 || addedWorkdays > 0) {
          const finalEq = addedEqQty;
          const finalActual = addedActualQty;
          const finalMandays = addedWorkdays;

          const calculatedProductivity = (finalMandays > 0 && !Number.isNaN(Number(finalEq)) && !Number.isNaN(Number(finalMandays)))
            ? Number(((finalEq / finalMandays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2))
            : (filterDivision === "ALL" ? m.laborProductivityPercent : null);

          return {
            ...m,
            equivalentProducts: finalEq,
            actualProducts: finalActual,
            productionMandays: finalMandays,
            laborProductivityPercent: calculatedProductivity,
          };
        }
      } else {
        // Fallback to daily reports if available for this month
        const getValues = (item: any, gasRow: any) => {
          let totalCong = 0;
          let totalOutput = 0;
          let totalActualOutput = 0;
          
          if (filterDivision === "ALL" || filterDivision === "MLN") {
            const ratio = 1;
            totalCong += (item.congChinhThuc + item.congThoiVu) * ratio;
            totalOutput += item.outputLineChinh * ratio;
            totalActualOutput += item.actualLineChinh * ratio;
          }
          if (filterDivision === "ALL") {
            totalCong += gasRow.congGasStove + gasRow.congSeasonal + gasRow.congRma;
            totalOutput += gasRow.outputStove + gasRow.outputRma;
            totalActualOutput += gasRow.actualStove + gasRow.actualRma;
          }
          return { totalCong, totalOutput, totalActualOutput };
        };

        const assemMonthReports = assemblyDailyReports.filter((r) => !r.isSummary && getMonthFromDateString(r.date) === m.month && r.date.startsWith(m.year.toString()));
        if (assemMonthReports.length > 0 && (filterDivision === "ALL" || filterDivision === "MLN")) {
          let finalEq = 0;
          let finalActual = 0;
          let finalMandays = 0;

          assemMonthReports.forEach(item => {
             const gasRow = gasDailyReports.find(g => g.date === item.date) || { congGasStove: 0, congSeasonal: 0, congRma: 0, outputStove: 0, outputRma: 0, actualStove: 0, actualRma: 0 } as any;
             const { totalCong, totalOutput, totalActualOutput } = getValues(item, gasRow);
             finalEq += totalOutput;
             finalActual += totalActualOutput;
             finalMandays += totalCong;
          });

          const calculatedProductivity = finalMandays > 0
            ? Number(((finalEq / finalMandays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2))
            : (filterDivision === "ALL" ? m.laborProductivityPercent : null);

          return {
            ...m,
            equivalentProducts: finalEq,
            actualProducts: finalActual,
            productionMandays: finalMandays,
            laborProductivityPercent: calculatedProductivity,
          };
        }
      }
      
      // Áp dụng bộ lọc cho các tháng quá khứ chưa có dữ liệu thực tế từ nhật ký ca
      return {
        ...m,
        ...(filterDivision === "ALL" ? {} : { laborProductivityPercent: null, productionMandays: null, equivalentProducts: null, actualProducts: null, attendanceRatePercent: null })
      };
    });
  }, [selectedYear, filterDivision, metrics2025, processedMetrics2026, productionLogs, formDate, formAggregates, formWorkersCount, gasDailyReports, assemblyDailyReports, combinedDailyReports]);

  const nsldComparisonData = useMemo(() => {
    const getMonthFromDateString = (dStr: string): number => {
      const parts = dStr.split("-");
      if (parts.length < 2) return 0;
      const mStr = parts[1].toLowerCase();
      if (mStr.startsWith("jan")) return 1;
      if (mStr.startsWith("feb")) return 2;
      if (mStr.startsWith("mar")) return 3;
      if (mStr.startsWith("apr")) return 4;
      if (mStr.startsWith("may")) return 5;
      if (mStr.startsWith("jun")) return 6;
      if (mStr.startsWith("jul")) return 7;
      if (mStr.startsWith("aug")) return 8;
      if (mStr.startsWith("sep")) return 9;
      if (mStr.startsWith("oct")) return 10;
      if (mStr.startsWith("nov")) return 11;
      if (mStr.startsWith("dec")) return 12;
      return parseInt(parts[1], 10) || 0; // Fallback if it's "2026-07-01"
    };

    const getValues = (item: any, gasRow: any) => {
      let totalCong = 0;
      let totalOutput = 0;
      
      if (filterDivision === "ALL" || filterDivision === "MLN") {
        const ratio = 1;
        totalCong += (item.congChinhThuc + item.congThoiVu) * ratio;
        totalOutput += item.outputLineChinh * ratio;
      }
      if (filterDivision === "ALL") {
        totalCong += gasRow.congGasStove + gasRow.congSeasonal + gasRow.congRma;
        totalOutput += gasRow.outputStove + gasRow.outputRma;
      }
      
      return { totalCong, totalOutput };
    };

    const logsByDate: Record<string, { totalEq:number; mandays:number }> = {};
    for (const [date, groups] of dashboardReportDays) {
      if (!date.startsWith(String(selectedYear))) continue;
      const value = groups[filterDivision];
      logsByDate[date] = { totalEq: value.eq, mandays: value.official + value.seasonal };
    }

    if (laborViewMode === "daily") {
      const historicalDaily = assemblyDailyReports
        .filter((r) => {
          if (r.isSummary || !r.date.startsWith(selectedYear)) return false;
          if (selectedYear === "2026") {
            const m = getMonthFromDateString(r.date);
            if (m >= 7) return false;
          }
          return true;
        })
        .map((item) => {
          const gasRow = gasDailyReports.find(g => g.date === item.date) || { congGasStove: 0, congSeasonal: 0, congRma: 0, outputStove: 0, outputRma: 0 } as any;
          const { totalCong, totalOutput } = getValues(item, gasRow);
          const value = totalCong > 0 ? Number(((totalOutput / totalCong) / 9.03 * 100).toFixed(1)) : 0;
          return { name: item.date, value, rawDate: "" };
        });

      const newDaily = Object.entries(logsByDate).map(([date, data]) => {
         const value = data.mandays > 0 ? Number(((data.totalEq / data.mandays) / 9.03 * 100).toFixed(1)) : 0;
         const d = new Date(date);
         const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
         const formattedName = `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}`;
         return { name: formattedName, value, rawDate: date };
      });
      
      newDaily.sort((a, b) => new Date(a.rawDate).getTime() - new Date(b.rawDate).getTime());
      return [...historicalDaily.filter(d => (filterDivision === "ALL" || filterDivision === "MLN") && d.value > 0), ...newDaily.map(d => ({ name: d.name, value: d.value }))];
    }

    if (laborViewMode === "weekly") {
      let historicalWeekly: any[] = [];
      historicalWeekly = assemblyDailyReports
        .filter((r) => {
           if (!r.isSummary || !r.date.includes("W") || !r.date.startsWith(selectedYear)) return false;
           if (selectedYear === "2026") {
             // W26 is roughly the end of June. We can check getMonthFromDateString if r.date has it.
             // But r.date for summary is like "2026-W01".
             const weekMatch = r.date.match(/W(\d+)/);
             if (weekMatch) {
               const weekNum = parseInt(weekMatch[1], 10);
               if (weekNum > 26) return false; // Weeks > 26 fall into July onwards
             }
           }
           return true;
        })
        .map((item) => {
          const gasRow = gasDailyReports.find(g => g.date === item.date) || { congGasStove: 0, congSeasonal: 0, congRma: 0, outputStove: 0, outputRma: 0 } as any;
          const { totalCong, totalOutput } = getValues(item, gasRow);
          const value = totalCong > 0 ? Number(((totalOutput / totalCong) / 9.03 * 100).toFixed(1)) : 0;
          return { name: item.date, value };
        });

      // Group new daily logs into weeks
      const allWeeks = getYearWeeks(parseInt(selectedYear));
      const getWeekNo = (dStr: string) => {
        const week = allWeeks.find(w => w.days.some(d => d.dateStr === dStr));
        return week ? week.id : 0;
      };

      const weeklyData: { [key: string]: { totalEq: number, mandays: number } } = {};
      Object.entries(logsByDate).forEach(([date, data]) => {
        const weekNo = getWeekNo(date);
        const weekKey = `Tuần ${weekNo}`;
        if (!weeklyData[weekKey]) weeklyData[weekKey] = { totalEq: 0, mandays: 0 };
        weeklyData[weekKey].totalEq += data.totalEq;
        weeklyData[weekKey].mandays += data.mandays;
      });

      const newWeekly = Object.entries(weeklyData).map(([week, data]) => {
        const value = data.mandays > 0 ? Number(((data.totalEq / data.mandays) / 9.03 * 100).toFixed(1)) : 0;
        return { name: week, value, rawWeek: parseInt(String(week || '').replace("Tuần ", "")) || 0 };
      });
      newWeekly.sort((a, b) => a.rawWeek - b.rawWeek);

      return [...historicalWeekly.filter(d => (filterDivision === "ALL" || filterDivision === "MLN") && d.value > 0), ...newWeekly.map(w => ({ name: w.name, value: w.value }))];
    }

    if (laborViewMode === "monthly") {
      return (selectedYear===2026?processedMetrics2026:displayMetrics).filter(m => m.laborProductivityPercent !== null).map(m => {
        let value = m.laborProductivityPercent || 0;
        
        // Bắt đầu từ tháng 7/2026, lấy dữ liệu riêng theo nhật ký ca (productionLogs)
        if (m.year === 2026 && m.month >= 10 && !m.manualOverride) {
          const monthPrefix = `${m.year}-${String(m.month).padStart(2, '0')}`;
          let totalEq = 0;
          let totalMandays = 0;
          
          Object.entries(logsByDate).forEach(([date, data]) => {
            if (date.startsWith(monthPrefix)) {
              totalEq += data.totalEq;
              totalMandays += data.mandays;
            }
          });
          
          if (totalMandays > 0) {
            value = Number(((totalEq / totalMandays) / 9.03 * 100).toFixed(1));
          } else {
            value = 0;
          }
        }
        
        return {
          name: `Tháng ${m.month}`,
          value
        };
      });
    }

    // Yearly
    const currentMonthNum = parseInt(formDate.split("-")[1], 10);

    const getYearlyValue2025 = () => {
      let totalCong = 0;
      let totalOutput = 0;
      
      const reports = assemblyDailyReports.filter((r) => {
        if (r.isSummary || !r.date.startsWith("2025")) return false;
        const monthNum = parseInt(r.date.split("-")[1], 10);
        return monthNum <= currentMonthNum;
      });
      
      reports.forEach(item => {
         const gasRow = gasDailyReports.find(g => g.date === item.date) || { congGasStove: 0, congSeasonal: 0, congRma: 0, outputStove: 0, outputRma: 0 } as any;
         
         if (filterDivision === "ALL" || filterDivision === "MLN") {
            const ratio = 1;
            totalCong += (item.congChinhThuc + item.congThoiVu) * ratio;
            totalOutput += item.outputLineChinh * ratio;
         }
         if (filterDivision === "ALL") {
            totalCong += gasRow.congGasStove + gasRow.congSeasonal + gasRow.congRma;
            totalOutput += gasRow.outputStove + gasRow.outputRma;
         }
      });
      
      if (totalCong > 0) {
        return Number(((totalOutput / totalCong) / 9.03 * 100).toFixed(1));
      }
      
      // Fallback
      const active = metrics2025.filter(m => m.laborProductivityPercent !== null && m.month <= currentMonthNum);
      if (active.length === 0) return 0;
      let sumEq = 0; let sumMan = 0;
      active.forEach(m => { sumEq += m.equivalentProducts || 0; sumMan += m.productionMandays || 0; });
      if (sumMan === 0) return 0;
      return Number(((sumEq / sumMan) / 9.03 * 100).toFixed(1));
    };

    const getYearlyValue2026 = () => {
      const activeMonths = dashboardWholeYear2026.filter((m) => m.laborProductivityPercent !== null && m.month <= currentMonthNum);
      if (activeMonths.length === 0) return 0;
      
      let totalEq = 0;
      let totalMandays = 0;
      
      activeMonths.forEach(m => {
        totalEq += (m.equivalentProducts || 0);
        totalMandays += (m.productionMandays || 0);
      });
      
      if (totalMandays === 0) return 0;
      return Number(((totalEq / totalMandays) / 9.03 * 100).toFixed(1));
    };

    return [
      { name: `Năm 2025 (đến T${currentMonthNum})`, value: getYearlyValue2025() },
      { name: `Năm 2026 - Toàn PXLR (đến T${currentMonthNum})`, value: getYearlyValue2026() }
    ];
    
  }, [assemblyDailyReports, gasDailyReports, laborViewMode, filterDivision, displayMetrics, dashboardReportDays, formDate, selectedYear, metrics2025, processedMetrics2026, dashboardWholeYear2026]);

  const totalMonthlyPlanUnits = useMemo(() => {
    const year = selectedYear.toString();
    const month = String(selectedMonth).padStart(2, '0');
    const ym = `${year}-${month}`;
    const currentMonthPlan = monthlyPlan[ym] || {};
    const catalogPool = [...products, ...SUNHOUSE_PRODUCTS];
    
    let total = 0;
    let totalUnconverted = 0;

    // Iterate over configured products to ensure data matches visibility in the plan table
    products.forEach(p => {
      // Filter based on selected division
      if (filterDivision === "ALL") {
        if (p.group === "RMA") return; // Exclude RMA from total plan when ALL
      } else if (p.group !== filterDivision) {
        return;
      }
      
      const factor = p.factor || 1;
      const monthUnits = getScopedPlanTotalForMonth({
        monthPlan: currentMonthPlan,
        target: p,
        products: catalogPool,
      });
      totalUnconverted += monthUnits;
      total += monthUnits * factor;
    });

    return { total, totalUnconverted };
  }, [monthlyPlan, products, filterDivision, selectedYear, selectedMonth]);

  const isMonthlyPlanActive = activeTab === "monthly-plan";
  const monthlyPlanExecution = useMemo(() => {
    if (!isMonthlyPlanActive) return [];
    const year = selectedYear.toString();
    const month = String(selectedMonth).padStart(2, '0');
    const ym = `${year}-${month}`;
    const currentMonthPlan = monthlyPlan[ym] || {};
    const catalogPool = [...products, ...SUNHOUSE_PRODUCTS];
    
    // Filter production logs for this month
    const monthLogs = productionLogs.filter(log => log.date.startsWith(ym));

    // Check if current formDate is already saved in logs
    const hasSavedFormDate = productionLogs.some(log => log.date === formDate);

    // Resolve all relevant product IDs into canonical IDs in products
    const canonicalProductIdsSet = new Set<string>();
    const addResolvedId = (rawEntity: string | { productId?: string; productCode?: string; productName?: string; productGroup?: string }) => {
      const normalizedEntity = typeof rawEntity === 'string'
        ? rawEntity.split('::SCOPE:')[0]
        : rawEntity;
      const matched =
        resolveProductRecord(normalizedEntity, products) ||
        (() => {
          const fromPool = resolveProductRecord(normalizedEntity, catalogPool);
          return fromPool ? resolveProductRecord(fromPool, products) : null;
        })();
      if (matched) canonicalProductIdsSet.add(matched.id);
    };
    Object.keys(currentMonthPlan).forEach(addResolvedId);
    monthLogs.forEach(log => addResolvedId(log));
    if (!hasSavedFormDate && formDate.startsWith(ym)) {
      formModelItems.forEach(item => addResolvedId(item));
    }

    const existingProductIds = Array.from(canonicalProductIdsSet);

    const yearWeeks = getYearWeeks(Number(year));
    const selectedWeekObj = yearWeeks.find(w => w.id === executionFilterWeek) || yearWeeks[0];
    const isDateInSelectedWeek = (dateStr: string) => {
      return selectedWeekObj ? selectedWeekObj.days.some(d => d.dateStr === dateStr) : false;
    };

    const items = existingProductIds.map(prodId => {
      const p = products.find(prod => prod.id === prodId)!;

      // Sum of plan based on filter type (strict scoped matching, no cross-group alias leak)
      let planQty = 0;
      if (executionFilterType === "MONTH") {
        planQty = getScopedPlanTotalForMonth({
          monthPlan: currentMonthPlan,
          target: p,
          products: catalogPool,
        });
      } else if (executionFilterType === "WEEK") {
        if (selectedWeekObj) {
          selectedWeekObj.days.forEach(dInfo => {
            const [yStr, mStr, dStr] = dInfo.dateStr.split("-");
            const ymKey = `${yStr}-${mStr}`;
            const dayVal = Number(dStr);
            planQty += getScopedPlanValueForDay({
              monthPlan: monthlyPlan[ymKey],
              target: p,
              dayNum: dayVal,
              products: catalogPool,
            });
          });
        }
      } else if (executionFilterType === "DAY") {
        planQty = getScopedPlanValueForDay({
          monthPlan: currentMonthPlan,
          target: p,
          dayNum: executionFilterDay,
          products: catalogPool,
        });
      }

      // Sum of actual produced based on filter type
      let actualQty = 0;
      let actualEqQty = 0;

      if (executionFilterType === "MONTH") {
        monthLogs.forEach(log => {
          if (isSameScopedProduct(log, p, catalogPool)) {
            actualQty += log.actualUnits || 0;
            actualEqQty += log.equivalentProducts || 0;
          }
        });
      } else if (executionFilterType === "WEEK") {
        productionLogs.forEach(log => {
          if (isDateInSelectedWeek(log.date) && isSameScopedProduct(log, p, catalogPool)) {
            actualQty += log.actualUnits || 0;
            actualEqQty += log.equivalentProducts || 0;
          }
        });
      } else if (executionFilterType === "DAY") {
        const filterDateStr = `${year}-${month}-${String(executionFilterDay).padStart(2, '0')}`;
        productionLogs.forEach(log => {
          if (log.date === filterDateStr && isSameScopedProduct(log, p, catalogPool)) {
            actualQty += log.actualUnits || 0;
            actualEqQty += log.equivalentProducts || 0;
          }
        });
      }

      // Add unsaved form values ONLY when (formDate, formShift, prodId) has no official saved log
      const prodFactor: number = Number((p as any).factor) || 1;
      let includeForm = false;
      if (executionFilterType === "MONTH") {
        includeForm = formDate.startsWith(ym);
      } else if (executionFilterType === "WEEK") {
        includeForm = isDateInSelectedWeek(formDate);
      } else if (executionFilterType === "DAY") {
        const filterDateStr = `${year}-${month}-${String(executionFilterDay).padStart(2, '0')}`;
        includeForm = formDate === filterDateStr;
      }

      if (includeForm) {
        const mergedDayActual = calculateDateActualWithDraft({
          targetDate: formDate,
          target: p,
          officialLogs: productionLogsAggIndex.dedupedLogs,
          products,
          liveDraftDate: formDate,
          liveDraftShift: formShift,
          liveDraftItems: formModelItemsRef.current,
          liveDraftSlots: formSlots,
          preferLiveDraftForCurrentShift: false,
          aggIndex: productionLogsAggIndex,
        });
        const officialOnlyDayActual = calculateDateActualWithDraft({
          targetDate: formDate,
          target: p,
          officialLogs: productionLogsAggIndex.dedupedLogs,
          products,
          preferLiveDraftForCurrentShift: false,
          aggIndex: productionLogsAggIndex,
        });
        const unsavedDelta = Math.max(0, mergedDayActual - officialOnlyDayActual);
        if (unsavedDelta > 0) {
          actualQty += unsavedDelta;
          actualEqQty += Math.round(unsavedDelta * prodFactor);
        }
      }

      const planEqQty = planQty * prodFactor;
      const diffQty = actualQty - planQty; // How much ahead (+) or behind (-) of plan
      const progressPercent = planQty > 0 ? Number(((actualQty / planQty) * 100).toFixed(1)) : (actualQty > 0 ? 100 : 0);

      return {
        product: p,
        planQty,
        planEqQty,
        actualQty,
        actualEqQty,
        diffQty,
        progressPercent,
      };
    });

    // Apply division filter
    const filteredItems = items.filter(item => filterDivision === "ALL" || item.product.group === filterDivision);

    // Sort by group, then by product code
    return filteredItems.sort((a, b) => a.product.group.localeCompare(b.product.group) || a.product.code.localeCompare(b.product.code));
  }, [isMonthlyPlanActive, monthlyPlan, productionLogs, productionLogsAggIndex, products, formDate, formShift, formSlots, formModelItems, filterDivision, executionFilterType, executionFilterDay, executionFilterWeek, selectedYear, selectedMonth]);

  // Thống kê tóm tắt đầu não
  const kpis = useMemo(() => {
    const metricsToUse = selectedYear === 2026 ? dashboardWholeYear2026 : metrics2025;
    const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
    const hasSavedFormDate = productionLogs.some(log => log.date === formDate);
    const isFormMonth = formDate.startsWith(monthPrefix);
    const scope = summarizeReportDays(dashboardReportDays, filterDivision, monthPrefix);
    const finished = filterDivision === "ALL"
      ? { eq: summarizeReportDays(dashboardReportDays, 'MLN', monthPrefix).eq + summarizeReportDays(dashboardReportDays, 'BG', monthPrefix).eq,
          actual: summarizeReportDays(dashboardReportDays, 'MLN', monthPrefix).actual + summarizeReportDays(dashboardReportDays, 'BG', monthPrefix).actual }
      : scope;
    const totalEqProd_display = finished.eq;
    const totalActualUnitsMonth_display = finished.actual;
    const totalEqProd_productivity = scope.eq;
    const totalOfficialMonth = scope.official;
    const totalSeasonalMonth = scope.seasonal;
    const totalMandaysMonth = totalOfficialMonth + totalSeasonalMonth;
    const filteredLogs = dashboardReportLogs.filter(log => log.date.startsWith(monthPrefix) && (filterDivision === "ALL" || log.productGroup === filterDivision));

    // Tổng sản lượng quy đổi cả năm (phát sinh)
    const totalEqProducts = metricsToUse
      .filter((m) => m.equivalentProducts !== null)
      .reduce((sum, m) => sum + (m.equivalentProducts || 0), 0);

    // Tổng số ngày công tích lũy
    const totalMandays = metricsToUse
      .filter((m) => m.productionMandays !== null)
      .reduce((sum, m) => sum + (m.productionMandays || 0), 0);

    // Hiệu suất trung bình cả năm (NSLĐ luỹ kế năm) - Sử dụng logic giống biểu đồ so sánh
    const filledMetrics = metricsToUse.filter(m => 
      m.equivalentProducts !== null && 
      m.productionMandays !== null && 
      m.productionMandays > 0
    );
    
    let avgLaborProductivity = 0;
    if (filledMetrics.length > 0) {
      const sumEq = filledMetrics.reduce((sum, m) => sum + (m.equivalentProducts || 0), 0);
      const sumDays = filledMetrics.reduce((sum, m) => sum + (m.productionMandays || 0), 0);
      avgLaborProductivity = Number(((sumEq / sumDays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(1));
    }

    // Revenue Calculation (strict scoped lookup, live products priority)
    const plannedRevenue = Object.entries(monthlyPlan).reduce((acc: number, [ym, productsInMonth]) => {
      // Only count for current month
      const [fYear, fMonth] = formDate.split("-");
      if (ym !== monthPrefix) return acc;

      return acc + Object.entries(productsInMonth).reduce((acc2: number, [prodId, days]) => {
        const basePlanId = prodId.split('::SCOPE:')[0];
        const prod = resolveProductRecord(basePlanId, products);
        if (!prod || prod.price === undefined) return acc2;
        
        // Exclude RMA when ALL
        if (filterDivision === "ALL" && prod.group === "RMA") return acc2;
        
        // Filter by group if not ALL
        if (filterDivision !== "ALL" && prod.group !== filterDivision) return acc2;
        
        const dayValues = Object.values(days) as number[];
        const totalUnits = dayValues.reduce((s: number, v: number) => s + v, 0);
        const price = prod.price || 0;
        return acc2 + (totalUnits * price);
      }, 0);
    }, 0);

    const actualRevenue = filteredLogs.reduce((acc, log) => {
        const prod = resolveProductRecord(log, products);
        if (!prod || prod.price === undefined) return acc;
        
        // Exclude RMA when ALL
        if (filterDivision === "ALL" && log.productGroup === "RMA") return acc;
        
        // Filter by group if not ALL
        if (filterDivision !== "ALL" && log.productGroup !== filterDivision) return acc;
        
        return acc + (log.actualUnits * (prod.price || 0));
    }, 0);

    // Add active form revenue if not saved yet
    let finalActualRevenue = actualRevenue;
    if (isFormMonth && !hasSavedFormDate) {
      formModelItems.forEach(item => {
        const prod = resolveProductRecord(item, products);
        if (!prod || prod.price === undefined) return;
        
        // Exclude RMA when ALL
        if (filterDivision === "ALL" && prod.group === "RMA") return;
        
        // Filter by group if not ALL
        if (filterDivision !== "ALL" && prod.group !== filterDivision) return;
        
        const actualUnits = calculateModelTotalActual(item.hourlyActuals);
        finalActualRevenue += actualUnits * (prod.price || 0);
      });
    }

    const monthTarget = operationalNsldTarget(selectedMonth, filterDivision);
    const yearTarget = 110;

    const bgScope = summarizeReportDays(dashboardReportDays, 'BG', monthPrefix);
    const rmaScope = summarizeReportDays(dashboardReportDays, 'RMA', monthPrefix);
    const combinedBgRmaEq = bgScope.eq + rmaScope.eq;
    const combinedBgRmaMandays = bgScope.official + bgScope.seasonal + rmaScope.official + rmaScope.seasonal;
    const combinedBgRmaLp = combinedBgRmaMandays > 0 ? Number((combinedBgRmaEq / combinedBgRmaMandays / 9.03 * 100).toFixed(1)) : 0;

    return {
      totalEqProducts,
      totalMandays,
      avgLaborProductivity,
      currentJulyEq: Math.round(totalEqProd_display) || 0,
      currentJulyUnconverted: Math.round(totalActualUnitsMonth_display) || 0,
      currentJulyMandays: Math.round(totalMandaysMonth) || 0,
      currentJulyOfficial: Math.round(totalOfficialMonth) || 0,
      currentJulySeasonal: Math.round(totalSeasonalMonth) || 0,
      currentJulyProductivity: reportProductivity(scope),
      annualCoverage: filledMetrics.map(m=>m.month),
      annualScope: "TOÀN PXLR",
      currentJulyCompletionRate: totalMonthlyPlanUnits.total > 0 ? Number(((totalEqProd_display / totalMonthlyPlanUnits.total) * 100).toFixed(1)) || 0 : 0,
      plannedRevenue,
      actualRevenue: finalActualRevenue,
      monthTarget,
      yearTarget,
      combinedBgRmaLp,
      combinedBgRmaEq,
      combinedBgRmaMandays
    };
  }, [selectedYear, dashboardReportDays, dashboardReportLogs, dashboardWholeYear2026, processedMetrics2026, metrics2025, filterDivision, productionLogs, monthlyPlan, products, formDate, formAggregates, formWorkersCount, totalMonthlyPlanUnits, formOfficialCountRO, formOfficialCountBG, formSeasonalCountRO, formSeasonalCountBG, formWorkersCountRO, formWorkersCountBG, formModelItems]);

  const monthlyComparisonChartData = useMemo(() => Array.from({length:12}, (_,i)=>{
    const month = i+1;
    const scope = summarizeReportDays(dashboardReportDays,filterDivision,`${selectedYear}-${String(month).padStart(2,'0')}`);
    const historical = (selectedYear===2026 ? processedMetrics2026 : metrics2025).find(m=>m.month===month);
    return {month:`Tháng ${month}`,productivity:historical?.laborProductivityPercent ?? reportProductivity(scope)};
  }), [selectedYear, filterDivision, dashboardReportDays, processedMetrics2026, metrics2025]);

  const dailyChartData = useMemo(() => {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const targetMonthStr = months[selectedMonth - 1];
    const prefix = `${selectedYear}-${String(selectedMonth).padStart(2,'0')}`;
    const current = [...dashboardReportDays].filter(([date])=>date.startsWith(prefix)).sort(([a],[b])=>a.localeCompare(b));
    if(current.length && selectedYear===2026 && selectedMonth>=10) return current.map(([date,groups])=>({date:date.slice(-2)+'-'+targetMonthStr,nsld:reportProductivity(groups[filterDivision]),output:groups[filterDivision].eq}));
    return combinedDailyReports
      .filter(r => r.date.endsWith(`-${targetMonthStr}`))
      .map(r => ({
        date: r.date,
        nsld: r.combinedNsld,
        output: r.totalOutput
      }));
  }, [combinedDailyReports, selectedMonth, selectedYear, filterDivision, dashboardReportDays]);

  const weeklyChartData = useMemo(() => {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const targetMonthStr = months[selectedMonth - 1];
    
    const prefix = `${selectedYear}-${String(selectedMonth).padStart(2,'0')}`;
    const current = [...dashboardReportDays].filter(([date])=>date.startsWith(prefix));
    if(current.length && selectedYear===2026 && selectedMonth>=10){
      return getYearWeeks(selectedYear).map(w=>{
        const values=current.filter(([date])=>w.days.some(d=>d.dateStr===date)).map(([,groups])=>groups[filterDivision]);
        const eq=values.reduce((n,v)=>n+v.eq,0),official=values.reduce((n,v)=>n+v.official,0),seasonal=values.reduce((n,v)=>n+v.seasonal,0);
        return {week:`W${w.id}`,nsld:reportProductivity({actual:0,eq,official,seasonal}),output:eq,hasData:values.length>0};
      }).filter(w=>w.hasData);
    }
    // Group combinedDailyReports into chunks of 7 days
    const weeks: any[] = [];
    const filteredReports = combinedDailyReports.filter(r => r.date.endsWith(`-${targetMonthStr}`));
    
    for (let i = 0; i < filteredReports.length; i += 7) {
      const chunk = filteredReports.slice(i, i + 7);
      const totalOutput = chunk.reduce((sum, r) => sum + r.totalOutput, 0);
      const totalCong = chunk.reduce((sum, r) => sum + r.totalCong, 0);
      const nsld = totalCong > 0 ? Number(((totalOutput / totalCong) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2)) : 0;
      weeks.push({
        week: `Tuần ${Math.floor(i / 7) + 1}`,
        nsld,
        output: totalOutput
      });
    }
    return weeks;
  }, [combinedDailyReports, selectedMonth, selectedYear, filterDivision, dashboardReportDays]);

  const yearlyChartData = useMemo(() => {
    const weighted = (metrics:MonthlyMetric[]) => {
      const valid=metrics.filter(m=>m.productionMandays!=null && m.productionMandays>0 && m.equivalentProducts!=null);
      return reportProductivity({actual:0,eq:valid.reduce((a,m)=>a+(m.equivalentProducts||0),0),official:valid.reduce((a,m)=>a+(m.productionMandays||0),0),seasonal:0});
    };
    return [{year:"2025",productivity:filterDivision==="ALL"?weighted(metrics2025):null},{year:"2026 - Toàn PXLR",productivity:weighted(dashboardWholeYear2026)}];
  }, [metrics2025, dashboardWholeYear2026, filterDivision]);

  // So sánh NSLĐ thực tế với Năm 2025 và chỉ tiêu đặt ra
  const simulatedHistoryMetrics = useMemo(() => {
    const currentHistoryMetrics = historyYear === 2025 ? metrics2025 : processedMetrics2026;

    return currentHistoryMetrics.map(m => {
      // 1. NSLĐ đã lưu thực tế của năm hiện tại được chọn
      const actualNSLD = m.laborProductivityPercent;

      // 2. NSLĐ Năm 2025 để đối chiếu
      const metric2025 = metrics2025.find(x => x.month === m.month);
      const nsld2025 = metric2025 ? metric2025.laborProductivityPercent : null;

      // 3. Mục tiêu tháng lấy từ monthlyTargets
      const targetNSLD = monthlyTargets[`${historyYear}-${m.month}`] || 110;
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      const isPastOrCurrent = historyYear < currentYear || (historyYear === currentYear && m.month <= currentMonth);

      return {
        month: `T${m.month}`,
        monthFullName: `Tháng ${m.month}`,
        monthNum: m.month,
        actualNSLD: actualNSLD,
        nsld2025: nsld2025,
        targetNSLD: targetNSLD,
        hasActualData: actualNSLD !== null && isPastOrCurrent,
      };
    });
  }, [historyYear, metrics2025, processedMetrics2026, monthlyTargets]);

  // Biểu đồ so sánh NSLĐ lũy kế cả năm của năm 2025 và năm 2026 (chỉ thể hiện năm thôi không cần tháng)
  const yearlyCumulativeCompareData = useMemo(() => {
    const calcYearly = (metrics: MonthlyMetric[]) => {
      // Ưu tiên tính lũy kế theo tổng sản phẩm quy đổi và tổng ngày công của các tháng đã điền
      const filled = metrics.filter(m => m.equivalentProducts !== null && m.productionMandays !== null && m.productionMandays > 0);
      if (filled.length > 0) {
        const sumEq = filled.reduce((sum, m) => sum + (m.equivalentProducts || 0), 0);
        const sumDays = filled.reduce((sum, m) => sum + (m.productionMandays || 0), 0);
        return Number(((sumEq / sumDays) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(1));
      }
      // Nếu không có, lấy trung bình cộng của các tháng có dữ liệu NSLĐ nhập trực tiếp
      const filledNSLD = metrics.filter(m => m.laborProductivityPercent !== null);
      if (filledNSLD.length > 0) {
        return Number((filledNSLD.reduce((sum, m) => sum + (m.laborProductivityPercent || 0), 0) / filledNSLD.length).toFixed(1));
      }
      return 0;
    };

    const val2025 = calcYearly(metrics2025);
    const val2026 = calcYearly(processedMetrics2026);

    return [
      {
        name: "Lũy Kế Cả Năm",
        "Năm 2025": val2025,
        "Năm 2026": val2026,
      }
    ];
  }, [metrics2025, processedMetrics2026]);


  // Helper to get previous day formatted as YYYY-MM-DD safely
  const getPreviousDayStr = (dateStr: string): string => {
    const parts = dateStr.split("-");
    if (parts.length !== 3) return "";
    const year = parseInt(parts[0]);
    const month = parseInt(parts[1]) - 1; // 0-indexed
    const day = parseInt(parts[2]);
    const date = new Date(year, month, day);
    date.setDate(date.getDate() - 1);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };


  const dailySummaries = useMemo(() => {
    const groups: { [date: string]: ProductionLog[] } = {};
    const filteredLogs = filterDivision === "ALL" 
      ? productionLogs 
      : productionLogs.filter(log => log.productGroup === filterDivision);
      
    filteredLogs.forEach((log) => {
      if (!groups[log.date]) {
        groups[log.date] = [];
      }
      groups[log.date].push(log);
    });

    const summaryList = Object.keys(groups).map((date) => {
      const logs = groups[date];
      const totalActual = logs.reduce((sum, l) => sum + (l.actualUnits || 0), 0);
      const totalEquivalent = logs.reduce((sum, l) => sum + (l.equivalentProducts || 0), 0);

      // Nhóm theo shift & line để tính số công thực tế không bị nhân bản
      const shiftLineWorkers: { [key: string]: number } = {};
      logs.forEach((log) => {
        const key = `${log.shift}_${log.lineId}`;
        shiftLineWorkers[key] = Math.max(shiftLineWorkers[key] || 0, log.workersCount || 0);
      });
      const totalWorkers = Object.values(shiftLineWorkers).reduce((sum, w) => sum + (w || 0), 0);

      const avgProductivity = (totalWorkers > 0 && !Number.isNaN(Number(totalEquivalent)) && !Number.isNaN(Number(totalWorkers)))
        ? Number(((totalEquivalent / totalWorkers) / INDUSTRIAL_STANDARDS.standardQtyPerManday * 100).toFixed(2))
        : 0;

      const uniqueProducts = Array.from(new Set(logs.map((l) => l.productName)));
      const uniqueLines = Array.from(new Set(logs.map((l) => l.lineName)));
      const shiftCount = Array.from(new Set(logs.map((l) => l.shift))).length;

      return {
        date,
        totalActual,
        totalEquivalent,
        totalWorkers,
        avgProductivity,
        uniqueProducts,
        uniqueLines,
        shiftCount,
        recordsCount: logs.length,
      };
    });

    return summaryList.sort((a, b) => b.date.localeCompare(a.date));
  }, [productionLogs, filterDivision]);

  const logsDates = useMemo(() => {
    const dates = Array.from(new Set(productionLogs.map((l) => l.date))) as string[];
    return dates.sort((a, b) => b.localeCompare(a));
  }, [productionLogs]);

  const displayProductionLogs = useMemo(() => {
    return productionLogs.filter((log) => {
      const matchDivision = filterDivision === "ALL" || log.productGroup === filterDivision;
      const matchDate = recordsFilterDate === "ALL" || log.date === recordsFilterDate;
      return matchDivision && matchDate;
    }).sort((a, b) => b.date.localeCompare(a.date) || b.shift.localeCompare(a.shift));
  }, [productionLogs, filterDivision, recordsFilterDate]);

  const displayDailySummaries = useMemo(() => {
    if (recordsFilterDate === "ALL") return dailySummaries;
    return dailySummaries.filter(summary => summary.date === recordsFilterDate);
  }, [dailySummaries, recordsFilterDate]);

  const hourlyChartData = useMemo(() => {
    const targetDate = recordsFilterDate;
    const filteredLogs = productionLogs.filter((log) => {
      const matchDate = targetDate === "ALL" || log.date === targetDate;
      const matchDivision = filterDivision === "ALL" || log.productGroup === filterDivision;
      return matchDate && matchDivision;
    });

    const slotsMap = [
      { key: "8H - 9H", label: "08:00 - 09:00" },
      { key: "9H - 10H", label: "09:00 - 10:00" },
      { key: "10H - 11H", label: "10:00 - 11:00" },
      { key: "11H - 12H", label: "11:00 - 12:00" },
      { key: "13H - 14H", label: "13:00 - 14:00" },
      { key: "14H - 15H", label: "14:00 - 15:00" },
      { key: "15H - 16H", label: "15:00 - 16:00" },
      { key: "16H - 17H", label: "16:00 - 17:00" },
      { key: "17H - 18H", label: "17:00 - 18:00" },
      { key: "18H - 19H", label: "18:00 - 19:00" },
      { key: "19H - 20H", label: "19:00 - 20:00" },
    ];

    return slotsMap.map(({ key, label }) => {
      let qty = 0;
      let eqQty = 0;
      
      const shiftWorkersMap: { [shiftKey: string]: number } = {};

      filteredLogs.forEach((log) => {
        const val = getModelSlotActual(log.hourlyActuals, key);
        if (val > 0) {
          qty += val;
          eqQty += Math.round(val * (log.equivalentFactor || 1));
          
          // Get unique worker count for this shift-hour
          const shiftKey = `${log.date}_${log.lineId}_${log.shift}`;
          if (!shiftWorkersMap[shiftKey]) {
            shiftWorkersMap[shiftKey] = (log.hourlyWorkers && (log.hourlyWorkers[key] || getModelSlotActual(log.hourlyWorkers as any, key))) || log.workersCount || 0;
          }
        }
      });
      
      const sumWorkers = Object.values(shiftWorkersMap).reduce((a, b) => a + b, 0);
      let nslđ: number | null = null;
      if (sumWorkers > 0) {
        // standardQtyPerManday is per 8h, so per hour is standardQtyPerManday / 8
        const hourlyStandard = INDUSTRIAL_STANDARDS.standardQtyPerManday / 8;
        nslđ = Number(((eqQty / (sumWorkers * hourlyStandard)) * 100).toFixed(1));
      }

      return {
        slotName: label,
        "Sản lượng (Cái)": qty,
        "Quy đổi (SP)": eqQty,
        "NSLĐ Đạt (%)": nslđ,
      };
    });
  }, [productionLogs, filterDivision, recordsFilterDate]);


  const formHourlyChartData = useMemo(() => {
    const productById = new Map<string, ProductDefinition>();
    for (const p of products) {
      if (p?.id) productById.set(p.id, p);
    }
    const fallbackProduct = products[0];
    const itemMetas = formModelItems.map((item) => {
      const p = productById.get(item.productId) || fallbackProduct;
      if (!p) return null;
      let bucket: 'RO' | 'RMA' | 'BG' | 'OTHER' = 'OTHER';
      if (p.group === "RMA") {
        bucket = 'RMA';
      } else if (p.group === "MLN") {
        const isRMA = p.name.toLowerCase().includes("rma") || p.code.toLowerCase().includes("rma") || p.id.toLowerCase().includes("rma");
        bucket = isRMA ? 'RMA' : 'RO';
      } else if (p.group === "BG") {
        bucket = 'BG';
      }
      return { hourlyActuals: item.hourlyActuals, factor: p.factor, bucket };
    });

    const hourlyStd = INDUSTRIAL_STANDARDS.standardQtyPerManday / 8;

    return formSlots.map(slot => {
      let sumEqRO = 0;
      let sumEqRMA = 0;
      let sumEqBG = 0;
      for (let i = 0; i < itemMetas.length; i++) {
        const m = itemMetas[i];
        if (!m) continue;
        const eq = Math.round((m.hourlyActuals[slot] || 0) * m.factor);
        if (m.bucket === 'RMA') sumEqRMA += eq;
        else if (m.bucket === 'RO') sumEqRO += eq;
        else if (m.bucket === 'BG') sumEqBG += eq;
      }

      const workersRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
      const workersRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
      const workersBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);

      const prodPctRO = workersRO > 0 ? Number(((sumEqRO / (workersRO * hourlyStd)) * 100).toFixed(1)) : 0;
      const prodPctRMA = workersRMA > 0 ? Number(((sumEqRMA / (workersRMA * hourlyStd)) * 100).toFixed(1)) : 0;
      const prodPctBG = workersBG > 0 ? Number(((sumEqBG / (workersBG * hourlyStd)) * 100).toFixed(1)) : 0;

      const totalWorkers = workersRO + workersRMA + workersBG;
      const totalEq = sumEqRO + sumEqRMA + sumEqBG;
      const prodPctDCLR = totalWorkers > 0 ? Number(((totalEq / (totalWorkers * hourlyStd)) * 100).toFixed(1)) : 0;

      return {
        slot,
        "DCRO": prodPctRO,
        "DCRMA": prodPctRMA,
        "DCBG": prodPctBG,
        "DCLR": prodPctDCLR
      };
    });
  }, [formSlots, formModelItems, products, formOfficialWorkersRO, formSeasonalWorkersRO, formOfficialWorkersRMA, formSeasonalWorkersRMA, formOfficialWorkersBG, formSeasonalWorkersBG]);

  // --- EVENT HANDLERS ---
  const autoSyncAttendanceToForm = (targetDate: string, force = false) => {
    // 1. Bảo vệ dữ liệu đã lưu: Nếu đã có nhật ký ca cho Ngày + Ca này, 
    // tuyệt đối KHÔNG tự động ghi đè từ điểm danh để giữ tính "Cố định",
    // trừ khi người dùng chủ động nhấn nút "Đồng bộ từ điểm danh" (force = true).
    const hasSavedLogsForThisShift = productionLogs.some(log => log.date === targetDate && log.shift === formShift);
    
    if (hasSavedLogsForThisShift && !force) {
      // Đã có dữ liệu chuẩn trong DB cho ca này, không tự ý nạp từ Live QR
      return;
    }

    const today = new Date();
    const todayStr = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, '0') + "-" + String(today.getDate()).padStart(2, '0');
    const isPastDate = targetDate < todayStr;
    const hasAnySavedLogsForDate = productionLogs.some(log => log.date === targetDate);

    if (isPastDate && hasAnySavedLogsForDate && !force) {
      return;
    }

    const dateLogs = attendanceLogs.filter(a => a.date === targetDate);
    if (dateLogs.length === 0) return;

    const newOffRO: { [slot: string]: number } = { ...formOfficialWorkersRO };
    const newSeasRO: { [slot: string]: number } = { ...formSeasonalWorkersRO };
    const newOffBG: { [slot: string]: number } = { ...formOfficialWorkersBG };
    const newSeasBG: { [slot: string]: number } = { ...formSeasonalWorkersBG };
    const newOffRMA: { [slot: string]: number } = { ...formOfficialWorkersRMA };
    const newSeasRMA: { [slot: string]: number } = { ...formSeasonalWorkersRMA };

    formSlots.forEach(s => {
      newOffRO[s] = 0;
      newSeasRO[s] = 0;
      newOffBG[s] = 0;
      newSeasBG[s] = 0;
      newOffRMA[s] = 0;
      newSeasRMA[s] = 0;
    });

    const slotStartHours: Record<string, number> = {
      "8H - 9H": 8, "9H - 10H": 9, "10H - 11H": 10, "11H - 12H": 11,
      "13H - 14H": 13, "14H - 15H": 14, "15H - 16H": 15, "16H - 17H": 16,
      "17H - 18H": 17, "18H - 19H": 18, "19H - 20H": 19, "20H - 21H": 20
    };

    // Nhóm logs theo workerId để xử lý chính xác 1 nhân sự / 1 slot
    const logsByWorker = dateLogs.reduce((acc, log) => {
      if (!acc[log.workerId]) acc[log.workerId] = [];
      acc[log.workerId].push(log);
      return acc;
    }, {} as Record<string, AttendanceRecord[]>);

    Object.keys(logsByWorker).forEach(workerId => {
      const w = workers.find(x => x.id === workerId);
      if (!w) return;

      const wLogs = logsByWorker[workerId];

      formSlots.forEach(slot => {
        const parsed = parseSlotRange(slot);
        let slotStart = parsed ? (parsed.startMin / 60) : slotStartHours[slot];
        if (slotStart === undefined) {
          const match = slot.match(/^(\d+)H/i);
          if (match) slotStart = parseInt(match[1], 10);
        }
        if (slotStart === undefined) return;
        const slotEnd = parsed ? (parsed.endMin / 60) : (slotStart + 1);

        // Tính tổng thời gian worker này làm việc trong slot, chia theo Division
        let durationRO = 0;
        let durationBG = 0;
        let durationRMA = 0;
        let activeInSlot = false;

        wLogs.forEach(log => {
          const checkInDate = new Date(log.checkInTime);
          const checkinDecimal = checkInDate.getHours() + (checkInDate.getMinutes() / 60);
          const checkOutDate = log.checkOutTime ? new Date(log.checkOutTime) : null;
          // Nếu chưa check-out, xem như nhân sự vẫn đang làm việc suốt ca (24h)
          const checkoutDecimal = checkOutDate ? checkOutDate.getHours() + (checkOutDate.getMinutes() / 60) : 24;
          const actualDivision = log.scannedDivision || w.division || 'RO';

          const overlapStart = Math.max(slotStart, checkinDecimal);
          const overlapEnd = Math.min(slotEnd, checkoutDecimal);
          const workDuration = Math.max(0, overlapEnd - overlapStart);

          if (workDuration > 0) {
            if (actualDivision === 'RO') durationRO += workDuration;
            else if (actualDivision === 'BG') durationBG += workDuration;
            else if (actualDivision === 'RMA') durationRMA += workDuration;
          }

          // Kiểm tra xem nhân sự có mặt trong slot này không
          if (checkinDecimal < slotEnd && checkoutDecimal > slotStart) {
            activeInSlot = true;
          }
        });

        // Tìm bộ phận mà worker dành nhiều thời gian nhất trong slot này
        let majorityDivision: WorkerDivision = 'RO';
        let maxDuration = durationRO;

        if (durationBG > maxDuration) {
          majorityDivision = 'BG';
          maxDuration = durationBG;
        }
        if (durationRMA > maxDuration) {
          majorityDivision = 'RMA';
          maxDuration = durationRMA;
        }

        if (maxDuration === 0 && activeInSlot) {
          const latestLog = wLogs[wLogs.length - 1];
          majorityDivision = (latestLog?.scannedDivision || w.division || 'RO') as WorkerDivision;
        }

        // Quy tắc tính công:
        // - Làm từ 20 phút trở lên trong khung giờ (>= 0.33)
        // - HOẶC có mặt trong slot và chưa check out
        const shouldCount = maxDuration >= 0.33 || (activeInSlot && (!wLogs[wLogs.length - 1].checkOutTime || maxDuration > 0));

        if (shouldCount) {
          // Quy tắc phân loại loại nhân sự:
          // 1. NS chính thức (OFFICIAL) -> Tính vào NS chính thức
          // 2. NS thử việc (PROBATION) -> VẪN TÍNH LÀ NS CHÍNH THỨC theo yêu cầu
          // 3. NS thời vụ (SEASONAL) -> Tính vào NS thời vụ
          const isOfficialOrProbation = w.type === 'OFFICIAL' || w.type === 'PROBATION';
          const isSeasonal = w.type === 'SEASONAL';

          if (majorityDivision === 'RO') {
            if (isOfficialOrProbation) newOffRO[slot] = (newOffRO[slot] || 0) + 1;
            else if (isSeasonal) newSeasRO[slot] = (newSeasRO[slot] || 0) + 1;
            else newOffRO[slot] = (newOffRO[slot] || 0) + 1;
          } else if (majorityDivision === 'BG') {
            if (isOfficialOrProbation) newOffBG[slot] = (newOffBG[slot] || 0) + 1;
            else if (isSeasonal) newSeasBG[slot] = (newSeasBG[slot] || 0) + 1;
            else newOffBG[slot] = (newOffBG[slot] || 0) + 1;
          } else if (majorityDivision === 'RMA') {
            if (isOfficialOrProbation) newOffRMA[slot] = (newOffRMA[slot] || 0) + 1;
            else if (isSeasonal) newSeasRMA[slot] = (newSeasRMA[slot] || 0) + 1;
            else newOffRMA[slot] = (newOffRMA[slot] || 0) + 1;
          }
        }
      });
    });

    const isWorkersDifferent = (a: Record<string, number>, b: Record<string, number>) => {
      const keysA = Object.keys(a);
      const keysB = Object.keys(b);
      if (keysA.length !== keysB.length) return true;
      return keysA.some(k => a[k] !== b[k]);
    };

    if (isWorkersDifferent(newOffRO, formOfficialWorkersRO)) setFormOfficialWorkersRO(newOffRO);
    if (isWorkersDifferent(newSeasRO, formSeasonalWorkersRO)) setFormSeasonalWorkersRO(newSeasRO);
    if (isWorkersDifferent(newOffBG, formOfficialWorkersBG)) setFormOfficialWorkersBG(newOffBG);
    if (isWorkersDifferent(newSeasBG, formSeasonalWorkersBG)) setFormSeasonalWorkersBG(newSeasBG);
    if (isWorkersDifferent(newOffRMA, formOfficialWorkersRMA)) setFormOfficialWorkersRMA(newOffRMA);
    if (isWorkersDifferent(newSeasRMA, formSeasonalWorkersRMA)) setFormSeasonalWorkersRMA(newSeasRMA);
  };

  useEffect(() => {
    // Tự động đồng bộ báo cáo khi có thay đổi điểm danh
    if (attendanceLogs.length > 0) {
      autoSyncAttendanceToForm(formDate);
    }
  }, [attendanceLogs, formDate, formSlots.length]);

  const syncAttendanceToForm = () => {
    const dateLogs = attendanceLogs.filter(a => a.date === formDate);
    if (dateLogs.length === 0) {
      alert("Không có dữ liệu điểm danh nào cho ngày " + formDate);
      return;
    }
    autoSyncAttendanceToForm(formDate, true);
    alert(`Đã đồng bộ ${dateLogs.length} lượt điểm danh vào bảng ghi nhật ký ca ngày ${formDate}!`);
  };

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newDate = e.target.value;
    if (!newDate) return;
    setFormDate(newDate);
  };

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault();

    if (conflictRef.current.some(c => c.date === formDate)) { setFormMessage("⚠️ Ngày này có nhật ký đang chênh giữa máy và máy chủ. Giữ bản nháp, cần đối chiếu trước khi chốt ca."); return; }
    const targetLine = SUNHOUSE_LINES.find((l) => l.id === formLineId) || SUNHOUSE_LINES[0];

    // Kiểm tra tính hợp lệ của danh sách model
    if (formModelItems.length === 0) {
      setFormMessage("⚠️ Vui lòng thêm ít nhất một model sản phẩm");
      return;
    }

    if (formWorkersCount <= 0) {
      setFormMessage(`⚠️ Tổng số công nhân tham gia phải lớn hơn 0`);
      return;
    }

    let totalEquivalent = 0;

    for (const item of formModelItems) {
      const cleanHourly = canonicalizeHourlyActuals(item.hourlyActuals);
      const actualUnits = calculateModelTotalActual(cleanHourly, formSlots);
      if (actualUnits < 0) {
        const prodDef = resolveProductRecord(item, products);
        setFormMessage(`⚠️ Sản lượng hoàn thành cho model "${prodDef?.name || item.productId}" không được âm`);
        return;
      }
      const prodDef = resolveProductRecord(item, products);
      if (!prodDef) {
        setFormMessage(`⚠️ Không tìm thấy định nghĩa sản phẩm hợp lệ cho "${item.productId}". Vui lòng chọn lại model.`);
        return;
      }
      totalEquivalent += Math.round(actualUnits * prodDef.factor);
    }

    // 1 BẢNG NHẬT KÝ CA KHÔNG ĐƯỢC CÓ 2 MODEL SẢN XUẤT TRÙNG NHAU:
    const validModelItems = deduplicateFormModelItems(formModelItems, products);
    if (validModelItems.length !== formModelItems.length) {
      setFormModelItems(validModelItems);
    }

    // Tạo danh sách bản ghi mới cho từng model trong ca
    const newLogs: ProductionLog[] = validModelItems.map((item, idx) => {
      const prodDef = resolveProductRecord(item, products);
      if (!prodDef) {
        throw new Error(`Không tìm thấy định nghĩa sản phẩm hợp lệ cho "${item.productId}".`);
      }
      const cleanHourly = canonicalizeHourlyActuals(item.hourlyActuals);
      const actualUnits = calculateModelTotalActual(cleanHourly, formSlots);
      const equivalentProducts = Math.round(actualUnits * prodDef.factor);

      // Determine Line ID & Name based on Product Group
      const isMLN = prodDef.group === "MLN";
      const isRMA = prodDef.group === "RMA" || prodDef.name.toLowerCase().includes("rma") || prodDef.code.toLowerCase().includes("rma") || prodDef.id.toLowerCase().includes("rma");
      
      let lineId = "line-bg-02";
      let lineName = "DCBG";
      let workersCount = formWorkersCountBG;
      let officialWorkers = formOfficialCountBG;
      let seasonalWorkers = formSeasonalCountBG;
      let hourlyWorkers = formHourlyWorkersBG;
      let hourlyOfficialWorkers = formOfficialWorkersBG;
      let hourlySeasonalWorkers = formSeasonalWorkersBG;
      let laborProductivityPercent = formAggregates.avgProductivityBG;

      if (isRMA) {
        lineId = "line-rma-03";
        lineName = "DCRMA";
        workersCount = formWorkersCountRMA;
        officialWorkers = formOfficialCountRMA;
        seasonalWorkers = formSeasonalCountRMA;
        hourlyWorkers = formHourlyWorkersRMA;
        hourlyOfficialWorkers = formOfficialWorkersRMA;
        hourlySeasonalWorkers = formSeasonalWorkersRMA;
        laborProductivityPercent = formAggregates.avgProductivityRMA;
      } else if (isMLN) {
        lineId = "line-mln-01";
        lineName = "DCRO";
        workersCount = formWorkersCountRO;
        officialWorkers = formOfficialCountRO;
        seasonalWorkers = formSeasonalCountRO;
        hourlyWorkers = formHourlyWorkersRO;
        hourlyOfficialWorkers = formOfficialWorkersRO;
        hourlySeasonalWorkers = formSeasonalWorkersRO;
        laborProductivityPercent = formAggregates.avgProductivityRO;
      }

      // Tìm xem đã tồn tại bản ghi khớp khóa (formDate, formShift, productId, lineId) chưa
      const existingLog = productionLogs.find(
        (l) => l.date === formDate && l.shift === formShift && l.productId === item.productId && l.lineId === lineId
      );
      const logId = existingLog ? existingLog.id : `log-${formDate}-${lineId}-${item.productId}${formShift === "Ca HC (08:00 - 17:00)" ? "" : "-" + encodeURIComponent(formShift)}`;
      const recordedFactor = finiteMetric(existingLog?.equivalentFactor) || prodDef.factor;

      return {
        id: logId,
        date: formDate,
        lineId,
        lineName,
        productId: item.productId,
        productName: prodDef.name,
        productGroup: prodDef.group,
        actualUnits,
        workersCount,
        officialWorkers,
        seasonalWorkers,
        equivalentFactor: recordedFactor,
        equivalentProducts: Math.round(actualUnits * recordedFactor),
        laborProductivityPercent,
        shift: formShift,
        technicianName: formTechnician,
        hourlyActuals: cleanHourly,
        hourlyWorkers,
        hourlyOfficialWorkers,
        hourlySeasonalWorkers,
      };
    });

    // Only save the explicit rows in this form. Absence from a draft is not deletion authorization.
    const incomingLogScopes = new Set(newLogs.map(nl => JSON.stringify([nl.lineId, nl.productId])));
    try {
      await storage.upsertProductionLogs(newLogs);
    } catch (error) {
      const detail = error instanceof Error && error.message.includes("không khớp bộ phận") ? ` ${error.message}` : "";
      setFormMessage("⚠️ Chưa lưu được nhật ký trên máy chủ. Giữ nguyên bản nháp để thử lại." + detail);
      return;
    }
    
    let updatedLogs: ProductionLog[] = [];
    setProductionLogs((prev) => {
      // Chỉ thay thế các log của division hiện tại trong ca này, bảo lưu nguyên vẹn các division khác
      const filtered = prev.filter((log) => {
        if (log.date === formDate && log.shift === formShift) {
          return !incomingLogScopes.has(JSON.stringify([log.lineId, log.productId]));
        }
        return true;
      });
      const combined = [...newLogs, ...filtered];
      const { deduplicated } = storage.deduplicateProductionLogs(combined, products);
      updatedLogs = deduplicated;
      return updatedLogs;
    });

    setTimeout(() => {
      if (updatedLogs.length > 0) {
        syncHistoricalMetricsWithLogs(updatedLogs);
      }
    }, 100);

    const logMonth = parseInt(formDate.split("-")[1], 10) || 1;
    const logYear = parseInt(formDate.split("-")[0], 10) || 2026;
    setFormMessage(`✅ Đã cố định & đồng bộ thành công ${newLogs.length} bản ghi nhật ký ca lên toàn hệ thống (Tháng ${logMonth}/${logYear})!`);
    storage.clearFormDraft(formDate, formShift);
    setTimeout(() => setFormMessage(""), 4500);
  };

  const resetFormFields = () => {
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormLineId(SUNHOUSE_LINES[0].id);
    setFormShift("Ca HC (08:00 - 17:00)");
    setFormSlots(getShiftSlots("Ca HC (08:00 - 17:00)"));
    setFormOfficialWorkersRO({});
    setFormSeasonalWorkersRO({});
    setFormOfficialWorkersRMA({});
    setFormSeasonalWorkersRMA({});
    setFormOfficialWorkersBG({});
    setFormSeasonalWorkersBG({});
    setFormModelItems(() => [{
      productId: SUNHOUSE_PRODUCTS[0].id,
      hourlyActuals: {},
    }]);
    setFormTechnician("Nguyễn Minh Hoàng Khiêm ( DCLR )");
  };

  const handleDeleteLog = (id: string) => {
    storage.deleteProductionLog(id);
    let remainingLogs: ProductionLog[] = [];
    setProductionLogs((prev) => {
      remainingLogs = prev.filter((log) => log.id !== id);
      return remainingLogs;
    });
    setTimeout(() => syncHistoricalMetricsWithLogs(remainingLogs), 50);
    setFormMessage("❌ Đã xóa bản ghi nhật ký ca & cập nhật lại dữ liệu lịch sử.");
    setTimeout(() => setFormMessage(""), 3500);
  };

  const handleDeduplicateLogs = async () => {
    const { deduplicated, duplicateIds } = storage.deduplicateProductionLogs(productionLogs, products);
    if (duplicateIds.length === 0) {
      setFormMessage("✨ Dữ liệu nhật ký ca hiện tại hoàn toàn chuẩn xác!");
      setTimeout(() => setFormMessage(""), 4000);
      return;
    }
    if (duplicateIds.length > 0) await storage.deleteMultipleProductionLogs(duplicateIds);
    await storage.saveAllProductionLogs(deduplicated);
    setProductionLogs(deduplicated);
    syncHistoricalMetricsWithLogs(deduplicated);
    setFormMessage(`🧹 Đã gộp và loại bỏ thành công ${duplicateIds.length} dòng trùng lặp!`);
    setTimeout(() => setFormMessage(""), 5000);
  };

  const handleEditLog = (date: string, shift: string) => {
    const logsForDate = productionLogs.filter(l => l.date === date && l.shift === shift);
    if (logsForDate.length === 0) return;

    const firstLog = logsForDate[0];
    setFormDate(date);
    setFormShift(firstLog.shift as any);
    setFormTechnician(firstLog.technicianName);

    const allSlots = new Set<string>();
    logsForDate.forEach(log => {
      if (log.hourlyActuals) {
        Object.keys(log.hourlyActuals).forEach(slot => {
          if (isValidHourlySlot(slot)) allSlots.add(slot);
        });
      }
    });
    const defaultSlots = getShiftSlots(firstLog.shift);
    defaultSlots.forEach(s => { if (isValidHourlySlot(s)) allSlots.add(s); });
    const sortedSlots = deduplicateAndSortSlots(Array.from(allSlots));
    setFormSlots(sortedSlots);

    const [editYear, editMonth, editDay] = date.split("-");
    const ym = `${editYear}-${editMonth}`;
    const dayNum = parseInt(editDay, 10);

    const newFormModelItems: FormModelItem[] = logsForDate.map(log => {
      const planVal = (!isNaN(dayNum) && monthlyPlan[ym]?.[log.productId]?.[dayNum]) || 0;
      return {
        id: `item_${log.productId}`,
        productId: log.productId,
        dailyPlan: planVal,
        hourlyActuals: log.hourlyActuals || {}
      };
    });
    setFormModelItems(deduplicateFormModelItems(newFormModelItems, products));

    const newOffRO: Record<string, number> = {}, newSeasRO: Record<string, number> = {};
    const newOffRMA: Record<string, number> = {}, newSeasRMA: Record<string, number> = {};
    const newOffBG: Record<string, number> = {}, newSeasBG: Record<string, number> = {};

    const synthesizeWorkers = (log: ProductionLog) => {
      let official = log.hourlyOfficialWorkers || {};
      let seasonal = log.hourlySeasonalWorkers || {};
      if (Object.keys(official).length === 0 && Object.keys(seasonal).length === 0 && log.hourlyWorkers && Object.keys(log.hourlyWorkers).length > 0) {
        const totalOff = log.officialWorkers || 0, totalSeas = log.seasonalWorkers || 0, total = totalOff + totalSeas;
        if (total > 0) {
          const offRatio = totalOff / total, seasRatio = totalSeas / total;
          Object.keys(log.hourlyWorkers).forEach(slot => {
            const hw = log.hourlyWorkers[slot];
            official[slot] = Number((hw * offRatio).toFixed(3));
            seasonal[slot] = Number((hw * seasRatio).toFixed(3));
          });
        } else official = { ...log.hourlyWorkers };
      }
      return { official, seasonal };
    };

    logsForDate.forEach(log => {
      const isRMA = log.lineId === "line-rma-03" || log.productGroup === "RMA";
      const isBG = log.lineId === "line-bg-02" || log.productGroup === "BG";
      const { official, seasonal } = synthesizeWorkers(log);
      if (isRMA) {
        Object.entries(official).forEach(([k, v]) => { newOffRMA[k] = Math.max(newOffRMA[k] || 0, Number(v) || 0); });
        Object.entries(seasonal).forEach(([k, v]) => { newSeasRMA[k] = Math.max(newSeasRMA[k] || 0, Number(v) || 0); });
      } else if (isBG) {
        Object.entries(official).forEach(([k, v]) => { newOffBG[k] = Math.max(newOffBG[k] || 0, Number(v) || 0); });
        Object.entries(seasonal).forEach(([k, v]) => { newSeasBG[k] = Math.max(newSeasBG[k] || 0, Number(v) || 0); });
      } else {
        Object.entries(official).forEach(([k, v]) => { newOffRO[k] = Math.max(newOffRO[k] || 0, Number(v) || 0); });
        Object.entries(seasonal).forEach(([k, v]) => { newSeasRO[k] = Math.max(newSeasRO[k] || 0, Number(v) || 0); });
      }
    });

    setFormOfficialWorkersRO(newOffRO); setFormSeasonalWorkersRO(newSeasRO);
    setFormOfficialWorkersRMA(newOffRMA); setFormSeasonalWorkersRMA(newSeasRMA);
    setFormOfficialWorkersBG(newOffBG); setFormSeasonalWorkersBG(newSeasBG);

    setActiveTab("logging");
    setLoggingSubTab("records"); 
    setFormMessage("🔄 Đã tải dữ liệu nhật ký ngày " + date + " lên form để chỉnh sửa.");
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleShiftChange = (newShift: "Ca HC (08:00 - 17:00)" | "Ca HC (08:00 - 19h)" | "Ca HC (08:00 - 20h00)") => {
    setFormShift(newShift);
    const slots = getShiftSlots(newShift);
    setFormSlots(slots);
    setFormModelItems((prev) =>
      prev.map((item) => {
        const nextHourly: { [key: string]: number } = {};
        slots.forEach((s) => {
          nextHourly[s] = item.hourlyActuals[s] !== undefined ? item.hourlyActuals[s] : 0;
        });
        return {
          ...item,
          hourlyActuals: nextHourly,
        };
      })
    );
    setFormOfficialWorkersRO((prev) => {
      const nextWorkers: { [key: string]: number } = {};
      slots.forEach((s) => {
        nextWorkers[s] = prev[s] !== undefined ? prev[s] : 0;
      });
      return nextWorkers;
    });
    setFormSeasonalWorkersRO((prev) => {
      const nextWorkers: { [key: string]: number } = {};
      slots.forEach((s) => {
        nextWorkers[s] = prev[s] !== undefined ? prev[s] : 0;
      });
      return nextWorkers;
    });
    setFormOfficialWorkersBG((prev) => {
      const nextWorkers: { [key: string]: number } = {};
      slots.forEach((s) => {
        nextWorkers[s] = prev[s] !== undefined ? prev[s] : 0;
      });
      return nextWorkers;
    });
    setFormSeasonalWorkersBG((prev) => {
      const nextWorkers: { [key: string]: number } = {};
      slots.forEach((s) => {
        nextWorkers[s] = prev[s] !== undefined ? prev[s] : 0;
      });
      return nextWorkers;
    });
  };

  const handleAddSlot = () => {
    if (!newSlotInput.trim()) return;
    const parsed = parseSlotRange(newSlotInput.trim());
    if (!parsed) {
      setFormMessage("⚠️ Định dạng khung giờ không hợp lệ. Ví dụ: 6h-7h, 8h-9h, 21h-21h30, 21h30-22h30");
      setTimeout(() => setFormMessage(""), 4000);
      return;
    }

    const cleanSlot = parsed.canonical;

    // Kiểm tra xem khung giờ có bị trùng lặp hoặc giao thoa thời gian với bất kỳ khung giờ nào đã có
    const overlappingSlot = formSlots.find((existing) => areSlotsOverlapping(existing, cleanSlot));
    if (overlappingSlot) {
      setFormMessage(`⚠️ Khung giờ [${cleanSlot}] bị trùng lặp hoặc giao thoa thời gian với khung giờ [${overlappingSlot}] đã có!`);
      setTimeout(() => setFormMessage(""), 4500);
      return;
    }

    const nextSlots = deduplicateAndSortSlots([...formSlots, cleanSlot]);
    setFormSlots(nextSlots);
    setFormOfficialWorkersRO((prev) => ({ ...prev, [cleanSlot]: 0 }));
    setFormSeasonalWorkersRO((prev) => ({ ...prev, [cleanSlot]: 0 }));
    setFormOfficialWorkersBG((prev) => ({ ...prev, [cleanSlot]: 0 }));
    setFormSeasonalWorkersBG((prev) => ({ ...prev, [cleanSlot]: 0 }));
    setFormOfficialWorkersRMA((prev) => ({ ...prev, [cleanSlot]: 0 }));
    setFormSeasonalWorkersRMA((prev) => ({ ...prev, [cleanSlot]: 0 }));
    const updatedItems = formModelItems.map((item) => ({
      ...item,
      hourlyActuals: { ...item.hourlyActuals, [cleanSlot]: item.hourlyActuals[cleanSlot] || 0 },
    }));
    setFormModelItems(updatedItems);
    setNewSlotInput("");
    setFormMessage(`✅ Đã thêm khung giờ ${cleanSlot} thành công (không trùng lặp)!`);
    setTimeout(() => setFormMessage(""), 3500);

    // Lưu ngay lập tức để không bị mất dữ liệu
    const addSlotTs = new Date().toISOString();
    markLocalDraftDirty(formDate, formShift, addSlotTs);
    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: nextSlots,
      items: updatedItems,
      officialRO: { ...formOfficialWorkersRO, [cleanSlot]: 0 },
      seasonalRO: { ...formSeasonalWorkersRO, [cleanSlot]: 0 },
      officialBG: { ...formOfficialWorkersBG, [cleanSlot]: 0 },
      seasonalBG: { ...formSeasonalWorkersBG, [cleanSlot]: 0 },
      officialRMA: { ...formOfficialWorkersRMA, [cleanSlot]: 0 },
      seasonalRMA: { ...formSeasonalWorkersRMA, [cleanSlot]: 0 },
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: addSlotTs,
    };
    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
    storage.saveFormDraft(draftData);
    storage.sendLiveFormBroadcast(draftData);
  };

  const handleDeleteSlot = (slotToDelete: string) => {
    const nextSlots = formSlots.filter((s) => s !== slotToDelete);
    setFormSlots(nextSlots);
    setFormMessage(`❌ Đã xóa khung giờ ${slotToDelete}.`);
    setTimeout(() => setFormMessage(""), 3500);

    const delSlotTs = new Date().toISOString();
    markLocalDraftDirty(formDate, formShift, delSlotTs);
    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: nextSlots,
      items: formModelItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: delSlotTs,
    };
    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
    storage.saveFormDraft(draftData);
    storage.sendLiveFormBroadcast(draftData);
  };

  const handleUpdateOfficialWorkerRO = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:officialRO:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormOfficialWorkersRO((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleUpdateSeasonalWorkerRO = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:seasonalRO:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormSeasonalWorkersRO((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleUpdateOfficialWorkerRMA = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:officialRMA:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormOfficialWorkersRMA((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleUpdateSeasonalWorkerRMA = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:seasonalRMA:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormSeasonalWorkersRMA((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleUpdateOfficialWorkerBG = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:officialBG:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormOfficialWorkersBG((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleUpdateSeasonalWorkerBG = (slot: string, value: number) => {
    const key = `${formDateRef.current}_${formShiftRef.current}`;
    activeEditingCellRef.current = { id: '__worker', slotName: `__worker:seasonalBG:${slot}`, timestamp: Date.now(), dateShiftKey: key };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setFormSeasonalWorkersBG((prev) => ({
      ...prev,
      [slot]: value,
    }));
  };

  const handleAddNewItem = (targetProductId?: string) => {
    const slots = formSlots;
    const initialHrs: { [key: string]: number } = {};
    slots.forEach((s) => {
      initialHrs[s] = 0;
    });
    
    const availableProducts = filterDivision === "ALL" 
      ? products 
      : products.filter(p => p.group === filterDivision);

    let chosenProdId = targetProductId;

    if (!chosenProdId) {
      // 1 BẢNG NHẬT KÝ CA KHÔNG ĐƯỢC CÓ 2 MODEL SẢN XUẤT TRÙNG NHAU:
      const dedupedAvailable = deduplicateProductDefinitions(availableProducts);
      const unselectedProd = dedupedAvailable.find(p => 
        !formModelItems.some(it => isSameScopedProduct(it, { productId: p.id, productCode: p.code, productName: p.name, productGroup: p.group }, products))
      );

      if (!unselectedProd) {
        showToastError("Tất cả các model sản xuất thuộc phân xưởng này đã có trong bảng nhật ký ca! 1 bảng nhật ký ca không được có 2 model trùng nhau.");
        return;
      }
      chosenProdId = unselectedProd.id;
    } else {
      const targetProd = resolveProductRecord(chosenProdId, products);
      const targetEntity = targetProd
        ? { productId: targetProd.id, productCode: targetProd.code, productName: targetProd.name, productGroup: targetProd.group }
        : { productId: chosenProdId };
      const isAlreadyAdded = formModelItems.some(it =>
        isSameScopedProduct(it, targetEntity, products)
      );
      if (isAlreadyAdded) {
        const name = targetProd ? (getProductModelCode(targetProd.name, targetProd.code) || targetProd.code || targetProd.name) : chosenProdId;
        showToastError(`Model [${name}] đã có trong bảng! 1 bảng nhật ký ca không được có 2 model trùng nhau.`);
        return;
      }
    }

    const [year, month, day] = formDate.split("-");
    const ym = `${year}-${month}`;
    const dayNum = parseInt(day);
    let planVal = (monthlyPlan[ym]?.[chosenProdId]?.[dayNum]) || 0;
    if (!planVal && monthlyPlan[ym]) {
      for (const [pId, pDays] of Object.entries(monthlyPlan[ym])) {
        if (isSameScopedProduct(pId, chosenProdId, products)) {
          planVal = (pDays as any)?.[dayNum] || 0;
          if (planVal) break;
        }
      }
    }

    const newItemId = "item_" + chosenProdId;
    const nextItems = deduplicateFormModelItems([
      ...formModelItems,
      {
        id: newItemId,
        productId: chosenProdId,
        dailyPlan: planVal,
        delayedWeeklyQty: undefined,
        hourlyActuals: initialHrs,
      },
    ], products);

    setFormModelItems(nextItems);
    formModelItemsRef.current = nextItems;

    // Khóa chống ghi đè cho thao tác thêm model trong 5s
    const addModelTs = new Date().toISOString();
    activeEditingCellRef.current = { id: newItemId, slotName: '__add_model', timestamp: Date.now(), dateShiftKey: `${formDate}_${formShift}` };
    markLocalDraftDirty(formDate, formShift, addModelTs);

    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: formSlots,
      items: nextItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: addModelTs,
    };
    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
    storage.saveFormDraft(draftData);
    storage.sendLiveFormBroadcast(draftData);

    const addedProd = products.find(p => p.id === chosenProdId);
    const addedCode = addedProd ? (getProductModelCode(addedProd.name) || addedProd.code || addedProd.name) : chosenProdId;
    showToastSuccess(`Đã thêm model [${addedCode}] vào bảng nhật ký ca ✓`);
  };

  const handleRemoveItem = async (id: string) => {
    const itemToRemove = formModelItems.find(it => it.id === id || it.productId === id);
    const prodDef = itemToRemove ? (products.find(p => p.id === itemToRemove.productId) || { name: itemToRemove.productId, code: itemToRemove.productId }) : null;
    const modelCode = prodDef ? (getProductModelCode(prodDef.name) || prodDef.code || prodDef.name) : id;

    const updatedItems = formModelItems.filter(item => {
      if (item.id === id || item.productId === id) return false;
      if (itemToRemove && isSameScopedProduct(item, itemToRemove, products)) return false;
      return true;
    });

    setFormModelItems(updatedItems);

    const removeTs = new Date().toISOString();
    markLocalDraftDirty(formDate, formShift, removeTs);
    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: formSlots,
      items: updatedItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: removeTs,
    };

    // 1. Lưu bản nháp cục bộ
    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));

    // 2. Lưu bản nháp lên Supabase và phát Realtime Broadcast
    storage.saveFormDraft(draftData);
    storage.sendLiveFormBroadcast(draftData);

    // 3. Xóa các bản ghi đã lưu của model này trong productionLogs để không bị tải lại
    if (itemToRemove) {
      setProductionLogs(prev => {
        const matchingLogs = prev.filter(l => l.date === formDate && (l.shift || '').trim() === (formShift || '').trim() && isSameScopedProduct(l, itemToRemove, products));
        if (matchingLogs.length > 0) {
          matchingLogs.forEach(l => {
            storage.deleteProductionLog(l.id).catch(e => console.warn('Lỗi xóa log:', e));
          });
        }
        return prev.filter(l => !(l.date === formDate && (l.shift || '').trim() === (formShift || '').trim() && isSameScopedProduct(l, itemToRemove, products)));
      });

      storage.deleteProductionLogsForModel(formDate, formShift, itemToRemove.productId, prodDef?.code);
    }

    showToastSuccess(`Đã xóa model [${modelCode}] khỏi bảng nhật ký ca ✓`);
  };

  const handleUpdateItem = (id: string, updates: Partial<FormModelItem>) => {
    const itemToUpdate = formModelItems.find(it => it.id === id);
    if (!itemToUpdate) return;

    if (updates.productId && updates.productId !== itemToUpdate.productId) {
      // 1 BẢNG NHẬT KÝ CA KHÔNG ĐƯỢC CÓ 2 MODEL SẢN XUẤT TRÙNG NHAU:
      const isDuplicate = formModelItems.some(
        it => it.id !== id && isSameScopedProduct(it, { ...itemToUpdate, productId: updates.productId! }, products)
      );
      if (isDuplicate) {
        const prod = products.find(p => p.id === updates.productId);
        const name = prod ? (getProductModelCode(prod.name) || prod.code || prod.name) : updates.productId;
        showToastError(`Model [${name}] đã có trong bảng! 1 bảng nhật ký ca không được có 2 model sản xuất trùng nhau.`);
        return;
      }
    }

    // Đánh dấu ô đang được chỉnh sửa
    activeEditingCellRef.current = {
      id,
      slotName: updates.productId ? '__model_select' : '__daily_plan',
      timestamp: Date.now(),
      dateShiftKey: `${formDateRef.current}_${formShiftRef.current}`,
    };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);

    setFormModelItems((prev) => {
      const nextItems = prev.map((item) => {
        if (item.id !== id) return item;
        const newUpdates = { ...updates };
        if (updates.productId && updates.productId !== item.productId) {
          const [year, month, day] = formDateRef.current.split("-");
          const ym = `${year}-${month}`;
          const dayNum = parseInt(day, 10);
          const newPlan = (monthlyPlanRef.current[ym]?.[updates.productId]?.[dayNum]) || 0;
          newUpdates.dailyPlan = newPlan;
          newUpdates.delayedWeeklyQty = undefined;
        }
        return { ...item, ...newUpdates };
      });

      const deduplicated = deduplicateFormModelItems(nextItems, products);
      formModelItemsRef.current = deduplicated;

      // Chỉ lưu lên cloud khi đổi Model; khi nhập số dailyPlan thì lưu khi blur (handleCommitItemDailyPlan) để không lag
      if (updates.productId && updates.productId !== itemToUpdate.productId) {
        const draftData: storage.FormDraftData = {
          date: formDateRef.current,
          shift: formShiftRef.current,
          slots: formSlotsRef.current,
          items: deduplicated,
          officialRO: formOfficialWorkersRO,
          seasonalRO: formSeasonalWorkersRO,
          officialBG: formOfficialWorkersBG,
          seasonalBG: formSeasonalWorkersBG,
          officialRMA: formOfficialWorkersRMA,
          seasonalRMA: formSeasonalWorkersRMA,
          technician: formTechnician,
          senderId: storage.CLIENT_SESSION_ID,
          updatedAt: new Date().toISOString(),
        };
        localStorage.setItem(`sunhouse_draft_${formDateRef.current}_${formShiftRef.current}`, JSON.stringify(draftData));
        localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
        storage.saveFormDraft(draftData);
        storage.sendLiveFormBroadcast(draftData);
      }

      return deduplicated;
    });

    if (updates.productId && updates.productId !== itemToUpdate.productId) {
      const newProd = products.find(p => p.id === updates.productId);
      const code = newProd ? (getProductModelCode(newProd.name) || newProd.code || newProd.name) : updates.productId;
      showToastSuccess(`Đã chuyển sang model [${code}] ✓`);
    }
  };

  const handleUpdateItemHourly = (id: string, slotName: string, qty: number) => {
    // Đánh dấu ô đang được chỉnh sửa để không bị bất kỳ tiến trình nền hay broadcast nào ghi đè
    activeEditingCellRef.current = {
      id,
      slotName,
      timestamp: Date.now(),
      dateShiftKey: `${formDateRef.current}_${formShiftRef.current}`,
    };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);

    // Cập nhật state cục bộ ngay lập tức (0ms delay), không gửi request Supabase khi đang gõ phím
    setFormModelItems((prev) => {
      const parsed = parseSlotRange(slotName);
      const canonicalSlot = parsed ? parsed.canonical : slotName;
      const updated = prev.map((item) => {
        if (item.id !== id) return item;
        const nextHourly = { ...item.hourlyActuals };
        // Xóa các key biểu diễn cùng khoảng thời gian này để chống nhân đôi khung giờ
        Object.keys(nextHourly).forEach((k) => {
          if (areSlotsOverlapping(k, canonicalSlot) || k.toLowerCase().trim() === canonicalSlot.toLowerCase().trim()) {
            delete nextHourly[k];
          }
        });
        if (qty > 0) {
          nextHourly[canonicalSlot] = qty;
        }
        return {
          ...item,
          hourlyActuals: nextHourly,
        };
      });
      formModelItemsRef.current = updated;
      return updated;
    });
  };

  // Khi hoàn tất nhập (blur hoặc enter), lưu vào bản nháp và broadcast
  const handleCommitItemHourly = async (id: string, slotName: string, customQty?: number) => {
    // Kéo dài đánh dấu ô chỉnh sửa để chống race condition khi chuyển ô
    activeEditingCellRef.current = {
      id,
      slotName,
      timestamp: Date.now(),
      dateShiftKey: `${formDateRef.current}_${formShiftRef.current}`,
    };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setTimeout(() => {
      if (activeEditingCellRef.current?.id === id && activeEditingCellRef.current?.slotName === slotName) {
        activeEditingCellRef.current = null;
      }
    }, 2500);

    setFormModelItems((prev) => {
      const item = prev.find((it) => it.id === id);
      if (!item) return prev;

      const qty = customQty !== undefined ? customQty : getModelSlotActual(item.hourlyActuals, slotName);
      const parsed = parseSlotRange(slotName);
      const canonicalSlot = parsed ? parsed.canonical : slotName;

      const nextHourly = { ...item.hourlyActuals };
      Object.keys(nextHourly).forEach((k) => {
        if (areSlotsOverlapping(k, canonicalSlot) || k.toLowerCase().trim() === canonicalSlot.toLowerCase().trim()) {
          delete nextHourly[k];
        }
      });
      if (qty > 0) {
        nextHourly[canonicalSlot] = qty;
      }

      const nextItems = prev.map((it) =>
        it.id === id ? { ...it, hourlyActuals: nextHourly } : it
      );
      formModelItemsRef.current = nextItems;

      const draftData: storage.FormDraftData = {
        date: formDateRef.current,
        shift: formShiftRef.current,
        slots: formSlotsRef.current,
        items: nextItems,
        officialRO: formOfficialWorkersRO,
        seasonalRO: formSeasonalWorkersRO,
        officialBG: formOfficialWorkersBG,
        seasonalBG: formSeasonalWorkersBG,
        officialRMA: formOfficialWorkersRMA,
        seasonalRMA: formSeasonalWorkersRMA,
        technician: formTechnician,
        senderId: storage.CLIENT_SESSION_ID,
        updatedAt: new Date().toISOString(),
      };

      // Lưu vào draft cục bộ và đồng bộ ngầm
      localStorage.setItem(`sunhouse_draft_${formDateRef.current}_${formShiftRef.current}`, JSON.stringify(draftData));
      localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
      storage.saveFormDraft(draftData);
      storage.sendLiveFormBroadcast(draftData);

      return nextItems;
    });
  };

  const handleCommitItemDailyPlan = async (id: string, planVal: number) => {
    activeEditingCellRef.current = {
      id,
      slotName: '__daily_plan',
      timestamp: Date.now(),
      dateShiftKey: `${formDateRef.current}_${formShiftRef.current}`,
    };
    markLocalDraftDirty(formDateRef.current, formShiftRef.current);
    setTimeout(() => {
      if (activeEditingCellRef.current?.id === id && activeEditingCellRef.current?.slotName === '__daily_plan') {
        activeEditingCellRef.current = null;
      }
    }, 2500);

    setFormModelItems((prev) => {
      const item = prev.find(it => it.id === id);
      if (!item) return prev;

      const p = products.find(x => x.id === item.productId);
      const targetProdId = p?.id || item.productId;

      if (formDateRef.current) {
        const [year, month, day] = formDateRef.current.split("-");
        const ym = `${year}-${month}`;
        const dayNum = parseInt(day, 10);
        if (!isNaN(dayNum)) {
          setMonthlyPlan(mPrev => {
            const next = { ...mPrev };
            if (!next[ym]) next[ym] = {};
            if (!next[ym][targetProdId]) next[ym][targetProdId] = {};
            next[ym][targetProdId] = {
              ...next[ym][targetProdId],
              [dayNum]: planVal
            };
            storage.saveMonthlyPlan(next);
            return next;
          });
        }
      }

      const nextItems = prev.map(it => it.id === id ? { ...it, dailyPlan: planVal } : it);
      formModelItemsRef.current = nextItems;

      const draftData: storage.FormDraftData = {
        date: formDateRef.current,
        shift: formShiftRef.current,
        slots: formSlotsRef.current,
        items: nextItems,
        officialRO: formOfficialWorkersRO,
        seasonalRO: formSeasonalWorkersRO,
        officialBG: formOfficialWorkersBG,
        seasonalBG: formSeasonalWorkersBG,
        officialRMA: formOfficialWorkersRMA,
        seasonalRMA: formSeasonalWorkersRMA,
        technician: formTechnician,
        senderId: storage.CLIENT_SESSION_ID,
        updatedAt: new Date().toISOString(),
      };

      localStorage.setItem(`sunhouse_draft_${formDateRef.current}_${formShiftRef.current}`, JSON.stringify(draftData));
      localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
      storage.saveFormDraft(draftData);
      storage.sendLiveFormBroadcast(draftData);

      return nextItems;
    });
  };

  const handleCommitWorkerDraft = async () => {
    const draftDate = formDateRef.current;
    const draftShift = formShiftRef.current;
    const updatedAtIso = new Date().toISOString();
    markLocalDraftDirty(draftDate, draftShift, updatedAtIso);
    const activeAtCommit = activeEditingCellRef.current;
    if (activeAtCommit?.id === '__worker') {
      setTimeout(() => {
        if (activeEditingCellRef.current === activeAtCommit) {
          activeEditingCellRef.current = null;
        }
      }, 2500);
    }
    const draftData: storage.FormDraftData = {
      date: draftDate,
      shift: draftShift,
      slots: formSlots,
      items: formModelItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      senderId: storage.CLIENT_SESSION_ID,
      updatedAt: updatedAtIso,
    };

    try {
      await storage.saveFormDraft(draftData);
      showToastSuccess("Đã lưu nhân sự ca lên Supabase ✓");
      storage.sendLiveFormBroadcast(draftData);

      // ĐỒNG BỘ NGƯỢC LẠI productionLogs ĐỂ CÁC BÁO CÁO/DASHBOARD CẬP NHẬT TỨC THÌ (Request 7 & 8)
      setProductionLogs(prev => {
        let changed = false;
        const next = prev.map(log => {
          if (log.date === formDate && log.shift === formShift) {
            const isRMA = log.lineId === "line-rma-03" || log.productGroup === "RMA";
            const isBG = log.lineId === "line-bg-02" || log.productGroup === "BG";
            const isRO = !isRMA && !isBG;

            let off = {};
            let seas = {};
            let wCount = 0;
            let offCount = 0;
            let seasCount = 0;

            if (isRMA) {
              off = formOfficialWorkersRMA;
              seas = formSeasonalWorkersRMA;
              wCount = formWorkersCountRMA;
              offCount = formOfficialCountRMA;
              seasCount = formSeasonalCountRMA;
            } else if (isBG) {
              off = formOfficialWorkersBG;
              seas = formSeasonalWorkersBG;
              wCount = formWorkersCountBG;
              offCount = formOfficialCountBG;
              seasCount = formSeasonalCountBG;
            } else {
              off = formOfficialWorkersRO;
              seas = formSeasonalWorkersRO;
              wCount = formWorkersCountRO;
              offCount = formOfficialCountRO;
              seasCount = formSeasonalCountRO;
            }

            if (JSON.stringify(log.hourlyOfficialWorkers) !== JSON.stringify(off) || log.workersCount !== wCount) {
              changed = true;
              return {
                ...log,
                hourlyOfficialWorkers: off,
                hourlySeasonalWorkers: seas,
                workersCount: wCount,
                officialWorkers: offCount,
                seasonalWorkers: seasCount
              };
            }
          }
          return log;
        });
        return changed ? next : prev;
      });

      // Cập nhật lên Supabase cho các bản ghi đã tồn tại của ca này
      const logsInShift = productionLogs.filter(l => l.date === formDate && l.shift === formShift);
      if (logsInShift.length > 0) {
        const updatedLogs = logsInShift.map(log => {
          const isRMA = log.lineId === "line-rma-03" || log.productGroup === "RMA";
          const isBG = log.lineId === "line-bg-02" || log.productGroup === "BG";
          
          let off = {}, seas = {}, wCount = 0, offCount = 0, seasCount = 0;
          if (isRMA) {
            off = formOfficialWorkersRMA; seas = formSeasonalWorkersRMA; wCount = formWorkersCountRMA; offCount = formOfficialCountRMA; seasCount = formSeasonalCountRMA;
          } else if (isBG) {
            off = formOfficialWorkersBG; seas = formSeasonalWorkersBG; wCount = formWorkersCountBG; offCount = formOfficialCountBG; seasCount = formSeasonalCountBG;
          } else {
            off = formOfficialWorkersRO; seas = formSeasonalWorkersRO; wCount = formWorkersCountRO; offCount = formOfficialCountRO; seasCount = formSeasonalCountRO;
          }

          return {
            ...log,
            hourlyOfficialWorkers: off,
            hourlySeasonalWorkers: seas,
            workersCount: wCount,
            officialWorkers: offCount,
            seasonalWorkers: seasCount
          };
        });
        storage.upsertProductionLogs(updatedLogs).catch(e => console.warn("Lỗi sync nhân sự ca:", e));
      }
    } catch (err: any) {
      showToastError(err?.message || 'Lỗi lưu nhân sự lên Supabase');
    }
  };

  // === XỬ LÝ LƯU EXCEL BÁO CÁO HÀNG NGÀY CHUYÊN NGHIỆP ===
  const handleSaveExcelReport = (e: React.FormEvent) => {
    e.preventDefault();
    setExcelMessage("");

    if (editorLine === "gas") {
      // 1. Cập nhật ngày được chọn
      const updatedGas = gasDailyReports.map((row) => {
        if (row.date === editorDate) {
          const totalCong = Number((egGasStove + egSeasonalGas + egRmaGas).toFixed(3));
          const totalOutput = egOutputStove + egOutputRma;
          const dmSl = Number((totalCong * 9.03).toFixed(3));
          const nsPercent = dmSl > 0 ? Number((totalOutput / dmSl * 100).toFixed(1)) : 0;
          const tlDiLam = (egNhanSuLineGas + egNhanSuNghiGas) > 0
            ? Number((egNhanSuLineGas / (egNhanSuLineGas + egNhanSuNghiGas) * 100).toFixed(1))
            : 100;

          return {
            ...row,
            congGasStove: egGasStove,
            congSeasonal: egSeasonalGas,
            congRma: egRmaGas,
            outputStove: egOutputStove,
            outputRma: egOutputRma,
            dinhmucSlTheoNs: dmSl,
            nsldTheoNgay: nsPercent,
            tongNhanSuLine: egNhanSuLineGas,
            nhansuNghi: egNhanSuNghiGas,
            tileDiLam: tlDiLam
          };
        }
        return row;
      });

      // 2. Định nghĩa hàm tính gộp cho một khoảng ngày của Bếp Gas
      const recomputeGasWeek = (tempReports: DailyReportRowGas[], weekSymbol: string, dates: string[]) => {
        const weekDays = tempReports.filter((r) => dates.includes(r.date) && !r.isSummary && !r.isOff);
        
        let sumCongGas = 0;
        let sumCongSeas = 0;
        let sumCongRma = 0;
        let sumOutStove = 0;
        let sumOutRma = 0;
        let sumNsDiLam = 0;
        let sumNsNghi = 0;

        weekDays.forEach((d) => {
          sumCongGas += Number(d.congGasStove || 0);
          sumCongSeas += Number(d.congSeasonal || 0);
          sumCongRma += Number(d.congRma || 0);
          sumOutStove += Number(d.outputStove || 0);
          sumOutRma += Number(d.outputRma || 0);
          sumNsDiLam += Number(d.tongNhanSuLine || 0);
          sumNsNghi += Number(d.nhansuNghi || 0);
        });

        const totalCong = Number((sumCongGas + sumCongSeas + sumCongRma).toFixed(3));
        const totalOut = sumOutStove + sumOutRma;
        const totalDm = Number((totalCong * 9.03).toFixed(3));
        const weekNs = totalDm > 0 ? Number((totalOut / totalDm * 100).toFixed(1)) : 0;
        const weekTlDiLam = (sumNsDiLam + sumNsNghi) > 0 ? Number((sumNsDiLam / (sumNsDiLam + sumNsNghi) * 100).toFixed(1)) : 100;

        return tempReports.map((row) => {
          if (row.date === weekSymbol && row.isSummary) {
            return {
              ...row,
              congGasStove: Number(sumCongGas.toFixed(3)),
              congSeasonal: Number(sumCongSeas.toFixed(3)),
              congRma: Number(sumCongRma.toFixed(3)),
              outputStove: sumOutStove,
              outputRma: sumOutRma,
              dinhmucSlTheoNs: totalDm,
              nsldTheoNgay: weekNs,
              tongNhanSuLine: sumNsDiLam,
              nhansuNghi: sumNsNghi,
              tileDiLam: weekTlDiLam
            };
          }
          return row;
        });
      };

      // 3. Tự động tính toán tuần
      let withRecalcs = [...updatedGas];
      withRecalcs = recomputeGasWeek(withRecalcs, "W1", ["01-Jun", "03-Jun", "04-Jun"]);
      withRecalcs = recomputeGasWeek(withRecalcs, "W2", ["05-Jun", "06-Jun", "07-Jun", "08-Jun", "09-Jun", "10-Jun", "11-Jun"]);
      withRecalcs = recomputeGasWeek(withRecalcs, "W3", ["12-Jun"]);

      setGasDailyReports(withRecalcs);
      setExcelMessage("✅ Đã cập nhật thành công Báo cáo Bếp Gas và tự động tính toán lại dữ liệu Tuần & Tổng hợp KPI!");
    } else {
      // ASSEMBLY LINE
      // 1. Cập nhật ngày được chọn
      const updatedAssembly = assemblyDailyReports.map((row) => {
        if (row.date === editorDate) {
          const totalCong = Number((egAssemblyChinh + egAssemblyThoiVu).toFixed(3));
          const totalOutput = egAssemblyOutputLine;
          const dmSl = Number((totalCong * 9.03).toFixed(3));
          const nsPercent = dmSl > 0 ? Number((totalOutput / dmSl * 100).toFixed(1)) : 0;
          const tlKhsx = egAssemblyKhsx > 0 ? Number((totalOutput / egAssemblyKhsx * 100).toFixed(1)) : 0;
          const tlDiLam = (egAssemblyNhanSuDiLam + egAssemblyNhanSuNghi) > 0
            ? Number((egAssemblyNhanSuDiLam / (egAssemblyNhanSuDiLam + egAssemblyNhanSuNghi) * 100).toFixed(1))
            : 100;

          return {
            ...row,
            congChinhThuc: egAssemblyChinh,
            congThoiVu: egAssemblyThoiVu,
            outputLineChinh: totalOutput,
            dinhmucSlTheoNs: dmSl,
            nsldTheoNgay: nsPercent,
            khsxNgay: egAssemblyKhsx,
            tileHoanThanhKhsx: tlKhsx,
            tongNhanSuLineDiLam: egAssemblyNhanSuDiLam,
            tongNhansuNghi: egAssemblyNhanSuNghi,
            tileDiLam: tlDiLam
          };
        }
        return row;
      });

      // 2. Hàm tính gộp cho Assembly Week
      const recomputeAssemWeek = (tempReports: DailyReportRowAssembly[], weekSymbol: string, dates: string[]) => {
        const weekDays = tempReports.filter((r) => dates.includes(r.date) && !r.isSummary);
        
        let sumCongChinh = 0;
        let sumCongThoivu = 0;
        let sumOutput = 0;
        let sumKhsx = 0;
        let sumNsDiLam = 0;
        let sumNsNghi = 0;

        weekDays.forEach((d) => {
          sumCongChinh += Number(d.congChinhThuc || 0);
          sumCongThoivu += Number(d.congThoiVu || 0);
          sumOutput += Number(d.outputLineChinh || 0);
          sumKhsx += Number(d.khsxNgay || 0);
          sumNsDiLam += Number(d.tongNhanSuLineDiLam || 0);
          sumNsNghi += Number(d.tongNhansuNghi || 0);
        });

        const totalCong = Number((sumCongChinh + sumCongThoivu).toFixed(3));
        const totalDm = Number((totalCong * 9.03).toFixed(3));
        const weekNs = totalDm > 0 ? Number((sumOutput / totalDm * 100).toFixed(1)) : 0;
        const weekKhPercent = sumKhsx > 0 ? Number((sumOutput / sumKhsx * 100).toFixed(1)) : 0;
        const weekTlDiLam = (sumNsDiLam + sumNsNghi) > 0 ? Number((sumNsDiLam / (sumNsDiLam + sumNsNghi) * 100).toFixed(1)) : 100;

        return tempReports.map((row) => {
          if (row.date === weekSymbol && row.isSummary) {
            return {
              ...row,
              congChinhThuc: Number(sumCongChinh.toFixed(3)),
              congThoiVu: Number(sumCongThoivu.toFixed(3)),
              outputLineChinh: sumOutput,
              dinhmucSlTheoNs: totalDm,
              nsldTheoNgay: weekNs,
              khsxNgay: sumKhsx,
              tileHoanThanhKhsx: weekKhPercent,
              tongNhanSuLineDiLam: sumNsDiLam,
              tongNhansuNghi: sumNsNghi,
              tileDiLam: weekTlDiLam
            };
          }
          return row;
        });
      };

      // 3. Tự động tính toán tuần cho Assembly
      let withRecalcs = [...updatedAssembly];
      withRecalcs = recomputeAssemWeek(withRecalcs, "W22/T6", ["01-Jun", "02-Jun", "03-Jun", "04-Jun"]);
      withRecalcs = recomputeAssemWeek(withRecalcs, "W23/T6", ["05-Jun", "06-Jun", "08-Jun", "09-Jun", "10-Jun", "11-Jun"]);
      withRecalcs = recomputeAssemWeek(withRecalcs, "W24/T6", ["12-Jun", "13-Jun"]);

      setAssemblyDailyReports(withRecalcs);
      setExcelMessage("✅ Đã cập nhật thành công Báo cáo Lắp ráp và tự động tính toán lại dữ liệu Tuần & Tổng hợp KPI!");
    }

    // Tự xoá tin nhắn sau 5 giây
    setTimeout(() => {
      setExcelMessage("");
    }, 5000);
  };

  const handleResetExcelReports = () => {
    if (confirm("Khôi phục toàn bộ các báo cáo hàng ngày (Bếp gas, Lắp ráp, Tổng hợp) về số liệu gốc ban đầu?")) {
      setGasDailyReports(INITIAL_GAS_DAILY_REPORTS);
      setAssemblyDailyReports(INITIAL_ASSEMBLY_DAILY_REPORTS);
      localStorage.removeItem("sunhouse_gas_daily_reports_v2");
      localStorage.removeItem("sunhouse_assembly_daily_reports_v2");
      setExcelMessage("🔄 Đã khôi phục dữ liệu Excel gốc.");
      setTimeout(() => setExcelMessage(""), 3000);
    }
  };

  const handleResetLogs = () => {
    if (confirm("Bạn có chắc chắn muốn khôi phục về trạng thái dữ liệu mẫu ban đầu?")) {
      setProductionLogs(INITIAL_PRODUCTION_LOGS);
      setMetrics2025(HISTORICAL_2025);
      setMetrics2026(HISTORICAL_2026);
      const resetProducts = SUNHOUSE_PRODUCTS.map(p => ({
        ...p,
        price: p.group === "MLN" ? 4500000 : 1800000
      }));
      setProducts(resetProducts);
      localStorage.removeItem("sunhouse_production_logs");
      localStorage.removeItem("sunhouse_metrics_2025_v2");
      localStorage.removeItem("sunhouse_metrics_2026_v2");
      localStorage.removeItem("sunhouse_products_v2");
      setFormMessage("🔄 Đã khôi phục dữ liệu ban đầu.");
      setTimeout(() => setFormMessage(""), 3000);
    }
  };

  const handleEditProductClick = (prod: ProductDefinition) => {
    setEditingProductId(prod.id);
    setProdFormName(prod.name);
    setProdFormCode(prod.code);
    setProdFormGroup(prod.group);
    setProdFormFactor(prod.factor);
    setProdFormPrice(prod.price ?? (prod.group === "MLN" ? 4500000 : 1800000));
    setProdFormDescription(prod.description || "");
    setProdFormMessage("");
  };

  const handleCancelProductEdit = () => {
    setEditingProductId(null);
    setProdFormName("");
    setProdFormCode("");
    setProdFormGroup("MLN");
    setProdFormFactor(1.0);
    setProdFormPrice(2000000);
    setProdFormDescription("");
    setProdFormMessage("");
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!prodFormName.trim()) {
      setProdFormMessage("⚠️ Vui lòng nhập tên sản phẩm");
      return;
    }
    if (!prodFormCode.trim()) {
      setProdFormMessage("⚠️ Vui lòng nhập mã model");
      return;
    }

    if (!Number.isFinite(Number(prodFormFactor)) || Number(prodFormFactor) <= 0) {
      setProdFormMessage("⚠️ HSQĐ phải là số dương hợp lệ"); return;
    }
    const conflict = products.find(p => p.id !== editingProductId && p.code.trim().toUpperCase() === prodFormCode.trim().toUpperCase() && (editingProductId || p.group !== prodFormGroup));
    if (conflict) { setProdFormMessage("⚠️ Mã sản phẩm đã tồn tại trong danh mục; kiểm tra đúng nhóm trước khi sửa."); return; }
    if (editingProductId) {
      // Update existing
      const updatedProduct: ProductDefinition = {
        id: editingProductId,
        name: prodFormName,
        code: prodFormCode,
        group: prodFormGroup,
        factor: Number(prodFormFactor),
        price: Number(prodFormPrice),
        description: prodFormDescription
      };
      storage.saveProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === editingProductId ? updatedProduct : p));

      // Danh mục có thể đổi cho ca tiếp theo; nhật ký quá khứ giữ nguyên HSQĐ, mã và nhóm đã ghi nhận.
      setProdFormMessage("✅ Đã cập nhật danh mục. Nhật ký và HSQĐ lịch sử được giữ nguyên.");
    } else {
      // Chỉ cập nhật đúng mã đầy đủ và đúng nhóm, không gộp mô hình / RMA / thành phẩm.
      const codeKey = prodFormCode.trim().toUpperCase();
      const existingProd = products.find(p => p.code.trim().toUpperCase() === codeKey && p.group === prodFormGroup);
      const catalogStd = SUNHOUSE_PRODUCTS.find(p => p.code.trim().toUpperCase() === codeKey && p.group === prodFormGroup);
      const chosenId = existingProd?.id || catalogStd?.id || `prod-new-${Date.now()}`;
      const newProduct: ProductDefinition = {
        id: chosenId,
        name: prodFormName,
        code: prodFormCode,
        group: prodFormGroup,
        factor: Number(prodFormFactor),
        price: Number(prodFormPrice),
        description: prodFormDescription
      };
      storage.saveProduct(newProduct);
      setProducts(prev => {
        const filtered = prev.filter(p => p.id !== chosenId);
        return deduplicateProductDefinitions([...filtered, newProduct]);
      });
      setProdFormMessage(existingProd ? "✅ Đã cập nhật thông tin model hiện có!" : "✅ Đã thêm sản phẩm mới thành công!");
    }

    setTimeout(() => {
      handleCancelProductEdit();
    }, 1200);
  };

  const handleDeleteProduct = (id: string) => {
    storage.deleteProduct(id);
    setProducts(prev => prev.filter(p => p.id !== id));
    setProdFormMessage("❌ Đã xóa sản phẩm thành công.");
    setTimeout(() => {
      setProdFormMessage("");
    }, 3000);
  };

  const handleDownloadTemplate = () => {
    const wsData = [
      ["Phân nhóm (MLN hoặc BG)", "Mã Model (Code)", "Tên sản phẩm đầy đủ", "Hệ số quy đổi (Factor)", "Giá bán (VND)", "Mô tả / Ghi chú"],
      ["MLN", "SHA76222KL", "Máy lọc nước RO Sunhouse 11 lõi SHA76222KL", 1.0, 4500000, "Mẫu máy lọc nước chuẩn"],
      ["BG", "SHB3223MT", "Bếp gas dương kính Sunhouse SHB3223MT", 0.8, 1850000, "Bếp gas mới"],
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Danh sách sản phẩm");
    XLSX.writeFile(wb, "Template_Nhap_San_Pham_Sunhouse.xlsx");
  };

  const handleExportProducts = () => {
    if (products.length === 0) {
      alert("Không có sản phẩm nào để xuất.");
      return;
    }
    const header = ["Phân nhóm", "Mã Model (Code)", "Tên sản phẩm", "Hệ số quy đổi", "Giá bán (VND)", "Ghi chú"];
    const rows = products.map(p => [
      p.group,
      p.code,
      p.name,
      p.factor,
      p.price,
      p.description || ""
    ]);
    const wsData = [header, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Danh_sach_san_pham");
    XLSX.writeFile(wb, "Danh_sach_san_pham_NMBD.xlsx");
  };

  const handleExcelUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1 });

        if (data.length < 2) {
          setExcelImportError("⚠️ File Excel rỗng hoặc không đúng định dạng mẫu.");
          return;
        }

        const headers = data[0].map((h: any) => String(h || "").trim());

        // Mapping index based on standard headers used in Export
        let groupIdx = headers.findIndex((h: string) => h === "Phân nhóm" || h.toLowerCase().includes("nhóm") || h.toLowerCase().includes("group"));
        let codeIdx = headers.findIndex((h: string) => h === "Mã Model (Code)" || h.toLowerCase().includes("mã") || h.toLowerCase().includes("model") || h.toLowerCase().includes("code"));
        let nameIdx = headers.findIndex((h: string) => h === "Tên sản phẩm" || h.toLowerCase().includes("tên") || h.toLowerCase().includes("name") || h.toLowerCase().includes("sản phẩm"));
        let factorIdx = headers.findIndex((h: string) => h === "Hệ số quy đổi" || h.toLowerCase().includes("hệ số") || h.toLowerCase().includes("factor") || h.toLowerCase().includes("quy đổi"));
        let priceIdx = headers.findIndex((h: string) => h === "Giá bán (VND)" || h.toLowerCase().includes("giá") || h.toLowerCase().includes("price"));
        let descIdx = headers.findIndex((h: string) => h === "Ghi chú" || h.toLowerCase().includes("mô tả") || h.toLowerCase().includes("desc") || h.toLowerCase().includes("ghi chú"));

        if (groupIdx === -1) groupIdx = 0;
        if (codeIdx === -1) codeIdx = 1;
        if (nameIdx === -1) nameIdx = 2;
        if (factorIdx === -1) factorIdx = 3;
        if (priceIdx === -1) priceIdx = 4;
        if (descIdx === -1) descIdx = 5;

        const newParsedProducts: ProductDefinition[] = [];

        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          if (!row || row.length === 0) continue;

          const rawGroup = String(row[groupIdx] || "").trim();
          const rawCode = String(row[codeIdx] || "").trim();
          const rawName = String(row[nameIdx] || "").trim();
          const rawFactor = row[factorIdx];
          const rawPrice = row[priceIdx];
          const rawDesc = String(row[descIdx] || "").trim();

          if (!rawName && !rawCode) continue;

          let group: ProductGroup = "MLN";
          const groupNormalized = rawGroup.toLowerCase();
          if (groupNormalized.includes("rma") || groupNormalized.includes("tái chế")) {
            group = "RMA";
          } else if (groupNormalized.includes("bếp") || groupNormalized.includes("gas") || groupNormalized.includes("bg")) {
            group = "BG";
          }

          const factorNum = Number(rawFactor) || 1.0;
          const priceNum = Number(rawPrice) || (group === "MLN" ? 4500000 : 1800000);

          newParsedProducts.push({
            id: `prod-excel-${Date.now()}-${i}-${Math.random().toString(36).substr(2, 4)}`,
            group,
            code: rawCode || getProductModelCode(rawName),
            name: rawName || rawCode,
            factor: factorNum,
            price: priceNum,
            description: rawDesc || `Excel ${new Date().toLocaleDateString("vi-VN")}`
          });
        }

        if (newParsedProducts.length === 0) {
          setExcelImportError("⚠️ Không tìm thấy dòng sản phẩm hợp lệ nào trong file Excel.");
          setParsedExcelProducts([]);
        } else {
          setParsedExcelProducts(newParsedProducts);
          setExcelImportError("");
          setExcelImportSuccess(`📁 Đã đọc thành công ${newParsedProducts.length} sản phẩm từ file. Nhấn "Xác nhận nhập" để lưu.`);
        }
      } catch (error) {
        console.error(error);
        setExcelImportError("⚠️ Lỗi phân tích file Excel. Vui lòng đảm bảo file không bị hỏng và đúng cấu trúc.");
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleConfirmExcelImport = () => {
    if (parsedExcelProducts.length === 0) return;

    // Chuẩn hóa ID để không tạo mới nếu đã có model tương ứng
    const importPool = [...products, ...SUNHOUSE_PRODUCTS];
    const normalizedToImport = parsedExcelProducts.map(newP => {
      const match = products.find(p => 
        (p.code && cleanModelCode(p.code) === cleanModelCode(newP.code)) ||
        (p.name && getProductModelCode(p.name, p.code) === getProductModelCode(newP.name, newP.code)) ||
        isSameProduct(p.id, newP.id, importPool)
      ) || SUNHOUSE_PRODUCTS.find(p =>
        (p.code && cleanModelCode(p.code) === cleanModelCode(newP.code)) ||
        (p.name && getProductModelCode(p.name, p.code) === getProductModelCode(newP.name, newP.code))
      );
      if (match) {
        return { ...newP, id: match.id };
      }
      return newP;
    });

    storage.upsertProducts(normalizedToImport);

    setProducts((prev) => {
      const existingMap = new Map<string, ProductDefinition>(prev.map((p) => [cleanModelCode(p.code || p.id).toLowerCase(), p]));

      normalizedToImport.forEach((newP) => {
        const key = cleanModelCode(newP.code || newP.id).toLowerCase();
        if (existingMap.has(key)) {
          const current = existingMap.get(key)!;
          existingMap.set(key, {
            ...current,
            name: newP.name,
            group: newP.group,
            factor: newP.factor,
            price: newP.price,
            description: newP.description,
          });
        } else {
          // Add new
          existingMap.set(key, newP);
        }
      });

      const updatedProductsList = deduplicateProductDefinitions(Array.from(existingMap.values()));
      const prodMap = new Map<string, ProductDefinition>(updatedProductsList.map((p) => [p.id, p]));
      const prodCodeMap = new Map<string, ProductDefinition>(updatedProductsList.map((p) => [p.code.toLowerCase(), p]));

      // Tự động đồng bộ liên kết với productionLogs
      setProductionLogs((prevLogs) => {
        let hasLogsUpdated = false;
        const updatedLogs = prevLogs.map((log) => {
          const matched = prodMap.get(log.productId) || (log.productName ? prodCodeMap.get(log.productName.toLowerCase()) : undefined);
          if (matched) {
            hasLogsUpdated = true;
            return {
              ...log,
              productId: matched.id,
              productName: matched.name,
              productGroup: matched.group,
              equivalentFactor: matched.factor,
              equivalentProducts: Math.round((log.actualUnits || 0) * matched.factor),
            };
          }
          return log;
        });

        if (hasLogsUpdated) {
          storage.saveAllProductionLogs(updatedLogs);
          setTimeout(() => syncHistoricalMetricsWithLogs(updatedLogs), 50);
        }
        return updatedLogs;
      });

      return updatedProductsList;
    });

    setExcelImportSuccess(`🎉 Đã nhập/cập nhật thành công ${parsedExcelProducts.length} sản phẩm từ file Excel!`);
    setParsedExcelProducts([]);
    
    // Clear the input file element
    const fileInput = document.getElementById("excel-product-upload") as HTMLInputElement;
    if (fileInput) fileInput.value = "";

    setTimeout(() => {
      setExcelImportSuccess("");
    }, 4000);
  };

  const handleCancelExcelImport = () => {
    setParsedExcelProducts([]);
    setExcelImportError("");
    setExcelImportSuccess("");
    const fileInput = document.getElementById("excel-product-upload") as HTMLInputElement;
    if (fileInput) fileInput.value = "";
  };

  const handleMonthlyPlanUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];

        let headerRowIdx = -1;
        let dayColMap: { [day: number]: number } = {};
        
        for (let i = 0; i < Math.min(20, data.length); i++) {
          const row = data[i];
          let foundDays = 0;
          let tempMap: { [day: number]: number } = {};
          
          for (let j = 0; j < row.length; j++) {
            const cell = String(row[j] || "").trim();
            const num = parseInt(cell);
            if (!isNaN(num) && num >= 1 && num <= 31) {
              tempMap[num] = j;
              foundDays++;
            }
          }
          
          if (foundDays >= 28) {
            headerRowIdx = i;
            dayColMap = tempMap;
            break;
          }
        }

        if (headerRowIdx === -1) {
           setFormMessage("⚠️ Không tìm thấy dòng ngày tháng (1-31) trong file Excel!");
           return;
        }

        const [year, month] = formDate.split("-");
        const ym = `${year}-${month}`;
        const newPlan = { ...monthlyPlan };
        if (!newPlan[ym]) newPlan[ym] = {};

        for (let i = headerRowIdx + 1; i < data.length; i++) {
          const row = data[i];
          if (!row) continue;
          const productCode = String(row[0] || "").trim();
          const productName = String(row[1] || "").trim();
          
          if (!productCode && !productName) continue;

          const matchedProduct = products.find(p => p.code === productCode || p.name.includes(productCode) || (productName && p.name.includes(productName)));
          if (matchedProduct) {
             if (!newPlan[ym][matchedProduct.id]) {
                newPlan[ym][matchedProduct.id] = {};
             }
             for (let day = 1; day <= 31; day++) {
                const colIdx = dayColMap[day];
                if (colIdx !== undefined) {
                   const val = parseInt(row[colIdx]);
                   if (!isNaN(val) && val >= 0) {
                      newPlan[ym][matchedProduct.id][day] = val;
                   } else {
                      delete newPlan[ym][matchedProduct.id][day];
                   }
                }
             }
          }
        }

        setMonthlyPlan(newPlan);
        setFormMessage("✅ Đã cập nhật KHSX từ file Excel thành công!");
        setTimeout(() => setFormMessage(""), 3500);

      } catch (err) {
        console.error(err);
        setFormMessage("❌ Lỗi đọc file Excel!");
        setTimeout(() => setFormMessage(""), 3500);
      }
      
      e.target.value = '';
    };
    reader.readAsBinaryString(file);
  };

  const handleCopyDayOneToAll = (prodId: string) => {
    const firstDayVal = monthlyPlan[currentYearMonth]?.[prodId]?.[1] || 0;
    setMonthlyPlan((prev) => {
      const next = { ...prev };
      if (!next[currentYearMonth]) next[currentYearMonth] = {};
      if (!next[currentYearMonth][prodId]) next[currentYearMonth][prodId] = {};
      for (let d = 2; d <= 31; d++) {
        next[currentYearMonth][prodId][d] = firstDayVal;
      }
      return next;
    });
    setFormMessage("✅ Đã sao chép giá trị ngày 1 cho toàn bộ tháng!");
    setTimeout(() => setFormMessage(""), 2000);
  };

  const handleClearMonthlyPlanRow = (prodId: string) => {
    const p = products.find(item => item.id === prodId);
    const code = p?.code || prodId;
    setDeletePlanModal({
      isOpen: true,
      prodId,
      code
    });
  };

  const handleDownloadMonthlyPlanTemplate = () => {
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    const header = ["Mã hàng", "Tên hàng", ...days];
    
    // Fill with current products and their current plan if exists
    const rows = products.map(p => {
      const row = [p.code, p.name];
      days.forEach(day => {
        row.push(monthlyPlan[currentYearMonth]?.[p.id]?.[day] ?? "");
      });
      return row;
    });

    const wsData = [header, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "KHSX_Thang");
    XLSX.writeFile(wb, "Template_KHSX_Thang_Sunhouse.xlsx");
  };

  const handleExportMonthlyPlan = () => {
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    const [year, month] = formDate.split("-");
    const header = ["Mã hàng", "Tên hàng", "Phân xưởng", ...days];
    
    // Get products that have a plan for the current month
    const filteredProducts = products.filter(p => 
      (monthlyPlan[currentYearMonth]?.[p.id]) !== undefined && 
      (filterDivision === "ALL" || p.group === filterDivision)
    );

    if (filteredProducts.length === 0) {
      alert("Không có dữ liệu kế hoạch tháng để xuất.");
      return;
    }

    const rows = filteredProducts.map(p => {
      const row = [p.code, p.name, p.group];
      days.forEach(day => {
        row.push(monthlyPlan[currentYearMonth]?.[p.id]?.[day] ?? 0);
      });
      return row;
    });

    const wsData = [header, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "KHSX_Thang");
    XLSX.writeFile(wb, `KHSX_Thang_${month}_${year}_${filterDivision}.xlsx`);
  };

  // Đẩy toàn bộ 100% dữ liệu hiện tại lên Supabase Cloud để tất cả các thiết bị đồng nhất
  const pushAllDataToSupabase = async () => {
    if (conflictRef.current.length) { setFormMessage("⚠️ Chưa đối chiếu nhật ký lịch sử. Không được ghi đè toàn bộ máy chủ."); return; }
    try {
      setSyncStatus('syncing');
      setSyncMessage('Đang đẩy toàn bộ 100% dữ liệu hệ thống lên Supabase Cloud...');

      const results = await Promise.allSettled([
        storage.saveAllWorkers(workers),
        storage.saveAllProducts(products),
        storage.saveAllAttendanceLogs(attendanceLogs),
        storage.saveAllProductionLogs(productionLogs),
        storage.saveMonthlyPlan(monthlyPlan),
        storage.saveMonthlyTargets(monthlyTargets),
        storage.saveMonthlyMetrics(2025, metrics2025),
        storage.saveMonthlyMetrics(2026, metrics2026),
        storage.saveGasDailyReports(gasDailyReports),
        storage.saveAssemblyDailyReports(assemblyDailyReports),
        storage.saveMonthlyScrapReport(monthlyScrap),
        storage.saveWeeklyScrapReport(weeklyScrap),
        storage.saveWeeklyDclrErrorRate(weeklyDclrError),
        storage.saveMonthlyDclrErrorRate(monthlyDclrError),
        storage.saveDeclaredImeis(declaredImeis),
        storage.saveScannedImeis(scannedImeis)
      ]);

      const failedCount = results.filter(r => r.status === 'rejected').length;
      if (failedCount === 0) {
        setSyncStatus('synced');
        setSyncMessage('Đã đồng bộ toàn bộ 100% dữ liệu lên Supabase');
        setFormMessage('🎉 Đã đẩy toàn bộ 100% dữ liệu (16 hạng mục) lên Supabase Cloud thành công! Tất cả máy truy cập link Vercel sẽ tự động nhận dữ liệu mới nhất.');
      } else {
        setSyncStatus('local');
        setSyncMessage(`Đã đồng bộ (${16 - failedCount}/16 mục thành công)`);
        setFormMessage(`⚠️ Đã đồng bộ ${16 - failedCount}/16 hạng mục dữ liệu lên Supabase.`);
      }
      setTimeout(() => setFormMessage(''), 5000);
    } catch (err) {
      console.error('Lỗi khi đẩy toàn bộ dữ liệu lên Supabase:', err);
      setSyncStatus('local');
      setSyncMessage('Dùng bộ nhớ máy cục bộ');
      setFormMessage('❌ Lỗi khi đồng bộ dữ liệu lên Supabase. Đang chạy chế độ cục bộ.');
      setTimeout(() => setFormMessage(''), 4500);
    }
  };

  // Đồng bộ toàn bộ dữ liệu khi cập nhật dữ liệu hệ thống:
  // Chỉ đồng bộ lấy lại toàn bộ dữ liệu mới nhất từ Supabase Cloud / Backend,
  // không cần lưu lại file, tự động dọn dẹp các cache thừa để tối ưu dung lượng và tránh làm nặng app.
  const syncEntireSystem = async () => {
    try {
      setSyncStatus('syncing');
      setSyncMessage('Đang lấy lại toàn bộ dữ liệu mới nhất từ hệ thống...');

      // 1. Tải mới và làm mới trực tiếp toàn bộ dữ liệu từ Cloud / Supabase
      const ok = await refreshFromCloud();
      if (!ok) return;

      // Keep unsubmitted drafts intact during a server refresh.
      const optResult = { freedBytes: 0 };
      setStorageInfo(storage.getStorageUsage());

      setSyncStatus(isSupabaseConfigured ? 'synced' : 'local');
      setSyncMessage(isSupabaseConfigured ? 'Đã xác nhận dữ liệu trực tuyến với Supabase' : 'Đã đồng bộ dữ liệu hệ thống');
      const freedText = optResult.freedBytes > 0 ? ` (Giải phóng ${(optResult.freedBytes / 1024).toFixed(1)} KB bộ nhớ)` : '';
      setFormMessage(`✅ Đã tải và xác nhận dữ liệu máy chủ; giữ nguyên bản nháp chưa chốt.${freedText}`);
      setTimeout(() => setFormMessage(''), 4500);
    } catch (error) {
      console.error('Lỗi khi đồng bộ toàn hệ thống:', error);
      setSyncStatus('local');
      setSyncMessage('Dùng bộ nhớ máy cục bộ');
      setFormMessage('❌ Lỗi kết nối khi đồng bộ dữ liệu. Đang dùng bộ nhớ cục bộ.');
      setTimeout(() => setFormMessage(''), 4500);
    }
  };

  const [restoreMode, setRestoreMode] = useState<'overwrite' | 'merge'>('overwrite');

  const handleExportJsonBackup = () => {
    try {
      const backupPayload = {
        version: "2.1",
        reportConfiguration: readReportConfiguration(localStorage),
        app: "Sunhouse Production Management",
        exportDate: new Date().toISOString(),
        productionLogs,
        products,
        workers,
        attendanceLogs,
        monthlyTargets,
        monthlyPlan,
        gasDailyReports,
        assemblyDailyReports,
        metrics2025,
        metrics2026,
        monthlyScrap,
        weeklyScrap,
        weeklyDclrError,
        monthlyDclrError,
        declaredImeis,
        scannedImeis
      };

      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backupPayload, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", `Sao_Luu_Toan_Bo_He_Thong_Sunhouse_${new Date().toISOString().split('T')[0]}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();

      setFormMessage("✅ Đã xuất toàn bộ dữ liệu hệ thống ra file JSON thành công!");
      setTimeout(() => setFormMessage(""), 3500);
    } catch (err) {
      console.error(err);
      setFormMessage("❌ Lỗi khi xuất dữ liệu JSON!");
      setTimeout(() => setFormMessage(""), 3500);
    }
  };

  const handleExportFullBackup = () => {
    const wb = XLSX.utils.book_new();

    // 1. Production Logs
    const wsLogs = XLSX.utils.json_to_sheet(productionLogs.map(log => ({
      ...log,
      hourlyActuals: JSON.stringify(log.hourlyActuals || {}),
      hourlyWorkers: JSON.stringify(log.hourlyWorkers || {})
    })));
    XLSX.utils.book_append_sheet(wb, wsLogs, "Production_Logs");

    // 2. Products
    const wsProducts = XLSX.utils.json_to_sheet(products);
    XLSX.utils.book_append_sheet(wb, wsProducts, "Products");

    // 3. Workers (Nhân sự)
    const wsWorkers = XLSX.utils.json_to_sheet(workers);
    XLSX.utils.book_append_sheet(wb, wsWorkers, "Workers");

    // 4. Attendance Logs (Điểm danh)
    const wsAttendance = XLSX.utils.json_to_sheet(attendanceLogs);
    XLSX.utils.book_append_sheet(wb, wsAttendance, "Attendance_Logs");

    // 5. Monthly Targets (Mục tiêu NSLĐ)
    const targetsArray = Object.entries(monthlyTargets).map(([key, val]) => ({ key, targetValue: val }));
    const wsTargets = XLSX.utils.json_to_sheet(targetsArray);
    XLSX.utils.book_append_sheet(wb, wsTargets, "Monthly_Targets");

    // 6. Monthly Plan (Flattened)
    const flattenedPlan: any[] = [];
    Object.keys(monthlyPlan).forEach(ym => {
      Object.keys(monthlyPlan[ym]).forEach(prodId => {
        const row: any = { yearMonth: ym, productId: prodId };
        for (let d = 1; d <= 31; d++) {
          row[`day_${d}`] = monthlyPlan[ym][prodId][d] ?? "";
        }
        flattenedPlan.push(row);
      });
    });
    const wsPlan = XLSX.utils.json_to_sheet(flattenedPlan);
    XLSX.utils.book_append_sheet(wb, wsPlan, "Monthly_Plan");

    // 7. Gas Daily Reports
    const wsGas = XLSX.utils.json_to_sheet(gasDailyReports);
    XLSX.utils.book_append_sheet(wb, wsGas, "Gas_Daily_Reports");

    // 8. Assembly Daily Reports
    const wsAssembly = XLSX.utils.json_to_sheet(assemblyDailyReports);
    XLSX.utils.book_append_sheet(wb, wsAssembly, "Assembly_Daily_Reports");

    // 9. Metrics 2025 & 2026
    const wsMetrics2025 = XLSX.utils.json_to_sheet(metrics2025);
    XLSX.utils.book_append_sheet(wb, wsMetrics2025, "Metrics_2025");
    const wsMetrics2026 = XLSX.utils.json_to_sheet(metrics2026);
    XLSX.utils.book_append_sheet(wb, wsMetrics2026, "Metrics_2026");

    // 10. Scrap & Quality Reports
    const wsMonthlyScrap = XLSX.utils.json_to_sheet(monthlyScrap);
    XLSX.utils.book_append_sheet(wb, wsMonthlyScrap, "Monthly_Scrap");
    const wsWeeklyScrap = XLSX.utils.json_to_sheet(weeklyScrap);
    XLSX.utils.book_append_sheet(wb, wsWeeklyScrap, "Weekly_Scrap");
    const wsWeeklyDclrError = XLSX.utils.json_to_sheet(weeklyDclrError);
    XLSX.utils.book_append_sheet(wb, wsWeeklyDclrError, "Weekly_DCLR_Error");
    const wsMonthlyDclrError = XLSX.utils.json_to_sheet(monthlyDclrError);
    XLSX.utils.book_append_sheet(wb, wsMonthlyDclrError, "Monthly_DCLR_Error");

    // 11. Declared & Scanned IMEIs
    if (declaredImeis.length > 0) {
      const wsDeclaredImei = XLSX.utils.json_to_sheet(declaredImeis);
      XLSX.utils.book_append_sheet(wb, wsDeclaredImei, "Declared_IMEIs");
    }
    if (scannedImeis.length > 0) {
      const wsScannedImei = XLSX.utils.json_to_sheet(scannedImeis);
      XLSX.utils.book_append_sheet(wb, wsScannedImei, "Scanned_IMEIs");
    }

    XLSX.writeFile(wb, `Sao_Luu_Toan_Bo_He_Thong_Sunhouse_${new Date().toISOString().split('T')[0]}.xlsx`);
    setFormMessage("✅ Đã xuất toàn bộ dữ liệu hệ thống (11 bảng) ra file Excel thành công!");
    setTimeout(() => setFormMessage(""), 3500);
  };

  const handleImportFullBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isJsonFile = file.name.toLowerCase().endsWith('.json');
    const reader = new FileReader();

    reader.onload = async (evt) => {
      try {
        setSyncStatus('syncing');
        setSyncMessage('Đang nạp và đồng bộ dữ liệu sao lưu...');

        let rawBackupData: any = {};

        // Helper an toàn phân tích chuỗi JSON (tránh crash khi gặp định dạng cũ hoặc giá trị rỗng)
        const safeJsonParse = (val: any, defaultVal: any = {}) => {
          if (!val) return defaultVal;
          if (typeof val === 'object') return val;
          if (typeof val === 'string') {
            const trimmed = val.trim();
            if (!trimmed || trimmed === 'undefined' || trimmed === 'null' || trimmed === '[object Object]') {
              return defaultVal;
            }
            try {
              return JSON.parse(trimmed);
            } catch {
              return defaultVal;
            }
          }
          return defaultVal;
        };

        if (isJsonFile) {
          // --- Xử lý file JSON Backup ---
          const text = evt.target?.result as string;
          rawBackupData = JSON.parse(text);
        } else {
          // --- Xử lý file Excel Backup (Hỗ trợ cả bản mới và bản cũ chưa có tab Nhân sự / QR) ---
          const bstr = evt.target?.result;
          const wb = XLSX.read(bstr, { type: "binary" });

          // Helper chuẩn hóa tên Sheet để tìm kiếm linh hoạt (không phân biệt hoa thường, dấu tiếng Việt, khoảng trắng, gạch dưới)
          const normalizeSheetName = (s: string) => 
            (s ? String(s) : "").toLowerCase().replace(/[\s\-_]+/g, '').normalize("NFD").replace(/[\u0300-\u036f]/g, "");

          const findSheet = (keywords: string[], excludeKeywords: string[] = []) => {
            const sheetNames = wb.SheetNames;
            // 1. Ưu tiên khớp chính xác tên sheet trước để tránh nhầm lẫn (ví dụ "Production_Logs" chứa chữ "product")
            for (const name of sheetNames) {
              const norm = normalizeSheetName(name);
              if (keywords.some((kw) => norm === normalizeSheetName(kw))) {
                return wb.Sheets[name];
              }
            }
            // 2. Fallback khớp theo chuỗi con nhưng loại trừ các từ khóa xung đột
            for (const name of sheetNames) {
              const norm = normalizeSheetName(name);
              if (excludeKeywords.some((ex) => norm.includes(normalizeSheetName(ex)))) {
                continue;
              }
              if (keywords.some(kw => {
                const normKw = normalizeSheetName(kw);
                return norm.includes(normKw) || normKw.includes(norm);
              })) {
                return wb.Sheets[name];
              }
            }
            return null;
          };

          const getSheetData = (keywords: string[], excludeKeywords: string[] = []) => {
            const ws = findSheet(keywords, excludeKeywords);
            if (!ws) return null;
            return XLSX.utils.sheet_to_json(ws);
          };

          // Danh mục từ khóa phong phú mở rộng nhằm tương thích với toàn bộ các phiên bản trước
          rawBackupData.productionLogs = getSheetData([
            "production_logs", "productionlogs", "production_log", "productionlog", 
            "nhat_ky_ca", "nhatkyca", "nhat_ky_san_xuat", "nhatkysanxuat", "nhat_ky_sx", 
            "nhatkysx", "nhat_ky", "nhatky", "logs", "log", "san_xuat", "sanxuat", 
            "production", "daily_logs", "dailylogs", "ca_lam_viec", "calamviec", "bc_san_xuat", "baocaosanxuat"
          ]);

          rawBackupData.products = getSheetData([
            "products", "san_pham", "sanpham", "danh_muc_san_pham", 
            "danhmucsanpham", "danhmuc_sanpham", "danh_sach_san_pham", "danhsachsanpham", 
            "danhmuc", "danh_muc", "dm_sanpham", "dmsanpham", "hang_hoa", "hanghoa"
          ], ["production", "nhatky", "logs", "plan", "kehoach", "attendance", "diemdanh", "worker", "nhansu", "imei"]);

          rawBackupData.workers = getSheetData([
            "workers", "worker", "nhan_su", "nhansu", "danh_sach_nhan_su", 
            "danhsachnhansu", "cong_nhan", "congnhan", "lao_dong", "laodong", "nhan_vien", "nhanvien"
          ]);

          rawBackupData.attendanceLogs = getSheetData([
            "attendance_logs", "attendancelogs", "attendance", "diem_danh", "diemdanh", 
            "cham_cong", "chamcong", "bang_cong", "bangcong", "diem_danh_ca"
          ]);

          rawBackupData.monthlyTargets = getSheetData([
            "monthly_targets", "monthlytargets", "monthly_target", "targets", "target", 
            "muc_tieu", "muctieu", "chi_tieu", "chitieu", "muc_tieu_thang", "muctieuthang", 
            "muc_tieu_nsld", "muctieunsld", "target_nsld"
          ]);

          rawBackupData.monthlyPlan = getSheetData([
            "monthly_plan", "monthlyplan", "ke_hoach", "kehoach", "plan", 
            "khsx", "khsx_thang", "khsxthang", "ke_hoach_thang", "kehoachthang", 
            "ke_hoach_san_xuat", "kehoachsanxuat"
          ]);

          rawBackupData.gasDailyReports = getSheetData([
            "gas_daily_reports", "gasdailyreports", "gas_daily", "daily_gas", "dailygas", 
            "gas", "bep_gas", "bepgas", "bao_cao_gas", "baocaogas", "gas_reports"
          ]);

          rawBackupData.assemblyDailyReports = getSheetData([
            "assembly_daily_reports", "assemblydailyreports", "assembly_daily", "daily_assembly", 
            "dailyassembly", "assembly", "lap_rap", "laprap", "dcro", "dc_ro", 
            "bao_cao_lap_rap", "baocaolaprap", "assembly_reports"
          ]);

          rawBackupData.metrics2025 = getSheetData([
            "metrics_2025", "metrics2025", "metric_2025", "2025", 
            "chi_so_2025", "chiso2025", "hieu_suat_2025", "hieusuat2025", "nsld_2025"
          ]);

          rawBackupData.metrics2026 = getSheetData([
            "metrics_2026", "metrics2026", "metric_2026", "2026", 
            "chi_so_2026", "chiso2026", "hieu_suat_2026", "hieusuat2026", "nsld_2026"
          ]);

          rawBackupData.monthlyScrap = getSheetData([
            "monthly_scrap", "monthlyscrap", "scrap_thang", "scrapthang", 
            "phe_pham_thang", "phephamthang", "hang_hong_thang", "hanghongthang", "scrap"
          ]);

          rawBackupData.weeklyScrap = getSheetData([
            "weekly_scrap", "weeklyscrap", "scrap_tuan", "scraptuan", 
            "phe_pham_tuan", "phephamtuan", "hang_hong_tuan", "hanghongtuan"
          ]);

          rawBackupData.weeklyDclrError = getSheetData([
            "weekly_dclr_error", "weeklydclrerror", "weekly_dclr", "weeklydclr", 
            "loi_tuan", "loituan", "ti_le_loi_tuan", "tileloituan", "dclr_tuan", "dclrtuan", "loi_dclr_tuan"
          ]);

          rawBackupData.monthlyDclrError = getSheetData([
            "monthly_dclr_error", "monthlydclrerror", "monthly_dclr", "monthlydclr", 
            "loi_thang", "loithang", "ti_le_loi_thang", "tileloithang", "dclr_thang", "dclrthang", "loi_dclr_thang"
          ]);

          rawBackupData.declaredImeis = getSheetData([
            "declared_imeis", "declaredimeis", "khai_bao_imei", "khaibaoimei", 
            "declared_imei", "declared", "imei_khai_bao", "danh_sach_imei"
          ]);

          rawBackupData.scannedImeis = getSheetData([
            "scanned_imeis", "scannedimeis", "quet_imei", "quetimei", 
            "scanned_imei", "scanned", "imei_da_quet", "doi_chieu_imei"
          ]);

          // Nếu file Excel chỉ có 1 sheet hoặc xuất lẻ mà tên sheet không khớp từ khóa
          if (wb.SheetNames.length === 1 && !rawBackupData.productionLogs && !rawBackupData.products && !rawBackupData.monthlyPlan) {
            const singleWs = wb.Sheets[wb.SheetNames[0]];
            const singleRows = XLSX.utils.sheet_to_json<any>(singleWs);
            if (singleRows.length > 0) {
              const keys = Object.keys(singleRows[0]).map(k => k.toLowerCase());
              if (keys.some(k => k.includes('actual') || k.includes('thực tế') || k.includes('shift') || k.includes('ca') || k.includes('chuyền') || k.includes('line'))) {
                rawBackupData.productionLogs = singleRows;
              } else if (keys.some(k => k.includes('factor') || k.includes('hệ số') || k.includes('group') || k.includes('ngành hàng') || k.includes('nhóm'))) {
                rawBackupData.products = singleRows;
              } else if (keys.some(k => k.includes('day_') || k.includes('yearmonth') || k.includes('tháng') || k.includes('kế hoạch'))) {
                rawBackupData.monthlyPlan = singleRows;
              }
            }
          }
        }

        // Nhận diện file thuộc phiên bản cũ (chưa tích hợp tab Nhân sự và QR/IMEI)
        const isLegacyVersion = !rawBackupData.workers && !rawBackupData.attendanceLogs && !rawBackupData.declaredImeis && !rawBackupData.scannedImeis;

        const stats = {
          logs: 0,
          products: 0,
          workers: 0,
          attendance: 0,
          planDays: 0,
          imeis: 0
        };

        // 1. Khôi phục Nhật ký sản xuất (Production Logs)
        let finalLogs = productionLogs;
        if (rawBackupData.productionLogs && Array.isArray(rawBackupData.productionLogs)) {
          const parsedLogs: ProductionLog[] = rawBackupData.productionLogs.map((log: any, idx: number) => {
            const rawDate = String(log.date || log['Ngày'] || log['ngay'] || log['Date'] || '').trim();
            const rawShift = String(log.shift || log['Ca'] || log['ca'] || log['Shift'] || 'Ca HC (08:00 - 17:00)').trim();
            const rawLineId = String(log.lineId || log.line_id || log['Mã Chuyền'] || log['Chuyền'] || log['line'] || 'line-mln-1').trim();
            const rawLineName = String(log.lineName || log.line_name || log['Tên Chuyền'] || 'Chuyền Lắp Ráp 1').trim();
            const rawProdId = String(log.productId || log.product_id || log['Mã SP'] || log['Mã sản phẩm'] || log['Model'] || '').trim();
            const rawProdName = String(log.productName || log.product_name || log['Tên SP'] || log['Tên sản phẩm'] || log['Tên Model'] || rawProdId).trim();
            
            const rawGroup = String(log.productGroup || log.product_group || log['Ngành hàng'] || log['Nhóm'] || 'MLN').trim().toUpperCase();
            let productGroup: ProductGroup = 'MLN';
            if (rawGroup.includes('BG') || rawGroup.includes('BẾP') || rawGroup.includes('GAS')) productGroup = 'BG';
            else if (rawGroup.includes('RMA')) productGroup = 'RMA';

            const actualUnits = Number(log.actualUnits ?? log.actual_units ?? log['Thực tế'] ?? log['Số lượng thực tế'] ?? log['Số lượng'] ?? 0);
            const workersCount = Number(log.workersCount ?? log.workers_count ?? log['Số lao động'] ?? log['Lao động'] ?? log['Công'] ?? 0);
            const officialWorkers = log.officialWorkers !== undefined ? Number(log.officialWorkers) : (log['LĐ Chính thức'] ? Number(log['LĐ Chính thức']) : undefined);
            const seasonalWorkers = log.seasonalWorkers !== undefined ? Number(log.seasonalWorkers) : (log['LĐ Thời vụ'] ? Number(log['LĐ Thời vụ']) : undefined);
            const factor = Number(log.equivalentFactor ?? log.equivalent_factor ?? log['Hệ số quy đổi'] ?? log['Hệ số'] ?? 1) || 1.0;
            
            let eqProducts = Number(log.equivalentProducts ?? log.equivalent_products ?? log['Sản phẩm quy đổi'] ?? 0);
            if (!eqProducts && actualUnits > 0) {
              eqProducts = actualUnits * factor;
            }

            let prodRate = Number(log.laborProductivityPercent ?? log.labor_productivity_percent ?? log['Năng suất (%)'] ?? log['Năng suất'] ?? 0);
            if (!prodRate && workersCount > 0 && eqProducts > 0) {
              prodRate = Math.round(((eqProducts / workersCount) / 9.03) * 1000) / 10;
            }

            return {
              ...log,
              id: log.id || `restored_log_${Date.now()}_${idx}`,
              date: rawDate,
              shift: rawShift as any,
              lineId: rawLineId,
              lineName: rawLineName,
              productId: rawProdId,
              productName: rawProdName,
              productGroup,
              actualUnits,
              workersCount,
              officialWorkers,
              seasonalWorkers,
              equivalentFactor: factor,
              equivalentProducts: eqProducts,
              laborProductivityPercent: prodRate,
              technicianName: String(log.technicianName || log.technician_name || log['Kỹ thuật viên'] || log['KTV'] || log['Người ghi'] || '').trim(),
              hourlyActuals: safeJsonParse(log.hourlyActuals ?? log.hourly_actuals ?? log['Sản lượng theo giờ']),
              hourlyWorkers: safeJsonParse(log.hourlyWorkers ?? log.hourly_workers ?? log['Lao động theo giờ']),
              hourlyOfficialWorkers: safeJsonParse(log.hourlyOfficialWorkers ?? log.hourly_official_workers),
              hourlySeasonalWorkers: safeJsonParse(log.hourlySeasonalWorkers ?? log.hourly_seasonal_workers)
            };
          }).filter(l => l.date && (l.productName || l.productId));

          if (restoreMode === 'overwrite') {
            finalLogs = parsedLogs;
          } else {
            // Chế độ Merge: Kết hợp theo ID hoặc (date + shift + line + product)
            const logMap = new Map<string, ProductionLog>();
            productionLogs.forEach(l => logMap.set(l.id || `${l.date}_${l.shift}_${l.lineName}_${l.productId}`, l));
            parsedLogs.forEach(l => logMap.set(l.id || `${l.date}_${l.shift}_${l.lineName}_${l.productId}`, l));
            finalLogs = Array.from(logMap.values());
          }
          setProductionLogs(finalLogs);
          stats.logs = finalLogs.length;
        }

        // 2. Khôi phục Danh mục sản phẩm (Products) - Lọc chặt chẽ chống lẫn dòng Nhật ký ca
        let finalProducts = products;
        if (rawBackupData.products && Array.isArray(rawBackupData.products)) {
          const parsedProducts: ProductDefinition[] = rawBackupData.products
            .filter((p: any) => {
              if (!p || typeof p !== 'object') return false;
              const hasLogFields =
                p.actualUnits !== undefined ||
                p.actual_units !== undefined ||
                p.lineId !== undefined ||
                p.line_id !== undefined ||
                p.hourlyActuals !== undefined ||
                p.hourly_actuals !== undefined ||
                p.shift !== undefined;
              if (hasLogFields) return false;
              return !isCorruptedLogProduct({ id: p.id, code: p.code || p['Mã SP'], name: p.name || p['Tên SP'] });
            })
            .map((p: any, idx: number) => {
              const rawCode = String(p.code || p.id || p['Mã SP'] || p['Mã sản phẩm'] || p['Mã Model'] || p['Code'] || '').trim();
              const rawName = String(p.name || p['Tên SP'] || p['Tên sản phẩm'] || p['Tên Model'] || p['Name'] || rawCode).trim();
              const rawGroup = String(p.group || p['Phân nhóm'] || p['Ngành hàng'] || p['Nhóm'] || 'MLN').trim().toUpperCase();
              let group: ProductGroup = 'MLN';
              if (rawGroup.includes('BG') || rawGroup.includes('BẾP') || rawGroup.includes('GAS')) group = 'BG';
              else if (rawGroup.includes('RMA')) group = 'RMA';

              return {
                id: String(p.id || rawCode || `prod_restored_${Date.now()}_${idx}`),
                name: rawName,
                group,
                code: rawCode || getProductModelCode(rawName),
                factor: Number(p.factor ?? p['Hệ số quy đổi'] ?? p['Hệ số'] ?? 1) || 1.0,
                description: String(p.description || p['Mô tả'] || p['Ghi chú'] || ''),
                price: p.price !== undefined && p.price !== null && p.price !== '' ? Number(p.price) : undefined
              };
            })
            .filter((p: ProductDefinition) => (p.code || p.name) && !isCorruptedLogProduct(p));

          if (parsedProducts.length > 0) {
            if (restoreMode === 'overwrite') {
              finalProducts = deduplicateProductDefinitions(parsedProducts);
            } else {
              const prodMap = new Map(products.filter(p => !isCorruptedLogProduct(p)).map(p => [p.id, p]));
              parsedProducts.forEach(p => prodMap.set(p.id, p));
              finalProducts = deduplicateProductDefinitions(Array.from(prodMap.values()));
            }
            setProducts(finalProducts);
            stats.products = finalProducts.length;
          }
        }

        // 3. Khôi phục Nhân sự (Workers)
        // ĐẶC BIỆT: Nếu là file Excel phiên bản cũ không có sheet Nhân sự, tuyệt đối KHÔNG xóa trắng nhân sự mà bảo lưu danh sách hiện có!
        let finalWorkers = workers;
        if (rawBackupData.workers && Array.isArray(rawBackupData.workers)) {
          const parsedWorkers: Worker[] = rawBackupData.workers.map((w: any) => {
            const wId = String(w.id || w['Mã NV'] || w['Mã nhân sự'] || '').trim();
            const wName = String(w.name || w['Họ và tên'] || w['Tên'] || w['Họ tên'] || wId).trim();
            const divRaw = String(w.division || w['Bộ phận'] || w['Xưởng'] || 'RO').trim().toUpperCase();
            let division: WorkerDivision = 'RO';
            if (divRaw.includes('BG') || divRaw.includes('GAS') || divRaw.includes('BẾP')) division = 'BG';
            else if (divRaw.includes('RMA')) division = 'RMA';

            const typeRaw = String(w.type || w['Loại LĐ'] || w['Loại nhân sự'] || 'OFFICIAL').trim().toUpperCase();
            let type: WorkerType = 'OFFICIAL';
            if (typeRaw.includes('THỜI VỤ') || typeRaw.includes('THOI VU') || typeRaw.includes('SEASONAL') || typeRaw === 'TV') {
              type = 'SEASONAL';
            } else if (typeRaw.includes('THỬ VIỆC') || typeRaw.includes('THU VIEC') || typeRaw.includes('PROBATION')) {
              type = 'PROBATION';
            }

            return {
              id: wId,
              name: wName,
              division,
              type,
              qrCode: String(w.qrCode || w['Mã QR'] || w['QR'] || wId),
              imageUrl: w.imageUrl || w['Ảnh'] || undefined
            };
          }).filter(w => w.id && w.name);

          if (restoreMode === 'overwrite') {
            finalWorkers = parsedWorkers;
          } else {
            const wMap = new Map(workers.map(w => [w.id, w]));
            parsedWorkers.forEach(w => wMap.set(w.id, w));
            finalWorkers = Array.from(wMap.values());
          }
          setWorkers(finalWorkers);
          stats.workers = finalWorkers.length;
        } else {
          // File phiên bản cũ không có tab Nhân sự: Giữ nguyên hoặc nạp INITIAL_WORKERS nếu trống
          if (!finalWorkers || finalWorkers.length === 0) {
            finalWorkers = INITIAL_WORKERS;
            setWorkers(finalWorkers);
          }
          stats.workers = finalWorkers.length;
        }

        // 4. Khôi phục Điểm danh (Attendance Logs)
        // ĐẶC BIỆT: Nếu là file phiên bản cũ, bảo lưu lịch sử điểm danh hiện có
        let finalAttendance = attendanceLogs;
        if (rawBackupData.attendanceLogs && Array.isArray(rawBackupData.attendanceLogs)) {
          const parsedAttendance: AttendanceRecord[] = rawBackupData.attendanceLogs.map((a: any, idx: number) => ({
            id: a.id || `att_${Date.now()}_${idx}`,
            workerId: String(a.workerId || a.worker_id || a['Mã NV'] || a['Mã nhân sự'] || ''),
            date: String(a.date || a['Ngày'] || ''),
            slot: a.slot || a['Ca'] || undefined,
            checkInTime: a.checkInTime || a.check_in_time || a['Giờ vào'] || '',
            checkOutTime: a.checkOutTime || a.check_out_time || a['Giờ ra'] || undefined,
            scannedDivision: a.scannedDivision || a.scanned_division || a['Bộ phận quét'] || undefined
          })).filter(a => a.workerId && a.date);

          if (restoreMode === 'overwrite') {
            finalAttendance = parsedAttendance;
          } else {
            const attMap = new Map(attendanceLogs.map(a => [a.id || `${a.workerId}_${a.date}_${a.slot}`, a]));
            parsedAttendance.forEach(a => attMap.set(a.id || `${a.workerId}_${a.date}_${a.slot}`, a));
            finalAttendance = Array.from(attMap.values());
          }
          setAttendanceLogs(finalAttendance);
          stats.attendance = finalAttendance.length;
        } else {
          if (!finalAttendance || finalAttendance.length === 0) {
            finalAttendance = INITIAL_ATTENDANCE;
            setAttendanceLogs(finalAttendance);
          }
          stats.attendance = finalAttendance.length;
        }

        // 5. Khôi phục Mục tiêu NSLĐ (Monthly Targets)
        let finalTargets = monthlyTargets;
        if (rawBackupData.monthlyTargets) {
          const newTargets: Record<string, number> = {};
          if (Array.isArray(rawBackupData.monthlyTargets)) {
            rawBackupData.monthlyTargets.forEach((item: any) => {
              const key = String(item.key || item['Tháng'] || item['thang'] || item.month || '').trim();
              const targetVal = item.targetValue ?? item['Mục tiêu'] ?? item['muctieu'] ?? item['Chỉ tiêu'] ?? item['chitieu'] ?? item.target;
              if (key && targetVal !== undefined && !isNaN(Number(targetVal))) {
                newTargets[key] = Number(targetVal);
              }
            });
          } else if (typeof rawBackupData.monthlyTargets === 'object') {
            Object.assign(newTargets, rawBackupData.monthlyTargets);
          }

          finalTargets = restoreMode === 'overwrite' ? newTargets : { ...monthlyTargets, ...newTargets };
          setMonthlyTargets(finalTargets);
        }

        // 6. Khôi phục Kế hoạch tháng (Monthly Plan)
        let finalPlan = monthlyPlan;
        if (rawBackupData.monthlyPlan) {
          let parsedPlan: any = {};
          if (Array.isArray(rawBackupData.monthlyPlan)) {
            rawBackupData.monthlyPlan.forEach((row: any) => {
              const ym = String(row.yearMonth || row['Tháng'] || row['thang'] || row['Năm-Tháng'] || '').trim();
              const pid = String(row.productId || row.product_id || row['Mã SP'] || row['Mã sản phẩm'] || row['Model'] || '').trim();
              if (ym && pid) {
                if (!parsedPlan[ym]) parsedPlan[ym] = {};
                if (!parsedPlan[ym][pid]) parsedPlan[ym][pid] = {};
                for (let d = 1; d <= 31; d++) {
                  const val = row[`day_${d}`] ?? row[`day${d}`] ?? row[`${d}`] ?? row[`Ngày ${d}`] ?? row[`d${d}`];
                  if (val !== undefined && val !== "" && !isNaN(Number(val))) {
                    parsedPlan[ym][pid][d] = Number(val);
                    stats.planDays++;
                  }
                }
              }
            });
          } else if (typeof rawBackupData.monthlyPlan === 'object') {
            parsedPlan = rawBackupData.monthlyPlan;
          }

          if (restoreMode === 'overwrite') {
            finalPlan = parsedPlan;
          } else {
            finalPlan = { ...monthlyPlan };
            Object.keys(parsedPlan).forEach(ym => {
              if (!finalPlan[ym]) finalPlan[ym] = {};
              Object.keys(parsedPlan[ym]).forEach(pid => {
                if (!finalPlan[ym][pid]) finalPlan[ym][pid] = {};
                finalPlan[ym][pid] = { ...finalPlan[ym][pid], ...parsedPlan[ym][pid] };
              });
            });
          }
          setMonthlyPlan(finalPlan);
        }

        // 7. Khôi phục Báo cáo Bếp Gas
        let finalGas = gasDailyReports;
        if (rawBackupData.gasDailyReports && Array.isArray(rawBackupData.gasDailyReports)) {
          finalGas = restoreMode === 'overwrite' 
            ? rawBackupData.gasDailyReports 
            : [...gasDailyReports, ...rawBackupData.gasDailyReports.filter((g: any) => !gasDailyReports.some(e => e.id === g.id))];
          setGasDailyReports(finalGas);
        }

        // 8. Khôi phục Báo cáo Lắp ráp
        let finalAssembly = assemblyDailyReports;
        if (rawBackupData.assemblyDailyReports && Array.isArray(rawBackupData.assemblyDailyReports)) {
          finalAssembly = restoreMode === 'overwrite' 
            ? rawBackupData.assemblyDailyReports 
            : [...assemblyDailyReports, ...rawBackupData.assemblyDailyReports.filter((a: any) => !assemblyDailyReports.some(e => e.id === a.id))];
          setAssemblyDailyReports(finalAssembly);
        }

        // 9. Khôi phục Metrics 2025 & 2026
        let finalMetrics2025 = metrics2025;
        let finalMetrics2026 = metrics2026;
        if (rawBackupData.metrics2025 && Array.isArray(rawBackupData.metrics2025)) {
          finalMetrics2025 = rawBackupData.metrics2025;
          setMetrics2025(finalMetrics2025);
        }
        if (rawBackupData.metrics2026 && Array.isArray(rawBackupData.metrics2026)) {
          finalMetrics2026 = rawBackupData.metrics2026;
          setMetrics2026(finalMetrics2026);
        }

        // 10. Khôi phục Báo cáo phế phẩm & lỗi
        if (rawBackupData.monthlyScrap && Array.isArray(rawBackupData.monthlyScrap)) setMonthlyScrap(rawBackupData.monthlyScrap);
        if (rawBackupData.weeklyScrap && Array.isArray(rawBackupData.weeklyScrap)) setWeeklyScrap(rawBackupData.weeklyScrap);
        if (rawBackupData.weeklyDclrError && Array.isArray(rawBackupData.weeklyDclrError)) setWeeklyDclrError(rawBackupData.weeklyDclrError);
        if (rawBackupData.monthlyDclrError && Array.isArray(rawBackupData.monthlyDclrError)) setMonthlyDclrError(rawBackupData.monthlyDclrError);

        // 11. Khôi phục Dữ liệu IMEI (Bảo lưu dữ liệu an toàn nếu là file phiên bản cũ)
        let finalDeclaredImeis = declaredImeis;
        let finalScannedImeis = scannedImeis;
        if (rawBackupData.declaredImeis && Array.isArray(rawBackupData.declaredImeis)) {
          finalDeclaredImeis = restoreMode === 'overwrite'
            ? rawBackupData.declaredImeis
            : [...declaredImeis, ...rawBackupData.declaredImeis.filter((d: any) => !declaredImeis.some(e => e.imei === d.imei))];
          setDeclaredImeis(finalDeclaredImeis);
          stats.imeis += finalDeclaredImeis.length;
          lastDeclaredImeisActionTimeRef.current = Date.now();
        }
        if (rawBackupData.scannedImeis && Array.isArray(rawBackupData.scannedImeis)) {
          finalScannedImeis = restoreMode === 'overwrite'
            ? rawBackupData.scannedImeis
            : [...scannedImeis, ...rawBackupData.scannedImeis.filter((s: any) => !scannedImeis.some(e => e.id === s.id || e.imei === s.imei))];
          setScannedImeis(finalScannedImeis);
          lastScannedImeisActionTimeRef.current = Date.now();
        }

        // 12. Tự động đồng bộ và tính toán lại các chỉ số lịch sử từ Nhật ký đã phục hồi
        if (finalLogs.length > 0) {
          syncHistoricalMetricsWithLogs(finalLogs);
        }

        // 13. Tự động lưu toàn bộ dữ liệu đã khôi phục vào Storage & Cloud
        await Promise.allSettled([
          storage.saveAllProductionLogs(finalLogs),
          storage.saveAllProducts(finalProducts),
          storage.saveAllWorkers(finalWorkers),
          storage.saveAllAttendanceLogs(finalAttendance),
          storage.saveMonthlyPlan(finalPlan),
          storage.saveMonthlyTargets(finalTargets),
          storage.saveMonthlyMetrics(2025, finalMetrics2025),
          storage.saveMonthlyMetrics(2026, finalMetrics2026),
          storage.saveGasDailyReports(finalGas),
          storage.saveAssemblyDailyReports(finalAssembly),
          storage.saveDeclaredImeis(finalDeclaredImeis),
          storage.saveScannedImeis(finalScannedImeis)
        ]);

        // Local report settings are included only in versioned JSON; legacy files leave them untouched.
        const restoredConfigCount = restoreReportConfiguration(localStorage, rawBackupData.reportConfiguration, restoreMode);
        // Giải phóng bộ nhớ tạm thời của file và tối ưu bộ nhớ
        rawBackupData = null;
        storage.cleanupAndOptimizeStorage();
        setStorageInfo(storage.getStorageUsage());

        setSyncStatus(isSupabaseConfigured ? 'synced' : 'local');
        setSyncMessage(isSupabaseConfigured ? 'Đã khôi phục và lưu lên Cloud' : 'Đã khôi phục và lưu vào bộ nhớ máy');

        if (isLegacyVersion) {
          setFormMessage(`🎉 Nhận diện thành công file Excel phiên bản cũ (chưa có tab Nhân sự & QR): Đã khôi phục ${finalLogs.length} nhật ký ca, ${finalProducts.length} sản phẩm, KHSX và chỉ số hiệu suất; đồng thời bảo lưu an toàn dữ liệu Nhân sự (${finalWorkers.length} người) & mã IMEI hiện tại!`);
        } else {
          setFormMessage(`🎉 Khôi phục dữ liệu thành công (${restoreMode === 'overwrite' ? 'Ghi đè' : 'Hợp nhất'}): ${finalLogs.length} nhật ký ca, ${finalProducts.length} sản phẩm, ${finalWorkers.length} nhân sự, ${finalAttendance.length} điểm danh, ${finalDeclaredImeis.length} IMEI! (Đã giải phóng bộ nhớ đệm. Khôi phục ${restoredConfigCount} cấu hình báo cáo của trình duyệt.)`);
        }
        setTimeout(() => setFormMessage(""), 6000);

      } catch (err) {
        console.error("Lỗi khôi phục backup:", err);
        setSyncStatus('local');
        setSyncMessage('Dùng bộ nhớ máy cục bộ');
        setFormMessage("❌ Lỗi khôi phục dữ liệu từ file sao lưu! Vui lòng kiểm tra định dạng file (.xlsx, .xls, .json).");
        setTimeout(() => setFormMessage(""), 4500);
      }
      e.target.value = '';
    };

    if (isJsonFile) {
      reader.readAsText(file);
    } else {
      reader.readAsBinaryString(file);
    }
  };

  // --- TRANG PHÂN TÍCH AI (GEMINI BACKEND CALL) ---
  const handleTriggerAiAnalysis = async () => {
    setIsAiLoading(true);
    setAiError("");
    setAiAnalysis("");

    try {
      // Chuẩn bị dữ liệu gửi đi
      const response = await fetch("/api/ai-analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          selectedYear,
          yearlyMetricData: displayMetrics,
          filterDivision,
          customLogs: productionLogs,
          weeklyAttendance: displayWeeklyAttendance,
          monthlyScrapReport: displayMonthlyScrap,
          weeklyScrapReport: displayWeeklyScrap,
          weeklyDclreErrorRate: displayWeeklyDclrError,
          monthlyDclreErrorRate: displayMonthlyDclrError,
        }),
      });

      const data = await response.json();

      if (response.ok) {
        setAiAnalysis(data.analysis);
      } else {
        setAiError(data.error || "Không thể kết nối máy chủ phân tích.");
      }
    } catch (err: any) {
      console.error(err);
      setAiError("Máy chủ bận hoặc không cấu hình khóa API. Vui lòng kết nối khóa Gemini trong bảng Secrets.");
    } finally {
      setIsAiLoading(false);
    }
  };

  // Auto trigger AI khi chuyển sang tab AI lần đầu tiên nếu chưa có dữ liệu
  useEffect(() => {
    if (activeTab === "analytics" && !aiAnalysis && !isAiLoading) {
      handleTriggerAiAnalysis();
    }
  }, [activeTab]);

  // Synchronize dailyPlan in formModelItems and auto-merge planned models when monthlyPlan updates
  useEffect(() => {
    if (isSyncingFromExternalRef.current) return;
    if (activeEditingCellRef.current && Date.now() - activeEditingCellRef.current.timestamp < 15000) return;
    const parts = formDate.split("-");
    if (parts.length < 3) return;
    const ym = `${parts[0]}-${parts[1]}`;
    const dayNum = parseInt(parts[2], 10);
    if (isNaN(dayNum) || !monthlyPlan[ym]) return;

    setFormModelItems(prev => {
      if (!prev || prev.length === 0) return prev;
      let changed = false;
      const next = prev.map(item => {
        const planVal = (monthlyPlan[ym]?.[item.productId]?.[dayNum]) || 0;
        // Chỉ tự điền khi dòng chưa có KH riêng (không ghi đè SL kế hoạch đã nhập trên dòng báo cáo)
        if ((!item.dailyPlan || item.dailyPlan <= 0) && planVal > 0) {
          changed = true;
          return { ...item, dailyPlan: planVal };
        }
        return item;
      });

      // Tự động tìm và bổ sung các model có trong KHSX Tháng ngày này nhưng chưa có trong bảng
      const plannedProds = products.filter(p => {
        const pVal = (monthlyPlan[ym]?.[p.id]?.[dayNum]) || 0;
        const leftover = getPrevDayLeftover(p.id, formDate);
        return pVal > 0 || leftover > 0;
      });

      const missingPlannedItems: FormModelItem[] = [];
      const slots = formSlotsRef.current.length > 0 ? formSlotsRef.current : formSlots;
      const initialHrs: Record<string, number> = {};
      slots.forEach(s => { initialHrs[s] = 0; });

      plannedProds.forEach(p => {
        const alreadyInTable = next.some(it => isSameScopedProduct(it, p, products));
        if (!alreadyInTable) {
          changed = true;
          const pVal = (monthlyPlan[ym]?.[p.id]?.[dayNum]) || 0;
          missingPlannedItems.push({
            id: `item-plan-${p.id}-${formDate}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            productId: p.id,
            dailyPlan: pVal,
            hourlyActuals: { ...initialHrs }
          });
        }
      });

      if (changed || missingPlannedItems.length > 0) {
        const finalMerged = deduplicateFormModelItems([...next, ...missingPlannedItems], products);
        formModelItemsRef.current = finalMerged;

        // Lưu bản nháp cục bộ
        const draftData: storage.FormDraftData = {
          date: formDate,
          shift: formShift,
          slots: formSlots,
          items: finalMerged,
          officialRO: formOfficialWorkersRO,
          seasonalRO: formSeasonalWorkersRO,
          officialBG: formOfficialWorkersBG,
          seasonalBG: formSeasonalWorkersBG,
          officialRMA: formOfficialWorkersRMA,
          seasonalRMA: formSeasonalWorkersRMA,
          technician: formTechnician,
          updatedAt: new Date().toISOString(),
        };

        try {
          localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
          localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
        } catch (e) {}

        return finalMerged;
      }
      return prev;
    });
  }, [formDate, monthlyPlan]);

  const handleSyncModelsFromMonthlyPlan = () => {
    const parts = formDate.split("-");
    if (parts.length < 3) return;
    const ym = `${parts[0]}-${parts[1]}`;
    const dayNum = parseInt(parts[2], 10);
    if (isNaN(dayNum)) return;

    const shiftSlots = formSlots.length > 0 ? formSlots : getShiftSlots(formShift).filter(isValidHourlySlot);
    const initialHrs: Record<string, number> = {};
    shiftSlots.forEach(s => { initialHrs[s] = 0; });

    // 1. Tìm tất cả sản phẩm có kế hoạch trong KHSX Tháng hoặc tồn dư ngày hôm trước
    const plannedProducts = products.filter(p => {
      const planVal = (monthlyPlan[ym]?.[p.id]?.[dayNum]) || 0;
      const leftover = getPrevDayLeftover(p.id, formDate);
      return planVal > 0 || leftover > 0;
    });

    if (plannedProducts.length === 0) {
      showToastError(`Không tìm thấy model nào có kế hoạch sản xuất trong KHSX Tháng ngày ${dayNum}/${parts[1]}!`);
      return;
    }

    let addedCount = 0;
    const currentItems = [...formModelItems];

    // Cập nhật dailyPlan cho các model đã có
    const updatedCurrent = currentItems.map(item => {
      const planVal = (monthlyPlan[ym]?.[item.productId]?.[dayNum]) || 0;
      return {
        ...item,
        dailyPlan: planVal > 0 ? planVal : item.dailyPlan
      };
    });

    // Bổ sung các model còn thiếu
    const newItemsToAdd: FormModelItem[] = [];
    plannedProducts.forEach(p => {
      const exists = updatedCurrent.some(it => isSameScopedProduct(it, p, products));
      if (!exists) {
        const planVal = (monthlyPlan[ym]?.[p.id]?.[dayNum]) || 0;
        newItemsToAdd.push({
          id: `item-plan-${p.id}-${formDate}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          productId: p.id,
          dailyPlan: planVal,
          hourlyActuals: { ...initialHrs }
        });
        addedCount++;
      }
    });

    const finalItems = deduplicateFormModelItems([...updatedCurrent, ...newItemsToAdd], products);
    setFormModelItems(finalItems);
    formModelItemsRef.current = finalItems;

    const draftData: storage.FormDraftData = {
      date: formDate,
      shift: formShift,
      slots: formSlots,
      items: finalItems,
      officialRO: formOfficialWorkersRO,
      seasonalRO: formSeasonalWorkersRO,
      officialBG: formOfficialWorkersBG,
      seasonalBG: formSeasonalWorkersBG,
      officialRMA: formOfficialWorkersRMA,
      seasonalRMA: formSeasonalWorkersRMA,
      technician: formTechnician,
      updatedAt: new Date().toISOString(),
    };

    localStorage.setItem(`sunhouse_draft_${formDate}_${formShift}`, JSON.stringify(draftData));
    localStorage.setItem('sunhouse_last_active_form_draft', JSON.stringify(draftData));
    storage.saveFormDraft(draftData);
    storage.sendLiveFormBroadcast(draftData);

    showToastSuccess(`Đã đồng bộ đủ ${finalItems.length} model theo KHSX Tháng ngày ${dayNum}/${parts[1]} (Đã bổ sung ${addedCount} model mới) ✓`);
  };

  const displayTotalActualQty = filterDivision === "MLN" ? formAggregates.totalActualQtyRO : (filterDivision === "BG" ? formAggregates.totalActualQtyBG : formAggregates.totalActualQty);
  const displayTotalEqQty = filterDivision === "MLN" ? formAggregates.totalEqQtyRO : (filterDivision === "BG" ? formAggregates.totalEqQtyBG : formAggregates.totalEqQty);
  const displayTotalPlanQty = filterDivision === "MLN" ? formAggregates.totalPlanQtyRO : (filterDivision === "BG" ? formAggregates.totalPlanQtyBG : formAggregates.totalPlanQty);
  const displayTotalRemainingQty = filterDivision === "MLN" ? formAggregates.totalRemainingQtyRO : (filterDivision === "BG" ? formAggregates.totalRemainingQtyBG : formAggregates.totalRemainingQty);

  
  return {
    syncAttendanceToForm,
    workers,
    setWorkers,
    fetchWorkers,
    attendanceLogs,
    setAttendanceLogs,
    showHeader,
    isScrolled,
    setActiveTab,
    activeTab,
    setFilterDivision,
    filterDivision,
    setSelectedYear,
    selectedMonth,
    setSelectedMonth,
    historyYear,
    setDashboardSubTab,
    dashboardSubTab,
    selectedYear,
    formDate,
    totalMonthlyPlanUnits,
    kpis,
    isRevenueVisible,
    setIsRevenueVisible,
    setIsPasswordInputVisible,
    isPasswordInputVisible,
    setPasswordInput,
    passwordInput,
    setRevenuePasswordError,
    revenuePasswordError,
    displayMetrics,
    setLaborViewMode,
    laborViewMode,
    nsldComparisonData,
    productionLogs,
    handleEditLog,
    handleDeleteLog,
    handleDeepSync,
    chartMonthlyScrap,
    chartWeeklyScrap,
    displayMonthlyDclrError,
    chartWeeklyDclrError,
    scrapQualityMonth,
    setScrapQualityMonth,
    displayWeeklyScrap,
    updateScrapMetric,
    displayWeeklyDclrError,
    updateDclrErrorMetric,
    setChartTimeDimension,
    chartTimeDimension,
    monthlyComparisonChartData,
    yearlyChartData,
    dailyChartData,
    weeklyChartData,
    selectedDeclareDate,
    setSelectedDeclareDate,
    filteredDeclareProducts,
    selectedDeclareProductId,
    setSelectedDeclareProductId,
    declareImeiInput,
    setDeclareImeiInput,
    handleDeclareImeiSubmit,
    setImeiSubTab,
    imeiSubTab,
    scannedImeis,
    declaredImeis,
    filteredScannedImeis,
    imeiFilterDate,
    setImeiFilterDate,
    imeiSearchTerm,
    setImeiSearchTerm,
    products,
    deleteConfirmId,
    setScannedImeis,
    setDeleteConfirmId,
    handleDeleteScannedImei,
    handleClearAllScannedImeis,
    filteredDeclaredImeis,
    declareFilterDate,
    setDeclareFilterDate,
    declareSearchTerm,
    setDeclareSearchTerm,
    deleteDeclareConfirmImei,
    setDeclaredImeis,
    setDeleteDeclareConfirmImei,
    handleDeleteDeclaredImei,
    handleClearAllDeclaredImeis,
    comparisonRecords,
    setCompareStatusFilter,
    compareStatusFilter,
    filteredComparisonRecords,
    formMessage,
    handleAddLog,
    handleDateChange,
    formShift,
    handleShiftChange,
    formLineId,
    setFormLineId,
    formTechnician,
    setFormTechnician,
    newSlotInput,
    setNewSlotInput,
    handleAddSlot,
    scanInput,
    setScanInput,
    handleScanSubmit,
    formSlots,
    setFormSlots,
    handleDeleteSlot,
    formModelItems,
    handleUpdateItem,
    handleUpdateItemHourly,
    getPrevDayLeftover,
    getPrevDayNetBalance,
    getFormRowRemaining,
    handleRemoveItem,
    handleAddNewItem,
    handleSyncModelsFromMonthlyPlan,
    displayTotalActualQty,
    displayTotalPlanQty,
    displayTotalRemainingQty,
    displayTotalEqQty,
    formOfficialWorkersRO,
    formSeasonalWorkersRO,
    formAggregates,
    formOfficialWorkersRMA,
    formSeasonalWorkersRMA,
    formOfficialWorkersBG,
    formSeasonalWorkersBG,
    handleUpdateOfficialWorkerRO,
    formOfficialCountRO,
    handleUpdateSeasonalWorkerRO,
    formSeasonalCountRO,
    formWorkersCountRO,
    handleUpdateOfficialWorkerRMA,
    formOfficialCountRMA,
    handleUpdateSeasonalWorkerRMA,
    formSeasonalCountRMA,
    formWorkersCountRMA,
    handleUpdateOfficialWorkerBG,
    formOfficialCountBG,
    handleUpdateSeasonalWorkerBG,
    formSeasonalCountBG,
    formWorkersCountBG,
    formWorkersCount,
    formHourlyChartData,
    dailySummaries,
    setLoggingSubTab,
    loggingSubTab,
    recordsFilterDate,
    setRecordsFilterDate,
    logsDates,
    displayProductionLogs,
    hourlyChartData,
    displayDailySummaries,
    setFormDate,
    setFormModelItems,
    setFormMessage,
    setSelectedProductToAdd,
    setIsAddPlanModalOpen,
    handleExportMonthlyPlan,
    handleMonthlyPlanUpload,
    monthlyPlan,
    currentYearMonth,
    handleClearMonthlyPlanRow,
    setMonthlyPlan,
    setExecutionFilterType,
    executionFilterType,
    executionFilterDay,
    setExecutionFilterDay,
    executionFilterWeek,
    setExecutionFilterWeek,
    monthlyPlanExecution,
    setEditingProductId,
    setProdFormName,
    setProdFormCode,
    setProdFormGroup,
    setProdFormFactor,
    setProdFormPrice,
    setProdFormDescription,
    setProdFormMessage,
    handleExportProducts,
    handleExcelUpload,
    excelImportError,
    excelImportSuccess,
    parsedExcelProducts,
    handleCancelExcelImport,
    handleConfirmExcelImport,
    editingProductId,
    handleEditProductClick,
    handleDeleteProduct,
    prodFormMessage,
    handleSaveProduct,
    prodFormGroup,
    prodFormCode,
    prodFormName,
    prodFormFactor,
    prodFormPrice,
    prodFormDescription,
    handleCancelProductEdit,
    setSelectedReportWeek,
    selectedReportWeek,
    handleExportWeeklyExcel,
    weeklyReportData,
    setHistoryYear,
    metrics2025,
    processedMetrics2026,
    updateHistoryMetric,
    resetManualHistoryMetric,
    setFocusedField,
    simulatedHistoryMetrics,
    yearlyCumulativeCompareData,
    selectedTargetMonth,
    setSelectedTargetMonth,
    monthlyTargets,
    updateMonthlyTarget,
    setMonthlyTargets,
    handleTriggerAiAnalysis,
    isAiLoading,
    aiError,
    aiAnalysis,
    handleExportFullBackup,
    handleExportJsonBackup,
    handleImportFullBackup,
    restoreMode,
    setRestoreMode,
    deletePlanModal,
    setDeletePlanModal,
    isAddPlanModalOpen,
    selectedProductToAdd,
    pendingPastDate,
    setPendingPastDate,
    // Supabase Cloud Sync & Storage Optimization
    isInitialLoading,
    syncStatus,
    syncMessage,
    lastCloudSyncAt,
    historicalConflicts,
    acceptHistoricalCloudRow,
    refreshFromCloud,
    isSupabaseConfigured,
    syncHistoryFromLogs,
    syncEntireSystem,
    pushAllDataToSupabase,
    storageInfo,
    handleOptimizeStorage,
    toastError,
    setToastError,
    showToastError,
    toastSuccess,
    setToastSuccess,
    showToastSuccess,
    handleCommitItemHourly,
    handleCommitItemDailyPlan,
    handleCommitWorkerDraft,
    fetchShiftLogsAndMapToMatrix,
    handleDeduplicateLogs,
  };
};
