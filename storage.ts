import { normalizeScopeKey } from './remainingCalc';
import { supabase, isSupabaseConfigured } from './supabaseClient';
import {
  isValidHourlySlot,
  deduplicateProductDefinitions,
  getProductModelCode,
  cleanModelCode,
  isSameProduct,
  isSameProductDefinition,
  isCorruptedLogProduct,
  canonicalizeHourlyActuals,
  calculateModelTotalActual,
  resolveLogEquivalentFactor,
} from './appUtils';
import {
  Worker,
  WorkerDivision,
  WorkerType,
  AttendanceRecord,
  ProductDefinition,
  ProductionLog,
  MonthlyMetric,
  DailyReportRowGas,
  DailyReportRowAssembly,
  MonthlyScrapReport,
  WeeklyScrapReport,
  WeeklyDclreErrorRate,
  MonthlyDclreErrorRate,
} from './types';
import {
  INITIAL_WORKERS,
  INITIAL_ATTENDANCE,
  SUNHOUSE_PRODUCTS,
  INITIAL_PRODUCTION_LOGS,
  HISTORICAL_2025,
  HISTORICAL_2026,
  INITIAL_GAS_DAILY_REPORTS,
  INITIAL_ASSEMBLY_DAILY_REPORTS,
  MONTHLY_SCRAP_REPORT,
  WEEKLY_SCRAP_REPORT,
  WEEKLY_DCLR_ERROR_RATE,
  MONTHLY_DCLR_ERROR_RATE,
} from './data';

// ==========================================
// LOCAL STORAGE KEYS (Fallback an toàn)
// ==========================================
const STORAGE_KEYS = {
  WORKERS: 'sunhouse_workers',
  ATTENDANCE: 'sunhouse_attendance_logs',
  PRODUCTS: 'sunhouse_products_v2',
  PRODUCTION_LOGS: 'sunhouse_production_logs_v2',
  MONTHLY_PLAN: 'sunhouse_monthly_plan_v2',
  MONTHLY_TARGETS: 'sunhouse_monthly_targets_v2',
  METRICS_2025: 'sunhouse_metrics_2025_v2',
  METRICS_2026: 'sunhouse_metrics_2026_v2',
  GAS_DAILY: 'sunhouse_gas_daily_reports_v2',
  ASSEMBLY_DAILY: 'sunhouse_assembly_daily_reports_v2',
  DECLARED_IMEIS: 'sunhouse_declared_imeis',
  SCANNED_IMEIS: 'sunhouse_scanned_imeis',
  MONTHLY_SCRAP: 'sunhouse_monthly_scrap_v2',
  WEEKLY_SCRAP: 'sunhouse_weekly_scrap_v2',
  WEEKLY_DCLR_ERROR: 'sunhouse_weekly_dclr_error_v2',
  MONTHLY_DCLR_ERROR: 'sunhouse_monthly_dclr_error_v2',
};

// Helper đọc localStorage an toàn
function getLocal<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return fallback;
    return JSON.parse(saved) as T;
  } catch (err) {
    console.warn(`[storage] Lỗi đọc localStorage key "${key}":`, err);
    return fallback;
  }
}

// Helper ghi localStorage an toàn
function setLocal<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    console.warn(`[storage] Lỗi ghi localStorage key "${key}":`, err);
  }
}

// Helper timeout an toàn: luôn clearTimeout và hỗ trợ AbortController để hủy hẳn request treo/zombie
async function withTimeout<T>(
  promiseOrFactory: ((signal: AbortSignal) => any) | any,
  ms = 10000
): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const raw =
      typeof promiseOrFactory === 'function' && controller
        ? promiseOrFactory(controller.signal)
        : promiseOrFactory;
    const promise: Promise<T> = Promise.resolve(raw);
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          try {
            controller?.abort();
          } catch {}
          reject(new Error(`Supabase timeout (${ms}ms)`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// Danh sách cột tối thiểu cần thiết cho giao diện (tuyệt đối KHÔNG dùng select('*') để tiết kiệm Egress)
const DB_SELECT_COLUMNS = {
  WORKERS: 'id, name, division, type, qr_code, image_url',
  WORKERS_ALT: 'id, worker_code, full_name, department, status',
  ATTENDANCE: 'id, worker_id, date, slot, check_in_time, check_out_time, scanned_division',
  PRODUCTS: 'id, name, group, code, factor, description, price',
  PRODUCTION_LOGS:
    'id, date, line_id, line_name, product_id, product_name, product_group, ' +
    'actual_units, workers_count, official_workers, seasonal_workers, equivalent_factor, ' +
    'equivalent_products, labor_productivity_percent, shift, technician_name, ' +
    'hourly_actuals, hourly_workers, hourly_official_workers, hourly_seasonal_workers',
  PRODUCTION_LOGS_GRANULAR:
    'id, work_date, department, product_code, shift, quantity, status, ' +
    'product_id, product_group, actual_units, hourly_actuals',
  MONTHLY_PLAN: 'id, plan_data',
  MONTHLY_TARGETS: 'id, targets_data',
  MONTHLY_METRICS: 'id, year, metrics_data',
  DAILY_REPORTS_BUNDLE: 'id, report_type, report_data, updated_at',
  TRANSACTIONS: 'id, type, amount, status, reference_id, created_at, metadata',
  LABELS: 'id, imei, product_id, status, print_date, batch_number',
  INVENTORY: 'id, product_id, quantity, warehouse, updated_at',
  PRODUCTION_ORDERS: 'id, order_code, product_id, target_quantity, status, start_date, end_date',
} as const;

// Định danh duy nhất cho phiên trình duyệt/tab hiện tại để lọc bỏ phản hồi ngược (self-echo)
export const CLIENT_SESSION_ID = typeof window !== 'undefined'
  ? ((window as any).__SUNHOUSE_CLIENT_ID ||= 'cli_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now())
  : 'cli_srv';

// Live broadcast channel dùng chung toàn ứng dụng (Đồng bộ đa thiết bị tức thì, Egress cực thấp)
let sharedBroadcastChannel: any = null;
let sharedBroadcastReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sharedBroadcastDisposed = false;
type BroadcastListener = (payload: any) => void;
const broadcastListenersMap = new Map<string, Set<BroadcastListener>>();

// Kênh BroadcastChannel cục bộ đồng bộ đa tab/cửa sổ trên cùng máy tính với độ trễ 0ms (0 Egress)
let localTabChannel: any = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    localTabChannel = new BroadcastChannel('sunhouse_local_tab_broadcast');
    localTabChannel.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || !data.event) return;
      if (data.payload?.senderId === CLIENT_SESSION_ID) return;
      broadcastListenersMap.get(data.event)?.forEach((fn) => {
        try { fn(data); } catch (e) { console.warn(e); }
      });
    };
  } catch (e) {}
}

export function registerBroadcastListener(event: string, callback: BroadcastListener): () => void {
  if (!broadcastListenersMap.has(event)) {
    broadcastListenersMap.set(event, new Set());
    if (sharedBroadcastChannel) {
      sharedBroadcastChannel.on('broadcast', { event }, (payload: any) => {
        if (payload?.payload?.senderId === CLIENT_SESSION_ID) return;
        broadcastListenersMap.get(event)?.forEach((fn) => {
          try { fn(payload); } catch (e) { console.warn(e); }
        });
      });
    }
  }
  broadcastListenersMap.get(event)!.add(callback);
  return () => {
    broadcastListenersMap.get(event)?.delete(callback);
  };
}

function cleanupSharedBroadcastIfIdle(): void {
  let hasActiveListener = false;
  broadcastListenersMap.forEach((set) => {
    if (set.size > 0) hasActiveListener = true;
  });
  if (hasActiveListener) return;

  if (sharedBroadcastReconnectTimer) {
    clearTimeout(sharedBroadcastReconnectTimer);
    sharedBroadcastReconnectTimer = null;
  }
  if (sharedBroadcastChannel && supabase) {
    const ch = sharedBroadcastChannel;
    sharedBroadcastChannel = null;
    sharedBroadcastDisposed = true;
    try {
      ch.unsubscribe?.();
      supabase.removeChannel(ch);
    } catch (e) {
      console.warn('[Realtime] Lỗi đóng kênh Broadcast:', e);
    }
  }
}

export function getSharedBroadcastChannel(): any {
  if (!supabase || !isSupabaseConfigured) return null;
  if (!sharedBroadcastChannel) {
    sharedBroadcastDisposed = false;
    sharedBroadcastChannel = supabase.channel('sunhouse_live_form_room', {
      config: { broadcast: { self: false } },
    });

    // Gắn sẵn các sự kiện Realtime broadcast quan trọng TRƯỚC KHI subscribe
    const standardEvents = ['form_cell_change', 'imei_scanned_event', 'table_sync_event', 'system_sync_signal'];
    standardEvents.forEach((event) => {
      if (!broadcastListenersMap.has(event)) {
        broadcastListenersMap.set(event, new Set());
      }
      sharedBroadcastChannel.on('broadcast', { event }, (payload: any) => {
        if (payload?.payload?.senderId === CLIENT_SESSION_ID) return;
        broadcastListenersMap.get(event)?.forEach((fn) => {
          try { fn(payload); } catch (e) { console.warn(e); }
        });
      });
    });

    let reconnectAttempts = 0;
    const channelRef = sharedBroadcastChannel;
    channelRef.subscribe((status: string) => {
      if (sharedBroadcastDisposed || sharedBroadcastChannel !== channelRef) return;
      if (status === 'SUBSCRIBED') {
        reconnectAttempts = 0;
        console.log('[Realtime] Kênh Broadcast đa máy tính sunhouse_live_form_room đã kết nối thành công');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (reconnectAttempts < 5 && !sharedBroadcastReconnectTimer) {
          reconnectAttempts++;
          const delay = Math.min(30000, 2000 * Math.pow(1.5, reconnectAttempts));
          console.warn(`[Realtime] Kênh Broadcast ở trạng thái ${status}, thử lại lần ${reconnectAttempts} sau ${Math.round(delay / 1000)}s...`);
          sharedBroadcastReconnectTimer = setTimeout(() => {
            sharedBroadcastReconnectTimer = null;
            try {
              if (!sharedBroadcastDisposed && supabase && sharedBroadcastChannel === channelRef) {
                channelRef.subscribe();
              }
            } catch (e) {}
          }, delay);
        } else if (reconnectAttempts >= 5) {
          console.info('[Realtime] Đã dừng thử kết nối lại Broadcast sau 5 lần không thành công.');
        }
      }
    });
  }
  return sharedBroadcastChannel;
}

// Helper phát broadcast đồng bộ tức thì cho tất cả các máy/tab đang mở (Tối ưu Egress: chỉ gửi tín hiệu nhẹ, không gửi payload lớn)
export function broadcastTableUpdate(tableName: string, extraData?: any): void {
  if (!supabase || !isSupabaseConfigured) return;
  try {
    const ch = getSharedBroadcastChannel();
    if (!ch) return;
    const payloadToSend: any = { table: tableName, senderId: CLIENT_SESSION_ID, timestamp: Date.now() };
    if (extraData && typeof extraData === 'object') {
      Object.assign(payloadToSend, extraData);
    }
    ch.send({
      type: 'broadcast',
      event: 'table_sync_event',
      payload: payloadToSend,
    });
  } catch (err) {
    console.warn('[storage] Gửi broadcast đồng bộ bảng thất bại:', err);
  }
}

// ==========================================
// 1. QUẢN LÝ NHÂN SỰ (WORKERS)
// ==========================================
// Helper dọn dẹp và gộp trùng lặp bản ghi nhật ký ca theo khóa duy nhất (date, shift, productId, lineId)
export function deduplicateProductionLogs(
  logs: ProductionLog[],
  productsList?: ProductDefinition[]
): { deduplicated: ProductionLog[]; duplicateIds: string[] } {
  if (!logs || logs.length === 0) return { deduplicated: [], duplicateIds: [] };

  const activeCatalog =
    productsList && productsList.length > 0
      ? productsList
      : getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, SUNHOUSE_PRODUCTS);
  const catalogPool =
    activeCatalog === SUNHOUSE_PRODUCTS
      ? SUNHOUSE_PRODUCTS
      : [...activeCatalog, ...SUNHOUSE_PRODUCTS];

  const map = new Map<string, ProductionLog>();
  const duplicateIds: string[] = [];

  // Duyệt qua danh sách. Bản ghi có id xác định theo composite key hoặc id hợp lệ
  logs.forEach((rawLog) => {
    const cleanHourly = canonicalizeHourlyActuals(rawLog.hourlyActuals);
    const hourlySum = calculateModelTotalActual(cleanHourly);
    const actualUnits = hourlySum > 0 ? hourlySum : (Number(rawLog.actualUnits) || 0);
    const factor = resolveLogEquivalentFactor(rawLog, catalogPool);
    const equivalentProducts = typeof rawLog.equivalentProducts === "number" && Number.isFinite(rawLog.equivalentProducts) && rawLog.equivalentProducts >= 0 ? rawLog.equivalentProducts : Math.round(actualUnits * factor);
    const log: ProductionLog = {
      ...rawLog,
      equivalentFactor: factor,
      hourlyActuals: cleanHourly,
      actualUnits,
      equivalentProducts,
    };

    // Chuẩn hóa key theo date, shift, productId và lineId
    const key = `${log.date}_${(log.shift || '').trim()}_${(log.productId || '').trim()}_${(log.lineId || '').trim()}_${normalizeScopeKey(log as any)}`;
    if (!map.has(key)) {
      map.set(key, log);
    } else {
      const existing = map.get(key)!;
      // Thu thập ID của bản ghi trùng lặp để xóa nếu cần
      if (log.id && log.id !== existing.id) {
        duplicateIds.push(log.id);
      }
      // Gộp các khung giờ giữa 2 bản ghi nếu có
      const mergedHourly = canonicalizeHourlyActuals({ ...(existing.hourlyActuals || {}), ...(log.hourlyActuals || {}) });
      const mergedUnits = calculateModelTotalActual(mergedHourly);
      const mergedEq = Math.round(mergedUnits * factor);

      map.set(key, {
        ...existing,
        ...log,
        id: existing.id || log.id,
        equivalentFactor: factor,
        hourlyActuals: mergedHourly,
        actualUnits: mergedUnits,
        equivalentProducts: mergedEq,
      });
    }
  });

  return { deduplicated: Array.from(map.values()), duplicateIds };
}

