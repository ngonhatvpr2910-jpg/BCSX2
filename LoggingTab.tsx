import { YAXIS_DOMAIN, getProductModelCode, isSameProduct, isMockupProductInfo, deduplicateFormModelItems, deduplicateProductDefinitions, EXCEL_STANDARD_SLOTS, getModelSlotActual, calculateModelTotalActual, canonicalizeHourlyActuals, deduplicateAndSortSlots } from "./appUtils";
import { getDraftItemActualUnits, getProductIdentityKey, resolveProductRecord } from "./remainingCalc";
import { SUNHOUSE_LINES, INDUSTRIAL_STANDARDS, SUNHOUSE_PRODUCTS } from "./data";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ComposedChart, ReferenceLine, LabelList
} from 'recharts';
import {
  Database, PlusCircle, Clock, Sparkles, ArrowRight, Trash2, Edit, X, AlertCircle, Activity, Search, RefreshCw, ChevronLeft, ChevronRight, ScanBarcode
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const HOURLY_REPORT_SLOTS = [
  "8h-9h", "9h-10h", "10h-11h", "11h-12h",
  "13h-14h", "14h-15h", "15h-16h", "16h-17h",
  "17h-18h", "18h-19h", "19h-20h"
] as const;

const PaginationBar = React.memo(({
  page,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  unitLabel,
  pageSizeOptions = [25, 50, 100, 200]
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (s: number) => void;
  unitLabel: string;
  pageSizeOptions?: number[];
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 bg-slate-900/50 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-400">
      <div className="flex items-center gap-2 flex-wrap">
        <span>
          Hiển thị <strong className="text-white">{startIdx}–{endIdx}</strong> / <strong className="text-sky-400">{totalItems.toLocaleString()}</strong> {unitLabel}
        </span>
        <span className="text-slate-600">|</span>
        <label className="flex items-center gap-1.5">
          <span>Mỗi trang:</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value) || pageSizeOptions[0])}
            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-white focus:outline-none focus:border-rose-500 cursor-pointer"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-1.5 self-end sm:self-auto">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(1)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          title="Trang đầu"
        >
          «
        </button>
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-0.5"
          title="Trang trước"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Trước
        </button>
        <span className="px-2 text-slate-300">
          Trang <strong className="text-white">{safePage}</strong> / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-0.5"
          title="Trang sau"
        >
          Sau <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(totalPages)}
          className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          title="Trang cuối"
        >
          »
        </button>
      </div>
    </div>
  );
});

