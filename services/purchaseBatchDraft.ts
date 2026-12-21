export interface BatchPurchaseItem {
  id: string;
  productId?: string;
  productName: string;
  imageUrl?: string;
  categoryId: string;
  isNew: boolean;
  supplier: string;
  storeEntries: Record<string, { quantity: string; cost: string; price: string }>;
}

export interface BatchDraft {
  batchItems: BatchPurchaseItem[];
  activeStoreIds: string[];
  globalSupplier: string;
  interrupted: boolean;
}

export function productCost(item: BatchPurchaseItem, activeStoreIds: string[]) {
  return activeStoreIds.reduce((total, id) => {
    const entry = item.storeEntries[id];
    return total + (parseInt(entry?.quantity, 10) || 0) * (parseFloat(entry?.cost) || 0);
  }, 0);
}

// Keep the last snapshot to avoid overwriting another tab's newer draft.
export function openBatchDraft(company: string, user: string, storeIds: string[]) {
  const key = 'vestika:batch:v1:' + JSON.stringify([company, user]);
  let previous: string | null = null;
  let draft: BatchDraft | null = null;
  let blocked = false;
  try {
    if (!company || !user) throw Error();
    previous = localStorage.getItem(key);
    if (previous) {
      const data: BatchDraft = JSON.parse(previous);
      if (!Array.isArray(data.activeStoreIds) || !data.activeStoreIds.length ||
          !data.activeStoreIds.every(id => storeIds.includes(id)) ||
          typeof data.globalSupplier !== 'string' || !Array.isArray(data.batchItems) ||
          !data.batchItems.length || !data.batchItems.every(item =>
            typeof item.id === 'string' && typeof item.productName === 'string' &&
            typeof item.categoryId === 'string' && typeof item.supplier === 'string' &&
            item.storeEntries && Object.entries(item.storeEntries).every(([id, entry]) =>
              storeIds.includes(id) && typeof entry.quantity === 'string' &&
              typeof entry.cost === 'string' && typeof entry.price === 'string'))) throw Error();
      draft = data;
    }
  } catch { blocked = true; }

  function save(data: BatchDraft) {
    try {
      if (blocked || localStorage.getItem(key) !== previous) return false;
      // Embedded pictures can fill localStorage. Only persist the purchase fields.
      const next = data.batchItems.length ? JSON.stringify(data, (field, value) =>
        field === 'imageUrl' && typeof value === 'string' && /^(data|blob):/.test(value) ? undefined : value) : null;
      if (next !== previous) {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, next);
        previous = next;
      }
      return true;
    } catch { return false; }
  }
  return { draft, save, blocked };
}
