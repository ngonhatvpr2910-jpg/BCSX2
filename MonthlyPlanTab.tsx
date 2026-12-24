import { getWeeksInMonth, getYearWeeks, deduplicateProductDefinitions } from "./appUtils";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TrendingUp, Calendar, PlusCircle, FileSpreadsheet, Trash2, Download, CheckCircle, AlertCircle, ChevronLeft, ChevronRight
} from 'lucide-react';
import { motion } from 'motion/react';

const DAYS_31 = Array.from({ length: 31 }, (_, i) => i + 1);

const MonthlyPlanRow = React.memo(({
  product,
  rowData,
  onCellChange,
  onClearRow,
}: {
  product: any;
  rowData: Record<number, number> | undefined;
  onCellChange: (prodId: string, day: number, valStr: string) => void;
  onClearRow: (prodId: string) => void;
}) => (
  <tr className="hover:bg-slate-800/30 transition">
    <td className="py-1.5 px-3 font-mono text-[11px] text-slate-300 border-r border-slate-800 sticky left-0 z-10 bg-slate-950 font-bold truncate min-w-[120px] w-[120px] max-w-[120px]" title={product.code}>
      {product.code}
    </td>
    <td className="py-1.5 px-2 border-r border-slate-800 sticky left-[120px] z-10 bg-slate-950 min-w-[60px] w-[60px]">
      <div className="flex items-center justify-center">
        <button
          onClick={() => onClearRow(product.id)}
          className="p-1 hover:bg-rose-900/50 rounded text-slate-500 hover:text-rose-400 transition cursor-pointer"
          title="Xóa toàn bộ hàng"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </td>
    {DAYS_31.map((day) => {
      const cellVal = rowData?.[day];
      return (
        <td key={day} className="p-0 border-r border-slate-800 text-center">
          <input
            type="number"
            min="0"
            value={cellVal !== undefined ? cellVal : ""}
            onChange={(e) => onCellChange(product.id, day, e.target.value)}
            className="w-full h-full min-h-[35px] min-w-[80px] bg-transparent text-center text-slate-100 focus:bg-slate-800 focus:outline-none text-[12px] font-bold px-2"
          />
        </td>
      );
    })}
  </tr>
));