export async function getWorkers(requireCloud = false): Promise<Worker[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      // Tối ưu Egress: Chỉ select đúng các cột cần hiển thị trên bảng, tuyệt đối KHÔNG dùng '*'
      let res: any = await withTimeout(
        (signal) =>
          supabase!
            .from('workers')
            .select(DB_SELECT_COLUMNS.WORKERS)
            .order('id', { ascending: true })
            .limit(5000)
            .abortSignal(signal),
        12000
      );

      // Hỗ trợ trường hợp bảng dùng tên cột biến thể (worker_code, full_name, department, status)
      if (res.error && res.error.message?.includes('does not exist')) {
        res = await withTimeout(
          (signal) =>
            supabase!
              .from('workers')
              .select(DB_SELECT_COLUMNS.WORKERS_ALT)
              .order('id', { ascending: true })
              .limit(5000)
              .abortSignal(signal),
          12000
        );
      }

      if (res.error) throw res.error;

      if (res.data) {
        const mapped: Worker[] = res.data.map((row: any) => ({
          id: String(row.id || row.worker_code || ''),
          name: String(row.name || row.full_name || ''),
          division: (row.division || row.department || 'RO') as WorkerDivision,
          type: (row.type || row.status || 'OFFICIAL') as WorkerType,
          qrCode: String(row.qr_code || row.worker_code || row.id || ''),
          imageUrl: row.image_url || row.imageUrl || undefined,
        }));
        if (!requireCloud) setLocal(STORAGE_KEYS.WORKERS, mapped);
        return mapped;
      }
      if (requireCloud) throw new Error('Missing worker snapshot');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải workers từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<Worker[]>(STORAGE_KEYS.WORKERS, INITIAL_WORKERS);
}

export const fetchWorkers = getWorkers;

export async function insertWorker(worker: Worker): Promise<void> {
  // Gọi trực tiếp lên Supabase trước
  if (supabase && isSupabaseConfigured) {
    const { error } = await supabase.from('workers').insert([
      {
        id: worker.id,
        name: worker.name,
        division: worker.division,
        type: worker.type,
        qr_code: worker.qrCode,
        image_url: worker.imageUrl || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    if (error) {
      console.warn('[storage] Lỗi thêm mới worker lên Supabase:', error.message || error);
      throw error;
    }
  }

  // Chỉ cập nhật Local Storage sau khi Supabase trả về kết quả thành công
  const localList = getLocal<Worker[]>(STORAGE_KEYS.WORKERS, INITIAL_WORKERS);
  const updated = [worker, ...localList.filter((w) => w.id !== worker.id)];
  setLocal(STORAGE_KEYS.WORKERS, updated);
  broadcastTableUpdate('workers', { action: 'insert', id: worker.id });
}

export async function updateWorker(id: string, updatedData: Partial<Worker>): Promise<void> {
  // Gọi trực tiếp update lên Supabase trước
  if (supabase && isSupabaseConfigured) {
    const payload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (updatedData.name !== undefined) payload.name = updatedData.name;
    if (updatedData.division !== undefined) payload.division = updatedData.division;
    if (updatedData.type !== undefined) payload.type = updatedData.type;
    if (updatedData.qrCode !== undefined) payload.qr_code = updatedData.qrCode;
    if (updatedData.imageUrl !== undefined) payload.image_url = updatedData.imageUrl || null;
    if (updatedData.id !== undefined && updatedData.id !== id) payload.id = updatedData.id;

    const { error } = await supabase.from('workers').update(payload).eq('id', id);
    if (error) {
      console.warn('[storage] Lỗi cập nhật worker trên Supabase:', error.message || error);
      throw error;
    }
  }

  // Chỉ cập nhật Local Storage sau khi Supabase trả về kết quả thành công
  const localList = getLocal<Worker[]>(STORAGE_KEYS.WORKERS, INITIAL_WORKERS);
  const updated = localList.map((w) => (w.id === id ? { ...w, ...updatedData } : w));
  setLocal(STORAGE_KEYS.WORKERS, updated);
  broadcastTableUpdate('workers', { action: 'update', id });
}

export async function deleteWorker(id: string): Promise<void> {
  // Gọi trực tiếp xóa trên Supabase trước
  if (supabase && isSupabaseConfigured) {
    const { error } = await supabase.from('workers').delete().eq('id', id);
    if (error) {
      console.warn('[storage] Lỗi xóa worker trên Supabase:', error.message || error);
      throw error;
    }
  }

  // Chỉ cập nhật Local Storage sau khi Supabase trả về kết quả thành công
  const localList = getLocal<Worker[]>(STORAGE_KEYS.WORKERS, INITIAL_WORKERS);
  setLocal(STORAGE_KEYS.WORKERS, localList.filter((w) => w.id !== id));
  broadcastTableUpdate('workers', { action: 'delete', id });
}

export async function saveWorker(worker: Worker): Promise<void> {
  const localList = getLocal<Worker[]>(STORAGE_KEYS.WORKERS, INITIAL_WORKERS);
  const exists = localList.some((w) => w.id === worker.id);
  const updated = exists
    ? localList.map((w) => (w.id === worker.id ? worker : w))
    : [...localList, worker];
  setLocal(STORAGE_KEYS.WORKERS, updated);

  if (supabase && isSupabaseConfigured) {
    try {
      if (exists) {
        await updateWorker(worker.id, worker);
      } else {
        await insertWorker(worker);
      }
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu worker:', err?.message || err);
    }
  }
}

export async function saveAllWorkers(workers: Worker[]): Promise<void> {
  setLocal(STORAGE_KEYS.WORKERS, workers);

  if (supabase && isSupabaseConfigured && workers.length > 0) {
    try {
      const rows = workers.map((w) => ({
        id: w.id,
        name: w.name,
        division: w.division,
        type: w.type,
        qr_code: w.qrCode,
        image_url: w.imageUrl || null,
      }));
      const { error } = await supabase.from('workers').upsert(rows);
      if (error) console.warn('[storage] Lưu trữ workers lên Supabase:', error.message || error);
      broadcastTableUpdate('workers');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu workers lên Supabase:', err?.message || err);
    }
  }
}

// ==========================================
// 2. NHẬT KÝ ĐIỂM DANH (ATTENDANCE LOGS)
// ==========================================
export async function getAttendanceLogs(limitCount: number = 1000, requireCloud = false): Promise<AttendanceRecord[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('attendance_records')
            .select(DB_SELECT_COLUMNS.ATTENDANCE)
            .order('date', { ascending: false })
            .limit(limitCount)
            .abortSignal(signal),
        12000
      );

      if (error) throw error;

      if (Array.isArray(data)) {
        const mapped: AttendanceRecord[] = data.map((row: any) => ({
          id: row.id,
          workerId: row.worker_id || row.workerId,
          date: row.date,
          slot: row.slot || undefined,
          checkInTime: row.check_in_time || row.checkInTime,
          checkOutTime: row.check_out_time || row.checkOutTime || undefined,
          scannedDivision: row.scanned_division || row.scannedDivision || undefined,
        }));
        if (!requireCloud) setLocal(STORAGE_KEYS.ATTENDANCE, mapped);
        return mapped;
      }
      if (requireCloud) throw new Error('Missing attendance snapshot');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải attendance_records từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, INITIAL_ATTENDANCE);
}

export async function saveAttendanceLog(record: AttendanceRecord): Promise<void> {
  const localList = getLocal<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, INITIAL_ATTENDANCE);
  const updated = localList.some((r) => r.id === record.id)
    ? localList.map((r) => (r.id === record.id ? record : r))
    : [...localList, record];
  setLocal(STORAGE_KEYS.ATTENDANCE, updated);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('attendance_records').upsert({
        id: record.id,
        worker_id: record.workerId,
        date: record.date,
        slot: record.slot || null,
        check_in_time: record.checkInTime,
        check_out_time: record.checkOutTime || null,
        scanned_division: record.scannedDivision || null,
      });
      if (error) console.warn('[storage] Lưu attendance_record lên Supabase:', error.message || error);
      broadcastTableUpdate('attendance_records');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu attendance_record:', err?.message || err);
    }
  }
}

export async function deleteAttendanceLog(id: string): Promise<void> {
  const localList = getLocal<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, INITIAL_ATTENDANCE);
  setLocal(STORAGE_KEYS.ATTENDANCE, localList.filter((r) => r.id !== id));

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('attendance_records').delete().eq('id', id);
      if (error) console.warn('[storage] Xóa attendance_record trên Supabase:', error.message || error);
      broadcastTableUpdate('attendance_records');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi xóa attendance_record:', err?.message || err);
    }
  }
}

export async function saveAllAttendanceLogs(logs: AttendanceRecord[]): Promise<void> {
  setLocal(STORAGE_KEYS.ATTENDANCE, logs);

  if (supabase && isSupabaseConfigured && logs.length > 0) {
    try {
      const rows = logs.map((record) => ({
        id: record.id,
        worker_id: record.workerId,
        date: record.date,
        slot: record.slot || null,
        check_in_time: record.checkInTime,
        check_out_time: record.checkOutTime || null,
        scanned_division: record.scannedDivision || null,
      }));
      const { error } = await supabase.from('attendance_records').upsert(rows);
      if (error) console.warn('[storage] Lưu trữ attendance_records lên Supabase:', error.message || error);
      broadcastTableUpdate('attendance_records');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu attendance lên Supabase:', err?.message || err);
    }
  }
}

// ==========================================
// 3. DANH MỤC SẢN PHẨM (PRODUCTS)
// ==========================================
const inFlightProductDeleteIds = new Set<string>();
const failedProductDeleteCooldown = new Map<string, number>();
const PRODUCT_DELETE_COOLDOWN_MS = 5 * 60 * 1000;

function chunkIdsForUrl(ids: string[], maxCount = 20, maxEncodedLength = 1200): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const id of ids) {
    const encodedLen = encodeURIComponent(id).length + 3; // tính cả dấu phẩy/ngoặc kép
    if (current.length > 0 && (current.length >= maxCount || currentLen + encodedLen > maxEncodedLength)) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(id);
    currentLen += encodedLen;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export async function deleteProductsByIds(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  const idSet = new Set(uniqueIds);
  const localList = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, []);
  setLocal(STORAGE_KEYS.PRODUCTS, localList.filter((p) => !idSet.has(p.id)));

  if (!supabase || !isSupabaseConfigured) return;

  const now = Date.now();
  const pendingIds = uniqueIds.filter((id) => {
    if (inFlightProductDeleteIds.has(id)) return false;
    const lastFailedAt = failedProductDeleteCooldown.get(id);
    if (lastFailedAt && now - lastFailedAt < PRODUCT_DELETE_COOLDOWN_MS) return false;
    return true;
  });

  if (pendingIds.length === 0) return;
  pendingIds.forEach((id) => inFlightProductDeleteIds.add(id));

  let deletedAny = false;
  try {
    const chunks = chunkIdsForUrl(pendingIds, 20, 1200);
    for (const batch of chunks) {
      try {
        const { error } = await withTimeout<any>(
          (signal) => supabase!.from('products').delete().in('id', batch).abortSignal(signal),
          10000
        );
        if (error) {
          const msg = String(error.message || error);
          console.warn(`[storage] Dọn dẹp lô ${batch.length} products lỗi trên Supabase:`, msg);
          batch.forEach((id) => failedProductDeleteCooldown.set(id, Date.now()));
          if (msg.toLowerCase().includes('header') || msg.toLowerCase().includes('uri') || msg.includes('431') || msg.includes('414')) {
            // Nếu máy chủ vẫn từ chối vì header/URL quá dài, dừng vòng lặp tránh spam lỗi
            break;
          }
        } else {
          deletedAny = true;
          batch.forEach((id) => failedProductDeleteCooldown.delete(id));
        }
      } catch (err: any) {
        console.warn('[storage] Lỗi kết nối khi dọn lô products lỗi:', err?.message || err);
        batch.forEach((id) => failedProductDeleteCooldown.set(id, Date.now()));
      }
    }

    if (deletedAny) {
      broadcastTableUpdate('products');
    }
  } finally {
    pendingIds.forEach((id) => inFlightProductDeleteIds.delete(id));
  }
}

export async function getProducts(requireCloud = false): Promise<ProductDefinition[]> {
  const defaultProducts = SUNHOUSE_PRODUCTS.map((p) => ({
    ...p,
    price: p.price === null || Number.isNaN(Number(p.price)) ? (p.group === 'MLN' ? 4500000 : 1800000) : Number(p.price),
    factor: p.factor === null || Number.isNaN(Number(p.factor)) ? 1 : Number(p.factor),
  }));

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('products')
            .select(DB_SELECT_COLUMNS.PRODUCTS)
            .order('id', { ascending: true })
            .abortSignal(signal),
        10000
      );

      if (error) throw error;

      if (data && data.length > 0) {
        const mapped: ProductDefinition[] = data.map((row: any) => ({
          id: row.id,
          name: row.name,
          group: row.group,
          code: row.code,
          factor: Number(row.factor ?? 1),
          description: row.description || '',
          price: row.price !== null ? Number(row.price) : undefined,
        }));
        const deduped = deduplicateProductDefinitions(mapped);
        if (requireCloud && deduped.length === 0) throw new Error("Product catalog missing");
        if (!requireCloud) setLocal(STORAGE_KEYS.PRODUCTS, deduped);
        // A catalog read must never delete or resave cloud rows.
        return deduped.length > 0 ? deduped : defaultProducts;
      }
      if (requireCloud) throw new Error('Product catalog missing');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải products từ Supabase, dùng local fallback:', err);
    }
  }
  const fallback = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, defaultProducts);
  const cleaned = deduplicateProductDefinitions(fallback);
  if (cleaned.length !== fallback.length) {
    setLocal(STORAGE_KEYS.PRODUCTS, cleaned);
  }
  return cleaned.length > 0 ? cleaned : defaultProducts;
}

