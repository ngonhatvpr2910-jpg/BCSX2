import { YAXIS_DOMAIN, getProductModelCode, getWeeksInMonth, getYearWeeks, getStandardYearWeeks, isSameProduct, getCanonicalProductKey, deduplicateFormModelItems, deduplicateProductDefinitions, EXCEL_STANDARD_SLOTS, getModelSlotActual, calculateModelTotalActual, canonicalizeHourlyActuals, deduplicateAndSortSlots } from "./appUtils";
import * as XLSX from "xlsx";
import { SUNHOUSE_LINES, INDUSTRIAL_STANDARDS, SUNHOUSE_PRODUCTS } from "./data";
import React, { useMemo, useState } from 'react';
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ComposedChart, ReferenceLine, LabelList
} from 'recharts';
import {
  TrendingUp, Users, Award, Calendar, Layers, ChevronRight, Database, PlusCircle, Clock, Sparkles, Info, CheckCircle, RotateCcw, Sliders, Flame, Droplet, FileText, FileCheck, Building, ArrowRight, Calculator, FileSpreadsheet, Trash2, Edit, Pencil, X, Upload, Download, Check, AlertCircle, Zap, DollarSign, Activity, Lock, Unlock, History, ScanBarcode, Barcode, List, Search, Filter, Eye, RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
// Types might be needed, let's just use any for now or import from types
import { ProductGroup, MonthlyMetric } from './types';

export const LoggingTab = ({
  syncAttendanceToForm,
  formMessage,
  handleAddLog,
  formDate,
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
  filterDivision,
  products,
  handleUpdateItem,
  handleUpdateItemHourly,
  getPrevDayLeftover,
  getPrevDayNetBalance,
  handleRemoveItem,
  handleAddNewItem,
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
  kpis,
  productionLogs,
  dailySummaries,
  setLoggingSubTab,
  loggingSubTab,
  recordsFilterDate,
  setRecordsFilterDate,
  logsDates,
  setFilterDivision,
  displayProductionLogs,
  handleEditLog,
  handleDeleteLog,
  hourlyChartData,
  displayDailySummaries,
  setFormDate,
  setFormModelItems,
  setFormMessage,
  toastError,
  setToastError,
  toastSuccess,
  setToastSuccess,
  handleCommitItemHourly,
  handleCommitItemDailyPlan,
  handleCommitWorkerDraft,
  handleDeduplicateLogs,
  handleSyncModelsFromMonthlyPlan,
  monthlyPlan
}: any) => {
  const [isAddModelModalOpen, setIsAddModelModalOpen] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState("");
  const [modelModalDivision, setModelModalDivision] = useState<string>("ALL");

  const activeFormModelItems = useMemo(() => {
    return deduplicateFormModelItems(formModelItems || [], products || []);
  }, [formModelItems, products]);

  const availableProductsList = useMemo(() => {
    const available = (products || []).filter((prod: any) => filterDivision === "ALL" || prod.group === filterDivision);
    return [...available].sort((a: any, b: any) => 
      getProductModelCode(a.name).localeCompare(getProductModelCode(b.name))
    );
  }, [products, filterDivision]);

  const chosenProductCanonicalKeys = useMemo(() => {
    const s = new Set<string>();
    (activeFormModelItems || []).forEach((it: any) => {
      const k = getCanonicalProductKey(it.productId, products);
      if (k) s.add(k);
    });
    return s;
  }, [activeFormModelItems, products]);

  const chosenProductIds = useMemo(() => {
    return new Set((activeFormModelItems || []).map((it: any) => it.productId));
  }, [activeFormModelItems]);

  // Tìm các model có trong KHSX Tháng ngày này nhưng chưa có trong bảng nhật ký ca
  const missingPlannedModels = useMemo(() => {
    if (!formDate || !monthlyPlan || !products) return [];
    const parts = formDate.split("-");
    if (parts.length < 3) return [];
    const ym = `${parts[0]}-${parts[1]}`;
    const dayNum = parseInt(parts[2], 10);
    if (isNaN(dayNum) || !monthlyPlan[ym]) return [];

    return products.filter((p: any) => {
      if (filterDivision !== "ALL" && p.group !== filterDivision) return false;
      const planVal = (monthlyPlan[ym]?.[p.id]?.[dayNum]) || 0;
      const leftover = (getPrevDayLeftover ? getPrevDayLeftover(p.id, formDate) : 0) || 0;
      if (planVal <= 0 && leftover <= 0) return false;
      // Kiểm tra xem đã có trong bảng chưa qua Set O(1)
      const pKey = getCanonicalProductKey(p.id, products);
      return !chosenProductCanonicalKeys.has(pKey);
    });
  }, [formDate, monthlyPlan, products, filterDivision, chosenProductCanonicalKeys, getPrevDayLeftover]);

  const displayTotalDelayedQty = useMemo(() => {
    return (activeFormModelItems || [])
      .filter((item: any) => {
        if (filterDivision === "ALL") return true;
        const p = (products || []).find((x: any) => x.id === item.productId);
        return p && p.group === filterDivision;
      })
      .reduce((sum: number, item: any) => {
        const delayed = Math.max(
          0,
          (item.delayedWeeklyQty !== undefined && item.delayedWeeklyQty !== null)
            ? Number(item.delayedWeeklyQty) || 0
            : (getPrevDayLeftover ? getPrevDayLeftover(item.productId, formDate) || 0 : 0)
        );
        return sum + delayed;
      }, 0);
  }, [activeFormModelItems, filterDivision, products, getPrevDayLeftover, formDate]);

  return (
    <motion.div
              key="logging"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
              className="flex flex-col gap-6 w-full"
            >
              
              {/* FORM ZONE */}
              <div className="w-full bg-slate-900/30 p-3 rounded-xl border border-slate-800/60 space-y-3">
                <div className="border-b border-slate-800 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <PlusCircle className="text-rose-500 w-5 h-5" />
                      Khởi tạo Nhật Ký Ca mới
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">Ghi nhiều model chung một ngày, cập nhật chi tiết khung giờ 1h/lần</p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleSyncModelsFromMonthlyPlan}
                      className="flex items-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-lg shadow-sky-900/20 cursor-pointer"
                      title="Tự động đồng bộ và nạp đủ tất cả model theo KHSX Tháng ngày này"
                    >
                      <Sparkles className="w-4 h-4 text-amber-300" />
                      Đồng bộ đủ Model từ KHSX Tháng {missingPlannedModels.length > 0 ? `(${missingPlannedModels.length} còn thiếu)` : "✓"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (setFormSlots) {
                          setFormSlots([...EXCEL_STANDARD_SLOTS]);
                        }
                      }}
                      className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-lg shadow-amber-900/20 cursor-pointer"
                      title="Áp dụng chuẩn 15 khung giờ từ 6h-7h đến 21h-21h30 theo biểu mẫu Excel"
                    >
                      <Clock className="w-4 h-4 text-white" />
                      15 Khung giờ mẫu (6h - 21h30)
                    </button>
                    <button
                      type="button"
                      onClick={syncAttendanceToForm}
                      className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg text-xs font-medium transition shadow-lg shadow-emerald-900/20 cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Đồng bộ Nhân sự (QR)
                    </button>
                  </div>
                </div>

                {/* Banner thông báo nếu KHSX Tháng ngày này còn model chưa có trong bảng */}
                {missingPlannedModels.length > 0 && (
                  <div className="bg-amber-950/50 border border-amber-500/60 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-lg animate-in fade-in">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold text-amber-200">
                          Theo KHSX Tháng ngày {formDate.split("-")[2]}/{formDate.split("-")[1]}, có {missingPlannedModels.length} model chưa có trong bảng nhật ký ca:
                        </p>
                        <p className="text-amber-300/90 mt-0.5 font-mono text-[11px]">
                          {missingPlannedModels.map((p: any) => {
                            const pCode = getProductModelCode(p.name);
                            const pVal = monthlyPlan?.[`${formDate.split("-")[0]}-${formDate.split("-")[1]}`]?.[p.id]?.[parseInt(formDate.split("-")[2])] || 0;
                            return `${pCode} (KHSX: ${pVal} cái)`;
                          }).join(", ")}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleSyncModelsFromMonthlyPlan}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 py-1.5 rounded-lg transition shadow-md shrink-0 flex items-center gap-1.5 cursor-pointer text-xs"
                    >
                      <PlusCircle className="w-4 h-4" /> Bổ sung đủ {missingPlannedModels.length} model ngay
                    </button>
                  </div>
                )}

                {formMessage && (
                  <div className={`p-3 rounded text-xs ${
                    formMessage.startsWith("✅") ? "bg-emerald-950 text-emerald-400 border border-emerald-800" : "bg-rose-950 text-rose-400 border border-rose-800"
                  }`}>
                    {formMessage}
                  </div>
                )}

                <form onSubmit={handleAddLog} className="space-y-3 text-xs text-slate-300">
                  
                  {/* New Excel-like Form Layout */}
                  <div className="space-y-3">
                    {/* Header Controls */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-900/50 p-3 rounded-lg border border-slate-800/80">
                      <div className="space-y-1.5">
                        <label className="text-[11px] text-slate-400 font-mono uppercase">Ngày ghi nhận</label>
                        <input type="date" value={formDate} onChange={handleDateChange} className="w-full bg-slate-950/40 border border-slate-700/60 rounded p-1.5 text-white font-mono focus:border-rose-500 outline-none" required />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[11px] text-sky-400 font-mono uppercase flex items-center justify-between">
                          <span>Bộ phận sản xuất</span>
                          <span className="text-[10px] text-emerald-400 font-normal">Đồng bộ Cloud</span>
                        </label>
                        <select
                          value={filterDivision}
                          onChange={(e) => setFilterDivision(e.target.value)}
                          className="w-full bg-slate-950/40 border border-slate-700/60 rounded p-1.5 text-white font-medium focus:border-rose-500 outline-none cursor-pointer text-xs"
                        >
                          <option value="ALL" className="bg-slate-950">🌐 Tất cả bộ phận</option>
                          <option value="MLN" className="bg-slate-950">💧 Máy lọc nước (RO)</option>
                          <option value="BG" className="bg-slate-950">🔥 Bếp Gas (BG)</option>
                          <option value="RMA" className="bg-slate-950">🛠️ Bảo hành (RMA)</option>
                        </select>
                      </div>
                      
                      {/* Hidden fields as requested */}
                      <div className="hidden">
                        <select value={formShift} onChange={(e: any) => handleShiftChange(e.target.value)}>
                          <option value="Ca HC (08:00 - 17:00)">Ca HC (08:00 - 17:00)</option>
                        </select>
                        <select value={formLineId} onChange={(e) => setFormLineId(e.target.value)}>
                          {SUNHOUSE_LINES.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                        <select value={formTechnician} onChange={(e) => setFormTechnician(e.target.value)}>
                          <option value="Nguyễn Minh Hoàng Khiêm ( DCLR )">Nguyễn Minh Hoàng Khiêm ( DCLR )</option>
                          <option value="Nguyễn Quốc Thịnh ( DCBG )">Nguyễn Quốc Thịnh ( DCBG )</option>
                        </select>
                      </div>

                      <div className="space-y-1.5 col-span-1">
                        <label className="text-[11px] text-emerald-400 font-mono uppercase flex items-center gap-1">
                          <PlusCircle className="w-3 h-3" /> Thêm khung giờ
                        </label>
                        <div className="flex gap-1">
                          <input
                            type="text"
                            placeholder="VD: 21h30-22h30 (không trùng lặp)"
                            value={newSlotInput}
                            onChange={(e) => setNewSlotInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddSlot();
                              }
                            }}
                            className="w-full bg-slate-950/40 border border-slate-700/60 rounded p-1.5 text-white font-mono focus:border-rose-500 outline-none placeholder-slate-600 text-xs"
                          />
                          <button
                            type="button"
                            onClick={handleAddSlot}
                            className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 rounded flex items-center justify-center shrink-0 text-xs cursor-pointer shadow-sm transition"
                            title="Thêm khung giờ mới (tự động kiểm tra không trùng lặp)"
                          >
                            Thêm
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Máy quét mã vạch (Barcode Scanner) */}
                    <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-800/80 space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <label className="text-[11px] text-sky-400 font-mono uppercase flex items-center gap-1">
                          <ScanBarcode className="w-3.5 h-3.5" /> Quét mã IMEI (Tự động cộng 1 vào khung giờ hiện tại)
                        </label>
                        <span className="text-[10px] text-emerald-400 font-bold bg-emerald-950/80 border border-emerald-800/80 px-2 py-0.5 rounded flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                          ⚡ Đồng bộ Realtime Supabase siêu tốc (Đa máy tính)
                        </span>
                      </div>
                      <div className="flex gap-2 items-center">
                        <div className="bg-slate-950/50 p-2 rounded border border-slate-800 text-sky-400 font-mono text-[10px] px-3 flex items-center gap-1.5 shrink-0 select-none">
                          <div className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse"></div>
                          TỰ ĐỘNG NHẬN DIỆN MODEL
                        </div>
                        <input
                          id="barcodeScanInputEl"
                          type="text"
                          placeholder="Đặt con trỏ chuột vào đây và quét IMEI..."
                          value={scanInput}
                          onChange={(e) => setScanInput(e.target.value.toUpperCase())}
                          onKeyDown={(e) => {
                             if (e.key === 'Enter') {
                               e.preventDefault();
                               const val = e.currentTarget.value.toUpperCase();
                               handleScanSubmit(val);
                               setTimeout(() => {
                                 const el = document.getElementById('barcodeScanInputEl');
                                 if (el) el.focus();
                               }, 10);
                             }
                          }}
                          className="flex-1 bg-slate-950/40 border border-slate-700/60 rounded p-1.5 text-white font-mono focus:border-sky-500 outline-none placeholder-slate-600 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            handleScanSubmit(scanInput);
                            setTimeout(() => {
                              const el = document.getElementById('barcodeScanInputEl');
                              if (el) el.focus();
                            }, 10);
                          }}
                          className="bg-sky-600 hover:bg-sky-500 text-white font-bold px-4 py-1.5 rounded flex items-center justify-center shrink-0 text-xs cursor-pointer transition-colors"
                        >
                          Ghi Nhận
                        </button>
                      </div>
                    </div>

                    {/* Status Indicator: Cơ chế Enter để lưu */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/80 border border-slate-800 rounded-lg text-xs">
                      <div className="flex items-center gap-2">
                        <span className="flex items-center gap-1.5 font-bold text-emerald-400 bg-emerald-950/80 border border-emerald-700/80 px-2.5 py-1 rounded text-[11px]">
                          <Database className="w-3.5 h-3.5 text-emerald-400" /> Cơ chế: Sửa số &amp; nhấn Enter để lưu lên database Supabase
                        </span>
                        <span className="text-slate-400 text-[11px] hidden sm:inline">
                          (Dữ liệu NSLĐ, tổng sản lượng và tiến độ tính toán tức thì khi gõ phím)
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                        Phím tắt: <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-amber-300 font-bold">↵ Enter</kbd> để lưu ô
                      </div>
                    </div>

                    {/* Matrix Input Table */}
                    <div className="overflow-x-auto border border-slate-800 rounded-lg shadow-xl shadow-slate-950">
                      <table className="matrix-table w-full text-[12px] font-mono whitespace-nowrap text-center border-collapse">
                        <thead>
                          {/* Row 1 of Header */}
                          <tr className="!bg-yellow-400 text-slate-950 font-bold uppercase text-[10px] border-b border-yellow-500">
                            <th rowSpan={2} className="py-1 px-1.5 text-left sticky left-0 !bg-yellow-400 z-20 min-w-[130px] w-[130px] border-r border-yellow-500 shadow-sm">
                              Model
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[58px] w-[58px] leading-tight" title="Số lượng trễ kế hoạch: Cộng dồn kế hoạch chưa hoàn thành trong tháng từ ngày 1 đến hết ngày hôm trước">
                              Số lượng<br/>trễ KH
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[56px] w-[56px] leading-tight">
                              Khsx<br/>Ngày
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[50px] w-[50px] leading-tight">
                              Thực<br/>Hiện
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[50px] w-[50px] leading-tight" title="Còn lại = Số lượng trễ KH + KHSX Ngày - Thực Hiện">
                              Còn<br/>Lại
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[44px] w-[44px] leading-tight">
                              HSQĐ
                            </th>
                            <th colSpan={formSlots.length} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 text-[10px] tracking-wide">
                              Sản lượng theo múi giờ
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 border-r border-yellow-500 min-w-[62px] w-[62px] leading-tight">
                              Tổng sản<br/>lượng
                            </th>
                            <th rowSpan={2} className="py-1 px-0.5 text-center !bg-yellow-400 w-7 min-w-[28px]">
                              Xóa
                            </th>
                          </tr>
                          {/* Row 2 of Header: Time slots */}
                          <tr className="!bg-yellow-400 text-slate-950 font-bold text-[9.5px] uppercase border-b border-slate-700">
                            {formSlots.map(slot => (
                              <th key={slot} className="py-1 px-0.5 border-r border-yellow-500 !bg-yellow-400 text-center min-w-[45px] w-[45px] relative group">
                                <div className="flex items-center justify-center gap-0.5 flex-nowrap whitespace-nowrap">
                                  <span>{slot}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSlot(slot)}
                                    className="opacity-0 group-hover:opacity-100 transition text-rose-600 hover:text-rose-700 p-0.5 rounded cursor-pointer bg-white/60"
                                    title={`Xóa khung giờ ${slot}`}
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 bg-slate-950/30 text-slate-200">
                          {activeFormModelItems
                            .filter((item) => {
                              if (filterDivision === "ALL") return true;
                              const pool = [...products, ...SUNHOUSE_PRODUCTS];
                              const p = products.find((x) => x.id === item.productId || isSameProduct(x.id, item.productId, pool));
                              if (!p) return true;
                              return p.group === filterDivision;
                            })
                            .map((item, idx) => {
                              const pool = [...products, ...SUNHOUSE_PRODUCTS];
                              const prodDef =
                                products.find((p) => p.id === item.productId || isSameProduct(p.id, item.productId, pool)) ||
                                SUNHOUSE_PRODUCTS.find((p) => p.id === item.productId || isSameProduct(p.id, item.productId, pool)) ||
                                products[0];
                              if (!prodDef) return null;
                              // Tính chính xác tổng sản lượng thực tế theo danh sách khung giờ hợp lệ
                              const modelActual = formSlots.length > 0
                                ? formSlots.reduce((sum: number, slot: string) => sum + getModelSlotActual(item.hourlyActuals, slot), 0)
                                : calculateModelTotalActual(item.hourlyActuals);
                              const delayedWeekly = Math.max(
                                0,
                                (item.delayedWeeklyQty !== undefined && item.delayedWeeklyQty !== null)
                                  ? Number(item.delayedWeeklyQty) || 0
                                  : (getPrevDayLeftover ? (getPrevDayLeftover(item.productId, formDate) || 0) : 0)
                              );
                              const netPastBalance = (item.delayedWeeklyQty !== undefined && item.delayedWeeklyQty !== null)
                                ? Number(item.delayedWeeklyQty) || 0
                                : (getPrevDayNetBalance ? (getPrevDayNetBalance(item.productId, formDate) || 0) : 0);
                              const dailyTarget = (item.dailyPlan || 0);
                              const effectivePlanBeforeToday = netPastBalance + dailyTarget;
                              const hasPlanOrDelay = (effectivePlanBeforeToday > 0) || (delayedWeekly > 0 || dailyTarget > 0 || modelActual > 0);
                              const remaining = hasPlanOrDelay ? Math.max(0, effectivePlanBeforeToday - modelActual) : 0;

                              return (
                                <tr key={`model-row-${item.id || item.productId}`} className="hover:bg-slate-900/50 transition">
                                  {/* 1. Model */}
                                  <td className="py-0.5 px-1 sticky left-0 bg-slate-950/95 z-10 text-left border-r border-slate-800 min-w-[130px] w-[130px] shadow-sm">
                                    <div className="flex gap-1 items-center w-full">
                                      <span className="text-slate-500 font-bold ml-1 shrink-0 select-none whitespace-nowrap">{idx + 1}.</span>
                                      <select
                                        value={item.productId}
                                        onChange={(e) => handleUpdateItem(item.id, { productId: e.target.value })}
                                        className="w-full bg-transparent border-0 text-white font-bold focus:ring-0 outline-none cursor-pointer whitespace-nowrap text-[13px] py-0.5 font-mono"
                                      >
                                        {availableProductsList.map((prod: any) => {
                                          const isChosenElsewhere = item.productId !== prod.id && chosenProductIds.has(prod.id);
                                          return (
                                            <option
                                              key={prod.id}
                                              value={prod.id}
                                              disabled={isChosenElsewhere}
                                              className={isChosenElsewhere ? "bg-slate-950 text-slate-500 italic" : "bg-slate-900 text-white"}
                                            >
                                              {getProductModelCode(prod.name)} {isChosenElsewhere ? "(Đã có trong bảng)" : ""}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </div>
                                  </td>

                                  {/* 2. Số lượng trễ KH (Green cell in Excel) */}
                                  <td className="p-0 border-r border-slate-800 bg-[#008000] col-delayed-green text-white font-bold text-center min-w-[58px] w-[58px]">
                                    <input
                                      type="number"
                                      min={0}
                                      value={delayedWeekly > 0 ? delayedWeekly : ""}
                                      placeholder="-"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        const parsedVal = raw === "" ? 0 : Math.max(0, parseInt(raw, 10) || 0);
                                        handleUpdateItem(item.id, { delayedWeeklyQty: parsedVal });
                                      }}
                                      className="w-full h-full min-h-[26px] bg-transparent text-center focus:bg-emerald-900 focus:outline-none font-bold text-white placeholder-emerald-200/60 text-[11.5px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                      title="Số lượng trễ kế hoạch: Cộng dồn kế hoạch chưa hoàn thành trong tháng từ ngày 1 đến hết ngày hôm trước"
                                    />
                                  </td>

                                  {/* 3. Khsx Ngày */}
                                  <td className="p-0 border-r border-slate-800 min-w-[56px] w-[56px]">
                                    <input
                                      type="number"
                                      min={0}
                                      value={item.dailyPlan !== undefined && item.dailyPlan !== null && !Number.isNaN(item.dailyPlan) && item.dailyPlan !== 0 ? item.dailyPlan : ""}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateItem(item.id, { dailyPlan: raw === "" ? 0 : parseInt(raw, 10) || 0 });
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          (e.target as HTMLInputElement).blur();
                                          const raw = (e.target as HTMLInputElement).value;
                                          handleCommitItemDailyPlan?.(item.id, raw === "" ? 0 : parseInt(raw, 10) || 0);
                                        }
                                      }}
                                      onBlur={(e) => {
                                        const raw = e.target.value;
                                        handleCommitItemDailyPlan?.(item.id, raw === "" ? 0 : parseInt(raw, 10) || 0);
                                      }}
                                      className="w-full h-full min-h-[26px] bg-transparent text-center focus:bg-slate-900 focus:outline-none font-bold text-amber-400 placeholder-slate-700 text-[11.5px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                      placeholder="-"
                                      title="KHSX Ngày (nhấn ENTER để lưu)"
                                    />
                                  </td>

                                  {/* 4. Thực Hiện (Luôn bằng Tổng sản lượng các khung giờ trong ca) */}
                                  <td className="py-0.5 px-0.5 border-r border-slate-800 text-center font-bold text-white min-w-[50px] w-[50px] text-[11.5px]" title="Thực hiện = Tổng sản lượng các khung giờ">
                                    {modelActual > 0 ? modelActual : "-"}
                                  </td>

                                  {/* 5. Còn Lại (Số lượng trễ KH + KHSX Ngày - Thực Hiện) */}
                                  <td className="py-0.5 px-0.5 border-r border-slate-800 text-center font-bold text-sky-400 min-w-[50px] w-[50px] text-[11.5px]" title="Còn lại = Số lượng trễ KH + KHSX Ngày - Thực Hiện">
                                    {hasPlanOrDelay ? remaining : "-"}
                                  </td>

                                  {/* 6. HSQĐ */}
                                  <td className="py-0.5 px-0.5 border-r border-slate-800 text-cyan-500 font-bold min-w-[44px] w-[44px] text-center text-[11px]">
                                    {prodDef.factor ? prodDef.factor.toFixed(2) : "1.00"}
                                  </td>

                                  {/* 7. Sản lượng theo múi giờ */}
                                  {formSlots.map(slot => {
                                    const slotVal = getModelSlotActual(item.hourlyActuals, slot);
                                    return (
                                      <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                        <input
                                          type="number"
                                          min={0}
                                          value={slotVal > 0 ? slotVal : ""}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            handleUpdateItemHourly(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
                                          }}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              (e.target as HTMLInputElement).blur();
                                              const raw = (e.target as HTMLInputElement).value;
                                              handleCommitItemHourly?.(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
                                            }
                                          }}
                                          onBlur={(e) => {
                                            const raw = e.target.value;
                                            handleCommitItemHourly?.(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
                                          }}
                                          className="w-full h-full min-h-[26px] bg-transparent text-center focus:bg-slate-900 focus:outline-none font-bold text-white placeholder-slate-700 text-[11.5px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                          placeholder="-"
                                          title={`Sản lượng khung giờ ${slot}`}
                                        />
                                      </td>
                                    );
                                  })}

                                  {/* 8. Tổng sản lượng (Tổng cộng tất cả các khung giờ) */}
                                  <td className="py-0.5 px-0.5 font-bold text-emerald-400 border-r border-slate-800 bg-slate-900/30 min-w-[62px] w-[62px] text-center text-[11.5px]" title="Tổng sản lượng = Sum(Khung giờ)">
                                    {modelActual > 0 ? modelActual : "-"}
                                  </td>

                                  {/* 9. Xóa */}
                                  <td className="py-0.5 px-0.5 text-center w-7 min-w-[28px]">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveItem(item.id || item.productId)}
                                      className="text-rose-500 hover:text-rose-400 hover:bg-rose-950/50 p-0.5 rounded transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                      disabled={activeFormModelItems.length === 1}
                                      title={activeFormModelItems.length === 1 ? "Cần giữ ít nhất 1 model trong bảng" : "Xóa model này khỏi bảng"}
                                    >
                                      <Trash2 className="w-3.5 h-3.5 mx-auto" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}

                          {/* 2. Add Row Button */}
                          <tr key="add-row-btn">
                            <td colSpan={formSlots.length + 8} className="py-2 px-2 text-left bg-slate-900/30">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModelModalDivision(filterDivision);
                                    setModelSearchQuery("");
                                    setIsAddModelModalOpen(true);
                                  }}
                                  className="text-[11px] bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 rounded-md font-bold flex items-center gap-1.5 transition shadow-sm cursor-pointer"
                                  title="Tìm kiếm và chọn nhanh model để thêm vào bảng mà không bị nhảy"
                                >
                                  <PlusCircle className="w-3.5 h-3.5" /> Thêm Model (Tìm & Chọn)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAddNewItem()}
                                  className="text-[11px] text-slate-400 hover:text-emerald-400 flex items-center gap-1 transition cursor-pointer"
                                  title="Thêm nhanh model tiếp theo vào bảng"
                                >
                                  + Thêm nhanh dòng mới
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (setFormSlots) {
                                      setFormSlots([...EXCEL_STANDARD_SLOTS]);
                                    }
                                  }}
                                  className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1 transition cursor-pointer border border-amber-600/40 px-2 py-0.5 rounded"
                                  title="Thiết lập lại bảng về đúng 15 khung giờ mẫu (6h - 21h30)"
                                >
                                  <Clock className="w-3 h-3" /> Chuẩn 15 khung giờ (6h-21h30)
                                </button>
                                <button
                                  type="button"
                                  onClick={handleSyncModelsFromMonthlyPlan}
                                  className="text-[11px] bg-sky-800/60 hover:bg-sky-700/80 text-sky-200 border border-sky-500/50 px-2.5 py-1 rounded-md font-bold flex items-center gap-1.5 transition shadow-sm cursor-pointer ml-auto"
                                  title="Tự động đồng bộ và nạp đủ tất cả các model được lập kế hoạch trong KHSX Tháng cho ngày này"
                                >
                                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                                  Nạp đủ Model từ KHSX Tháng {missingPlannedModels.length > 0 ? `(+${missingPlannedModels.length})` : "✓"}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* 3. Metrics Summary Rows */}
                          {/* Total Qty */}
                          <tr key="total-qty-row" className="bg-slate-100 dark:bg-slate-900 font-bold text-blue-700 dark:text-blue-400 border-t-2 border-slate-300 dark:border-slate-800 text-[11px]">
                            <td className="py-1 px-1.5 text-left sticky left-0 z-20 font-bold whitespace-nowrap text-[11px] bg-slate-100 dark:bg-slate-900 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 min-w-[130px] w-[130px] shadow-sm">
                              Tổng sản lượng (Cái)
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-slate-700 dark:text-emerald-400 min-w-[58px] w-[58px]">
                              {displayTotalDelayedQty > 0 ? displayTotalDelayedQty : "-"}
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-amber-600 dark:text-amber-400 min-w-[56px] w-[56px]">
                              {displayTotalPlanQty > 0 ? displayTotalPlanQty : "-"}
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-blue-700 dark:text-white min-w-[50px] w-[50px]">
                              {displayTotalActualQty > 0 ? displayTotalActualQty : "-"}
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-sky-600 dark:text-sky-400 min-w-[50px] w-[50px]" title="Tổng còn lại = Số lượng trễ KH + KHSX Ngày - Thực Hiện">
                              {(displayTotalDelayedQty > 0 || displayTotalPlanQty > 0) ? displayTotalRemainingQty : "-"}
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 min-w-[44px] w-[44px]">
                              -
                            </td>
                            {formSlots.map(slot => {
                              const sum = activeFormModelItems
                                .filter(item => filterDivision === "ALL" || (products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0]).group === filterDivision)
                                .reduce((acc, item) => acc + (item.hourlyActuals[slot] || 0), 0);
                              return <td key={slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 min-w-[45px] w-[45px] text-center font-bold">{sum || 0}</td>
                            })}
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 font-bold text-center min-w-[62px] w-[62px]">{(Number(displayTotalActualQty) || 0)}</td>
                            <td className="w-7 min-w-[28px]"></td>
                          </tr>

                          {/* Equivalent Qty */}
                          <tr key="equivalent-qty-row" className="bg-slate-50 dark:bg-slate-900/80 font-bold text-blue-700 dark:text-blue-400 text-[11px] border-t border-slate-200 dark:border-slate-800">
                            <td className="py-1 px-1.5 text-left sticky left-0 z-20 whitespace-nowrap text-blue-700 dark:text-blue-400 bg-slate-50 dark:bg-slate-900/80 border-r border-slate-300 dark:border-slate-800 min-w-[130px] w-[130px] shadow-sm">
                              Tổng sản phẩm quy đổi (SP)
                            </td>
                            <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                            {formSlots.map(slot => {
                              let sumEq = 0;
                              formModelItems
                                .filter(item => filterDivision === "ALL" || (products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0]).group === filterDivision)
                                .forEach(item => {
                                const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                const factor = Number(p?.factor) || 1;
                                sumEq += Math.round((Number(item.hourlyActuals[slot]) || 0) * factor);
                              });
                              return <td key={slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-blue-700 dark:text-blue-400 font-bold">{sumEq || 0}</td>
                            })}
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 text-center font-bold min-w-[62px] w-[62px]">{Number(displayTotalEqQty) || 0}</td>
                            <td className="w-7 min-w-[28px]"></td>
                          </tr>

                          {/* Equivalent Qty RO */}
                          {(filterDivision === "ALL" || filterDivision === "MLN") && (
                            <tr key="eq-qty-ro-row" className="bg-white dark:bg-slate-900/60 font-medium text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 text-[10.5px]">
                              <td className="py-0.5 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 bg-white dark:bg-slate-900 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                Sản Phẩm QĐ RO (SP)
                              </td>
                              <td colSpan={5} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEq = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  const isRMA = p.group === "RMA" || (p.group === "MLN" && (p.name.toLowerCase().includes("rma") || p.code.toLowerCase().includes("rma") || p.id.toLowerCase().includes("rma")));
                                  if (p.group === "MLN" && !isRMA) {
                                    sumEq += Math.round((Number(item.hourlyActuals[slot]) || 0) * (Number(p.factor) || 1));
                                  }
                                });
                                return <td key={slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{sumEq || 0}</td>
                              })}
                              <td className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold min-w-[62px] w-[62px]">{formAggregates.totalEqQtyRO || 0}</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Equivalent Qty BG */}
                          {(filterDivision === "ALL" || filterDivision === "BG") && (
                            <tr key="eq-qty-bg-row" className="bg-white dark:bg-slate-900/60 font-medium text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 text-[10.5px]">
                              <td className="py-0.5 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 bg-white dark:bg-slate-900 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                Sản Phẩm QĐ BG (SP)
                              </td>
                              <td colSpan={5} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEq = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  if (p.group === "BG") {
                                    sumEq += Math.round((Number(item.hourlyActuals[slot]) || 0) * (Number(p.factor) || 1));
                                  }
                                });
                                return <td key={slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{sumEq || 0}</td>
                              })}
                              <td className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold min-w-[62px] w-[62px]">{formAggregates.totalEqQtyBG || 0}</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Equivalent Qty RMA */}
                          {(filterDivision === "ALL" || filterDivision === "RMA") && (
                            <tr key="eq-qty-rma-row" className="bg-white dark:bg-slate-900/60 font-medium text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 text-[10.5px]">
                              <td className="py-0.5 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 bg-white dark:bg-slate-900 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                Sản Phẩm QĐ RMA (SP)
                              </td>
                              <td colSpan={5} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEq = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  const isRMA = p.group === "RMA" || (p.group === "MLN" && (p.name.toLowerCase().includes("rma") || p.code.toLowerCase().includes("rma") || p.id.toLowerCase().includes("rma")));
                                  if (isRMA) {
                                    sumEq += Math.round((Number(item.hourlyActuals[slot]) || 0) * (Number(p.factor) || 1));
                                  }
                                });
                                return <td key={slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{sumEq || 0}</td>
                              })}
                              <td className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold min-w-[62px] w-[62px]">{formAggregates.totalEqQtyRMA || 0}</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Tỷ lệ hoàn thành KHSX (%) */}
                          <tr key="completion-rate-row" className="bg-white dark:bg-slate-900 font-bold border-t border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 text-[11px]">
                            <td className="py-1 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 bg-white dark:bg-slate-900 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                              Tỷ lệ hoàn thành KHSX (%)
                            </td>
                            <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                            {formSlots.map(slot => {
                              const sumActual = formModelItems
                                .filter(item => filterDivision === "ALL" || (products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0]).group === filterDivision)
                                .reduce((acc, item) => acc + (Number(item.hourlyActuals[slot]) || 0), 0);
                              const safePlanQty = Number(displayTotalPlanQty) || 0;
                              const hourlyPlan = safePlanQty / (formSlots.length || 1);
                              let rate = 0;
                              if (hourlyPlan > 0 && Number.isFinite(sumActual / hourlyPlan)) {
                                rate = Number(((sumActual / hourlyPlan) * 100).toFixed(1));
                              }
                              return (
                                <td key={slot} className={`py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center font-bold ${rate >= 100 ? "text-emerald-500" : rate > 0 ? "text-amber-500" : "text-rose-500"}`}>
                                  {safePlanQty > 0 ? `${Number.isFinite(rate) ? rate : 0}%` : "-"}
                                </td>
                              )
                            })}
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-amber-500 font-bold text-center min-w-[62px] w-[62px]">
                              {(() => {
                                const act = Number(displayTotalActualQty) || 0;
                                const plan = Number(displayTotalPlanQty) || 0;
                                if (plan > 0 && Number.isFinite(act / plan)) {
                                  return `${((act / plan) * 100).toFixed(1)}%`;
                                }
                                return "-";
                              })()}
                            </td>
                            <td className="w-7 min-w-[28px]"></td>
                          </tr>

                          {/* Productivity RO % */}
                          {(filterDivision === "ALL" || filterDivision === "MLN") && (
                            <tr key="productivity-ro-row" className="prod-row-ro font-bold bg-emerald-950/30 border-t border-slate-300 dark:border-slate-800 text-emerald-400 text-[11px]">
                              <td className="py-1 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 prod-row-ro bg-emerald-950/90 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                NSLĐ DCRO (%)
                              </td>
                              <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEqRO = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  if (!p) return;
                                  if (p.group === "MLN") {
                                    sumEqRO += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
                                  }
                                });
                                const workersRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
                                let prodPct = 0;
                                if (workersRO > 0) {
                                  prodPct = Number(((sumEqRO / (workersRO * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8))) * 100).toFixed(1));
                                }
                                return (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-emerald-500 font-bold">
                                    {prodPct > 0 ? `${prodPct}%` : "-"}
                                  </td>
                                )
                              })}
                              <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 font-bold text-center text-emerald-500 min-w-[62px] w-[62px]">{(formAggregates.avgProductivityRO || 0).toFixed(1)}%</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Productivity RMA % */}
                          {(filterDivision === "ALL" || filterDivision === "RMA") && (
                            <tr key="productivity-rma-row" className="prod-row-rma font-bold bg-amber-950/30 border-t border-slate-300 dark:border-slate-800 text-amber-400 text-[11px]">
                              <td className="py-1 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 prod-row-rma bg-amber-950/90 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                NSLĐ DCRMA (%)
                              </td>
                              <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEqRMA = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  if (!p) return;
                                  const isRMA = p.group === "RMA" || 
                                                (p.group === "MLN" && (
                                                  p.name.toLowerCase().includes("rma") || 
                                                  p.code.toLowerCase().includes("rma") || 
                                                  p.id.toLowerCase().includes("rma")
                                                ));
                                  if (isRMA) {
                                    sumEqRMA += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
                                  }
                                });
                                const workersRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
                                let prodPct = 0;
                                if (workersRMA > 0) {
                                  prodPct = Number(((sumEqRMA / (workersRMA * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8))) * 100).toFixed(1));
                                }
                                return (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-amber-500 font-bold">
                                    {prodPct > 0 ? `${prodPct}%` : "-"}
                                  </td>
                                )
                              })}
                              <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 font-bold text-center text-amber-500 min-w-[62px] w-[62px]">{(formAggregates.avgProductivityRMA || 0).toFixed(1)}%</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Productivity BG % */}
                          {(filterDivision === "ALL" || filterDivision === "BG") && (
                            <tr key="productivity-bg-row" className="prod-row-bg font-bold bg-sky-950/30 border-t border-slate-300 dark:border-slate-800 text-sky-400 text-[11px]">
                              <td className="py-1 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 prod-row-bg bg-sky-950/90 z-10 whitespace-nowrap min-w-[130px] w-[130px] shadow-sm">
                                NSLĐ DCBG (%)
                              </td>
                              <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEqBG = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  if (p.group === "BG") {
                                    sumEqBG += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
                                  }
                                });
                                const workersBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
                                let prodPct = 0;
                                if (workersBG > 0) {
                                  prodPct = Number(((sumEqBG / (workersBG * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8))) * 100).toFixed(1));
                                }
                                return (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-sky-500 font-bold">
                                    {prodPct > 0 ? `${prodPct}%` : "-"}
                                  </td>
                                )
                              })}
                              <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 font-bold text-center text-sky-500 min-w-[62px] w-[62px]">{(formAggregates.avgProductivityBG || 0).toFixed(1)}%</td>
                              <td className="w-7 min-w-[28px]"></td>
                            </tr>
                          )}

                          {/* Combined Productivity % */}
                          {filterDivision === "ALL" && (
                            <tr key="productivity-combined-row" className="prod-row-lr font-black bg-rose-950/30 text-rose-400 border-t border-slate-300 dark:border-slate-800 text-[11px]">
                              <td className="py-1.5 px-1.5 text-left border-r border-slate-300 dark:border-slate-800 sticky left-0 prod-row-lr bg-rose-950/90 z-10 whitespace-nowrap uppercase tracking-tight min-w-[130px] w-[130px] shadow-sm">
                                NSLĐ PX LR (%)
                              </td>
                              <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                              {formSlots.map(slot => {
                                let sumEqCombined = 0;
                                formModelItems.forEach(item => {
                                  const p = products.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || SUNHOUSE_PRODUCTS.find(x => x.id === item.productId || isSameProduct(x.id, item.productId, [...products, ...SUNHOUSE_PRODUCTS])) || products[0];
                                  sumEqCombined += Math.round((item.hourlyActuals[slot] || 0) * p.factor);
                                });
                                const workersCombined = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0) + (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0) + (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
                                let prodPct = 0;
                                if (workersCombined > 0) {
                                  prodPct = Number(((sumEqCombined / (workersCombined * (INDUSTRIAL_STANDARDS.standardQtyPerManday / 8))) * 100).toFixed(1));
                                }
                                return (
                                  <td key={slot} className="py-1.5 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-rose-500 font-bold">
                                    {prodPct > 0 ? `${prodPct}%` : "-"}
                                  </td>
                                )
                              })}
                              <td className="py-1.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-rose-500 min-w-[62px] w-[62px]">{(formAggregates.avgProductivity || 0).toFixed(1)}%</td>
                              <td className="w-7 min-w-[28px] bg-slate-700/80"></td>
                            </tr>
                          )}

                          {/* Spacer */}
                          <tr key="spacer-1" className="h-2 bg-slate-950">
                            <td colSpan={formSlots.length + 8}></td>
                          </tr>

                          {/* --- worker tracking: LINE RO --- */}
                          {(filterDivision === "ALL" || filterDivision === "MLN") && (
                            <React.Fragment key="worker-tracking-ro">
                              <tr key="ro-header" className="bg-emerald-950/20 border-t border-emerald-900/50">
                                <td colSpan={6} className="py-1 px-1.5 text-left text-emerald-400 font-bold border-r border-slate-800 sticky left-0 bg-slate-950 z-10 whitespace-nowrap text-[11px] shadow-sm">
                                  📍 DC LẮP RÁP RO (DCRO)
                                </td>
                                <td colSpan={formSlots.length + 2}></td>
                              </tr>

                              <tr key="ro-official-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-rose-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS CHÍNH THỨC RO
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formOfficialWorkersRO[slot] !== undefined && !Number.isNaN(formOfficialWorkersRO[slot]) && formOfficialWorkersRO[slot] !== 0 ? formOfficialWorkersRO[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateOfficialWorkerRO(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-rose-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-rose-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formOfficialCountRO || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="ro-seasonal-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-amber-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS THỜI VỤ RO
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formSeasonalWorkersRO[slot] !== undefined && !Number.isNaN(formSeasonalWorkersRO[slot]) && formSeasonalWorkersRO[slot] !== 0 ? formSeasonalWorkersRO[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateSeasonalWorkerRO(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-amber-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-amber-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formSeasonalCountRO || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="ro-total-workers" className="bg-emerald-950/30 text-[11px] total-row-ro">
                                <td className="py-1 px-1.5 text-left text-emerald-400 font-bold border-r border-slate-800 sticky left-0 bg-emerald-950/90 z-10 whitespace-nowrap text-[10.5px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Tổng công DCRO (Công)
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-emerald-950/20"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-800 text-emerald-400 font-bold min-w-[45px] w-[45px] text-center text-[11px]">
                                    {(formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0)}
                                  </td>
                                ))}
                                <td className="py-1 px-0.5 border-r border-slate-800 text-emerald-400 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formWorkersCountRO}
                                </td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="ro-people-count" className="bg-emerald-900/10 text-[10.5px]">
                                <td className="py-0.5 px-1.5 text-left text-emerald-300 font-medium border-r border-slate-800 sticky left-0 bg-slate-900 z-10 whitespace-nowrap italic text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Số người DCRO thực tế
                                </td>
                                <td colSpan={5} className="border-r border-slate-800"></td>
                                <td colSpan={formSlots.length} className="border-r border-slate-800"></td>
                                <td className="py-0.5 px-0.5 border-r border-slate-800 text-emerald-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formAggregates.formPersonCountRO}
                                </td>
                                <td></td>
                              </tr>

                              {/* Spacer */}
                              <tr key="ro-spacer" className="h-2 bg-slate-950">
                                <td colSpan={formSlots.length + 8}></td>
                              </tr>
                            </React.Fragment>
                          )}
                          
                          {/* --- worker tracking: LINE RMA --- */}
                          {(filterDivision === "ALL" || filterDivision === "RMA") && (
                            <React.Fragment key="worker-tracking-rma">
                              <tr key="rma-header" className="bg-amber-950/20 border-t border-amber-900/50">
                                <td colSpan={6} className="py-1 px-1.5 text-left text-amber-400 font-bold border-r border-slate-800 sticky left-0 bg-slate-950 z-10 whitespace-nowrap text-[11px] shadow-sm">
                                  📍 DC LẮP RÁP RMA (RW)
                                </td>
                                <td colSpan={formSlots.length + 2}></td>
                              </tr>

                              <tr key="rma-official-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-rose-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS CHÍNH THỨC RMA
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formOfficialWorkersRMA[slot] !== undefined && !Number.isNaN(formOfficialWorkersRMA[slot]) && formOfficialWorkersRMA[slot] !== 0 ? formOfficialWorkersRMA[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateOfficialWorkerRMA(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-rose-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-rose-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formOfficialCountRMA || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="rma-seasonal-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-amber-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS THỜI VỤ RMA
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formSeasonalWorkersRMA[slot] !== undefined && !Number.isNaN(formSeasonalWorkersRMA[slot]) && formSeasonalWorkersRMA[slot] !== 0 ? formSeasonalWorkersRMA[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateSeasonalWorkerRMA(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-amber-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-amber-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formSeasonalCountRMA || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="rma-total-workers" className="bg-amber-950/30 text-[11px] total-row-rma">
                                <td className="py-1 px-1.5 text-left text-amber-400 font-bold border-r border-slate-800 sticky left-0 bg-amber-950/90 z-10 whitespace-nowrap text-[10.5px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Tổng công DCRMA (Công)
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-amber-950/20"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-800 text-amber-400 font-bold min-w-[45px] w-[45px] text-center text-[11px]">
                                    {(formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0)}
                                  </td>
                                ))}
                                <td className="py-1 px-0.5 border-r border-slate-800 text-amber-400 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formWorkersCountRMA}
                                </td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="rma-people-count" className="bg-amber-900/10 text-[10.5px]">
                                <td className="py-0.5 px-1.5 text-left text-amber-300 font-medium border-r border-slate-800 sticky left-0 bg-slate-900 z-10 whitespace-nowrap italic text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Số người DCRMA thực tế
                                </td>
                                <td colSpan={5} className="border-r border-slate-800"></td>
                                <td colSpan={formSlots.length} className="border-r border-slate-800"></td>
                                <td className="py-0.5 px-0.5 border-r border-slate-800 text-amber-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formAggregates.formPersonCountRMA}
                                </td>
                                <td></td>
                              </tr>

                              {/* Spacer */}
                              <tr key="rma-spacer" className="h-2 bg-slate-950">
                                <td colSpan={formSlots.length + 8}></td>
                              </tr>
                            </React.Fragment>
                          )}

                          {/* --- worker tracking: LINE BG --- */}
                          {(filterDivision === "ALL" || filterDivision === "BG") && (
                            <React.Fragment key="worker-tracking-bg">
                              <tr key="bg-header" className="bg-sky-950/20 border-t border-sky-900/50">
                                <td colSpan={6} className="py-1 px-1.5 text-left text-sky-400 font-bold border-r border-slate-800 sticky left-0 bg-slate-950 z-10 whitespace-nowrap text-[11px] shadow-sm">
                                  📍 DC LẮP RÁP BẾP GAS (DCBG)
                                </td>
                                <td colSpan={formSlots.length + 2}></td>
                              </tr>

                              <tr key="bg-official-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-rose-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS CHÍNH THỨC BG
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formOfficialWorkersBG[slot] !== undefined && !Number.isNaN(formOfficialWorkersBG[slot]) && formOfficialWorkersBG[slot] !== 0 ? formOfficialWorkersBG[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateOfficialWorkerBG(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-rose-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-rose-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formOfficialCountBG || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="bg-seasonal-workers" className="bg-slate-900/40">
                                <td className="py-0.5 px-1.5 text-left text-amber-300 font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ NS THỜI VỤ BG
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={formSeasonalWorkersBG[slot] !== undefined && !Number.isNaN(formSeasonalWorkersBG[slot]) && formSeasonalWorkersBG[slot] !== 0 ? formSeasonalWorkersBG[slot] : ""}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        handleUpdateSeasonalWorkerBG(slot, raw === "" ? 0 : parseFloat(raw) || 0);
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); handleCommitWorkerDraft?.(); } }}
                                      onBlur={() => handleCommitWorkerDraft?.()}
                                      className="w-full h-full min-h-[24px] bg-transparent text-center text-amber-300 font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </td>
                                ))}
                                <td className="border-r border-slate-800 text-amber-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">{formSeasonalCountBG || 0}</td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="bg-total-workers" className="bg-sky-950/30 text-[11px] total-row-bg">
                                <td className="py-1 px-1.5 text-left text-sky-400 font-bold border-r border-slate-800 sticky left-0 bg-sky-950/90 z-10 whitespace-nowrap text-[10.5px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Tổng công DCBG (Công)
                                </td>
                                <td colSpan={5} className="border-r border-slate-800 bg-sky-950/20"></td>
                                {formSlots.map(slot => (
                                  <td key={slot} className="py-1 px-0.5 border-r border-slate-800 text-sky-400 font-bold min-w-[45px] w-[45px] text-center text-[11px]">
                                    {(formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0)}
                                  </td>
                                ))}
                                <td className="py-1 px-0.5 border-r border-slate-800 text-sky-400 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formWorkersCountBG}
                                </td>
                                <td className="w-7 min-w-[28px]"></td>
                              </tr>

                              <tr key="bg-people-count" className="bg-sky-900/10 text-[10.5px]">
                                <td className="py-0.5 px-1.5 text-left text-sky-300 font-medium border-r border-slate-800 sticky left-0 bg-slate-900 z-10 whitespace-nowrap italic text-[10px] min-w-[130px] w-[130px] shadow-sm">
                                  ↳ Số người DCBG thực tế
                                </td>
                                <td colSpan={5} className="border-r border-slate-800"></td>
                                <td colSpan={formSlots.length} className="border-r border-slate-800"></td>
                                <td className="py-0.5 px-0.5 border-r border-slate-800 text-sky-300 font-bold text-center min-w-[62px] w-[62px] text-[11px]">
                                  {formAggregates.formPersonCountBG}
                                </td>
                                <td></td>
                              </tr>

                              {/* Spacer */}
                              <tr key="bg-spacer" className="h-2 bg-slate-950">
                                <td colSpan={formSlots.length + 8}></td>
                              </tr>
                            </React.Fragment>
                          )}

                          {/* Combined Grand Total Workers */}
                          {filterDivision === "ALL" && (
                            <tr key="grand-total-workers" className="bg-[#92D050] border-t border-green-600 text-slate-950 font-black text-[11.5px]">
                              <td className="py-1.5 px-1.5 text-left border-r border-green-600 sticky left-0 bg-[#92D050] z-10 whitespace-nowrap uppercase tracking-tight min-w-[130px] w-[130px] shadow-sm">
                                TỔNG CÔNG (CÔNG TT)
                              </td>
                              <td colSpan={5} className="border-r border-green-600 bg-[#92D050]"></td>
                              {formSlots.map(slot => {
                                const totalH = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0) + (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0) + (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
                                return (
                                  <td key={slot} className="py-1.5 px-0.5 border-r border-green-600 min-w-[45px] w-[45px] text-center font-bold">
                                    {totalH}
                                  </td>
                                );
                              })}
                              <td className="py-1.5 px-0.5 border-r border-green-600 text-center font-bold min-w-[62px] w-[62px]">
                                {formWorkersCount}
                              </td>
                              <td className="bg-[#92D050]/90 text-[10.5px] text-center font-bold italic w-7 min-w-[28px]">
                                {formAggregates.formPersonCount}
                              </td>
                            </tr>
                          )}
                          
                        </tbody>
                      </table>
                    </div>

                    {/* Hourly Productivity Chart */}
                    {formSlots.length > 0 && (
                      <div className="border border-slate-800 rounded-lg p-4 bg-slate-900/30">
                        <h4 className="text-[11px] font-bold text-slate-300 uppercase mb-2 flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-rose-500" />
                          Biểu đồ NSLĐ từng khung giờ
                        </h4>
                        <div className="h-[360px] w-full min-w-0 mt-2">
                          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                            <ComposedChart data={formHourlyChartData} margin={{ top: 75, right: 10, left: -20, bottom: 5 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                              <XAxis dataKey="slot" stroke="#64748b" fontSize={12} tickMargin={5} />
                              <YAxis domain={YAXIS_DOMAIN} tickFormatter={(val) => `${val}%`} stroke="#64748b" fontSize={12} />
                              <Tooltip
                                contentStyle={{ backgroundColor: "#0f172a", border: "1px solid #1e293b", borderRadius: "6px" }}
                                itemStyle={{ fontSize: "13px" }}
                                labelStyle={{ color: "#94a3b8", fontSize: "13px", marginBottom: "4px" }}
                                formatter={(value: any, name: any) => [`${value}%`, name]}
                                cursor={{ fill: '#1e293b', opacity: 0.4 }}
                              />
                              <Legend iconType="circle" wrapperStyle={{ fontSize: '13px', paddingTop: '10px' }} />
                              <ReferenceLine y={kpis.monthTarget} stroke="#10b981" strokeDasharray="3 3" />
                              {(filterDivision === "ALL" || filterDivision === "MLN") && (
                                <Bar isAnimationActive={false} dataKey="DCRO" name="NSLĐ DCRO" fill="#10b981" radius={[2, 2, 0, 0]}>
                                  <LabelList dataKey="DCRO" position="top" offset={5} fill="#10b981" fontSize={12} fontWeight="semibold" formatter={(v: number) => v > 0 ? `${v}%` : ''} />
                                </Bar>
                              )}
                              {(filterDivision === "ALL" || filterDivision === "RMA") && (
                                <Bar isAnimationActive={false} dataKey="DCRMA" name="NSLĐ DCRMA" fill="#f59e0b" radius={[2, 2, 0, 0]}>
                                  <LabelList dataKey="DCRMA" position="top" offset={22} fill="#f59e0b" fontSize={12} fontWeight="semibold" formatter={(v: number) => v > 0 ? `${v}%` : ''} />
                                </Bar>
                              )}
                              {(filterDivision === "ALL" || filterDivision === "BG") && (
                                <Bar isAnimationActive={false} dataKey="DCBG" name="NSLĐ DCBG" fill="#0ea5e9" radius={[2, 2, 0, 0]}>
                                  <LabelList dataKey="DCBG" position="top" offset={39} fill="#0ea5e9" fontSize={12} fontWeight="semibold" formatter={(v: number) => v > 0 ? `${v}%` : ''} />
                                </Bar>
                              )}
                              <Line isAnimationActive={false} type="monotone" dataKey="DCLR" name="NSLĐ Phân Xưởng LR" stroke="#f43f5e" strokeWidth={2} dot={{ r: 4, fill: "#f43f5e" }} activeDot={{ r: 6 }}>
                                <LabelList dataKey="DCLR" position="top" fill="#f43f5e" fontSize={13} fontWeight="bold" formatter={(v: number) => v > 0 ? `${v}%` : ''} offset={56} />
                              </Line>
                            </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        className="px-6 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg transition duration-200 flex items-center justify-center gap-2 cursor-pointer text-[12px] uppercase tracking-wider shadow-lg shadow-rose-900/30"
                      >
                        <PlusCircle className="w-4 h-4" /> Lưu Nhật Ký Ca
                      </button>
                    </div>

                  </div>
                </form>
              </div>


              {/* LIVE DATABASE TABLE LOG DISPLAY LIST */}
              <div className="w-full bg-slate-900/30 p-5 rounded-xl border border-slate-800/60 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-1.5">
                      <Database className="text-rose-500 w-5 h-5" />
                      Lăng kính Dữ liệu MES & Báo cáo Ca
                    </h3>
                    <p className="text-xs text-slate-400">Xem vết dữ liệu, truy xuất báo cáo theo giờ hoặc tổng hợp gọn theo ngày</p>
                  </div>

                  <span className="text-[11px] font-mono text-sky-400 border border-slate-800 px-2 py-1 rounded bg-slate-900">
                    Quy mô: <span className="font-bold">{productionLogs.length} bản ghi</span> | <span className="font-bold text-rose-400">{dailySummaries.length} ngày</span>
                  </span>
                </div>

                {/* SUB-TABS SELECTOR & LOCAL DIVISION FILTER */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-900/30 p-2 rounded-lg border border-slate-800/60">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setLoggingSubTab("records")}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition duration-150 flex items-center gap-1.5 cursor-pointer ${
                        loggingSubTab === "records"
                          ? "bg-rose-600 font-bold text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      📝 Chi tiết Nhật ký Ca
                    </button>
                    <button
                      type="button"
                      onClick={() => setLoggingSubTab("hourly")}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition duration-150 flex items-center gap-1.5 cursor-pointer ${
                        loggingSubTab === "hourly"
                          ? "bg-rose-600 font-bold text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      ⏰ Báo cáo Khung giờ (1h)
                    </button>
                    <button
                      type="button"
                      onClick={() => setLoggingSubTab("daily")}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition duration-150 flex items-center gap-1.5 cursor-pointer ${
                        loggingSubTab === "daily"
                          ? "bg-rose-600 font-bold text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      📅 Tổng hợp theo Ngày
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Local Date Selector for Logs */}
                    <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg p-1 px-2">
                      <span className="text-[10px] text-slate-500 font-mono uppercase">Lọc ngày:</span>
                      <select
                        value={recordsFilterDate}
                        onChange={(e) => setRecordsFilterDate(e.target.value)}
                        className="bg-transparent border-none text-[11px] font-semibold text-slate-300 focus:outline-none cursor-pointer pr-1"
                      >
                        <option value="ALL" className="bg-slate-950">🗓️ Tất cả ngày</option>
                        {logsDates.map((d) => (
                          <option key={d} value={d} className="bg-slate-950 text-white">
                            📅 {d}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Local Division Selector for Logs */}
                    <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                      <span className="text-xs text-slate-400 font-black uppercase pl-2 pr-1 hidden sm:inline">Lọc tổ:</span>
                      {(["ALL", "MLN", "RMA", "BG"] as const).map(div => (
                          <button
                            key={div}
                            type="button"
                            onClick={() => setFilterDivision(div)}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer ${
                              filterDivision === div ? "bg-rose-600 text-white font-bold" : "text-slate-400 hover:text-white"
                            }`}
                          >
                            {div === "ALL" ? "Tất cả" : div === "MLN" ? "DCRO" : div === "RMA" ? "DCRMA (RMA)" : "DCBG"}
                          </button>
                      ))}
                    </div>

                    {/* Nút lọc trùng lặp & chuẩn hóa NSLĐ */}
                    {handleDeduplicateLogs && (
                      <button
                        type="button"
                        onClick={handleDeduplicateLogs}
                        title="Quét, gộp các dòng trùng lặp và tính lại NSLĐ chuẩn xác"
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 hover:text-amber-300 border border-amber-500/30 rounded-lg text-xs font-semibold transition cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Dọn trùng lặp & Chuẩn hóa NSLĐ</span>
                        <span className="sm:hidden">Dọn trùng</span>
                      </button>
                    )}
                  </div>
                </div>

                <AnimatePresence mode="wait">
                  {loggingSubTab === "records" && (
                    <motion.div
                      key="records-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.15 }}
                      className="space-y-4"
                    >
                      <div className="overflow-x-auto overflow-y-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-900/60 border-b border-slate-800 text-slate-400 font-mono text-[10px]">
                              <th className="py-2.5 px-3">Ngày/Ca</th>
                              <th className="py-2.5 px-3">Dây chuyền</th>
                              <th className="py-2.5 px-3">Chi tiết Sản phẩm</th>
                              <th className="py-2.5 px-3 text-right">Lắp thực đạt</th>
                              <th className="py-2.5 px-3 text-right">Hệ số</th>
                              <th className="py-2.5 px-3 text-right">Quy đổi (SP)</th>
                              <th className="py-2.5 px-3 text-right">Công</th>
                              <th className="py-2.5 px-3 text-center">Năng suất hiếu quả</th>
                              <th className="py-2.5 px-3 text-center">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800">
                            {productionLogs.length === 0 ? (
                              <tr key="empty-logs">
                                <td colSpan={9} className="py-8 text-center text-slate-500 font-sans italic">
                                  Không có dữ liệu nhật ký ca nào. Hãy điền form bên trái để ghi nhận mới!
                                </td>
                              </tr>
                            ) : displayProductionLogs.length === 0 ? (
                              <tr key="filtered-empty-logs">
                                <td colSpan={9} className="py-8 text-center text-slate-500 font-sans italic">
                                  Không tìm thấy dữ liệu nhật ký ca khớp với bộ lọc ngày hoặc tổ sản xuất.
                                </td>
                              </tr>
                            ) : (
                              displayProductionLogs.map((log) => (
                                <tr key={log.id} className="hover:bg-slate-900 transition text-slate-300">
                                  <td className="py-3 px-3">
                                    <div className="font-medium text-white">{log.date}</div>
                                    <div className="text-[10px] text-slate-500 font-mono">{log.shift}</div>
                                  </td>
                                  <td className="py-3 px-3">
                                    <span className="font-semibold text-slate-200 block">{log.lineName}</span>
                                    <span className="text-[10px] text-slate-500 block">SUNHOUSE Binh Duong</span>
                                  </td>
                                  <td className="py-3 px-3">
                                    <span className="font-medium text-slate-400 block text-[11px]">{log.productName}</span>
                                    {log.hourlyActuals && (
                                      <div className="flex flex-wrap gap-1 mt-1 max-w-[280px]">
                                        {(() => {
                                          const cleanHourly = canonicalizeHourlyActuals(log.hourlyActuals);
                                          const sortedSlots = deduplicateAndSortSlots(Object.keys(cleanHourly));
                                          return sortedSlots.map((slot) => {
                                            const val = cleanHourly[slot];
                                            if (val === undefined || val === null || val <= 0) return null;
                                            return (
                                              <span
                                                key={slot}
                                                className="text-[9px] bg-slate-950 px-1.5 py-0.2 rounded border border-slate-800 text-slate-400 font-mono"
                                                title={`Khung giờ ${slot}: ${val}`}
                                              >
                                                {slot}: <span className="text-sky-400 font-extrabold">{val}</span>
                                              </span>
                                            );
                                          });
                                        })()}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono font-medium text-white">
                                    {calculateModelTotalActual(log.hourlyActuals) || log.actualUnits || 0}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono text-cyan-500 font-bold">x{log.equivalentFactor || 0}</td>
                                  <td className="py-3 px-3 text-right font-mono font-bold text-white">
                                    {Math.round((calculateModelTotalActual(log.hourlyActuals) || log.actualUnits || 0) * (log.equivalentFactor || 1))}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono">{log.workersCount || 0}</td>
                                  <td className="py-3 px-3 text-center">
                                    <span className={`inline-block font-mono font-bold px-1.5 py-0.2 rounded text-[10px] ${
                                      Number(log.laborProductivityPercent) >= kpis.monthTarget
                                        ? "bg-emerald-950 text-emerald-400 border border-emerald-800"
                                        : "bg-amber-950 text-amber-400 border border-amber-800"
                                    }`}>
                                      {(Number(log.laborProductivityPercent) || 0).toFixed(1)}%
                                    </span>
                                  </td>
                                  <td className="py-3 px-3 text-center">
                                    <div className="flex items-center justify-center gap-1">
                                      <button
                                        onClick={() => handleEditLog(log.date, log.shift)}
                                        className="p-1 text-slate-400 hover:text-cyan-500 rounded hover:bg-sky-950 bg-transparent border border-transparent transition cursor-pointer"
                                        title="Chỉnh sửa nhật ký này"
                                      >
                                        <Edit className="w-4 h-4 inline-block" />
                                      </button>
                                      <button
                                        onClick={() => handleDeleteLog(log.id)}
                                        className="p-1 text-slate-400 hover:text-rose-500 rounded hover:bg-rose-950 bg-transparent border border-transparent transition cursor-pointer"
                                        title="Xóa dòng nhật ký"
                                      >
                                        <Trash2 className="w-4 h-4 inline-block" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </motion.div>
                  )}

                  {loggingSubTab === "hourly" && (
                    <motion.div
                      key="hourly-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.15 }}
                      className="space-y-5"
                    >
                      {/* FILTER DATE & MINI INSIGHT */}
                      <div className="p-4 bg-slate-900 rounded-lg border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                        <div className="space-y-1.5 self-start sm:self-auto w-full sm:w-auto">
                          <label className="text-[10px] text-slate-400 font-semibold font-mono uppercase block">Chọn Ngày Báo Cáo Khung Giờ:</label>
                          <select
                            value={recordsFilterDate}
                            onChange={(e) => setRecordsFilterDate(e.target.value)}
                            className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-rose-500 w-full sm:w-auto min-w-[200px]"
                          >
                            <option value="ALL">🗓️ Tất cả các ngày (Lũy kế)</option>
                            {logsDates.map((d) => (
                              <option key={d} value={d}>
                                📅 Ngày {d}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex gap-4 text-xs font-mono self-end sm:self-auto">
                          <div className="text-center">
                            <span className="text-slate-500 text-[10px] block font-sans">Tổng SL (Cái)</span>
                            <span className="text-sm font-bold text-white">
                              {hourlyChartData.reduce((acc, curr) => acc + curr["Sản lượng (Cái)"], 0)} Cái
                            </span>
                          </div>
                          <div className="border-l border-slate-800 h-8 self-center"></div>
                          <div className="text-center">
                            <span className="text-slate-500 text-[10px] block font-sans">Tổng Quy Đổi</span>
                            <span className="text-sm font-bold text-sky-400">
                              {hourlyChartData.reduce((acc, curr) => acc + curr["Quy đổi (SP)"], 0)} SP
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* HOURLY DISTRIBUTION VISUAL GRAPH */}
                      <div className="h-[380px] bg-slate-950 p-3.5 rounded-lg border border-slate-800 flex flex-col">
                        <h4 className="text-slate-300 text-[11px] font-semibold font-mono uppercase mb-3 text-center flex items-center justify-center gap-1.5 shrink-0">
                          <Clock className="w-4 h-4 text-rose-500" />
                          Phân bổ sản lượng lắp ráp theo khung giờ 1h / ca làm việc {recordsFilterDate !== "ALL" ? `- Ngày ${recordsFilterDate}` : "(Sát thực các ngày)"}
                        </h4>
                        <div className="flex-1 min-h-0 min-w-0 w-full">
                          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} initialDimension={{ width: 600, height: 300 }} debounce={50}>
                            <ComposedChart data={hourlyChartData} margin={{ top: 40, right: 30, left: -25, bottom: 5 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                            <XAxis
                              dataKey="slotName"
                              tick={{ fill: "#94a3b8", fontSize: 9 }}
                              axisLine={{ stroke: "#334155" }}
                            />
                            <YAxis yAxisId="left" tick={{ fill: "#94a3b8", fontSize: 9 }} axisLine={{ stroke: "#334155" }} domain={YAXIS_DOMAIN} />
                            <YAxis yAxisId="right" orientation="right" tick={{ fill: "#34d399", fontSize: 9 }} axisLine={{ stroke: "#334155" }} domain={YAXIS_DOMAIN} />
                            <Tooltip
                              contentStyle={{ backgroundColor: "#020617", borderColor: "#334155", borderRadius: "6px", fontSize: "11px" }}
                              itemStyle={{ color: "#f8fafc" }}
                            />
                            <Legend wrapperStyle={{ fontSize: "10px" }} />
                            <Bar isAnimationActive={false} yAxisId="left" dataKey="Sản lượng (Cái)" fill="#f43f5e" radius={[4, 4, 0, 0]} barSize={20}>
                              <LabelList dataKey="Sản lượng (Cái)" position="top" offset={5} fill="#f43f5e" fontSize={9} fontWeight="semibold" formatter={(v: any) => (typeof v === 'number' && !Number.isNaN(v)) ? v : ''} />
                            </Bar>
                            <Bar isAnimationActive={false} yAxisId="left" dataKey="Quy đổi (SP)" fill="#22d3ee" radius={[4, 4, 0, 0]} barSize={20}>
                              <LabelList dataKey="Quy đổi (SP)" position="top" offset={5} fill="#22d3ee" fontSize={9} fontWeight="semibold" formatter={(v: any) => (typeof v === 'number' && !Number.isNaN(v)) ? v : ''} />
                            </Bar>
                            <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="NSLĐ Đạt (%)" stroke="#34d399" strokeWidth={2} dot={{ r: 3, fill: "#34d399" }}>
                              <LabelList dataKey="NSLĐ Đạt (%)" position="top" offset={12} fill="#34d399" fontSize={10} fontWeight="semibold" formatter={(v: any) => (typeof v === 'number' && !Number.isNaN(v)) ? `${v}%` : ''} />
                            </Line>
                          </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                      </div>

                      {/* MATRIX HOURLY TABLE */}
                      <div className="overflow-x-auto overflow-y-auto border border-slate-800/60 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-900/80 border-b border-slate-800 text-slate-400 font-mono text-[9px] uppercase sticky top-0 backdrop-blur">
                              <th className="py-2.5 px-3 min-w-[120px]">SP/Chuyền</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">08-09h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">09-10h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">10-11h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">11-12h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">13-14h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">14-15h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">15-16h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">16-17h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">17-18h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40 border-r border-slate-800/60">18-19h</th>
                              <th className="py-2.5 px-1.5 text-center bg-slate-900/40">19-20h</th>
                              <th className="py-2.5 px-2 text-right text-rose-400">Tổng</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 font-mono text-[11px]">
                            {(() => {
                              const filteredLogs = productionLogs.filter((log) => {
                                const matchDate = recordsFilterDate === "ALL" || log.date === recordsFilterDate;
                                const matchDivision = filterDivision === "ALL" || log.productGroup === filterDivision;
                                return matchDate && matchDivision;
                              });

                              if (filteredLogs.length === 0) {
                                return (
                                  <tr key="empty-hourly">
                                    <td colSpan={13} className="py-8 text-center text-slate-500 italic font-sans">
                                      Không có dữ liệu khớp với bộ lọc ngày hoặc tổ sản xuất.
                                    </td>
                                  </tr>
                                );
                              }

                              return filteredLogs.map((log) => {
                                const h08_09 = getModelSlotActual(log.hourlyActuals, "8h-9h");
                                const h09_10 = getModelSlotActual(log.hourlyActuals, "9h-10h");
                                const h10_11 = getModelSlotActual(log.hourlyActuals, "10h-11h");
                                const h11_12 = getModelSlotActual(log.hourlyActuals, "11h-12h");
                                const h13_14 = getModelSlotActual(log.hourlyActuals, "13h-14h");
                                const h14_15 = getModelSlotActual(log.hourlyActuals, "14h-15h");
                                const h15_16 = getModelSlotActual(log.hourlyActuals, "15h-16h");
                                const h16_17 = getModelSlotActual(log.hourlyActuals, "16h-17h");
                                const h17_18 = getModelSlotActual(log.hourlyActuals, "17h-18h");
                                const h18_19 = getModelSlotActual(log.hourlyActuals, "18h-19h");
                                const h19_20 = getModelSlotActual(log.hourlyActuals, "19h-20h");
                                const totalUnits = calculateModelTotalActual(log.hourlyActuals) || log.actualUnits || 0;

                                return (
                                  <tr key={log.id} className="hover:bg-slate-900 transition text-slate-300">
                                    <td className="py-2.5 px-3">
                                      <div className="text-white font-medium font-sans text-[11.5px] whitespace-normal break-words max-w-[250px]" title={log.productName}>
                                        {log.productName}
                                      </div>
                                      <div className="text-[9px] text-slate-500 font-mono">
                                        {log.date} | {log.lineName} | {log.shift.split(" ")[0]}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h08_09 > 0 ? h08_09 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h09_10 > 0 ? h09_10 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h10_11 > 0 ? h10_11 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h11_12 > 0 ? h11_12 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h13_14 > 0 ? h13_14 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h14_15 > 0 ? h14_15 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h15_16 > 0 ? h15_16 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h16_17 > 0 ? h16_17 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h17_18 > 0 ? h17_18 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h18_19 > 0 ? h18_19 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
                                      {h19_20 > 0 ? h19_20 : <span className="text-slate-700 font-normal text-[10px]">-</span>}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-bold text-white text-[11px]">
                                      {totalUnits}
                                    </td>
                                    <td className="py-2.5 px-2.5 text-center">
                                      <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                                        (Number(log.laborProductivityPercent) || 0) >= kpis.monthTarget
                                          ? "bg-emerald-950/60 text-emerald-400 border-emerald-900/50"
                                          : "bg-amber-950/60 text-amber-400 border-amber-900/50"
                                      }`}>
                                        {(Number(log.laborProductivityPercent) || 0).toFixed(0)}%
                                      </span>
                                    </td>
                                  </tr>
                                );
                              });
                            })()}
                          </tbody>
                        </table>
                      </div>
                    </motion.div>
                  )}

                  {loggingSubTab === "daily" && (
                    <motion.div
                      key="daily-summary-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.15 }}
                      className="space-y-4"
                    >
                      <div className="overflow-x-auto overflow-y-auto border border-slate-800 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-900 border-b border-slate-700 text-slate-300 font-black text-xs uppercase tracking-wider sticky top-0 backdrop-blur shadow-sm">
                              <th className="py-3 px-3">Ngày sản xuất</th>
                              <th className="py-3 px-3">Phạm vi ca / Số model</th>
                              <th className="py-3 px-3">Dây chuyền hoạt động</th>
                              <th className="py-3 px-3">Sản phẩm chế tạo chính</th>
                              <th className="py-3 px-3 text-right">Tổng thực tế (Cái)</th>
                              <th className="py-3 px-3 text-right">MES quy đổi (SP)</th>
                              <th className="py-3 px-3 text-right">Tổng nhân lực gán</th>
                              <th className="py-3 px-3 text-center">Năng suất b.quân ngày</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800">
                            {dailySummaries.length === 0 ? (
                              <tr key="empty-daily">
                                <td colSpan={8} className="py-8 text-center text-slate-500 font-sans italic">
                                  Chưa ghi nhận dữ liệu để tổng hợp theo ngày.
                                </td>
                              </tr>
                            ) : displayDailySummaries.length === 0 ? (
                              <tr key="filtered-empty-daily">
                                <td colSpan={8} className="py-8 text-center text-slate-500 font-sans italic">
                                  Không tìm thấy tổng hợp ngày khớp với bộ lọc ngày được chọn.
                                </td>
                              </tr>
                            ) : (
                              displayDailySummaries.map((summary) => (
                                <tr key={summary.date} className="hover:bg-slate-900 transition text-slate-300">
                                  <td className="py-3.5 px-3">
                                    <span className="font-bold text-white block text-[12px]">{summary.date}</span>
                                    <span className="text-[10px] text-rose-400 font-mono font-bold block mt-0.5">
                                      {summary.recordsCount} bản ghi n.ký
                                    </span>
                                  </td>
                                  <td className="py-3.5 px-3 font-mono text-[11px]">
                                    <div className="text-slate-200">{summary.shiftCount} ca sản xuất</div>
                                    <div className="text-[10px] text-slate-500 mt-0.5">{summary.recordsCount} models</div>
                                  </td>
                                  <td className="py-3.5 px-3 text-[11px] font-sans text-slate-300">
                                    <div className="flex flex-col gap-0.5">
                                      {summary.uniqueLines.map((l) => (
                                        <span key={l} className="text-slate-300 font-semibold">• {l}</span>
                                      ))}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-3">
                                    <div className="flex flex-wrap gap-1 max-w-[190px]">
                                      {summary.uniqueProducts.map((p) => (
                                        <span key={p} className="text-[9px] bg-slate-900 text-slate-400 border border-slate-800 px-1.5 py-0.2 rounded whitespace-normal break-words max-w-[250px]" title={p}>
                                          {p}
                                        </span>
                                      ))}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-3 text-right font-mono text-white text-[11.5px] font-bold">
                                    {summary.totalActual || 0} <span className="text-[10px] text-slate-500 font-normal">Cái</span>
                                  </td>
                                  <td className="py-3.5 px-3 text-right font-mono text-sky-400 font-extrabold text-[12px]">
                                    {summary.totalEquivalent || 0} <span className="font-normal text-[9px] text-slate-500">SP</span>
                                  </td>
                                  <td className="py-3.5 px-3 text-right font-mono text-indigo-400 text-[11.5px] font-bold">
                                    {summary.totalWorkers || 0} <span className="text-[10px] text-slate-500 font-normal font-sans">công</span>
                                  </td>
                                  <td className="py-3.5 px-3 text-center">
                                    <span className={`inline-block font-mono font-extrabold px-2.5 py-0.5 rounded text-[11px] border ${
                                      Number(summary.avgProductivity) >= kpis.monthTarget
                                        ? "bg-emerald-950/80 text-emerald-400 border-emerald-900/50"
                                        : "bg-amber-950/80 text-amber-400 border-amber-900/50"
                                    }`}>
                                      {(Number(summary.avgProductivity) || 0).toFixed(1)}%
                                    </span>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="p-3 bg-slate-900/50 rounded-lg border border-slate-800 text-slate-400 text-xs flex justify-between items-center">
                  <span className="leading-snug">💡 Mẹo: Dữ liệu Nhật ký Ca tự động được lưu trữ và tổng hợp thời gian thực vào các bộ chỉ số năng suất KPI Tháng {parseInt(formDate.split("-")[1])}/{formDate.split("-")[0]} trên Dashboard!</span>
                  <button
                    onClick={() => {
                      const d = new Date();
                      const year = d.getFullYear();
                      const month = String(d.getMonth() + 1).padStart(2, '0');
                      const day = String(d.getDate()).padStart(2, '0');
                      setFormDate(`${year}-${month}-${day}`);
                      const slots = formSlots;
                      const testHrs: { [key: string]: number } = {};
                      slots.forEach((s) => {
                        testHrs[s] = 55;
                      });
                      setFormModelItems([
                        {
                          id: "item-example",
                          productId: "mln-01",
                          hourlyActuals: testHrs,
                        }
                      ]);
                      setFormMessage(`💡 Đã tự cấu hình thử dữ liệu bám sát Tháng ${parseInt(formDate.split("-")[1])}/${formDate.split("-")[0]} vào Form!`);
                    }}
                    className="text-xs text-rose-400 hover:text-white font-semibold transition flex items-center gap-1 cursor-pointer whitespace-nowrap ml-4 border-0 bg-transparent font-sans"
                  >
                    Xem ví dụ <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Toast thông báo lỗi Supabase màu đỏ */}
              {toastError && (
                <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-rose-950/95 border border-rose-600 text-rose-100 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md max-w-md animate-in fade-in slide-in-from-bottom-5">
                  <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
                  <div className="flex-1 text-xs">
                    <p className="font-bold text-rose-200">Lỗi đồng bộ Supabase</p>
                    <p className="font-mono text-rose-300 mt-0.5 break-all">{toastError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setToastError && setToastError(null)}
                    className="p-1 hover:bg-rose-900 rounded text-rose-300 hover:text-white transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Modal Chọn & Thêm Model Không Bị Nhảy Lung Tung */}
              <AnimatePresence>
                {isAddModelModalOpen && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: 10 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: 10 }}
                      className="bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh]"
                    >
                      {/* Header */}
                      <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
                        <div className="flex items-center gap-2">
                          <PlusCircle className="w-5 h-5 text-emerald-400" />
                          <h3 className="font-bold text-white text-base">Thêm Model Vào Bảng Nhật Ký Ca</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsAddModelModalOpen(false)}
                          className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      {/* Search & Filter */}
                      <div className="p-4 border-b border-slate-800/80 space-y-3 bg-slate-900/90">
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            autoFocus
                            value={modelSearchQuery}
                            onChange={(e) => setModelSearchQuery(e.target.value)}
                            placeholder="Gõ mã model cần tìm (VD: SHA7, SHA88, SHD, SHB...)..."
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-9 pr-8 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                          />
                          {modelSearchQuery && (
                            <button
                              type="button"
                              onClick={() => setModelSearchQuery("")}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Division filter chips */}
                        <div className="flex gap-1.5 flex-wrap">
                          {[
                            { id: "ALL", label: "Tất cả" },
                            { id: "RO", label: "R.O" },
                            { id: "BG", label: "Bếp Gas" },
                            { id: "RMA", label: "Đồ Gia Dụng" }
                          ].map(chip => (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => setModelModalDivision(chip.id)}
                              className={`text-xs px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                                modelModalDivision === chip.id
                                  ? "bg-emerald-600 text-white font-bold"
                                  : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white"
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Product List */}
                      <div className="p-3 overflow-y-auto flex-1 divide-y divide-slate-800/60 max-h-[420px]">
                        {(() => {
                          const query = modelSearchQuery.trim().toUpperCase();
                          const uniqueProducts = deduplicateProductDefinitions(products);
                          const filtered = uniqueProducts
                            .filter((p: any) => modelModalDivision === "ALL" || p.group === modelModalDivision)
                            .filter((p: any) => {
                              if (!query) return true;
                              const modelCode = getProductModelCode(p.name, p.code).toUpperCase();
                              const code = (p.code || "").toUpperCase();
                              const name = (p.name || "").toUpperCase();
                              return modelCode.includes(query) || code.includes(query) || name.includes(query);
                            })
                            .sort((a: any, b: any) => getProductModelCode(a.name, a.code).localeCompare(getProductModelCode(b.name, b.code)));

                          if (filtered.length === 0) {
                            return (
                              <div className="py-8 text-center text-slate-400 text-sm">
                                Không tìm thấy model nào phù hợp với từ khóa "{modelSearchQuery}"
                              </div>
                            );
                          }

                          return filtered.map((prod: any) => {
                            const modelCode = getProductModelCode(prod.name, prod.code);
                            const isAlreadyInTable = activeFormModelItems.some((it: any) =>
                              isSameProduct(it.productId, prod.id, products)
                            );

                            return (
                              <div
                                key={prod.id}
                                className={`py-2 px-3 flex items-center justify-between rounded-lg transition ${
                                  isAlreadyInTable
                                    ? "opacity-50 bg-slate-950/40"
                                    : "hover:bg-slate-800/60"
                                }`}
                              >
                                <div className="flex-1 min-w-0 pr-3">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-white text-sm">{modelCode}</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                                      Hệ số: {prod.factor || 1}
                                    </span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-cyan-400">
                                      {prod.group}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-400 truncate mt-0.5" title={prod.name}>
                                    {prod.name}
                                  </p>
                                </div>
                                <div>
                                  {isAlreadyInTable ? (
                                    <span className="text-xs text-amber-400 font-medium px-2.5 py-1 bg-amber-950/30 rounded border border-amber-800/40 select-none">
                                      Đã có trong bảng
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleAddNewItem(prod.id);
                                        setIsAddModelModalOpen(false);
                                        setModelSearchQuery("");
                                      }}
                                      className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 py-1.5 rounded-lg transition shadow-sm cursor-pointer flex items-center gap-1"
                                    >
                                      <PlusCircle className="w-3.5 h-3.5" /> Thêm vào bảng
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>

                      {/* Footer */}
                      <div className="p-3 border-t border-slate-800 bg-slate-950/40 flex justify-between items-center text-xs text-slate-400">
                        <span>💡 Chọn model để thêm vào bảng, vị trí và số liệu được giữ nguyên</span>
                        <button
                          type="button"
                          onClick={() => setIsAddModelModalOpen(false)}
                          className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-md transition cursor-pointer"
                        >
                          Đóng
                        </button>
                      </div>
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>

            </motion.div>
  );
};