const LoggingFormModelRow = React.memo(({
  item,
  idx,
  prodDef,
  delayedWeekly,
  rowRemaining,
  formSlots,
  availableProductsList,
  chosenProductIds,
  isOnlyRow,
  onUpdateItem,
  onUpdateItemHourly,
  onCommitItemHourly,
  onCommitItemDailyPlan,
  onRemoveItem,
}: {
  item: any;
  idx: number;
  prodDef: any;
  delayedWeekly: number;
  rowRemaining: { remaining: number; hasPlan: boolean; detail: string };
  formSlots: string[];
  availableProductsList: any[];
  chosenProductIds: Set<string>;
  isOnlyRow: boolean;
  onUpdateItem: (id: string, updates: any) => void;
  onUpdateItemHourly: (id: string, slot: string, qty: number) => void;
  onCommitItemHourly: (id: string, slot: string, qty?: number) => void;
  onCommitItemDailyPlan: (id: string, val: number) => void;
  onRemoveItem: (id: string) => void;
}) => {
  const modelActual = useMemo(() => {
    return getDraftItemActualUnits(item, formSlots);
  }, [formSlots, item.hourlyActuals]);

  const { remaining, hasPlan, detail } = rowRemaining;

  return (
    <tr className="hover:bg-slate-900/50 transition">
      {/* 1. Model */}
      <td className="py-0.5 px-1 sticky left-0 bg-slate-950/95 z-10 text-left border-r border-slate-800 min-w-[130px] w-[130px] shadow-sm">
        <div className="flex gap-1 items-center w-full">
          <span className="text-slate-500 font-bold ml-1 shrink-0 select-none whitespace-nowrap">{idx + 1}.</span>
          {(() => {
            const hasDirectMatch = availableProductsList.some((prod: any) => prod.id === item.productId);
            const hasDefMatch = Boolean(prodDef?.id && availableProductsList.some((prod: any) => prod.id === prodDef.id));
            const selectedValue = hasDirectMatch ? item.productId : (hasDefMatch ? prodDef.id : item.productId);
            const fallbackLabel = getProductModelCode(prodDef?.name || item.productId, prodDef?.code || item.productId) || prodDef?.code || item.productId;
            const selectedIsMockup = isMockupProductInfo(prodDef?.name, prodDef?.code || item.productId);
            return (
              <div className="flex flex-col w-full min-w-0">
                <select
                  value={selectedValue}
                  onChange={(e) => onUpdateItem(item.id, { productId: e.target.value })}
                  title={`${prodDef?.code || item.productId} — ${prodDef?.name || fallbackLabel} (HS ${Number(prodDef?.factor || 1).toFixed(2)})`}
                  className={`w-full bg-transparent border-0 font-bold focus:ring-0 outline-none cursor-pointer whitespace-nowrap text-[13px] py-0.5 font-mono ${selectedIsMockup ? "text-amber-300" : "text-white"}`}
                >
                  {!hasDirectMatch && !hasDefMatch && (
                    <option key={`fallback-${item.productId}`} value={item.productId} className="bg-slate-900 text-amber-300">
                      {fallbackLabel}
                    </option>
                  )}
                  {availableProductsList.map((prod: any) => {
                    const isChosenElsewhere = selectedValue !== prod.id && chosenProductIds.has(prod.id);
                    const isMockup = isMockupProductInfo(prod.name, prod.code);
                    return (
                      <option
                        key={prod.id}
                        value={prod.id}
                        disabled={isChosenElsewhere}
                        className={isChosenElsewhere ? "bg-slate-950 text-slate-500 italic" : "bg-slate-900 text-white"}
                      >
                        {getProductModelCode(prod.name, prod.code)}{isMockup ? " (Mô hình)" : ""} {isChosenElsewhere ? "(Đã có trong bảng)" : ""}
                      </option>
                    );
                  })}
                </select>
                {selectedIsMockup && (
                  <span
                    className="text-[9px] leading-tight text-amber-400 font-semibold whitespace-nowrap truncate"
                    title={`Đang chọn mã MÔ HÌNH (${prodDef?.code || item.productId}, HS ${Number(prodDef?.factor || 1).toFixed(2)}). Kiểm tra lại nếu đây là máy thành phẩm.`}
                  >
                    ⚠ Mô hình · HS {Number(prodDef?.factor || 1).toFixed(2)}
                  </span>
                )}
              </div>
            );
          })()}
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
            const parsedVal = raw === "" ? undefined : Math.max(0, parseInt(raw, 10) || 0);
            onUpdateItem(item.id, { delayedWeeklyQty: parsedVal === 0 ? undefined : parsedVal });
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
            onUpdateItem(item.id, { dailyPlan: raw === "" ? 0 : parseInt(raw, 10) || 0 });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.target as HTMLInputElement).blur();
              const raw = (e.target as HTMLInputElement).value;
              onCommitItemDailyPlan(item.id, raw === "" ? 0 : parseInt(raw, 10) || 0);
            }
          }}
          onBlur={(e) => {
            const raw = e.target.value;
            onCommitItemDailyPlan(item.id, raw === "" ? 0 : parseInt(raw, 10) || 0);
          }}
          className="w-full h-full min-h-[26px] bg-transparent text-center focus:bg-slate-900 focus:outline-none font-bold text-amber-400 placeholder-slate-700 text-[11.5px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          placeholder="-"
          title="KHSX Ngày (nhấn ENTER để lưu)"
        />
      </td>

      {/* 4. Thực Hiện */}
      <td className="py-0.5 px-0.5 border-r border-slate-800 text-center font-bold text-white min-w-[50px] w-[50px] text-[11.5px]" title="Thực hiện = Tổng sản lượng các khung giờ">
        {modelActual > 0 ? modelActual : "-"}
      </td>

      {/* 5. Còn Lại */}
      <td className="py-0.5 px-0.5 border-r border-slate-800 text-center font-bold text-sky-400 min-w-[50px] w-[50px] text-[11.5px]" title={detail}>
        {hasPlan ? remaining : "-"}
      </td>

      {/* 6. HSQĐ */}
      <td className="py-0.5 px-0.5 border-r border-slate-800 text-cyan-500 font-bold min-w-[44px] w-[44px] text-center text-[11px]">
        {prodDef.factor ? prodDef.factor.toFixed(2) : "1.00"}
      </td>

      {/* 7. Sản lượng theo múi giờ */}
      {formSlots.map((slot) => {
        const slotVal = getModelSlotActual(item.hourlyActuals, slot);
        return (
          <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
            <input
              type="number"
              min={0}
              value={slotVal > 0 ? slotVal : ""}
              onChange={(e) => {
                const raw = e.target.value;
                onUpdateItemHourly(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  (e.target as HTMLInputElement).blur();
                  const raw = (e.target as HTMLInputElement).value;
                  onCommitItemHourly(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
                }
              }}
              onBlur={(e) => {
                const raw = e.target.value;
                onCommitItemHourly(item.id, slot, raw === "" ? 0 : parseInt(raw, 10) || 0);
              }}
              className="w-full h-full min-h-[26px] bg-transparent text-center focus:bg-slate-900 focus:outline-none font-bold text-white placeholder-slate-700 text-[11.5px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="-"
              title={`Sản lượng khung giờ ${slot}`}
            />
          </td>
        );
      })}

      {/* 8. Tổng sản lượng */}
      <td className="py-0.5 px-0.5 font-bold text-emerald-400 border-r border-slate-800 bg-slate-900/30 min-w-[62px] w-[62px] text-center text-[11.5px]" title="Tổng sản lượng = Sum(Khung giờ)">
        {modelActual > 0 ? modelActual : "-"}
      </td>

      {/* 9. Xóa */}
      <td className="py-0.5 px-0.5 text-center w-7 min-w-[28px]">
        <button
          type="button"
          onClick={() => onRemoveItem(item.id || item.productId)}
          className="text-rose-500 hover:text-rose-400 hover:bg-rose-950/50 p-0.5 rounded transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          disabled={isOnlyRow}
          title={isOnlyRow ? "Cần giữ ít nhất 1 model trong bảng" : "Xóa model này khỏi bảng"}
        >
          <Trash2 className="w-3.5 h-3.5 mx-auto" />
        </button>
      </td>
    </tr>
  );
});