export async function saveProduct(product: ProductDefinition): Promise<void> {
  if (isCorruptedLogProduct(product)) return;
  const localList = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, []);
  // Tìm xem sản phẩm này đã tồn tại theo ID hoặc theo đúng loại (mô hình/thành phẩm/RMA) và mã model chưa
  const existing = localList.find((p) => isSameProductDefinition(p, product));
  const canonicalId = existing ? existing.id : product.id;
  const canonicalProduct = { ...product, id: canonicalId };

  const updated = localList.some((p) => p.id === canonicalId)
    ? localList.map((p) => (p.id === canonicalId ? canonicalProduct : p))
    : [...localList, canonicalProduct];
  const deduped = deduplicateProductDefinitions(updated);
  setLocal(STORAGE_KEYS.PRODUCTS, deduped);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('products').upsert({
        id: canonicalProduct.id,
        name: canonicalProduct.name,
        group: canonicalProduct.group,
        code: canonicalProduct.code,
        factor: canonicalProduct.factor,
        description: canonicalProduct.description || '',
        price: canonicalProduct.price ?? null,
      });
      if (error) console.warn('[storage] Lưu product lên Supabase:', error.message || error);
      broadcastTableUpdate('products');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu product:', err?.message || err);
    }
  }
}

export async function deleteProduct(id: string): Promise<void> {
  const localList = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, []);
  setLocal(STORAGE_KEYS.PRODUCTS, localList.filter((p) => p.id !== id));

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) console.warn('[storage] Xóa product trên Supabase:', error.message || error);
      broadcastTableUpdate('products');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi xóa product:', err?.message || err);
    }
  }
}

export async function upsertProducts(products: ProductDefinition[]): Promise<void> {
  if (!products || products.length === 0) return;
  const localList = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, []);
  const dedupedInputs = deduplicateProductDefinitions(products);

  // Ánh xạ sang các sản phẩm đã có nếu trùng đúng loại (mô hình/thành phẩm/RMA) và mã model
  const normalizedInputs = dedupedInputs.map(p => {
    const existing = localList.find(x => isSameProductDefinition(x, p));
    if (existing) {
      return { ...p, id: existing.id };
    }
    return p;
  });

  const prodMap = new Map<string, ProductDefinition>(localList.map((p) => [p.id, p]));
  normalizedInputs.forEach((p) => prodMap.set(p.id, p));
  const finalProducts = deduplicateProductDefinitions(Array.from(prodMap.values()));
  setLocal(STORAGE_KEYS.PRODUCTS, finalProducts);

  if (supabase && isSupabaseConfigured) {
    try {
      const rows = normalizedInputs.map((p) => ({
        id: p.id,
        name: p.name,
        group: p.group,
        code: p.code,
        factor: p.factor,
        description: p.description || '',
        price: p.price ?? null,
      }));
      const { error } = await supabase.from('products').upsert(rows);
      if (error) console.warn('[storage] Upsert products lên Supabase:', error.message || error);
      broadcastTableUpdate('products');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi upsert products:', err?.message || err);
    }
  }
}

export async function saveAllProducts(products: ProductDefinition[]): Promise<void> {
  const deduped = deduplicateProductDefinitions(products);
  setLocal(STORAGE_KEYS.PRODUCTS, deduped);

  if (supabase && isSupabaseConfigured && deduped.length > 0) {
    try {
      const rows = deduped.map((p) => ({
        id: p.id,
        name: p.name,
        group: p.group,
        code: p.code,
        factor: p.factor,
        description: p.description || '',
        price: p.price ?? null,
      }));
      const { error } = await supabase.from('products').upsert(rows);
      if (error) console.warn('[storage] Lưu trữ products lên Supabase:', error.message || error);
      broadcastTableUpdate('products');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu products lên Supabase:', err?.message || err);
    }
  }
}

// ==========================================
// 4. NHẬT KÝ SẢN XUẤT (PRODUCTION LOGS)
// ==========================================
function mapRowToProductionLog(row: any): ProductionLog {
  const hw = row.hourly_workers || row.hourlyWorkers || {};
  const official = row.hourly_official_workers || row.hourlyOfficialWorkers || hw["__official"];
  const seasonal = row.hourly_seasonal_workers || row.hourlySeasonalWorkers || hw["__seasonal"];

  const cleanedHw = { ...hw };
  delete cleanedHw["__official"];
  delete cleanedHw["__seasonal"];

  return {
    id: row.id,
    date: row.date,
    lineId: row.line_id || row.lineId,
    lineName: row.line_name || row.lineName,
    productId: row.product_id || row.productId,
    productName: row.product_name || row.productName,
    productGroup: row.product_group || row.productGroup,
    actualUnits: Number(row.actual_units ?? row.actualUnits ?? 0),
    workersCount: Number(row.workers_count ?? row.workersCount ?? 0),
    officialWorkers: row.official_workers !== null && row.official_workers !== undefined ? Number(row.official_workers) : undefined,
    seasonalWorkers: row.seasonal_workers !== null && row.seasonal_workers !== undefined ? Number(row.seasonal_workers) : undefined,
    equivalentFactor: Number(row.equivalent_factor ?? row.equivalentFactor ?? 1),
    equivalentProducts: Number(row.equivalent_products ?? row.equivalentProducts ?? 0),
    laborProductivityPercent: Number(row.labor_productivity_percent ?? row.laborProductivityPercent ?? 0),
    shift: row.shift,
    technicianName: row.technician_name || row.technicianName || '',
    hourlyActuals: row.hourly_actuals || row.hourlyActuals || {},
    hourlyWorkers: cleanedHw,
    hourlyOfficialWorkers: official || {},
    hourlySeasonalWorkers: seasonal || {},
  };
}

// Helper làm sạch hourly_workers trước khi ghi (không nhân bản __official/__seasonal vào JSONB để giảm DB Size & Egress)
function sanitizeHourlyWorkersForWrite(hourlyWorkers?: Record<string, number>): Record<string, number> {
  if (!hourlyWorkers || typeof hourlyWorkers !== 'object') return {};
  const cleaned: Record<string, any> = { ...hourlyWorkers };
  delete cleaned["__official"];
  delete cleaned["__seasonal"];
  return cleaned;
}

export async function getProductionLogById(id: string): Promise<ProductionLog | null> {
  if (!id || !supabase || !isSupabaseConfigured) return null;
  try {
    const { data, error } = await withTimeout<any>(
      (signal) =>
        supabase!
          .from('production_logs')
          .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
          .eq('id', id)
          .abortSignal(signal)
          .maybeSingle(),
      8000
    );
    if (!error && data) {
      return mapRowToProductionLog(data);
    }
  } catch (err) {
    console.warn('[storage] Lỗi tải đơn bản ghi production_log:', id, err);
  }
  return null;
}

export async function getProductionLogsByIds(ids: string[]): Promise<ProductionLog[]> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0 || !supabase || !isSupabaseConfigured) return [];
  try {
    const chunks = chunkIdsForUrl(uniqueIds, 40, 1500);
    const results: ProductionLog[] = [];
    for (const batch of chunks) {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('production_logs')
            .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
            .in('id', batch)
            .abortSignal(signal),
        10000
      );
      if (!error && Array.isArray(data)) {
        results.push(...data.map(mapRowToProductionLog));
      }
    }
    return results;
  } catch (err) {
    console.warn('[storage] Lỗi tải nhóm bản ghi production_logs:', err);
  }
  return [];
}

export async function getProductionLogs(limitCount?: number, requireCloud = false): Promise<ProductionLog[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const PAGE_SIZE = 1000;
      const hasLimit = typeof limitCount === 'number' && Number.isFinite(limitCount) && limitCount > 0;
      const allRows: any[] = [];
      let offset = 0;

      while (true) {
        const remaining = hasLimit ? limitCount - allRows.length : PAGE_SIZE;
        if (hasLimit && remaining <= 0) break;
        const batchSize = hasLimit ? Math.min(PAGE_SIZE, remaining) : PAGE_SIZE;

        const { data, error } = await withTimeout<any>(
          (signal) =>
            supabase!
              .from('production_logs')
              .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
              .order('date', { ascending: false })
              .order('id', { ascending: true })
              .range(offset, offset + batchSize - 1)
              .abortSignal(signal),
          15000
        );

        if (error) throw error;
        if (!Array.isArray(data) || data.length === 0) break;

        allRows.push(...data);
        if (data.length < batchSize) break;
        offset += data.length;
      }

      if (requireCloud && allRows.length === 0 && getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, []).length > 0) {
        throw new Error("Unexpected empty production log snapshot; retained cache");
      }
      if (allRows.length > 0 || requireCloud) {
        const mapped: ProductionLog[] = allRows.map(mapRowToProductionLog);
        // Tự động dọn dẹp các bản ghi trùng lặp (nếu có từ trước)
        const { deduplicated } = deduplicateProductionLogs(mapped);
        if (!requireCloud) setLocal(STORAGE_KEYS.PRODUCTION_LOGS, deduplicated);
        return deduplicated;
      }
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải production_logs từ Supabase, dùng local fallback:', err);
    }
  }
  const fallback = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  const { deduplicated: cleanFallback } = deduplicateProductionLogs(fallback);
  return cleanFallback;
}

// Read-only catch-up for the active production day. Never substitutes cache on failure.
export async function getProductionLogsForDate(date: string): Promise<ProductionLog[]> {
  if (!supabase || !isSupabaseConfigured) throw new Error('Supabase chưa được cấu hình');
  const rows: any[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await withTimeout<any>(
      (signal) => supabase!.from('production_logs')
        .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
        .eq('date', date).order('id', { ascending: true })
        .range(offset, offset + pageSize - 1).abortSignal(signal),
      10000
    );
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Không xác nhận được nhật ký ngày');
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return deduplicateProductionLogs(rows.map(mapRowToProductionLog)).deduplicated;
}

export async function saveProductionLog(log: ProductionLog): Promise<void> {
  const localList = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  // Khớp theo composite key (date, shift, productId, lineId) hoặc ID
  const matchIdx = localList.findIndex(
    (l) => l.id === log.id || (l.date === log.date && l.shift === log.shift && l.productId === log.productId && l.lineId === log.lineId)
  );

  let updatedList: ProductionLog[];
  let finalLog = log;
  if (matchIdx !== -1) {
    // Giữ nguyên ID của bản ghi đã tồn tại để tránh tạo ID mới
    finalLog = { ...log, id: localList[matchIdx].id };
    updatedList = [...localList];
    updatedList[matchIdx] = finalLog;
  } else {
    updatedList = [finalLog, ...localList];
  }

  const { deduplicated } = deduplicateProductionLogs(updatedList);
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, deduplicated);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('production_logs').upsert({
        id: finalLog.id,
        date: finalLog.date,
        line_id: finalLog.lineId,
        line_name: finalLog.lineName,
        product_id: finalLog.productId,
        product_name: finalLog.productName,
        product_group: finalLog.productGroup,
        actual_units: finalLog.actualUnits,
        workers_count: finalLog.workersCount,
        official_workers: finalLog.officialWorkers ?? null,
        seasonal_workers: finalLog.seasonalWorkers ?? null,
        equivalent_factor: finalLog.equivalentFactor,
        equivalent_products: finalLog.equivalentProducts,
        labor_productivity_percent: finalLog.laborProductivityPercent,
        shift: finalLog.shift,
        technician_name: finalLog.technicianName,
        hourly_actuals: finalLog.hourlyActuals || {},
        hourly_workers: sanitizeHourlyWorkersForWrite(finalLog.hourlyWorkers),
        hourly_official_workers: finalLog.hourlyOfficialWorkers || {},
        hourly_seasonal_workers: finalLog.hourlySeasonalWorkers || {},
      });
      if (error) console.warn('[storage] Lưu production_log lên Supabase:', error.message || error);
      broadcastTableUpdate('production_logs', { action: 'upsert', id: finalLog.id });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu production_log:', err?.message || err);
    }
  }
}

export async function deleteProductionLog(id: string): Promise<void> {
  const localList = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, localList.filter((l) => l.id !== id));

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('production_logs').delete().eq('id', id);
      if (error) console.warn('[storage] Xóa production_log trên Supabase:', error.message || error);
      broadcastTableUpdate('production_logs', { action: 'delete', id });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi xóa production_log:', err?.message || err);
    }
  }
}

export async function deleteMultipleProductionLogs(ids: string[]): Promise<void> {
  if (!ids || ids.length === 0) return;
  const idSet = new Set(ids);
  const localList = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, localList.filter((l) => !idSet.has(l.id)));

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('production_logs').delete().in('id', ids);
      if (error) console.warn('[storage] Xóa danh sách duplicate production_logs trên Supabase:', error.message || error);
      broadcastTableUpdate('production_logs', { action: 'delete_many', ids });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi xóa nhiều production_logs:', err?.message || err);
    }
  }
}

export async function deleteProductionLogsForModel(date: string, shift: string, productId: string, productCode?: string): Promise<void> {
  const localList = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  const targetIds = [productId, productCode].filter(Boolean) as string[];
  const removedIds: string[] = [];
  const filtered = localList.filter(l => {
    if (l.date === date && (l.shift || '').trim() === (shift || '').trim()) {
      if (targetIds.includes(l.productId)) {
        removedIds.push(l.id);
        return false;
      }
    }
    return true;
  });
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, filtered);

  if (supabase && isSupabaseConfigured && targetIds.length > 0) {
    try {
      if (hasGranularSchema === true) {
        await supabase.from('production_logs').delete().eq('work_date', date).in('product_code', targetIds);
      }
      await supabase.from('production_logs').delete().eq('date', date).in('product_id', targetIds);
      broadcastTableUpdate('production_logs', { action: removedIds.length > 0 ? 'delete_many' : 'refresh', ids: removedIds });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi xóa model khỏi production_logs:', err?.message || err);
    }
  }
}

