import {
  FormModelItem,
  canonicalizeHourlyActuals,
  calculateModelTotalActual,
  cleanModelCode,
  getProductModelCode,
  isMockupProductInfo,
  isRmaProductInfo,
} from './appUtils';
import type { ProductDefinition, ProductionLog } from './types';

export interface ScopedEntity {
  id?: string;
  productId?: string;
  productName?: string;
  productCode?: string;
  productGroup?: string;
  group?: string;
  code?: string;
  lsx?: string;
  orderCode?: string;
  orderNo?: string;
  batchCode?: string;
  lotCode?: string;
  planBatch?: string;
}

export type ProductionLogLike = Omit<Partial<ProductionLog>, 'shift'> & ScopedEntity & {
  date?: string;
  shift?: string;
  lineId?: string;
  actualUnits?: number;
  hourlyActuals?: { [slotName: string]: number };
};

export interface PrevDaysTotals {
  totalPlanPast: number;
  totalActualPast: number;
  netPastBalance: number;
  priorLeftover: number;
}

export interface RowRemainingResult {
  rowPlan: number;
  priorPlan: number;
  priorActual: number;
  netPastBalance: number;
  delayedWeekly: number;
  todayActual: number;
  effectivePlanBeforeToday: number;
  remaining: number;
  hasPlanOrDelay: boolean;
}

/**
 * Chuẩn hóa chuỗi ca làm việc để so khớp nhất quán giữa bản nháp và log đã lưu
 * (tránh bỏ sót hoặc cộng trùng do khác khoảng trắng/chữ hoa-thường).
 */
export function normalizeShiftKey(shift?: string | null): string {
  if (!shift) return '';
  return String(shift)
    .normalize('NFC')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/**
 * Trích xuất khóa phạm vi LSX / đơn hàng / lô / đợt kế hoạch (nếu có)
 * để tách biệt 2 lô hoặc 2 LSX của cùng 1 model.
 */
export function normalizeScopeKey(entity?: ScopedEntity | null): string {
  if (!entity) return '';
  const rawParts = [
    entity.lsx,
    entity.orderCode,
    entity.orderNo,
    entity.batchCode,
    entity.lotCode,
    entity.planBatch,
  ];
  for (const raw of rawParts) {
    if (raw === undefined || raw === null) continue;
    const cleaned = String(raw).trim().toUpperCase().replace(/\s+/g, '');
    if (cleaned) return cleaned;
  }
  return '';
}

/**
 * Nhận diện sản phẩm mô hình (mock-up) để tránh gộp nhầm với thành phẩm cùng mã model.
 */
export function isMockupProduct(name?: string, code?: string): boolean {
  return isMockupProductInfo(name, code);
}

interface ProductSnapshotItem {
  id: string;
  code: string;
  name: string;
  group: string;
  factor: number;
}

interface ProductLookupCache {
  snapshot: ProductSnapshotItem[];
  byId: Map<string, ProductDefinition>;
  byExactCode: Map<string, ProductDefinition>;
  byToken: Map<string, ProductDefinition[]>;
  resolveCache: Map<string, ProductDefinition | null>;
  identityCache: Map<string, string>;
}

const PRODUCT_LOOKUP_CACHE = new WeakMap<ProductDefinition[], ProductLookupCache>();

function getProductLookupCache(products: ProductDefinition[]): ProductLookupCache {
  const existing = PRODUCT_LOOKUP_CACHE.get(products);
  if (existing && existing.snapshot.length === products.length) {
    let valid = true;
    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      const s = existing.snapshot[i];
      if (
        !p ||
        p.id !== s.id ||
        (p.code || '') !== s.code ||
        (p.name || '') !== s.name ||
        (p.group || '') !== s.group ||
        Number(p.factor) !== s.factor
      ) {
        valid = false;
        break;
      }
    }
    if (valid) {
      return existing;
    }
  }

  const byId = new Map<string, ProductDefinition>();
  const byExactCode = new Map<string, ProductDefinition>();
  const byToken = new Map<string, ProductDefinition[]>();
  const snapshot: ProductSnapshotItem[] = [];

  const addToken = (token: string, p: ProductDefinition) => {
    if (!token) return;
    let list = byToken.get(token);
    if (!list) {
      list = [];
      byToken.set(token, list);
    }
    if (!list.includes(p)) list.push(p);
  };

  for (const p of products) {
    snapshot.push({
      id: p?.id || '',
      code: p?.code || '',
      name: p?.name || '',
      group: p?.group || '',
      factor: Number(p?.factor),
    });

    const idUpper = String(p.id || '').trim().toUpperCase();
    if (idUpper && !byId.has(idUpper)) byId.set(idUpper, p);

    const codeUpper = String(p.code || '').trim().toUpperCase();
    if (codeUpper && !byExactCode.has(codeUpper)) byExactCode.set(codeUpper, p);

    const pCanonical = getProductModelCode(p.name, p.code).toUpperCase();
    const pCleanCode = cleanModelCode(p.code || '').toUpperCase();
    addToken(pCanonical, p);
    addToken(pCleanCode, p);
  }

  const built: ProductLookupCache = {
    snapshot,
    byId,
    byExactCode,
    byToken,
    resolveCache: new Map<string, ProductDefinition | null>(),
    identityCache: new Map<string, string>(),
  };
  PRODUCT_LOOKUP_CACHE.set(products, built);
  return built;
}

