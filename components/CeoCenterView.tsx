import { useViewFilter } from '../services/viewFilters';
import { analyticsScope, selectAnalyticsRows } from '../services/analyticsScope';
import { useAsyncScope } from '../services/useAsyncScope';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Sale, Layaway, Product, Purchase, Expense, Store, Seller, CeoDailyNote, View, Category
} from '../types';
import { 
  getCeoCenterChatResponse, generateProactiveCeoInsights 
} from '../services/geminiService';
import { 
  SparklesIcon, ChartPieIcon, AlertTriangleIcon, CheckIcon, TrashIcon,
  PlusIcon, ChevronDownIcon, SearchIcon, ClipboardListIcon, TagIcon,
  UsersIcon, BuildingStorefrontIcon, DollarIcon, SwapIcon
} from './Icons';
import { formatCOP } from '../constants';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';

type DataStatus = 'loading' | 'ready' | 'error';

const inventoryReference = (product: Product) => {
  const sku = product.sku?.trim().toLowerCase();
  if (sku && sku !== 'n/a') return `sku:${sku}`;
  const name = product.name?.trim().toLowerCase();
  return name ? `name:${name}` : '';
};

const DataNotice = ({ message }: { message: string }) => (
  <p role="status" className="p-4 rounded-xl bg-slate-100 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">{message}</p>
);

interface CeoCenterViewProps {
  companyId: string;
  selectedStoreId: string;
  onSelectStore: (storeId: string) => void;
  sales: Sale[];
  salesStatusByStore?: Readonly<Record<string, DataStatus>>;
  layaways: Layaway[];
  inventory: Product[];
  inventoryStatus?: DataStatus;
  purchases: Purchase[];
  expenses: Expense[];
  stores: Store[];
  sellers: Seller[];
  ceoNotes: CeoDailyNote[];
  currentUser: Seller;
  onAddCeoNote: (data: Omit<CeoDailyNote, 'id' | 'createdAt'>) => Promise<void>;
  onNavigate: (view: View) => void;
  categories?: Category[];
}

type SubTab = 'consolidated' | 'product_performance' | 'slow' | 'store_info' | 'ai';