// Kiểm tra danh mục ONLINE trước khi ghi sản lượng. Không cho cache cũ dùng ID
// máy RO để tạo sản lượng Bếp gas (hoặc ngược lại). Không thay đổi hệ số đã lưu.
export function productionWriteIdentityError(
  log: Pick<ProductionLog, 'productId' | 'productGroup' | 'lineId' | 'actualUnits'>,
  master?: { id: string; group: string },
): string | null {
  if (Number(log.actualUnits) <= 0) return null;
  const correctLine = master?.group === 'MLN' ? 'line-mln-01'
    : master?.group === 'BG' ? 'line-bg-02'
    : master?.group === 'RMA' ? 'line-rma-03' : '';
  if (!master || master.id !== log.productId || !correctLine ||
      master.group !== log.productGroup || correctLine !== log.lineId) {
    return `Mã ${log.productId} không khớp bộ phận trong danh mục máy chủ. Tải lại dữ liệu và chọn đúng model trước khi chốt ca.`;
  }
  return null;
}

export async function upsertProductionLogs(logs: ProductionLog[]): Promise<void> {
  if (!logs || logs.length === 0) return;
  const localList = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
  
  // Xây dựng map theo cả ID và composite key
  const compositeMap = new Map<string, ProductionLog>();
  localList.forEach((l) => {
    const key = `${l.date}_${(l.shift || '').trim()}_${(l.productId || '').trim()}_${(l.lineId || '').trim()}`;
    compositeMap.set(key, l);
  });

  const normalizedLogs = logs.map((incoming) => {
    const key = `${incoming.date}_${(incoming.shift || '').trim()}_${(incoming.productId || '').trim()}_${(incoming.lineId || '').trim()}`;
    const existing = compositeMap.get(key);
    if (existing) {
      // Giữ nguyên id của bản ghi đã có để lệnh upsert trên Supabase và local cập nhật chính xác dòng đó
      return { ...incoming, id: existing.id };
    }
    return incoming;
  });

  const logMap = new Map<string, ProductionLog>(localList.map((l) => [l.id, l]));
  normalizedLogs.forEach((l) => logMap.set(l.id, l));
  
  const { deduplicated } = deduplicateProductionLogs(Array.from(logMap.values()));


  if (supabase && isSupabaseConfigured) {
    try {
      const positiveLogs = normalizedLogs.filter(log => Number(log.actualUnits) > 0);
      if (positiveLogs.length > 0) {
        const ids = [...new Set(positiveLogs.map(log => log.productId))];
        // Một truy vấn nhẹ, không thay đổi danh mục hoặc lấy dữ liệu lịch sử ngoài phạm vi.
        const { data: masterRows, error: masterError } = await supabase
          .from('products').select('id, group').in('id', ids);
        if (masterError) throw masterError;
        const masterMap = new Map((masterRows || []).map(row => [row.id, row]));
        for (const log of positiveLogs) {
          const error = productionWriteIdentityError(log, masterMap.get(log.productId));
          if (error) throw new Error(error);
        }
      }
      const rows = normalizedLogs.map((log) => ({
        id: log.id,
        date: log.date,
        line_id: log.lineId,
        line_name: log.lineName,
        product_id: log.productId,
        product_name: log.productName,
        product_group: log.productGroup,
        actual_units: log.actualUnits,
        workers_count: log.workersCount,
        official_workers: log.officialWorkers ?? null,
        seasonal_workers: log.seasonalWorkers ?? null,
        equivalent_factor: log.equivalentFactor,
        equivalent_products: log.equivalentProducts,
        labor_productivity_percent: log.laborProductivityPercent,
        shift: log.shift,
        technician_name: log.technicianName,
        hourly_actuals: log.hourlyActuals || {},
        hourly_workers: sanitizeHourlyWorkersForWrite(log.hourlyWorkers),
        hourly_official_workers: log.hourlyOfficialWorkers || {},
        hourly_seasonal_workers: log.hourlySeasonalWorkers || {},
      }));
      const { error } = await supabase.from('production_logs').upsert(rows);
      if (error) throw error;
      const changedIds = normalizedLogs.map((l) => l.id).filter(Boolean);
      broadcastTableUpdate(
        'production_logs',
        changedIds.length <= 20 ? { action: 'upsert_many', ids: changedIds } : { action: 'refresh' }
      );
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi upsert production_logs:', err?.message || err);
      throw err;
    }
  }
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, deduplicated);
}

export async function saveAllProductionLogs(logs: ProductionLog[]): Promise<void> {
  setLocal(STORAGE_KEYS.PRODUCTION_LOGS, logs);

  if (supabase && isSupabaseConfigured && logs.length > 0) {
    try {
      const rows = logs.map((log) => ({
        id: log.id,
        date: log.date,
        line_id: log.lineId,
        line_name: log.lineName,
        product_id: log.productId,
        product_name: log.productName,
        product_group: log.productGroup,
        actual_units: log.actualUnits,
        workers_count: log.workersCount,
        official_workers: log.officialWorkers ?? null,
        seasonal_workers: log.seasonalWorkers ?? null,
        equivalent_factor: log.equivalentFactor,
        equivalent_products: log.equivalentProducts,
        labor_productivity_percent: log.laborProductivityPercent,
        shift: log.shift,
        technician_name: log.technicianName,
        hourly_actuals: log.hourlyActuals || {},
        hourly_workers: sanitizeHourlyWorkersForWrite(log.hourlyWorkers),
        hourly_official_workers: log.hourlyOfficialWorkers || {},
        hourly_seasonal_workers: log.hourlySeasonalWorkers || {},
      }));
      const { error } = await supabase.from('production_logs').upsert(rows);
      if (error) console.warn('[storage] Lưu trữ production_logs lên Supabase:', error.message || error);
      broadcastTableUpdate('production_logs', { action: 'refresh' });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu production_logs lên Supabase:', err?.message || err);
    }
  }
}

// --------------------------------------------------------------------
// ĐỒNG BỘ RIÊNG CHO TAB 'GHI NHẬT KÝ CA' (SHIFT LOG / HOURLY LOGS)
// --------------------------------------------------------------------
let hasGranularSchema: boolean | null = false; // Mặc định dùng schema tiêu chuẩn (hourly_actuals JSONB) để đạt hiệu năng cao nhất và tương thích 100%

export interface HourlyLogPayload {
  work_date: string;
  department: string;
  product_code: string;
  shift: string;
  quantity: number;
  status?: string;
  productId?: string;
  productName?: string;
  allHourlyActuals?: Record<string, number>;
}

// Helper phát hiện lỗi kết nối / timeout mạng tạm thời (Failed to fetch, timeout, 57014, NetworkError)
export function isTransientNetworkError(err: any): boolean {
  if (!err) return false;
  const msg = (typeof err === 'string' ? err : err.message || err.details || '') + '';
  const code = (err.code || '') + '';
  return (
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('Load failed') ||
    msg.includes('timeout') ||
    msg.includes('AbortError') ||
    msg.includes('socket') ||
    msg.includes('offline') ||
    code === '57014'
  );
}

// Background queue để tự động đồng bộ lại khi có mạng
const pendingOfflineRecords = new Map<string, any>();
// A refresh must not overwrite today while queued/local hourly edits are being saved.
export function hasPendingProductionWrites(): boolean {
  return pendingOfflineRecords.size > 0 || inFlightHourlyUpserts.size > 0;
}


async function flushPendingOfflineQueue() {
  if (!supabase || !isSupabaseConfigured || pendingOfflineRecords.size === 0) return;
  const records = Array.from(pendingOfflineRecords.values());
  console.info(`[storage] Đang đồng bộ lại ${records.length} bản ghi chờ lên Supabase...`);
  try {
    const { error } = await supabase.from('production_logs').upsert(records);
    if (!error) {
      console.info('✅ Đã đồng bộ thành công các bản ghi ngoại tuyến lên Supabase.');
      pendingOfflineRecords.clear();
      broadcastTableUpdate('production_logs');
    }
  } catch (e) {
    console.warn('[storage] Thử đồng bộ ngoại tuyến chưa thành công, sẽ thử lại sau:', e);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.info('[storage] Trình duyệt đã kết nối mạng trở lại, kích hoạt đồng bộ.');
    flushPendingOfflineQueue();
  });
  setInterval(() => {
    if (pendingOfflineRecords.size > 0 && navigator.onLine !== false) {
      flushPendingOfflineQueue();
    }
  }, 25000);
}

export async function fetchShiftProductionLogs(
  selectedDate: string,
  selectedDept?: string
): Promise<{ data: any[] | null; error: any }> {
  if (!supabase || !isSupabaseConfigured) {
    return { data: null, error: new Error('Supabase chưa được cấu hình') };
  }

  try {
    let rows: any[] = [];

    // Nếu chưa xác định hoặc đã xác nhận database hỗ trợ cột work_date
    if (hasGranularSchema === true) {
      let res: any = null;
      try {
        res = await withTimeout<any>(
          (signal) =>
            supabase!
              .from('production_logs')
              .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS_GRANULAR)
              .eq('work_date', selectedDate)
              .abortSignal(signal),
          10000
        );
      } catch (e: any) {
        res = { error: e };
      }
      
      // Nếu bảng chưa có cột work_date (lỗi PGRST204 hoặc 42703), fallback sang cột date
      if (res?.error && (res.error.code === 'PGRST204' || res.error.code === '42703' || res.error.message?.includes('work_date') || res.error.message?.includes('schema cache'))) {
        hasGranularSchema = false;
        try {
          res = await withTimeout<any>(
            (signal) =>
              supabase!
                .from('production_logs')
                .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
                .eq('date', selectedDate)
                .abortSignal(signal),
            10000
          );
        } catch (e: any) {
          res = { error: e };
        }
      }

      if (res?.error) {
        console.warn('[storage] Mạng gián đoạn hoặc timeout khi tải nhật ký ca, dùng bộ nhớ cục bộ:', res.error?.message || res.error);
        const localLogs = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
        rows = localLogs.filter((l) => l.date === selectedDate);
        return { data: rows, error: null };
      }
      rows = res?.data || [];
    } else {
      // Schema tiêu chuẩn (cột date) — chỉ select đúng các cột cần thiết
      let res: any = null;
      try {
        res = await withTimeout<any>(
          (signal) =>
            supabase!
              .from('production_logs')
              .select(DB_SELECT_COLUMNS.PRODUCTION_LOGS)
              .eq('date', selectedDate)
              .abortSignal(signal),
          10000
        );
      } catch (e: any) {
        res = { error: e };
      }

      if (res?.error) {
        console.warn('[storage] Mạng gián đoạn hoặc timeout khi tải nhật ký ca, dùng bộ nhớ cục bộ:', res.error?.message || res.error);
        const localLogs = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
        rows = localLogs.filter((l) => l.date === selectedDate);
        return { data: rows, error: null };
      }
      rows = res?.data || [];
    }

    if (selectedDept && selectedDept !== 'ALL') {
      rows = rows.filter((r: any) => {
        const d = r.department || r.product_group;
        return !d || d === selectedDept;
      });
    }

    return { data: rows, error: null };
  } catch (err: any) {
    if (isTransientNetworkError(err)) {
      console.warn('[storage] Ngoại lệ mạng khi fetch shift production logs, nạp từ local storage:', err?.message || err);
      const localLogs = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, INITIAL_PRODUCTION_LOGS);
      const rows = localLogs.filter((l) => l.date === selectedDate);
      return { data: rows, error: null };
    }
    console.error('[storage] Ngoại lệ khi fetch shift production logs:', err);
    return { data: null, error: err };
  }
}

// Hàng đợi đơn chuyến (Single-flight Queue) để chống xung đột khóa hàng (Row Lock Contention / Deadlock)
const inFlightHourlyUpserts = new Map<string, Promise<any>>();

export async function upsertHourlyProductionLog(
  payload: HourlyLogPayload
): Promise<{ data: any; error: any }> {
  if (!supabase || !isSupabaseConfigured) {
    return { data: null, error: new Error('Supabase chưa được cấu hình. Dữ liệu đang được lưu vào bộ nhớ cục bộ.') };
  }

  const queueKey = `${payload.work_date}_${payload.productId || payload.product_code}`;
  const previousOp = inFlightHourlyUpserts.get(queueKey) || Promise.resolve();

  const currentOp = previousOp
    .catch(() => {})
    .then(async () => {
      return executeUpsertHourlyInternal(payload);
    });

  inFlightHourlyUpserts.set(queueKey, currentOp);

  try {
    const res = await currentOp;
    return res;
  } finally {
    if (inFlightHourlyUpserts.get(queueKey) === currentOp) {
      inFlightHourlyUpserts.delete(queueKey);
    }
  }
}