function getEntityCacheKey(entity: string | ScopedEntity): string {
  if (typeof entity === 'string') return `S:${entity}`;
  const rawId = entity.productId || entity.id || '';
  const rawCode = entity.productCode || entity.code || '';
  const rawName = entity.productName || '';
  const rawGroup = entity.productGroup || entity.group || '';
  return `E:${rawId}\u0001${rawCode}\u0001${rawName}\u0001${rawGroup}`;
}

/**
 * Giải mã sản phẩm chính xác theo thứ tự ưu tiên:
 * 1. Khớp chính xác ID trong danh mục (tránh khớp nhầm nếu tên/mã rõ ràng mâu thuẫn mô hình vs thành phẩm)
 * 2. Khớp chính xác mã code (không bỏ tiền tố MMKRO/RMV/RMA)
 * 3. Khớp mã code đã làm sạch / canonical model code CHỈ cùng nhóm mô hình/thành phẩm (ưu tiên đúng nhóm RMA vs MLN/BG)
 */
export function resolveProductRecord(
  entity: string | ScopedEntity | null | undefined,
  products: ProductDefinition[] = []
): ProductDefinition | null {
  if (!entity || !products || products.length === 0) return null;

  const cache = getProductLookupCache(products);
  const cacheKey = getEntityCacheKey(entity);
  if (cache.resolveCache.has(cacheKey)) {
    return cache.resolveCache.get(cacheKey) ?? null;
  }

  const rawId = typeof entity === 'string' ? entity : (entity.productId || entity.id || '');
  const rawCode = typeof entity === 'string' ? '' : (entity.productCode || entity.code || '');
  const rawName = typeof entity === 'string' ? '' : (entity.productName || '');
  const rawGroup = typeof entity === 'string' ? '' : (entity.productGroup || entity.group || '');

  const idUpper = String(rawId).trim().toUpperCase();
  const codeUpper = String(rawCode).trim().toUpperCase();
  const entityIsMockup = isMockupProduct(rawName, rawCode || (!rawName ? rawId : ''));
  const entityIsExplicitFinished =
    codeUpper.startsWith('RMV') ||
    codeUpper.startsWith('RMA') ||
    codeUpper.startsWith('BBD') ||
    idUpper.startsWith('RMV') ||
    idUpper.startsWith('RMA') ||
    idUpper.startsWith('BBD') ||
    (Boolean(rawName) && !entityIsMockup);
  const explicitGroup = String(rawGroup).trim().toUpperCase();
  const normalizedGroup = explicitGroup === 'RO' ? 'MLN' : explicitGroup;
  const entityIsRma = normalizedGroup ? normalizedGroup === 'RMA' : isRmaProductInfo(rawGroup, rawName, rawCode, rawId);
  const sameGroup = (p: ProductDefinition) => !normalizedGroup || p.group === normalizedGroup;
  const sameKind = (p: ProductDefinition) => sameGroup(p) &&
    isMockupProduct(p.name, p.code) === entityIsMockup &&
    isRmaProductInfo(p.group, p.name, p.code, p.id) === entityIsRma;
  const explicitCodeModel = rawCode ? getProductModelCode(rawCode).toUpperCase() : '';
  const sameExplicitModel = (p: ProductDefinition) => !explicitCodeModel || getProductModelCode(p.name, p.code).toUpperCase() === explicitCodeModel;

  let matched: ProductDefinition | null = null;
  let contradictoryIdMatch: ProductDefinition | null = null;

  // 1. Exact ID match
  if (idUpper) {
    const byId = cache.byId.get(idUpper);
    if (byId) {
      const matchIsMockup = isMockupProduct(byId.name, byId.code);
      const contradicts =
        (entityIsMockup && !matchIsMockup) || (entityIsExplicitFinished && matchIsMockup);
      if (!contradicts && sameGroup(byId) && sameExplicitModel(byId)) {
        matched = byId;
      } else {
        contradictoryIdMatch = byId;
      }
    }
  }

  // 2. Exact raw code match (giữ phân biệt MMKRO... vs RMV... vs RMA...)
  if (!matched && codeUpper) {
    const byExactCode = cache.byExactCode.get(codeUpper);
    if (byExactCode && sameKind(byExactCode)) matched = byExactCode;
  }
  if (!matched && idUpper) {
    const byIdAsCode = cache.byExactCode.get(idUpper);
    if (byIdAsCode && sameKind(byIdAsCode) && sameExplicitModel(byIdAsCode)) matched = byIdAsCode;
  }

  // 3. Cleaned code / canonical model code match (tách biệt tuyệt đối mô hình vs thành phẩm & RMA)
  if (!matched) {
    const candidateTokens = [
      rawCode ? getProductModelCode(rawCode) : '',
      rawName ? getProductModelCode(rawName, rawCode) : '',
      rawId ? getProductModelCode(rawId) : '',
      rawCode ? cleanModelCode(rawCode) : '',
      rawId ? cleanModelCode(rawId) : '',
    ]
      .map((s) => String(s || '').trim().toUpperCase())
      .filter(Boolean);

    if (entityIsRma) {
      const rmaStripped = candidateTokens
        .map((t) => (t.startsWith('RMA') && t.length > 3 ? t.slice(3) : ''))
        .filter(Boolean);
      for (const stripped of rmaStripped) {
        if (!candidateTokens.includes(stripped)) candidateTokens.push(stripped);
      }
    }

    for (const token of candidateTokens) {
      const rawMatches = cache.byToken.get(token);
      if (!rawMatches || rawMatches.length === 0) continue;
      // Tuyệt đối không ghép thành phẩm (hoặc mã model chung) vào sản phẩm mô hình 0.90,
      // và không ghép nhầm nhóm RMA với thành phẩm thường (MLN/BG)
      const kindMatches = rawMatches.filter(
        (p) =>
          sameKind(p) && sameExplicitModel(p)
      );
      if (kindMatches.length === 0) continue;

      matched = kindMatches[0];
      break;
    }
  }

  // Chỉ fallback về contradictoryIdMatch khi entity không rõ là thành phẩm
  if (!matched && contradictoryIdMatch && !entityIsExplicitFinished && sameGroup(contradictoryIdMatch) && sameExplicitModel(contradictoryIdMatch) && !rawName && !rawCode) {
    matched = contradictoryIdMatch;
  }

  if (cache.resolveCache.size > 4096) {
    cache.resolveCache.clear();
  }
  cache.resolveCache.set(cacheKey, matched);
  return matched;
}

