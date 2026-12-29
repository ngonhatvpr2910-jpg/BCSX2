import { DigitalClock, deduplicateProductDefinitions, isMockupProductInfo } from "./appUtils";
import { isSameScopedProduct } from "./remainingCalc";

import { Component, lazy, Suspense, useState, type ReactNode } from 'react';

const CHUNK_RELOAD_KEY = 'sunhouse_chunk_reload_at';
const TET_THEME_KEY = 'bcsx_display_theme_v1';

function TetEmblem({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="30" fill="#861f27" stroke="#f7d783" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="25.4" fill="#9c252e" stroke="#c56840" strokeWidth=".8" />
      <path d="M23 21C17 19 14 13 17 8c1 7 5 8 9 9m15 4c6-2 9-8 6-13-1 7-5 8-9 9" stroke="#f9db9b" strokeWidth="3" strokeLinecap="round"/>
      <path d="M23.5 24c-7-5-12-3-11 1 1.1 4.3 6.4 6.3 10 5.5M40.5 24c7-5 12-3 11 1-1.1 4.3-6.4 6.3-10 5.5" fill="#f9db9b"/>
      <path d="M23 25c0-6 4-10 9-10s9 4 9 10v10c0 7-4 13-9 17-5-4-9-10-9-17V25Z" fill="#fff3d6"/>
      <path d="M29 39c2.2 1.8 3.8 1.8 6 0M32 48l-2 5h4l-2-5" stroke="#a22b36" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="27.8" cy="30" r="1.6" fill="#6d2025"/><circle cx="36.2" cy="30" r="1.6" fill="#6d2025"/>
      <path d="M9 39l2 2 2-2-2-2-2 2m42 0 2 2 2-2-2-2-2 2" fill="#f7d783"/>
    </svg>
  );
}

function TetOrnaments() {
  return <svg className="tet-ornaments" viewBox="0 0 250 116" fill="none" aria-hidden="true" focusable="false">
    <g stroke="#f7d783" strokeWidth="1.2" opacity=".7">
      <path d="M157 0v22M209 0v37M100 0v42"/>
      <path d="M141 22h32m-32 48h32M194 37h30m-30 40h30M88 42h24m-24 34h24"/>
      <path d="M157 70v15m52-8v13m-109-14v12"/>
    </g>
    <g fill="#e45243" stroke="#f6c968" strokeWidth="1.2">
      <ellipse cx="157" cy="46" rx="22" ry="24"/><ellipse cx="209" cy="57" rx="20" ry="20"/><ellipse cx="100" cy="59" rx="16" ry="17"/>
    </g>
    <g stroke="#f7d783" strokeWidth="1" opacity=".75"><path d="M157 22c-14 14-14 34 0 48m0-48c14 14 14 34 0 48m52-33c-11 12-11 28 0 40m0-40c11 12 11 28 0 40m-109-35c-10 10-10 24 0 34m0-34c10 10 10 24 0 34"/></g>
    <g fill="#f9dd9d" opacity=".8"><path d="m60 25 3 7 7 3-7 3-3 7-3-7-7-3 7-3zm177 71 2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></g>
    <path d="M20 116c30-20 62-20 92 0m30 0c30-20 62-20 102 0" stroke="#f3c461" opacity=".25" strokeWidth="2"/>
  </svg>;
}


function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Loading chunk') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module')
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 2
) {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const mod = await factory();
        try {
          sessionStorage.removeItem(CHUNK_RELOAD_KEY);
        } catch {
          // ignore storage errors
        }
        return mod;
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
    }

    if (isDynamicImportError(lastError)) {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          // Keep Suspense pending while browser reloads
          return new Promise<{ default: T }>(() => {});
        }
      } catch {
        // ignore storage errors
      }
    }

    throw lastError;
  });
}

interface TabErrorBoundaryProps {
  resetKey: string;
  children: ReactNode;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class TabErrorBoundary extends Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  declare props: TabErrorBoundaryProps;
  declare setState: (next: Partial<TabErrorBoundaryState>) => void;
  state: TabErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Lỗi tải giao diện tab.',
    };
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="my-10 mx-auto max-w-lg rounded-xl border border-rose-500/40 bg-slate-900/90 p-6 text-center space-y-4 shadow-xl">
          <div className="text-sm font-bold text-rose-400 uppercase tracking-wide">
            Không thể tải giao diện tab
          </div>
          <p className="text-xs text-slate-300 leading-relaxed break-words">
            {this.state.errorMessage}
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold cursor-pointer transition"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer transition"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const SystemDataTab = lazyWithRetry(() => import('./SystemDataTab').then((m) => ({ default: m.SystemDataTab })));
const AnalyticsTab = lazyWithRetry(() => import('./AnalyticsTab').then((m) => ({ default: m.AnalyticsTab })));
const HistoryDataTab = lazyWithRetry(() => import('./HistoryDataTab').then((m) => ({ default: m.HistoryDataTab })));
const WeeklyReportTab = lazyWithRetry(() => import('./WeeklyReportTab').then((m) => ({ default: m.WeeklyReportTab })));
const ProductsTab = lazyWithRetry(() => import('./ProductsTab').then((m) => ({ default: m.ProductsTab })));
const MonthlyPlanTab = lazyWithRetry(() => import('./MonthlyPlanTab').then((m) => ({ default: m.MonthlyPlanTab })));
const LoggingTab = lazyWithRetry(() => import('./LoggingTab').then((m) => ({ default: m.LoggingTab })));
const PersonnelTab = lazyWithRetry(() => import('./PersonnelTab').then((m) => ({ default: m.PersonnelTab })));
const ImeiTrackingTab = lazyWithRetry(() => import('./ImeiTrackingTab').then((m) => ({ default: m.ImeiTrackingTab })));
const DashboardTab = lazyWithRetry(() => import('./DashboardTab').then((m) => ({ default: m.DashboardTab })));
const AutoDailyTrackingTab = lazyWithRetry(() => import('./AutoDailyTrackingTab').then((m) => ({ default: m.AutoDailyTrackingTab })));
const ExecutiveReportTab = lazyWithRetry(() => import('./ExecutiveReportTab').then((m) => ({ default: m.ExecutiveReportTab })));
const DailyBriefingTab = lazyWithRetry(() => import('./DailyBriefingTab').then((m) => ({ default: m.DailyBriefingTab })));