async function executeUpsertHourlyInternal(
  payload: HourlyLogPayload
): Promise<{ data: any; error: any }> {
  const cleanSlot = (payload.shift || '').replace(/\s+/g, ''); // Ví dụ: '8H-9H'
  const qty = Number(payload.quantity || 0);

  // 1. Thử ghi theo Granular Schema (nếu database đã xác nhận có các cột work_date, department, product_code,...)
  if (hasGranularSchema === true) {
    try {
      const record = {
        work_date: payload.work_date,
        department: payload.department,
        product_code: payload.product_code,
        shift: cleanSlot,
        quantity: qty,
        status: payload.status || 'OK'
      };

      const res = await supabase.from('production_logs').upsert(record, {
        onConflict: 'work_date,product_code,shift'
      });

      if (!res.error) {
        broadcastTableUpdate('production_logs');
        return { data: res.data, error: null };
      }

      if (
        res.error.code === 'PGRST204' || 
        res.error.code === '42703' || 
        res.error.code === '42P10' || 
        res.error.message?.includes('department') || 
        res.error.message?.includes('work_date')
      ) {
        hasGranularSchema = false;
      } else {
        console.warn('[storage] Lỗi UPSERT granular:', res.error);
        return { data: null, error: res.error };
      }
    } catch {
      hasGranularSchema = false;
    }
  }

  // 2. Schema Tiêu Chuẩn (Bảng production_logs chuẩn với hourly_actuals JSONB)
  try {
    const localProducts = getLocal<ProductDefinition[]>(STORAGE_KEYS.PRODUCTS, SUNHOUSE_PRODUCTS);
    const prod = localProducts.find(
      (p) => p.id === payload.productId || p.code === payload.product_code || p.id === payload.product_code || p.name.includes(payload.product_code)
    );

    const targetProdId = prod ? prod.id : (payload.productId || payload.product_code);
    const targetProdName = prod ? prod.name : (payload.productName || payload.product_code);
    const targetDept = prod ? prod.group : (payload.department === 'BG' ? 'BG' : payload.department === 'RMA' ? 'RMA' : 'MLN');
    const factor = prod ? prod.factor : 1.0;

    const lineId = targetDept === 'BG' ? 'line-bg-02' : targetDept === 'RMA' ? 'line-rma-03' : 'line-mln-01';
    const lineName = targetDept === 'BG' ? 'DCBG' : targetDept === 'RMA' ? 'DCRMA' : 'DCRO';

    // Cập nhật Local Storage NGAY LẬP TỨC để đảm bảo 100% dữ liệu không bị mất
    const localLogs = getLocal<ProductionLog[]>(STORAGE_KEYS.PRODUCTION_LOGS, []);
    const localIdx = localLogs.findIndex(
      (l) => l.date === payload.work_date && (l.productId === targetProdId || l.productId === payload.product_code)
    );

    let rowId = `log-${payload.work_date}-${targetProdId}`;
    let existingLog: ProductionLog | undefined = localIdx !== -1 ? localLogs[localIdx] : undefined;
    if (existingLog) {
      rowId = existingLog.id;
    }

    const rawHourly: Record<string, number> = payload.allHourlyActuals
      ? { ...payload.allHourlyActuals }
      : { ...(existingLog?.hourlyActuals || {}), [cleanSlot]: qty };

    const sanitizedHourly: Record<string, number> = {};
    Object.entries(rawHourly).forEach(([k, v]) => {
      if (isValidHourlySlot(k)) {
        sanitizedHourly[k] = Number(v) || 0;
      }
    });

    const totalUnits = Object.values(sanitizedHourly).reduce((sum, v) => sum + (Number(v) || 0), 0);
    const currentFactor = existingLog?.equivalentFactor || factor;
    const eqUnits = Math.round(totalUnits * currentFactor);

    const updatedLog: ProductionLog = {
      id: rowId,
      date: payload.work_date,
      lineId: existingLog?.lineId || lineId,
      lineName: existingLog?.lineName || lineName,
      productId: targetProdId,
      productName: existingLog?.productName || targetProdName,
      productGroup: existingLog?.productGroup || targetDept,
      actualUnits: totalUnits,
      workersCount: existingLog?.workersCount || 0,
      officialWorkers: existingLog?.officialWorkers,
      seasonalWorkers: existingLog?.seasonalWorkers,
      equivalentFactor: currentFactor,
      equivalentProducts: eqUnits,
      laborProductivityPercent: existingLog?.laborProductivityPercent || 0,
      shift: existingLog?.shift || "Ca HC (08:00 - 17:00)",
      technicianName: existingLog?.technicianName || '',
      hourlyActuals: sanitizedHourly,
      hourlyWorkers: existingLog?.hourlyWorkers || {},
      hourlyOfficialWorkers: existingLog?.hourlyOfficialWorkers || {},
      hourlySeasonalWorkers: existingLog?.hourlySeasonalWorkers || {},
    };

    if (localIdx !== -1) {
      localLogs[localIdx] = updatedLog;
    } else {
      localLogs.unshift(updatedLog);
    }
    setLocal(STORAGE_KEYS.PRODUCTION_LOGS, localLogs);

    // Chuẩn bị payload đồng bộ lên Supabase tương thích chính xác với schema tiêu chuẩn
    const standardRecord = {
      id: updatedLog.id,
      date: updatedLog.date,
      line_id: updatedLog.lineId,
      line_name: updatedLog.lineName,
      product_id: updatedLog.productId,
      product_name: updatedLog.productName,
      product_group: updatedLog.productGroup,
      actual_units: updatedLog.actualUnits,
      workers_count: updatedLog.workersCount,
      official_workers: updatedLog.officialWorkers ?? null,
      seasonal_workers: updatedLog.seasonalWorkers ?? null,
      equivalent_factor: updatedLog.equivalentFactor,
      equivalent_products: updatedLog.equivalentProducts,
      labor_productivity_percent: updatedLog.laborProductivityPercent,
      shift: updatedLog.shift,
      technician_name: updatedLog.technicianName,
      hourly_actuals: updatedLog.hourlyActuals,
      hourly_workers: updatedLog.hourlyWorkers,
      hourly_official_workers: updatedLog.hourlyOfficialWorkers,
      hourly_seasonal_workers: updatedLog.hourlySeasonalWorkers,
    };

    let res: any = null;
    try {
      res = await supabase.from('production_logs').upsert(standardRecord);
    } catch (e: any) {
      res = { error: e };
    }

    // Nếu gặp lỗi mạng tạm thời hoặc timeout (Failed to fetch, 57014), tự động thử gửi lại sau 600ms
    if (res?.error && isTransientNetworkError(res.error)) {
      console.warn('[storage] Phát hiện mạng chập chờn hoặc timeout, tự động gửi lại sau 600ms...', res.error?.message || res.error);
      await new Promise((r) => setTimeout(r, 600));
      try {
        res = await supabase.from('production_logs').upsert(standardRecord);
      } catch (e: any) {
        res = { error: e };
      }
    }

    if (res?.error) {
      // Nếu là lỗi mất kết nối mạng hoặc timeout (Failed to fetch, 57014, NetworkError)
      if (isTransientNetworkError(res.error)) {
        console.warn('[storage] Mất kết nối mạng tạm thời (Failed to fetch / Timeout). Bản ghi đã được bảo toàn an toàn trên máy cục bộ (LocalStorage) và lưu vào hàng đợi đồng bộ tự động.');
        pendingOfflineRecords.set(standardRecord.id, standardRecord);
        broadcastTableUpdate('production_logs', { action: 'hourly_upsert', id: standardRecord.id });
        return { data: null, error: null }; // Bỏ qua lỗi toast làm phiền người dùng vì đã lưu an toàn vào LocalStorage
      }
      console.error('[storage] Lỗi lưu production_logs (schema tiêu chuẩn):', res.error);
      return { data: null, error: res.error };
    }

    pendingOfflineRecords.delete(standardRecord.id);
    broadcastTableUpdate('production_logs', { action: 'hourly_upsert', id: standardRecord.id });
    return { data: res?.data, error: null };
  } catch (err: any) {
    if (isTransientNetworkError(err)) {
      console.warn('[storage] Ngoại lệ mạng (Failed to fetch / Timeout). Dữ liệu đã được bảo toàn an toàn trên máy cục bộ.');
      broadcastTableUpdate('production_logs', { action: 'hourly_upsert', id: payload.productId || payload.product_code });
      return { data: null, error: null };
    }
    console.error('[storage] Ngoại lệ khi lưu production_logs:', err);
    return { data: null, error: err };
  }
}

// ==========================================
// 5. KẾ HOẠCH THÁNG (MONTHLY PLAN)
// ==========================================
export type MonthlyPlanData = {
  [yearMonth: string]: { [productId: string]: { [day: number]: number } };
};

export async function getMonthlyPlan(requireCloud = false): Promise<MonthlyPlanData> {
  const today = new Date();
  const currentYearMonthStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
  const initial: MonthlyPlanData = { [currentYearMonthStr]: {} };

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('monthly_plan')
            .select(DB_SELECT_COLUMNS.MONTHLY_PLAN)
            .eq('id', 'default_plan')
            .abortSignal(signal)
            .single(),
        10000
      );

      if (!error && data && data.plan_data) {
        if (!requireCloud) setLocal(STORAGE_KEYS.MONTHLY_PLAN, data.plan_data);
        return data.plan_data as MonthlyPlanData;
      }
      if (requireCloud) throw error || new Error('Missing monthly plan');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải monthly_plan từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<MonthlyPlanData>(STORAGE_KEYS.MONTHLY_PLAN, initial);
}

export async function saveMonthlyPlan(plan: MonthlyPlanData): Promise<void> {
  setLocal(STORAGE_KEYS.MONTHLY_PLAN, plan);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('monthly_plan').upsert({
        id: 'default_plan',
        plan_data: plan,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu monthly_plan lên Supabase:', error.message || error);
      broadcastTableUpdate('monthly_plan');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu monthly_plan:', err?.message || err);
    }
  }
}

// ==========================================
// 6. MỤC TIÊU NSLĐ THÁNG (MONTHLY TARGETS)
// ==========================================
export async function getMonthlyTargets(requireCloud = false): Promise<Record<string, number>> {
  const defaults: Record<string, number> = {};
  for (const y of [2025, 2026]) {
    for (let m = 1; m <= 12; m++) {
      defaults[`${y}-${m}`] = 110;
    }
  }

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('monthly_targets')
            .select(DB_SELECT_COLUMNS.MONTHLY_TARGETS)
            .eq('id', 'default_targets')
            .abortSignal(signal)
            .single(),
        10000
      );

      if (!error && data && data.targets_data) {
        if (!requireCloud) setLocal(STORAGE_KEYS.MONTHLY_TARGETS, data.targets_data);
        return data.targets_data as Record<string, number>;
      }
      if (requireCloud) throw error || new Error('Missing targets snapshot');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể tải monthly_targets từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<Record<string, number>>(STORAGE_KEYS.MONTHLY_TARGETS, defaults);
}

export async function saveMonthlyTargets(targets: Record<string, number>): Promise<void> {
  setLocal(STORAGE_KEYS.MONTHLY_TARGETS, targets);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('monthly_targets').upsert({
        id: 'default_targets',
        targets_data: targets,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu monthly_targets lên Supabase:', error.message || error);
      broadcastTableUpdate('monthly_targets');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu monthly_targets:', err?.message || err);
    }
  }
}

// ==========================================
// 7. SỐ LIỆU LỊCH SỬ THÁNG (METRICS 2025 / 2026)
// ==========================================
export async function getMonthlyMetrics(year: 2025 | 2026, requireCloud = false): Promise<MonthlyMetric[]> {
  const key = year === 2025 ? STORAGE_KEYS.METRICS_2025 : STORAGE_KEYS.METRICS_2026;
  const initial = year === 2025 ? HISTORICAL_2025 : HISTORICAL_2026;

  const enforceLocked2026 = (list: MonthlyMetric[]) => {
    if (year !== 2026 || !Array.isArray(list)) return list;
    return list.map((m) => {
      if (m.month === 1) return { ...m, laborProductivityPercent: 90.14, productionMandays: 1790.86, equivalentProducts: 14577, actualProducts: 12747 };
      if (m.month === 2) return { ...m, laborProductivityPercent: 96.69, productionMandays: 1277.2, equivalentProducts: 11151, actualProducts: 7704 };
      if (m.month === 3) return { ...m, laborProductivityPercent: 93.95, productionMandays: 2770.55, equivalentProducts: 23503, actualProducts: 16609 };
      if (m.month === 4) return { ...m, laborProductivityPercent: 94.41, productionMandays: 2416.591, equivalentProducts: 20601, actualProducts: 15070 };
      if (m.month === 5) return { ...m, laborProductivityPercent: 108.4, productionMandays: 2498.403, equivalentProducts: 24456, actualProducts: 13311 };
      if (m.month === 6) return { ...m, laborProductivityPercent: 131.6, productionMandays: 1848, equivalentProducts: 21962, actualProducts: 13000 };
      if (m.month === 7) return { ...m, laborProductivityPercent: 135.5, actualProducts: 13025, equivalentProducts: 17233, productionMandays: 1408 };
      if (m.month === 8) return { ...m, laborProductivityPercent: 133.6, actualProducts: 12615, equivalentProducts: 19601, productionMandays: 1625 };
      if (m.month === 9) return { ...m, laborProductivityPercent: 130.98, actualProducts: 15456, equivalentProducts: 22667, productionMandays: 1916.46 };
      return m;
    });
  };

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('monthly_metrics')
            .select(DB_SELECT_COLUMNS.MONTHLY_METRICS)
            .eq('id', `metrics_${year}`)
            .abortSignal(signal)
            .single(),
        10000
      );

      if (!error && data && data.metrics_data) {
        const guarded = enforceLocked2026(data.metrics_data as MonthlyMetric[]);
        if (!requireCloud) setLocal(key, guarded);
        return guarded;
      }
      if (requireCloud) throw error || new Error('Missing metrics snapshot');
    } catch (err) {
      if (requireCloud) throw err;
      console.warn(`[storage] Không thể tải metrics ${year} từ Supabase, dùng local fallback:`, err);
    }
  }
  const localVal = getLocal<MonthlyMetric[]>(key, initial);
  return enforceLocked2026(localVal);
}

