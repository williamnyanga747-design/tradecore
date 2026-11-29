import { StockItem } from '../types';

export function sameStoreId(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return false;
  const sa = String(a).trim();
  const sb = String(b).trim();
  return sa !== '' && sa === sb;
}

export function normalizeStoreId(id: number | string): number | string {
  if (typeof id === 'number' && !Number.isNaN(id)) return id;
  const trimmed = String(id).trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

export function normalizeStoreIds(ids: Array<number | string | null | undefined>): Array<number | string> {
  const out: Array<number | string> = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (raw == null) continue;
    const s = String(raw).trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(normalizeStoreId(raw));
  }
  return out;
}

/**
 * Returns the explicit list of store IDs where a product is registered.
 * Precedence:
 * 1. Explicit `registeredStoreIds` array (when non-empty).
 * 2. Explicit `storeId` field (plus any stores holding positive physical stock > 0).
 * 3. Legacy `stock` map keys (stores that were explicitly keyed on legacy products).
 */
export function getProductRegisteredStoreIds(item: Partial<StockItem> | null | undefined): Array<number | string> {
  if (!item) return [];

  if (Array.isArray(item.registeredStoreIds) && item.registeredStoreIds.length > 0) {
    return normalizeStoreIds(item.registeredStoreIds);
  }

  const stockObj = (item.stock && typeof item.stock === 'object') ? item.stock : {};

  if (item.storeId != null && String(item.storeId).trim() !== '') {
    const positiveStockStores = Object.entries(stockObj)
      .filter(([, qty]) => (Number(qty) || 0) > 0)
      .map(([sid]) => sid);
    return normalizeStoreIds([item.storeId, ...positiveStockStores]);
  }

  const legacyKeys = Object.keys(stockObj).filter(k => String(k).trim() !== '');
  return normalizeStoreIds(legacyKeys);
}

/**
 * Checks whether a product is registered in a specific store.
 * Returns false for any store where the product was never registered (so Store B
 * never inherits or sees Store A's products unless explicitly registered/transferred).
 */
export function isProductRegisteredInStore(
  item: Partial<StockItem> | null | undefined,
  storeId: number | string | null | undefined
): boolean {
  if (!item || storeId == null || String(storeId).trim() === '') return false;
  const regIds = getProductRegisteredStoreIds(item);
  return regIds.some(id => sameStoreId(id, storeId));
}

export interface StoreScopeOptions {
  currentStoreId?: number | string | null;
  activeStoreIds?: Array<number | string>;
}

/**
 * Filters a company's product list to match the active store scope:
 * - When a specific `currentStoreId` is selected, returns ONLY products registered in that store.
 * - When `currentStoreId` is null/empty ("All Stores"), returns products registered in any store
 *   within `activeStoreIds` (or unregistered legacy orphans awaiting store assignment).
 */
export function filterProductsForStoreScope<T extends Partial<StockItem>>(
  items: T[],
  opts: StoreScopeOptions
): T[] {
  const { currentStoreId, activeStoreIds } = opts;
  const activeItems = (items || []).filter(p => p && !p.isDeleted);

  if (currentStoreId != null && String(currentStoreId).trim() !== '') {
    return activeItems.filter(p => isProductRegisteredInStore(p, currentStoreId));
  }

  if (Array.isArray(activeStoreIds) && activeStoreIds.length > 0) {
    return activeItems.filter(p => {
      const regIds = getProductRegisteredStoreIds(p);
      if (regIds.length === 0) return true;
      return regIds.some(rid => activeStoreIds.some(asid => sameStoreId(rid, asid)));
    });
  }

  return activeItems;
}

/**
 * Evaluates whether a product is low stock inside a SINGLE specific store.
 * Crucially, returns `false` if the product is NOT registered in that store
 * (missing `stock[storeB]` must NEVER be treated as `0 <= lowStockQty`).
 */
export function isProductLowStockInStore(
  item: Partial<StockItem> | null | undefined,
  storeId: number | string | null | undefined
): boolean {
  if (!item || item.isDeleted || !isProductRegisteredInStore(item, storeId)) {
    return false;
  }
  const stockMap = (item.stock && typeof item.stock === 'object') ? (item.stock as Record<string, number>) : {};
  const rawQty = Number(stockMap[String(storeId)] ?? stockMap[storeId as any] ?? 0) || 0;
  const conversion = item.useSubUnitPricing ? (Number(item.subUnitConversion) || 1) : 1;
  const threshold = Number(item.lowStockQty ?? 0);
  return (rawQty / conversion) <= threshold;
}

/**
 * Evaluates low-stock state across the active store scope:
 * - Single store selected: checks ONLY that store (and only if registered there).
 * - All Stores view: checks ONLY stores within `activeStoreIds` where the product IS registered.
 */