/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef } from "react";
import {
  TrendingUp,
  Users,
  Award,
  Calendar,
  Layers,
  ChevronRight,
  Database,
  PlusCircle,
  Clock,
  Sparkles,
  Info,
  CheckCircle,
  RotateCcw,
  Sliders,
  Flame,
  Droplet,
  FileText,
  FileCheck,
  Building,
  ArrowRight,
  Calculator,
  FileSpreadsheet,
  Trash2,
  Edit,
  Pencil,
  X,
  Upload,
  Download,
  Check,
  AlertCircle,
  Zap,
  DollarSign,
  Activity,
  Lock,
  Unlock,
  History,
  ScanBarcode, Barcode, List, Search, Filter, Eye, RefreshCw, Cloud, CloudOff,
  Menu, PanelLeftClose, PanelLeftOpen, Presentation,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import {
  MonthlyMetric,
  ProductDefinition,
  ProductionLine,
  ProductionLog,
  ProductGroup,
  WeeklyAttendance,
  MonthlyScrapReport,
  WeeklyScrapReport,
  WeeklyDclreErrorRate,
  MonthlyDclreErrorRate,
  DailyReportRowGas,
  DailyReportRowAssembly,
  CombinedDailyReportRow,
} from "./types";
import {
  INDUSTRIAL_STANDARDS,
  SUNHOUSE_PRODUCTS,
  SUNHOUSE_LINES,
  HISTORICAL_2025,
  HISTORICAL_2026,
  CURRENT_STATE_SUMMARY,
  INITIAL_PRODUCTION_LOGS,
  WEEKLY_ATTENDANCE,
  MONTHLY_SCRAP_REPORT,
  WEEKLY_SCRAP_REPORT,
  WEEKLY_DCLR_ERROR_RATE,
  MONTHLY_DCLR_ERROR_RATE,
  INITIAL_GAS_DAILY_REPORTS,
  INITIAL_ASSEMBLY_DAILY_REPORTS,
} from "./data";

import { useAppLogic } from './useAppLogic';
export default function App() {
  const {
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
    isInitialLoading,
    syncStatus,
    lastCloudSyncAt,
    syncMessage,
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
    handleDeduplicateLogs
  } = useAppLogic();

  const [isTetTheme, setIsTetTheme] = useState(() => {
    try { return localStorage.getItem(TET_THEME_KEY) !== 'standard'; } catch { return true; }
  });
  const toggleTetTheme = () => {
    const next = !isTetTheme;
    setIsTetTheme(next);
    try { localStorage.setItem(TET_THEME_KEY, next ? 'tet' : 'standard'); } catch { /* display only */ }
  };

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const sidebarSections: {
    title: string;
    items: {
      id: typeof activeTab;
      domId: string;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      activeClass: string;
    }[];
  }[] = [
    {
      title: "Vận hành & Theo dõi",
      items: [
        {
          id: "dashboard",
          domId: "tab-dashboard",
          label: "Bảng Điều Hành (Dashboard)",
          icon: Database,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "logging",
          domId: "tab-logging",
          label: "Ghi Nhật Ký Ca",
          icon: PlusCircle,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "auto-daily-tracking",
          domId: "tab-auto-daily-tracking",
          label: "Bảng NSLĐ & Công Tự Động",
          icon: FileSpreadsheet,
          activeClass: "bg-purple-600 text-white shadow-lg shadow-purple-950/40 border-purple-400/60",
        },
        {
          id: "executive-summary-report",
          domId: "tab-executive-summary-report",
          label: "Báo Cáo Tổng Hợp (6 Sheet)",
          icon: Presentation,
          activeClass: "bg-teal-600 text-white shadow-lg shadow-teal-950/40 border-teal-400/60",
        },
        {
          id: "daily-briefing",
          domId: "tab-daily-briefing",
          label: "Báo Cáo Giao Ban Ngày",
          icon: FileCheck,
          activeClass: "bg-blue-700 text-white shadow-lg shadow-blue-950/40 border-blue-400/60",
        },
        {
          id: "imei-tracking",
          domId: "tab-imei-tracking",
          label: "Theo Dõi IMEI",
          icon: Barcode,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
      ],
    },
    {
      title: "Kế hoạch & Nhân sự",
      items: [
        {
          id: "products",
          domId: "tab-products",
          label: "Cấu Hình Sản Phẩm",
          icon: Sliders,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "monthly-plan",
          domId: "tab-monthly-plan",
          label: "KHSX Tháng",
          icon: Calendar,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "weekly-report",
          domId: "tab-weekly-report",
          label: "Báo cáo Tuần",
          icon: FileText,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "personnel",
          domId: "tab-personnel",
          label: "Nhân sự & QR",
          icon: Users,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
      ],
    },
    {
      title: "Mục tiêu & Hệ thống",
      items: [
        {
          id: "history-data",
          domId: "tab-history",
          label: "Mục tiêu sản xuất năm 2026",
          icon: History,
          activeClass: "bg-rose-600 text-white shadow-lg shadow-rose-950/40 border-rose-400/60",
        },
        {
          id: "system-data",
          domId: "tab-system",
          label: "Dữ liệu hệ thống",
          icon: RefreshCw,
          activeClass: "bg-amber-600 text-white shadow-lg shadow-amber-950/40 border-amber-400/60",
        },
      ],
    },
  ];

  const handleSelectTab = (tabId: typeof activeTab) => {
    setActiveTab(tabId);
    setIsMobileSidebarOpen(false);
  };

  return (
    <div className={`min-h-screen bg-slate-50 text-slate-900 font-sans selection:bg-rose-500/10 selection:text-rose-900 light-theme flex ${isTetTheme ? "tet-mode" : ""}`}>
      {/* LEFT VERTICAL SIDEBAR (DESKTOP) */}
      <aside
        className={`app-sidebar hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-slate-950 text-slate-200 border-r border-slate-800 z-40 transition-all duration-200 ${
          isSidebarCollapsed ? "w-[74px]" : "w-64"
        }`}
      >
        {/* Sidebar Top Brand & Collapse Toggle */}
        <div className="app-brand flex items-center justify-between gap-2 px-3 py-3.5 border-b border-slate-800/80 min-h-[60px]">
          {!isSidebarCollapsed && (
            <div className="app-brand-inner min-w-0 flex items-center gap-2">
              {isTetTheme && <TetEmblem className="tet-brand-emblem shrink-0" />}
              <div className="min-w-0">
                <div className="sidebar-brand-title text-xs font-black tracking-wider text-white uppercase truncate">SUNHOUSE MES</div>
                <div className="sidebar-brand-sub text-[10px] font-semibold text-rose-400 truncate mt-0.5">Phân xưởng Lắp ráp NMBD</div>
                {isTetTheme && <div className="tet-brand-caption">ĐINH MÙI 2027</div>}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed((prev) => !prev)}
            title={isSidebarCollapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
            className={`p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition cursor-pointer shrink-0 ${
              isSidebarCollapsed ? "mx-auto" : ""
            }`}
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Vertical Navigation Tabs */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4 scrollbar-thin scrollbar-thumb-slate-800">
          {sidebarSections.map((section, sIdx) => (
            <div key={section.title} className={sIdx > 0 ? "pt-2 border-t border-slate-800/70" : ""}>
              {!isSidebarCollapsed && (
                <div className="sidebar-section-label px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {section.title}
                </div>
              )}
              <div className="space-y-1">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      id={item.domId}
                      type="button"
                      data-active={isActive ? "true" : "false"}
                      onClick={() => handleSelectTab(item.id)}
                      title={isSidebarCollapsed ? item.label : undefined}
                      className={`w-full rounded-lg transition-all duration-150 flex items-center border cursor-pointer ${
                        isSidebarCollapsed ? "justify-center px-2 py-2.5" : "px-3 py-2.5 gap-2.5 text-left"
                      } ${
                        isActive
                          ? `${item.activeClass} font-bold`
                          : "text-slate-300 hover:text-white hover:bg-slate-900 border-transparent font-semibold"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!isSidebarCollapsed && (
                        <span className="sidebar-label text-[13px] leading-snug">{item.label}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Sidebar Bottom Real-Time Date & Clock */}
        <div className="border-t border-slate-800/80 p-3">
          {!isSidebarCollapsed ? (
            <div className="sidebar-clock-box bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 font-mono flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span className="font-bold tabular-nums">
                  {(() => {
                    const d = new Date();
                    const day = String(d.getDate()).padStart(2, '0');
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const year = d.getFullYear();
                    return `${day}/${month}/${year}`;
                  })()}
                </span>
              </div>
              <DigitalClock />
            </div>
          ) : (
            <div className="flex justify-center" title="Thời gian thực">
              <Clock className="w-4 h-4 text-rose-400" />
            </div>
          )}
        </div>
      </aside>

      {/* MOBILE / TABLET SLIDE-OVER SIDEBAR */}
      <AnimatePresence>
        {isMobileSidebarOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileSidebarOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ duration: 0.2 }}
              className="app-sidebar relative w-72 max-w-[85vw] h-full bg-slate-950 text-slate-200 border-r border-slate-800 flex flex-col z-10 shadow-2xl"
            >
              <div className="app-brand flex items-center justify-between px-4 py-3.5 border-b border-slate-800">
                <div className="app-brand-inner flex items-center gap-2">
                  {isTetTheme && <TetEmblem className="tet-brand-emblem shrink-0" />}
                  <div>
                  <div className="sidebar-brand-title text-xs font-black tracking-wider text-white uppercase">
                    SUNHOUSE MES
                  </div>
                  <div className="sidebar-brand-sub text-[10px] font-semibold text-rose-400 mt-0.5">
                    Phân xưởng Lắp ráp NMBD
                  </div>
                  {isTetTheme && <div className="tet-brand-caption">ĐINH MÙI 2027</div>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(false)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
                {sidebarSections.map((section, sIdx) => (
                  <div key={section.title} className={sIdx > 0 ? "pt-2 border-t border-slate-800/70" : ""}>
                    <div className="sidebar-section-label px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {section.title}
                    </div>
                    <div className="space-y-1">
                      {section.items.map((item) => {
                        const Icon = item.icon;
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-active={isActive ? "true" : "false"}
                            onClick={() => handleSelectTab(item.id)}
                            className={`w-full rounded-lg transition-all flex items-center px-3 py-2.5 gap-2.5 text-left border cursor-pointer ${
                              isActive
                                ? `${item.activeClass} font-bold`
                                : "text-slate-300 hover:text-white hover:bg-slate-900 border-transparent font-semibold"
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="sidebar-label text-[13px]">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* RIGHT WORKSPACE COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* STICKY TOP BAR */}
        <header className="app-topbar sticky top-0 z-30 w-full bg-slate-950/95 backdrop-blur-md border-b border-slate-800 shadow-lg">
          <div className="w-full max-w-[1800px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            {/* Left: Mobile Sidebar Toggle + Page Title */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                aria-label="Mở menu điều hướng"
                className="lg:hidden p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-sm md:text-lg font-black tracking-wide text-white uppercase truncate">
                  BÁO CÁO SẢN XUẤT PHÂN XƯỞNG LẮP RÁP NMBD
                </h1>
                {isTetTheme && <div className="tet-top-caption">TẾT ĐINH MÙI 2027 <span>·</span> NHÀ MÁY BÌNH DƯƠNG</div>}
              </div>
            </div>

            {/* Right: Interactive Filters (Division + Year + Month) + Cloud Sync */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Division Selection (DCRO / DCBG) */}
              <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-1">
                <span className="text-[11px] text-slate-400 font-bold uppercase pl-2 hidden xl:inline">Bộ phận:</span>
                <button
                  id="filter-all"
                  onClick={() => setFilterDivision("ALL")}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    filterDivision === "ALL" ? "bg-rose-600 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  Tất cả
                </button>
                <button
                  id="filter-mln"
                  onClick={() => setFilterDivision("MLN")}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    filterDivision === "MLN" ? "bg-rose-600 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Droplet className="w-3.5 h-3.5 text-cyan-400" /> DCRO
                </button>
                <button
                  id="filter-rma"
                  onClick={() => setFilterDivision("RMA")}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    filterDivision === "RMA" ? "bg-rose-600 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  <History className="w-3.5 h-3.5 text-amber-400" /> DCRMA
                </button>
                <button
                  id="filter-bg"
                  onClick={() => setFilterDivision("BG")}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    filterDivision === "BG" ? "bg-rose-600 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 text-orange-500" /> DCBG
                </button>
              </div>

              {/* Year Selection (2025 / 2026) */}
              <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-1">
                <button
                  id="year-2025"
                  onClick={() => setSelectedYear(2025)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    selectedYear === 2025 ? "bg-slate-700 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  2025
                </button>
                <button
                  id="year-2026"
                  onClick={() => setSelectedYear(2026)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    selectedYear === 2026 ? "bg-slate-700 text-white font-bold" : "text-slate-400 hover:text-white"
                  }`}
                >
                  2026
                </button>
              </div>

              {/* Month Selection */}
              <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-1">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  aria-label="Chọn tháng"
                  className="bg-transparent text-white text-xs font-semibold px-2 py-1 outline-none cursor-pointer"
                >
                  {Array.from({ length: 12 }).map((_, i) => (
                    <option key={i + 1} value={i + 1} className="bg-slate-900 text-white">
                      Tháng {i + 1}
                    </option>
                  ))}
                </select>
              </div>

              <button id="display-theme-toggle" type="button" onClick={toggleTetTheme}
                aria-label={isTetTheme ? "Tắt giao diện Tết" : "Bật giao diện Tết"}
                aria-pressed={isTetTheme} title={isTetTheme ? "Chuyển về giao diện chuẩn" : "Bật giao diện Tết Đinh Mùi 2027"}
                className="tet-toggle inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap">
                <span aria-hidden="true" className="tet-toggle-dot" />{isTetTheme ? 'Tết 2027' : 'Giao diện Tết'}
              </button>

              {/* Supabase Cloud Database Status */}
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-all select-none ${
                  syncStatus === 'synced'
                    ? 'bg-emerald-950/70 border-emerald-700/60 text-emerald-300'
                    : syncStatus === 'syncing'
                    ? 'bg-sky-950/70 border-sky-700/60 text-sky-300'
                    : syncStatus === 'error'
                    ? 'bg-rose-950/70 border-rose-700/60 text-rose-300'
                    : 'bg-amber-950/60 border-amber-800/60 text-amber-300'
                }`}
                title={lastCloudSyncAt ? syncMessage + ' · Tải toàn bộ thành công lúc ' + new Date(lastCloudSyncAt).toLocaleTimeString('vi-VN', {hour12:false}) : syncMessage}
              >
                {syncStatus === 'synced' ? (
                  <Cloud className="w-3.5 h-3.5 text-emerald-400" />
                ) : syncStatus === 'syncing' ? (
                  <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                ) : syncStatus === 'error' ? (
                  <CloudOff className="w-3.5 h-3.5 text-rose-400" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span className="font-semibold text-[11px] hidden xl:inline whitespace-nowrap">
                  {syncStatus === 'synced'
                    ? 'Supabase Cloud' + (lastCloudSyncAt ? ' · ' + new Date(lastCloudSyncAt).toLocaleTimeString('vi-VN', {hour12:false}) : '')
                    : syncStatus === 'syncing'
                    ? 'Đang đồng bộ...'
                    : syncStatus === 'error'
                    ? 'Lỗi Cloud'
                    : 'Local Cache'}
                </span>
                <button
                  type="button"
                  onClick={() => refreshFromCloud()}
                  title="Bấm để tải lại dữ liệu mới nhất từ Cloud"
                  className="p-0.5 hover:bg-slate-800/80 rounded transition text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          </div>

          {historicalConflicts.length > 0 && <div className="bg-rose-950 text-rose-100 border-t border-rose-600 px-4 py-2 text-sm font-bold" role="alert">
              CẦN ĐỐI CHIẾU {historicalConflicts.length} nhật ký lịch sử giữa máy và máy chủ. Đã giữ số cũ; không tự ghi đè. Xem chi tiết tại Dữ liệu hệ thống.
          </div>}
          {/* Global Cloud Sync Notification / Loading Banner */}
          {isInitialLoading && (
            <div className="bg-sky-700 text-white text-xs font-medium py-1 px-4 text-center flex items-center justify-center gap-2 border-t border-sky-600">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Đang đồng bộ dữ liệu từ Supabase Database...</span>
            </div>
          )}
        </header>

        {/* MAIN CONTENT SPACE */}
        <main className="app-workspace flex-1 w-full max-w-[1800px] mx-auto px-4 py-5">
          {isTetTheme && activeTab === "dashboard" && (
            <section className="tet-hero" aria-label="Chúc mừng năm mới Đinh Mùi 2027">
              <div className="tet-hero-content">
                <TetEmblem className="tet-hero-emblem" />
                <div>
                  <div className="tet-hero-kicker">SUNHOUSE · PHÂN XƯỞNG LẮP RÁP · NMBD</div>
                  <h2>Chúc mừng năm mới Đinh Mùi 2027</h2>
                  <p>Đồng lòng vươn cao • Kỷ luật, năng suất, chất lượng</p>
                </div>
              </div>
              <TetOrnaments />
            </section>
          )}
          <TabErrorBoundary resetKey={activeTab}>
          <Suspense fallback={<div className="py-16 text-center text-xs font-mono text-slate-400">Đang tải giao diện...</div>}>

          {/* ACTIVE TAB: DASHBOARD */}
          {activeTab === "dashboard" && (
    <DashboardTab
      setDashboardSubTab={setDashboardSubTab}
      dashboardSubTab={dashboardSubTab}
      filterDivision={filterDivision}
      selectedYear={selectedYear}
      selectedMonth={selectedMonth}
      formDate={formDate}
      totalMonthlyPlanUnits={totalMonthlyPlanUnits}
      kpis={kpis}
      isRevenueVisible={isRevenueVisible}
      setIsRevenueVisible={setIsRevenueVisible}
      setIsPasswordInputVisible={setIsPasswordInputVisible}
      isPasswordInputVisible={isPasswordInputVisible}
      setPasswordInput={setPasswordInput}
      passwordInput={passwordInput}
      setRevenuePasswordError={setRevenuePasswordError}
      revenuePasswordError={revenuePasswordError}
      displayMetrics={displayMetrics}
      setLaborViewMode={setLaborViewMode}
      laborViewMode={laborViewMode}
      nsldComparisonData={nsldComparisonData}
      setActiveTab={setActiveTab}
      productionLogs={productionLogs}
      handleEditLog={handleEditLog}
      handleDeleteLog={handleDeleteLog}
      chartMonthlyScrap={chartMonthlyScrap}
      chartWeeklyScrap={chartWeeklyScrap}
      displayMonthlyDclrError={displayMonthlyDclrError}
      chartWeeklyDclrError={chartWeeklyDclrError}
      scrapQualityMonth={scrapQualityMonth}
      setScrapQualityMonth={setScrapQualityMonth}
      displayWeeklyScrap={displayWeeklyScrap}
      updateScrapMetric={updateScrapMetric}
      displayWeeklyDclrError={displayWeeklyDclrError}
      updateDclrErrorMetric={updateDclrErrorMetric}
      setChartTimeDimension={setChartTimeDimension}
      chartTimeDimension={chartTimeDimension}
      monthlyComparisonChartData={monthlyComparisonChartData}
      yearlyChartData={yearlyChartData}
      dailyChartData={dailyChartData}
      weeklyChartData={weeklyChartData}
    />
  )}


          {/* ACTIVE TAB: LOGGING INPUT FORM */}
          
        {activeTab === "imei-tracking" && (
    <ImeiTrackingTab
      selectedDeclareDate={selectedDeclareDate}
      setSelectedDeclareDate={setSelectedDeclareDate}
      filteredDeclareProducts={filteredDeclareProducts}
      selectedDeclareProductId={selectedDeclareProductId}
      setSelectedDeclareProductId={setSelectedDeclareProductId}
      declareImeiInput={declareImeiInput}
      setDeclareImeiInput={setDeclareImeiInput}
      handleDeclareImeiSubmit={handleDeclareImeiSubmit}
      setImeiSubTab={setImeiSubTab}
      imeiSubTab={imeiSubTab}
      scannedImeis={scannedImeis}
      declaredImeis={declaredImeis}
      filteredScannedImeis={filteredScannedImeis}
      imeiFilterDate={imeiFilterDate}
      setImeiFilterDate={setImeiFilterDate}
      imeiSearchTerm={imeiSearchTerm}
      setImeiSearchTerm={setImeiSearchTerm}
      products={products}
      deleteConfirmId={deleteConfirmId}
      setScannedImeis={setScannedImeis}
      setDeleteConfirmId={setDeleteConfirmId}
      handleDeleteScannedImei={handleDeleteScannedImei}
      handleClearAllScannedImeis={handleClearAllScannedImeis}
      filteredDeclaredImeis={filteredDeclaredImeis}
      declareFilterDate={declareFilterDate}
      setDeclareFilterDate={setDeclareFilterDate}
      declareSearchTerm={declareSearchTerm}
      setDeclareSearchTerm={setDeclareSearchTerm}
      deleteDeclareConfirmImei={deleteDeclareConfirmImei}
      setDeclaredImeis={setDeclaredImeis}
      setDeleteDeclareConfirmImei={setDeleteDeclareConfirmImei}
      handleDeleteDeclaredImei={handleDeleteDeclaredImei}
      handleClearAllDeclaredImeis={handleClearAllDeclaredImeis}
      comparisonRecords={comparisonRecords}
      setCompareStatusFilter={setCompareStatusFilter}
      compareStatusFilter={compareStatusFilter}
      filteredComparisonRecords={filteredComparisonRecords}
    />
  )}

{activeTab === "logging" && (
    <LoggingTab
      syncAttendanceToForm={syncAttendanceToForm}
      formMessage={formMessage}
      handleAddLog={handleAddLog}
      formDate={formDate}
      handleDateChange={handleDateChange}
      formShift={formShift}
      handleShiftChange={handleShiftChange}
      formLineId={formLineId}
      setFormLineId={setFormLineId}
      formTechnician={formTechnician}
      setFormTechnician={setFormTechnician}
      newSlotInput={newSlotInput}
      setNewSlotInput={setNewSlotInput}
      handleAddSlot={handleAddSlot}
      scanInput={scanInput}
      setScanInput={setScanInput}
      handleScanSubmit={handleScanSubmit}
      formSlots={formSlots}
      setFormSlots={setFormSlots}
      handleDeleteSlot={handleDeleteSlot}
      formModelItems={formModelItems}
      filterDivision={filterDivision}
      products={products}
      handleUpdateItem={handleUpdateItem}
      handleUpdateItemHourly={handleUpdateItemHourly}
      getPrevDayLeftover={getPrevDayLeftover}
      getPrevDayNetBalance={getPrevDayNetBalance}
      getFormRowRemaining={getFormRowRemaining}
      handleRemoveItem={handleRemoveItem}
      handleAddNewItem={handleAddNewItem}
      handleSyncModelsFromMonthlyPlan={handleSyncModelsFromMonthlyPlan}
      monthlyPlan={monthlyPlan}
      displayTotalActualQty={displayTotalActualQty}
      displayTotalPlanQty={displayTotalPlanQty}
      displayTotalRemainingQty={displayTotalRemainingQty}
      displayTotalEqQty={displayTotalEqQty}
      formOfficialWorkersRO={formOfficialWorkersRO}
      formSeasonalWorkersRO={formSeasonalWorkersRO}
      formAggregates={formAggregates}
      formOfficialWorkersRMA={formOfficialWorkersRMA}
      formSeasonalWorkersRMA={formSeasonalWorkersRMA}
      formOfficialWorkersBG={formOfficialWorkersBG}
      formSeasonalWorkersBG={formSeasonalWorkersBG}
      handleUpdateOfficialWorkerRO={handleUpdateOfficialWorkerRO}
      formOfficialCountRO={formOfficialCountRO}
      handleUpdateSeasonalWorkerRO={handleUpdateSeasonalWorkerRO}
      formSeasonalCountRO={formSeasonalCountRO}
      formWorkersCountRO={formWorkersCountRO}
      handleUpdateOfficialWorkerRMA={handleUpdateOfficialWorkerRMA}
      formOfficialCountRMA={formOfficialCountRMA}
      handleUpdateSeasonalWorkerRMA={handleUpdateSeasonalWorkerRMA}
      formSeasonalCountRMA={formSeasonalCountRMA}
      formWorkersCountRMA={formWorkersCountRMA}
      handleUpdateOfficialWorkerBG={handleUpdateOfficialWorkerBG}
      formOfficialCountBG={formOfficialCountBG}
      handleUpdateSeasonalWorkerBG={handleUpdateSeasonalWorkerBG}
      formSeasonalCountBG={formSeasonalCountBG}
      formWorkersCountBG={formWorkersCountBG}
      formWorkersCount={formWorkersCount}
      formHourlyChartData={formHourlyChartData}
      kpis={kpis}
      productionLogs={productionLogs}
      dailySummaries={dailySummaries}
      setLoggingSubTab={setLoggingSubTab}
      loggingSubTab={loggingSubTab}
      recordsFilterDate={recordsFilterDate}
      setRecordsFilterDate={setRecordsFilterDate}
      logsDates={logsDates}
      setFilterDivision={setFilterDivision}
      displayProductionLogs={displayProductionLogs}
      handleEditLog={handleEditLog}
      handleDeleteLog={handleDeleteLog}
      hourlyChartData={hourlyChartData}
      displayDailySummaries={displayDailySummaries}
      setFormDate={setFormDate}
      setFormModelItems={setFormModelItems}
      setFormMessage={setFormMessage}
      toastError={toastError}
      setToastError={setToastError}
      toastSuccess={toastSuccess}
      setToastSuccess={setToastSuccess}
      handleCommitItemHourly={handleCommitItemHourly}
      handleCommitItemDailyPlan={handleCommitItemDailyPlan}
      handleCommitWorkerDraft={handleCommitWorkerDraft}
      handleDeduplicateLogs={handleDeduplicateLogs}
    />
  )}

        {activeTab === "auto-daily-tracking" && (
          <AutoDailyTrackingTab
            productionLogs={productionLogs}
            monthlyPlan={monthlyPlan}
            products={products}
            workers={workers}
            attendanceLogs={attendanceLogs}
            filterDivision={filterDivision}
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            setSelectedYear={setSelectedYear}
            setSelectedMonth={setSelectedMonth}
            formDate={formDate}
            formShift={formShift}
            formSlots={formSlots}
            formModelItems={formModelItems}
            formOfficialWorkersRO={formOfficialWorkersRO}
            formSeasonalWorkersRO={formSeasonalWorkersRO}
            formOfficialWorkersBG={formOfficialWorkersBG}
            formSeasonalWorkersBG={formSeasonalWorkersBG}
            formOfficialWorkersRMA={formOfficialWorkersRMA}
            formSeasonalWorkersRMA={formSeasonalWorkersRMA}
            formOfficialCountRO={formOfficialCountRO}
            formSeasonalCountRO={formSeasonalCountRO}
            formOfficialCountBG={formOfficialCountBG}
            formSeasonalCountBG={formSeasonalCountBG}
            formOfficialCountRMA={formOfficialCountRMA}
            formSeasonalCountRMA={formSeasonalCountRMA}
            formAggregates={formAggregates}
            setFormDate={setFormDate}
            setActiveTab={setActiveTab}
            showToastSuccess={showToastSuccess}
          />
        )}

        {activeTab === "executive-summary-report" && (
          <ExecutiveReportTab
            productionLogs={productionLogs}
            monthlyPlan={monthlyPlan}
            products={products}
            workers={workers}
            attendanceLogs={attendanceLogs}
            processedMetrics2026={processedMetrics2026}
            metrics2025={metrics2025}
            chartMonthlyScrap={chartMonthlyScrap}
            chartWeeklyScrap={chartWeeklyScrap}
            displayMonthlyDclrError={displayMonthlyDclrError}
            chartWeeklyDclrError={chartWeeklyDclrError}
            filterDivision={filterDivision}
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            setSelectedYear={setSelectedYear}
            setSelectedMonth={setSelectedMonth}
            selectedReportWeek={selectedReportWeek}
            setSelectedReportWeek={setSelectedReportWeek}
            formDate={formDate}
            formShift={formShift}
            formSlots={formSlots}
            formModelItems={formModelItems}
            formOfficialWorkersRO={formOfficialWorkersRO}
            formSeasonalWorkersRO={formSeasonalWorkersRO}
            formOfficialWorkersBG={formOfficialWorkersBG}
            formSeasonalWorkersBG={formSeasonalWorkersBG}
            formOfficialWorkersRMA={formOfficialWorkersRMA}
            formSeasonalWorkersRMA={formSeasonalWorkersRMA}
            formOfficialCountRO={formOfficialCountRO}
            formSeasonalCountRO={formSeasonalCountRO}
            formOfficialCountBG={formOfficialCountBG}
            formSeasonalCountBG={formSeasonalCountBG}
            formOfficialCountRMA={formOfficialCountRMA}
            formSeasonalCountRMA={formSeasonalCountRMA}
            formAggregates={formAggregates}
            showToastSuccess={showToastSuccess}
            showToastError={showToastError}
          />
        )}

        {activeTab === "daily-briefing" && (
          <DailyBriefingTab
            productionLogs={productionLogs}
            monthlyPlan={monthlyPlan}
            products={products}
            workers={workers}
            attendanceLogs={attendanceLogs}
            monthlyTargets={monthlyTargets}
            filterDivision={filterDivision}
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            selectedReportWeek={selectedReportWeek}
            formDate={formDate}
            formShift={formShift}
            formSlots={formSlots}
            formModelItems={formModelItems}
            formOfficialWorkersRO={formOfficialWorkersRO}
            formOfficialWorkersBG={formOfficialWorkersBG}
            formOfficialWorkersRMA={formOfficialWorkersRMA}
            formOfficialCountRO={formOfficialCountRO}
            formSeasonalCountRO={formSeasonalCountRO}
            formOfficialCountBG={formOfficialCountBG}
            formSeasonalCountBG={formSeasonalCountBG}
            formOfficialCountRMA={formOfficialCountRMA}
            formSeasonalCountRMA={formSeasonalCountRMA}
            formAggregates={formAggregates}
            showToastSuccess={showToastSuccess}
          />
        )}


          {/* ACTIVE TAB: MONTHLY PLAN */}
          {activeTab === "monthly-plan" && (
    <MonthlyPlanTab
      setSelectedProductToAdd={setSelectedProductToAdd}
      setIsAddPlanModalOpen={setIsAddPlanModalOpen}
      handleExportMonthlyPlan={handleExportMonthlyPlan}
      handleMonthlyPlanUpload={handleMonthlyPlanUpload}
      products={products}
      monthlyPlan={monthlyPlan}
      currentYearMonth={currentYearMonth}
      filterDivision={filterDivision}
      handleClearMonthlyPlanRow={handleClearMonthlyPlanRow}
      setMonthlyPlan={setMonthlyPlan}
      formDate={formDate}
      setExecutionFilterType={setExecutionFilterType}
      executionFilterType={executionFilterType}
      executionFilterDay={executionFilterDay}
      setExecutionFilterDay={setExecutionFilterDay}
      executionFilterWeek={executionFilterWeek}
      setExecutionFilterWeek={setExecutionFilterWeek}
      monthlyPlanExecution={monthlyPlanExecution}
    />
  )}

          {/* ACTIVE TAB: PRODUCT CONFIGURATION */}
          {activeTab === "products" && (
    <ProductsTab
      setEditingProductId={setEditingProductId}
      setProdFormName={setProdFormName}
      setProdFormCode={setProdFormCode}
      setProdFormGroup={setProdFormGroup}
      setProdFormFactor={setProdFormFactor}
      setProdFormPrice={setProdFormPrice}
      setProdFormDescription={setProdFormDescription}
      setProdFormMessage={setProdFormMessage}
      handleExportProducts={handleExportProducts}
      handleExcelUpload={handleExcelUpload}
      excelImportError={excelImportError}
      excelImportSuccess={excelImportSuccess}
      parsedExcelProducts={parsedExcelProducts}
      handleCancelExcelImport={handleCancelExcelImport}
      handleConfirmExcelImport={handleConfirmExcelImport}
      products={products}
      editingProductId={editingProductId}
      handleEditProductClick={handleEditProductClick}
      handleDeleteProduct={handleDeleteProduct}
      prodFormMessage={prodFormMessage}
      handleSaveProduct={handleSaveProduct}
      prodFormGroup={prodFormGroup}
      prodFormCode={prodFormCode}
      prodFormName={prodFormName}
      prodFormFactor={prodFormFactor}
      prodFormPrice={prodFormPrice}
      prodFormDescription={prodFormDescription}
      handleCancelProductEdit={handleCancelProductEdit}
    />
  )}


          {/* ACTIVE TAB: HISTORY DATA */}
          {activeTab === "weekly-report" && (
    <WeeklyReportTab
      syncStatus={syncStatus}
      setSelectedReportWeek={setSelectedReportWeek}
      selectedReportWeek={selectedReportWeek}
      selectedYear={selectedYear}
      handleExportWeeklyExcel={handleExportWeeklyExcel}
      weeklyReportData={weeklyReportData}
      filterDivision={filterDivision}
    />
  )}

          {activeTab === "history-data" && (
            <HistoryDataTab
              setHistoryYear={setHistoryYear}
              historyYear={historyYear}
              metrics2025={metrics2025}
              processedMetrics2026={processedMetrics2026}
              updateHistoryMetric={updateHistoryMetric}
              resetManualHistoryMetric={resetManualHistoryMetric}
              setFocusedField={setFocusedField}
              simulatedHistoryMetrics={simulatedHistoryMetrics}
              selectedYear={selectedYear}
              yearlyCumulativeCompareData={yearlyCumulativeCompareData}
              selectedTargetMonth={selectedTargetMonth}
              setSelectedTargetMonth={setSelectedTargetMonth}
              monthlyTargets={monthlyTargets}
              updateMonthlyTarget={updateMonthlyTarget}
              setMonthlyTargets={setMonthlyTargets}
              productionLogs={productionLogs}
              syncHistoryFromLogs={syncHistoryFromLogs}
            />
          )}

          {activeTab === "personnel" && (
            <PersonnelTab 
              workers={workers}
              setWorkers={setWorkers}
              fetchWorkers={fetchWorkers}
              attendanceLogs={attendanceLogs}
              setAttendanceLogs={setAttendanceLogs}
            />
          )}

          {/* ACTIVE TAB: AI ADVISOR */}
          {activeTab === "analytics" && (
    <AnalyticsTab
      handleTriggerAiAnalysis={handleTriggerAiAnalysis}
      isAiLoading={isAiLoading}
      aiError={aiError}
      aiAnalysis={aiAnalysis}
    />
  )}

          {activeTab === "system-data" && (
            <SystemDataTab
              handleExportFullBackup={handleExportFullBackup}
              handleExportJsonBackup={handleExportJsonBackup}
              handleImportFullBackup={handleImportFullBackup}
              restoreMode={restoreMode}
              setRestoreMode={setRestoreMode}
              syncEntireSystem={handleDeepSync}
              pushAllDataToSupabase={pushAllDataToSupabase}
              syncStatus={syncStatus}
              syncMessage={syncMessage}
              historicalConflicts={historicalConflicts}
              acceptHistoricalCloudRow={acceptHistoricalCloudRow}
              isSupabaseConfigured={isSupabaseConfigured}
              refreshFromCloud={refreshFromCloud}
              productionLogs={productionLogs}
              products={products}
              monthlyPlan={monthlyPlan}
              workers={workers}
              attendanceLogs={attendanceLogs}
              declaredImeis={declaredImeis}
              scannedImeis={scannedImeis}
              storageInfo={storageInfo}
              handleOptimizeStorage={handleOptimizeStorage}
            />
          )}

          </Suspense>
          </TabErrorBoundary>
      </main>

      {/* MODAL LỰA CHỌN XÓA KHSX THÁNG (2 PHƯƠNG ÁN) */}
      <AnimatePresence>
        {deletePlanModal && deletePlanModal.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm" id="delete-plan-modal-container">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl"
              id="delete-plan-modal"
            >
              <div className="p-5 border-b border-slate-800 flex justify-between items-center">
                <h3 className="font-bold text-slate-100 flex items-center gap-2 text-sm uppercase tracking-wider font-sans">
                  <Trash2 className="w-4 h-4 text-rose-500" />
                  Xử lý Kế hoạch sản xuất tháng
                </h3>
                <button
                  onClick={() => setDeletePlanModal(null)}
                  className="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded transition"
                  id="btn-close-delete-modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Lựa chọn phương án xử lý cho mã hàng <strong className="text-rose-400 font-mono bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">{deletePlanModal.code}</strong>:
                </p>

                <div className="space-y-3 pt-1">
                  {/* Option 1: Xóa luôn KHSX tháng (loại bỏ khỏi bảng) */}
                  <button
                    onClick={() => {
                      const { prodId, code } = deletePlanModal;
                      setMonthlyPlan((prev) => {
                        const next = { ...prev };
                        if (next[currentYearMonth]) {
                          next[currentYearMonth] = { ...next[currentYearMonth] };
                          delete next[currentYearMonth][prodId];
                        }
                        return next;
                      });
                      setFormMessage(`❌ Đã loại bỏ mã hàng ${code} khỏi bảng Kế hoạch tháng.`);
                      setTimeout(() => setFormMessage(""), 2000);
                      setDeletePlanModal(null);
                    }}
                    className="w-full text-left p-3 bg-rose-950/30 hover:bg-rose-950/60 border border-rose-900/50 hover:border-rose-800 rounded-lg transition group flex flex-col gap-1 cursor-pointer"
                    id="btn-option-delete-all"
                  >
                    <span className="font-bold text-rose-400 group-hover:text-rose-300 text-xs flex items-center gap-1.5">
                      Phương án 1: Xóa mã hàng khỏi bảng Kế hoạch tháng
                    </span>
                    <span className="text-[10px] text-rose-400/70 leading-normal font-sans">
                      Mã hàng sẽ bị loại bỏ khỏi bảng Kế hoạch tháng này (vẫn giữ lại trong danh mục cấu hình sản phẩm).
                    </span>
                  </button>

                  {/* Option 2: Chỉ xóa toàn bộ kế hoạch ngày (giữ lại dòng trong bảng) */}
                  <button
                    onClick={() => {
                      const { prodId, code } = deletePlanModal;
                      setMonthlyPlan((prev) => {
                        const next = { ...prev };
                        if (!next[currentYearMonth]) {
                          next[currentYearMonth] = {};
                        } else {
                          next[currentYearMonth] = { ...next[currentYearMonth] };
                        }
                        next[currentYearMonth][prodId] = {};
                        return next;
                      });
                      setFormMessage(`✅ Đã xóa trắng toàn bộ kế hoạch ngày của mã hàng ${code}`);
                      setTimeout(() => setFormMessage(""), 2000);
                      setDeletePlanModal(null);
                    }}
                    className="w-full text-left p-3 bg-slate-800/60 hover:bg-slate-800 border border-slate-700 rounded-lg transition group flex flex-col gap-1 cursor-pointer"
                    id="btn-option-clear-days"
                  >
                    <span className="font-bold text-slate-200 group-hover:text-white text-xs flex items-center gap-1.5">
                      Phương án 2: Chỉ xóa toàn bộ kế hoạch ngày
                    </span>
                    <span className="text-[10px] text-slate-400 leading-normal font-sans">
                      Giữ lại mã hàng trong danh sách, chỉ xóa trắng toàn bộ sản lượng kế hoạch của các ngày.
                    </span>
                  </button>
                </div>
              </div>

              <div className="p-4 bg-slate-950/40 border-t border-slate-800/60 flex justify-end gap-2">
                <button
                  onClick={() => setDeletePlanModal(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-bold rounded text-xs transition cursor-pointer"
                  id="btn-cancel-delete-modal"
                >
                  Hủy thao tác
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL THÊM KẾ HOẠCH SẢN XUẤT THÁNG TỪ CẤU HÌNH SẢN PHẨM */}
      <AnimatePresence>
        {isAddPlanModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm" id="add-plan-modal-container">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl"
              id="add-plan-modal"
            >
              <div className="p-5 border-b border-slate-800 flex justify-between items-center">
                <h3 className="font-bold text-slate-100 flex items-center gap-2 text-sm uppercase tracking-wider font-sans">
                  <PlusCircle className="w-4 h-4 text-emerald-500" />
                  Thêm mã hàng vào Kế hoạch tháng
                </h3>
                <button
                  onClick={() => setIsAddPlanModalOpen(false)}
                  className="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded transition"
                  id="btn-close-add-modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed font-sans">
                  Chọn sản phẩm từ danh mục cấu hình để đưa vào bảng lập kế hoạch sản xuất tháng:
                </p>

                {(() => {
                  const dedupedProducts = deduplicateProductDefinitions(products);
                  const planKeys = Object.keys(monthlyPlan[currentYearMonth] || {});
                  const unplanned = dedupedProducts.filter(p => {
                    if (filterDivision !== "ALL" && p.group !== filterDivision) return false;
                    if (monthlyPlan[currentYearMonth]?.[p.id] !== undefined) return false;
                    const alreadyPresent = planKeys.some(k => isSameScopedProduct(k, { productId: p.id, productCode: p.code, productName: p.name, productGroup: p.group }, products));
                    return !alreadyPresent;
                  });

                  if (unplanned.length === 0) {
                    return (
                      <div className="p-4 bg-slate-950/50 border border-slate-800 rounded-lg text-center">
                        <p className="text-xs text-amber-400 font-sans">
                          🎉 Tất cả sản phẩm trong cấu hình đều đã có mặt trong Kế hoạch tháng!
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block font-bold">Chọn sản phẩm</label>
                        <select
                          value={selectedProductToAdd}
                          onChange={(e) => setSelectedProductToAdd(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 font-sans cursor-pointer"
                          id="select-product-to-add"
                        >
                          <option value="">-- Chọn một mã hàng --</option>
                          {unplanned.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.code} - {p.name}{isMockupProductInfo(p.name, p.code) ? " [Mô hình]" : ""} ({p.group} · HS {Number(p.factor || 1).toFixed(2)})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2 pt-2">
                        <button
                          onClick={() => {
                            if (unplanned.length === 0) return;
                            if (window.confirm(`Thêm nhanh toàn bộ ${unplanned.length} mã hàng chưa lập kế hoạch vào bảng KHSX tháng?`)) {
                              setMonthlyPlan(prev => {
                                const next = { ...prev };
                                if (!next[currentYearMonth]) next[currentYearMonth] = {};
                                unplanned.forEach(p => {
                                  next[currentYearMonth][p.id] = {};
                                });
                                return next;
                              });
                              setFormMessage(`✅ Đã thêm tất cả mã hàng vào Kế hoạch tháng!`);
                              setTimeout(() => setFormMessage(""), 2000);
                              setIsAddPlanModalOpen(false);
                            }
                          }}
                          className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 hover:border-slate-600 rounded text-xs font-semibold transition cursor-pointer text-center font-sans"
                          id="btn-add-all-unplanned"
                        >
                          Thêm nhanh tất cả ({unplanned.length})
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="p-4 bg-slate-950/40 border-t border-slate-800/60 flex justify-end gap-2">
                <button
                  onClick={() => setIsAddPlanModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-bold rounded text-xs transition cursor-pointer font-sans"
                  id="btn-cancel-add-modal"
                >
                  Đóng
                </button>
                <button
                  onClick={() => {
                    if (!selectedProductToAdd) return;
                    setMonthlyPlan(prev => {
                      const next = { ...prev };
                      if (!next[currentYearMonth]) next[currentYearMonth] = {};
                      // Chỉ ghép nếu trùng chính xác sản phẩm VÀ cùng loại (không gộp mô hình vào thành phẩm)
                      const selectedProd = products.find(item => item.id === selectedProductToAdd);
                      const selectedEntity = selectedProd
                        ? { productId: selectedProd.id, productCode: selectedProd.code, productName: selectedProd.name, productGroup: selectedProd.group }
                        : { productId: selectedProductToAdd };
                      const existingMatchKey = Object.keys(next[currentYearMonth]).find(k => isSameScopedProduct(k, selectedEntity, products));
                      const targetKey = existingMatchKey || selectedProductToAdd;
                      if (!next[currentYearMonth][targetKey]) {
                        next[currentYearMonth][targetKey] = {};
                      }
                      return next;
                    });
                    const p = products.find(item => item.id === selectedProductToAdd);
                    setFormMessage(`✅ Đã thêm mã hàng ${p?.code || ""} vào Kế hoạch tháng!`);
                    setTimeout(() => setFormMessage(""), 2000);
                    setIsAddPlanModalOpen(false);
                    setSelectedProductToAdd("");
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded text-xs transition cursor-pointer font-sans"
                  disabled={!selectedProductToAdd}
                  id="btn-confirm-add-plan"
                >
                  Thêm vào Kế Hoạch
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>



      {/* FOOTER */}
      <footer className="border-t border-slate-800 bg-slate-950 py-8 text-xs text-slate-500 mt-12">
        <div className="w-full max-w-[1800px] mx-auto px-4 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <span className="font-bold text-white tracking-wider">SUNHOUSE GROUP MES</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              Giải pháp tích hợp điều hành, số hóa bảng ghi và đánh giá năng suất lao động lũy kế của dây chuyền lắp ráp (DCLR) ngành Máy lọc nước RO & Bếp Gas gia dụng.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-slate-300 block uppercase font-mono text-[10px]">Quy ước kpi & IE tiêu chuẩn</span>
            <ul className="space-y-1 text-[11px]">
              <li>• Chu kỳ tiêu chuẩn: 9.03 sản phẩm quy đổi tính trên một người / ngày công.</li>
              <li>• KPI mục tiêu tối ưu hóa lao động: Năm đạt 110%. Tháng 7-12: DCRO 125%, DCBG 100%, Tổng Phân xưởng 121%.</li>
              <li>• Địa điểm: Nhà máy SUNHOUSE Bình Dương (DCLR NMBD).</li>
            </ul>
          </div>

          <div className="space-y-1.5 md:text-right">
            <span className="font-semibold text-slate-300 block uppercase font-mono text-[10px]">Thông báo hệ thống</span>
            <p className="text-[11px] leading-normal">
              Đồng bộ tự động theo thời gian hệ thống: <strong className="text-slate-300 font-mono">{formDate.split("-").reverse().join("/")}</strong>. <br />
              Đăng nhập bởi KSV trưởng: <strong className="text-rose-400 font-mono">nhatnm@sunhouse.com.vn</strong>. <br />
              Tất cả quyền dữ liệu được bảo vệ nghiêm ngặt.
            </p>
          </div>
        </div>
      </footer>
      </div>

      {/* Global Toast Thông báo Thành Công Supabase */}
      {toastSuccess && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-emerald-950/95 border border-emerald-500 text-emerald-100 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md max-w-md animate-in fade-in slide-in-from-bottom-5 duration-200">
          <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />
          <div className="flex-1 text-xs">
            <p className="font-bold text-emerald-200">Đã lưu lên Supabase (Enter)</p>
            <p className="font-mono text-emerald-300 mt-0.5 break-all">{toastSuccess}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastSuccess(null)}
            className="p-1 hover:bg-emerald-900 rounded text-emerald-300 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Toast Thông báo Lỗi Supabase */}
      {toastError && (
        <div className="fixed bottom-20 right-6 z-50 flex items-center gap-3 bg-rose-950/95 border border-rose-600 text-rose-100 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md max-w-md animate-in fade-in slide-in-from-bottom-5 duration-200">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <div className="flex-1 text-xs">
            <p className="font-bold text-rose-200">Lỗi đồng bộ Supabase</p>
            <p className="font-mono text-rose-300 mt-0.5 break-all">{toastError}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastError(null)}
            className="p-1 hover:bg-rose-900 rounded text-rose-300 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );

}
