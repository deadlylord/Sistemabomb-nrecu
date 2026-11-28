import type { Store } from '../types';

export interface BatchPurchaseDraftItem {
  id: string;
  productId?: string;
  productName: string;
  imageUrl?: string;
  categoryId: string;
  isNew: boolean;
  supplier: string;
  storeEntries: Record<string, { quantity: string; cost: string; price: string }>;
}

export interface PurchaseBatchDraft {
  batchItems: BatchPurchaseDraftItem[];
  activeStoreIds: string[];
  globalSupplier: string;
  updatedAt: number;
}

export const purchaseBatchDraftKey = (companyId: string, userId?: string) =>
  `vestika:purchaseBatchDraft:${companyId || 'default'}:${userId || 'default'}`;

const getStorage = (): Storage | null => {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
};

export function loadPurchaseBatchDraft(
  key: string,
  validStores: Store[],
  fallbackStoreId: string,
): PurchaseBatchDraft | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.batchItems) || parsed.batchItems.length === 0) {
      return null;
    }
    const validIds = new Set(validStores.map(s => s.id));
    const activeStoreIds = Array.isArray(parsed.activeStoreIds)
      ? parsed.activeStoreIds.filter((id: unknown): id is string => typeof id === 'string' && validIds.has(id))
      : [];
    const safeStoreIds = activeStoreIds.length > 0
      ? activeStoreIds
      : (validIds.has(fallbackStoreId) ? [fallbackStoreId] : validStores.slice(0, 1).map(s => s.id));

    const batchItems: BatchPurchaseDraftItem[] = parsed.batchItems
      .filter((item: any) => item && typeof item.id === 'string' && typeof item.productName === 'string')
      .map((item: any) => ({
        id: item.id,
        ...(typeof item.productId === 'string' ? { productId: item.productId } : {}),
        productName: item.productName,
        ...(typeof item.imageUrl === 'string' ? { imageUrl: item.imageUrl } : {}),
        categoryId: typeof item.categoryId === 'string' ? item.categoryId : '',
        isNew: !!item.isNew,
        supplier: typeof item.supplier === 'string' ? item.supplier : '',
        storeEntries: item.storeEntries && typeof item.storeEntries === 'object' ? item.storeEntries : {},
      }));

    if (batchItems.length === 0) return null;
    return {
      batchItems,
      activeStoreIds: safeStoreIds,
      globalSupplier: typeof parsed.globalSupplier === 'string' ? parsed.globalSupplier : '',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function savePurchaseBatchDraft(key: string, draft: Omit<PurchaseBatchDraft, 'updatedAt'>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (!draft.batchItems.length) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify({ ...draft, updatedAt: Date.now() }));
  } catch {
    // Ignore quota/storage errors so UI never breaks
  }
}

export function clearPurchaseBatchDraft(key: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}