export function isProductLowStockForScope(
  item: Partial<StockItem> | null | undefined,
  opts: StoreScopeOptions
): boolean {
  if (!item || item.isDeleted) return false;

  if (opts.currentStoreId != null && String(opts.currentStoreId).trim() !== '') {
    return isProductLowStockInStore(item, opts.currentStoreId);
  }

  const candidateStores = (opts.activeStoreIds && opts.activeStoreIds.length > 0)
    ? opts.activeStoreIds
    : getProductRegisteredStoreIds(item);

  const registeredInScope = candidateStores.filter(sid => isProductRegisteredInStore(item, sid));
  if (registeredInScope.length === 0) return false;

  return registeredInScope.some(sid => isProductLowStockInStore(item, sid));
}

export function getLowStockProductsForScope<T extends Partial<StockItem>>(
  items: T[],
  opts: StoreScopeOptions
): T[] {
  return filterProductsForStoreScope(items, opts).filter(p => isProductLowStockForScope(p, opts));
}

export function getScopedStockQty(
  item: Partial<StockItem> | null | undefined,
  opts: StoreScopeOptions
): number {
  if (!item) return 0;
  const stockMap = (item.stock && typeof item.stock === 'object') ? (item.stock as Record<string, number>) : {};

  if (opts.currentStoreId != null && String(opts.currentStoreId).trim() !== '') {
    if (!isProductRegisteredInStore(item, opts.currentStoreId)) return 0;
    return Number(stockMap[String(opts.currentStoreId)] ?? stockMap[opts.currentStoreId as any] ?? 0) || 0;
  }

  const allowedIds = opts.activeStoreIds || getProductRegisteredStoreIds(item);
  return allowedIds
    .filter(sid => isProductRegisteredInStore(item, sid))
    .reduce<number>((sum, sid) => sum + (Number(stockMap[String(sid)] ?? stockMap[sid as any] ?? 0) || 0), 0);
}

/**
 * Adds a store to a product's registeredStoreIds (e.g., when receiving a stock transfer
 * or purchase order into that store) and ensures `stock[storeId]` exists.
 */
export function registerStoreOnProduct<T extends Partial<StockItem>>(
  item: T,
  storeId: number | string
): T {
  const normSid = normalizeStoreId(storeId);
  const currentReg = getProductRegisteredStoreIds(item);
  const nextReg = currentReg.some(id => sameStoreId(id, normSid))
    ? currentReg
    : [...currentReg, normSid];

  const stockMap: Record<any, number> = { ...((item.stock as Record<any, number>) || {}) };
  if (stockMap[normSid as any] === undefined && stockMap[String(normSid)] === undefined) {
    stockMap[normSid as any] = 0;
  }

  return {
    ...item,
    storeId: item.storeId != null && String(item.storeId).trim() !== '' ? item.storeId : normSid,
    registeredStoreIds: nextReg,
    stock: stockMap
  };
}

/**
 * Builds clean store registration fields (`storeId`, `registeredStoreIds`, `stock`)
 * when creating or editing a product. Never initializes `0` entries for unregistered stores.
 */
export function buildStoreScopedProductFields(
  selectedStoreIds: Array<number | string>,
  existingStock?: Record<any, number>,
  existingStoreId?: number | string | null
): {
  storeId: number | string | null;
  registeredStoreIds: Array<number | string>;
  stock: Record<number, number>;
} {
  const cleanSelected = normalizeStoreIds(selectedStoreIds);
  const nextStock: Record<number, number> = {};

  cleanSelected.forEach(sid => {
    const existingVal = existingStock?.[sid as any] ?? existingStock?.[String(sid) as any];
    nextStock[sid as any] = Number(existingVal) || 0;
  });

  // Safety: never silently discard any store that already holds positive physical stock > 0
  if (existingStock && typeof existingStock === 'object') {
    Object.entries(existingStock).forEach(([sidKey, qtyVal]) => {
      const qtyNum = Number(qtyVal) || 0;
      if (qtyNum > 0 && !cleanSelected.some(id => sameStoreId(id, sidKey))) {
        const normKey = normalizeStoreId(sidKey);
        cleanSelected.push(normKey);
        nextStock[normKey as any] = qtyNum;
      }
    });
  }

  const primaryStoreId =
    existingStoreId != null && cleanSelected.some(id => sameStoreId(id, existingStoreId))
      ? normalizeStoreId(existingStoreId)
      : (cleanSelected[0] ?? null);

  return {
    storeId: primaryStoreId,
    registeredStoreIds: cleanSelected,
    stock: nextStock
  };
}