export async function saveMonthlyMetrics(year: 2025 | 2026, metrics: MonthlyMetric[]): Promise<void> {
  const key = year === 2025 ? STORAGE_KEYS.METRICS_2025 : STORAGE_KEYS.METRICS_2026;
  const metricsToSave = (year === 2026 && Array.isArray(metrics)) ? metrics.map((m) => {
    if (m.month === 1) return { ...m, laborProductivityPercent: 90.14, productionMandays: 1790.86, equivalentProducts: 14577, actualProducts: 12747 };
    if (m.month === 2) return { ...m, laborProductivityPercent: 96.69, productionMandays: 1277.2, equivalentProducts: 11151, actualProducts: 7704 };
    if (m.month === 3) return { ...m, laborProductivityPercent: 93.95, productionMandays: 2770.55, equivalentProducts: 23503, actualProducts: 16609 };
    if (m.month === 4) return { ...m, laborProductivityPercent: 94.41, productionMandays: 2416.591, equivalentProducts: 20601, actualProducts: 15070 };
    if (m.month === 5) return { ...m, laborProductivityPercent: 108.4, productionMandays: 2498.403, equivalentProducts: 24456, actualProducts: 13311 };
    if (m.month === 6) return { ...m, laborProductivityPercent: 131.6, productionMandays: 1848, equivalentProducts: 21962, actualProducts: 13000 };
    if (m.month === 7) return { ...m, laborProductivityPercent: 135.5, actualProducts: 13025, equivalentProducts: 17233, productionMandays: 1408 };
    if (m.month === 8) return { ...m, laborProductivityPercent: 133.6, actualProducts: 12615, equivalentProducts: 19601, productionMandays: 1625 };
    if (m.month === 9) return { ...m, laborProductivityPercent: 130.98, actualProducts: 15456, equivalentProducts: 22667, productionMandays: 1916.46 };
    return m;
  }) : metrics;

  setLocal(key, metricsToSave);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('monthly_metrics').upsert({
        id: `metrics_${year}`,
        year: year,
        metrics_data: metricsToSave,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn(`[storage] Lưu metrics ${year} lên Supabase:`, error.message || error);
      broadcastTableUpdate('monthly_metrics');
    } catch (err: any) {
      console.warn(`[storage] Trạng thái kết nối khi lưu metrics ${year}:`, err?.message || err);
    }
  }
}

// ==========================================
// 8. BÁO CÁO HÀNG NGÀY CHI TIẾT (GAS & ASSEMBLY)
// ==========================================
export interface AllDailyReportsBundle {
  gas: DailyReportRowGas[];
  assembly: DailyReportRowAssembly[];
  monthlyScrap: MonthlyScrapReport[];
  weeklyScrap: WeeklyScrapReport[];
  weeklyDclr: WeeklyDclreErrorRate[];
  monthlyDclr: MonthlyDclreErrorRate[];
  declaredImeis: any[];
  scannedImeis: any[];
  declaredImeisUpdatedAt?: string;
  scannedImeisUpdatedAt?: string;
}

// Gom toàn bộ 8 bảng báo cáo hàng ngày vào 1 query duy nhất để tiết kiệm 87% Egress và tải siêu tốc
export async function getAllDailyReports(requireCloud = false): Promise<AllDailyReportsBundle> {
  const result: AllDailyReportsBundle = {
    gas: getLocal<DailyReportRowGas[]>(STORAGE_KEYS.GAS_DAILY, INITIAL_GAS_DAILY_REPORTS),
    assembly: getLocal<DailyReportRowAssembly[]>(STORAGE_KEYS.ASSEMBLY_DAILY, INITIAL_ASSEMBLY_DAILY_REPORTS),
    monthlyScrap: getLocal<MonthlyScrapReport[]>(STORAGE_KEYS.MONTHLY_SCRAP, MONTHLY_SCRAP_REPORT),
    weeklyScrap: getLocal<WeeklyScrapReport[]>(STORAGE_KEYS.WEEKLY_SCRAP, WEEKLY_SCRAP_REPORT),
    weeklyDclr: getLocal<WeeklyDclreErrorRate[]>(STORAGE_KEYS.WEEKLY_DCLR_ERROR, WEEKLY_DCLR_ERROR_RATE),
    monthlyDclr: getLocal<MonthlyDclreErrorRate[]>(STORAGE_KEYS.MONTHLY_DCLR_ERROR, MONTHLY_DCLR_ERROR_RATE),
    declaredImeis: getLocal<any[]>(STORAGE_KEYS.DECLARED_IMEIS, []),
    scannedImeis: getLocal<any[]>(STORAGE_KEYS.SCANNED_IMEIS, []),
  };

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('daily_reports')
            .select(DB_SELECT_COLUMNS.DAILY_REPORTS_BUNDLE)
            .in('id', [
              'gas_daily_reports',
              'assembly_daily_reports',
              'monthly_scrap_report',
              'weekly_scrap_report',
              'weekly_dclr_error',
              'monthly_dclr_error',
              'declared_imeis',
              'scanned_imeis',
            ])
            .abortSignal(signal),
        15000
      );

      if (error) throw error;
      if (requireCloud) {
        const requiredIds = ['gas_daily_reports', 'assembly_daily_reports'];
        if (!Array.isArray(data) || data.some((row: any) => !Array.isArray(row.report_data))) {
          throw new Error('Dữ liệu daily_reports không hợp lệ');
        }
        const confirmed = new Set(data.map((row: any) => row.id));
        if (requiredIds.some(id => !confirmed.has(id))) {
          throw new Error('Thiếu dữ liệu xác nhận từ daily_reports');
        }
        // Optional report IDs may legitimately be absent. An absent optional category
        // is not a new snapshot and must not overwrite the existing local value.
        const optional: Record<string, keyof AllDailyReportsBundle> = {
          monthly_scrap_report: 'monthlyScrap', weekly_scrap_report: 'weeklyScrap',
          weekly_dclr_error: 'weeklyDclr', monthly_dclr_error: 'monthlyDclr',
          declared_imeis: 'declaredImeis', scanned_imeis: 'scannedImeis',
        };
        for (const [id, key] of Object.entries(optional)) {
          if (!confirmed.has(id)) delete result[key];
        }
      }
      if (data && data.length > 0) {
        data.forEach((row: any) => {
          if (row.report_data === undefined || row.report_data === null) return;
          if (row.id === 'gas_daily_reports') {
            result.gas = row.report_data;
            setLocal(STORAGE_KEYS.GAS_DAILY, row.report_data);
          } else if (row.id === 'assembly_daily_reports') {
            result.assembly = row.report_data;
            setLocal(STORAGE_KEYS.ASSEMBLY_DAILY, row.report_data);
          } else if (row.id === 'monthly_scrap_report') {
            result.monthlyScrap = row.report_data;
            setLocal(STORAGE_KEYS.MONTHLY_SCRAP, row.report_data);
          } else if (row.id === 'weekly_scrap_report') {
            result.weeklyScrap = row.report_data;
            setLocal(STORAGE_KEYS.WEEKLY_SCRAP, row.report_data);
          } else if (row.id === 'weekly_dclr_error') {
            result.weeklyDclr = row.report_data;
            setLocal(STORAGE_KEYS.WEEKLY_DCLR_ERROR, row.report_data);
          } else if (row.id === 'monthly_dclr_error') {
            result.monthlyDclr = row.report_data;
            setLocal(STORAGE_KEYS.MONTHLY_DCLR_ERROR, row.report_data);
          } else if (row.id === 'declared_imeis') {
            const rowTs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            const currentLocalTs = Number(getLocal('sunhouse_declared_imeis_ts', 0)) || 0;
            if (rowTs >= currentLocalTs) {
              result.declaredImeis = Array.isArray(row.report_data) ? row.report_data : [];
              result.declaredImeisUpdatedAt = row.updated_at;
              setLocal(STORAGE_KEYS.DECLARED_IMEIS, result.declaredImeis);
              if (row.updated_at) {
                setLocal('sunhouse_declared_imeis_ts', rowTs);
              }
            } else {
              result.declaredImeis = getLocal<any[]>(STORAGE_KEYS.DECLARED_IMEIS, []);
              result.declaredImeisUpdatedAt = new Date(currentLocalTs).toISOString();
            }
          } else if (row.id === 'scanned_imeis') {
            const rowTs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            const currentLocalTs = Number(getLocal('sunhouse_scanned_imeis_ts', 0)) || 0;
            if (rowTs >= currentLocalTs) {
              result.scannedImeis = Array.isArray(row.report_data) ? row.report_data : [];
              result.scannedImeisUpdatedAt = row.updated_at;
              setLocal(STORAGE_KEYS.SCANNED_IMEIS, result.scannedImeis);
              if (row.updated_at) {
                setLocal('sunhouse_scanned_imeis_ts', rowTs);
              }
            } else {
              result.scannedImeis = getLocal<any[]>(STORAGE_KEYS.SCANNED_IMEIS, []);
              result.scannedImeisUpdatedAt = new Date(currentLocalTs).toISOString();
            }
          }
        });
      }
    } catch (err) {
      if (requireCloud) throw err;
      console.warn('[storage] Không thể nạp gói daily_reports từ Supabase:', err);
    }
  }

  return result;
}
export async function getGasDailyReports(): Promise<DailyReportRowGas[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('id, report_type, report_data')
        .eq('id', 'gas_daily_reports')
        .single();

      if (!error && data && data.report_data) {
        setLocal(STORAGE_KEYS.GAS_DAILY, data.report_data);
        return data.report_data as DailyReportRowGas[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải gas_daily_reports từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<DailyReportRowGas[]>(STORAGE_KEYS.GAS_DAILY, INITIAL_GAS_DAILY_REPORTS);
}

export async function saveGasDailyReports(reports: DailyReportRowGas[]): Promise<void> {
  setLocal(STORAGE_KEYS.GAS_DAILY, reports);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'gas_daily_reports',
        report_type: 'gas',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu gas_daily_reports lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu gas_daily_reports:', err?.message || err);
    }
  }
}

export async function getAssemblyDailyReports(): Promise<DailyReportRowAssembly[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('id, report_type, report_data')
        .eq('id', 'assembly_daily_reports')
        .single();

      if (!error && data && data.report_data) {
        setLocal(STORAGE_KEYS.ASSEMBLY_DAILY, data.report_data);
        return data.report_data as DailyReportRowAssembly[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải assembly_daily_reports từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<DailyReportRowAssembly[]>(STORAGE_KEYS.ASSEMBLY_DAILY, INITIAL_ASSEMBLY_DAILY_REPORTS);
}

export async function saveAssemblyDailyReports(reports: DailyReportRowAssembly[]): Promise<void> {
  setLocal(STORAGE_KEYS.ASSEMBLY_DAILY, reports);

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'assembly_daily_reports',
        report_type: 'assembly',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu assembly_daily_reports lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu assembly_daily_reports:', err?.message || err);
    }
  }
}

// ==========================================
// 8B. BÁO CÁO PHẾ PHẨM & TỶ LỆ LỖI (SCRAP & DCLR ERROR)
// ==========================================
export async function getMonthlyScrapReport(): Promise<MonthlyScrapReport[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('report_data')
        .eq('id', 'monthly_scrap_report')
        .maybeSingle();

      if (!error && data?.report_data) {
        setLocal(STORAGE_KEYS.MONTHLY_SCRAP, data.report_data);
        return data.report_data as MonthlyScrapReport[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải monthly_scrap từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<MonthlyScrapReport[]>(STORAGE_KEYS.MONTHLY_SCRAP, MONTHLY_SCRAP_REPORT);
}

export async function saveMonthlyScrapReport(reports: MonthlyScrapReport[]): Promise<void> {
  setLocal(STORAGE_KEYS.MONTHLY_SCRAP, reports);
  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'monthly_scrap_report',
        report_type: 'scrap',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu monthly_scrap lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu monthly_scrap:', err?.message || err);
    }
  }
}

export async function getWeeklyScrapReport(): Promise<WeeklyScrapReport[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('report_data')
        .eq('id', 'weekly_scrap_report')
        .maybeSingle();

      if (!error && data?.report_data) {
        setLocal(STORAGE_KEYS.WEEKLY_SCRAP, data.report_data);
        return data.report_data as WeeklyScrapReport[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải weekly_scrap từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<WeeklyScrapReport[]>(STORAGE_KEYS.WEEKLY_SCRAP, WEEKLY_SCRAP_REPORT);
}

export async function saveWeeklyScrapReport(reports: WeeklyScrapReport[]): Promise<void> {
  setLocal(STORAGE_KEYS.WEEKLY_SCRAP, reports);
  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'weekly_scrap_report',
        report_type: 'scrap',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu weekly_scrap lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu weekly_scrap:', err?.message || err);
    }
  }
}

export async function getWeeklyDclrErrorRate(): Promise<WeeklyDclreErrorRate[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('report_data')
        .eq('id', 'weekly_dclr_error')
        .maybeSingle();

      if (!error && data?.report_data) {
        setLocal(STORAGE_KEYS.WEEKLY_DCLR_ERROR, data.report_data);
        return data.report_data as WeeklyDclreErrorRate[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải weekly_dclr_error từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<WeeklyDclreErrorRate[]>(STORAGE_KEYS.WEEKLY_DCLR_ERROR, WEEKLY_DCLR_ERROR_RATE);
}

export async function saveWeeklyDclrErrorRate(reports: WeeklyDclreErrorRate[]): Promise<void> {
  setLocal(STORAGE_KEYS.WEEKLY_DCLR_ERROR, reports);
  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'weekly_dclr_error',
        report_type: 'dclr_error',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu weekly_dclr_error lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu weekly_dclr_error:', err?.message || err);
    }
  }
}

export async function getMonthlyDclrErrorRate(): Promise<MonthlyDclreErrorRate[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('report_data')
        .eq('id', 'monthly_dclr_error')
        .maybeSingle();

      if (!error && data?.report_data) {
        setLocal(STORAGE_KEYS.MONTHLY_DCLR_ERROR, data.report_data);
        return data.report_data as MonthlyDclreErrorRate[];
      }
    } catch (err) {
      console.warn('[storage] Không thể tải monthly_dclr_error từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<MonthlyDclreErrorRate[]>(STORAGE_KEYS.MONTHLY_DCLR_ERROR, MONTHLY_DCLR_ERROR_RATE);
}

export async function saveMonthlyDclrErrorRate(reports: MonthlyDclreErrorRate[]): Promise<void> {
  setLocal(STORAGE_KEYS.MONTHLY_DCLR_ERROR, reports);
  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'monthly_dclr_error',
        report_type: 'dclr_error',
        report_data: reports,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[storage] Lưu monthly_dclr_error lên Supabase:', error.message || error);
      broadcastTableUpdate('daily_reports');
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu monthly_dclr_error:', err?.message || err);
    }
  }
}