/**
 * Tạo khóa định danh sản phẩm ổn định & chống đụng độ giữa:
 * - mô hình (MMKRO...) và thành phẩm (RMV...) cùng mã model
 * - các sản phẩm có ID nội bộ/mã chuẩn khác nhau nhưng thực chất là cùng 1 thành phẩm
 */
export function getProductIdentityKey(
  entity: string | ScopedEntity | null | undefined,
  products: ProductDefinition[] = []
): string {
  if (!entity) return '';
  const hasProducts = Boolean(products && products.length > 0);
  let cache: ProductLookupCache | null = null;
  let cacheKey = '';
  if (hasProducts) {
    cache = getProductLookupCache(products);
    cacheKey = getEntityCacheKey(entity);
    if (cache.identityCache.has(cacheKey)) {
      return cache.identityCache.get(cacheKey)!;
    }
  }

  const rawId = typeof entity === 'string' ? entity : (entity.productId || entity.id || '');
  const rawCode = typeof entity === 'string' ? '' : (entity.productCode || entity.code || '');
  const rawName = typeof entity === 'string' ? '' : (entity.productName || '');
  const rawGroup = typeof entity === 'string' ? '' : (entity.productGroup || entity.group || '');

  let key = '';
  const matched = hasProducts ? resolveProductRecord(entity, products) : null;
  if (matched) {
    const modelCode = getProductModelCode(matched.name, matched.code).toUpperCase() || cleanModelCode(matched.code || '').toUpperCase() || String(matched.id).trim().toUpperCase();
    const kind = isMockupProduct(matched.name, matched.code)
      ? 'MOCKUP'
      : isRmaProductInfo(matched.group, matched.name, matched.code, matched.id)
        ? 'RMA'
        : 'PROD';
    key = `${kind}:${modelCode}`;
  } else {
    const kind = isMockupProduct(rawName, rawCode || rawId)
      ? 'MOCKUP'
      : isRmaProductInfo(rawGroup, rawName, rawCode, rawId)
        ? 'RMA'
        : 'PROD';
    const extracted =
      getProductModelCode(rawName || rawCode || rawId, rawCode) ||
      cleanModelCode(rawCode || rawId) ||
      String(rawId).trim().toUpperCase();
    key = extracted ? `${kind}:${extracted.toUpperCase()}` : '';
  }

  if (cache) {
    if (cache.identityCache.size > 4096) {
      cache.identityCache.clear();
    }
    cache.identityCache.set(cacheKey, key);
  }
  return key;
}

/**
 * Tạo khóa định danh đầy đủ gồm cả phạm vi LSX / lô (nếu có).
 */