export const CeoCenterView: React.FC<CeoCenterViewProps> = ({
  companyId, selectedStoreId, onSelectStore,
  sales: rawSales,
  salesStatusByStore,
  layaways: rawLayaways,
  inventory: rawInventory,
  inventoryStatus = 'ready',
  purchases: rawPurchases,
  expenses: rawExpenses,
  stores: rawStores,
  sellers: rawSellers,
  ceoNotes: rawCeoNotes,
  currentUser,
  onAddCeoNote,
  onNavigate,
  categories = []
}) => {
  const scope = useMemo(() => analyticsScope(companyId, rawStores), [companyId, rawStores]);
  const stores = useMemo(() => rawStores.filter(store => scope.storeIds.has(store.id)), [rawStores, scope]);
  const sales = useMemo(() => selectAnalyticsRows<Sale>('sales', rawSales, scope), [rawSales, scope]);
  const layaways = useMemo(() => selectAnalyticsRows<Layaway>('layaways', rawLayaways, scope), [rawLayaways, scope]);
  const inventory = useMemo(() => selectAnalyticsRows<Product>('inventory', rawInventory, scope), [rawInventory, scope]);
  const purchases = useMemo(() => selectAnalyticsRows<Purchase>('purchases', rawPurchases, scope), [rawPurchases, scope]);
  const expenses = useMemo(() => selectAnalyticsRows<Expense>('expenses', rawExpenses, scope), [rawExpenses, scope]);
  const sellers = useMemo(() => selectAnalyticsRows<Seller>('sellers', rawSellers, scope), [rawSellers, scope]);
  const ceoNotes = useMemo(() => selectAnalyticsRows<CeoDailyNote>('daily_notes', rawCeoNotes, scope), [rawCeoNotes, scope]);

  const [activeTab, setActiveTab] = useState<SubTab>('consolidated');

  const [timeRange, setTimeRange] = useState<'today' | 'week' | 'month' | 'year'>('month');
  
  // Product Performance state
  const [productPerfFilter, setProductPerfFilter] = useState<'all' | 'trends' | 'restock' | 'stagnant' | 'negative'>('all');
  const [productPerfSearch, setProductPerfSearch] = useViewFilter('CeoCenterView:productPerfSearch', '');
  const [compareSku, setCompareSku] = useState<string>('');
  const [compareProductName, setCompareProductName] = useState<string>('');

  // Street IA Chat state
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'model'; content: string }[]>([]);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [proactiveInsights, setProactiveInsights] = useState<string>('');
  const [isInsightsLoading, setIsInsightsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Exclude training stores
  const nonTrainingStores = useMemo(() => stores.filter(s => !s.name.toLowerCase().includes('training')), [stores]);
  const nonTrainingStoreIds = useMemo(() => nonTrainingStores.map(s => s.id), [nonTrainingStores]);

  const targetStoreIds = selectedStoreId === 'all' ? nonTrainingStoreIds : nonTrainingStoreIds.filter(id => id === selectedStoreId);
  const salesStatusFor = (storeId: string): DataStatus => salesStatusByStore
    ? salesStatusByStore[storeId] ?? 'loading'
    : 'ready';
  const salesMessage = !targetStoreIds.length ? 'Selecciona una sede operativa para consultar sus ventas.' : targetStoreIds.some(id => salesStatusFor(id) === 'error')
    ? 'No se pudieron cargar las ventas de todas las sedes seleccionadas.'
    : targetStoreIds.some(id => salesStatusFor(id) !== 'ready') ? 'Cargando ventas de las sedes seleccionadas…' : '';
  const inventoryMessage = inventoryStatus === 'error' ? 'No se pudo cargar el inventario de todas las sedes autorizadas.'
    : inventoryStatus === 'loading' ? 'Cargando inventario de las sedes autorizadas…' : '';
  const inventoryAnalysisMessage = salesMessage || inventoryMessage;

  const aiScopeKey = JSON.stringify([companyId, currentUser.id, selectedStoreId, timeRange, inventoryAnalysisMessage]);
  const beginChat = useAsyncScope(aiScopeKey);
  const beginInsights = useAsyncScope(aiScopeKey);
  useEffect(() => {
    setChatMessages([]); setChatInput(''); setProactiveInsights('');
    setIsAiLoading(false); setIsInsightsLoading(false);
  }, [aiScopeKey]);

  // Filter helper based on date range
  const isWithinTimeRange = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    if (timeRange === 'today') {
      return date >= startOfToday;
    } else if (timeRange === 'week') {
      const startOfWeek = new Date(startOfToday.getTime() - 7 * 24 * 60 * 60 * 1000);
      return date >= startOfWeek;
    } else if (timeRange === 'month') {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      return date >= startOfMonth;
    } else {
      const startOfYear = new Date(now.getFullYear(), 0, 1);
      return date >= startOfYear;
    }
  };

  // Filter metrics (Excluding Training Store)
  const filteredSales = useMemo(() => {
    return sales.filter(s => {
      const matchesStore = selectedStoreId === 'all' ? nonTrainingStoreIds.includes(s.storeId) : s.storeId === selectedStoreId;
      const matchesTime = isWithinTimeRange(s.createdAt);
      return matchesStore && matchesTime;
    });
  }, [sales, selectedStoreId, timeRange, nonTrainingStoreIds]);

  const filteredPurchases = useMemo(() => {
    return purchases.filter(p => {
      const matchesStore = selectedStoreId === 'all' ? nonTrainingStoreIds.includes(p.storeId) : p.storeId === selectedStoreId;
      const matchesTime = isWithinTimeRange(p.createdAt);
      return matchesStore && matchesTime;
    });
  }, [purchases, selectedStoreId, timeRange, nonTrainingStoreIds]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter(e => {
      const matchesStore = selectedStoreId === 'all' ? nonTrainingStoreIds.includes(e.storeId) : e.storeId === selectedStoreId;
      const matchesTime = isWithinTimeRange(e.date);
      return matchesStore && matchesTime;
    });
  }, [expenses, selectedStoreId, timeRange, nonTrainingStoreIds]);

  const filteredLayaways = useMemo(() => {
    return layaways.filter(l => {
      const matchesStore = selectedStoreId === 'all' ? nonTrainingStoreIds.includes(l.storeId) : l.storeId === selectedStoreId;
      return matchesStore;
    });
  }, [layaways, selectedStoreId, nonTrainingStoreIds]);

  const filteredCeoNotes = useMemo(() => {
    return ceoNotes.filter(n => {
      const matchesStore = selectedStoreId === 'all' ? nonTrainingStoreIds.includes(n.tienda) : n.tienda === selectedStoreId;
      const matchesTime = isWithinTimeRange(n.createdAt);
      return matchesStore && matchesTime;
    }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [ceoNotes, selectedStoreId, timeRange, nonTrainingStoreIds]);

  // Consolidated KPIs
  const totalSalesAmount = useMemo(() => {
    return filteredSales.reduce((sum, s) => sum + s.totalAmount, 0);
  }, [filteredSales]);

  const totalCOGS = useMemo(() => {
    return filteredSales.reduce((sum, s) => {
      return sum + s.items.reduce((iSum, item) => iSum + ((item.cost || 0) * (item.quantity || 0)), 0);
    }, 0);
  }, [filteredSales]);

  const totalPurchasesAmount = useMemo(() => {
    return filteredPurchases.reduce((sum, p) => sum + p.totalCost, 0);
  }, [filteredPurchases]);

  const totalExpensesAmount = useMemo(() => {
    return filteredExpenses.reduce((sum, e) => sum + e.amount, 0);
  }, [filteredExpenses]);

  const netProfit = totalSalesAmount - totalCOGS - totalExpensesAmount;

  // Executive comparison: current period vs equivalent previous period
  const executiveComparison = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let currentStart: Date;
    let previousStart: Date;
    let previousEnd: Date;

    if (timeRange === 'today') {
      currentStart = todayStart;
      previousStart = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);
      previousEnd = todayStart;
    } else if (timeRange === 'week') {
      currentStart = new Date(todayStart.getTime() - 7 * 24 * 60 * 60 * 1000);
      previousStart = new Date(currentStart.getTime() - 7 * 24 * 60 * 60 * 1000);
      previousEnd = currentStart;
    } else if (timeRange === 'month') {
      currentStart = new Date(now.getFullYear(), now.getMonth(), 1);
      previousStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      // Compare against the same elapsed portion of the previous month.
      previousEnd = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate() + 1);
      const nextMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      if (previousEnd > nextMonthStart) previousEnd = nextMonthStart;
    } else {
      currentStart = new Date(now.getFullYear(), 0, 1);
      previousStart = new Date(now.getFullYear() - 1, 0, 1);
      previousEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1);
    }

    const targetStoreIds = selectedStoreId === 'all' ? nonTrainingStoreIds : [selectedStoreId];
    const previousSales = sales.filter(s => {
      const d = new Date(s.createdAt);
      return targetStoreIds.includes(s.storeId) && d >= previousStart && d < previousEnd;
    });

    const previousSalesAmount = previousSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const previousUnits = previousSales.reduce((sum, s) => sum + s.items.filter(item => item && !String(item.id || '').startsWith('voucher-')).reduce((n, item) => n + (item.quantity || 0), 0), 0);
    const currentUnits = filteredSales.reduce((sum, s) => sum + s.items.filter(item => item && !String(item.id || '').startsWith('voucher-')).reduce((n, item) => n + (item.quantity || 0), 0), 0);
    const currentTickets = filteredSales.length;
    const previousTickets = previousSales.length;
    const currentAverageTicket = currentTickets > 0 ? totalSalesAmount / currentTickets : 0;
    const previousAverageTicket = previousTickets > 0 ? previousSalesAmount / previousTickets : 0;
    const unitsPerTicket = currentTickets > 0 ? currentUnits / currentTickets : 0;
    const salesChangePct = previousSalesAmount > 0 ? ((totalSalesAmount - previousSalesAmount) / previousSalesAmount) * 100 : null;
    const ticketChangePct = previousAverageTicket > 0 ? ((currentAverageTicket - previousAverageTicket) / previousAverageTicket) * 100 : null;
    const grossProfit = totalSalesAmount - totalCOGS;
    const grossMarginPct = totalSalesAmount > 0 ? (grossProfit / totalSalesAmount) * 100 : 0;

    return { previousSalesAmount, previousUnits, currentUnits, currentTickets, previousTickets, currentAverageTicket, previousAverageTicket, unitsPerTicket, salesChangePct, ticketChangePct, grossProfit, grossMarginPct };
  }, [timeRange, selectedStoreId, nonTrainingStoreIds, sales, filteredSales, totalSalesAmount, totalCOGS]);

  // Seller performance: compare each seller against the equivalent previous period.
  const sellerPerformance = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let currentStart: Date;
    let previousStart: Date;
    let previousEnd: Date;
    if (timeRange === 'today') {
      currentStart = todayStart; previousStart = new Date(todayStart.getTime() - 86400000); previousEnd = todayStart;
    } else if (timeRange === 'week') {
      currentStart = new Date(todayStart.getTime() - 7 * 86400000); previousStart = new Date(currentStart.getTime() - 7 * 86400000); previousEnd = currentStart;
    } else if (timeRange === 'month') {
      currentStart = new Date(now.getFullYear(), now.getMonth(), 1); previousStart = new Date(now.getFullYear(), now.getMonth() - 1, 1); previousEnd = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate() + 1);
      const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1); if (previousEnd > currentMonthStart) previousEnd = currentMonthStart;
    } else {
      currentStart = new Date(now.getFullYear(), 0, 1); previousStart = new Date(now.getFullYear() - 1, 0, 1); previousEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1);
    }
    const targetStoreIds = selectedStoreId === 'all' ? nonTrainingStoreIds : [selectedStoreId];
    const scopedSellers = sellers.filter(s => targetStoreIds.includes(s.storeId) && !s.isDisabled);
    return scopedSellers.map(seller => {
      const current = sales.filter(s => targetStoreIds.includes(s.storeId) && s.seller === seller.name && new Date(s.createdAt) >= currentStart && new Date(s.createdAt) <= now);
      const previous = sales.filter(s => targetStoreIds.includes(s.storeId) && s.seller === seller.name && new Date(s.createdAt) >= previousStart && new Date(s.createdAt) < previousEnd);
      const salesAmount = current.reduce((sum, s) => sum + s.totalAmount, 0);
      const previousAmount = previous.reduce((sum, s) => sum + s.totalAmount, 0);
      const units = current.reduce((sum, s) => sum + s.items.filter(i => i && !String(i.id || '').startsWith('voucher-')).reduce((n, i) => n + (i.quantity || 0), 0), 0);
      const previousUnits = previous.reduce((sum, s) => sum + s.items.filter(i => i && !String(i.id || '').startsWith('voucher-')).reduce((n, i) => n + (i.quantity || 0), 0), 0);
      const tickets = current.length;
      const averageTicket = tickets ? salesAmount / tickets : 0;
      const changePct = previousAmount > 0 ? ((salesAmount - previousAmount) / previousAmount) * 100 : null;
      return { id: seller.id, name: seller.name, storeId: seller.storeId, storeName: stores.find(st => st.id === seller.storeId)?.name || 'Sede', salesAmount, previousAmount, units, previousUnits, tickets, averageTicket, changePct };
    }).filter(x => x.salesAmount > 0 || x.previousAmount > 0).sort((a,b) => b.salesAmount - a.salesAmount);
  }, [sales, sellers, stores, selectedStoreId, nonTrainingStoreIds, timeRange]);

  // Smart inventory engine: deterministic recommendations, never automatic movements.
  const smartInventoryRecommendations = useMemo(() => {
    if (inventoryAnalysisMessage) return [];
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
    const scopedStoreIds = selectedStoreId === 'all' ? nonTrainingStoreIds : [selectedStoreId];
    const scopedInventory = inventory.filter(p => nonTrainingStoreIds.includes(p.storeId) && !p.isDisabled);
    const soldByProduct = new Map<string, Map<string, number>>();
    sales.forEach(s => {
      if (!scopedStoreIds.includes(s.storeId) || new Date(s.createdAt) < cutoff) return;
      const storeSales = soldByProduct.get(s.storeId) ?? new Map<string, number>();
      s.items.forEach(i => { storeSales.set(i.id, (storeSales.get(i.id) || 0) + (i.quantity || 0)); });
      soldByProduct.set(s.storeId, storeSales);
    });
    const groups: Record<string, { name: string; rows: { product: Product; sold: number }[] }> = {};
    scopedInventory.forEach(p => {
      const key = inventoryReference(p);
      if (!key) return;
      if (!groups[key]) groups[key] = { name: p.name, rows: [] };
      groups[key].rows.push({ product: p, sold: soldByProduct.get(p.storeId)?.get(p.id) ?? 0 });
    });
    const recs: { id: string; type: 'buy'|'transfer'|'promote'; title: string; detail: string; impact: string }[] = [];
    Object.entries(groups).forEach(([key, group]) => {
      const rows = group.rows.filter(row => scopedStoreIds.includes(row.product.storeId));
      const totalStock = rows.reduce((n,r) => n + Math.max(0,r.product.stock),0);
      const totalSold = rows.reduce((n,r) => n + r.sold,0);
      if (rows.length > 1 && selectedStoreId === 'all') {
        const need = [...rows].sort((a,b) => (b.sold-b.product.stock)-(a.sold-a.product.stock))[0];
        const donor = [...rows].sort((a,b) => (b.product.stock-b.sold)-(a.product.stock-a.sold))[0];
        const transferableStock = donor.product.stock - Math.max(2, donor.sold);
        if (need.product.storeId !== donor.product.storeId && need.sold >= 3 && need.product.stock >= 0 && need.product.stock <= 2 && donor.product.stock >= 4 && transferableStock > 0) {
          const qty = Math.min(transferableStock, need.sold - need.product.stock);
          const from = stores.find(s=>s.id===donor.product.storeId)?.name || 'Sede origen'; const to = stores.find(s=>s.id===need.product.storeId)?.name || 'Sede destino';
          recs.push({ id:`transfer-${key}`, type:'transfer', title:`Trasladar ${group.name}`, detail:`${qty} und. sugeridas: ${from} → ${to}. En 30 días: ${to} vendió ${need.sold} y tiene ${need.product.stock}; ${from} tiene ${donor.product.stock}.`, impact:'Evita comprar antes de aprovechar inventario existente.' });
          return;
        }
      }
      if (totalSold >= 4 && totalStock <= Math.max(2, Math.ceil(totalSold * 0.35))) {
        const otherStoresWithStock = group.rows.filter(row => !scopedStoreIds.includes(row.product.storeId) && row.product.stock > 0);
        if (otherStoresWithStock.length > 0) {
          const otherStoreNames = stores.filter(store => otherStoresWithStock.some(row => row.product.storeId === store.id)).map(store => store.name);
          recs.push({ id: `review-${key}`, type: 'transfer', title: `Revisar existencias para ${group.name}`, detail: `Hay existencias en ${otherStoreNames.join(', ')}. Consulta la rotación de esas sedes en Todas las Sedes antes de decidir una compra o un traslado.`, impact: 'Verifica cuántas unidades puede ceder cada sede.' });
          return;
        }
        const qty = Math.max(3, Math.ceil(totalSold * 1.5 - totalStock));
        recs.push({ id:`buy-${key}`, type:'buy', title:`Reabastecer ${group.name}`, detail:`Vendió ${totalSold} und. en 30 días y quedan ${totalStock}. Compra sugerida: aprox. ${qty} und. Verifica bodega antes de comprar.`, impact:'Riesgo de perder ventas por agotamiento.' });
      } else if (totalStock >= 4 && totalSold === 0) {
        const capital = rows.reduce((n,r)=>n + Math.max(0,r.product.stock)*(r.product.cost||0),0);
        recs.push({ id:`promote-${key}`, type:'promote', title:`Mover ${group.name}`, detail:`${totalStock} und. sin ventas en 30 días. Capital estimado: ${formatCOP(capital)}.`, impact:'Revisar exhibición, contenido, precio o promoción antes de volver a comprar.' });
      }
    });
    const order = { transfer:0, buy:1, promote:2 };
    return recs.sort((a,b)=>order[a.type]-order[b.type]);
  }, [inventory, sales, stores, selectedStoreId, nonTrainingStoreIds, inventoryAnalysisMessage]);

  // Executive attention center: only issues that need a decision today
  const attentionItems = useMemo(() => {
    const alerts: { id: string; severity: 'critical' | 'warning' | 'opportunity'; title: string; detail: string; action: string }[] = [];
    if (inventoryAnalysisMessage) return alerts;
    const scopedInventory = inventory.filter(p => !p.isDisabled && (selectedStoreId === 'all' ? nonTrainingStoreIds.includes(p.storeId) : p.storeId === selectedStoreId));
    const negative = scopedInventory.filter(p => p.stock < 0);
    if (negative.length > 0) alerts.push({ id: 'negative-stock', severity: 'critical', title: `${negative.length} referencia(s) con stock negativo`, detail: 'Hay ventas o movimientos que dejaron existencias por debajo de cero.', action: 'Revisar inventario y kardex' });

    if (executiveComparison.salesChangePct !== null && executiveComparison.salesChangePct <= -15) {
      alerts.push({ id: 'sales-drop', severity: 'critical', title: `Ventas caen ${Math.abs(executiveComparison.salesChangePct).toFixed(1)}%`, detail: 'El periodo actual está por debajo del periodo anterior equivalente.', action: 'Revisar sedes y vendedores' });
    } else if (executiveComparison.salesChangePct !== null && executiveComparison.salesChangePct <= -5) {
      alerts.push({ id: 'sales-soft-drop', severity: 'warning', title: `Ventas bajan ${Math.abs(executiveComparison.salesChangePct).toFixed(1)}%`, detail: 'Hay una desaceleración comercial que conviene vigilar antes de que se profundice.', action: 'Revisar tendencia' });
    }

    const recentCutoff = new Date(); recentCutoff.setDate(recentCutoff.getDate() - 30);
    const recentQtyByProduct: Record<string, number> = {};
    sales.forEach(s => {
      if (new Date(s.createdAt) < recentCutoff) return;
      if (selectedStoreId !== 'all' && s.storeId !== selectedStoreId) return;
      if (selectedStoreId === 'all' && !nonTrainingStoreIds.includes(s.storeId)) return;
      s.items.forEach(item => { recentQtyByProduct[item.id] = (recentQtyByProduct[item.id] || 0) + (item.quantity || 0); });
    });
    const urgentStars = scopedInventory.filter(p => p.stock >= 0 && p.stock <= 3 && (recentQtyByProduct[p.id] || 0) >= 4).sort((a,b) => (recentQtyByProduct[b.id] || 0) - (recentQtyByProduct[a.id] || 0));
    if (urgentStars.length > 0) alerts.push({ id: 'star-low-stock', severity: 'warning', title: `${urgentStars.length} producto(s) de buena rotación cerca de agotarse`, detail: `${urgentStars.slice(0,3).map(p => p.name).join(', ')}${urgentStars.length > 3 ? '…' : ''}`, action: 'Reponer o trasladar stock' });

    const dead = scopedInventory.filter(p => p.stock > 0 && !sales.some(s => s.storeId === p.storeId && new Date(s.createdAt) >= recentCutoff && s.items.some(i => i.id === p.id)));
    const trappedCapital = dead.reduce((sum,p) => sum + (p.stock * (p.cost || 0)), 0);
    if (dead.length > 0) alerts.push({ id: 'dead-stock', severity: 'warning', title: `${dead.length} referencia(s) sin venta en 30 días`, detail: `Capital estimado inmovilizado: ${formatCOP(trappedCapital)}.`, action: 'Evaluar traslado, exhibición o promoción' });

    const transfer = smartInventoryRecommendations.find(item => item.id.startsWith('transfer-'));
    if (transfer) alerts.push({ id: 'transfer-opportunity', severity: 'opportunity', title: transfer.title, detail: transfer.detail, action: 'Evaluar traslado' });
    return alerts.slice(0, 6);
  }, [inventory, sales, selectedStoreId, nonTrainingStoreIds, executiveComparison.salesChangePct, inventoryAnalysisMessage, smartInventoryRecommendations]);

  // Store-wise performance
  const storePerformance = useMemo(() => {
    return nonTrainingStores.map(store => {
      const storeS = sales.filter(s => s.storeId === store.id && isWithinTimeRange(s.createdAt));
      const storeCOGS = storeS.reduce((sum, s) => {
        return sum + s.items.reduce((iSum, item) => iSum + ((item.cost || 0) * (item.quantity || 0)), 0);
      }, 0);
      const storeSalesAmt = storeS.reduce((sum, s) => sum + s.totalAmount, 0);
      const storeExpAmt = expenses.filter(e => e.storeId === store.id && isWithinTimeRange(e.date)).reduce((sum, e) => sum + e.amount, 0);
      
      return {
        id: store.id,
        name: store.name,
        sales: storeSalesAmt,
        expenses: storeExpAmt,
        profit: storeSalesAmt - storeCOGS - storeExpAmt,
        color: store.accentColor
      };
    });
  }, [nonTrainingStores, sales, expenses, timeRange]);

  // ALERTS (Stock / Inconsistencies for legacy/AI queries)
  const inventoryAlerts = useMemo(() => {
    const items = inventory.filter(p => selectedStoreId === 'all' ? nonTrainingStoreIds.includes(p.storeId) : p.storeId === selectedStoreId);
    
    const lowStock = items.filter(p => !p.isDisabled && p.stock <= 3 && p.stock >= 0);
    const negativeStock = items.filter(p => !p.isDisabled && p.stock < 0);
    const deadStock = items.filter(p => p.stock > 0 && !p.isDisabled).filter(p => {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const hasSales = sales.some(s => s.storeId === p.storeId && s.items.some(item => item.id === p.id) && new Date(s.createdAt) >= thirtyDaysAgo);
      return !hasSales;
    });

    return { lowStock, negativeStock, deadStock };
  }, [inventory, selectedStoreId, sales, nonTrainingStoreIds]);

  // PRODUCT STARS (for legacy/AI queries)
  const starProducts = useMemo(() => {
    const salesMap: Record<string, { product: Product; qty: number; totalRev: number; stores: Record<string, number> }> = {};
    
    filteredSales.forEach(sale => {
      sale.items.forEach(item => {
        if (!salesMap[item.id]) {
          const orig = inventory.find(p => p.id === item.id) || item;
          salesMap[item.id] = {
            product: orig as Product,
            qty: 0,
            totalRev: 0,
            stores: {}
          };
        }
        salesMap[item.id].qty += item.quantity;
        salesMap[item.id].totalRev += (item.price * item.quantity);
        salesMap[item.id].stores[sale.storeId] = (salesMap[item.id].stores[sale.storeId] || 0) + item.quantity;
      });
    });

    return Object.values(salesMap)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10);
  }, [filteredSales, inventory]);

  // GROUPED PRODUCT PERFORMANCE & CROSS-STORE COMPARISON
  const groupedProductPerformance = useMemo(() => {
    const map: Record<string, { 
      sku: string; 
      name: string; 
      categoryName: string;
      totalStock: number; 
      price: number; 
      cost: number;
      qtySold: number; 
      revenue: number;
      storesBreakdown: Record<string, { stock: number; qtySold: number }>
    }> = {};

    inventory.forEach(p => {
      const store = stores.find(s => s.id === p.storeId);
      if (!store || store.name.toLowerCase().includes('training')) return;

      const cleanSku = (p.sku || '').trim();
      const cleanName = (p.name || '').trim();
      if (!cleanSku && !cleanName) return;

      // Find if we already have a map key matching this product by SKU or Name across any store
      let key = Object.keys(map).find(k => {
        const item = map[k];
        const sameSku = cleanSku !== '' && item.sku && item.sku !== 'N/A' && item.sku.trim().toLowerCase() === cleanSku.toLowerCase();
        const sameName = cleanName !== '' && item.name.trim().toLowerCase() === cleanName.toLowerCase();
        return sameSku || sameName;
      });

      if (!key) {
        key = cleanSku || cleanName;
        const cat = categories.find(c => c.id === p.categoryId);
        map[key] = {
          sku: cleanSku || 'N/A',
          name: cleanName,
          categoryName: cat ? cat.name : 'Sin categoría',
          totalStock: 0,
          price: p.price,
          cost: p.cost,
          qtySold: 0,
          revenue: 0,
          storesBreakdown: {}
        };
      } else {
        // If existing item didn't have a valid SKU but this one does, update SKU
        if ((!map[key].sku || map[key].sku === 'N/A') && cleanSku) {
          map[key].sku = cleanSku;
        }
      }

      map[key].totalStock += p.stock;

      if (!map[key].storesBreakdown[p.storeId]) {
        map[key].storesBreakdown[p.storeId] = { stock: 0, qtySold: 0 };
      }
      map[key].storesBreakdown[p.storeId].stock += p.stock;
    });

    filteredSales.forEach(sale => {
      const store = stores.find(s => s.id === sale.storeId);
      if (!store || store.name.toLowerCase().includes('training')) return;

      sale.items.forEach(item => {
        if (!item || String(item.id || '').startsWith('voucher-')) return;
        const origProd = inventory.find(p => p.id === item.id);
        const itemSku = (origProd?.sku || item.sku || '').trim();
        const itemName = (origProd?.name || item.name || '').trim();

        let key = Object.keys(map).find(k => {
          const entry = map[k];
          const sameSku = itemSku !== '' && entry.sku && entry.sku !== 'N/A' && entry.sku.trim().toLowerCase() === itemSku.toLowerCase();
          const sameName = itemName !== '' && entry.name.trim().toLowerCase() === itemName.toLowerCase();
          return sameSku || sameName;
        });

        if (key && map[key]) {
          map[key].qtySold += item.quantity;
          map[key].revenue += item.price * item.quantity;
          if (!map[key].storesBreakdown[sale.storeId]) {
            map[key].storesBreakdown[sale.storeId] = { stock: 0, qtySold: 0 };
          }
          map[key].storesBreakdown[sale.storeId].qtySold += item.quantity;
        } else if (itemSku || itemName) {
          key = itemSku || itemName;
          const matchedProd = inventory.find(p => (itemSku && p.sku === itemSku) || (itemName && p.name.toLowerCase() === itemName.toLowerCase()));
          const cat = matchedProd ? categories.find(c => c.id === matchedProd.categoryId) : null;
          map[key] = {
            sku: itemSku || 'N/A',
            name: itemName || 'Producto Desconocido',
            categoryName: cat ? cat.name : 'Otros',
            totalStock: 0,
            price: item.price,
            cost: item.cost || 0,
            qtySold: item.quantity,
            revenue: item.price * item.quantity,
            storesBreakdown: {
              [sale.storeId]: { stock: 0, qtySold: item.quantity }
            }
          };
        }
      });
    });

    return Object.values(map);
  }, [inventory, filteredSales, stores, categories]);

  const filteredGroupedPerformance = useMemo(() => {
    let list = groupedProductPerformance;

    // Sede filter
    if (selectedStoreId !== 'all') {
      list = list.filter(item => {
        const b = item.storesBreakdown[selectedStoreId];
        return b && (b.stock !== 0 || b.qtySold > 0);
      });
    }

    // Search filter
    if (productPerfSearch.trim()) {
      const q = productPerfSearch.toLowerCase().trim();
      list = list.filter(item => (item.name || '').toLowerCase().includes(q) || (item.sku || '').toLowerCase().includes(q));
    }

    // Performance filter
    if (productPerfFilter === 'trends') {
      list = list.filter(item => item.qtySold > 0).sort((a, b) => b.qtySold - a.qtySold);
    } else if (productPerfFilter === 'restock') {
      list = list.filter(item => {
        const stock = selectedStoreId === 'all' ? item.totalStock : (item.storesBreakdown[selectedStoreId]?.stock || 0);
        const sold = selectedStoreId === 'all' ? item.qtySold : (item.storesBreakdown[selectedStoreId]?.qtySold || 0);
        return stock <= 3 && sold > 0;
      });
    } else if (productPerfFilter === 'stagnant') {
      list = list.filter(item => {
        const stock = selectedStoreId === 'all' ? item.totalStock : (item.storesBreakdown[selectedStoreId]?.stock || 0);
        const sold = selectedStoreId === 'all' ? item.qtySold : (item.storesBreakdown[selectedStoreId]?.qtySold || 0);
        return stock > 5 && sold === 0;
      });
    } else if (productPerfFilter === 'negative') {
      list = list.filter(item => {
        const stock = selectedStoreId === 'all' ? item.totalStock : (item.storesBreakdown[selectedStoreId]?.stock || 0);
        return stock < 0;
      });
    } else {
      list = [...list].sort((a, b) => b.qtySold - a.qtySold);
    }

    return list;
  }, [groupedProductPerformance, selectedStoreId, productPerfSearch, productPerfFilter]);

  const siblingComparisonData = useMemo(() => {
    if (!compareSku && !compareProductName) return null;
    
    return nonTrainingStores.map(store => {
      const storeProd = inventory.find(p => p.storeId === store.id && (p.sku === compareSku || p.name === compareProductName));
      
      const prodSales = sales.filter(s => s.storeId === store.id && isWithinTimeRange(s.createdAt));
      let qtySold = 0;
      let rev = 0;

      if (storeProd) {
        prodSales.forEach(sale => {
          const item = sale.items.find(i => i.id === storeProd.id);
          if (item) {
            qtySold += item.quantity;
            rev += item.price * item.quantity;
          }
        });
      }

      return {
        storeId: store.id,
        storeName: store.name,
        color: store.accentColor,
        exists: !!storeProd,
        stock: storeProd ? storeProd.stock : 0,
        price: storeProd ? storeProd.price : 0,
        qtySold,
        rev,
        sku: storeProd ? storeProd.sku : 'N/A'
      };
    });
  }, [compareSku, compareProductName, inventory, sales, nonTrainingStores, timeRange]);

  const selectedProductPerf = useMemo(() => {
    if (!compareSku && !compareProductName) return null;

    const targetStoreIds = selectedStoreId === 'all' ? nonTrainingStoreIds : [selectedStoreId];

    const productSalesAllTime = sales.filter(sale => {
      return targetStoreIds.includes(sale.storeId) && sale.items.some(item => {
        const origProd = inventory.find(p => p.id === item.id);
        return origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
      });
    });

    let totalUnitsSold = 0;
    let totalRevenue = 0;
    let totalProfit = 0;
    let lastSaleDate: string | null = null;

    productSalesAllTime.forEach(sale => {
      sale.items.forEach(item => {
        const origProd = inventory.find(p => p.id === item.id);
        const matches = origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
        if (matches) {
          totalUnitsSold += item.quantity;
          totalRevenue += item.price * item.quantity;
          totalProfit += (item.price - (item.cost || 0)) * item.quantity;
          
          if (!lastSaleDate || new Date(sale.createdAt) > new Date(lastSaleDate)) {
            lastSaleDate = sale.createdAt;
          }
        }
      });
    });

    const productPurchases = purchases.filter(p => {
      const origProd = inventory.find(inv => inv.id === p.productId);
      const matches = origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : false;
      return matches && targetStoreIds.includes(p.storeId);
    });

    let lastPurchaseDate: string | null = null;
    productPurchases.forEach(p => {
      if (!lastPurchaseDate || new Date(p.createdAt) > new Date(lastPurchaseDate)) {
        lastPurchaseDate = p.createdAt;
      }
    });

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentUnitsSold = productSalesAllTime
      .filter(sale => new Date(sale.createdAt) >= thirtyDaysAgo)
      .reduce((acc, sale) => {
        const matchingItems = sale.items.filter(item => {
          const origProd = inventory.find(p => p.id === item.id);
          return origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
        });
        return acc + matchingItems.reduce((sum, item) => sum + item.quantity, 0);
      }, 0);

    const monthlyData: { month: string; units: number; revenue: number; [storeId: string]: any }[] = [];
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const month = d.getMonth();
      const year = d.getFullYear();
      const monthLabel = `${monthNames[month]} ${year.toString().slice(-2)}`;
      
      const monthSales = productSalesAllTime.filter(sale => {
        const saleDate = new Date(sale.createdAt);
        return saleDate.getMonth() === month && saleDate.getFullYear() === year;
      });
      
      const units = monthSales.reduce((acc, sale) => {
        const matchingItems = sale.items.filter(item => {
          const origProd = inventory.find(p => p.id === item.id);
          return origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
        });
        return acc + matchingItems.reduce((sum, item) => sum + item.quantity, 0);
      }, 0);

      const revenue = monthSales.reduce((acc, sale) => {
        const matchingItems = sale.items.filter(item => {
          const origProd = inventory.find(p => p.id === item.id);
          return origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
        });
        return acc + matchingItems.reduce((sum, item) => sum + (item.quantity * item.price), 0);
      }, 0);
      
      // Calculate breakdown per store
      const storeBreakdown: Record<string, number> = {};
      nonTrainingStores.forEach(store => {
        const storeMonthSales = monthSales.filter(sale => sale.storeId === store.id);
        const storeUnits = storeMonthSales.reduce((acc, sale) => {
          const matchingItems = sale.items.filter(item => {
            const origProd = inventory.find(p => p.id === item.id);
            return origProd ? (origProd.sku === compareSku || origProd.name === compareProductName) : (item.id === compareSku || item.name === compareProductName);
          });
          return acc + matchingItems.reduce((sum, item) => sum + item.quantity, 0);
        }, 0);
        storeBreakdown[store.id] = storeUnits;
      });
      
      monthlyData.push({ month: monthLabel, units, revenue, ...storeBreakdown });
    }

    const margin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;

    const aggregateStock = inventory
      .filter(p => targetStoreIds.includes(p.storeId) && (p.sku === compareSku || p.name === compareProductName))
      .reduce((sum, p) => sum + p.stock, 0);
    const reference = inventory.find(product => !product.isDisabled && targetStoreIds.includes(product.storeId) &&
      (compareSku && compareSku !== 'N/A' ? product.sku?.trim().toLowerCase() === compareSku.trim().toLowerCase() : product.name === compareProductName));
    const referenceKey = reference ? inventoryReference(reference) : '';
    const alternativeStock = !!referenceKey && inventory.some(p => !p.isDisabled && p.stock > 0 &&
      nonTrainingStoreIds.includes(p.storeId) && !targetStoreIds.includes(p.storeId) && inventoryReference(p) === referenceKey);
    const transferable = referenceKey && smartInventoryRecommendations.find(r => r.id === `transfer-${referenceKey}`);

    let supplyRec = {
      type: 'healthy',
      title: '✅ Inventario Saludable',
      message: `El nivel de existencias es saludable en relación con la demanda de los últimos 30 días (has vendido ${recentUnitsSold} unidades en total y te quedan ${aggregateStock}).`,
      color: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
    };

    if (transferable) {
      supplyRec = { type: 'transfer', title: transferable.title, message: transferable.detail, color: 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300' };
    } else if (recentUnitsSold > 0 && aggregateStock < recentUnitsSold && alternativeStock) {
      supplyRec = {
        type: 'review',
        title: 'Revisar existencias en otras sedes',
        message: 'Hay existencias en otras sedes autorizadas. Consulta la rotación en Todas las Sedes antes de decidir una compra o un traslado.',
        color: 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300'
      };
    } else if (recentUnitsSold > 0 && aggregateStock < recentUnitsSold) {
      const recommendedQty = Math.max(Math.round(recentUnitsSold * 2 - aggregateStock), 5);
      supplyRec = {
        type: 'warning',
        title: '🚨 Reabastecimiento Urgente',
        message: `Quedan solo ${aggregateStock} unidades en stock y has vendido ${recentUnitsSold} en los últimos 30 días. Te recomendamos pedir un lote de ${recommendedQty} unidades.`,
        color: 'bg-rose-500/10 border-rose-500/20 text-rose-300'
      };
    } else if (recentUnitsSold === 0 && aggregateStock > 5) {
      supplyRec = {
        type: 'overstock',
        title: '⚠️ Exceso de Existencias / Estancado',
        message: `Este producto no ha registrado ventas en los últimos 30 días y tienes un inventario de ${aggregateStock} unidades. Te sugerimos activar una promoción de descuento.`,
        color: 'bg-amber-500/10 border-amber-500/20 text-amber-300'
      };
    }

    return {
      totalUnitsSold,
      totalRevenue,
      totalProfit,
      lastSaleDate,
      lastPurchaseDate,
      recentUnitsSold,
      monthlyData,
      margin,
      aggregateStock,
      supplyRec
    };
  }, [compareSku, compareProductName, sales, inventory, purchases, selectedStoreId, nonTrainingStoreIds, stores, nonTrainingStores, smartInventoryRecommendations]);

  // ENERGY CORRELATION WITH ACTUAL SALES
  const energyCorrelation = useMemo(() => {
    const energySales: Record<'green' | 'yellow' | 'red', { totalSales: number; daysCount: number }> = {
      green: { totalSales: 0, daysCount: 0 },
      yellow: { totalSales: 0, daysCount: 0 },
      red: { totalSales: 0, daysCount: 0 }
    };

    const processedKeys = new Set<string>();

    filteredCeoNotes.forEach(note => {
      if (!note.energia) return;
      const key = `${note.tienda}_${note.fecha}`;
      if (processedKeys.has(key)) return;
      processedKeys.add(key);

      const daySales = sales.filter(s => s.storeId === note.tienda && s.createdAt.startsWith(note.fecha));
      const daySalesAmt = daySales.reduce((sum, s) => sum + s.totalAmount, 0);

      const energy = note.energia as 'green' | 'yellow' | 'red';
      if (energySales[energy]) {
        energySales[energy].totalSales += daySalesAmt;
        energySales[energy].daysCount += 1;
      }
    });

    return {
      green: energySales.green.daysCount > 0 ? energySales.green.totalSales / energySales.green.daysCount : 0,
      yellow: energySales.yellow.daysCount > 0 ? energySales.yellow.totalSales / energySales.yellow.daysCount : 0,
      red: energySales.red.daysCount > 0 ? energySales.red.totalSales / energySales.red.daysCount : 0,
      counts: {
        green: energySales.green.daysCount,
        yellow: energySales.yellow.daysCount,
        red: energySales.red.daysCount
      }
    };
  }, [filteredCeoNotes, sales]);

  const slowProducts = useMemo(() => {
    if (inventoryAnalysisMessage) return [];
    const productsWithSales = new Set<string>();
    filteredSales.forEach(sale => {
      sale.items.forEach(item => {
        if (item.quantity > 0) productsWithSales.add(JSON.stringify([sale.storeId, item.id]));
      });
    });

    return inventory
      .filter(p => !p.isDisabled && p.stock > 0 &&
        (selectedStoreId === 'all' ? nonTrainingStoreIds.includes(p.storeId) : p.storeId === selectedStoreId) &&
        !productsWithSales.has(JSON.stringify([p.storeId, p.id])))
      .map(product => ({ product, value: product.stock * product.cost }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15);
  }, [inventory, filteredSales, selectedStoreId, nonTrainingStoreIds, inventoryAnalysisMessage]);

  // Layaways overview
  const layawaysOverview = useMemo(() => {
    const active = filteredLayaways.filter(l => l.status === 'active' || l.status === 'pre-order');
    const totalPendingAmt = active.reduce((sum, l) => sum + (l.totalAmount - l.paidAmount), 0);
    const totalPaidAmt = active.reduce((sum, l) => sum + l.paidAmount, 0);

    return {
      active,
      totalPendingAmt,
      totalPaidAmt,
      debtors: active.map(l => ({
        id: l.id,
        customerName: l.customerName,
        customerPhone: l.customerPhone,
        total: l.totalAmount,
        pending: l.totalAmount - l.paidAmount,
        seller: l.seller,
        storeName: stores.find(s => s.id === l.storeId)?.name || 'Tienda',
        date: l.createdAt
      })).sort((a, b) => b.pending - a.pending)
    };
  }, [filteredLayaways, stores]);

  // Insights run only on request, using the current selected scope.
  const fetchInsights = async () => {
      if (inventoryAnalysisMessage) return;
      const isCurrent = beginInsights();
      setIsInsightsLoading(true);
      try {
        const payload = {
          kpis: {
            ventas_totales: totalSalesAmount,
            costo_ventas: totalCOGS,
            compras: totalPurchasesAmount,
            gastos: totalExpensesAmount,
            utilidad_neta: netProfit
          },
          alertas_inventario: {
            bajo_stock: inventoryAlerts.lowStock.length,
            negativos: inventoryAlerts.negativeStock.length,
            stagnant: inventoryAlerts.deadStock.length
          },
          estrellas: starProducts.map(s => ({ name: s.product.name, qty: s.qty, total: s.totalRev })),
          abonos_pendientes: layawaysOverview.totalPendingAmt,
          notas_vendedoras: filteredCeoNotes.filter(n => n.energia || n.pregunta_cliente).slice(0, 5)
      };
        const insights = await generateProactiveCeoInsights(payload);
        if (isCurrent()) setProactiveInsights(insights);
      } catch (err) {
        if (!isCurrent()) return;
        console.error("Error loading proactive insights:", err);
        setProactiveInsights("Asegúrate de registrar tus cuentas de gastos, ventas y energía hoy para que pueda darte sugerencias más profundas.");
      } finally {
        if (isCurrent()) setIsInsightsLoading(false);
      }
  };


  // Chat Submission handler
  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || isAiLoading || inventoryAnalysisMessage) return;
    const isCurrent = beginChat();

    const userMsg = chatInput.trim();
    setChatInput('');
    setChatMessages(prev => [...prev, { role: 'user', content: userMsg }]);
    setIsAiLoading(true);

    try {
      const payload = {
        tiendas: stores.map(s => ({ id: s.id, name: s.name })),
        ventas_totales: totalSalesAmount,
        compras_totales: totalPurchasesAmount,
        gastos_totales: totalExpensesAmount,
        utilidad_neta: netProfit,
        inventario_total_productos: inventory.length,
        alertas: {
          bajo_stock: inventoryAlerts.lowStock.map(p => ({ SKU: p.sku, nombre: p.name, stock: p.stock })),
          negativos: inventoryAlerts.negativeStock.map(p => ({ SKU: p.sku, nombre: p.name, stock: p.stock }))
        },
        estrellas: starProducts.slice(0, 5).map(s => ({ nombre: s.product.name, qty: s.qty })),
        abonos_pendientes: layawaysOverview.totalPendingAmt,
        notas_ceo_vendedoras: filteredCeoNotes.slice(0, 15)
      };

      const historyFormatted = chatMessages.map(msg => ({
        role: msg.role,
        parts: [{ text: msg.content }]
      }));

      const reply = await getCeoCenterChatResponse(payload, historyFormatted, userMsg);
      if (isCurrent()) setChatMessages(prev => [...prev, { role: 'model', content: reply }]);
    } catch (err) {
      if (!isCurrent()) return;
      console.error("Street IA error:", err);
      setChatMessages(prev => [...prev, { role: 'model', content: "Lo siento, tuve un problema analizando los balances de tus sedes en este momento. Revisa tu conexión." }]);
    } finally {
      if (isCurrent()) setIsAiLoading(false);
    }
  };

  // Scroll to bottom on chat update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, isAiLoading]);

  // Quick prompt chips helper
  const handleQuickPrompt = (prompt: string) => {
    setChatInput(prompt);
  };

  return (
    <div className="space-y-6">
      {/* CEO HEADER */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-gradient-to-r from-slate-900 to-indigo-950 p-6 rounded-[2rem] border border-indigo-500/20 text-white shadow-xl">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-indigo-500/20 rounded-2xl border border-indigo-500/30 text-indigo-400">
            <span className="text-2xl">💎</span>
          </div>
          <div>
            <h2 className="text-2xl font-black uppercase tracking-tight">CEO Center</h2>
            <p className="text-xs font-bold text-indigo-300 uppercase tracking-widest mt-1">
              Consolidación Estratégica de las Tres Sedes del Negocio
            </p>
          </div>
        </div>

        {/* Global Controls */}
        <div className="flex flex-wrap gap-2.5">
          <select 
            value={selectedStoreId} 
            onChange={(e) => onSelectStore(e.target.value)}
            className="bg-white/10 backdrop-blur-md border border-white/20 text-white rounded-xl py-2 px-3.5 text-xs font-black uppercase tracking-wider outline-none cursor-pointer focus:ring-2 focus:ring-indigo-400"
          >
            <option value="all" className="bg-slate-900 text-white font-bold">Todas las Sedes</option>
            {nonTrainingStores.map(store => (
              <option key={store.id} value={store.id} className="bg-slate-900 text-white font-bold">{store.name}</option>
            ))}
          </select>
          <button onClick={fetchInsights} disabled={isInsightsLoading || !!inventoryAnalysisMessage} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50">
            {isInsightsLoading ? 'Analizando...' : 'Generar sugerencias IA'}
          </button>

          <div className="flex bg-white/10 backdrop-blur-md border border-white/20 p-1 rounded-xl">
            {(['today', 'week', 'month', 'year'] as const).map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={`px-3 py-1 text-[10px] font-black uppercase tracking-widest rounded-lg transition-all ${
                  timeRange === range 
                    ? 'bg-indigo-600 text-white shadow-md' 
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {range === 'today' ? 'Hoy' : range === 'week' ? '7D' : range === 'month' ? 'Mes' : 'Año'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* TWO COLUMN WORKSPACE */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        
        {/* LEFT COLUMN: Sidebar Navigation */}
        <div className="lg:col-span-1 space-y-2 bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-lg">
          <p className="px-3 text-[10px] font-black text-slate-400 uppercase tracking-widest pb-2 border-b dark:border-slate-800">
            Paneles de Decisión
          </p>
          <div className="space-y-1">
            {[
              { id: 'consolidated', label: 'Dashboard Consolidado', icon: ChartPieIcon, desc: 'Balance de tiendas' },
              { id: 'product_performance', label: 'Rendimiento de Productos', icon: ClipboardListIcon, desc: 'Tendencias, resurtir, sedes' },
              { id: 'slow', label: 'Ventas Lentas', icon: SwapIcon, desc: 'Capital de liquidación' },
              { id: 'store_info', label: 'Información de la Tienda', icon: UsersIcon, desc: 'Energía y dudas de clientes' },
              { id: 'ai', label: 'Consultor IA', icon: SparklesIcon, desc: 'Consultas en tiempo real', sparkle: true },
            ].map((subTab) => {
              const isActive = activeTab === subTab.id;
              const Icon = subTab.icon;
              return (
                <button
                  key={subTab.id}
                  onClick={() => setActiveTab(subTab.id as SubTab)}
                  className={`flex items-center gap-3.5 w-full p-3 rounded-2xl transition-all duration-200 text-left group relative
                    ${isActive 
                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/15 scale-[1.02]' 
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  <div className={`p-2 rounded-xl transition-all ${isActive ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 group-hover:bg-slate-200 dark:group-hover:bg-slate-700'}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-grow min-w-0">
                    <p className={`text-xs font-black leading-none ${isActive ? 'text-white' : 'text-slate-800 dark:text-slate-200'}`}>{subTab.label}</p>
                    <p className={`text-[10px] mt-1 truncate ${isActive ? 'text-indigo-200' : 'text-slate-400'}`}>{subTab.desc}</p>
                  </div>
                  {subTab.sparkle && !isActive && (
                    <span className="absolute top-2 right-2 flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT COLUMN: Active Panel Workspace */}
        <div className="lg:col-span-3 space-y-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
            >
              
              {/* PANTALLA 1: DASHBOARD CONSOLIDADO */}
              {activeTab === 'consolidated' && (
                <div className="space-y-6">
                  {/* Financial KPI Bento Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
                      <span className="text-[10px] font-black text-emerald-500 uppercase tracking-widest">Ventas Totales</span>
                      <h3 className="text-2xl font-black text-slate-900 dark:text-white mt-3">{salesMessage ? '—' : formatCOP(totalSalesAmount)}</h3>
                      <p className="text-[10px] text-slate-400 mt-2">Ingresos por ventas de ropa</p>
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
                      <span className="text-[10px] font-black text-indigo-500 uppercase tracking-widest">Costo Mercancía (COGS)</span>
                      <h3 className="text-2xl font-black text-slate-900 dark:text-white mt-3">{salesMessage ? '—' : formatCOP(totalCOGS)}</h3>
                      <p className="text-[10px] text-slate-400 mt-2">Inversión en prendas vendidas</p>
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
                      <span className="text-[10px] font-black text-orange-500 uppercase tracking-widest">Gastos Registrados</span>
                      <h3 className="text-2xl font-black text-slate-900 dark:text-white mt-3">{formatCOP(totalExpensesAmount)}</h3>
                      <p className="text-[10px] text-slate-400 mt-2">Costos fijos y variables</p>
                    </div>

                    <div className={`p-5 rounded-3xl border shadow-md flex flex-col justify-between ${
                      salesMessage || netProfit >= 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-500/20' 
                        : 'bg-red-50 dark:bg-red-950/20 border-red-500/20'
                    }`}>
                      <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">Resultado Operativo Est.</span>
                      <h3 className={`text-2xl font-black mt-3 ${netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                        {salesMessage ? '—' : formatCOP(netProfit)}
                      </h3>
                      <p className="text-[10px] text-slate-400 mt-2">Ventas − COGS − gastos registrados</p>
                    </div>
                  </div>

                  {/* Requires attention today */}
                  <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <div className="flex items-center justify-between gap-3 mb-4">
                      <div><h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Requiere tu atención hoy</h4><p className="text-[10px] text-slate-400 mt-1">Alertas priorizadas que necesitan revisión o una decisión.</p></div>
                      <span className={`text-xs font-black px-3 py-1.5 rounded-full ${attentionItems.length ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/30 dark:text-amber-400' : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400'}`}>{inventoryAnalysisMessage ? '—' : attentionItems.length ? `${attentionItems.length} pendiente(s)` : 'Todo en orden'}</span>
                    </div>
                    {inventoryAnalysisMessage ? <DataNotice message={inventoryAnalysisMessage} /> : attentionItems.length === 0 ? <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 p-4 text-sm font-bold text-emerald-700 dark:text-emerald-400">✓ No se detectaron alertas prioritarias con las reglas actuales.</div> : <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{attentionItems.map(item => <div key={item.id} className={`rounded-2xl border p-4 ${item.severity === 'critical' ? 'border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/20' : item.severity === 'warning' ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/20' : 'border-indigo-200 bg-indigo-50/70 dark:border-indigo-900 dark:bg-indigo-950/20'}`}><div className="flex items-start gap-3"><span className="text-lg">{item.severity === 'critical' ? '🔴' : item.severity === 'warning' ? '🟠' : '💡'}</span><div><p className="text-sm font-black text-slate-800 dark:text-white">{item.title}</p><p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{item.detail}</p><p className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mt-3">→ {item.action}</p></div></div></div>)}</div>}
                  </div>

                  {/* Executive commercial pulse */}
                  <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-4">
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Pulso Ejecutivo</h4>
                        <p className="text-[10px] text-slate-400 mt-1">Compara el periodo actual con el periodo anterior equivalente.</p>
                      </div>
                      {!salesMessage && executiveComparison.salesChangePct !== null && (
                        <span className={`text-xs font-black px-3 py-1.5 rounded-full ${executiveComparison.salesChangePct >= 0 ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400' : 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'}`}>
                          {executiveComparison.salesChangePct >= 0 ? '▲' : '▼'} {Math.abs(executiveComparison.salesChangePct).toFixed(1)}% ventas
                        </span>
                      )}
                    </div>
                    {salesMessage ? <DataNotice message={salesMessage} /> : <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Prendas vendidas</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-2">{executiveComparison.currentUnits}</p>
                        <p className="text-[9px] text-slate-400 mt-1">Anterior: {executiveComparison.previousUnits}</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Facturas</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-2">{executiveComparison.currentTickets}</p>
                        <p className="text-[9px] text-slate-400 mt-1">Anterior: {executiveComparison.previousTickets}</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Ticket promedio</p>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-2">{formatCOP(executiveComparison.currentAverageTicket)}</p>
                        <p className="text-[9px] text-slate-400 mt-1">{executiveComparison.ticketChangePct === null ? 'Sin base anterior' : `${executiveComparison.ticketChangePct >= 0 ? '+' : ''}${executiveComparison.ticketChangePct.toFixed(1)}% vs anterior`}</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Prendas / factura</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-2">{executiveComparison.unitsPerTicket.toFixed(2)}</p>
                        <p className="text-[9px] text-slate-400 mt-1">Unidades promedio</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl col-span-2 lg:col-span-1">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Margen bruto</p>
                        <p className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-2">{executiveComparison.grossMarginPct.toFixed(1)}%</p>
                        <p className="text-[9px] text-slate-400 mt-1">{formatCOP(executiveComparison.grossProfit)}</p>
                      </div>
                    </div>
                    }
                  </div>

                  {/* Smart inventory recommendations */}
                  <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <div className="flex items-center justify-between gap-3 mb-4"><div><h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Inventario Inteligente</h4><p className="text-[10px] text-slate-400 mt-1">Calculado con ventas de los últimos 30 días y existencias actuales en tienda, sin bodega. No ejecutan movimientos automáticamente.</p></div><span className="text-[10px] font-black px-3 py-1.5 rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-950/30 dark:text-indigo-400">{inventoryAnalysisMessage ? '—' : `${Math.min(smartInventoryRecommendations.length, 12)} recomendación(es)`}</span></div>
                    {inventoryAnalysisMessage ? <DataNotice message={inventoryAnalysisMessage} /> : smartInventoryRecommendations.length === 0 ? <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 p-4 text-sm font-bold text-emerald-700 dark:text-emerald-400">✓ No se detectaron acciones urgentes de inventario con las reglas actuales.</div> : <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{smartInventoryRecommendations.slice(0, 12).map(r => <div key={r.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4"><div className="flex gap-3"><span className="text-xl">{r.type==='transfer'?'🔄':r.type==='buy'?'📦':'🏷️'}</span><div><p className="text-sm font-black text-slate-900 dark:text-white">{r.title}</p><p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{r.detail}</p><p className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mt-2">{r.impact}</p></div></div></div>)}</div>}
                  </div>

                  {/* Seller commercial performance */}
                  <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <div className="mb-4">
                      <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Desempeño de Vendedoras</h4>
                      <p className="text-[10px] text-slate-400 mt-1">Ventas, prendas, facturas y ticket promedio del periodo seleccionado frente al periodo anterior equivalente.</p>
                    </div>
                    {salesMessage ? <DataNotice message={salesMessage} /> : sellerPerformance.length === 0 ? <p className="text-xs text-slate-400">No hay ventas de vendedoras para este periodo.</p> : <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {sellerPerformance.map(seller => <div key={seller.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/60 dark:bg-slate-800/40">
                        <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-black text-slate-900 dark:text-white">{seller.name}</p><p className="text-[9px] uppercase font-bold text-slate-400 mt-0.5">{seller.storeName}</p></div>{seller.changePct !== null && <span className={`text-[10px] font-black px-2 py-1 rounded-full ${seller.changePct >= 0 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400' : 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'}`}>{seller.changePct >= 0 ? '▲' : '▼'} {Math.abs(seller.changePct).toFixed(1)}%</span>}</div>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-3">{formatCOP(seller.salesAmount)}</p>
                        <div className="grid grid-cols-3 gap-2 mt-3 text-center"><div><p className="text-sm font-black text-indigo-600 dark:text-indigo-400">{seller.units}</p><p className="text-[8px] uppercase text-slate-400">Prendas</p></div><div><p className="text-sm font-black text-slate-700 dark:text-slate-200">{seller.tickets}</p><p className="text-[8px] uppercase text-slate-400">Facturas</p></div><div><p className="text-xs font-black text-slate-700 dark:text-slate-200">{formatCOP(seller.averageTicket)}</p><p className="text-[8px] uppercase text-slate-400">Ticket prom.</p></div></div>
                        <p className="text-[9px] text-slate-400 mt-3">Anterior: {formatCOP(seller.previousAmount)} · {seller.previousUnits} prendas</p>
                      </div>)}
                    </div>}
                  </div>

                  {/* Pro-active AI Advisor Banner */}
                  {!inventoryAnalysisMessage && proactiveInsights && (
                    <div className="bg-gradient-to-br from-indigo-900/40 to-slate-900 border border-indigo-500/30 p-5 rounded-3xl text-white flex gap-4 items-start shadow-lg">
                      <div className="p-2.5 bg-indigo-500/20 border border-indigo-500/30 text-indigo-400 rounded-xl flex-shrink-0">
                        <SparklesIcon className="w-5 h-5" />
                      </div>
                      <div className="space-y-1.5 flex-grow">
                        <span className="text-[9px] font-black uppercase tracking-widest text-indigo-300">IA CEO • Alerta Diaria</span>
                        <p className="text-xs text-indigo-100 font-medium leading-relaxed">{proactiveInsights}</p>
                      </div>
                    </div>
                  )}

                  {/* Store Comparison Visual Bars */}
                  <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <h4 className="text-sm font-black text-slate-800 dark:text-white uppercase tracking-wider mb-5">Rendimiento por Sede</h4>
                    {salesMessage ? <DataNotice message={salesMessage} /> : <div className="space-y-5">
                      {storePerformance.map(store => {
                        const salesReady = salesStatusFor(store.id) === 'ready';
                        const maxSales = Math.max(...storePerformance.filter(s => salesStatusFor(s.id) === 'ready').map(s => s.sales), 1);
                        const widthPct = Math.min((store.sales / maxSales) * 100, 100);
                        return (
                          <div key={store.id} className="space-y-2">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                                <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: store.color }}></div>
                                {store.name}
                              </span>
                              <div className="space-x-3 text-[11px]">
                                <span className="text-slate-400">Ventas: <strong className="text-slate-800 dark:text-white">{salesReady ? formatCOP(store.sales) : '—'}</strong></span>
                                <span className="text-slate-400">Gastos: <strong className="text-red-500">{targetStoreIds.includes(store.id) ? formatCOP(store.expenses) : '—'}</strong></span>
                                <span className={store.profit >= 0 ? 'text-emerald-500' : 'text-red-500'}>
                                  Utilidad: <strong>{salesReady ? formatCOP(store.profit) : '—'}</strong>
                                </span>
                              </div>
                            </div>
                            {salesReady && <div className="w-full h-3.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div 
                                className="h-full rounded-full transition-all duration-500" 
                                style={{ width: `${widthPct}%`, backgroundColor: store.color }}
                              ></div>
                            </div>}
                          </div>
                        );
                      })}
                    </div>}
                  </div>
                </div>
              )}

              {/* PANTALLA 2: RENDIMIENTO DE PRODUCTOS (NUEVO) */}
              {activeTab === 'product_performance' && (
                <div className="space-y-6">
                  {/* Sede Comparison Detail Card */}
                  {siblingComparisonData && inventoryAnalysisMessage && <DataNotice message={inventoryAnalysisMessage} />}
                  {siblingComparisonData && !inventoryAnalysisMessage && (
                    <div className="bg-gradient-to-br from-indigo-900/90 to-slate-900 border border-indigo-500/30 p-6 rounded-[2rem] text-white shadow-xl relative overflow-hidden">
                      <div className="absolute top-4 right-4">
                        <button 
                          onClick={() => { setCompareSku(''); setCompareProductName(''); }}
                          className="bg-white/10 hover:bg-white/20 text-white rounded-full py-1.5 px-3 transition-all font-black text-[10px] uppercase"
                        >
                          ✕ Cerrar Comparativa
                        </button>
                      </div>
                      <div className="mb-6">
                        <span className="text-[10px] font-black uppercase tracking-widest text-indigo-300">Comparación Multi-Sede</span>
                        <h3 className="text-xl font-black mt-1">
                          {compareProductName} {compareSku && <span className="font-mono text-sm text-indigo-400">({compareSku})</span>}
                        </h3>
                        <p className="text-xs text-indigo-200 mt-1">Desglose de existencias y rotación en las sedes autorizadas.</p>
                        {selectedStoreId !== 'all' && <p className="text-xs text-indigo-200 mt-1">Selecciona Todas las Sedes para comparar las ventas de cada sede.</p>}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {siblingComparisonData.map(item => (
                          <div key={item.storeId} className="bg-black/30 border border-white/10 p-5 rounded-2xl flex flex-col justify-between">
                            <div>
                              <div className="flex items-center gap-2 mb-3">
                                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }}></div>
                                <h4 className="text-xs font-black uppercase tracking-wider">{item.storeName}</h4>
                              </div>

                              {!item.exists ? (
                                <p className="text-[10px] text-slate-400 font-bold italic py-4">No creado en esta sede</p>
                              ) : (
                                <div className="space-y-2.5 my-2">
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-400">Existencias:</span>
                                    <span className={`font-black ${item.stock < 0 ? 'text-red-400' : item.stock <= 3 ? 'text-amber-400' : 'text-emerald-400'}`}>
                                      {item.stock}
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-400">Precio:</span>
                                    <span className="font-bold">{formatCOP(item.price)}</span>
                                  </div>
                                  <div className="flex justify-between text-xs border-t border-white/5 pt-2">
                                    <span className="text-slate-400">Vendidos {timeRange === 'today' ? 'hoy' : timeRange === 'week' ? 'esta semana' : timeRange === 'month' ? 'este mes' : 'este año'}:</span>
                                    <span className="font-black text-indigo-300">{salesStatusFor(item.storeId) === 'ready' ? item.qtySold : '—'}</span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-400">Ingreso:</span>
                                    <span className="font-black text-emerald-400">{salesStatusFor(item.storeId) === 'ready' ? formatCOP(item.rev) : '—'}</span>
                                  </div>
                                </div>
                              )}
                            </div>
                            
                            {item.exists && salesStatusFor(item.storeId) === 'ready' && (
                              <div className="mt-4">
                                <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                                  <div 
                                    className="h-full rounded-full bg-indigo-500"
                                    style={{ width: `${Math.min((item.qtySold / Math.max(...siblingComparisonData.map(x => x.qtySold), 1)) * 100, 100)}%` }}
                                  ></div>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* POS-Style Detailed Product Stats & Chart Integration */}
                      {selectedProductPerf && (
                        <div className="mt-8 pt-6 border-t border-white/10 space-y-6">
                          <div>
                            <h4 className="text-xs font-black uppercase tracking-widest text-indigo-300">Estadísticas Detalladas de Rendimiento (Histórico & Tendencias)</h4>
                            <p className="text-[10px] text-indigo-200/70 mt-1">Análisis profundo del comportamiento de este producto en el mercado.</p>
                          </div>

                          {/* Stats Grid */}
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <div className="bg-white/5 border border-white/5 p-4 rounded-2xl">
                              <p className="text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1">U. Vendidas Global</p>
                              <div className="flex items-baseline gap-1.5">
                                <span className="text-2xl font-black text-white">{selectedProductPerf.totalUnitsSold}</span>
                                <span className="text-[9px] font-bold text-indigo-300/60 uppercase">Histórico</span>
                              </div>
                            </div>
                            <div className="bg-white/5 border border-white/5 p-4 rounded-2xl">
                              <p className="text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1">Ingresos Globales</p>
                              <span className="text-lg font-black text-white block truncate">{formatCOP(selectedProductPerf.totalRevenue)}</span>
                            </div>
                            <div className="bg-white/5 border border-white/5 p-4 rounded-2xl">
                              <p className="text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1">Utilidad Estimada</p>
                              <span className="text-lg font-black text-emerald-400 block truncate">{formatCOP(selectedProductPerf.totalProfit)}</span>
                            </div>
                            <div className="bg-white/5 border border-white/5 p-4 rounded-2xl">
                              <p className="text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1">Margen de Utilidad</p>
                              <span className="text-2xl font-black text-purple-300 block">{selectedProductPerf.margin.toFixed(1)}%</span>
                            </div>
                          </div>

                          {/* Supply Recommendation & Dates */}
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className={`md:col-span-2 p-5 rounded-2xl border ${selectedProductPerf.supplyRec.color} space-y-1`}>
                              <h5 className="text-[10px] font-black uppercase tracking-widest opacity-80">🤖 Asistente de Abastecimiento Inteligente</h5>
                              <h6 className="text-xs font-black uppercase tracking-wider">{selectedProductPerf.supplyRec.title}</h6>
                              <p className="text-xs leading-relaxed font-bold opacity-90">{selectedProductPerf.supplyRec.message}</p>
                            </div>

                            <div className="bg-white/5 border border-white/5 p-4 rounded-2xl flex flex-col justify-center space-y-3">
                              <div>
                                <p className="text-[9px] font-black text-indigo-300/60 uppercase tracking-widest">Última Venta Registrada</p>
                                <p className="text-xs font-black text-white mt-0.5">
                                  {selectedProductPerf.lastSaleDate ? new Date(selectedProductPerf.lastSaleDate).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Sin ventas'}
                                </p>
                              </div>
                              <div className="border-t border-white/5 pt-2">
                                <p className="text-[9px] font-black text-indigo-300/60 uppercase tracking-widest">Última Compra Registrada</p>
                                <p className="text-xs font-black text-white mt-0.5">
                                  {selectedProductPerf.lastPurchaseDate ? new Date(selectedProductPerf.lastPurchaseDate).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Sin compras'}
                                </p>
                              </div>
                            </div>
                          </div>

                          {/* Monthly Chart */}
                          <div className="bg-white/5 border border-white/5 p-6 rounded-3xl">
                            <div className="flex items-center gap-2 mb-4">
                              <span className="text-lg">📈</span>
                              <h4 className="text-xs font-black text-white uppercase tracking-widest">Ventas Mes a Mes por Sede (Unidades)</h4>
                            </div>
                            <div className="h-48 w-full">
                              <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={selectedProductPerf.monthlyData}>
                                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.05)" />
                                  <XAxis 
                                    dataKey="month" 
                                    axisLine={false} 
                                    tickLine={false} 
                                    tick={{ fontSize: 10, fontWeight: 'bold', fill: 'rgba(255,255,255,0.5)' }} 
                                  />
                                  <YAxis 
                                    axisLine={false} 
                                    tickLine={false} 
                                    tick={{ fontSize: 10, fontWeight: 'bold', fill: 'rgba(255,255,255,0.5)' }} 
                                  />
                                  <Tooltip 
                                    cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                                    contentStyle={{ 
                                      backgroundColor: '#1e1b4b',
                                      borderRadius: '12px', 
                                      border: '1px solid rgba(255,255,255,0.1)', 
                                      boxShadow: '0 10px 15px -3px rgba(0,0,0,0.3)',
                                      fontSize: '12px',
                                      fontWeight: 'bold',
                                      color: '#fff'
                                    }}
                                  />
                                  <Legend 
                                    verticalAlign="top" 
                                    height={36} 
                                    iconType="circle" 
                                    wrapperStyle={{ fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#fff' }} 
                                  />
                                  {nonTrainingStores.filter(store => targetStoreIds.includes(store.id) && salesStatusFor(store.id) === 'ready').map((store) => (
                                    <Bar 
                                      key={store.id} 
                                      name={store.name} 
                                      dataKey={store.id} 
                                      fill={store.accentColor || '#6366f1'} 
                                      radius={[4, 4, 0, 0]} 
                                    />
                                  ))}
                                </BarChart>
                              </ResponsiveContainer>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Main Product Table & Filter Panel */}
                  <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="p-6 border-b dark:border-slate-800 space-y-4">
                      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                          <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Análisis de Rendimiento de Prendas</h4>
                          <p className="text-[10px] text-slate-400 mt-1">Busca, filtra por estados de rotación y compara el stock entre sedes.</p>
                        </div>
                        
                        {/* Search Bar */}
                        <div className="relative w-full md:w-64">
                          <input
                            type="text"
                            placeholder="Buscar por SKU o Nombre..."
                            value={productPerfSearch}
                            onChange={(e) => setProductPerfSearch(e.target.value)}
                            className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2 px-4 pl-9 text-xs font-bold outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-white"
                          />
                          <span className="absolute left-3 top-2 text-sm text-slate-400">🔍</span>
                        </div>
                      </div>

                      {/* Filter chips */}
                      <div className="flex flex-wrap gap-2 pt-2">
                        {[
                          { id: 'all', label: 'Todos' },
                          { id: 'trends', label: 'Tendencias (Con ventas)' },
                          { id: 'restock', label: 'Por Resurtir (Bajo stock)' },
                          { id: 'stagnant', label: 'Sin Rotación (Estancado)' },
                          { id: 'negative', label: 'Stock Negativo (Urgente)' },
                        ].map(chip => (
                          <button
                            key={chip.id}
                            onClick={() => setProductPerfFilter(chip.id as any)}
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                              productPerfFilter === chip.id
                                ? 'bg-indigo-600 text-white shadow-md'
                                : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {inventoryAnalysisMessage ? <DataNotice message={inventoryAnalysisMessage} /> : filteredGroupedPerformance.length === 0 ? (
                      <p className="p-8 text-slate-400 text-center text-xs font-bold">No se encontraron productos con los filtros seleccionados.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-400 uppercase tracking-wider font-extrabold text-[9px] border-b dark:border-slate-800">
                              <th className="py-3 px-3">SKU</th>
                              <th className="py-3 px-3">Prenda / Categoría</th>
                              <th className="py-3 px-3 text-right">Stock Total</th>
                              {selectedStoreId === 'all' && (
                                <th className="py-3 px-3 text-center">Desglose por Sede (Stock | Ventas)</th>
                              )}
                              <th className="py-3 px-3 text-right">Precio</th>
                              <th className="py-3 px-3 text-right text-indigo-500 dark:text-indigo-400">Vendidos</th>
                              <th className="py-3 px-3 text-right">Ingresos</th>
                              <th className="py-3 px-3 text-center">Acciones</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                            {filteredGroupedPerformance.map(item => {
                              const displayedStock = selectedStoreId === 'all' ? item.totalStock : item.storesBreakdown[selectedStoreId]?.stock ?? 0;
                              return (
                              <tr key={item.sku} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300 transition-colors">
                                <td className="py-2.5 px-3 font-mono font-bold text-[11px] text-slate-400">{item.sku}</td>
                                <td className="py-2.5 px-3">
                                  <p className="font-bold text-xs text-slate-800 dark:text-slate-100">{item.name}</p>
                                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                    <span className="text-[9px] uppercase tracking-wider text-slate-400 font-extrabold">{item.categoryName}</span>
                                    {(() => {
                                      const storeStatuses = nonTrainingStores.map(store => {
                                        const b = item.storesBreakdown[store.id] || { stock: 0, qtySold: 0 };
                                        const hasProductInStore = item.storesBreakdown[store.id] !== undefined || inventory.some(p => p.storeId === store.id && ((item.sku && item.sku !== 'N/A' && p.sku && p.sku.trim().toLowerCase() === item.sku.trim().toLowerCase()) || (item.name && p.name && p.name.trim().toLowerCase() === item.name.trim().toLowerCase())));
                                        if (!hasProductInStore) return 'none';
                                        if (b.qtySold > 0) return 'performing';
                                        if (b.stock > 3 && salesStatusFor(store.id) === 'ready') return 'stagnant';
                                        return 'inactive';
                                      });
                                      const hasDisparity = storeStatuses.includes('performing') && storeStatuses.includes('stagnant');
                                      return hasDisparity ? (
                                        <span className="px-1.5 py-0.2 bg-rose-500/10 text-rose-500 dark:text-rose-400 text-[8px] font-black uppercase rounded tracking-wider">
                                          ⚠️ Desbalance
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right font-bold">
                                  <span className={`inline-block px-2 py-0.5 rounded-md text-xs ${displayedStock < 0 ? 'bg-red-500/10 text-red-500 font-black' : displayedStock <= 3 ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 font-black' : 'text-slate-800 dark:text-slate-200 font-black'}`}>
                                    {displayedStock}
                                  </span>
                                </td>
                                {selectedStoreId === 'all' && (
                                  <td className="py-2.5 px-3 text-center">
                                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                      {nonTrainingStores.map(store => {
                                        const b = item.storesBreakdown[store.id] || { stock: 0, qtySold: 0 };
                                        const hasProductInStore = item.storesBreakdown[store.id] !== undefined || inventory.some(p => p.storeId === store.id && ((item.sku && item.sku !== 'N/A' && p.sku && p.sku.trim().toLowerCase() === item.sku.trim().toLowerCase()) || (item.name && p.name && p.name.trim().toLowerCase() === item.name.trim().toLowerCase())));
                                        
                                        if (!hasProductInStore) {
                                          return (
                                            <div 
                                              key={store.id} 
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100/60 dark:bg-slate-800/30 text-slate-400 text-[9px] font-bold border border-slate-200/40 dark:border-slate-800/40 opacity-50"
                                              title={`${store.name}: No registrado`}
                                            >
                                              <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0"></span>
                                              <span className="uppercase text-[8px] tracking-tight">{store.name}:</span>
                                              <span className="font-normal italic">Sin stock</span>
                                            </div>
                                          );
                                        }

                                        const isTrending = b.qtySold > 0;
                                        const isStagnant = b.stock > 3 && b.qtySold === 0;
                                        const isOutOfStock = b.stock <= 0 && b.qtySold === 0;

                                        let pillStyle = "bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700/60";
                                        if (isTrending) {
                                          pillStyle = "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/50";
                                        } else if (isStagnant) {
                                          pillStyle = "bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/50";
                                        } else if (isOutOfStock) {
                                          pillStyle = "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/40";
                                        }

                                        return (
                                          <div 
                                            key={store.id} 
                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-bold shadow-2xs ${pillStyle}`}
                                            title={`${store.name} - Stock: ${b.stock}, Vendidos: ${b.qtySold}`}
                                          >
                                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: store.accentColor || '#6366f1' }}></span>
                                            <span className="font-extrabold uppercase text-[8px] tracking-tight opacity-75">{store.name}:</span>
                                            <span className="font-black text-[10px]">{b.stock} <span className="font-medium text-[8px] text-slate-400">st</span></span>
                                            {b.qtySold > 0 && (
                                              <span className="font-black text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 dark:bg-emerald-400/10 px-1 py-0.2 rounded text-[8px]">
                                                {b.qtySold}v
                                              </span>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </td>
                                )}
                                <td className="py-2.5 px-3 text-right font-medium text-xs">{formatCOP(item.price)}</td>
                                <td className="py-2.5 px-3 text-right font-black text-indigo-600 dark:text-indigo-400 text-xs">{item.qtySold}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-xs text-slate-800 dark:text-white">{formatCOP(item.revenue)}</td>
                                <td className="py-2.5 px-3 text-center">
                                  <button
                                    onClick={() => {
                                      setCompareSku(item.sku);
                                      setCompareProductName(item.name);
                                      window.scrollTo({ top: 150, behavior: 'smooth' });
                                    }}
                                    className="inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 font-extrabold text-[9px] uppercase tracking-wider px-2.5 py-1 rounded-md transition-all border border-indigo-200/50 dark:border-indigo-800/50"
                                  >
                                    <span>📊</span> Comparar
                                  </button>
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* PANTALLA 3: VENTAS LENTAS / LIQUIDACIÓN */}
              {activeTab === 'slow' && (
                <div className="space-y-6">
                  <div className="bg-gradient-to-r from-amber-500 to-orange-600 p-5 rounded-3xl text-white shadow-md">
                    <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 py-0.5 px-2 rounded-full">Liquidación Estratégica</span>
                    <h3 className="text-xl font-black mt-2">Liberar Capital Estancado</h3>
                    <p className="text-xs text-amber-50 mt-1.5 leading-relaxed">
                      La lista muestra prendas con existencias positivas y ninguna venta en el periodo seleccionado, evaluadas por sede.
                      Aplica un descuento (Markdown) o trasládalas a otra sede para recuperar liquidez (Cash Flow).
                    </p>
                  </div>

                  <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b dark:border-slate-800">
                      <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Productos Lentos de Alta Inversión</h4>
                    </div>
                    {inventoryAnalysisMessage ? <DataNotice message={inventoryAnalysisMessage} /> : slowProducts.length === 0 ? (
                      <p className="p-8 text-slate-400 text-center text-xs font-bold">No hay productos estancados en el inventario actual.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-800 text-slate-400 uppercase tracking-widest font-black text-[9px]">
                              <th className="p-4">SKU</th>
                              <th className="p-4">Producto</th>
                              <th className="p-4">Sede</th>
                              <th className="p-4 text-right">Existencias</th>
                              <th className="p-4 text-right">Valor Atrapado (Costo)</th>
                              <th className="p-4 text-right">Precio venta</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {slowProducts.map(({ product, value }) => (
                              <tr key={product.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300">
                                <td className="p-4 font-mono font-bold text-slate-400">{product.sku}</td>
                                <td className="p-4">
                                  <p className="font-bold">{product.name}</p>
                                  <p className="text-[10px] text-slate-400">Ventas en el periodo: 0 u</p>
                                </td>
                                <td className="p-4 font-bold uppercase tracking-wider text-[10px] text-slate-400">{stores.find(s => s.id === product.storeId)?.name}</td>
                                <td className="p-4 text-right font-bold text-slate-800 dark:text-white">{product.stock}</td>
                                <td className="p-4 text-right font-black text-orange-500">{formatCOP(value)}</td>
                                <td className="p-4 text-right">{formatCOP(product.price)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* PANTALLA 4: INFORMACIÓN DE LA TIENDA (ENERGÍA Y COMENTARIOS FUSIONADA) */}
              {activeTab === 'store_info' && (
                <div className="space-y-6">
                  {salesMessage && <DataNotice message={salesMessage} />}
                  {/* Energy & Customer Q&A correlation analysis block */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-emerald-50 dark:bg-emerald-950/20 p-5 rounded-3xl border border-emerald-500/10 flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between items-start">
                          <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400">Días con Excelente Energía 🟢</span>
                          <span className="text-sm">🔥</span>
                        </div>
                        <h4 className="text-xs font-bold text-slate-400 mt-2">Ventas promedio por tienda</h4>
                        <h3 className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                          {salesMessage ? '—' : formatCOP(energyCorrelation.green)}
                        </h3>
                      </div>
                      <p className="text-[9px] text-slate-400 mt-3 font-bold uppercase tracking-wider">
                        {energyCorrelation.counts.green} registros de vendedoras
                      </p>
                    </div>

                    <div className="bg-amber-50 dark:bg-amber-950/20 p-5 rounded-3xl border border-amber-500/10 flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between items-start">
                          <span className="text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400">Días con Tráfico Bajo 🟡</span>
                          <span className="text-sm">💤</span>
                        </div>
                        <h4 className="text-xs font-bold text-slate-400 mt-2">Ventas promedio por tienda</h4>
                        <h3 className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                          {salesMessage ? '—' : formatCOP(energyCorrelation.yellow)}
                        </h3>
                      </div>
                      <p className="text-[9px] text-slate-400 mt-3 font-bold uppercase tracking-wider">
                        {energyCorrelation.counts.yellow} registros de vendedoras
                      </p>
                    </div>

                    <div className="bg-red-50 dark:bg-red-950/20 p-5 rounded-3xl border border-red-500/10 flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between items-start">
                          <span className="text-[10px] font-black uppercase tracking-widest text-red-600 dark:text-red-400">Días con Día Difícil 🔴</span>
                          <span className="text-sm">⚠️</span>
                        </div>
                        <h4 className="text-xs font-bold text-slate-400 mt-2">Ventas promedio por tienda</h4>
                        <h3 className="text-xl font-black text-red-600 dark:text-red-400 mt-1">
                          {salesMessage ? '—' : formatCOP(energyCorrelation.red)}
                        </h3>
                      </div>
                      <p className="text-[9px] text-slate-400 mt-3 font-bold uppercase tracking-wider">
                        {energyCorrelation.counts.red} registros de vendedoras
                      </p>
                    </div>
                  </div>

                  {/* Combined Feedback Feed */}
                  <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b dark:border-slate-800 flex justify-between items-center">
                      <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-white">Feed de Novedades y Dudas de Clientes</h4>
                      <span className="text-[9px] font-black uppercase tracking-widest bg-slate-100 dark:bg-slate-800 py-1 px-2.5 rounded-full text-slate-500">Últimos reportes</span>
                    </div>

                    {filteredCeoNotes.filter(n => n.energia || n.pregunta_cliente).length === 0 ? (
                      <p className="p-8 text-slate-400 text-center text-xs font-bold">No hay registros cargados para esta sede en el periodo seleccionado.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {filteredCeoNotes.filter(n => n.energia || n.pregunta_cliente).map(note => (
                          <div key={note.id} className="p-5 flex gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                            {note.energia && (
                              <span className="text-2xl flex-shrink-0">
                                {note.energia === 'green' ? '🟢' : note.energia === 'yellow' ? '🟡' : '🔴'}
                              </span>
                            )}
                            <div className="space-y-2 flex-grow">
                              <div className="flex justify-between items-center">
                                <span className="font-black text-slate-800 dark:text-white uppercase tracking-wider text-[10px]">
                                  {stores.find(s => s.id === note.tienda)?.name || 'Tienda'}
                                </span>
                                <span className="text-[10px] font-bold text-slate-400">
                                  {note.fecha} ({new Date(note.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})})
                                </span>
                              </div>

                              {note.observacion && (
                                <div>
                                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Reporte de Energía:</span>
                                  <p className="text-slate-700 dark:text-slate-300 font-semibold italic mt-0.5">"{note.observacion}"</p>
                                </div>
                              )}

                              {note.pregunta_cliente && (
                                <div className="bg-indigo-50/40 dark:bg-indigo-950/20 p-3 rounded-xl border border-indigo-500/5 mt-1.5">
                                  <span className="text-[9px] font-bold text-indigo-500 uppercase tracking-widest">Pregunta Frecuente del Cliente:</span>
                                  <p className="text-slate-800 dark:text-slate-200 font-bold mt-0.5">"{note.pregunta_cliente}"</p>
                                </div>
                              )}

                              <div className="text-[10px] text-slate-400">
                                Registrado por: <strong className="text-slate-600 dark:text-slate-300">{note.usuario}</strong>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* PANTALLA 9: STREET IA CONSULTOR */}
              {activeTab === 'ai' && (
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 h-[720px]">
                  
                  {/* Left Column: Proactive Alerts & Quick Chips */}
                  <div className="xl:col-span-1 space-y-4 flex flex-col h-full overflow-y-auto">
                    {/* Insights Banner */}
                    <div className="bg-gradient-to-br from-indigo-900 to-slate-950 p-5 rounded-3xl text-white border border-indigo-500/20 shadow-md">
                      <div className="flex justify-between items-start">
                        <span className="text-[9px] font-black uppercase tracking-widest text-indigo-300">Resumen Proactivo de IA</span>
                        <span className="text-lg">🤖</span>
                      </div>
                      <p className="text-xs mt-3 leading-relaxed text-indigo-100 font-medium">
                        {inventoryAnalysisMessage || (isInsightsLoading ? 'Pensando y cruzando existencias...' : proactiveInsights)}
                      </p>
                    </div>

                    {/* Quick Command Chips */}
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 flex-grow">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4">Comandos de Negocio Rápidos</h4>
                      <div className="flex flex-col gap-2">
                        {[
                          '¿Cuáles son mis 3 productos más lentos y cuánto capital tengo atrapado en ellos?',
                          'Haz una comparación de rentabilidad neta entre todas mis sedes activas',
                          'Analiza las preguntas más comunes de los clientes y sugiéreme compras para el próximo mes',
                          '¿Qué recomendación de liquidación me das basada en el stock actual?',
                          'Dame una auditoría express de mi cartera vencida de apartados',
                        ].map((promptText, index) => (
                          <button
                            key={index}
                            onClick={() => handleQuickPrompt(promptText)}
                            className="text-left text-xs bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/20 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-indigo-500/20 font-bold transition-all"
                          >
                            {promptText}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Center/Right Column: Interactive Chat Panel */}
                  <div className="xl:col-span-2 bg-slate-900 rounded-3xl border border-white/10 shadow-xl overflow-hidden flex flex-col h-full">
                    {/* Chat Header */}
                    <div className="p-5 border-b border-white/10 bg-black/20 flex justify-between items-center">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-indigo-500/20 rounded-xl">
                          <SparklesIcon className="w-5 h-5 text-indigo-400" />
                        </div>
                        <div>
                          <h3 className="text-sm font-black text-white uppercase tracking-wider">IA CEO • Consultor Estratégico</h3>
                          <p className="text-[10px] text-indigo-300 font-bold uppercase tracking-widest">En línea con todos los datos financieros</p>
                        </div>
                      </div>
                      {chatMessages.length > 0 && (
                        <button 
                          onClick={() => setChatMessages([])} 
                          className="text-white/40 hover:text-white p-1.5 rounded-lg bg-white/5"
                        >
                          <TrashIcon className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {/* Chat Messages */}
                    <div className="flex-grow p-5 overflow-y-auto space-y-4 scrollbar-hide bg-black/5">
                      {chatMessages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-5">
                          <div className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center animate-pulse">
                            <SparklesIcon className="w-8 h-8 text-indigo-500" />
                          </div>
                          <div className="max-w-sm space-y-2">
                            <h4 className="text-white font-bold text-sm">Consultoría Ejecutiva con IA</h4>
                            <p className="text-slate-400 text-xs">
                              Escribe tus preguntas o usa uno de los comandos rápidos de la izquierda. Responderé cruzando tus ventas, compras, stock de inventario, layaways e informes diarios.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {chatMessages.map((msg, index) => (
                            <div key={index} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                              <div className={`max-w-[85%] p-4 rounded-2xl text-xs leading-relaxed ${
                                msg.role === 'user' 
                                  ? 'bg-indigo-600 text-white font-bold rounded-tr-none' 
                                  : 'bg-white/10 text-white rounded-tl-none border border-white/10'
                              }`}>
                                <p className="font-bold opacity-60 text-[10px] uppercase mb-1">{msg.role === 'user' ? currentUser.name : 'Asistente IA'}</p>
                                <p className="whitespace-pre-line font-medium">{msg.content}</p>
                              </div>
                            </div>
                          ))}
                          {isAiLoading && (
                            <div className="flex justify-start">
                              <div className="bg-white/5 p-3.5 rounded-2xl border border-white/10 flex items-center gap-2">
                                <span className="flex h-2 w-2 relative">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
                                </span>
                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Consultando balances de tiendas...</span>
                              </div>
                            </div>
                          )}
                          <div ref={messagesEndRef} />
                        </div>
                      )}
                    </div>

                    {/* Chat Input form */}
                    <div className="p-4 bg-black/40 border-t border-white/10">
                      <form onSubmit={handleSendChatMessage} className="flex gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder="Pregúntame sobre tus ventas, estrellas, stock..."
                          className="flex-grow bg-white/5 border border-white/10 rounded-xl py-3 px-4 text-xs font-bold text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-indigo-500"
                          disabled={isAiLoading || !!inventoryAnalysisMessage}
                        />
                        <button
                          type="submit"
                          disabled={isAiLoading || !chatInput.trim() || !!inventoryAnalysisMessage}
                          className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase p-3 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-50"
                        >
                          Enviar
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}

            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
