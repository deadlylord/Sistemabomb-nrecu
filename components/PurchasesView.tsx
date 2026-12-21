import { openBatchDraft, productCost, type BatchPurchaseItem } from '../services/purchaseBatchDraft';
import { useViewFilter } from '../services/viewFilters';

import React, { useLayoutEffect, useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { Purchase, Product, Category, Store } from '../types';
import { PlusCircleIcon, EditIcon, TrashIcon, SearchIcon, CheckIcon, CrossIcon, BuildingStorefrontIcon, PackageIcon, CameraIcon, PlusIcon, HistoryIcon, CopyIcon, TagIcon, PrintIcon, CalendarIcon, SwapIcon } from './Icons';
import { formatCOP, encodePrice, normalizeText } from '../constants';
import EditPurchaseModal from './EditPurchaseModal';
import EditProductImageModal from './EditProductImageModal';
import { LabelPrintModal } from './LabelPrintModal';
import { buildPurchaseStockIndex, purchaseStockAt, purchaseStockTotals, projectedPurchaseStock, type PurchaseStockLine, type PurchaseStockSourceState } from '../services/purchaseStock';

const WarehousePanel = lazy(() => import('./WarehousePanel'));

interface PurchasesViewProps {
  draftUserId: string;
  warehouseAccess?: { userId: string; companyId: string; storeIds: Set<string> };
  purchases: Purchase[];
  inventory: Product[];
  allInventoryForSearch?: Product[];
  stockInventory: Product[];
  stockStores: Store[];
  stockCompanyId: string;
  stockStates: ReadonlyMap<string, PurchaseStockSourceState>;
  showWarehouseStock: boolean;
  categories: Category[];
  stores: Store[];
  currentStoreId: string;
  onMultiStorePurchase: (data: {
    productInfo: { name: string; categoryId: string; };
    storeEntries: Record<string, { quantity: number; cost: number; price: number; supplier: string }>;
  }) => Promise<Purchase[]>;
  onUpdatePurchase: (updatedPurchase: Purchase, originalQuantity: number, newProductPrice: number) => Promise<void>;
  onDeletePurchase: (purchaseId: string) => void;
  onUpdateProduct: (updatedProduct: Product, imageFile?: File) => Promise<void>;
  onLoadFullHistory?: () => void;
  isFullHistoryLoaded?: boolean;
}

type HistorySortKey = 'createdAt' | 'productName' | 'supplier' | 'storeId' | 'quantity' | 'totalCost';

const toYYYYMMDD = (date: Date) => {
    const year = date.getFullYear();
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const stockColor = (quantity: number) => quantity === 0 ? 'text-red-600 dark:text-red-400' : quantity <= 2 ? 'text-amber-700 dark:text-amber-300' : 'text-green-700 dark:text-green-400';

const PurchaseStockValue: React.FC<{ row: PurchaseStockLine; showWarehouse: boolean }> = ({ row, showWarehouse }) => {
  if (row.stock === null) {
    const message = row.state === 'ambiguous' ? 'Revisar nombre / duplicados'
      : row.state === 'invalid' ? 'Revisar stock'
      : row.state === 'error' ? 'No disponible'
      : row.state === 'unconfirmed' ? 'Sin confirmar' : 'Cargando…';
    return <span className="text-gray-500 dark:text-gray-400">{message}</span>;
  }
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
    <span>Tienda: <strong className={stockColor(row.stock)}>{row.stock}</strong></span>
    {showWarehouse && <span>Bodega: <strong>{row.warehouse ?? '—'}</strong></span>}
    {row.registered === false && <span className="italic text-gray-500 dark:text-gray-400">Sin registrar</span>}
    {row.disabled && <span className="text-amber-700 dark:text-amber-300">Inactivo</span>}
    {row.state === 'unconfirmed' && <span className="italic text-gray-500 dark:text-gray-400">Último dato · sin confirmar</span>}
  </span>;
};

const PurchaseStockSummary: React.FC<{ rows: { store: Store; row: PurchaseStockLine; showWarehouse: boolean }[] }> = ({ rows }) => {
  if (!rows.length) return null;
  const totals = purchaseStockTotals(rows.map(entry => entry.row));
  return <div className="mt-2 space-y-1 text-xs text-gray-600 dark:text-gray-300">
    {rows.map(({ store, row, showWarehouse }) => <div key={store.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="font-semibold">{store.name}</span>
      <PurchaseStockValue row={row} showWarehouse={showWarehouse} />
    </div>)}
    {totals.stock !== null && <div className="font-bold border-t border-gray-200 dark:border-gray-700 pt-1">
      Total tienda: {totals.stock}{totals.warehouse !== null && <> · Total bodega: {totals.warehouse}</>}
    </div>}
  </div>;
};

const PurchaseBatchStock: React.FC<{ row: PurchaseStockLine; showWarehouse: boolean; quantity?: string }> = ({ row, showWarehouse, quantity }) => {
  const projected = projectedPurchaseStock(row, quantity);
  return <div className="mb-2 text-xs rounded-md bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-2 text-gray-600 dark:text-gray-300">
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="font-semibold">Existencias actuales:</span>
      <PurchaseStockValue row={row} showWarehouse={showWarehouse} />
    </div>
    {projected !== null && <p className="mt-1 font-semibold">Tienda después de comprar (estimado): {projected}</p>}
  </div>;
};

const PurchasesView: React.FC<PurchasesViewProps> = ({ draftUserId, warehouseAccess, purchases, inventory, allInventoryForSearch, stockInventory, stockStores, stockCompanyId, stockStates, showWarehouseStock, categories, stores, currentStoreId, onMultiStorePurchase, onUpdatePurchase, onDeletePurchase, onUpdateProduct, onLoadFullHistory, isFullHistoryLoaded }) => {
  const [localBatch] = useState(() => openBatchDraft(stockCompanyId, draftUserId, stores.map(s => s.id)));
  const [draftError, setDraftError] = useState(localBatch.blocked);
  const [restored, setRestored] = useState(!!localBatch.draft);
  const [interrupted, setInterrupted] = useState(!!localBatch.draft?.interrupted);
  const [productSearch, setProductSearch] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeStoreIds, setActiveStoreIds] = useState<string[]>(() => localBatch.draft?.activeStoreIds ?? [currentStoreId]);
  const [globalSupplier, setGlobalSupplier] = useState(() => localBatch.draft?.globalSupplier ?? '');
  const [showGlobalSupplierSuggestions, setShowGlobalSupplierSuggestions] = useState(false);
  const [itemSupplierSearchId, setItemSupplierSearchId] = useState<string | null>(null);
  
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [editingProductImage, setEditingProductImage] = useState<Product | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [labelPurchase, setLabelPurchase] = useState<Purchase | null>(null);
  const [labelQuantity, setLabelQuantity] = useState(1);
  const [bulkLabelsData, setBulkLabelsData] = useState<{
    products: Product[];
    quantities: Record<string, number>;
    storeId: string;
  } | null>(null);
  
  const [startDate, setStartDate] = useViewFilter('PurchasesView:startDate', toYYYYMMDD(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [endDate, setEndDate] = useViewFilter('PurchasesView:endDate', toYYYYMMDD(new Date()));
  
  const [historySearchTerm, setHistorySearchTerm] = useViewFilter('PurchasesView:historySearchTerm', '');
  const [categoryFilter, setCategoryFilter] = useViewFilter('PurchasesView:categoryFilter', '');
  const [historySortConfig, setHistorySortConfig] = useState<{ key: HistorySortKey, direction: 'asc' | 'desc' }>({ key: 'createdAt', direction: 'desc' });
  const [successMessage, setSuccessMessage] = useState('');

  const [batchItems, setBatchItems] = useState<BatchPurchaseItem[]>(() => localBatch.draft?.batchItems ?? []);
  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const processingBatch = useRef(false);
  useLayoutEffect(() => {
    if (processingBatch.current) return;
    if (!batchItems.length) {
      setRestored(false);
      setInterrupted(false);
    }
    setDraftError(!localBatch.save({ batchItems, activeStoreIds, globalSupplier, interrupted }));
  }, [localBatch, batchItems, activeStoreIds, globalSupplier, interrupted]);
  const [warehousePurchases, setWarehousePurchases] = useState<Purchase[]>([]);
  const [warehouseModal, setWarehouseModal] = useState<{ storeId: string; purchases: Purchase[]; initialSelectedIds?: string[] } | null>(null);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<string>>(new Set());
  const [dispatchedPurchaseUnits, setDispatchedPurchaseUnits] = useState<Record<string, number>>({});
  const getWarehouseSentUnits = (purchase: Purchase) => {
    const persisted = typeof purchase.warehouseUnitsSent === 'number' && purchase.warehouseUnitsSent > 0 ? purchase.warehouseUnitsSent : 0;
    const local = dispatchedPurchaseUnits[purchase.id] || 0;
    return Math.max(persisted, local);
  };
  const dispatchStores = stores.filter(store => warehouseAccess?.storeIds.has(store.id) && warehousePurchases.some(purchase => purchase.storeId === store.id));
  const dispatchStore = warehouseModal ? stores.find(store => store.id === warehouseModal.storeId) : undefined;
  const hasWarehouseSendAccess = !!warehouseAccess && stores.some(store => warehouseAccess.storeIds.has(store.id) && store.warehouseSendEnabled !== false);
  const canSendPurchaseToWarehouse = (purchase: Purchase) =>
    !!warehouseAccess
    && warehouseAccess.storeIds.has(purchase.storeId)
    && stores.find(s => s.id === purchase.storeId)?.warehouseSendEnabled !== false
    && getWarehouseSentUnits(purchase) === 0;


  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => setSuccessMessage(''), 3000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);
  
  const searchSource = useMemo(() => {
    const globalList = allInventoryForSearch || [];
    const unified = [...globalList];
    const existingIds = new Set(unified.map(p => p.id));
    inventory.forEach(p => { if (!existingIds.has(p.id)) unified.push(p); });
    return unified;
  }, [allInventoryForSearch, inventory]);

  // No Firebase access: index the authorized stock snapshot once per change,
  // not once per keystroke or per row of the draft.
  const stockStoreIds = useMemo(() => new Set(stockStores.map(store => store.id)), [stockStores]);
  const stockIndex = useMemo(() => buildPurchaseStockIndex(stockInventory, stockStoreIds, stockCompanyId), [stockInventory, stockStoreIds, stockCompanyId]);
  const canViewPurchaseWarehouse = (storeId: string) => showWarehouseStock && !!warehouseAccess?.storeIds.has(storeId);
  const getPurchaseStock = (storeId: string, name: string) => purchaseStockAt(stockIndex, storeId, name, stockStoreIds.has(storeId) ? stockStates.get(storeId) : 'error', canViewPurchaseWarehouse(storeId));

  const existingSuppliers = useMemo(() => {
    const suppliers = new Set<string>();
    searchSource.forEach(p => {
        if (p.supplier) suppliers.add(p.supplier.trim());
    });
    return Array.from(suppliers).sort((a, b) => a.localeCompare(b));
  }, [searchSource]);

  const filteredGlobalSupplierSuggestions = useMemo(() => {
    if (!globalSupplier) return [];
    const norm = normalizeText(globalSupplier);
    return existingSuppliers.filter(s => normalizeText(s).includes(norm)).slice(0, 8);
  }, [globalSupplier, existingSuppliers]);

  const suggestedProducts = useMemo(() => {
    const searchTermNormalized = normalizeText(productSearch);
    if (!searchTermNormalized) return [];
    const uniqueProductNames = new Set<string>();
    return searchSource
      .filter(p => {
        const nameNormalized = normalizeText(p.name);
        const skuNormalized = normalizeText(p.sku);
        const supplierNormalized = normalizeText(p.supplier || '');
        const matches = nameNormalized.includes(searchTermNormalized) || skuNormalized.includes(searchTermNormalized) || supplierNormalized.includes(searchTermNormalized);
        if (matches && !uniqueProductNames.has(nameNormalized)) {
          uniqueProductNames.add(nameNormalized);
          return true;
        }
        return false;
      })
      .slice(0, 15);
  }, [productSearch, searchSource]);

  const handleProductSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const formatted = val.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    setProductSearch(formatted);
    setShowSuggestions(true);
  };

  const handleToggleActiveStore = (id: string) => {
      setActiveStoreIds(prev => prev.includes(id) ? (prev.length > 1 ? prev.filter(sid => sid !== id) : prev) : [...prev, id]);
  };

  const handleProductSelect = (product: Product, targetStoreId: string | 'ALL') => {
    const prodName = (product.name || '').toLowerCase();
    const existingInBatch = batchItems.find(item => (item.productName || '').toLowerCase() === prodName);
    
    if (existingInBatch) {
        setBatchItems(prev => prev.map(item => {
            if (item.id === existingInBatch.id) {
                const newEntries = { ...item.storeEntries };
                const storesToAdd = targetStoreId === 'ALL' ? activeStoreIds : [targetStoreId];
                
                storesToAdd.forEach(sid => {
                    if (!newEntries[sid]) {
                        const instanceInStore = searchSource.find(p => (p.name || '').toLowerCase() === prodName && p.storeId === sid);
                        newEntries[sid] = {
                            quantity: '1',
                            cost: (instanceInStore?.cost || product.cost).toString(),
                            price: (instanceInStore?.price || product.price).toString()
                        };
                    } else {
                        newEntries[sid].quantity = (parseInt(newEntries[sid].quantity || '0') + 1).toString();
                    }
                });
                return { ...item, storeEntries: newEntries };
            }
            return item;
        }));
    } else {
        const defaultEntries: Record<string, { quantity: string; cost: string; price: string; }> = {};
        const storesToAdd = targetStoreId === 'ALL' ? activeStoreIds : [targetStoreId];
        
        storesToAdd.forEach(sid => {
            const instanceInStore = searchSource.find(p => (p.name || '').toLowerCase() === prodName && p.storeId === sid);
            defaultEntries[sid] = {
                quantity: '1',
                cost: (instanceInStore?.cost || product.cost).toString(),
                price: (instanceInStore?.price || product.price).toString()
            };
        });

        const newItem: BatchPurchaseItem = {
            id: Math.random().toString(36).substr(2, 9),
            productId: product.id,
            productName: product.name,
            imageUrl: product.imageUrl,
            categoryId: product.categoryId,
            isNew: false,
            supplier: globalSupplier || product.supplier || '',
            storeEntries: defaultEntries
        };
        setBatchItems(prev => [newItem, ...prev]);
    }
  };

  const handleCreateNewFromSearch = () => {
      const name = productSearch.trim();
      if (!name) return;
      const defaultEntries: Record<string, { quantity: string; cost: string; price: string; }> = {};
      activeStoreIds.forEach(sid => {
          defaultEntries[sid] = { quantity: '1', cost: '', price: '' };
      });
      const newItem: BatchPurchaseItem = {
          id: Math.random().toString(36).substr(2, 9),
          productName: name,
          imageUrl: '',
          categoryId: '',
          isNew: true,
          supplier: globalSupplier || '',
          storeEntries: defaultEntries
      };
      setBatchItems(prev => [newItem, ...prev]);
      setProductSearch('');
      setShowSuggestions(false);
  };

  const handleUpdateBatchStoreEntry = (itemId: string, storeId: string, field: 'quantity' | 'cost' | 'price', value: string) => {
      setBatchItems(prev => prev.map(item => {
          if (item.id === itemId) {
              const currentEntries = { ...item.storeEntries };
              if (!currentEntries[storeId]) {
                  currentEntries[storeId] = { quantity: '0', cost: '', price: '' };
              }
              currentEntries[storeId] = { ...currentEntries[storeId], [field]: value };
              return { ...item, storeEntries: currentEntries };
          }
          return item;
      }));
  };

  const handleSyncValueAcrossStores = (itemId: string, field: 'quantity' | 'cost' | 'price', sourceStoreId: string) => {
      const item = batchItems.find(i => i.id === itemId);
      if (!item) return;
      const valueToCopy = item.storeEntries[sourceStoreId]?.[field];
      if (valueToCopy === undefined) return;

      setBatchItems(prev => prev.map(i => {
          if (i.id === itemId) {
              const newEntries = { ...i.storeEntries };
              activeStoreIds.forEach(sid => {
                  if (sid !== sourceStoreId) {
                      newEntries[sid] = {
                          ...(newEntries[sid] || { quantity: '0', cost: '', price: '' }),
                          [field]: valueToCopy
                      };
                  }
              });
              return { ...i, storeEntries: newEntries };
          }
          return i;
      }));
  };

  const handleRemoveFromBatch = (itemId: string) => setBatchItems(prev => prev.filter(item => item.id !== itemId));

  const handleUpdateBatchItem = (itemId: string, updates: Partial<BatchPurchaseItem>) => {
    setBatchItems(prev => prev.map(item => item.id === itemId ? { ...item, ...updates } : item));
  };

  const totalsByStore = useMemo(() => {
      const totals: Record<string, number> = {};
      activeStoreIds.forEach(sid => totals[sid] = 0);
      batchItems.forEach(item => {
          Object.entries(item.storeEntries).forEach(([sid, entry]) => {
              const data = entry as any;
              if (activeStoreIds.includes(sid)) {
                  const q = parseInt(data.quantity) || 0;
                  const c = parseFloat(data.cost) || 0;
                  totals[sid] += (q * c);
              }
          });
      });
      return totals;
  }, [batchItems, activeStoreIds]);

  const { batchGrandTotal, batchTotalUnits, batchUnitsByStore } = useMemo(() => {
      let grandTotal = 0;
      let totalUnits = 0;
      const unitsByStore: Record<string, number> = Object.fromEntries(activeStoreIds.map(sid => [sid, 0]));
      batchItems.forEach(item => {
          Object.entries(item.storeEntries).forEach(([sid, entry]) => {
              if (!activeStoreIds.includes(sid)) return;
              const q = parseInt((entry as any)?.quantity) || 0;
              const c = parseFloat((entry as any)?.cost) || 0;
              totalUnits += q;
              unitsByStore[sid] += q;
              grandTotal += q * c;
          });
      });
      return { batchGrandTotal: grandTotal, batchTotalUnits: totalUnits, batchUnitsByStore: unitsByStore };
  }, [batchItems, activeStoreIds]);

  const handleProcessBatch = async () => {
    if (processingBatch.current || batchItems.length === 0) return;
    for (const item of batchItems) {
        if (!item.categoryId) { alert(`El producto "${item.productName}" no tiene categoría.`); return; }
        const hasQty = Object.entries(item.storeEntries).some(([sid, entry]) => activeStoreIds.includes(sid) && parseInt((entry as any).quantity) > 0);
        if (!hasQty) { alert(`El producto "${item.productName}" no tiene cantidades en las tiendas seleccionadas.`); return; }
    }

    if (interrupted && !window.confirm('El registro anterior se interrumpió. ¿Verificaste el historial y retiraste las compras ya registradas?')) return;
    processingBatch.current = true;
    setInterrupted(false);
    setIsProcessingBatch(true);
    const confirmedItems = new Set<string>();
    const savedPurchases: Purchase[] = [];
    const checkpoint = (pending: boolean) => {
      const remaining = batchItems.filter(item => !confirmedItems.has(item.id));
      setDraftError(!localBatch.save({ batchItems: remaining, activeStoreIds, globalSupplier, interrupted: pending }));
    };
    checkpoint(true);
    try {
        for (const item of batchItems) {
            const finalStoreEntries: Record<string, { quantity: number; cost: number; price: number; supplier: string }> = {};
            Object.entries(item.storeEntries).forEach(([sid, entry]) => {
                const data = entry as any;
                if (!activeStoreIds.includes(sid)) return;
                const qty = parseInt(data.quantity, 10);
                if (qty > 0) {
                    finalStoreEntries[sid] = {
                        quantity: qty,
                        cost: parseFloat(data.cost) || 0,
                        price: parseFloat(data.price) || 0,
                        supplier: item.supplier || globalSupplier || 'N/A'
                    };
                }
            });
            if (Object.keys(finalStoreEntries).length > 0) {
                const saved = await onMultiStorePurchase({
                    productInfo: { name: item.productName, categoryId: item.categoryId },
                    storeEntries: finalStoreEntries,
                });
                savedPurchases.push(...saved);
                confirmedItems.add(item.id);
                checkpoint(true);
            }
        }
        setSuccessMessage('Lote procesado correctamente.');
    } catch (error: any) {
        setInterrupted(true);
        alert("Error: " + error.message);
    } finally {
        setBatchItems(previous => previous.filter(item => !confirmedItems.has(item.id)));
        if (warehouseAccess) {
            const eligible = savedPurchases.filter(purchase => warehouseAccess.storeIds.has(purchase.storeId));
            setWarehousePurchases(previous => [...previous, ...eligible]);
        }
        processingBatch.current = false;
        setIsProcessingBatch(false);
    }
  };

  const filteredPurchases = useMemo(() => {
    const searchTermNormalized = normalizeText(historySearchTerm);
    const startOfMonthDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

    let result = purchases.filter(p => {
      const d = new Date(p.createdAt);
      
      if (!isFullHistoryLoaded && d < startOfMonthDate) return false;

      const start = startDate ? new Date(startDate + 'T00:00:00') : null;
      const end = endDate ? new Date(endDate + 'T23:59:59') : null;
      const matchesSearch = !searchTermNormalized || normalizeText(p.productName).includes(searchTermNormalized) || normalizeText(p.supplier).includes(searchTermNormalized);
      const matchesCategory = !categoryFilter || inventory.find(inv => inv.id === p.productId)?.categoryId === categoryFilter;
      
      return (!start || d >= start) && (!end || d <= end) && matchesSearch && matchesCategory;
    });

    const { key, direction } = historySortConfig;
    result.sort((a, b) => {
        let valA: any = a[key as keyof Purchase];
        let valB: any = b[key as keyof Purchase];

        if (key === 'createdAt') {
            valA = new Date(valA).getTime();
            valB = new Date(valB).getTime();
        }

        if (valA < valB) return direction === 'asc' ? -1 : 1;
        if (valA > valB) return direction === 'asc' ? 1 : -1;
        return 0;
    });

    return result;
  }, [purchases, startDate, endDate, historySearchTerm, categoryFilter, inventory, isFullHistoryLoaded, historySortConfig]);

  const { totalHistoryQuantity, totalHistoryCost } = useMemo(() => {
    return filteredPurchases.reduce((acc, p) => ({
      totalHistoryQuantity: acc.totalHistoryQuantity + p.quantity,
      totalHistoryCost: acc.totalHistoryCost + p.totalCost
    }), { totalHistoryQuantity: 0, totalHistoryCost: 0 });
  }, [filteredPurchases]);

  const handleRequestSort = (key: HistorySortKey) => {
    setHistorySortConfig(prev => ({
        key,
        direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc'
    }));
  };

  const uniquePurchaseDates = useMemo(() => {
    const datesSet = new Set<string>();
    filteredPurchases.forEach(p => {
      const dateStr = new Date(p.createdAt).toLocaleDateString();
      datesSet.add(dateStr);
    });
    return Array.from(datesSet).sort((a, b) => {
      const parseDate = (d: string) => {
        const parts = d.split('/');
        if (parts.length === 3) {
          const day = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10) - 1;
          const year = parseInt(parts[2], 10);
          return new Date(year, month, day).getTime();
        }
        return new Date(d).getTime();
      };
      return parseDate(b) - parseDate(a);
    });
  }, [filteredPurchases]);

  const handlePrintDayLabels = (dateStr: string) => {
    const targetDate = dateStr.includes('T') || dateStr.includes('-')
      ? new Date(dateStr).toLocaleDateString()
      : dateStr;
    
    const dayPurchases = purchases.filter(p => new Date(p.createdAt).toLocaleDateString() === targetDate);
    
    if (dayPurchases.length === 0) {
      alert("No se encontraron compras para este día.");
      return;
    }

    const productMap: Record<string, Product> = {};
    const quantitiesMap: Record<string, number> = {};

    dayPurchases.forEach(p => {
      const prod = inventory.find(inv => inv.id === p.productId);
      if (prod) {
        productMap[prod.id] = prod;
        quantitiesMap[prod.id] = (quantitiesMap[prod.id] || 0) + p.quantity;
      }
    });

    const productsToPrint = Object.values(productMap);
    if (productsToPrint.length === 0) {
      alert("No se encontraron productos en el inventario para las compras de este día.");
      return;
    }

    setBulkLabelsData({
      products: productsToPrint,
      quantities: quantitiesMap,
      storeId: currentStoreId || dayPurchases[0].storeId
    });
  };

  const handlePrintAllFilteredLabels = () => {
    const productMap: Record<string, Product> = {};
    const quantitiesMap: Record<string, number> = {};

    filteredPurchases.forEach(p => {
      const prod = inventory.find(inv => inv.id === p.productId);
      if (prod) {
        productMap[prod.id] = prod;
        quantitiesMap[prod.id] = (quantitiesMap[prod.id] || 0) + p.quantity;
      }
    });

    const productsToPrint = Object.values(productMap);
    if (productsToPrint.length === 0) {
      alert("No se encontraron productos en el inventario para las compras.");
      return;
    }

    setBulkLabelsData({
      products: productsToPrint,
      quantities: quantitiesMap,
      storeId: currentStoreId || filteredPurchases[0].storeId
    });
  };

  const SortHeader = ({ k, label }: { k: HistorySortKey, label: string }) => {
    const isSorted = historySortConfig.key === k;
    return (
        <th 
            className="p-3 text-[10px] font-black uppercase text-gray-400 cursor-pointer hover:text-accent transition-colors"
            onClick={() => handleRequestSort(k)}
        >
            <div className="flex items-center gap-1">
                {label}
                {isSorted && (
                    <span className="text-[8px]">{historySortConfig.direction === 'desc' ? '▼' : '▲'}</span>
                )}
            </div>
        </th>
    );
  };

  const currentMonthName = new Date().toLocaleString('es-CO', { month: 'long' });

  const eligibleHistoryPurchases = useMemo(
    () => filteredPurchases.filter(canSendPurchaseToWarehouse),
    [filteredPurchases, warehouseAccess, stores, dispatchedPurchaseUnits],
  );

  const selectedHistoryPurchases = useMemo(
    () => purchases.filter(p => selectedHistoryIds.has(p.id) && canSendPurchaseToWarehouse(p)),
    [purchases, selectedHistoryIds, warehouseAccess, stores, dispatchedPurchaseUnits],
  );

  const selectedByStore = useMemo(() => {
    const groups = new Map<string, Purchase[]>();
    for (const p of selectedHistoryPurchases) {
      const list = groups.get(p.storeId) || [];
      list.push(p);
      groups.set(p.storeId, list);
    }
    return [...groups.entries()].map(([storeId, list]) => ({
      store: stores.find(s => s.id === storeId),
      storeId,
      purchases: list,
      units: list.reduce((sum, item) => sum + item.quantity, 0),
    })).filter(g => g.store);
  }, [selectedHistoryPurchases, stores]);

  const toggleHistorySelection = (purchaseId: string) => {
    setSelectedHistoryIds(prev => {
      const next = new Set(prev);
      if (next.has(purchaseId)) next.delete(purchaseId);
      else next.add(purchaseId);
      return next;
    });
  };

  const selectVisibleForWarehouse = () => {
    if (eligibleHistoryPurchases.length === 0) return;
    const targetStoreId = selectedHistoryPurchases[0]?.storeId || (eligibleHistoryPurchases.some(p => p.storeId === currentStoreId) ? currentStoreId : eligibleHistoryPurchases[0].storeId);
    const storeMatches = eligibleHistoryPurchases.filter(p => p.storeId === targetStoreId).slice(0, 25);
    const allAlreadySelected = storeMatches.length > 0 && storeMatches.every(p => selectedHistoryIds.has(p.id));
    if (allAlreadySelected) {
      setSelectedHistoryIds(new Set());
      return;
    }
    setSelectedHistoryIds(new Set(storeMatches.map(p => p.id)));
  };

  const openWarehouseForDay = (dateStr: string) => {
    const dayEligible = eligibleHistoryPurchases.filter(p => new Date(p.createdAt).toLocaleDateString() === dateStr);
    if (!dayEligible.length) return;
    const preferredStoreId = dayEligible.some(p => p.storeId === currentStoreId) ? currentStoreId : dayEligible[0].storeId;
    const storeRows = dayEligible.filter(p => p.storeId === preferredStoreId);
    setWarehouseModal({
      storeId: preferredStoreId,
      purchases: storeRows,
      initialSelectedIds: storeRows.slice(0, 25).map(p => p.id),
    });
  };

  const warehouseInventoryForModal = useMemo(() => {
    if (!dispatchStore) return inventory;
    return searchSource.some(p => p.storeId === dispatchStore.id) ? searchSource : inventory;
  }, [dispatchStore, searchSource, inventory]);

  return (
    <div className="max-w-full mx-auto space-y-6">
      {dispatchStores.some(store => store.warehouseSendEnabled !== false) && (
        <section className="rounded-2xl border-2 border-accent/30 bg-accent/5 p-4 space-y-3">
          <div>
            <h2 className="font-black text-accent flex items-center gap-2">
              <SwapIcon className="w-5 h-5" /> Compras recién guardadas listas para enviar a bodega
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Puedes enviar todo el lote de una vez o elegir qué productos y unidades pasar a bodega.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dispatchStores.filter(store => store.warehouseSendEnabled !== false).map(store => {
              const storeRows = warehousePurchases.filter(purchase => purchase.storeId === store.id);
              const totalUnits = storeRows.reduce((sum, p) => sum + p.quantity, 0);
              return (
                <div key={store.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white dark:bg-slate-900 border border-accent/20 p-2 shadow-sm">
                  <span className="text-xs font-black px-2">{store.name} · {storeRows.length} compras ({totalUnits} uds)</span>
                  <button
                    type="button"
                    onClick={() => setWarehouseModal({ storeId: store.id, purchases: storeRows, initialSelectedIds: storeRows.slice(0, 25).map(p => p.id) })}
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-black text-white shadow-sm hover:opacity-90"
                  >
                    Enviar todo a bodega
                  </button>
                  <button
                    type="button"
                    onClick={() => setWarehouseModal({ storeId: store.id, purchases: storeRows })}
                    className="rounded-lg bg-accent/10 px-3 py-1.5 text-xs font-bold text-accent hover:bg-accent/20"
                  >
                    Elegir productos
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {dispatchStore && warehouseAccess && warehouseModal && (
        <Suspense fallback={<p role="status">Cargando selección de bodega…</p>}>
          <WarehousePanel
            key={`${dispatchStore.id}:${warehouseModal.purchases.map(p => p.id).join(',')}:${(warehouseModal.initialSelectedIds || []).join(',')}`}
            mode="purchase"
            userId={warehouseAccess.userId}
            companyId={warehouseAccess.companyId}
            store={dispatchStore}
            inventory={warehouseInventoryForModal}
            categories={categories}
            isAdmin={false}
            purchases={warehouseModal.purchases}
            initialSelectedIds={warehouseModal.initialSelectedIds}
            onClose={() => setWarehouseModal(null)}
            onPurchasesMoved={(ids, dispatched) => {
              setWarehousePurchases(previous => previous.filter(purchase => !ids.includes(purchase.id)));
              setDispatchedPurchaseUnits(previous => {
                const next = { ...previous };
                if (dispatched?.length) {
                  dispatched.forEach(entry => {
                    next[entry.purchaseId] = entry.quantity;
                  });
                } else {
                  ids.forEach(id => {
                    const row = purchases.find(item => item.id === id) || warehouseModal.purchases.find(item => item.id === id);
                    next[id] = row?.quantity || 1;
                  });
                }
                return next;
              });
              setSelectedHistoryIds(previous => {
                const next = new Set(previous);
                ids.forEach(id => next.delete(id));
                return next;
              });
              setWarehouseModal(null);
              setSuccessMessage('Envío a bodega confirmado.');
            }}
          />
        </Suspense>
      )}
      {/* SECTOR DE CONFIGURACIÓN Y BÚSQUEDA */}
      <div className="bg-white dark:bg-secondary p-6 rounded-2xl shadow-xl border-l-8 border-accent">
        <div className="flex flex-col lg:flex-row justify-between items-start gap-6 mb-6">
            <div className="space-y-4 w-full lg:w-1/2">
                <h2 className="text-2xl font-black text-accent flex items-center gap-2">
                    <PackageIcon className="w-8 h-8" />
                    Registro de Compras
                </h2>
                <div>
                    <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Tiendas donde vas a comprar hoy:</label>
                    <div className="flex flex-wrap gap-2">
                        {stores.map(s => (
                            <button 
                                key={s.id} 
                                onClick={() => handleToggleActiveStore(s.id)}
                                className={`px-4 py-2 rounded-xl text-sm font-black transition-all border-2 ${activeStoreIds.includes(s.id) ? 'bg-accent text-white border-accent shadow-lg shadow-accent/20' : 'bg-gray-100 dark:bg-gray-800 text-gray-400 border-transparent opacity-60'}`}
                            >
                                {s.name}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
            <div className="w-full lg:w-1/3 relative">
                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Proveedor del Lote (Opcional)</label>
                <div className="relative">
                    <input 
                        type="text" 
                        value={globalSupplier} 
                        onChange={e => setGlobalSupplier(e.target.value)}
                        onFocus={() => setShowGlobalSupplierSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowGlobalSupplierSuggestions(false), 200)}
                        className="w-full bg-gray-100 dark:bg-gray-800 p-3 rounded-xl outline-none focus:ring-2 focus:ring-accent font-bold"
                        placeholder="Escribe el proveedor..."
                    />
                    {showGlobalSupplierSuggestions && filteredGlobalSupplierSuggestions.length > 0 && (
                        <div className="absolute z-[60] w-full mt-1 bg-white dark:bg-gray-900 border rounded-xl shadow-2xl overflow-hidden animate-fade-in">
                            {filteredGlobalSupplierSuggestions.map(s => (
                                <button key={s} onMouseDown={() => setGlobalSupplier(s)} className="w-full text-left p-3 hover:bg-accent/10 transition-colors font-bold text-xs uppercase border-b last:border-0 dark:border-gray-800">
                                    {s}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
        
        <div className="relative">
            <div className="relative group">
                <input 
                    type="text" 
                    value={productSearch} 
                    onChange={handleProductSearchChange}
                    onFocus={() => setShowSuggestions(true)}
                    className="w-full bg-gray-50 dark:bg-gray-800 p-5 pl-14 pr-10 rounded-2xl outline-none focus:ring-4 focus:ring-accent/20 font-black text-xl shadow-inner border-2 border-transparent focus:border-accent/30" 
                    placeholder="BUSCA Y SELECCIONA PRODUCTOS..."
                />
                <SearchIcon className="absolute left-5 top-1/2 -translate-y-1/2 w-7 h-7 text-gray-400 group-focus-within:text-accent transition-colors"/>
                {productSearch && (
                    <button onClick={() => {setProductSearch(''); setShowSuggestions(false);}} className="absolute top-0 right-0 h-full w-12 text-gray-400 hover:text-accent"><CrossIcon className="w-6 h-6"/></button>
                )}
            </div>

            {showSuggestions && (
                <div className="absolute z-50 w-full mt-2 bg-white dark:bg-gray-900 border-2 border-accent/20 rounded-2xl shadow-2xl overflow-hidden animate-fade-in">
                    {suggestedProducts.length > 0 ? (
                        <div className="max-h-[450px] overflow-y-auto divide-y dark:divide-gray-800">
                            {suggestedProducts.map((p) => (
                                <div key={p.id} className="p-4 flex flex-col sm:flex-row items-center justify-between hover:bg-accent/5 transition-colors gap-4">
                                    <div className="flex items-start gap-4 flex-1 w-full min-w-0">
                                        <div 
                                            className="w-14 h-14 rounded-xl bg-gray-100 dark:bg-gray-800 flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-700 flex-shrink-0 cursor-zoom-in relative group/thumb"
                                            onClick={() => p.imageUrl && setPreviewImage(p.imageUrl)}
                                        >
                                            {p.imageUrl ? (
                                                <img src={p.imageUrl} alt="" className="w-full h-full object-cover" />
                                            ) : (
                                                <PackageIcon className="w-8 h-8 text-gray-400" />
                                            )}
                                            {p.imageUrl && (
                                                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center">
                                                    <SearchIcon className="w-4 h-4 text-white" />
                                                </div>
                                            )}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="font-black text-sm uppercase tracking-tight">{p.name}</p>
                                            <p className="text-[10px] text-slate-500 font-mono">{p.sku} • {p.supplier || 'Genérico'}</p>
                                            <PurchaseStockSummary rows={stockStores.map(store => ({ store, row: getPurchaseStock(store.id, p.name), showWarehouse: canViewPurchaseWarehouse(store.id) }))} />
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-2 justify-end">
                                        {activeStoreIds.map(sid => (
                                            <button 
                                                key={sid}
                                                onClick={() => handleProductSelect(p, sid)}
                                                className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 text-[10px] font-black rounded-lg hover:bg-accent hover:text-white transition-all border border-transparent hover:border-accent"
                                            >
                                                + {stores.find(s => s.id === sid)?.name}
                                            </button>
                                        ))}
                                        <button 
                                            onClick={() => handleProductSelect(p, 'ALL')}
                                            className="px-4 py-1.5 bg-accent text-white text-[10px] font-black rounded-lg hover:bg-accent-hover shadow-md active:scale-95"
                                        >
                                            + TODAS LAS SELECCIONADAS
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : productSearch.length > 2 ? (
                        <div className="p-10 text-center space-y-4">
                            <p className="text-gray-500 font-medium italic">No se encontró "{productSearch}". ¿Es un producto nuevo?</p>
                            <button onClick={handleCreateNewFromSearch} className="bg-yellow-500 text-white font-black py-3 px-10 rounded-xl shadow-lg hover:bg-yellow-600 transition-all uppercase text-xs tracking-widest">
                                Crear y Añadir al Lote
                            </button>
                        </div>
                    ) : (
                        <div className="p-6 text-center text-gray-400 text-sm">Escribe para buscar...</div>
                    )}
                    <div className="p-2 bg-gray-50 dark:bg-gray-800 text-center">
                        <button onClick={() => setShowSuggestions(false)} className="text-[10px] font-black text-accent uppercase tracking-widest hover:underline">Cerrar buscador</button>
                    </div>
                </div>
            )}
        </div>
      </div>

      {draftError && <p role="alert" className="p-3 bg-red-50 text-red-800 rounded-xl">No se pudo guardar o recuperar el borrador local. Revisa las otras pestañas y el almacenamiento del navegador antes de cerrar.</p>}
      {/* VISTA DEL LOTE ACTUAL */}
      {batchItems.length > 0 && (
          <div className="bg-white dark:bg-secondary rounded-2xl shadow-2xl border-2 border-accent/20 overflow-hidden flex flex-col animate-slide-up">
              <div className="p-5 bg-accent text-white flex flex-col md:flex-row justify-between items-center gap-4">
                  <div className="flex items-center gap-3">
                      <div className="bg-white/20 p-2 rounded-lg"><PlusIcon className="w-6 h-6" /></div>
                      <h3 className="text-xl font-black uppercase tracking-widest">Lote en Preparación ({batchItems.length})</h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-6">
                      {activeStoreIds.map(sid => (
                          <div key={sid} className="text-center border-l border-white/20 pl-6">
                              <p className="text-[10px] font-bold uppercase opacity-70">{stores.find(s => s.id === sid)?.name}</p>
                              <p className="text-xl font-black">{formatCOP(totalsByStore[sid])}</p>
                          </div>
                      ))}
                      <div className="text-center bg-white/15 rounded-xl px-4 py-1.5 border border-white/25">
                          <p className="text-[10px] font-black uppercase tracking-wider opacity-90">Total Lote ({batchTotalUnits} uds)</p>
                          <p className="text-xl font-black">{formatCOP(batchGrandTotal)}</p>
                      </div>
                  </div>
              </div>

              <div role="status" className="px-4 py-2 text-xs font-semibold">
                {interrupted ? 'Registro interrumpido. Revisa el historial antes de volver a finalizar el lote.' :
                  isProcessingBatch ? 'Registrando compras…' : !draftError && (restored ? 'Borrador recuperado y guardado en este navegador.' : 'Borrador guardado en este navegador.')}
              </div>
              {/* Keep the column names in the same scroll container as the batch rows. */}
              <div className="relative isolate max-h-[65dvh] overflow-auto" role="region" aria-label="Productos del lote por local" tabIndex={0}>
                  <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-20 bg-gray-100 dark:bg-gray-800 shadow-sm">
                          <tr className="bg-gray-100 dark:bg-gray-800 border-b dark:border-gray-700">
                              <th className="p-4 text-[10px] font-black uppercase text-gray-500 w-1/4">Producto</th>
                              {activeStoreIds.map(sid => {
                                  const store = stores.find(s => s.id === sid);
                                  return (
                                  <th key={sid} className="p-4 border-l dark:border-gray-700 min-w-[300px] relative overflow-hidden" style={{ boxShadow: `inset 0 4px 0 ${store?.accentColor || '#ff007f'}` }}>
                                      <div className="absolute inset-0 opacity-5 pointer-events-none" style={{ backgroundColor: store?.accentColor || 'transparent' }}></div>
                                      <span className="text-[11px] font-black uppercase tracking-wider relative z-10" style={{ color: store?.accentColor || '#ff007f' }}>
                                          {store?.name}
                                      </span>
                                  </th>
                              )})}
                              <th scope="col" className="p-4 min-w-[140px] border-l dark:border-gray-700 text-right text-xs font-black uppercase">Costo total</th>
                              <th className="p-4 w-10"></th>
                          </tr>
                      </thead>
                      <tbody className="relative z-0 divide-y dark:divide-gray-800">
                          {batchItems.map((item) => (
                              <tr key={item.id} className="hover:bg-gray-50 dark:hover:bg-accent/5 transition-colors">
                                  <td className="p-4">
                                      <div className="flex items-center gap-3">
                                          <div 
                                              className="w-12 h-12 rounded-lg bg-gray-100 dark:bg-gray-900 border dark:border-gray-700 overflow-hidden flex-shrink-0 cursor-zoom-in"
                                              onClick={() => item.imageUrl && setPreviewImage(item.imageUrl)}
                                          >
                                              {item.imageUrl ? (
                                                  <img src={item.imageUrl} alt="" className="w-full h-full object-cover" />
                                              ) : (
                                                  <PackageIcon className="w-6 h-6 mx-auto mt-3 text-gray-300" />
                                              )}
                                          </div>
                                          
                                          <div className="flex-grow">
                                              {item.isNew ? (
                                                  <div className="space-y-2">
                                                      <input type="text" value={item.productName} onChange={e => handleUpdateBatchItem(item.id, { productName: e.target.value })} className="w-full bg-white dark:bg-gray-900 p-2 rounded border-2 border-yellow-500/30 text-sm font-bold" placeholder="Nombre..."/>
                                                      <select value={item.categoryId} onChange={e => handleUpdateBatchItem(item.id, { categoryId: e.target.value })} className="w-full bg-white dark:bg-gray-900 p-2 rounded border text-xs font-bold">
                                                          <option value="">Categoría...</option>
                                                          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                                      </select>
                                                  </div>
                                              ) : (
                                                  <div>
                                                      <p className="font-black text-sm uppercase leading-tight">{item.productName}</p>
                                                      <p className="text-[10px] text-gray-400 font-bold uppercase">{categories.find(c => c.id === item.categoryId)?.name || 'Sin cat.'}</p>
                                                  </div>
                                              )}
                                              <div className="relative mt-2">
                                                  <input 
                                                      type="text" 
                                                      value={item.supplier} 
                                                      onChange={e => handleUpdateBatchItem(item.id, { supplier: e.target.value })} 
                                                      onFocus={() => setItemSupplierSearchId(item.id)}
                                                      onBlur={() => setTimeout(() => setItemSupplierSearchId(null), 200)}
                                                      className="w-full bg-transparent border-b border-gray-200 dark:border-gray-700 text-[10px] font-bold uppercase py-1 outline-none" 
                                                      placeholder="Marca/Proveedor..."
                                                  />
                                                  {itemSupplierSearchId === item.id && item.supplier && (
                                                      <div className="absolute z-[60] w-full mt-1 bg-white dark:bg-gray-900 border rounded-lg shadow-2xl overflow-hidden animate-fade-in">
                                                          {existingSuppliers
                                                              .filter(s => normalizeText(s).includes(normalizeText(item.supplier)))
                                                              .slice(0, 5)
                                                              .map(s => (
                                                                  <button key={s} onMouseDown={() => handleUpdateBatchItem(item.id, { supplier: s })} className="w-full text-left p-2 hover:bg-accent/10 transition-colors font-bold text-[9px] uppercase border-b last:border-0 dark:border-gray-800">
                                                                      {s}
                                                                  </button>
                                                              ))
                                                          }
                                                      </div>
                                                  )}
                                              </div>
                                          </div>
                                      </div>
                                  </td>
                                  {activeStoreIds.map((sid, idx) => {
                                      const store = stores.find(s => s.id === sid);
                                      return (
                                      <td key={sid} className="p-4 border-l dark:border-gray-700" style={{ borderLeftColor: `${store?.accentColor}33` }}>
                                          <PurchaseBatchStock row={getPurchaseStock(sid, item.productName)} showWarehouse={canViewPurchaseWarehouse(sid)} quantity={isProcessingBatch ? undefined : item.storeEntries[sid]?.quantity} />
                                          <div className="grid grid-cols-3 gap-2">
                                              <div className="flex flex-col gap-1">
                                                  <div className="flex justify-between items-center px-1">
                                                      <label className="text-[8px] font-black text-gray-400 uppercase tracking-tighter">Cant.</label>
                                                      {idx === 0 && activeStoreIds.length > 1 && (
                                                          <button onClick={() => handleSyncValueAcrossStores(item.id, 'quantity', sid)} className="text-accent hover:scale-125 transition-transform" title="Copiar cantidad a todas las tiendas"><CopyIcon className="w-2.5 h-2.5"/></button>
                                                      )}
                                                  </div>
                                                  <input type="number" value={item.storeEntries[sid]?.quantity || ''} onChange={e => handleUpdateBatchStoreEntry(item.id, sid, 'quantity', e.target.value)} className="w-full bg-white dark:bg-gray-900 border dark:border-gray-700 rounded p-1.5 text-center font-black text-sm outline-none focus:border-accent" style={{ borderBottomColor: store?.accentColor }} placeholder="0" />
                                              </div>
                                              <div className="flex flex-col gap-1">
                                                  <div className="flex justify-between items-center px-1">
                                                      <label className="text-[8px] font-black text-gray-400 uppercase tracking-tighter">Costo</label>
                                                      {idx === 0 && activeStoreIds.length > 1 && (
                                                          <button onClick={() => handleSyncValueAcrossStores(item.id, 'cost', sid)} className="text-accent hover:scale-125 transition-transform" title="Copiar costo a todas las tiendas"><CopyIcon className="w-2.5 h-2.5"/></button>
                                                      )}
                                                  </div>
                                                  <input type="number" value={item.storeEntries[sid]?.cost || ''} onChange={e => handleUpdateBatchStoreEntry(item.id, sid, 'cost', e.target.value)} className="w-full bg-white dark:bg-gray-900 border dark:border-gray-700 rounded p-1.5 text-right font-bold text-xs outline-none focus:border-accent" placeholder="0" />
                                              </div>
                                              <div className="flex flex-col gap-1">
                                                  <div className="flex justify-between items-center px-1">
                                                      <label className="text-[8px] font-black text-gray-400 uppercase tracking-tighter">Venta</label>
                                                      {idx === 0 && activeStoreIds.length > 1 && (
                                                          <button onClick={() => handleSyncValueAcrossStores(item.id, 'price', sid)} className="text-accent hover:scale-125 transition-transform" title="Copiar precio a todas las tiendas"><CopyIcon className="w-2.5 h-2.5"/></button>
                                                      )}
                                                  </div>
                                                  <input type="number" value={item.storeEntries[sid]?.price || ''} onChange={e => handleUpdateBatchStoreEntry(item.id, sid, 'price', e.target.value)} className="w-full bg-white dark:bg-gray-900 border dark:border-gray-700 rounded p-1.5 text-right font-bold text-xs outline-none focus:border-accent" placeholder="0" />
                                              </div>
                                          </div>
                                      </td>
                                  )})}
                                  <td className="p-4 text-right whitespace-nowrap border-l dark:border-gray-700 font-black tabular-nums text-accent">
                                      {formatCOP(productCost(item, activeStoreIds))}
                                  </td>
                                  <td className="p-4">
                                      <button onClick={() => handleRemoveFromBatch(item.id)} className="p-2 text-gray-300 hover:text-red-500 transition-colors"><TrashIcon className="w-5 h-5"/></button>
                                  </td>
                              </tr>
                          ))}
                      </tbody>
                  </table>
              </div>

              <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-3">Total de unidades por local</p>
                  <div className="flex flex-wrap gap-3">
                      {activeStoreIds.map(sid => (
                          <div key={sid} className="flex-1 min-w-[140px] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-secondary p-3">
                              <p className="text-xs font-semibold text-gray-600 dark:text-gray-300 break-words">{stores.find(s => s.id === sid)?.name || sid}</p>
                              <p className="text-xl font-black tabular-nums text-accent">{batchUnitsByStore[sid] ?? 0} <span className="text-xs font-semibold">uds</span></p>
                          </div>
                      ))}
                  </div>
              </div>

              <div className="p-6 bg-gray-50 dark:bg-gray-900 border-t dark:border-gray-800 flex flex-col sm:flex-row justify-between items-center gap-6">
                    <button disabled={isProcessingBatch} onClick={() => { if (window.confirm('¿Limpiar el lote y eliminar su borrador de este navegador?')) setBatchItems([]); }} className="text-gray-400 font-bold text-xs hover:text-red-500 uppercase tracking-widest transition-colors">Limpiar Lote</button>
                    <div className="flex flex-col sm:flex-row items-center gap-4">
                        <div className="text-center sm:text-right">
                            <p className="text-[10px] font-black uppercase tracking-wider text-gray-400">Total Lote ({batchTotalUnits} uds)</p>
                            <p className="text-2xl font-black text-accent">{formatCOP(batchGrandTotal)}</p>
                        </div>
                        <button onClick={handleProcessBatch} disabled={isProcessingBatch} className="bg-green-600 text-white font-black py-4 px-12 rounded-2xl hover:bg-green-700 transition-all shadow-xl shadow-green-600/30 active:scale-95 uppercase tracking-widest disabled:opacity-50 text-base">
                            {isProcessingBatch ? 'Procesando...' : 'FINALIZAR COMPRA DE LOTE'}
                        </button>
                    </div>
              </div>
          </div>
      )}

      {/* HISTORIAL DE COMPRAS */}
      <div className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg border border-gray-100 dark:border-gray-800">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 border-b dark:border-gray-700 pb-2">
            <h2 className="text-2xl font-black text-gray-800 dark:text-text-light flex items-center gap-3">
                <HistoryIcon className="w-6 h-6 text-accent" />
                Historial de Compras
            </h2>
            {!isFullHistoryLoaded && (
                <div className="flex items-center gap-3 bg-accent/5 p-2 px-4 rounded-xl border border-accent/10">
                    <span className="text-xs font-bold text-gray-500">Mostrando solo {currentMonthName}</span>
                    <button onClick={onLoadFullHistory} className="bg-accent text-white px-4 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest hover:scale-105 transition-all shadow-lg shadow-accent/20">
                        Cargar Historial Completo
                    </button>
                </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
              <div className="relative md:col-span-1">
                <input type="text" placeholder="Producto o proveedor..." value={historySearchTerm} onChange={e => setHistorySearchTerm(e.target.value)} className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-3 pl-10 pr-10 focus:ring-2 focus:ring-accent outline-none font-bold text-sm" />
                <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              </div>
              <select 
                  value={categoryFilter} 
                  onChange={e => setCategoryFilter(e.target.value)} 
                  className="w-full bg-gray-50 dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700 font-bold text-sm outline-none focus:ring-2 focus:ring-accent"
              >
                  <option value="">Todas las categorías</option>
                  {categories.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="bg-gray-50 dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700 font-bold text-sm"/>
              <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="bg-gray-50 dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700 font-bold text-sm"/>
          </div>

          {/* Panel de Impresión de Etiquetas por Lote / Día */}
          {uniquePurchaseDates.length > 0 && (
            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-800/40 dark:to-slate-800/20 p-4 rounded-xl border border-blue-100 dark:border-indigo-800/40 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="bg-indigo-100 dark:bg-indigo-900/40 p-2.5 rounded-xl flex-shrink-0">
                  <PrintIcon className="w-5 h-5 text-accent" />
                </div>
                <div>
                  <h4 className="font-bold text-sm text-gray-800 dark:text-gray-200 uppercase tracking-wide">Impresión de Etiquetas por Lote</h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Imprime todas las etiquetas de los productos comprados un mismo día para evitar errores uno a uno.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-gray-500 whitespace-nowrap">Comprados el:</span>
                  <select 
                    id="bulk_print_date_select"
                    className="bg-white dark:bg-gray-800 border border-gray-250 dark:border-gray-700 rounded-xl p-2.5 text-xs font-bold outline-none focus:ring-2 focus:ring-accent min-w-[180px] shadow-sm cursor-pointer"
                    onChange={(e) => {
                      if (e.target.value) {
                        handlePrintDayLabels(e.target.value);
                        e.target.value = ""; // Reset value for reuse
                      }
                    }}
                  >
                    <option value="">-- Selecciona una fecha --</option>
                    {uniquePurchaseDates.map(dStr => {
                      const count = filteredPurchases.filter(p => new Date(p.createdAt).toLocaleDateString() === dStr).length;
                      const text = `${dStr} (${count} ${count === 1 ? 'compra registrada' : 'compras registradas'})`;
                      return (
                        <option key={dStr} value={dStr}>
                          {text}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <button 
                  onClick={handlePrintAllFilteredLabels} 
                  className="bg-accent text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider hover:opacity-90 active:scale-95 transition-all shadow-md flex items-center gap-1.5"
                  title="Cargar etiquetas de todas las compras mostradas abajo en lote"
                >
                  <TagIcon className="w-4 h-4 text-white" />
                  Imprimir todo lo filtrado
                </button>
              </div>
            </div>
          )}

          {/* Panel de Envío a Bodega desde el Historial */}
          {hasWarehouseSendAccess && eligibleHistoryPurchases.length > 0 && (
            <div className="bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-950/30 dark:to-purple-950/20 p-4 rounded-xl border border-indigo-200/70 dark:border-indigo-800/40 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="bg-indigo-100 dark:bg-indigo-900/50 p-2.5 rounded-xl flex-shrink-0">
                  <SwapIcon className="w-5 h-5 text-indigo-600 dark:text-indigo-300" />
                </div>
                <div>
                  <h4 className="font-bold text-sm text-gray-800 dark:text-gray-200 uppercase tracking-wide">Enviar Compras a Bodega</h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Marca productos en la tabla de abajo y envía todo junto, o elige un día completo (máx. 25 compras por envío).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Enviar compras de un día a bodega"
                  className="bg-white dark:bg-gray-800 border border-indigo-200 dark:border-indigo-700 rounded-xl p-2.5 text-xs font-bold outline-none focus:ring-2 focus:ring-accent min-w-[190px] shadow-sm cursor-pointer"
                  onChange={e => {
                    if (e.target.value) {
                      openWarehouseForDay(e.target.value);
                      e.target.value = '';
                    }
                  }}
                >
                  <option value="">-- Enviar un día a bodega --</option>
                  {uniquePurchaseDates.map(dStr => {
                    const count = eligibleHistoryPurchases.filter(p => new Date(p.createdAt).toLocaleDateString() === dStr).length;
                    if (!count) return null;
                    return (
                      <option key={dStr} value={dStr}>
                        {dStr} ({count} {count === 1 ? 'compra' : 'compras'})
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => selectedHistoryPurchases.length > 0 ? setSelectedHistoryIds(new Set()) : selectVisibleForWarehouse()}
                  className="bg-indigo-600 text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-indigo-700 active:scale-95 transition-all shadow-md"
                >
                  {selectedHistoryPurchases.length > 0 ? 'Limpiar selección' : `Seleccionar visibles (${Math.min(eligibleHistoryPurchases.length, 25)})`}
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border dark:border-gray-700">
              <table className="w-full text-left border-collapse">
                  <thead className="bg-gray-50 dark:bg-gray-800 border-b dark:border-gray-700">
                      <tr>
                          {hasWarehouseSendAccess && (
                            <th className="p-3 w-10 text-center">
                              <input
                                type="checkbox"
                                aria-label="Seleccionar compras visibles para bodega"
                                checked={eligibleHistoryPurchases.length > 0 && selectedHistoryPurchases.length > 0 && eligibleHistoryPurchases.slice(0, 25).every(p => selectedHistoryIds.has(p.id))}
                                onChange={selectVisibleForWarehouse}
                                className="h-4 w-4 rounded text-accent cursor-pointer"
                              />
                            </th>
                          )}
                          <th className="p-3 text-[10px] font-black uppercase text-gray-400">Imagen</th>
                          <SortHeader k="createdAt" label="Fecha" />
                          <SortHeader k="productName" label="Producto" />
                          <SortHeader k="supplier" label="Proveedor" />
                          <SortHeader k="storeId" label="Tienda" />
                          <SortHeader k="quantity" label="Cant." />
                          <SortHeader k="totalCost" label="Costo Total" />
                          <th className="p-3 text-center w-28">Acciones</th>
                      </tr>
                  </thead>
                  <tbody className="divide-y dark:divide-gray-800">
                      {filteredPurchases.map(p => {
                          const product = searchSource.find(inv => inv.id === p.productId) || inventory.find(inv => inv.id === p.productId);
                          const eligible = canSendPurchaseToWarehouse(p);
                          const isSelected = selectedHistoryIds.has(p.id);
                          const warehouseSentUnits = getWarehouseSentUnits(p);
                          const isDispatched = warehouseSentUnits > 0;
                          const isFullyInWarehouse = isDispatched && warehouseSentUnits >= p.quantity;
                          const storeRemainingUnits = Math.max(0, p.quantity - warehouseSentUnits);
                          return (
                          <tr key={p.id} className={`hover:bg-gray-50 dark:hover:bg-gray-800 group ${isSelected ? 'bg-indigo-50/60 dark:bg-indigo-950/20' : ''}`}>
                              {hasWarehouseSendAccess && (
                                <td className="p-3 text-center">
                                  {eligible ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`Seleccionar compra ${p.productName} para bodega`}
                                      checked={isSelected}
                                      onChange={() => toggleHistorySelection(p.id)}
                                      className="h-4 w-4 rounded text-accent cursor-pointer"
                                    />
                                  ) : isDispatched ? (
                                    <span
                                      title={isFullyInWarehouse ? 'Enviada a bodega (no a tienda)' : `${warehouseSentUnits} de ${p.quantity} unidades enviadas a bodega`}
                                      className="text-emerald-600 font-black text-xs"
                                    >
                                      ✓
                                    </span>
                                  ) : null}
                                </td>
                              )}
                              <td className="p-3">
                                  <div 
                                      className="relative w-12 h-12 rounded-lg bg-gray-100 dark:bg-gray-900 border dark:border-gray-700 overflow-hidden cursor-zoom-in"
                                      onClick={() => product?.imageUrl && setPreviewImage(product.imageUrl)}
                                  >
                                      {product?.imageUrl ? (
                                          <img src={product.imageUrl} alt="" className="w-full h-full object-cover" />
                                      ) : (
                                          <PackageIcon className="w-6 h-6 mx-auto mt-3 text-gray-300" />
                                      )}
                                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/opacity-100 transition-opacity flex items-center justify-center">
                                          <SearchIcon className="w-4 h-4 text-white" />
                                      </div>
                                  </div>
                              </td>
                              <td className="p-3 text-xs text-gray-500">{new Date(p.createdAt).toLocaleDateString()}</td>
                              <td className="p-3">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="font-black text-sm uppercase">{p.productName}</p>
                                    {isFullyInWarehouse ? (
                                      <span
                                        title={`Las ${p.quantity} unidades fueron enviadas a Bodega (no quedaron en Tienda)`}
                                        className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700 text-[10px] font-black uppercase"
                                      >
                                        Enviado a Bodega
                                      </span>
                                    ) : isDispatched ? (
                                      <span
                                        title={`${warehouseSentUnits} unidades fueron enviadas a Bodega y ${storeRemainingUnits} quedaron en Tienda`}
                                        className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 border border-amber-200 dark:border-amber-700 text-[10px] font-black uppercase"
                                      >
                                        {warehouseSentUnits} Bodega · {storeRemainingUnits} Tienda
                                      </span>
                                    ) : (
                                      <span
                                        title="Unidades ingresadas a Tienda"
                                        className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 text-[10px] font-bold uppercase"
                                      >
                                        En Tienda
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1 mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                      <button 
                                          onClick={() => product && setEditingProductImage(product)} 
                                          className="text-[9px] px-1.5 py-0.5 bg-accent/10 text-accent rounded flex items-center gap-1 font-bold"
                                      >
                                          <CameraIcon className="w-2.5 h-2.5" /> Editar Foto Global
                                      </button>
                                  </div>
                              </td>
                              <td className="p-3 text-xs text-gray-500 font-bold uppercase">{p.supplier || 'N/A'}</td>
                              <td className="p-3"><span className="px-2 py-1 bg-accent/10 text-accent rounded text-[10px] font-black uppercase">{stores.find(s => s.id === p.storeId)?.name}</span></td>
                              <td className="p-3 text-center font-black">
                                <div>{p.quantity}</div>
                                {isFullyInWarehouse ? (
                                  <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300">A bodega</div>
                                ) : isDispatched ? (
                                  <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">{warehouseSentUnits} bod. · {storeRemainingUnits} tda.</div>
                                ) : null}
                              </td>
                              <td className="p-3 text-right font-black text-accent">{formatCOP(p.totalCost)}</td>
                              <td className="p-3 text-center">
                                  <div className="flex justify-center items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all">
                                      {eligible && (
                                        <button
                                          type="button"
                                          onClick={() => setWarehouseModal({ storeId: p.storeId, purchases: [p], initialSelectedIds: [p.id] })}
                                          className="p-1.5 text-indigo-500 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 rounded-lg transition-colors"
                                          title="Enviar esta compra a bodega"
                                        >
                                          <SwapIcon className="w-4 h-4" />
                                        </button>
                                      )}
                                      <button 
                                          onClick={() => handlePrintDayLabels(p.createdAt)} 
                                          className="p-1.5 text-gray-400 hover:text-indigo-500 transition-colors" 
                                          title={`Imprimir todas las etiquetas compradas el mismo día (${new Date(p.createdAt).toLocaleDateString()})`}
                                      >
                                          <PrintIcon className="w-4 h-4 text-indigo-550 dark:text-indigo-400" />
                                      </button>
                                      <button onClick={() => { setLabelPurchase(p); setLabelQuantity(p.quantity); }} className="p-1.5 text-gray-400 hover:text-blue-500" title="Generar Etiquetas de esta compra sola"><TagIcon className="w-4 h-4"/></button>
                                      <button onClick={() => setEditingPurchase(p)} className="p-1.5 text-gray-400 hover:text-accent"><EditIcon className="w-4 h-4"/></button>
                                      <button onClick={() => onDeletePurchase(p.id)} className="p-1.5 text-gray-400 hover:text-red-500"><TrashIcon className="w-4 h-4"/></button>
                                  </div>
                              </td>
                          </tr>
                      )})}
                  </tbody>
                  {filteredPurchases.length > 0 && (
                    <tfoot className="bg-gray-50/80 dark:bg-gray-800/80 font-black border-t-2 border-gray-200 dark:border-gray-700">
                        <tr>
                            <td className="p-4" colSpan={hasWarehouseSendAccess ? 3 : 2}></td>
                            <td className="p-4 text-xs uppercase text-gray-500 tracking-widest">TOTAL FILTRADO</td>
                            <td className="p-4" colSpan={2}></td>
                            <td className="p-4 text-center text-lg">{totalHistoryQuantity}</td>
                            <td className="p-4 text-right text-lg text-accent">{formatCOP(totalHistoryCost)}</td>
                            <td></td>
                        </tr>
                    </tfoot>
                  )}
              </table>
              {filteredPurchases.length === 0 && (
                <div className="p-10 text-center text-gray-400">
                    No se encontraron compras en el rango seleccionado.
                </div>
              )}
          </div>
      </div>

      {/* BARRA FLOTANTE DE ENVÍO MASIVO A BODEGA */}
      {selectedByStore.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[100] bg-white dark:bg-slate-900 border-2 border-indigo-600 rounded-2xl sm:rounded-full px-5 py-3 shadow-2xl flex flex-wrap items-center justify-center gap-3 max-w-[95vw]">
          <div className="flex items-center gap-2">
            <span className="bg-indigo-600 text-white font-black rounded-full h-7 w-7 flex items-center justify-center text-xs shadow-md">
              {selectedHistoryPurchases.length}
            </span>
            <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
              {selectedHistoryPurchases.length === 1 ? 'compra seleccionada' : 'compras seleccionadas'} ({selectedHistoryPurchases.reduce((s, p) => s + p.quantity, 0)} uds)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedByStore.map(group => (
              <button
                key={group.storeId}
                type="button"
                onClick={() => setWarehouseModal({
                  storeId: group.storeId,
                  purchases: group.purchases,
                  initialSelectedIds: group.purchases.slice(0, 25).map(p => p.id),
                })}
                className="bg-indigo-600 text-white font-black py-2 px-4 rounded-full hover:bg-indigo-700 transition-all flex items-center gap-2 shadow-lg text-xs uppercase"
              >
                <SwapIcon className="w-4 h-4" />
                Enviar todo a bodega{selectedByStore.length > 1 ? ` · ${group.store!.name} (${group.purchases.length})` : ''}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedHistoryIds(new Set())}
              className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 font-bold text-xs uppercase px-2"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {editingPurchase && (
        <EditPurchaseModal
            purchase={editingPurchase}
            product={inventory.find(prod => prod.id === editingPurchase.productId)!}
            isOpen={!!editingPurchase}
            onClose={() => setEditingPurchase(null)}
            onUpdatePurchase={onUpdatePurchase}
        />
      )}

      {editingProductImage && (
        <EditProductImageModal 
            isOpen={!!editingProductImage}
            onClose={() => setEditingProductImage(null)}
            product={editingProductImage}
            onUpdateProduct={onUpdateProduct}
        />
      )}

      {labelPurchase && (
        <LabelPrintModal 
            isOpen={!!labelPurchase}
            onClose={() => setLabelPurchase(null)}
            selectedProducts={[inventory.find(p => p.id === labelPurchase.productId)!]}
            store={stores.find(s => s.id === labelPurchase.storeId)!}
            initialQuantities={{ [labelPurchase.productId]: labelPurchase.quantity }}
        />
      )}

      {bulkLabelsData && (
        <LabelPrintModal 
            isOpen={!!bulkLabelsData}
            onClose={() => setBulkLabelsData(null)}
            selectedProducts={bulkLabelsData.products}
            store={stores.find(s => s.id === bulkLabelsData.storeId) || stores[0]}
            initialQuantities={bulkLabelsData.quantities}
        />
      )}

      {previewImage && (
        <div className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 animate-fade-in" onClick={() => setPreviewImage(null)}>
            <div className="relative max-w-4xl w-full aspect-square bg-white rounded-2xl overflow-hidden border-4 border-accent shadow-2xl">
                <img src={previewImage} alt="Zoom" className="w-full h-full object-contain" />
                <button className="absolute top-4 right-4 bg-black/50 text-white p-3 rounded-full hover:bg-accent transition-colors"><CrossIcon className="w-6 h-6" /></button>
            </div>
        </div>
      )}

      {successMessage && (
        <div className="fixed bottom-5 right-5 bg-green-600 text-white py-4 px-8 rounded-2xl shadow-2xl flex items-center animate-fade-in-out z-[100]">
          <CheckIcon className="w-6 h-6 mr-3" />
          <span className="font-black uppercase tracking-widest">{successMessage}</span>
        </div>
      )}
    </div>
  );
};

export default PurchasesView;