export function getScopedProductKey(
  entity: string | ScopedEntity | null | undefined,
  products: ProductDefinition[] = []
): string {
  const baseKey = getProductIdentityKey(entity, products);
  if (!baseKey) return '';
  if (typeof entity === 'string') return baseKey;
  const scope = normalizeScopeKey(entity);
  return scope ? `${baseKey}::SCOPE:${scope}` : baseKey;
}

/**
 * Kiểm tra 2 đối tượng (plan key / log / form item) có cùng sản phẩm VÀ cùng phạm vi LSX/lô hay không.
 */
export function isSameScopedProduct(
  a: string | ScopedEntity | null | undefined,
  b: string | ScopedEntity | null | undefined,
  products: ProductDefinition[] = []
): boolean {
  if (!a || !b) return false;
  const baseA = getProductIdentityKey(a, products);
  const baseB = getProductIdentityKey(b, products);
  if (!baseA || !baseB || baseA !== baseB) return false;

  const scopeA = typeof a === 'string' ? '' : normalizeScopeKey(a);
  const scopeB = typeof b === 'string' ? '' : normalizeScopeKey(b);
  return scopeA === scopeB;
}

function readPlanDayEntry(
  planRecord: Record<number | string, number> | undefined | null,
  dayNum: number
): { found: boolean; value: number } {
  if (!planRecord || typeof planRecord !== 'object') {
    return { found: false, value: 0 };
  }
  const hasNum = Object.prototype.hasOwnProperty.call(planRecord, dayNum);
  const hasStr = Object.prototype.hasOwnProperty.call(planRecord, String(dayNum));
  if (!hasNum && !hasStr) {
    return { found: false, value: 0 };
  }
  const raw = hasNum ? (planRecord as Record<number, number>)[dayNum] : (planRecord as Record<string, number>)[String(dayNum)];
  if (raw === undefined || raw === null) {
    return { found: false, value: 0 };
  }
  const num = Number(raw);
  return { found: true, value: Number.isFinite(num) ? num : 0 };
}

/**
 * Lấy giá trị kế hoạch của 1 sản phẩm/phạm vi cho 1 ngày cụ thể trong tháng.
 * Quy tắc ưu tiên:
 * 1. Exact ID key (hoặc `${id}::SCOPE:${scope}` nếu có LSX/lô): nếu ngày đó tồn tại trên exact key
 *    thì trả về ngay giá trị đó — KHÔNG fallback sang alias ngay cả khi giá trị là explicit 0.
 * 2. Scoped alias match: chỉ khớp các key cùng đúng identity (`MOCKUP` / `RMA` / `PROD`) và cùng scope.
 *    Nếu có nhiều alias cùng scope cho cùng ngày, lấy Math.max (không cộng trùng).
 * 3. Không có match => trả về 0.
 */
export function getScopedPlanValueForDay(params: {
  monthPlan: Record<string, Record<number, number>> | undefined | null;
  target: string | ScopedEntity;
  dayNum: number;
  products: ProductDefinition[];
}): number {
  const { monthPlan, target, dayNum, products } = params;
  if (!monthPlan || !target || !Number.isFinite(dayNum)) return 0;

  const rawId = typeof target === 'string' ? target.trim() : String(target.productId || target.id || '').trim();
  const targetScope = typeof target === 'string' ? '' : normalizeScopeKey(target);
  const exactKey = targetScope ? (rawId ? `${rawId}::SCOPE:${targetScope}` : '') : rawId;

  if (exactKey && Object.prototype.hasOwnProperty.call(monthPlan, exactKey)) {
    const exactEntry = readPlanDayEntry(monthPlan[exactKey], dayNum);
    if (exactEntry.found) {
      return exactEntry.value;
    }
  }

  const targetIdentity = getProductIdentityKey(target, products);
  if (!targetIdentity) return 0;

  let hasAliasValue = false;
  let maxAliasValue = 0;

  const keys = Object.keys(monthPlan);
  for (let i = 0; i < keys.length; i++) {
    const planKey = keys[i];
    if (planKey === exactKey) continue;

    const scopeMarkerIdx = planKey.indexOf('::SCOPE:');
    const keyBaseId = scopeMarkerIdx >= 0 ? planKey.slice(0, scopeMarkerIdx) : planKey;
    const keyScope =
      scopeMarkerIdx >= 0
        ? planKey.slice(scopeMarkerIdx + '::SCOPE:'.length).trim().toUpperCase().replace(/\s+/g, '')
        : '';

    if (keyScope !== targetScope) continue;
    if (getProductIdentityKey(keyBaseId, products) !== targetIdentity) continue;

    const aliasEntry = readPlanDayEntry(monthPlan[planKey], dayNum);
    if (!aliasEntry.found) continue;

    if (!hasAliasValue) {
      hasAliasValue = true;
      maxAliasValue = aliasEntry.value;
    } else if (aliasEntry.value > maxAliasValue) {
      maxAliasValue = aliasEntry.value;
    }
  }

  return hasAliasValue ? maxAliasValue : 0;
}