// ==========================================
// 9. QUẢN LÝ IMEI, GIAO DỊCH & CHẤT LƯỢNG (TRANSACTIONS, LABELS, INVENTORY)
// ==========================================
export async function getDeclaredImeis(): Promise<any[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('daily_reports')
        .select('report_data, updated_at')
        .eq('id', 'declared_imeis')
        .maybeSingle();

      if (!error && data && data.report_data !== undefined) {
        const rowTs = data.updated_at ? new Date(data.updated_at).getTime() : 0;
        const localTs = Number(getLocal('sunhouse_declared_imeis_ts', 0)) || 0;
        if (rowTs >= localTs) {
          const list = Array.isArray(data.report_data) ? data.report_data : [];
          setLocal(STORAGE_KEYS.DECLARED_IMEIS, list);
          if (data.updated_at) {
            setLocal('sunhouse_declared_imeis_ts', rowTs);
          }
          return list;
        } else {
          return getLocal<any[]>(STORAGE_KEYS.DECLARED_IMEIS, []);
        }
      }
    } catch (err) {
      console.warn('[storage] Không thể tải declared_imeis từ Supabase, dùng local fallback:', err);
    }
  }
  return getLocal<any[]>(STORAGE_KEYS.DECLARED_IMEIS, []);
}

export async function saveDeclaredImeis(records: any[], timestamp?: number): Promise<void> {
  const ts = timestamp || Date.now();
  setLocal(STORAGE_KEYS.DECLARED_IMEIS, records);
  setLocal('sunhouse_declared_imeis_ts', ts);

  // Đồng bộ nội bộ đa tab trên cùng máy (0 Egress)
  try {
    if (localTabChannel) {
      localTabChannel.postMessage({
        event: 'table_sync_event',
        payload: { table: 'daily_reports', subType: 'declared_imeis', data: records, timestamp: ts, senderId: CLIENT_SESSION_ID },
      });
    }
  } catch (e) {}

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'declared_imeis',
        report_type: 'declared_imei',
        report_data: records,
        updated_at: new Date(ts).toISOString(),
      });
      if (error) console.warn('[storage] Lưu declared_imeis lên Supabase:', error.message || error);
      // Tối ưu Egress: chỉ gửi tín hiệu nhẹ qua Broadcast, máy khác tự nạp lại nếu timestamp mới hơn
      broadcastTableUpdate('daily_reports', { subType: 'declared_imeis', timestamp: ts });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu declared_imeis:', err?.message || err);
    }
  }
}

export async function getScannedImeis(): Promise<any[]> {
  const localList = getLocal<any[]>(STORAGE_KEYS.SCANNED_IMEIS, []);
  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('daily_reports')
            .select('report_data, updated_at')
            .eq('id', 'scanned_imeis')
            .abortSignal(signal)
            .maybeSingle(),
        12000
      );

      if (!error && data && data.report_data !== undefined) {
        const cloudList = Array.isArray(data.report_data) ? data.report_data : [];
        // Hợp nhất danh sách IMEI từ Cloud và Local để đảm bảo không mất bất kỳ mã IMEI nào từ bất kỳ máy nào
        const map = new Map<string, any>();
        cloudList.forEach((it: any) => {
          if (it?.imei) map.set(String(it.imei).toUpperCase(), it);
        });
        localList.forEach((it: any) => {
          if (it?.imei && !map.has(String(it.imei).toUpperCase())) {
            map.set(String(it.imei).toUpperCase(), it);
          }
        });
        const combined = Array.from(map.values()).sort(
          (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
        );
        setLocal(STORAGE_KEYS.SCANNED_IMEIS, combined);
        const rowTs = data.updated_at ? new Date(data.updated_at).getTime() : Date.now();
        setLocal('sunhouse_scanned_imeis_ts', rowTs);
        return combined;
      }
    } catch (err) {
      console.warn('[storage] Không thể tải scanned_imeis từ Supabase, dùng local fallback:', err);
    }
  }
  return localList;
}

export async function saveScannedImeis(records: any[], timestamp?: number): Promise<void> {
  const ts = timestamp || Date.now();
  setLocal(STORAGE_KEYS.SCANNED_IMEIS, records);
  setLocal('sunhouse_scanned_imeis_ts', ts);

  // Phát broadcast cục bộ ngay lập tức cho các tab khác (0 Egress)
  try {
    if (localTabChannel) {
      localTabChannel.postMessage({
        event: 'table_sync_event',
        payload: { table: 'daily_reports', subType: 'scanned_imeis', data: records, timestamp: ts, senderId: CLIENT_SESSION_ID }
      });
    }
  } catch (e) {}

  if (supabase && isSupabaseConfigured) {
    try {
      const { error } = await supabase.from('daily_reports').upsert({
        id: 'scanned_imeis',
        report_type: 'scanned_imei',
        report_data: records,
        updated_at: new Date(ts).toISOString(),
      });
      if (error) console.warn('[storage] Lưu scanned_imeis lên Supabase:', error.message || error);
      // Tối ưu Egress: chỉ gửi tín hiệu nhẹ qua Broadcast, không nhân bản toàn bộ mảng IMEI ra tất cả máy
      broadcastTableUpdate('daily_reports', { subType: 'scanned_imeis', timestamp: ts });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu scanned_imeis:', err?.message || err);
    }
  }
}

// Bảng nhật ký giao dịch (Transactions) - Giới hạn tối đa 100 bản ghi mới nhất để tiết kiệm tối đa Egress
export async function getTransactions(limit: number = 100): Promise<any[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 100));
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('transactions')
            .select(DB_SELECT_COLUMNS.TRANSACTIONS)
            .order('created_at', { ascending: false })
            .limit(safeLimit)
            .abortSignal(signal),
        10000
      );

      if (!error && data) return data;
    } catch (err) {
      console.warn('[storage] Không thể tải transactions:', err);
    }
  }
  return [];
}

// Bảng nhật ký nhãn/tem (Labels) - Giới hạn tối đa 100 bản ghi mới nhất để tiết kiệm tối đa Egress
export async function getLabels(limit: number = 100): Promise<any[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 100));
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('labels')
            .select(DB_SELECT_COLUMNS.LABELS)
            .order('print_date', { ascending: false })
            .limit(safeLimit)
            .abortSignal(signal),
        10000
      );

      if (!error && data) return data;
    } catch (err) {
      console.warn('[storage] Không thể tải labels:', err);
    }
  }
  return [];
}

// Bảng tồn kho (Inventory) - Chỉ chọn các cột cần thiết & giới hạn an toàn
export async function getInventory(limit: number = 500): Promise<any[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 500));
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('inventory')
            .select(DB_SELECT_COLUMNS.INVENTORY)
            .order('updated_at', { ascending: false })
            .limit(safeLimit)
            .abortSignal(signal),
        10000
      );

      if (!error && data) return data;
    } catch (err) {
      console.warn('[storage] Không thể tải inventory:', err);
    }
  }
  return [];
}

// Bảng lệnh sản xuất (Production Orders) - Giới hạn tối đa 100 bản ghi gần nhất
export async function getProductionOrders(limit: number = 100): Promise<any[]> {
  if (supabase && isSupabaseConfigured) {
    try {
      const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 100));
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('production_orders')
            .select(DB_SELECT_COLUMNS.PRODUCTION_ORDERS)
            .order('start_date', { ascending: false })
            .limit(safeLimit)
            .abortSignal(signal),
        10000
      );

      if (!error && data) return data;
    } catch (err) {
      console.warn('[storage] Không thể tải production_orders:', err);
    }
  }
  return [];
}

// ==========================================
// 9B. BẢN NHÁP FORM NHẬT KÝ CA (FORM DRAFTS & LIVE SYNC)
// ==========================================
export interface FormDraftData {
  date: string;
  shift: string;
  slots: string[];
  items: any[];
  officialRO: Record<string, number>;
  seasonalRO: Record<string, number>;
  officialBG: Record<string, number>;
  seasonalBG: Record<string, number>;
  officialRMA: Record<string, number>;
  seasonalRMA: Record<string, number>;
  technician: string;
  senderId?: string;
  updatedAt: string;
}



