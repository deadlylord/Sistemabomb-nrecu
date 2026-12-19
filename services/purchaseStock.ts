import type { Product } from '../types';

export type PurchaseStockSourceState = 'ready' | 'unconfirmed' | 'error';
type StockState = PurchaseStockSourceState | 'loading' | 'ambiguous' | 'invalid';

export interface PurchaseStockLine {
  state: StockState;
  stock: number | null;
  warehouse: number | null;
  registered: boolean | null;
  disabled: boolean;
}

type StockIndex = Map<string, Map<string, Product[]>>;
const foldName = (name: string) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const units = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

// Index the already-loaded rows once. Exact name + store is the identity used by
// handleMultiStorePurchase; folded names only detect potentially ambiguous rows.
export function buildPurchaseStockIndex(products: readonly Product[], storeIds: ReadonlySet<string>, companyId: string): StockIndex {
  const index: StockIndex = new Map([...storeIds].map(id => [id, new Map<string, Product[]>()]));
  const seen = new Set<string>();
  for (const product of products) {
    if (!storeIds.has(product.storeId) || (product.companyId && product.companyId !== companyId) ||
        !product.id || typeof product.name !== 'string' || seen.has(product.id)) continue;
    seen.add(product.id);
    const byName = index.get(product.storeId)!;
    const key = foldName(product.name);
    const matches = byName.get(key);
    if (matches) matches.push(product);
    else byName.set(key, [product]);
  }
  return index;
}

export function purchaseStockAt(index: StockIndex, storeId: string, name: string, source: PurchaseStockSourceState | undefined, canViewWarehouse: boolean): PurchaseStockLine {
  const unknown = (state: StockState): PurchaseStockLine => ({ state, stock: null, warehouse: null, registered: null, disabled: false });
  if (!index.has(storeId)) return unknown('error');
  if (!source) return unknown('loading');
  if (source === 'error') return unknown('error');
  if (!name.trim()) return unknown('loading');
  const matches = index.get(storeId)?.get(foldName(name)) || [];
  const exact = matches.filter(product => product.name === name);
  if (exact.length > 1 || (!exact.length && matches.length)) return unknown('ambiguous');
  if (!exact.length) {
    if (source !== 'ready') return unknown('unconfirmed');
    return { state: 'ready', stock: 0, warehouse: canViewWarehouse ? 0 : null, registered: false, disabled: false };
  }
  const product = exact[0];
  const stock = units(product.stock);
  if (stock === null) return unknown('invalid');
  return {
    state: source,
    stock,
    warehouse: canViewWarehouse ? units(product.warehouseUnits ?? 0) : null,
    registered: true,
    disabled: !!product.isDisabled,
  };
}

export function purchaseStockTotals(rows: readonly PurchaseStockLine[]) {
  const ready = rows.length > 0 && rows.every(row => row.state === 'ready' && row.stock !== null);
  const warehouseReady = ready && rows.every(row => row.warehouse !== null);
  return {
    stock: ready ? rows.reduce((sum, row) => sum + row.stock!, 0) : null,
    warehouse: warehouseReady ? rows.reduce((sum, row) => sum + row.warehouse!, 0) : null,
  };
}

export function projectedPurchaseStock(row: PurchaseStockLine, quantity: string | undefined): number | null {
  // Use the same integer interpretation as handleProcessBatch; projections
  // never become a source for writing stock.
  const added = parseInt(quantity || '', 10);
  if (row.state !== 'ready' || row.stock === null || !Number.isSafeInteger(added) || added <= 0) return null;
  return Number.isSafeInteger(row.stock + added) ? row.stock + added : null;
}