/**
 * Tổng hợp KHSX cả tháng cho 1 sản phẩm/phạm vi theo từng ngày (dùng getScopedPlanValueForDay),
 * tránh lặp chéo MOCKUP/PROD/RMA, giữ explicit 0 trên exact ID, và không cộng trùng alias cùng scope.
 */
export function getScopedPlanTotalForMonth(params: {
  monthPlan: Record<string, Record<number, number>> | undefined | null;
  target: string | ScopedEntity;
  products: ProductDefinition[];
}): number {
  const { monthPlan, target, products } = params;
  if (!monthPlan || !target) return 0;

  const rawId = typeof target === 'string' ? target.trim() : String(target.productId || target.id || '').trim();
  const targetScope = typeof target === 'string' ? '' : normalizeScopeKey(target);
  const targetIdentity = getProductIdentityKey(target, products);
  const exactKey = targetScope ? (rawId ? `${rawId}::SCOPE:${targetScope}` : '') : rawId;

  const daySet = new Set<number>();
  const keys = Object.keys(monthPlan);
  for (let i = 0; i < keys.length; i++) {
    const planKey = keys[i];
    const isExact = Boolean(exactKey && planKey === exactKey);
    if (!isExact) {
      if (!targetIdentity) continue;
      const scopeMarkerIdx = planKey.indexOf('::SCOPE:');
      const keyBaseId = scopeMarkerIdx >= 0 ? planKey.slice(0, scopeMarkerIdx) : planKey;
      const keyScope =
        scopeMarkerIdx >= 0
          ? planKey.slice(scopeMarkerIdx + '::SCOPE:'.length).trim().toUpperCase().replace(/\s+/g, '')
          : '';
      if (keyScope !== targetScope) continue;
      if (getProductIdentityKey(keyBaseId, products) !== targetIdentity) continue;
    }
    const rec = monthPlan[planKey];
    if (!rec || typeof rec !== 'object') continue;
    const recKeys = Object.keys(rec);
    for (let j = 0; j < recKeys.length; j++) {
      const d = Number(recKeys[j]);
      if (Number.isFinite(d) && d >= 1 && d <= 31) {
        daySet.add(d);
      }
    }
  }

  let total = 0;
  daySet.forEach((d) => {
    total += getScopedPlanValueForDay({ monthPlan, target, dayNum: d, products });
  });
  return total;
}

/**
 * Tính số lượng thực tế duy nhất của 1 dòng bản nháp theo khung giờ chuẩn hóa (không cộng trùng variant keys).
 */
export function getDraftItemActualUnits(
  item: Pick<FormModelItem, 'hourlyActuals'>,
  activeSlots?: string[]
): number {
  if (!item || !item.hourlyActuals) return 0;
  const clean = canonicalizeHourlyActuals(item.hourlyActuals);
  if (activeSlots && activeSlots.length > 0) {
    return calculateModelTotalActual(clean, activeSlots);
  }
  return calculateModelTotalActual(clean);
}

/**
 * Tính số lượng thực tế duy nhất của 1 bản ghi production log chính thức.
 */
export function getLogActualUnits(log: ProductionLogLike): number {
  if (!log) return 0;
  const clean = canonicalizeHourlyActuals(log.hourlyActuals);
  const hourlySum = calculateModelTotalActual(clean);
  if (hourlySum > 0) return hourlySum;
  return Number(log.actualUnits) || 0;
}

/**
 * Khử trùng lặp log sản xuất theo khóa (date, normalizedShift, lineId, scopedProductKey).
 * Không bao giờ cộng dồn 2 bản ghi trùng lặp hoặc 2 biến thể khung giờ của cùng 1 ô.
 */
export function deduplicateShiftLogs<T extends ProductionLogLike>(
  logs: T[],
  products: ProductDefinition[] = []
): T[] {
  if (!logs || logs.length === 0) return [];
  const byComposite = new Map<string, T>();
  const seenIds = new Set<string>();

  for (const log of logs) {
    if (!log || !log.date) continue;
    const idStr = log.id ? String(log.id).trim() : '';
    if (idStr && seenIds.has(idStr)) continue;
    if (idStr) seenIds.add(idStr);

    const shiftKey = normalizeShiftKey(log.shift);
    const lineKey = String(log.lineId || '').trim().toUpperCase();
    const scopedKey = getScopedProductKey(log, products);
    const compositeKey = `${log.date}__${shiftKey}__${lineKey}__${scopedKey}`;

    const cleanHourly = canonicalizeHourlyActuals(log.hourlyActuals);
    const hourlySum = calculateModelTotalActual(cleanHourly);
    const actualUnits = hourlySum > 0 ? hourlySum : (Number(log.actualUnits) || 0);

    if (!byComposite.has(compositeKey)) {
      byComposite.set(compositeKey, {
        ...log,
        hourlyActuals: cleanHourly,
        actualUnits,
      });
    } else {
      const existing = byComposite.get(compositeKey)!;
      const mergedHourly = canonicalizeHourlyActuals({
        ...(existing.hourlyActuals || {}),
        ...cleanHourly,
      });
      const existingActual = Number(existing.actualUnits) || 0;
      const mergedHourlySum = calculateModelTotalActual(mergedHourly);
      // Nếu có dữ liệu theo giờ thì dùng tổng theo giờ đã chuẩn hóa (Math.max mỗi slot);
      // nếu chỉ có actualUnits tổng hợp thì lấy Math.max để không cộng trùng bản ghi lặp.
      const mergedUnits = mergedHourlySum > 0
        ? mergedHourlySum
        : Math.max(existingActual, actualUnits);

      byComposite.set(compositeKey, {
        ...existing,
        ...log,
        id: existing.id || log.id,
        hourlyActuals: mergedHourly,
        actualUnits: mergedUnits,
      });
    }
  }

  return Array.from(byComposite.values());
}