const MonthlyExecutionRow = React.memo(({ item }: { item: any }) => {
  const isSuccess = item.progressPercent >= 100;
  return (
    <tr className="hover:bg-slate-900/40 transition">
      <td className="py-3 px-4 font-mono font-bold text-slate-200 sticky left-0 bg-slate-950 z-10">
        {item.product.code}
      </td>
      <td className="py-3 px-4 text-slate-300 truncate max-w-xs font-sans" title={item.product.name}>
        {item.product.name}
      </td>
      <td className="py-3 px-4 text-center">
        <span className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
          item.product.group === "MLN"
            ? "bg-blue-950/50 text-blue-400 border border-blue-900/45"
            : "bg-orange-950/50 text-orange-400 border border-orange-900/45"
        }`}>
          {item.product.group === "MLN" ? "DCRO" : item.product.group === "RMA" ? "DCRMA" : "DCBG"}
        </span>
      </td>
      <td className="py-3 px-4 text-right font-mono text-slate-400">
        {item.product.factor}
      </td>
      <td className="py-3 px-4 text-right font-mono font-bold text-white">
        {(item.planQty || 0).toLocaleString()}
        <div className="text-[10px] text-slate-500 font-normal font-sans">
          QĐ: {Math.round(item.planEqQty || 0).toLocaleString()}
        </div>
      </td>
      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400">
        {(item.actualQty || 0).toLocaleString()}
        <div className="text-[10px] text-slate-500 font-normal font-sans">
          QĐ: {Math.round(item.actualEqQty || 0).toLocaleString()}
        </div>
      </td>
      <td className={`py-3 px-4 text-right font-mono font-bold ${
        item.diffQty >= 0 ? "text-emerald-500" : "text-rose-400"
      }`}>
        {item.diffQty >= 0 ? `+${(item.diffQty || 0).toLocaleString()}` : (item.diffQty || 0).toLocaleString()}
      </td>
      <td className="py-3 px-4">
        <div className="flex items-center gap-3">
          <div className="w-24 bg-slate-800 rounded-full h-2">
            <div
              className={`h-2 rounded-full transition-all duration-300 ${
                isSuccess ? "bg-emerald-500" : "bg-rose-500"
              }`}
              style={{ width: `${Math.min(100, Math.max(0, Number.isFinite(item.progressPercent) ? item.progressPercent : 0))}%` }}
            />
          </div>
          <span className={`font-mono text-xs font-bold min-w-[45px] ${
            isSuccess ? "text-emerald-400" : "text-rose-400"
          }`}>
            {Number.isFinite(item.progressPercent) ? item.progressPercent : 0}%
          </span>
          {isSuccess ? (
            <CheckCircle className="w-4 h-4 text-emerald-500 inline-block" />
          ) : item.planQty > 0 ? (
            <AlertCircle className="w-4 h-4 text-rose-500/80 inline-block" />
          ) : (
            <span className="w-4 h-4 inline-block" />
          )}
        </div>
      </td>
    </tr>
  );
});

const CompactPaginationBar = React.memo(({
  page,
  totalItems,
  pageSize,
  onPageChange,
  label,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  label: string;
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-900/50 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-400">
      <span>
        Hiển thị <strong className="text-white">{startIdx}–{endIdx}</strong> / <strong className="text-sky-400">{totalItems}</strong> {label}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-0.5"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Trước
        </button>
        <span className="px-2 text-slate-300">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-0.5"
        >
          Sau <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
});

const PLAN_PAGE_SIZE = 50;

export const MonthlyPlanTab = ({
  setSelectedProductToAdd,
  setIsAddPlanModalOpen,
  handleExportMonthlyPlan,
  handleMonthlyPlanUpload,
  products,
  monthlyPlan,
  currentYearMonth,
  filterDivision,
  handleClearMonthlyPlanRow,
  setMonthlyPlan,
  formDate,
  setExecutionFilterType,
  executionFilterType,
  executionFilterDay,
  setExecutionFilterDay,
  executionFilterWeek,
  setExecutionFilterWeek,
  monthlyPlanExecution
}: any) => {
  const [planPage, setPlanPage] = useState(1);
  const [execPage, setExecPage] = useState(1);

  const clearRowRef = useRef(handleClearMonthlyPlanRow);
  clearRowRef.current = handleClearMonthlyPlanRow;

  const yearMonthRef = useRef(currentYearMonth);
  yearMonthRef.current = currentYearMonth;

  const setMonthlyPlanRef = useRef(setMonthlyPlan);
  setMonthlyPlanRef.current = setMonthlyPlan;

  const stableClearRow = useCallback((prodId: string) => {
    clearRowRef.current?.(prodId);
  }, []);

  // Immutable row update so React.memo skips rerendering unrelated product rows
  const stableCellChange = useCallback((prodId: string, day: number, valStr: string) => {
    const ym = yearMonthRef.current;
    setMonthlyPlanRef.current((prev: any) => {
      const prevMonth = prev?.[ym] || {};
      const prevRow = prevMonth[prodId] || {};
      const nextRow: Record<number, number> = { ...prevRow };
      if (valStr === "") {
        delete nextRow[day];
      } else {
        nextRow[day] = parseInt(valStr, 10) || 0;
      }
      return {
        ...prev,
        [ym]: {
          ...prevMonth,
          [prodId]: nextRow,
        },
      };
    });
  }, []);

  useEffect(() => {
    setPlanPage(1);
    setExecPage(1);
  }, [currentYearMonth, filterDivision]);

  const uniquePlanProducts = useMemo(() => deduplicateProductDefinitions(products), [products]);

  const currentMonthPlan = monthlyPlan?.[currentYearMonth];

  const filteredPlanProducts = useMemo(() => {
    if (!currentMonthPlan) return [];
    return uniquePlanProducts.filter(
      (p: any) => currentMonthPlan[p.id] !== undefined && (filterDivision === "ALL" || p.group === filterDivision)
    );
  }, [uniquePlanProducts, currentMonthPlan, filterDivision]);

  const planTotalPages = Math.max(1, Math.ceil(filteredPlanProducts.length / PLAN_PAGE_SIZE));
  const safePlanPage = Math.min(planPage, planTotalPages);
  const visiblePlanProducts = useMemo(() => {
    if (filteredPlanProducts.length <= PLAN_PAGE_SIZE) return filteredPlanProducts;
    const start = (safePlanPage - 1) * PLAN_PAGE_SIZE;
    return filteredPlanProducts.slice(start, start + PLAN_PAGE_SIZE);
  }, [filteredPlanProducts, safePlanPage]);

  const safeExecution = Array.isArray(monthlyPlanExecution) ? monthlyPlanExecution : [];
  const execTotalPages = Math.max(1, Math.ceil(safeExecution.length / PLAN_PAGE_SIZE));
  const safeExecPage = Math.min(execPage, execTotalPages);
  const visibleExecutionRows = useMemo(() => {
    if (safeExecution.length <= PLAN_PAGE_SIZE) return safeExecution;
    const start = (safeExecPage - 1) * PLAN_PAGE_SIZE;
    return safeExecution.slice(start, start + PLAN_PAGE_SIZE);
  }, [safeExecution, safeExecPage]);

  const [formYearNum, formMonthNum] = useMemo(() => {
    const parts = (formDate || "").split("-");
    return [Number(parts[0]) || new Date().getFullYear(), Number(parts[1]) || 1];
  }, [formDate]);

  const daysInMonthList = useMemo(() => {
    const count = new Date(formYearNum, formMonthNum, 0).getDate();
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [formYearNum, formMonthNum]);

  const monthWeeks = useMemo(
    () => getWeeksInMonth(formYearNum, formMonthNum),
    [formYearNum, formMonthNum]
  );

  const yearWeeks = useMemo(
    () => getYearWeeks(formYearNum),
    [formYearNum]
  );

  const executionSummary = useMemo(() => {
    let totalPlan = 0;
    let totalPlanEq = 0;
    let totalActual = 0;
    let totalActualEq = 0;
    for (const item of safeExecution) {
      totalPlan += Number(item.planQty) || 0;
      totalPlanEq += Number(item.planEqQty) || 0;
      totalActual += Number(item.actualQty) || 0;
      totalActualEq += Number(item.actualEqQty) || 0;
    }
    const overallPercent = totalPlan > 0 && Number.isFinite(totalActual / totalPlan)
      ? Number(((totalActual / totalPlan) * 100).toFixed(1))
      : (totalActual > 0 ? 100 : 0);
    const diffSum = totalActual - totalPlan;

    const selectedWeekObj = yearWeeks.find((w: any) => w.id === executionFilterWeek) || yearWeeks[0];
    const weekLabelPart = selectedWeekObj ? selectedWeekObj.label : `Tuần ${executionFilterWeek}`;

    const planLabel = executionFilterType === "MONTH"
      ? "Tổng Kế Hoạch Tháng"
      : executionFilterType === "WEEK"
        ? `Kế Hoạch ${weekLabelPart}`
        : `Kế Hoạch Ngày ${executionFilterDay}`;

    const actualLabel = executionFilterType === "MONTH"
      ? "Thực Tế Sản Xuất Tháng"
      : executionFilterType === "WEEK"
        ? `Thực Tế ${weekLabelPart}`
        : `Thực Tế Ngày ${executionFilterDay}`;

    return {
      totalPlan,
      totalPlanEq,
      totalActual,
      totalActualEq,
      safePercent: Number.isFinite(overallPercent) ? overallPercent : 0,
      safeDiff: Number.isFinite(diffSum) ? diffSum : 0,
      planLabel,
      actualLabel,
    };
  }, [safeExecution, yearWeeks, executionFilterWeek, executionFilterType, executionFilterDay]);

  return (
    <motion.div
      key="monthly-plan"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      transition={{ duration: 0.2 }}
      className="space-y-6"
    >
      <div className="bg-slate-900/30 p-5 rounded-xl border border-slate-800/60 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 uppercase font-mono">
              <Calendar className="w-5 h-5 text-emerald-400" />
              Kế hoạch sản xuất Tháng
            </h3>
            <p className="text-[11px] text-slate-400 mt-1">Cập nhật KHSX cho từng mã hàng theo ngày</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setSelectedProductToAdd("");
                setIsAddPlanModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white hover:bg-emerald-500 font-bold rounded transition text-xs shadow-sm cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Thêm Kế Hoạch
            </button>
            <button
              onClick={handleExportMonthlyPlan}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white hover:bg-blue-500 font-bold rounded transition text-xs shadow-sm cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Xuất Excel
            </button>

            <label className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-950 text-emerald-400 hover:bg-emerald-900 hover:text-emerald-300 font-bold rounded cursor-pointer transition text-xs border border-emerald-900/50">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Import Excel
              <input type="file" accept=".xlsx, .xls" onChange={handleMonthlyPlanUpload} className="hidden" />
            </label>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-800 rounded-lg overflow-y-auto relative">
          <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
            <thead>
              <tr className="bg-slate-900 text-slate-300 uppercase font-mono text-[10px] tracking-wider">
                <th className="py-2.5 px-3 border-b border-r border-slate-800 sticky top-0 left-0 z-30 bg-slate-900 min-w-[120px] w-[120px] max-w-[120px]">Mã hàng</th>
                <th className="py-2.5 px-3 border-b border-r border-slate-800 sticky top-0 left-[120px] z-30 bg-slate-900 w-10 text-center">Tools</th>
                {DAYS_31.map((day) => (
                  <th key={day} className="py-2.5 px-2 border-b border-r border-slate-800 text-center w-16 min-w-[80px] sticky top-0 z-20 bg-slate-900">
                    {day}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {filteredPlanProducts.length === 0 ? (
                <tr key="empty-monthly-plan">
                  <td colSpan={33} className="py-12 text-center text-slate-400 text-xs font-sans bg-slate-950">
                    Chưa có mã hàng nào trong Kế hoạch tháng. Hãy bấm <strong className="text-emerald-400">"Thêm Kế Hoạch"</strong> hoặc <strong className="text-emerald-400">"Import Excel"</strong> để bắt đầu.
                  </td>
                </tr>
              ) : (
                visiblePlanProducts.map((p: any) => (
                  <MonthlyPlanRow
                    key={p.id}
                    product={p}
                    rowData={currentMonthPlan?.[p.id]}
                    onCellChange={stableCellChange}
                    onClearRow={stableClearRow}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
        {filteredPlanProducts.length > PLAN_PAGE_SIZE && (
          <CompactPaginationBar
            page={safePlanPage}
            totalItems={filteredPlanProducts.length}
            pageSize={PLAN_PAGE_SIZE}
            onPageChange={setPlanPage}
            label="mã hàng"
          />
        )}
      </div>

      {/* BẢNG THEO DÕI THỰC HIỆN KẾ HOẠCH SẢN XUẤT */}
      <div className="bg-slate-900/30 p-5 rounded-xl border border-slate-800/60 space-y-4 shadow-xl">
        <div className="border-b border-slate-800 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 uppercase font-mono">
              <TrendingUp className="w-5 h-5 text-rose-500" />
              Theo dõi Thực hiện Kế hoạch sản xuất Tháng {formMonthNum}/{formYearNum}
            </h3>
            <p className="text-[11px] text-slate-400 mt-1">So sánh Sản lượng lũy kế thực tế so với mục tiêu kế hoạch</p>
          </div>
          <div className="text-[11px] font-mono bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-slate-400">
            Phân xưởng: <strong className="text-rose-500">{filterDivision === "ALL" ? "Tất cả" : filterDivision === "MLN" ? "DCRO" : filterDivision === "RMA" ? "DCRMA (RMA)" : "DCBG"}</strong>
          </div>
        </div>

        {/* Bộ lọc theo ngày, tuần, tháng */}
        <div className="bg-slate-900/40 p-4 rounded-lg border border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-rose-500" />
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider font-mono">Bộ lọc thời gian báo cáo:</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800">
              <button
                onClick={() => setExecutionFilterType("DAY")}
                className={`px-3 py-1 rounded text-xs font-bold font-mono transition-all duration-200 ${
                  executionFilterType === "DAY"
                    ? "bg-rose-600 text-white shadow-md"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Lọc theo Ngày
              </button>
              <button
                onClick={() => setExecutionFilterType("WEEK")}
                className={`px-3 py-1 rounded text-xs font-bold font-mono transition-all duration-200 ${
                  executionFilterType === "WEEK"
                    ? "bg-rose-600 text-white shadow-md"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Lọc theo Tuần
              </button>
              <button
                onClick={() => setExecutionFilterType("MONTH")}
                className={`px-3 py-1 rounded text-xs font-bold font-mono transition-all duration-200 ${
                  executionFilterType === "MONTH"
                    ? "bg-rose-600 text-white shadow-md"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Lọc theo Tháng
              </button>
            </div>

            {executionFilterType === "DAY" && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 font-sans">Chọn ngày:</span>
                <select
                  value={executionFilterDay}
                  onChange={(e) => setExecutionFilterDay(parseInt(e.target.value, 10) || 1)}
                  className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1 text-xs font-bold font-mono text-white focus:border-rose-500 outline-none"
                >
                  {daysInMonthList.map((d) => (
                    <option key={d} value={d}>Ngày {d}</option>
                  ))}
                </select>
              </div>
            )}

            {executionFilterType === "WEEK" && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 font-sans">Chọn tuần:</span>
                <select
                  value={executionFilterWeek}
                  onChange={(e) => setExecutionFilterWeek(parseInt(e.target.value, 10) || 1)}
                  className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1 text-xs font-bold font-mono text-white focus:border-rose-500 outline-none"
                >
                  {monthWeeks.map((item: any) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Tóm tắt nhanh Thực hiện Kế hoạch */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase font-mono font-semibold">{executionSummary.planLabel}</div>
            <div className="text-lg font-black text-white mt-1 font-mono">
              {executionSummary.totalPlan.toLocaleString()} <span className="text-xs text-slate-400 font-normal font-sans">SP</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 font-mono">Quy đổi: {Math.round(executionSummary.totalPlanEq).toLocaleString()} SP</div>
          </div>

          <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase font-mono font-semibold">{executionSummary.actualLabel}</div>
            <div className="text-lg font-black text-emerald-400 mt-1 font-mono">
              {executionSummary.totalActual.toLocaleString()} <span className="text-xs text-emerald-500 font-normal font-sans">SP</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 font-mono">Quy đổi: {Math.round(executionSummary.totalActualEq).toLocaleString()} SP</div>
          </div>

          <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase font-mono font-semibold">Tỷ Lệ Hoàn Thành</div>
            <div className="text-lg font-black text-rose-500 mt-1 font-mono">
              {executionSummary.safePercent}%
            </div>
            <div className="w-full bg-slate-800 rounded-full h-1.5 mt-1.5">
              <div
                className="bg-rose-500 h-1.5 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, executionSummary.safePercent))}%` }}
              />
            </div>
          </div>

          <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-800">
            <div className="text-[10px] text-slate-400 uppercase font-mono font-semibold">Hao Hụt / Vượt Tiến Độ</div>
            <div className={`text-lg font-black mt-1 font-mono ${executionSummary.safeDiff >= 0 ? "text-emerald-400" : "text-rose-500"}`}>
              {executionSummary.safeDiff >= 0 ? `+${executionSummary.safeDiff.toLocaleString()}` : executionSummary.safeDiff.toLocaleString()} <span className="text-xs font-normal font-sans text-slate-400">SP</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 font-sans">So với chỉ tiêu ban đầu</div>
          </div>
        </div>

        {/* Grid Table */}
        <div className="overflow-x-auto border border-slate-800 rounded-lg overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
            <thead>
              <tr className="bg-slate-900 text-slate-300 uppercase font-mono text-[10px] tracking-wider border-b border-slate-800 sticky top-0 z-20">
                <th className="py-3 px-4 font-semibold sticky left-0 z-10 bg-slate-900">Mã hàng</th>
                <th className="py-3 px-4 font-semibold">Tên sản phẩm</th>
                <th className="py-3 px-4 font-semibold text-center">Phân xưởng</th>
                <th className="py-3 px-4 text-right font-semibold">Hệ số QĐ</th>
                <th className="py-3 px-4 text-right font-semibold">Kế hoạch (SP)</th>
                <th className="py-3 px-4 text-right font-semibold">Thực tế (SP)</th>
                <th className="py-3 px-4 text-right font-semibold">Chênh lệch</th>
                <th className="py-3 px-4 font-semibold">Tiến độ hoàn thành</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 bg-slate-950/20">
              {safeExecution.length === 0 ? (
                <tr key="empty-monthly-execution">
                  <td colSpan={8} className="py-12 text-center text-slate-500 italic font-sans bg-slate-950/40">
                    Không có dữ liệu kế hoạch hoặc sản xuất thực tế nào trong tháng này để theo dõi.
                  </td>
                </tr>
              ) : (
                visibleExecutionRows.map((item: any) => (
                  <MonthlyExecutionRow key={item.product.id} item={item} />
                ))
              )}
            </tbody>
          </table>
        </div>
        {safeExecution.length > PLAN_PAGE_SIZE && (
          <CompactPaginationBar
            page={safeExecPage}
            totalItems={safeExecution.length}
            pageSize={PLAN_PAGE_SIZE}
            onPageChange={setExecPage}
            label="mã hàng"
          />
        )}
      </div>
    </motion.div>
  );
};