const WorkerInputRow = React.memo(({
  label,
  textClass,
  workersMap,
  totalCount,
  formSlots,
  onUpdateSlot,
  onCommit,
}: {
  label: string;
  textClass: string;
  workersMap: Record<string, number>;
  totalCount: number;
  formSlots: string[];
  onUpdateSlot: (slot: string, value: number) => void;
  onCommit: () => void;
}) => (
  <tr className="bg-slate-900/40">
    <td className={`py-0.5 px-1.5 text-left ${textClass} font-bold border-r border-slate-800 sticky left-0 bg-slate-900/90 z-10 whitespace-nowrap text-[10px] min-w-[130px] w-[130px] shadow-sm`}>
      {label}
    </td>
    <td colSpan={5} className="border-r border-slate-800 bg-slate-900/40"></td>
    {formSlots.map((slot) => (
      <td key={slot} className="p-0 border-r border-slate-800 min-w-[45px] w-[45px]">
        <input
          type="number"
          min={0}
          step="0.01"
          value={workersMap[slot] !== undefined && !Number.isNaN(workersMap[slot]) && workersMap[slot] !== 0 ? workersMap[slot] : ""}
          placeholder="0"
          onChange={(e) => {
            const raw = e.target.value;
            onUpdateSlot(slot, raw === "" ? 0 : parseFloat(raw) || 0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              (e.target as HTMLInputElement).blur();
              onCommit();
            }
          }}
          onBlur={onCommit}
          className={`w-full h-full min-h-[24px] bg-transparent text-center ${textClass} font-bold focus:bg-slate-800 focus:outline-none text-[11px] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
        />
      </td>
    ))}
    <td className={`border-r border-slate-800 ${textClass} font-bold text-center min-w-[62px] w-[62px] text-[11px]`}>{totalCount || 0}</td>
    <td className="w-7 min-w-[28px]"></td>
  </tr>
));

const LogRecordRow = React.memo(({
  log,
  monthTarget,
  onEdit,
  onDelete,
}: {
  log: any;
  monthTarget: number;
  onEdit: (date: string, shift: string) => void;
  onDelete: (id: string) => void;
}) => {
  const { slotBadges, totalUnits } = useMemo(() => {
    const cleanHourly = log.hourlyActuals ? canonicalizeHourlyActuals(log.hourlyActuals) : null;
    const sortedSlots = cleanHourly ? deduplicateAndSortSlots(Object.keys(cleanHourly)) : [];
    const badges: Array<{ slot: string; val: number }> = [];
    if (cleanHourly) {
      for (const slot of sortedSlots) {
        const val = cleanHourly[slot];
        if (val !== undefined && val !== null && val > 0) {
          badges.push({ slot, val });
        }
      }
    }
    const units = calculateModelTotalActual(log.hourlyActuals) || log.actualUnits || 0;
    return { slotBadges: badges, totalUnits: units };
  }, [log.hourlyActuals, log.actualUnits]);

  const eqUnits = Math.round(totalUnits * (log.equivalentFactor || 1));

  return (
    <tr className="hover:bg-slate-900 transition text-slate-300">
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
        {slotBadges.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1 max-w-[280px]">
            {slotBadges.map(({ slot, val }) => (
              <span
                key={slot}
                className="text-[9px] bg-slate-950 px-1.5 py-0.2 rounded border border-slate-800 text-slate-400 font-mono"
                title={`Khung giờ ${slot}: ${val}`}
              >
                {slot}: <span className="text-sky-400 font-extrabold">{val}</span>
              </span>
            ))}
          </div>
        )}
      </td>
      <td className="py-3 px-3 text-right font-mono font-medium text-white">{totalUnits}</td>
      <td className="py-3 px-3 text-right font-mono text-cyan-500 font-bold">x{log.equivalentFactor || 0}</td>
      <td className="py-3 px-3 text-right font-mono font-bold text-white">{eqUnits}</td>
      <td className="py-3 px-3 text-right font-mono">{log.workersCount || 0}</td>
      <td className="py-3 px-3 text-center">
        <span className={`inline-block font-mono font-bold px-1.5 py-0.2 rounded text-[10px] ${
          Number(log.laborProductivityPercent) >= monthTarget
            ? "bg-emerald-950 text-emerald-400 border border-emerald-800"
            : "bg-amber-950 text-amber-400 border border-amber-800"
        }`}>
          {(Number(log.laborProductivityPercent) || 0).toFixed(1)}%
        </span>
      </td>
      <td className="py-3 px-3 text-center">
        <div className="flex items-center justify-center gap-1">
          <button
            onClick={() => onEdit(log.date, log.shift)}
            className="p-1 text-slate-400 hover:text-cyan-500 rounded hover:bg-sky-950 bg-transparent border border-transparent transition cursor-pointer"
            title="Chỉnh sửa nhật ký này"
          >
            <Edit className="w-4 h-4 inline-block" />
          </button>
          <button
            onClick={() => onDelete(log.id)}
            className="p-1 text-slate-400 hover:text-rose-500 rounded hover:bg-rose-950 bg-transparent border border-transparent transition cursor-pointer"
            title="Xóa dòng nhật ký"
          >
            <Trash2 className="w-4 h-4 inline-block" />
          </button>
        </div>
      </td>
    </tr>
  );
});

const HourlyMatrixRow = React.memo(({
  log,
  monthTarget,
}: {
  log: any;
  monthTarget: number;
}) => {
  const { slotValues, totalUnits } = useMemo(() => {
    const vals = HOURLY_REPORT_SLOTS.map((slot) => getModelSlotActual(log.hourlyActuals, slot));
    const units = calculateModelTotalActual(log.hourlyActuals) || log.actualUnits || 0;
    return { slotValues: vals, totalUnits: units };
  }, [log.hourlyActuals, log.actualUnits]);

  const prodPct = Number(log.laborProductivityPercent) || 0;

  return (
    <tr className="hover:bg-slate-900 transition text-slate-300">
      <td className="py-2.5 px-3">
        <div className="text-white font-medium font-sans text-[11.5px] whitespace-normal break-words max-w-[250px]" title={log.productName}>
          {log.productName}
        </div>
        <div className="text-[9px] text-slate-500 font-mono">
          {log.date} | {log.lineName} | {log.shift.split(" ")[0]}
        </div>
      </td>
      {slotValues.map((v, i) => (
        <td key={HOURLY_REPORT_SLOTS[i]} className="py-2.5 px-1.5 text-center bg-slate-950 text-sky-400 font-bold border-r border-slate-900">
          {v > 0 ? v : <span className="text-slate-700 font-normal text-[10px]">-</span>}
        </td>
      ))}
      <td className="py-2.5 px-2 text-right font-bold text-white text-[11px]">{totalUnits}</td>
      <td className="py-2.5 px-2.5 text-center">
        <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
          prodPct >= monthTarget
            ? "bg-emerald-950/60 text-emerald-400 border-emerald-900/50"
            : "bg-amber-950/60 text-amber-400 border-amber-900/50"
        }`}>
          {prodPct.toFixed(0)}%
        </span>
      </td>
    </tr>
  );
});

const DailySummaryRow = React.memo(({
  summary,
  monthTarget,
}: {
  summary: any;
  monthTarget: number;
}) => (
  <tr className="hover:bg-slate-900 transition text-slate-300">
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
        {summary.uniqueLines.map((l: string) => (
          <span key={l} className="text-slate-300 font-semibold">• {l}</span>
        ))}
      </div>
    </td>
    <td className="py-3.5 px-3">
      <div className="flex flex-wrap gap-1 max-w-[190px]">
        {summary.uniqueProducts.map((p: string) => (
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
        Number(summary.avgProductivity) >= monthTarget
          ? "bg-emerald-950/80 text-emerald-400 border-emerald-900/50"
          : "bg-amber-950/80 text-amber-400 border-amber-900/50"
      }`}>
        {(Number(summary.avgProductivity) || 0).toFixed(1)}%
      </span>
    </td>
  </tr>
));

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
  getFormRowRemaining,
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
  const [showFormHourlyChart, setShowFormHourlyChart] = useState(false);

  // Pagination state (keeps production_logs unlimited while bounding DOM rows)
  const [recordsPage, setRecordsPage] = useState(1);
  const [recordsPageSize, setRecordsPageSize] = useState(50);
  const [hourlyPage, setHourlyPage] = useState(1);
  const [hourlyPageSize, setHourlyPageSize] = useState(50);
  const [dailyPage, setDailyPage] = useState(1);
  const [dailyPageSize, setDailyPageSize] = useState(30);

  // Keep latest handlers in a ref so memoized row components never rerender due to unstable callback identity
  const handlersRef = useRef({
    handleUpdateItem,
    handleUpdateItemHourly,
    handleCommitItemHourly,
    handleCommitItemDailyPlan,
    handleRemoveItem,
    handleUpdateOfficialWorkerRO,
    handleUpdateSeasonalWorkerRO,
    handleUpdateOfficialWorkerRMA,
    handleUpdateSeasonalWorkerRMA,
    handleUpdateOfficialWorkerBG,
    handleUpdateSeasonalWorkerBG,
    handleCommitWorkerDraft,
    handleEditLog,
    handleDeleteLog,
  });
  handlersRef.current = {
    handleUpdateItem,
    handleUpdateItemHourly,
    handleCommitItemHourly,
    handleCommitItemDailyPlan,
    handleRemoveItem,
    handleUpdateOfficialWorkerRO,
    handleUpdateSeasonalWorkerRO,
    handleUpdateOfficialWorkerRMA,
    handleUpdateSeasonalWorkerRMA,
    handleUpdateOfficialWorkerBG,
    handleUpdateSeasonalWorkerBG,
    handleCommitWorkerDraft,
    handleEditLog,
    handleDeleteLog,
  };

  const stableUpdateItem = useCallback((id: string, updates: any) => handlersRef.current.handleUpdateItem?.(id, updates), []);
  const stableUpdateItemHourly = useCallback((id: string, slot: string, qty: number) => handlersRef.current.handleUpdateItemHourly?.(id, slot, qty), []);
  const stableCommitItemHourly = useCallback((id: string, slot: string, qty?: number) => handlersRef.current.handleCommitItemHourly?.(id, slot, qty), []);
  const stableCommitItemDailyPlan = useCallback((id: string, val: number) => handlersRef.current.handleCommitItemDailyPlan?.(id, val), []);
  const stableRemoveItem = useCallback((id: string) => handlersRef.current.handleRemoveItem?.(id), []);
  const stableUpdateOfficialRO = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateOfficialWorkerRO?.(slot, v), []);
  const stableUpdateSeasonalRO = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateSeasonalWorkerRO?.(slot, v), []);
  const stableUpdateOfficialRMA = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateOfficialWorkerRMA?.(slot, v), []);
  const stableUpdateSeasonalRMA = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateSeasonalWorkerRMA?.(slot, v), []);
  const stableUpdateOfficialBG = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateOfficialWorkerBG?.(slot, v), []);
  const stableUpdateSeasonalBG = useCallback((slot: string, v: number) => handlersRef.current.handleUpdateSeasonalWorkerBG?.(slot, v), []);
  const stableCommitWorkerDraft = useCallback(() => handlersRef.current.handleCommitWorkerDraft?.(), []);
  const stableEditLog = useCallback((date: string, shift: string) => handlersRef.current.handleEditLog?.(date, shift), []);
  const stableDeleteLog = useCallback((id: string) => handlersRef.current.handleDeleteLog?.(id), []);

  // Reset table pagination when filters change
  useEffect(() => {
    setRecordsPage(1);
    setHourlyPage(1);
    setDailyPage(1);
  }, [recordsFilterDate, filterDivision]);

  // Pre-indexed O(1) product lookup (uses resolveProductRecord to keep mockup MMKRO/MMLN, finished good RMV, and RMA strictly separate)
  const productLookup = useMemo(() => {
    const safeProducts = products || [];

    const resolveMeta = (productId: string) => {
      const inProductsOnly = resolveProductRecord(productId, safeProducts);
      const matched = inProductsOnly || resolveProductRecord(productId, SUNHOUSE_PRODUCTS);
      const prod = matched || {
        id: productId,
        code: productId,
        name: getProductModelCode(productId) || productId,
        group: filterDivision === "ALL" ? "MLN" : filterDivision,
        factor: 1,
      };
      const isRMA = !!prod && (
        prod.group === "RMA" ||
        (prod.group === "MLN" && (
          String(prod.name || "").toLowerCase().includes("rma") ||
          String(prod.code || "").toLowerCase().includes("rma") ||
          String(prod.id || "").toLowerCase().includes("rma")
        ))
      );
      return { prod, inProductsOnly, isRMA, factor: Number(prod?.factor) || 1 };
    };

    const metaCache = new Map<string, ReturnType<typeof resolveMeta>>();
    return (productId: string) => {
      let cached = metaCache.get(productId);
      if (!cached) {
        cached = resolveMeta(productId);
        metaCache.set(productId, cached);
      }
      return cached;
    };
  }, [products, filterDivision]);

  const activeFormModelItems = useMemo(() => {
    return deduplicateFormModelItems(formModelItems || [], products || []);
  }, [formModelItems, products]);

  const availableProductsList = useMemo(() => {
    const available = (products || []).filter((prod: any) => filterDivision === "ALL" || prod.group === filterDivision);
    return [...available].sort((a: any, b: any) =>
      getProductModelCode(a.name).localeCompare(getProductModelCode(b.name))
    );
  }, [products, filterDivision]);

  const chosenProductIdsKey = useMemo(
    () => (activeFormModelItems || []).map((it: any) => it.productId).join("|"),
    [activeFormModelItems]
  );

  const chosenProductIds = useMemo(() => {
    return new Set(chosenProductIdsKey ? chosenProductIdsKey.split("|") : []);
  }, [chosenProductIdsKey]);

  const chosenProductCanonicalKeys = useMemo(() => {
    const s = new Set<string>();
    (chosenProductIdsKey ? chosenProductIdsKey.split("|") : []).forEach((pid) => {
      const k = getProductIdentityKey(pid, products);
      if (k) s.add(k);
    });
    return s;
  }, [chosenProductIdsKey, products]);

  // Filtered editable rows + precomputed metadata so row components stay memoized
  const visibleFormRows = useMemo(() => {
    const rows: Array<{
      item: any;
      prodDef: any;
      delayedWeekly: number;
      rowRemaining: { remaining: number; hasPlan: boolean; detail: string };
    }> = [];
    for (const item of activeFormModelItems) {
      const { prod, inProductsOnly } = productLookup(item.productId);
      if (filterDivision !== "ALL" && inProductsOnly && inProductsOnly.group !== filterDivision) continue;
      if (!prod) continue;
      const hasOverride =
        item.delayedWeeklyQty !== undefined &&
        item.delayedWeeklyQty !== null &&
        Number(item.delayedWeeklyQty) > 0;
      const netPastBalance = hasOverride
        ? Number(item.delayedWeeklyQty) || 0
        : (getPrevDayNetBalance ? (getPrevDayNetBalance(item.productId, formDate, item) || 0) : 0);
      const delayedWeekly = Math.max(
        0,
        hasOverride
          ? Number(item.delayedWeeklyQty) || 0
          : (getPrevDayLeftover ? (getPrevDayLeftover(item.productId, formDate, item) || 0) : Math.max(0, netPastBalance))
      );
      rows.push({ item, prodDef: prod, delayedWeekly, rowRemaining: getFormRowRemaining(item) });
    }
    return rows;
  }, [activeFormModelItems, filterDivision, productLookup, getPrevDayLeftover, getPrevDayNetBalance, getFormRowRemaining, formDate]);

  // Single-pass summary computation across all slots (replaces ~150 repeated linear scans per keystroke)
  const slotSummaryStats = useMemo(() => {
    const hourlyStd = INDUSTRIAL_STANDARDS.standardQtyPerManday / 8;
    const slotCount = formSlots.length || 1;
    const safePlanQty = Number(displayTotalPlanQty) || 0;
    const hourlyPlan = safePlanQty / slotCount;

    const activeMetaList = activeFormModelItems.map((item: any) => ({
      hourlyActuals: item.hourlyActuals || {},
      meta: productLookup(item.productId),
    }));
    const rawMetaList = (formModelItems || []).map((item: any) => ({
      hourlyActuals: item.hourlyActuals || {},
      meta: productLookup(item.productId),
    }));

    return formSlots.map((slot: string) => {
      let totalQty = 0;
      for (let i = 0; i < activeMetaList.length; i++) {
        const entry = activeMetaList[i];
        if (filterDivision === "ALL" || entry.meta.prod?.group === filterDivision) {
          totalQty += Number(entry.hourlyActuals[slot]) || 0;
        }
      }

      let rawActual = 0;
      let sumEq = 0;
      let sumEqROStrict = 0;
      let sumEqROAllMln = 0;
      let sumEqBG = 0;
      let sumEqRMA = 0;
      let sumEqCombined = 0;

      for (let i = 0; i < rawMetaList.length; i++) {
        const { hourlyActuals, meta } = rawMetaList[i];
        const qty = Number(hourlyActuals[slot]) || 0;
        if (qty === 0) continue;
        const prod = meta.prod;
        const eq = Math.round(qty * meta.factor);
        sumEqCombined += eq;
        if (filterDivision === "ALL" || prod?.group === filterDivision) {
          rawActual += qty;
          sumEq += eq;
        }
        if (prod?.group === "MLN") {
          sumEqROAllMln += eq;
          if (!meta.isRMA) sumEqROStrict += eq;
        }
        if (prod?.group === "BG") {
          sumEqBG += eq;
        }
        if (meta.isRMA) {
          sumEqRMA += eq;
        }
      }

      let completionRate = 0;
      if (hourlyPlan > 0 && Number.isFinite(rawActual / hourlyPlan)) {
        completionRate = Number(((rawActual / hourlyPlan) * 100).toFixed(1));
      }

      const workersRO = (formOfficialWorkersRO[slot] || 0) + (formSeasonalWorkersRO[slot] || 0);
      const workersRMA = (formOfficialWorkersRMA[slot] || 0) + (formSeasonalWorkersRMA[slot] || 0);
      const workersBG = (formOfficialWorkersBG[slot] || 0) + (formSeasonalWorkersBG[slot] || 0);
      const workersCombined = workersRO + workersBG + workersRMA;

      const prodRO = workersRO > 0 ? Number(((sumEqROAllMln / (workersRO * hourlyStd)) * 100).toFixed(1)) : 0;
      const prodRMA = workersRMA > 0 ? Number(((sumEqRMA / (workersRMA * hourlyStd)) * 100).toFixed(1)) : 0;
      const prodBG = workersBG > 0 ? Number(((sumEqBG / (workersBG * hourlyStd)) * 100).toFixed(1)) : 0;
      const prodCombined = workersCombined > 0 ? Number(((sumEqCombined / (workersCombined * hourlyStd)) * 100).toFixed(1)) : 0;

      return {
        slot,
        totalQty,
        sumEq,
        sumEqROStrict,
        sumEqBG,
        sumEqRMA,
        completionRate,
        workersRO,
        workersRMA,
        workersBG,
        workersCombined,
        prodRO,
        prodRMA,
        prodBG,
        prodCombined,
      };
    });
  }, [
    formSlots,
    activeFormModelItems,
    formModelItems,
    filterDivision,
    productLookup,
    displayTotalPlanQty,
    formOfficialWorkersRO,
    formSeasonalWorkersRO,
    formOfficialWorkersRMA,
    formSeasonalWorkersRMA,
    formOfficialWorkersBG,
    formSeasonalWorkersBG,
  ]);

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
      const pKey = getProductIdentityKey(p, products);
      return !chosenProductCanonicalKeys.has(pKey);
    });
  }, [formDate, monthlyPlan, products, filterDivision, chosenProductCanonicalKeys, getPrevDayLeftover]);

  const displayTotalDelayedQty = useMemo(() => {
    return visibleFormRows.reduce((sum, row) => sum + row.delayedWeekly, 0);
  }, [visibleFormRows]);

  // Paginated records slice
  const recordsTotalPages = Math.max(1, Math.ceil(displayProductionLogs.length / recordsPageSize));
  const safeRecordsPage = Math.min(recordsPage, recordsTotalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safeRecordsPage - 1) * recordsPageSize;
    return displayProductionLogs.slice(start, start + recordsPageSize);
  }, [displayProductionLogs, safeRecordsPage, recordsPageSize]);

  // Filtered + paginated hourly logs slice
  const filteredHourlyLogs = useMemo(() => {
    return (productionLogs || []).filter((log: any) => {
      const matchDate = recordsFilterDate === "ALL" || log.date === recordsFilterDate;
      const matchDivision = filterDivision === "ALL" || log.productGroup === filterDivision;
      return matchDate && matchDivision;
    });
  }, [productionLogs, recordsFilterDate, filterDivision]);

  const hourlyTotalPages = Math.max(1, Math.ceil(filteredHourlyLogs.length / hourlyPageSize));
  const safeHourlyPage = Math.min(hourlyPage, hourlyTotalPages);
  const paginatedHourlyLogs = useMemo(() => {
    const start = (safeHourlyPage - 1) * hourlyPageSize;
    return filteredHourlyLogs.slice(start, start + hourlyPageSize);
  }, [filteredHourlyLogs, safeHourlyPage, hourlyPageSize]);

  const hourlyChartTotals = useMemo(() => {
    let totalQty = 0;
    let totalEq = 0;
    for (const curr of hourlyChartData || []) {
      totalQty += curr["Sản lượng (Cái)"] || 0;
      totalEq += curr["Quy đổi (SP)"] || 0;
    }
    return { totalQty, totalEq };
  }, [hourlyChartData]);

  // Paginated daily summaries slice
  const dailyTotalPages = Math.max(1, Math.ceil(displayDailySummaries.length / dailyPageSize));
  const safeDailyPage = Math.min(dailyPage, dailyTotalPages);
  const paginatedDailySummaries = useMemo(() => {
    const start = (safeDailyPage - 1) * dailyPageSize;
    return displayDailySummaries.slice(start, start + dailyPageSize);
  }, [displayDailySummaries, safeDailyPage, dailyPageSize]);

  // Only filter modal products while modal is open
  const filteredModalProducts = useMemo(() => {
    if (!isAddModelModalOpen) return [];
    const query = modelSearchQuery.trim().toUpperCase();
    const uniqueProducts = deduplicateProductDefinitions(products);
    return uniqueProducts
      .filter((p: any) => modelModalDivision === "ALL" || p.group === modelModalDivision)
      .filter((p: any) => {
        if (!query) return true;
        const modelCode = getProductModelCode(p.name, p.code).toUpperCase();
        const code = (p.code || "").toUpperCase();
        const name = (p.name || "").toUpperCase();
        return modelCode.includes(query) || code.includes(query) || name.includes(query);
      })
      .sort((a: any, b: any) => getProductModelCode(a.name, a.code).localeCompare(getProductModelCode(b.name, b.code)));
  }, [isAddModelModalOpen, products, modelModalDivision, modelSearchQuery]);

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
                          {visibleFormRows.map((row, idx) => (
                            <LoggingFormModelRow
                              key={`model-row-${row.item.id || row.item.productId}`}
                              item={row.item}
                              idx={idx}
                              prodDef={row.prodDef}
                              delayedWeekly={row.delayedWeekly}
                              rowRemaining={row.rowRemaining}
                              formSlots={formSlots}
                              availableProductsList={availableProductsList}
                              chosenProductIds={chosenProductIds}
                              isOnlyRow={activeFormModelItems.length === 1}
                              onUpdateItem={stableUpdateItem}
                              onUpdateItemHourly={stableUpdateItemHourly}
                              onCommitItemHourly={stableCommitItemHourly}
                              onCommitItemDailyPlan={stableCommitItemDailyPlan}
                              onRemoveItem={stableRemoveItem}
                            />
                          ))}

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
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center font-bold text-sky-600 dark:text-sky-400 min-w-[50px] w-[50px]" title="Tổng SL còn lại theo KHSX tháng của các model trong nhật ký">
                              {visibleFormRows.some(row => row.rowRemaining.hasPlan) ? displayTotalRemainingQty : "-"}
                            </td>
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 min-w-[44px] w-[44px]">
                              -
                            </td>
                            {slotSummaryStats.map(st => (
                              <td key={st.slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 min-w-[45px] w-[45px] text-center font-bold">{st.totalQty || 0}</td>
                            ))}
                            <td className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-blue-700 dark:text-blue-400 font-bold text-center min-w-[62px] w-[62px]">{(Number(displayTotalActualQty) || 0)}</td>
                            <td className="w-7 min-w-[28px]"></td>
                          </tr>

                          {/* Equivalent Qty */}
                          <tr key="equivalent-qty-row" className="bg-slate-50 dark:bg-slate-900/80 font-bold text-blue-700 dark:text-blue-400 text-[11px] border-t border-slate-200 dark:border-slate-800">
                            <td className="py-1 px-1.5 text-left sticky left-0 z-20 whitespace-nowrap text-blue-700 dark:text-blue-400 bg-slate-50 dark:bg-slate-900/80 border-r border-slate-300 dark:border-slate-800 min-w-[130px] w-[130px] shadow-sm">
                              Tổng sản phẩm quy đổi (SP)
                            </td>
                            <td colSpan={5} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center text-slate-400 font-normal">-</td>
                            {slotSummaryStats.map(st => (
                              <td key={st.slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-blue-700 dark:text-blue-400 font-bold">{st.sumEq || 0}</td>
                            ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{st.sumEqROStrict || 0}</td>
                              ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{st.sumEqBG || 0}</td>
                              ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-0.5 px-0.5 border-r border-slate-300 dark:border-slate-800 text-center min-w-[45px] w-[45px]">{st.sumEqRMA || 0}</td>
                              ))}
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
                            {slotSummaryStats.map(st => {
                              const safePlanQty = Number(displayTotalPlanQty) || 0;
                              const rate = st.completionRate;
                              return (
                                <td key={st.slot} className={`py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center font-bold ${rate >= 100 ? "text-emerald-500" : rate > 0 ? "text-amber-500" : "text-rose-500"}`}>
                                  {safePlanQty > 0 ? `${Number.isFinite(rate) ? rate : 0}%` : "-"}
                                </td>
                              );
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-emerald-500 font-bold">
                                  {st.prodRO > 0 ? `${st.prodRO}%` : "-"}
                                </td>
                              ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-amber-500 font-bold">
                                  {st.prodRMA > 0 ? `${st.prodRMA}%` : "-"}
                                </td>
                              ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-1 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-sky-500 font-bold">
                                  {st.prodBG > 0 ? `${st.prodBG}%` : "-"}
                                </td>
                              ))}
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
                              {slotSummaryStats.map(st => (
                                <td key={st.slot} className="py-1.5 px-0.5 border-r border-slate-300 dark:border-slate-800 min-w-[45px] w-[45px] text-center text-rose-500 font-bold">
                                  {st.prodCombined > 0 ? `${st.prodCombined}%` : "-"}
                                </td>
                              ))}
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

                              <WorkerInputRow
                                label="↳ NS CHÍNH THỨC RO"
                                textClass="text-rose-300"
                                workersMap={formOfficialWorkersRO}
                                totalCount={formOfficialCountRO}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateOfficialRO}
                                onCommit={stableCommitWorkerDraft}
                              />

                              <WorkerInputRow
                                label="↳ NS THỜI VỤ RO"
                                textClass="text-amber-300"
                                workersMap={formSeasonalWorkersRO}
                                totalCount={formSeasonalCountRO}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateSeasonalRO}
                                onCommit={stableCommitWorkerDraft}
                              />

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

                              <WorkerInputRow
                                label="↳ NS CHÍNH THỨC RMA"
                                textClass="text-rose-300"
                                workersMap={formOfficialWorkersRMA}
                                totalCount={formOfficialCountRMA}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateOfficialRMA}
                                onCommit={stableCommitWorkerDraft}
                              />

                              <WorkerInputRow
                                label="↳ NS THỜI VỤ RMA"
                                textClass="text-amber-300"
                                workersMap={formSeasonalWorkersRMA}
                                totalCount={formSeasonalCountRMA}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateSeasonalRMA}
                                onCommit={stableCommitWorkerDraft}
                              />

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

                              <WorkerInputRow
                                label="↳ NS CHÍNH THỨC BG"
                                textClass="text-rose-300"
                                workersMap={formOfficialWorkersBG}
                                totalCount={formOfficialCountBG}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateOfficialBG}
                                onCommit={stableCommitWorkerDraft}
                              />

                              <WorkerInputRow
                                label="↳ NS THỜI VỤ BG"
                                textClass="text-amber-300"
                                workersMap={formSeasonalWorkersBG}
                                totalCount={formSeasonalCountBG}
                                formSlots={formSlots}
                                onUpdateSlot={stableUpdateSeasonalBG}
                                onCommit={stableCommitWorkerDraft}
                              />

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

                    {/* Hourly Productivity Chart (lazy-rendered to keep 15-hour table typing instant) */}
                    {formSlots.length > 0 && (
                      <div className="border border-slate-800 rounded-lg p-3 bg-slate-900/30">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-[11px] font-bold text-slate-300 uppercase flex items-center gap-1.5">
                            <Activity className="w-3.5 h-3.5 text-rose-500" />
                            Biểu đồ NSLĐ từng khung giờ
                          </h4>
                          <button
                            type="button"
                            onClick={() => setShowFormHourlyChart((prev) => !prev)}
                            className="px-2.5 py-1 rounded border border-slate-700 bg-slate-950 hover:bg-slate-800 text-[11px] font-semibold text-sky-400 cursor-pointer transition"
                          >
                            {showFormHourlyChart ? "Ẩn biểu đồ" : "Hiện biểu đồ NSLĐ theo giờ"}
                          </button>
                        </div>
                        {showFormHourlyChart && (
                        <div className="h-[360px] w-full min-w-0 mt-3">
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
                        )}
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
                              paginatedRecords.map((log: any) => (
                                <LogRecordRow
                                  key={log.id}
                                  log={log}
                                  monthTarget={kpis.monthTarget}
                                  onEdit={stableEditLog}
                                  onDelete={stableDeleteLog}
                                />
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                      {displayProductionLogs.length > 0 && (
                        <PaginationBar
                          page={safeRecordsPage}
                          totalItems={displayProductionLogs.length}
                          pageSize={recordsPageSize}
                          onPageChange={setRecordsPage}
                          onPageSizeChange={(s) => {
                            setRecordsPageSize(s);
                            setRecordsPage(1);
                          }}
                          unitLabel="bản ghi"
                        />
                      )}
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
                              {hourlyChartTotals.totalQty} Cái
                            </span>
                          </div>
                          <div className="border-l border-slate-800 h-8 self-center"></div>
                          <div className="text-center">
                            <span className="text-slate-500 text-[10px] block font-sans">Tổng Quy Đổi</span>
                            <span className="text-sm font-bold text-sky-400">
                              {hourlyChartTotals.totalEq} SP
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
                            {filteredHourlyLogs.length === 0 ? (
                              <tr key="empty-hourly">
                                <td colSpan={13} className="py-8 text-center text-slate-500 italic font-sans">
                                  Không có dữ liệu khớp với bộ lọc ngày hoặc tổ sản xuất.
                                </td>
                              </tr>
                            ) : (
                              paginatedHourlyLogs.map((log: any) => (
                                <HourlyMatrixRow
                                  key={log.id}
                                  log={log}
                                  monthTarget={kpis.monthTarget}
                                />
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                      {filteredHourlyLogs.length > 0 && (
                        <PaginationBar
                          page={safeHourlyPage}
                          totalItems={filteredHourlyLogs.length}
                          pageSize={hourlyPageSize}
                          onPageChange={setHourlyPage}
                          onPageSizeChange={(s) => {
                            setHourlyPageSize(s);
                            setHourlyPage(1);
                          }}
                          unitLabel="bản ghi"
                        />
                      )}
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
                              paginatedDailySummaries.map((summary: any) => (
                                <DailySummaryRow
                                  key={summary.date}
                                  summary={summary}
                                  monthTarget={kpis.monthTarget}
                                />
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                      {displayDailySummaries.length > 0 && (
                        <PaginationBar
                          page={safeDailyPage}
                          totalItems={displayDailySummaries.length}
                          pageSize={dailyPageSize}
                          onPageChange={setDailyPage}
                          onPageSizeChange={(s) => {
                            setDailyPageSize(s);
                            setDailyPage(1);
                          }}
                          unitLabel="ngày"
                          pageSizeOptions={[15, 30, 60, 120]}
                        />
                      )}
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
                        {filteredModalProducts.length === 0 ? (
                          <div className="py-8 text-center text-slate-400 text-sm">
                            Không tìm thấy model nào phù hợp với từ khóa "{modelSearchQuery}"
                          </div>
                        ) : (
                          filteredModalProducts.map((prod: any) => {
                            const modelCode = getProductModelCode(prod.name, prod.code);
                            const prodCanonKey = getProductIdentityKey(prod, products);
                            const isAlreadyInTable = chosenProductCanonicalKeys.has(prodCanonKey);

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
                          })
                        )}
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