export function getTodayDateString(): string {
  const d = new Date();
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

export function isDraftFromPastDay(draftDate?: string): boolean {
  if (!draftDate) return false;
  const todayStr = getTodayDateString();
  return draftDate < todayStr;
}

export function getFormDraftTimestamp(
  draft?: Partial<FormDraftData> | null,
  fallbackIso?: string | null
): number {
  const candidates = [draft?.updatedAt, fallbackIso];
  for (const raw of candidates) {
    if (!raw) continue;
    const ts = Date.parse(String(raw));
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

const DIRTY_DRAFTS_STORAGE_KEY = 'sunhouse_dirty_form_drafts';

function readDirtyDraftMap(): Record<string, number> {
  return getLocal<Record<string, number>>(DIRTY_DRAFTS_STORAGE_KEY, {}) || {};
}

function writeDirtyDraftMap(map: Record<string, number>): void {
  setLocal(DIRTY_DRAFTS_STORAGE_KEY, map);
}

export function markFormDraftDirty(date: string, shift: string, ts?: number): void {
  if (!date || !shift) return;
  const key = `${date}_${shift}`;
  const map = readDirtyDraftMap();
  const nextTs = ts && Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  map[key] = Math.max(map[key] || 0, nextTs);
  writeDirtyDraftMap(map);
}

export function clearFormDraftDirty(date: string, shift: string, upToTs?: number): void {
  if (!date || !shift) return;
  const key = `${date}_${shift}`;
  const map = readDirtyDraftMap();
  if (!(key in map)) return;
  if (upToTs !== undefined && map[key] > upToTs) return;
  delete map[key];
  writeDirtyDraftMap(map);
}

export function isFormDraftDirty(date: string, shift: string): boolean {
  if (!date || !shift) return false;
  const key = `${date}_${shift}`;
  const map = readDirtyDraftMap();
  return Boolean(map[key] && map[key] > 0);
}

export function getFormDraftDirtyTimestamp(date: string, shift: string): number {
  if (!date || !shift) return 0;
  const key = `${date}_${shift}`;
  const map = readDirtyDraftMap();
  return map[key] || 0;
}

export function getLocalFormDraft(date: string, shift: string): FormDraftData | null {
  if (!date || !shift) return null;
  if (isDraftFromPastDay(date)) {
    clearFormDraft(date, shift);
    return null;
  }
  const localKey = `sunhouse_draft_${date}_${shift}`;
  const localData = getLocal<FormDraftData | null>(localKey, null);
  if (localData && isDraftFromPastDay(localData.date)) {
    clearFormDraft(date, shift);
    return null;
  }
  return localData;
}

export async function getFormDraft(date: string, shift: string): Promise<FormDraftData | null> {
  // Nếu ngày của bản nháp nhỏ hơn ngày hôm nay (dữ liệu ca hôm trước không được ghi nhận), tự động xóa bỏ
  if (isDraftFromPastDay(date)) {
    clearFormDraft(date, shift);
    return null;
  }

  const localKey = `sunhouse_draft_${date}_${shift}`;
  const localData = getLocalFormDraft(date, shift);
  const localTs = getFormDraftTimestamp(localData);
  const localDirty = isFormDraftDirty(date, shift);

  if (supabase && isSupabaseConfigured) {
    try {
      const draftId = `draft_${date || ''}_${(shift || '').replace(/[^a-zA-Z0-9]/g, '_')}`;
      const { data, error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('daily_reports')
            .select('report_data, updated_at')
            .eq('id', draftId)
            .abortSignal(signal)
            .maybeSingle(),
        8000
      );

      if (!error && data?.report_data) {
        const rawCloud = data.report_data as FormDraftData;
        if (rawCloud && isDraftFromPastDay(rawCloud.date)) {
          clearFormDraft(date, shift);
          return null;
        }
        const cloudTs = getFormDraftTimestamp(rawCloud, data.updated_at);
        const cloudDraft: FormDraftData = rawCloud.updatedAt
          ? rawCloud
          : { ...rawCloud, updatedAt: data.updated_at || new Date().toISOString() };

        // Chỉ giữ bản nháp local khi người dùng thực sự vừa chỉnh sửa cục bộ (dirty) và local mới hơn Supabase
        if (localData && localDirty && localTs > cloudTs) {
          return localData;
        }

        // Nếu bản Cloud mới hơn hoặc local không có chỉnh sửa chưa lưu, cập nhật cache local theo Cloud
        setLocal(localKey, cloudDraft);
        clearFormDraftDirty(date, shift, cloudTs);
        return cloudDraft;
      }
    } catch (err) {
      console.warn('[storage] Không thể tải form draft từ Supabase:', err);
    }
  }
  return localData;
}

export async function saveFormDraft(draft: FormDraftData): Promise<void> {
  const nowIso = new Date().toISOString();
  const normalizedDraft: FormDraftData = {
    ...draft,
    senderId: draft.senderId || CLIENT_SESSION_ID,
    updatedAt: draft.updatedAt || nowIso,
  };
  const localKey = `sunhouse_draft_${normalizedDraft.date}_${normalizedDraft.shift}`;
  const existingLocal = getLocal<FormDraftData | null>(localKey, null);
  const existingTs = getFormDraftTimestamp(existingLocal);
  const nextTs = getFormDraftTimestamp(normalizedDraft, nowIso);

  if (nextTs >= existingTs) {
    setLocal(localKey, normalizedDraft);
    setLocal('sunhouse_last_active_form_draft', normalizedDraft);
  }
  markFormDraftDirty(normalizedDraft.date, normalizedDraft.shift, nextTs);

  if (supabase && isSupabaseConfigured) {
    try {
      const draftId = `draft_${normalizedDraft.date || ''}_${(normalizedDraft.shift || '').replace(/[^a-zA-Z0-9]/g, '_')}`;
      const { error } = await withTimeout<any>(
        (signal) =>
          supabase!
            .from('daily_reports')
            .upsert({
              id: draftId,
              report_type: 'form_draft',
              report_data: normalizedDraft,
              updated_at: normalizedDraft.updatedAt,
            })
            .abortSignal(signal),
        8000
      );
      if (error) {
        console.warn('[storage] Lưu form draft lên Supabase:', error.message || error);
      } else {
        clearFormDraftDirty(normalizedDraft.date, normalizedDraft.shift, nextTs);
      }
      broadcastTableUpdate('daily_reports', { subType: 'form_draft', draftId, data: normalizedDraft, senderId: CLIENT_SESSION_ID, timestamp: Date.now() });
    } catch (err: any) {
      console.warn('[storage] Trạng thái kết nối khi lưu form draft:', err?.message || err);
    }
  }
}

export async function clearFormDraft(date: string, shift: string): Promise<void> {
  const localKey = `sunhouse_draft_${date}_${shift}`;
  try {
    localStorage.removeItem(localKey);
    localStorage.removeItem('sunhouse_last_active_form_draft');
  } catch (e) {}

  if (supabase && isSupabaseConfigured) {
    try {
      const draftId = `draft_${date || ''}_${(shift || '').replace(/[^a-zA-Z0-9]/g, '_')}`;
      await supabase.from('daily_reports').delete().eq('id', draftId);
    } catch (err) {
      console.warn('[storage] Xóa form draft thất bại:', err);
    }
  }
}

export function sendLiveFormBroadcast(draft: Partial<FormDraftData>): void {
  // Đồng bộ đa tab tức thì qua BroadcastChannel cục bộ (0ms)
  try {
    if (localTabChannel) {
      localTabChannel.postMessage({
        event: 'form_cell_change',
        payload: { ...draft, senderId: CLIENT_SESSION_ID, timestamp: Date.now() },
      });
    }
  } catch (e) {}

  if (!supabase || !isSupabaseConfigured) return;
  try {
    const ch = getSharedBroadcastChannel();
    if (!ch) return;
    ch.send({
      type: 'broadcast',
      event: 'form_cell_change',
      payload: { ...draft, senderId: CLIENT_SESSION_ID, timestamp: Date.now() },
    });
  } catch (err) {
    console.warn('[storage] Gửi broadcast thất bại:', err);
  }
}

export function sendImeiScannedBroadcast(payload: any): void {
  // Đồng bộ đa tab tức thì qua BroadcastChannel cục bộ (0ms)
  try {
    if (localTabChannel) {
      localTabChannel.postMessage({
        event: 'imei_scanned_event',
        payload: { ...payload, senderId: CLIENT_SESSION_ID, timestamp: Date.now() },
      });
    }
  } catch (e) {}

  if (!supabase || !isSupabaseConfigured) return;
  try {
    const ch = getSharedBroadcastChannel();
    if (!ch) return;
    ch.send({
      type: 'broadcast',
      event: 'imei_scanned_event',
      payload: { ...payload, senderId: CLIENT_SESSION_ID, timestamp: Date.now() },
    });
  } catch (err) {
    console.warn('[storage] Gửi broadcast quét IMEI thất bại:', err);
  }
}

export function sendSyncSignal(): void {
  if (!supabase || !isSupabaseConfigured) return;
  try {
    const ch = getSharedBroadcastChannel();
    if (!ch) return;
    ch.send({
      type: 'broadcast',
      event: 'system_sync_signal',
      payload: { senderId: CLIENT_SESSION_ID, timestamp: Date.now() },
    });
  } catch (err) {
    console.warn('[storage] Gửi tín hiệu đồng bộ thất bại:', err);
  }
}

// ==========================================
// 10. REALTIME SUBSCRIPTION (LẮNG NGHE THAY ĐỔI TỐI ƯU)
// ==========================================
export interface RealtimeCallbacks {
  // Các bảng dữ liệu biến động liên tục (ưu tiên hàng đầu)
  onProductionLogsChange?: (payload: any) => void;
  onAttendanceChange?: (payload: any) => void;
  onTransactionsChange?: (payload: any) => void;
  onInventoryChange?: (payload: any) => void;
  onProductionOrdersChange?: (payload: any) => void;

  // Các bảng danh mục và kế hoạch
  onWorkersChange?: (payload: any) => void;
  onProductsChange?: (payload: any) => void;
  onMonthlyPlanChange?: (payload: any) => void;
  onMonthlyTargetsChange?: (payload: any) => void;
  onMonthlyMetricsChange?: (payload: any) => void;
  onDailyReportsChange?: (payload: any) => void;
  onLiveFormChange?: (payload: any) => void;
  onImeiScannedChange?: (payload: any) => void;
  onTableSyncChange?: (table: string, payload: any) => void;
  onSyncSignal?: (payload: any) => void;
}

// Singleton & Ref-counting cho kênh postgres_changes:
// CHỈ duy trì lắng nghe Realtime cho 3 bảng dữ liệu biến động liên tục: inventory, transactions, production_orders.
// Các bảng còn lại (production_logs, attendance_records, workers, products, monthly_*, daily_reports)
// đồng bộ tức thì 100% qua kênh Broadcast nhẹ (sunhouse_live_form_room) + tải đúng bản ghi thay đổi để tối ưu tối đa Egress & Connection Quota.
const REALTIME_TABLES = ['inventory', 'transactions', 'production_orders'] as const;
type RealtimeTableName = (typeof REALTIME_TABLES)[number];

let activeRealtimeChannel: any = null;
let activeRealtimeSubscribers = 0;
const realtimeTableListeners: Record<RealtimeTableName, Set<(payload: any) => void>> = {
  inventory: new Set(),
  transactions: new Set(),
  production_orders: new Set(),
};

function ensureSingletonRealtimeChannel(): any {
  if (!supabase || !isSupabaseConfigured) return null;
  if (!activeRealtimeChannel) {
    let channel = supabase.channel('sunhouse_realtime_hot_tables');

    REALTIME_TABLES.forEach((table) => {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          realtimeTableListeners[table].forEach((fn) => {
            try { fn(payload); } catch (e) { console.warn(`[Realtime] Lỗi xử lý sự kiện bảng ${table}:`, e); }
          });
        }
      );
    });

    activeRealtimeChannel = channel;
    channel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') {
        console.log('[Realtime] Đã kết nối kênh singleton cho inventory, transactions, production_orders');
      }
    });
  }
  return activeRealtimeChannel;
}

/**
 * Đăng ký lắng nghe Realtime tối ưu băng thông (Egress) và Connection Quota:
 * - postgres_changes CHỈ lắng nghe 3 bảng biến động liên tục: inventory, transactions, production_orders.
 * - Dùng cơ chế singleton + ref-counting chống tạo duplicate connection khi component re-render hoặc React StrictMode.
 * - Trả về hàm cleanup (unsubscribe) đảm bảo đóng kết nối sạch sẽ khi unmount.
 */
export function subscribeToRealtime(callbacks: RealtimeCallbacks): () => void {
  if (!supabase || !isSupabaseConfigured) {
    return () => {};
  }

  try {
    const addedTableListeners: Array<{ table: RealtimeTableName; fn: (payload: any) => void }> = [];
    const registerHotTable = (table: RealtimeTableName, fn?: (payload: any) => void) => {
      if (!fn) return;
      realtimeTableListeners[table].add(fn);
      addedTableListeners.push({ table, fn });
    };

    // 1. Chỉ lắng nghe postgres_changes cho các bảng dữ liệu biến động liên tục
    registerHotTable('inventory', callbacks.onInventoryChange);
    registerHotTable('transactions', callbacks.onTransactionsChange);
    registerHotTable('production_orders', callbacks.onProductionOrdersChange);

    if (addedTableListeners.length > 0) {
      ensureSingletonRealtimeChannel();
      activeRealtimeSubscribers++;
    }

    // 2. Đăng ký phòng Broadcast chung (sunhouse_live_form_room) để đồng bộ tức thì 100% giữa các máy trạm
    // với chi phí Egress cực thấp (không tốn WAL/postgres_changes cho các bảng ít biến động hoặc bản ghi lớn).
    const unsubs: (() => void)[] = [];
    getSharedBroadcastChannel();

    if (callbacks.onLiveFormChange) {
      unsubs.push(registerBroadcastListener('form_cell_change', (payload) => {
        callbacks.onLiveFormChange?.(payload);
      }));
    }

    if (callbacks.onImeiScannedChange) {
      unsubs.push(registerBroadcastListener('imei_scanned_event', (payload) => {
        callbacks.onImeiScannedChange?.(payload);
      }));
    }

    if (callbacks.onTableSyncChange) {
      unsubs.push(registerBroadcastListener('table_sync_event', (payload) => {
        const tbl = payload?.payload?.table;
        if (tbl) {
          callbacks.onTableSyncChange?.(tbl, payload.payload);
        }
      }));
    }

    if (callbacks.onSyncSignal) {
      unsubs.push(registerBroadcastListener('system_sync_signal', (payload) => {
        callbacks.onSyncSignal?.(payload);
      }));
    }

    // Cleanup function idempotent: tháo gỡ listeners và gọi unsubscribe() đóng channel khi không còn subscriber
    let isCleanedUp = false;
    return () => {
      if (isCleanedUp) return;
      isCleanedUp = true;

      try {
        unsubs.forEach((fn) => {
          try { fn(); } catch (e) {}
        });

        if (addedTableListeners.length > 0) {
          addedTableListeners.forEach(({ table, fn }) => {
            realtimeTableListeners[table].delete(fn);
          });
          activeRealtimeSubscribers = Math.max(0, activeRealtimeSubscribers - 1);

          if (activeRealtimeSubscribers === 0 && activeRealtimeChannel) {
            const ch = activeRealtimeChannel;
            activeRealtimeChannel = null;
            try {
              ch.unsubscribe?.();
              supabase?.removeChannel(ch);
            } catch (e) {
              console.warn('[Realtime] Lỗi hủy đăng ký kênh singleton:', e);
            }
          }
        }

        cleanupSharedBroadcastIfIdle();
      } catch (err) {
        console.warn('[Realtime] Lỗi dọn dẹp kênh kết nối:', err);
      }
    };
  } catch (err) {
    console.warn('[Realtime] Không thể kết nối kênh Realtime:', err);
    return () => {};
  }
}

// ==========================================
// 10. TỐI ƯU HÓA DUNG LƯỢNG & BẢO VỆ HIỆU NĂNG APP
// Không lưu file đệm, dọn dẹp khóa cũ, tránh tràn bộ nhớ
// ==========================================
export interface StorageUsageInfo {
  bytes: number;
  kb: string;
  mb: string;
  itemCount: number;
  percentage: number;
  status: 'optimal' | 'moderate' | 'heavy';
}

export function getStorageUsage(): StorageUsageInfo {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { bytes: 0, kb: '0.0', mb: '0.0', itemCount: 0, percentage: 0, status: 'optimal' };
  }
  let totalBytes = 0;
  let itemCount = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) {
      const val = localStorage.getItem(key) || '';
      totalBytes += (key.length + val.length) * 2;
      itemCount++;
    }
  }
  const kbNum = totalBytes / 1024;
  const mbNum = kbNum / 1024;
  const percentage = Math.min(100, Math.round((totalBytes / (5 * 1024 * 1024)) * 100));
  const status = percentage > 60 ? 'heavy' : percentage > 25 ? 'moderate' : 'optimal';
  return {
    bytes: totalBytes,
    kb: kbNum.toFixed(1),
    mb: mbNum.toFixed(2),
    itemCount,
    percentage,
    status,
  };
}

export function cleanupAndOptimizeStorage(): { freedBytes: number; removedKeys: string[] } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { freedBytes: 0, removedKeys: [] };
  }
  const beforeBytes = getStorageUsage().bytes;
  const removedKeys: string[] = [];

  // 1. Dọn dẹp triệt để các key phiên bản cũ (v1) và dữ liệu thừa
  const legacyKeys = [
    'sunhouse_production_logs',
    'sunhouse_gas_daily_reports',
    'sunhouse_assembly_daily_reports',
    'sunhouse_metrics_2025',
    'sunhouse_metrics_2026',
    'sunhouse_monthly_targets',
  ];
  for (const k of legacyKeys) {
    if (localStorage.getItem(k) !== null) {
      try {
        localStorage.removeItem(k);
        removedKeys.push(k);
      } catch (e) {
        console.warn('[storage] Không thể xóa legacy key:', k, e);
      }
    }
  }

  // 2. Dọn các bản nháp ca của ngày hôm trước (chưa được ghi nhận vào cuối ca qua ngày sau tự động xóa)
  // và các nháp cũ/rỗng
  const todayStr = getTodayDateString();
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith('sunhouse_draft_')) {
      try {
        const raw = localStorage.getItem(k);
        const item = raw ? JSON.parse(raw) : null;
        
        // Trích xuất ngày từ key: sunhouse_draft_YYYY-MM-DD_shift
        const parts = k.replace('sunhouse_draft_', '').split('_');
        const draftDate = item?.date || parts[0];

        // Nếu ngày nhỏ hơn ngày hôm nay (qua ngày sau) hoặc nháp hỏng/rỗng => Xóa ngay
        if (!item || !draftDate || draftDate < todayStr) {
          localStorage.removeItem(k);
          removedKeys.push(k);
        }
      } catch {
        localStorage.removeItem(k);
        removedKeys.push(k);
      }
    }
  }

  // 3. Kiểm tra và dọn dẹp sunhouse_last_active_form_draft nếu thuộc ngày hôm trước
  const lastActiveKey = 'sunhouse_last_active_form_draft';
  const rawLastActive = localStorage.getItem(lastActiveKey);
  if (rawLastActive) {
    try {
      const activeDraft = JSON.parse(rawLastActive);
      if (!activeDraft || !activeDraft.date || activeDraft.date < todayStr) {
        localStorage.removeItem(lastActiveKey);
        removedKeys.push(lastActiveKey);
      }
    } catch {
      localStorage.removeItem(lastActiveKey);
      removedKeys.push(lastActiveKey);
    }
  }

  const afterBytes = getStorageUsage().bytes;
  return {
    freedBytes: Math.max(0, beforeBytes - afterBytes),
    removedKeys,
  };
}