/**
 * Lập chỉ mục tổng thực hiện theo ngày trước đó mà KHÔNG ghi 2 key vào cùng 1 Map
 * (khắc phục triệt để lỗi cộng đôi khi log.productId === canonicalKey).
 */
export interface IndexedShiftLogEntry {
  log: ProductionLogLike;
  shiftKey: string;
  units: number;
}

export interface ProductionLogsAggIndex {
  byExactIdDate: Map<string, number>;
  byIdentityDate: Map<string, number>;
  byScopedDate: Map<string, number>;
  byDateScopedLogs: Map<string, Map<string, IndexedShiftLogEntry[]>>;
  dedupedLogs: ProductionLogLike[];
}

export function buildProductionLogsAggIndex(
  logs: ProductionLogLike[],
  products: ProductDefinition[] = []
): ProductionLogsAggIndex {
  const dedupedLogs = deduplicateShiftLogs(logs, products);
  const byExactIdDate = new Map<string, number>();
  const byIdentityDate = new Map<string, number>();
  const byScopedDate = new Map<string, number>();
  const byDateScopedLogs = new Map<string, Map<string, IndexedShiftLogEntry[]>>();

  for (const log of dedupedLogs) {
    if (!log.date) continue;
    const units = getLogActualUnits(log);
    const identityKey = getProductIdentityKey(log, products);
    const scopeKey = normalizeScopeKey(log);
    const scopedKey = identityKey ? (scopeKey ? `${identityKey}::SCOPE:${scopeKey}` : identityKey) : '';

    if (scopedKey) {
      let dateBucket = byDateScopedLogs.get(log.date);
      if (!dateBucket) {
        dateBucket = new Map<string, IndexedShiftLogEntry[]>();
        byDateScopedLogs.set(log.date, dateBucket);
      }
      let entries = dateBucket.get(scopedKey);
      if (!entries) {
        entries = [];
        dateBucket.set(scopedKey, entries);
      }
      entries.push({
        log,
        shiftKey: normalizeShiftKey(log.shift),
        units,
      });
    }

    if (units <= 0) continue;

    if (scopeKey && identityKey) {
      const scopedDateKey = `${identityKey}::SCOPE:${scopeKey}_${log.date}`;
      byScopedDate.set(scopedDateKey, (byScopedDate.get(scopedDateKey) || 0) + units);
    } else {
      if (log.productId) {
        const exactKey = `${String(log.productId).trim()}_${log.date}`;
        byExactIdDate.set(exactKey, (byExactIdDate.get(exactKey) || 0) + units);
      }
      if (identityKey) {
        const idDateKey = `${identityKey}_${log.date}`;
        byIdentityDate.set(idDateKey, (byIdentityDate.get(idDateKey) || 0) + units);
      }
    }
  }

  return { byExactIdDate, byIdentityDate, byScopedDate, byDateScopedLogs, dedupedLogs };
}

/**
 * Tính thực hiện của 1 sản phẩm/phạm vi trong một ngày cụ thể từ dữ liệu chính thức + bản nháp.
 * Nguyên tắc chống cộng trùng:
 * - Gộp log chính thức theo từng ca (sau khi đã deduplicateShiftLogs).
 * - Với bản nháp hiện hành (formDate === targetDate):
 *   + Nếu cùng (date, shift, productKey, scopeKey) ĐÃ có log chính thức:
 *     - Khi preferLiveDraftForCurrentShift = true (trong màn hình nhập ca đang thao tác), ưu tiên số của bản nháp thay vì cộng cả 2.
 *     - Khi preferLiveDraftForCurrentShift = false (báo cáo tổng hợp chính thức), ưu tiên log chính thức thay vì cộng cả 2.
 *   + Nếu chưa có log chính thức cho đúng (date, shift, productKey, scopeKey): cộng bản nháp vào tổng ngày.
 */
export function calculateDateActualWithDraft(params: {
  targetDate: string;
  target: string | ScopedEntity;
  officialLogs: ProductionLogLike[];
  products: ProductDefinition[];
  liveDraftDate?: string;
  liveDraftShift?: string;
  liveDraftItems?: FormModelItem[];
  liveDraftSlots?: string[];
  preferLiveDraftForCurrentShift?: boolean;
  aggIndex?: ProductionLogsAggIndex;
}): number {
  const {
    targetDate,
    target,
    officialLogs,
    products,
    liveDraftDate,
    liveDraftShift,
    liveDraftItems,
    liveDraftSlots,
    preferLiveDraftForCurrentShift = false,
    aggIndex,
  } = params;

  if (!targetDate || !target) return 0;

  const targetScopedKey = getScopedProductKey(target, products);
  if (!targetScopedKey) return 0;

  const normalizedDraftShift = normalizeShiftKey(liveDraftShift);
  const matchingDraftItems =
    liveDraftDate === targetDate && Array.isArray(liveDraftItems) && liveDraftItems.length > 0
      ? liveDraftItems.filter((it) => getScopedProductKey(it, products) === targetScopedKey)
      : [];

  let draftUnitsForShift = 0;
  if (matchingDraftItems.length > 0) {
    // Khử trùng nếu có nhiều dòng bản nháp cùng (product, scope) bằng cách chuẩn hóa slot
    const mergedHourly: { [k: string]: number } = {};
    for (const item of matchingDraftItems) {
      const clean = canonicalizeHourlyActuals(item.hourlyActuals);
      for (const [k, v] of Object.entries(clean)) {
        mergedHourly[k] = Math.max(mergedHourly[k] || 0, v);
      }
    }
    draftUnitsForShift = getDraftItemActualUnits({ hourlyActuals: mergedHourly }, liveDraftSlots);
  }

  let hasOfficialForDraftShift = false;
  let total = 0;

  if (aggIndex) {
    const indexedEntries = aggIndex.byDateScopedLogs.get(targetDate)?.get(targetScopedKey);
    if (indexedEntries) {
      for (let i = 0; i < indexedEntries.length; i++) {
        const entry = indexedEntries[i];
        const isSameShiftAsDraft = Boolean(normalizedDraftShift && entry.shiftKey === normalizedDraftShift);
        if (isSameShiftAsDraft) {
          hasOfficialForDraftShift = true;
          if (preferLiveDraftForCurrentShift && matchingDraftItems.length > 0) {
            continue;
          }
        }
        total += entry.units;
      }
    }
  } else {
    const dayOfficialLogs = deduplicateShiftLogs(
      (officialLogs || []).filter((l) => l && l.date === targetDate),
      products
    ).filter((l) => getScopedProductKey(l, products) === targetScopedKey);

    for (const log of dayOfficialLogs) {
      const logShiftKey = normalizeShiftKey(log.shift);
      const isSameShiftAsDraft = Boolean(normalizedDraftShift && logShiftKey === normalizedDraftShift);
      if (isSameShiftAsDraft) {
        hasOfficialForDraftShift = true;
        if (preferLiveDraftForCurrentShift && matchingDraftItems.length > 0) {
          // Thay thế đúng ca đó bằng bản nháp hiện hành (không cộng trùng với log đã lưu)
          continue;
        }
      }
      total += getLogActualUnits(log);
    }
  }

  if (matchingDraftItems.length > 0 && (!hasOfficialForDraftShift || preferLiveDraftForCurrentShift)) {
    total += draftUnitsForShift;
  }

  return total;
}

/**
 * Tính tổng KH quá khứ, tổng Thực hiện quá khứ và cân đối lũy kế (từ ngày 1 đến hết ngày trước currentDateStr).
 * Tách riêng chính xác theo model (phân biệt mô hình/thành phẩm) và phạm vi LSX/lô (nếu có).
 */
export function calculatePreviousDaysTotals(params: {
  target: string | ScopedEntity;
  currentDateStr: string;
  monthlyPlan: Record<string, Record<string, Record<number, number>>>;
  products: ProductDefinition[];
  aggIndex: ProductionLogsAggIndex;
}): PrevDaysTotals {
  const { target, currentDateStr, monthlyPlan, products, aggIndex } = params;
  if (!target || !currentDateStr) {
    return { totalPlanPast: 0, totalActualPast: 0, netPastBalance: 0, priorLeftover: 0 };
  }

  const parts = currentDateStr.split('-');
  if (parts.length !== 3) {
    return { totalPlanPast: 0, totalActualPast: 0, netPastBalance: 0, priorLeftover: 0 };
  }

  const year = parts[0];
  const month = parts[1];
  const currentDayNum = parseInt(parts[2], 10);
  if (isNaN(currentDayNum) || currentDayNum <= 1) {
    return { totalPlanPast: 0, totalActualPast: 0, netPastBalance: 0, priorLeftover: 0 };
  }

  const ym = `${year}-${month}`;
  const currentMonthPlan = monthlyPlan[ym] || {};
  const targetIdentityKey = getProductIdentityKey(target, products);
  const targetScope = typeof target === 'string' ? '' : normalizeScopeKey(target);
  const rawProductId = typeof target === 'string' ? target : (target.productId || '');

  let totalPlanPast = 0;
  let totalActualPast = 0;

  for (let d = 1; d < currentDayNum; d++) {
    const dayStr = `${year}-${month}-${String(d).padStart(2, '0')}`;

    const dayPlan = getScopedPlanValueForDay({
      monthPlan: currentMonthPlan,
      target,
      dayNum: d,
      products,
    });
    totalPlanPast += dayPlan;

    let dayActual = 0;
    if (targetScope && targetIdentityKey) {
      dayActual = aggIndex.byScopedDate.get(`${targetIdentityKey}::SCOPE:${targetScope}_${dayStr}`) || 0;
    } else if (targetIdentityKey) {
      dayActual = aggIndex.byIdentityDate.get(`${targetIdentityKey}_${dayStr}`) || 0;
      if (dayActual === 0 && rawProductId) {
        // Chỉ fallback sang exact ID khi không có bản ghi nào mang scope riêng
        dayActual = aggIndex.byExactIdDate.get(`${String(rawProductId).trim()}_${dayStr}`) || 0;
      }
    } else if (rawProductId) {
      dayActual = aggIndex.byExactIdDate.get(`${String(rawProductId).trim()}_${dayStr}`) || 0;
    }
    totalActualPast += dayActual;
  }

  const netPastBalance = totalPlanPast - totalActualPast;
  return {
    totalPlanPast,
    totalActualPast,
    netPastBalance,
    priorLeftover: Math.max(0, netPastBalance),
  };
}

/**
 * Công thức chuẩn tính cột SL CÒN LẠI cho 1 dòng báo cáo / nhật ký ca.
 * Đảm bảo:
 * - Dùng đúng SL kế hoạch của DÒNG báo cáo (`item.dailyPlan`), KHÔNG thay bằng tổng LSX toàn đợt.
 * - Trừ thực hiện ngày trước (từ dữ liệu chính thức đã khử trùng, không cộng đôi).
 * - Trừ thực hiện ngày hiện tại (gộp đúng thứ tự giữa dữ liệu chính thức và bản nháp, không cộng trùng).
 * - Chỉ ghi đè số dư quá khứ khi `delayedWeeklyQty` thực sự được nhập thủ công (`> 0`).
 *   Nếu `delayedWeeklyQty` là `undefined`/`null` (hoặc `0` mặc định cũ khi không có override chủ động),
 *   dùng `netPastBalance = priorPlan - priorActual`.
 * - Kết quả luôn >= 0 (`Math.max(0, ...)`).
 */
export function calculateRowRemaining(params: {
  rowPlan: number;
  priorPlan: number;
  priorActual: number;
  todayActual: number;
  manualDelayedOverride?: number | null;
}): RowRemainingResult {
  const rowPlan = Math.max(0, Number(params.rowPlan) || 0);
  const priorPlan = Math.max(0, Number(params.priorPlan) || 0);
  const priorActual = Math.max(0, Number(params.priorActual) || 0);
  const todayActual = Math.max(0, Number(params.todayActual) || 0);

  const hasExplicitOverride =
    params.manualDelayedOverride !== undefined &&
    params.manualDelayedOverride !== null &&
    Number(params.manualDelayedOverride) > 0;

  const netPastBalance = hasExplicitOverride
    ? Number(params.manualDelayedOverride) || 0
    : priorPlan - priorActual;

  const delayedWeekly = Math.max(0, netPastBalance);
  const effectivePlanBeforeToday = netPastBalance + rowPlan;
  const hasPlanOrDelay =
    effectivePlanBeforeToday > 0 ||
    delayedWeekly > 0 ||
    rowPlan > 0 ||
    todayActual > 0;
  const remaining = hasPlanOrDelay
    ? Math.max(0, effectivePlanBeforeToday - todayActual)
    : 0;

  return {
    rowPlan,
    priorPlan,
    priorActual,
    netPastBalance,
    delayedWeekly,
    todayActual,
    effectivePlanBeforeToday,
    remaining,
    hasPlanOrDelay,
  };
}

/** Còn lại tháng: KHSX tháng hiện hành trừ TH lũy kế đến ngày đang xem.
 * Không cộng lại số trễ KH vào tổng tháng; báo riêng số vượt.
 */
export function calculateMonthlyRemaining(monthPlan: number, priorActual: number, todayActual: number) {
  const plan = Math.max(0, Number(monthPlan) || 0);
  const actual = Math.max(0, Number(priorActual) || 0) + Math.max(0, Number(todayActual) || 0);
  return { plan, actual, remaining: Math.max(0, plan - actual), overage: Math.max(0, actual - plan) };
}
