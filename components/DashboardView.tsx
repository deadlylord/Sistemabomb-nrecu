import { buildInventoryBreakdown } from '../services/inventoryBreakdown';
import { collection as fsCollection, getDocs as fsGetDocs, query as fsQuery, where as fsWhere } from '../services/measuredFirestore';
import { db } from '../firebase';
import { ownedInventoryUnits } from '../services/inventoryOwnership';
import type { DashboardInventoryRequest } from '../services/useDashboardInventory';
import { dashboardSalesRanges, type SalesRange } from '../services/dashboardSalesRange';
import type { useBusinessSummary } from '../services/useBusinessSummary';
import { sumCashCollections } from '../services/cashCollections';
import SalesHistoryChart from './SalesHistoryChart';
import { buildIncomeChart, isPeriodIncome, bogotaDateKey, completeChartYear } from '../services/incomeChart';
import VestikaLoader from './VestikaLoader';
import CategorySalesChart from './CategorySalesChart';
import { previousPeriod } from '../services/previousPeriod';
import { useViewFilter } from '../services/viewFilters';
import { analyticsScope, selectAnalyticsRows } from '../services/analyticsScope';

import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Store, Product, Sale, Layaway, Seller, Role, View, Category, PaymentMethod, DailyNote, Incident, IncidentStatus, IncidentType, Payment, CartItem, Purchase, Expense } from '../types';
import { formatCOP, COMMISSION_RATES } from '../constants';
import { DollarIcon, PackageIcon, ShareIcon, SwapIcon, CrossIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon, EditIcon, TrashIcon, PrintIcon, TruckIcon, SparklesIcon, ChartBarIcon, ReceiptIcon, TagIcon, UsersIcon, ClipboardListIcon, TagIcon as PriceIcon } from './Icons';
import { EditSaleModal } from './EditSaleModal';
import EditLayawayModal from './EditLayawayModal';
import { analyzeSalesData } from '../services/geminiService';
import DeleteConfirmationModal from './DeleteConfirmationModal';

interface DashboardViewProps {
  initialSection?: string;
  activityMonths?: string[];
  activityLoading?: boolean;
  onResolveLayaway?: (id:string)=>Promise<Layaway>;
  onLoadInventoryBreakdown?: () => Promise<Product[]>;
  inventorySummary?: { value: number | null };
  onInventoryRequest?: (request: DashboardInventoryRequest) => void;
  inventoryStatus?: { loading: boolean; error: string; editReady: boolean };
  monthlySummary?: ReturnType<typeof useBusinessSummary>;
  onSummaryRangeChange?: (value: { start: string; end: string; year: number }) => void;
  onSalesRangesChange?: (ranges: SalesRange[]) => void;
  companyId: string;
  stores: Store[];
  allLayaways: Layaway[];
  allIncidents: Incident[];
  currentUser: Seller;
  roles: Role[];
  onSwitchStore: (storeId: string) => void;
  onNavigate: (view: View) => void;
  onOpenReports: () => void;
  sales: Sale[];
  layaways: Layaway[];
  expenses: Expense[];
  inventory: Product[];
  categories: Category[];
  sellers: Seller[];
  dailyNotes: DailyNote[];
  currentStore: Store | undefined;
  onUpdateSale: (updatedSale: Sale, originalSale: Sale) => void;
  onUpdateLayaway?: (updatedLayaway: Layaway, originalLayaway: Layaway) => void;
  onDeleteSale: (saleId: string) => void;
  onReprintSale: (sale: Sale) => void;
  onOpenVerification: () => void;
  purchases: Purchase[];
  allSales: Sale[];
  allInventory: Product[];
}

interface UnifiedTransaction {
  id: string;
  date: string;
  type: 'Venta' | 'Venta de Bono' | 'Abono' | 'Recaudo Sistecredito' | 'Ajuste de Efectivo' | 'Excedente Cambio' | 'Ingreso Adicional';
  invoiceNumber: string | number;
  details: string;
  customer: string;
  seller: string;
  paymentMethod: PaymentMethod | string;
  amount: number;
}

interface PriceVariationItem {
  id: string;
  date: string;
  invoiceNumber: number;
  productName: string;
  seller: string;
  soldPrice: number;
  currentPrice: number;
  variation: number;
  quantity: number;
  totalVariation: number;
  status: 'markup' | 'discount' | 'normal';
  paymentMethods: (PaymentMethod | string)[];
}

type UnifiedSaleTransaction = (Sale & { transactionType: 'sale' }) | (Layaway & { transactionType: 'layaway', layawayStatus: Layaway['status'] });

const SimpleMarkdownRenderer: React.FC<{ content: string }> = ({ content }) => {
    const htmlContent = useMemo(() => {
        return content
            .replace(/^### (.*$)/gim, '<h3 class="text-lg font-bold text-gray-800 dark:text-text-light mt-4 mb-2">$1</h3>')
            .replace(/^## (.*$)/gim, '<h2 class="text-xl font-bold text-accent mt-6 mb-3 border-b-2 border-accent/30 pb-1">$1</h2>')
            .replace(/^\* (.*$)/gim, '<li class="ml-5 list-disc">$1</li>')
            .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-accent">$1</strong>')
            .replace(/\n/g, '<br />')
            .replace(/<br \/><li>/g, '<li>') 
            .replace(/<\/li><br \/>/g, '</li>');
    }, [content]);
    return <div className="prose dark:prose-invert max-w-none text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: htmlContent }} />;
};

const toYYYYMMDD = (date: Date) => {
    const year = date.getFullYear();
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const DashboardView: React.FC<DashboardViewProps> = (props) => {
  const {
    companyId, stores, allLayaways: rawAllLayaways, allIncidents: rawAllIncidents, currentUser, roles, onSwitchStore, onNavigate, onOpenReports,
    sales: rawSales, layaways: rawLayaways, expenses: rawExpenses, inventory: rawInventory, currentStore, sellers, onUpdateSale, onUpdateLayaway, onDeleteSale, onReprintSale,
    onOpenVerification, purchases: rawPurchases, allSales: rawAllSales, allInventory: rawAllInventory, categories: rawCategories
  } = props;
  const scope = useMemo(() => analyticsScope(companyId, stores), [companyId, stores]);
  const storeScope = useMemo(() => ({ companyId, storeIds: new Set(currentStore && scope.storeIds.has(currentStore.id) ? [currentStore.id] : []) }), [companyId, currentStore?.id, scope]);
  const sales = useMemo(() => selectAnalyticsRows<Sale>('sales', rawSales, storeScope), [rawSales, storeScope]);
  const layaways = useMemo(() => selectAnalyticsRows<Layaway>('layaways', rawLayaways, storeScope), [rawLayaways, storeScope]);
  const expenses = useMemo(() => selectAnalyticsRows<Expense>('expenses', rawExpenses, storeScope), [rawExpenses, storeScope]);
  const inventory = useMemo(() => selectAnalyticsRows<Product>('inventory', rawInventory, storeScope), [rawInventory, storeScope]);
  const purchases = useMemo(() => selectAnalyticsRows<Purchase>('purchases', rawPurchases, storeScope), [rawPurchases, storeScope]);
  const allSales = useMemo(() => selectAnalyticsRows<Sale>('sales', rawAllSales, scope), [rawAllSales, scope]);
  const allInventory = useMemo(() => selectAnalyticsRows<Product>('inventory', rawAllInventory, scope), [rawAllInventory, scope]);
  const categories = useMemo(() => selectAnalyticsRows<Category>('categories', rawCategories, scope), [rawCategories, scope]);
  const allLayaways = useMemo(() => selectAnalyticsRows<Layaway>('layaways', rawAllLayaways, scope), [rawAllLayaways, scope]);
  const allIncidents = useMemo(() => selectAnalyticsRows<Incident>('incidents', rawAllIncidents, scope), [rawAllIncidents, scope]);


  const isAdmin = useMemo(() => {
    const adminRole = roles.find(r => (r.name || '').toLowerCase() === 'administrator' || (r.name || '').toLowerCase() === 'administrador');
    return currentUser.roleId === adminRole?.id || currentUser.roleId === '1';
  }, [currentUser, roles]);

  useEffect(() => { if (props.initialSection) document.getElementById(props.initialSection)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [props.initialSection]);
  const metricMoney = (value:number)=>props.activityLoading ? '—' : formatCOP(value);
  const today = new Date();
  const [startDate, setStartDate] = useViewFilter('DashboardView:startDate', toYYYYMMDD(today));
  const [endDate, setEndDate] = useViewFilter('DashboardView:endDate', toYYYYMMDD(today));
  const [paymentMethodFilter, setPaymentMethodFilter] = useViewFilter<string[]>('DashboardView:paymentMethodFilter', []);
  const [isPriceAnalysisVisible, setIsPriceAnalysisVisible] = useState(props.initialSection === 'price-analysis');
  const [isCashBreakdownVisible, setIsCashBreakdownVisible] = useState(false);
  const [isUnitsSoldExpanded, setIsUnitsSoldExpanded] = useState(false);
  const [isInventoryBreakdownExpanded, setIsInventoryBreakdownExpanded] = useState(false);
  const [inventoryBreakdownRows, setInventoryBreakdownRows] = useState<Product[] | null>(null);
  const [inventoryBreakdownLoading, setInventoryBreakdownLoading] = useState(false);
  const [inventoryBreakdownError, setInventoryBreakdownError] = useState('');
  const inventoryBreakdownCache = useRef<Record<string, Product[]>>({});
  const inventoryBreakdownRequest = useRef(0);
  const breakdownScopeKey = `${props.companyId}:${props.currentStore?.id || ''}`;
  useEffect(() => {
    inventoryBreakdownRequest.current++;
    setIsInventoryBreakdownExpanded(false);
    setInventoryBreakdownRows(inventoryBreakdownCache.current[breakdownScopeKey] || null);
    setInventoryBreakdownLoading(false);
    setInventoryBreakdownError('');
  }, [breakdownScopeKey]);
  const loadInventoryBreakdown = async () => {
    const storeId = props.currentStore?.id;
    if (!storeId) return;
    if (!props.onInventoryRequest || props.inventoryStatus?.editReady) {
      setInventoryBreakdownRows(props.inventory);
      return;
    }
    const cached = inventoryBreakdownCache.current[breakdownScopeKey];
    if (cached) {
      setInventoryBreakdownRows(cached);
      return;
    }
    const requestId = ++inventoryBreakdownRequest.current;
    setInventoryBreakdownLoading(true);
    setInventoryBreakdownError('');
    try {
      const rows = props.onLoadInventoryBreakdown
        ? await props.onLoadInventoryBreakdown()
        : (await fsGetDocs(fsQuery(fsCollection(db, 'inventory'), fsWhere('storeId', '==', storeId)))).docs
            .map(d => ({ ...d.data(), id: d.id } as Product))
            .filter(p => p.storeId === storeId && (!p.companyId || p.companyId === props.companyId));
      if (inventoryBreakdownRequest.current !== requestId) return;
      inventoryBreakdownCache.current[breakdownScopeKey] = rows;
      setInventoryBreakdownRows(rows);
    } catch {
      if (inventoryBreakdownRequest.current === requestId) {
        setInventoryBreakdownError('No se pudo cargar el desglose por categoría. Intenta nuevamente.');
      }
    } finally {
      if (inventoryBreakdownRequest.current === requestId) setInventoryBreakdownLoading(false);
    }
  };
  const handleToggleInventoryBreakdown = () => {
    const next = !isInventoryBreakdownExpanded;
    setIsInventoryBreakdownExpanded(next);
    if (next) void loadInventoryBreakdown();
  };
  const inventoryBreakdown = useMemo(() => {
    if (!isInventoryBreakdownExpanded) return null;
    const source = !props.onInventoryRequest || props.inventoryStatus?.editReady
      ? props.inventory
      : inventoryBreakdownRows;
    return source ? buildInventoryBreakdown(source, props.categories) : null;
  }, [isInventoryBreakdownExpanded, props.onInventoryRequest, props.inventoryStatus?.editReady, props.inventory, inventoryBreakdownRows, props.categories]);
  const [isSalesHistoryVisible, setIsSalesHistoryVisible] = useState(true);
  const [expandedCategoryId, setExpandedCategoryId] = useState<string | null>(null);
  const [isCategoryChartVisible, setIsCategoryChartVisible] = useState(false);
  const [salesSearchTerm, setSalesSearchTerm] = useViewFilter('DashboardView:salesSearchTerm', '');
  const [salesSellerFilter, setSalesSellerFilter] = useViewFilter('DashboardView:salesSellerFilter', '');
  const [salesCategoryFilter, setSalesCategoryFilter] = useViewFilter('DashboardView:salesCategoryFilter', '');
  const [salesMonthFilter, setSalesMonthFilter] = useViewFilter('DashboardView:salesMonthFilter', '');
  const [salesHistoryStartDate, setSalesHistoryStartDate] = useState('');
  const [salesHistoryEndDate, setSalesHistoryEndDate] = useState('');
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [editingLayaway, setEditingLayaway] = useState<Layaway | null>(null);
  const [loadingLayaway,setLoadingLayaway]=useState<string|null>(null);
  const editRequest=useRef(0);useEffect(()=>()=>{editRequest.current++;},[]);
  const resolveLayaway=async(value:Layaway,done:(original:Layaway)=>void)=>{const request=++editRequest.current;if(!props.onResolveLayaway){done(value);return;}setLoadingLayaway(value.id);try{const original=await props.onResolveLayaway(value.id);if(editRequest.current===request)done(original);}catch{if(editRequest.current===request)alert('No se pudo cargar el apartado. Intenta nuevamente.');}finally{if(editRequest.current===request)setLoadingLayaway(null);}};
  const openLayaway=(value:Layaway)=>resolveLayaway(value,setEditingLayaway);

  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);
  const [priceVariationSellerFilters, setPriceVariationSellerFilters] = useViewFilter<string[]>('DashboardView:priceVariationSellerFilters', []);
  const [priceVariationPaymentMethodFilters, setPriceVariationPaymentMethodFilters] = useViewFilter<string[]>('DashboardView:priceVariationPaymentMethodFilters', []);
  const [chartYear, setChartYear] = useState(() => Number(bogotaDateKey(new Date()).slice(0, 4)));
  const [chartMetric, setChartMetric] = useState<'income' | 'sales'>('income');
  const [chartViewMode, setChartViewMode] = useState<'daily' | 'monthly' | 'all-months'>('monthly');
  const salesRangesKey = JSON.stringify(dashboardSalesRanges(startDate, endDate, salesMonthFilter, salesHistoryStartDate, salesHistoryEndDate));
  useEffect(() => { props.onSalesRangesChange?.(JSON.parse(salesRangesKey)); }, [salesRangesKey, props.onSalesRangesChange]);
  useEffect(() => {
    const previous = previousPeriod(startDate, endDate);
    props.onSummaryRangeChange?.({ start: previous ? toYYYYMMDD(previous.start) : startDate || '1900-01-01', end: endDate || bogotaDateKey(new Date()), year: chartYear });
  }, [startDate, endDate, chartYear, props.onSummaryRangeChange]);
  const [activeInsightId, setActiveInsightId] = useState<string | null>(null);
  const [isAIExpanded, setIsAIExpanded] = useState(false);
  const [activeAITab, setActiveAITab] = useState<'insights' | 'forecast' | 'clients' | 'query'>('insights');
  const [customAIQuery, setCustomAIQuery] = useState('');
  const [aiQueryResult, setAiQueryResult] = useState('');
  const [isAiQueryLoading, setIsAiQueryLoading] = useState(false);

  const calculateSaleProfit = (transaction: UnifiedSaleTransaction): number => {
    const itemsArray = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})) as CartItem[];
    const rawProfit = itemsArray.reduce((sum, item) => {
        if (!item || item.cost === undefined) return sum;
        return sum + ((item.price - item.cost) * item.quantity);
    }, 0);
    
    let totalCommission = 0;
    const paymentsArray = (Array.isArray(transaction.payments) ? transaction.payments : Object.values(transaction.payments || {})) as Payment[];
    
    if (paymentsArray && paymentsArray.length > 0) {
        paymentsArray.forEach(p => {
            if (p.method !== PaymentMethod.Bono) {
                const rate = COMMISSION_RATES[p.method as PaymentMethod];
                if (rate) totalCommission += (Number(p.amount) || 0) * rate;
            }
        });
    } else if ('paymentMethod' in transaction && transaction.paymentMethod) {
        const rate = COMMISSION_RATES[transaction.paymentMethod as PaymentMethod];
        if (rate) totalCommission += transaction.totalAmount * rate;
    }

    return rawProfit - totalCommission;
  };

  const renderPaymentMethods = (transaction: UnifiedSaleTransaction) => {
    const paymentsArray = (Array.isArray(transaction.payments) ? transaction.payments : Object.values(transaction.payments || {})) as Payment[];
    const methods = paymentsArray && paymentsArray.length > 0 
        ? [...new Set(paymentsArray.map(p => p.method))]
        : ('paymentMethod' in transaction && transaction.paymentMethod ? [transaction.paymentMethod] : []);

    if (methods.length === 0) return <span className="text-gray-500 dark:text-text-dark text-xs">N/A</span>;
    
    return (
        <div className="flex flex-wrap gap-1">
            {methods.map((method) => (
                <span key={method as string} className="px-2 py-1 text-[10px] font-bold rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 uppercase whitespace-nowrap">
                    {method as string}
                </span>
            ))}
        </div>
    );
  };

  const isWithinRange = useMemo(() => {
    if (!startDate || !endDate) return () => true; 
    const [startY, startM, startD] = startDate.split('-').map(Number);
    const start = new Date(startY, startM - 1, startD, 0, 0, 0, 0);
    const [endY, endM, endD] = endDate.split('-').map(Number);
    const end = new Date(endY, endM - 1, endD, 23, 59, 59, 999);
    return (dateString: string) => {
      if (!dateString) return false;
      const date = new Date(dateString);
      return date.getTime() >= start.getTime() && date.getTime() <= end.getTime();
    };
  }, [startDate, endDate]);

  const dashboardProductIdsKey = JSON.stringify([...new Set([...sales, ...layaways].filter(t => isWithinRange(t.createdAt)).flatMap(t => (Array.isArray(t.items) ? t.items : Object.values(t.items || {}) as CartItem[]).filter(Boolean).map(item => item.id)).filter(Boolean))].sort());
  const needsEditInventory = !!editingSale || !!editingLayaway;
  useEffect(() => { props.onInventoryRequest?.({ productIds: JSON.parse(dashboardProductIdsKey), full: needsEditInventory }); }, [dashboardProductIdsKey, needsEditInventory, props.onInventoryRequest]);
  const inventoryReportsPending = !!props.activityLoading || !!props.inventoryStatus && (props.inventoryStatus.loading || !!props.inventoryStatus.error);
  const inventoryReportMessage = props.inventoryStatus?.error || 'Cargando productos…';
  const inventoryEditReady = !props.onInventoryRequest || !!props.inventoryStatus?.editReady;

  const handleCustomAIQuery = async () => {
    if (!customAIQuery.trim() || isAiQueryLoading) return;
    setIsAiQueryLoading(true);
    setAiQueryResult('');
    try {
        const start = new Date(startDate + 'T00:00:00');
        const end = new Date(endDate + 'T23:59:59');
        const salesToAnalyze = (isAdmin && allSales) ? allSales : sales;
        const inventoryToAnalyze = (isAdmin && allInventory) ? allInventory : inventory;
        const filteredSales = salesToAnalyze.filter(s => { const d = new Date(s.createdAt); return d >= start && d <= end; });
        const dataForAI = {
            periodo: { inicio: startDate, fin: endDate },
            resumenPorTienda: stores.map(store => {
                const storeSales = filteredSales.filter(s => s.storeId === store.id);
                const storeInventory = inventoryToAnalyze.filter(p => p.storeId === store.id);
                const productsSold = new Map<string, { name: string, quantity: number, revenue: number }>();
                
                let totalUnitsSold = 0;
                const biweeklyUnits = { q1: 0, q2: 0 };
                const firstQuincenaEnd = new Date(start.getFullYear(), start.getMonth(), 15, 23, 59, 59);

                storeSales.forEach(sale => { 
                    const saleDate = new Date(sale.createdAt);
                    const items = (sale.items || []) as CartItem[];
                    items.forEach(item => { 
                        if(!item) return; 
                        totalUnitsSold += (item.quantity || 0);
                        if (saleDate <= firstQuincenaEnd) biweeklyUnits.q1 += (item.quantity || 0);
                        else biweeklyUnits.q2 += (item.quantity || 0);

                        const existing = productsSold.get(item.id); 
                        if (existing) { 
                            existing.quantity += item.quantity; 
                            existing.revenue += item.price * item.quantity; 
                        } else { 
                            productsSold.set(item.id, { name: item.name, quantity: item.quantity, revenue: item.price * item.quantity }); 
                        } 
                    }); 
                });
                
                return { 
                    nombreTienda: store.name, 
                    totalVentas: storeSales.reduce((sum, s) => sum + s.totalAmount, 0), 
                    totalUnidadesVendidas: totalUnitsSold,
                    unidadesPorQuincena: biweeklyUnits,
                    productosVendidos: Array.from(productsSold.values()).sort((a,b) => b.revenue - a.revenue).slice(0, 10), 
                    productosEstancados: storeInventory.filter(p => p.stock > 0 && !productsSold.has(p.id)).slice(0, 5).map(p => p.name) 
                };
            })
        };
        const result = await analyzeSalesData(dataForAI, customAIQuery);
        setAiQueryResult(result);
    } catch (e) { setAiQueryResult("Error al procesar la consulta. Intente nuevamente."); } finally { setIsAiQueryLoading(false); }
  };

  const aiInsights = useMemo(() => {
    if (!sales || !inventory || !purchases) return null;
    const startD = new Date(startDate + 'T00:00:00');
    const endD = new Date(endDate + 'T23:59:59');
    const periodLabel = `${startD.toLocaleDateString('es-CO', {day: 'numeric', month: 'short'})} - ${endD.toLocaleDateString('es-CO', {day: 'numeric', month: 'short'})}`;
    const daysInRange = Math.max(1, Math.ceil((endD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24)));
    const allSoldItems: Record<string, { quantity: number, createdAt: string }[]> = {};
    const hourCounts: Record<number, number> = {};
    const filteredTransactions = [...sales, ...layaways.filter(l => l.status !== 'cancelled')].filter(t => isWithinRange(t.createdAt));

    filteredTransactions.forEach(t => {
        const tDate = new Date(t.createdAt);
        const hour = tDate.getHours();
        hourCounts[hour] = (hourCounts[hour] || 0) + 1;
        const items = (Array.isArray(t.items) ? t.items : Object.values(t.items || {})) as CartItem[];
        items.forEach(item => { if (!item) return; if (!allSoldItems[item.id]) allSoldItems[item.id] = []; allSoldItems[item.id].push({ quantity: item.quantity, createdAt: t.createdAt }); });
    });

    const sortedHours = Object.entries(hourCounts).map(([hour, count]) => ({ hour: parseInt(hour), count })).sort((a, b) => b.count - a.count);
    const peak1 = sortedHours[0]; const peak2 = sortedHours[1];

    const insights = {
      period: periodLabel,
      peakHour1: peak1 ? { range: `${peak1.hour}:00 - ${peak1.hour + 1}:00`, count: peak1.count } : null,
      peakHour2: peak2 ? { range: `${peak2.hour}:00 - ${peak2.hour + 1}:00`, count: peak2.count } : null,
      highVelocity: [] as any[], 
      trending: [] as { id: string, name: string, quantity: number, context: string }[],
      restock: [] as { id: string, name: string, stock: number, velocity: number, daysLeft: number, lostSalesPotential?: number }[],
      stagnant: [] as { id: string, name: string, stock: number, cost: number, price: number, suggestedPrice: number, discount: number }[],
      atRisk: [] as { id: string, name: string, stock: number, soldQty: number, cost: number, price: number, suggestedPrice: number, discount: number }[]
    };

    inventory.forEach(p => {
      if (p.isDisabled) return;
      const soldInPeriod = (allSoldItems[p.id] || []).reduce((sum, s) => sum + s.quantity, 0);
      const unitsPerDay = soldInPeriod / daysInRange;
      
      if (unitsPerDay >= 0.7 || (p.stock === 0 && soldInPeriod > 0)) {
          insights.highVelocity.push({
              id: p.id,
              name: p.name,
              soldSinceQty: soldInPeriod,
              daysElapsed: daysInRange,
              unitsPerDay: unitsPerDay,
              isSoldOut: p.stock === 0,
              urgency: (p.stock === 0) ? 'critical' : (p.stock <= 2 ? 'high' : 'medium'),
              stockRemaining: p.stock,
              period: periodLabel
          });
      }

      if (soldInPeriod >= 5) insights.trending.push({ id: p.id, name: p.name, quantity: soldInPeriod, context: `Ventas sólidas: ${soldInPeriod} uds en el rango seleccionado.` });

      if (soldInPeriod >= 2) {
          if (p.stock === 0) {
              const lastSale = (allSoldItems[p.id] || []).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
              const daysSinceOut = lastSale ? Math.floor((new Date().getTime() - new Date(lastSale.createdAt).getTime()) / (1000 * 60 * 60 * 24)) : 0;
              const lostSales = Math.floor(unitsPerDay * daysSinceOut);
              if (daysSinceOut < 30) {
                  insights.restock.push({ id: p.id, name: p.name, stock: p.stock, velocity: soldInPeriod, daysLeft: 0, lostSalesPotential: lostSales });
              }
          } else if (p.stock <= 3) {
              insights.restock.push({ id: p.id, name: p.name, stock: p.stock, velocity: soldInPeriod, daysLeft: Math.floor(p.stock / (unitsPerDay || 1)) });
          }
      }

      if (daysInRange >= 15 && p.stock >= 5 && soldInPeriod === 0) {
        const productPurchases = purchases.filter(purch => purch.productId === p.id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        const lastPurchaseDate = productPurchases.length > 0 ? new Date(productPurchases[0].createdAt) : null;
        if (lastPurchaseDate && (today.getTime() - lastPurchaseDate.getTime()) / (1000 * 60 * 60 * 24) > 15) {
            const idealDiscount = 0.25; 
            let suggestedPrice = Math.round(p.price * (1 - idealDiscount));
            if (suggestedPrice < p.cost) suggestedPrice = p.cost; 
            insights.stagnant.push({ id: p.id, name: p.name, stock: p.stock, cost: p.cost, price: p.price, suggestedPrice, discount: Math.round(((p.price - suggestedPrice) / p.price) * 100) });
        }
      }
    });

    insights.highVelocity.sort((a, b) => (a.urgency === 'critical' ? 0 : 1) - (b.urgency === 'critical' ? 0 : 1) || b.unitsPerDay - a.unitsPerDay);
    insights.trending.sort((a, b) => b.quantity - a.quantity);
    insights.restock.sort((a, b) => (a.lostSalesPotential || 0) > (b.lostSalesPotential || 0) ? -1 : 1);
    return insights;
  }, [sales, inventory, purchases, layaways, startDate, endDate, isWithinRange]);

  const setDateRange = (start: Date, end: Date) => { setStartDate(toYYYYMMDD(start)); setEndDate(toYYYYMMDD(end)); };
  const setToday = () => setDateRange(new Date(), new Date());
  const setYesterday = () => { const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1); setDateRange(yesterday, yesterday); };
  const setLast7Days = () => { const end = new Date(); const start = new Date(); start.setDate(end.getDate() - 6); setDateRange(start, end); };
  const setThisMonth = () => { const end = new Date(); const start = new Date(end.getFullYear(), end.getMonth(), 1); setDateRange(start, end); };
  const handlePreviousDay = () => { const currentDate = new Date(startDate + 'T12:00:00'); currentDate.setDate(currentDate.getDate() - 1); setDateRange(currentDate, currentDate); };
  const handleNextDay = () => { const currentDate = new Date(endDate + 'T12:00:00'); currentDate.setDate(currentDate.getDate() + 1); setDateRange(currentDate, currentDate); };
  const isNextDayDisabled = useMemo(() => { const today = new Date(); today.setHours(0, 0, 0, 0); const currentSelectionEnd = new Date(endDate + 'T12:00:00'); currentSelectionEnd.setHours(0, 0, 0, 0); return currentSelectionEnd >= today; }, [endDate]);

    const metricsForCurrentStore = useMemo(() => {
        let totalDirectSalesValue = 0;
        let salesCollected = 0;
        let totalUnitsSold = 0;
        let totalGiftUnits = 0;
        let totalProfit = 0;
        let totalCogs = 0;
        const unitsBySeller: { [key: string]: number } = {};

        // Calculate Operating Expenses
        const EXCLUDED_OPERATING_CATEGORIES = ['MERCANCIA', 'COMPRA MERCANCIA', 'INVENTARIO', 'ACTIVOS', 'INVERSION'];
        const totalExpenses = (expenses || []).filter(e => {
            const isStoreMatch = !currentStore?.id || e.storeId === currentStore.id;
            if (!isStoreMatch || !isWithinRange(e.date)) return false;
            const cat = (e.category || '').toUpperCase();
            return !EXCLUDED_OPERATING_CATEGORIES.some(ex => cat.includes(ex));
        }).reduce((sum, e) => sum + e.amount, 0);

        // 1. Unidades vendidas y COGS: Basado en CREACIÓN (como el reporte diario)
        // Pero excluyendo ventas que vienen de apartados para no duplicar unidades
        const transactionsForUnits = [
            ...sales.filter(s => !s.layawayId), 
            ...layaways.filter(l => l.status !== 'cancelled' && l.status !== 'pre-order')
        ].filter(t => (!currentStore?.id || t.storeId === currentStore.id) && isWithinRange(t.createdAt));

        transactionsForUnits.forEach(t => {
            const items = (Array.isArray(t.items) ? t.items : Object.values(t.items || {})) as CartItem[];
            
            // Exclude gift products (price 0) from sales units
            const saleItems = items.filter(item => item && (item.price || 0) > 0);
            const giftItems = items.filter(item => item && (item.price || 0) === 0);
            
            const tUnits = saleItems.reduce((sum, item) => sum + (item?.quantity || 0), 0);
            const tGifts = giftItems.reduce((sum, item) => sum + (item?.quantity || 0), 0);
            
            totalUnitsSold += tUnits;
            totalGiftUnits += tGifts;
            
            const seller = t.seller;
            unitsBySeller[seller] = (unitsBySeller[seller] || 0) + tUnits;
        });

        // 2. Ingresos y Utilidad: Basado en PAGOS (como el reporte diario)
        const allTransactionsForRevenue = [...sales.filter(s => !s.layawayId), ...layaways.filter(l => l.status !== 'cancelled')];
        const uniqueInvoicesInRange = new Set<string>();

        allTransactionsForRevenue.filter(t => !currentStore?.id || t.storeId === currentStore.id).forEach(t => {
            const payments = (Array.isArray(t.payments) ? t.payments : Object.values(t.payments || {})) as Payment[];
            const items = (Array.isArray(t.items) ? t.items : Object.values(t.items || {})) as CartItem[];
            
            // Exclude internal gift products from COGS calculations if needed (usually cost still counts, but user says ignore them everywhere)
            // But they were ALREADY filtered out from profit because price is 0. 
            // The user says "no debe sumar en el cierre ni en nómina ni en ninguna parte donde puedan afectar"
            const saleItems = items.filter(item => item && (item.price || 0) > 0);
            
            const totalTransactionAmount = Math.max(t.totalAmount, 1);
            const totalTransactionCost = saleItems.reduce((sum, item) => sum + ((item?.cost || 0) * (item?.quantity || 0)), 0);
            const rawTransactionProfit = saleItems.reduce((sum, item) => sum + (((item.price || 0) - (item.cost || 0)) * (item.quantity || 0)), 0) - ('discountAmount' in t ? (Number(t.discountAmount) || 0) : 0);

            payments.forEach(p => {
                if (isWithinRange(p.date)) {
                    const amount = Number(p.amount) || 0;
                    const ratio = amount / totalTransactionAmount;
                    
                    if (p.method !== PaymentMethod.Bono) {
                        totalDirectSalesValue += amount;
                        salesCollected += amount;
                        uniqueInvoicesInRange.add(t.id);
                        
                        // Profit & COGS (Payment based)
                        const rate = COMMISSION_RATES[p.method as PaymentMethod] || 0;
                        const pCommission = amount * rate;
                        
                        totalProfit += (rawTransactionProfit * ratio) - pCommission;
                        totalCogs += (totalTransactionCost * ratio);
                    }
                }
            });
        });

        // Cash movements are shown as received money; external collections are not profit.
        const revenueAdjustments = allIncidents.filter(i => 
            (!currentStore?.id || i.storeId === currentStore.id) && 
            isWithinRange(i.createdAt) &&
            (i.type === IncidentType.RECAUDO || (i.type === IncidentType.CASH_ADJUSTMENT && i.adjustmentType === 'income')) &&
            i.status !== IncidentStatus.PENDIENTE_APROBACION
        );

        revenueAdjustments.forEach(adj => {
            totalDirectSalesValue += (adj.adjustmentAmount || 0);
            if (adj.type !== IncidentType.RECAUDO) totalProfit += (adj.adjustmentAmount || 0); // External collections enter cash but are not store profit.
        });

        const sortedUnitsBySeller = Object.entries(unitsBySeller)
            .map(([sellerName, units]) => ({ sellerName, units: Number(units.toFixed(2)) }))
            .sort((a, b) => b.units - a.units);

        const transactionCount = uniqueInvoicesInRange.size;
        const averageTicketSize = transactionCount > 0 ? salesCollected / transactionCount : 0;
        const unitsPerTransaction = transactionCount > 0 ? totalUnitsSold / transactionCount : 0;
        const grossMarginPercent = salesCollected > 0 ? (salesCollected - totalCogs) / salesCollected * 100 : 0;
        const totalInventoryValue = inventory.reduce((sum, p) => sum + ((Number(p.cost) || 0) * ownedInventoryUnits(p)), 0);
        const netProfit = totalProfit - totalExpenses;

        return { 
            totalUnitsSold: Math.round(totalUnitsSold),
            salesCollected,
            transactionCount,
            unitsPerTransaction,
            grossMarginPercent, 
            totalGiftUnits: Math.round(totalGiftUnits),
            totalProfit, 
            averageTicketSize, 
            totalInventoryValue, 
            unitsBySeller: sortedUnitsBySeller, 
            totalDirectSalesValue, 
            totalExpenses, 
            totalCogs, 
            netProfit 
        };
    }, [sales, layaways, inventory, expenses, allIncidents, currentStore?.id, isWithinRange]);
  
  const cashBreakdown = useMemo(() => {
    const cashLikeMethods = [PaymentMethod.Efectivo];
    const currentStoreId = currentStore?.id;
    if (!currentStoreId) return null;
    const salesCash = sales.filter(sale => !sale.layawayId).flatMap(sale => (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[]).filter(p => p && isWithinRange(p.date) && cashLikeMethods.includes(p.method)).reduce((sum, p) => sum + p.amount, 0);
    const layawaysCash = layaways.flatMap(l => (Array.isArray(l.payments) ? l.payments : Object.values(l.payments || {})) as Payment[]).filter(p => p && isWithinRange(p.date) && cashLikeMethods.includes(p.method)).reduce((sum, p) => sum + p.amount, 0);
    const cashIncidents = allIncidents.filter(i => i.storeId === currentStoreId && isWithinRange(i.createdAt) && i.type === IncidentType.CASH_ADJUSTMENT && (i.paymentMethod ? i.paymentMethod === PaymentMethod.Efectivo : true) && !i.description.includes('Excedente pagado') && i.status !== IncidentStatus.PENDIENTE_APROBACION);
    const totalIncomeAdjustments = cashIncidents.filter(i => i.adjustmentType === 'income').reduce((sum, i) => sum + (i.adjustmentAmount || 0), 0);
    const totalExpenseAdjustments = cashIncidents.filter(i => i.adjustmentType === 'expense').reduce((sum, i) => sum + (i.adjustmentAmount || 0), 0);
    const exchangeSurplusesCashList = allIncidents.filter(i => i.storeId === currentStoreId && isWithinRange(i.createdAt) && i.type === IncidentType.PRODUCT_EXCHANGE && i.paymentMethod === PaymentMethod.Efectivo && (i.adjustmentAmount || 0) > 0 && i.status !== IncidentStatus.PENDIENTE_APROBACION);
    const totalExchangeSurplusesCash = exchangeSurplusesCashList.reduce((sum, i) => sum + (i.adjustmentAmount || 0), 0);
    // Los recaudos Sistecredito representan dinero que entra físicamente a caja.
    // Se muestran aparte para control, pero también deben formar parte del efectivo neto,
    // igual que en Conciliación Financiera.
    const totalSistecreditoCollections = sumCashCollections(allIncidents, currentStoreId, isWithinRange);
    return { salesCash, layawaysCash, totalExchangeSurplusesCash, totalSistecreditoCollections, incomeAdjustments: cashIncidents.filter(i => i.adjustmentType === 'income'), expenseAdjustments: cashIncidents.filter(i => i.adjustmentType === 'expense'), exchangeSurpluses: exchangeSurplusesCashList, netTotal: salesCash + layawaysCash + totalExchangeSurplusesCash + totalSistecreditoCollections + totalIncomeAdjustments - totalExpenseAdjustments };
  }, [sales, layaways, allIncidents, currentStore?.id, isWithinRange]);

  const loadedPaymentLedger = useMemo(() => {
    const allPayments: UnifiedTransaction[] = [];
    const currentStoreId = currentStore?.id;
    sales.forEach(sale => {
      const paymentsArray: Payment[] = (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[];
      if (!sale.layawayId && paymentsArray) {
        paymentsArray.forEach((payment, index) => {
          if (payment) {
            const items = (Array.isArray(sale.items) ? sale.items : Object.values(sale.items || {})) as CartItem[];
            const isVoucherSale = items.length > 0 && items.some(i => i && i.id && i.id.startsWith('voucher-'));
            const typeLabel: UnifiedTransaction['type'] = isVoucherSale ? 'Venta de Bono' : 'Venta';
            allPayments.push({
              id: `${sale.id}-${index}`,
              date: payment.date,
              type: typeLabel,
              invoiceNumber: sale.invoiceNumber,
              details: items.map(i => `${i.quantity}x ${i.name}`).join(', '),
              customer: sale.customerName,
              seller: payment.seller,
              paymentMethod: payment.method,
              amount: Number(payment.amount)
            });
          }
        });
      }
    });
    layaways.forEach(layaway => { const paymentsArray: Payment[] = (Array.isArray(layaway.payments) ? layaway.payments : Object.values(layaway.payments || {})) as Payment[]; paymentsArray.forEach((payment, index) => { if (payment) { allPayments.push({ id: `${layaway.id}-${index}`, date: payment.date, type: 'Abono', invoiceNumber: layaway.invoiceNumber, details: index === 0 ? `Abono inicial para #${layaway.invoiceNumber}` : `Pago a abono #${layaway.invoiceNumber}`, customer: layaway.customerName, seller: payment.seller, paymentMethod: payment.method, amount: Number(payment.amount) }); } }); });
    allIncidents.forEach(incident => {
      if (incident.storeId === currentStoreId) {
        if (incident.status === IncidentStatus.PENDIENTE_APROBACION) return;

        if (incident.type === IncidentType.PRODUCT_EXCHANGE) {
          if ((incident.adjustmentAmount || 0) > 0 && incident.paymentMethod) {
            allPayments.push({
              id: incident.id,
              date: incident.createdAt,
              type: 'Excedente Cambio',
              invoiceNumber: incident.originalSaleInvoiceNumber || '-',
              details: incident.description || `Excedente por cambio de factura #${incident.originalSaleInvoiceNumber || '-'}`,
              customer: incident.customerName || 'N/A',
              seller: incident.sellerName,
              paymentMethod: incident.paymentMethod,
              amount: Number(incident.adjustmentAmount) || 0
            });
          }
          return;
        }

        if (incident.type === IncidentType.CASH_ADJUSTMENT && incident.description.includes('Excedente pagado')) return;

        const isIncome = (incident.type === IncidentType.RECAUDO || incident.type === IncidentType.ADDITIONAL_INCOME || (incident.type === IncidentType.CASH_ADJUSTMENT && incident.adjustmentType === 'income'));
        let paymentMethod: PaymentMethod | string | undefined = incident.paymentMethod;
        let type: UnifiedTransaction['type'] = 'Ajuste de Efectivo';
        if (incident.type === IncidentType.RECAUDO) {
          type = 'Recaudo Sistecredito';
          paymentMethod = 'Recaudo Sistecredito';
        } else if (incident.type === IncidentType.ADDITIONAL_INCOME) {
          type = 'Ingreso Adicional';
        }
        if (isIncome && paymentMethod && (incident.adjustmentAmount || 0) > 0) {
          allPayments.push({
            id: incident.id,
            date: incident.createdAt,
            type: type,
            invoiceNumber: incident.originalSaleInvoiceNumber || '-',
            details: incident.description,
            customer: incident.customerName || 'N/A',
            seller: incident.sellerName,
            paymentMethod: paymentMethod!,
            amount: incident.adjustmentAmount || 0
          });
        }
      }
    });
    
    return allPayments;
  }, [sales, layaways, allIncidents, currentStore?.id]);

  const detailedReportData = useMemo(() => {
    const totalsByMethod: { [key: string]: number } = {};
    const commissionsByMethod: { [key: string]: number } = {};
    const allPayments = loadedPaymentLedger.filter(payment => isWithinRange(payment.date));
    allPayments.forEach((p: UnifiedTransaction) => { 
        const methodKey = String(p.paymentMethod);
        const amountValue: number = Number(p.amount) || 0;
        const currentTotalValue: number = Number(totalsByMethod[methodKey]) || 0;
        totalsByMethod[methodKey] = currentTotalValue + amountValue; 
        const rate = COMMISSION_RATES[p.paymentMethod as PaymentMethod]; 
        if (rate !== undefined) {
            const currentCommissionValue: number = Number(commissionsByMethod[methodKey]) || 0;
            commissionsByMethod[methodKey] = currentCommissionValue + (amountValue * rate); 
        }
    });

    allPayments.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const filteredTransactions = paymentMethodFilter.length > 0 ? allPayments.filter(p => paymentMethodFilter.includes(String(p.paymentMethod))) : allPayments;
    const groupedTransactions: { [date: string]: { total: number; items: UnifiedTransaction[] } } = {};
    filteredTransactions.forEach(t => { const dateKey = new Date(t.date).toLocaleDateString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit' }); if (!groupedTransactions[dateKey]) groupedTransactions[dateKey] = { total: 0, items: [] }; if (isPeriodIncome(t.paymentMethod)) groupedTransactions[dateKey].total += t.amount; groupedTransactions[dateKey].items.push(t); });
    
    // Sort grouped transactions by date for the detailed report
    const sortedGroups = Object.entries(groupedTransactions).sort((a, b) => {
        // Use the date from the first item to compare effectively
        const dateA = new Date(a[1].items[0].date).getTime();
        const dateB = new Date(b[1].items[0].date).getTime();
        return dateB - dateA; // Descending order (recent first)
    });

    return { totalsByMethod, commissionsByMethod, allPayments, filteredTransactions, sortedGroups };
  }, [loadedPaymentLedger, isWithinRange, paymentMethodFilter]);

  const totalPeriodIncome = useMemo(() => Object.entries(detailedReportData.totalsByMethod).reduce((sum, [method, total]) => isPeriodIncome(method) ? sum + (total as number) : sum, 0), [detailedReportData.totalsByMethod]);
  const totalRecaudos = useMemo(() => (detailedReportData.totalsByMethod['Recaudo Sistecredito'] as number) || 0, [detailedReportData.totalsByMethod]);

  // Mismo rango de días inmediatamente anterior; solo usa datos ya cargados.
  const previousPeriodIncome = useMemo(() => {
    const range = previousPeriod(startDate, endDate);
    if (!range) return null;
    const { start: previousStart, end: previousEnd } = range;
    if (props.monthlySummary?.ready && !props.monthlySummary.loading && !props.monthlySummary.error) return { total: props.monthlySummary.total(toYYYYMMDD(previousStart), toYYYYMMDD(previousEnd)).income, start: previousStart.toLocaleDateString("es-CO"), end: previousEnd.toLocaleDateString("es-CO") };
    const inPrevious = (date: string) => {
      const time = new Date(date).getTime();
      return time >= previousStart.getTime() && time <= previousEnd.getTime();
    };
    let total = 0;
    for (const sale of sales) {
      if (sale.layawayId) continue;
      const payments = (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[];
      for (const payment of payments) if (payment && payment.method !== PaymentMethod.Bono && inPrevious(payment.date)) total += Number(payment.amount) || 0;
    }
    for (const layaway of layaways) {
      const payments = (Array.isArray(layaway.payments) ? layaway.payments : Object.values(layaway.payments || {})) as Payment[];
      for (const payment of payments) if (payment && payment.method !== PaymentMethod.Bono && inPrevious(payment.date)) total += Number(payment.amount) || 0;
    }
    const storeId = currentStore?.id;
    for (const incident of allIncidents) {
      if (incident.storeId !== storeId || !inPrevious(incident.createdAt) || incident.status === IncidentStatus.PENDIENTE_APROBACION) continue;
      if (incident.type === IncidentType.CASH_ADJUSTMENT && (incident.description || '').includes('Excedente pagado')) continue;
      const valid = (incident.type === IncidentType.PRODUCT_EXCHANGE && !!incident.paymentMethod)
        || incident.type === IncidentType.RECAUDO
        || incident.type === IncidentType.ADDITIONAL_INCOME
        || (incident.type === IncidentType.CASH_ADJUSTMENT && incident.adjustmentType === 'income');
      if (valid && (incident.type === IncidentType.RECAUDO || (incident.paymentMethod && isPeriodIncome(incident.paymentMethod))) && (incident.adjustmentAmount || 0) > 0) total += Number(incident.adjustmentAmount) || 0;
    }
    return { total, start: previousStart.toLocaleDateString('es-CO'), end: previousEnd.toLocaleDateString('es-CO') };
  }, [startDate, endDate, sales, layaways, allIncidents, currentStore?.id, props.monthlySummary]);

  const togglePaymentMethodFilter = (method: string) => {
    setPaymentMethodFilter(prev => 
      prev.includes(method) ? prev.filter(m => m !== method) : [...prev, method]
    );
  };

  const getDayTotalForFilteredMethods = (items: UnifiedTransaction[]) => {
      return items
        .filter(t => paymentMethodFilter.length === 0 || paymentMethodFilter.includes(String(t.paymentMethod)))
        .filter(t => isPeriodIncome(t.paymentMethod))
        .reduce((sum, item) => sum + item.amount, 0);
  };

  const priceVariationReportData = useMemo(() => {
    const reportItems: PriceVariationItem[] = [];
    sales.forEach(sale => {
      if (isWithinRange(sale.createdAt) && sale.items) {
        const paymentMethods = sale.payments && sale.payments.length > 0 ? [...new Set(sale.payments.map(p => p.method))] : (sale.paymentMethod ? [sale.paymentMethod] : []);
        const items = (Array.isArray(sale.items) ? sale.items : Object.values(sale.items || {})) as CartItem[];
        items.forEach(item => {
          if (!item || (item.price || 0) === 0) return;
          const productInInventory = inventory.find(p => p.id === item.id);
          if (!productInInventory) return;

          // Resolve authorized system price taking into account promotional prices:
          const hasItemPromo = item.discountPrice !== undefined && item.discountPrice > 0;
          const hasInventoryPromo = productInInventory.discountPrice !== undefined && productInInventory.discountPrice > 0;
          
          let officialSystemPrice = productInInventory.price;
          let isPromo = false;

          if (hasItemPromo) {
            officialSystemPrice = item.discountPrice!;
            isPromo = item.discountPrice !== (item.basePrice || productInInventory.price);
          } else if (hasInventoryPromo && (item.price <= productInInventory.discountPrice! || item.price < productInInventory.price)) {
            officialSystemPrice = productInInventory.discountPrice!;
            isPromo = productInInventory.discountPrice !== productInInventory.price;
          }

          const variation = item.price - officialSystemPrice;
          const totalVariation = variation * item.quantity;

          reportItems.push({
            id: `${sale.id}-${item.id}`,
            date: sale.createdAt,
            invoiceNumber: sale.invoiceNumber,
            productName: isPromo ? `${item.name} 🏷️ (Promo)` : item.name,
            seller: sale.seller,
            soldPrice: item.price,
            currentPrice: officialSystemPrice,
            variation: variation,
            quantity: item.quantity,
            totalVariation: totalVariation,
            status: variation > 0 ? 'markup' : (variation < 0 ? 'discount' : 'normal'),
            paymentMethods: paymentMethods
          });
        });
      }
    });
    const filteredItems = reportItems.filter(item => (priceVariationSellerFilters.length > 0 ? priceVariationSellerFilters.includes(item.seller) : true) && (priceVariationPaymentMethodFilters.length > 0 ? item.paymentMethods.some(m => priceVariationPaymentMethodFilters.includes(String(m))) : true));
    const summary = filteredItems.reduce((acc, item) => { if (item.totalVariation > 0) acc.totalMarkup += item.totalVariation; else if (item.totalVariation < 0) acc.totalDiscount += item.totalVariation; return acc; }, { totalMarkup: 0, totalDiscount: 0 });
    return { items: filteredItems.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()), summary: { ...summary, netDifference: summary.totalMarkup + summary.totalDiscount } };
  }, [sales, inventory, isWithinRange, priceVariationSellerFilters, priceVariationPaymentMethodFilters]);

  const categoryReport = useMemo(() => {
    const allTransactions = [...sales.filter(s => isWithinRange(s.createdAt)), ...layaways.filter(l => isWithinRange(l.createdAt))];
    const categoryData: { [key: string]: { totalSales: number; totalUnits: number, products: Record<string, {name: string, qty: number, revenue: number}> } } = {};
    allTransactions.forEach(transaction => { 
        const itemsArray = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})) as CartItem[];
        itemsArray.forEach((item: CartItem) => { 
            if (!item) return; 
            const categoryId = item.categoryId; 
            if (!categoryData[categoryId]) {
                categoryData[categoryId] = { totalSales: 0, totalUnits: 0, products: {} }; 
            }
            const price = Number(item.price) || 0;
            const quantity = Number(item.quantity) || 0;
            categoryData[categoryId].totalSales += price * quantity; 
            categoryData[categoryId].totalUnits += quantity; 
            if (!categoryData[categoryId].products[item.id]) {
                categoryData[categoryId].products[item.id] = { name: item.name, qty: 0, revenue: 0 }; 
            }
            categoryData[categoryId].products[item.id].qty += quantity; 
            categoryData[categoryId].products[item.id].revenue += price * quantity; 
        }); 
    });
    return Object.entries(categoryData).map(([categoryId, data]) => ({ 
        categoryId, 
        categoryName: categories.find(c => c.id === categoryId)?.name || 'Sin Categoría', 
        ...data, 
        productList: Object.values(data.products).sort((a, b) => b.qty - a.qty) 
    })).sort((a, b) => b.totalSales - a.totalSales);
  }, [sales, layaways, categories, isWithinRange]);

    const topProductsReport = useMemo(() => {
        const allTransactions = [...sales.filter(s => isWithinRange(s.createdAt)), ...layaways.filter(l => isWithinRange(l.createdAt))];
        const productData: { [key: string]: { totalUnits: number; totalSales: number } } = {};
        allTransactions.forEach(transaction => { 
            const itemsArray = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})) as CartItem[];
            itemsArray.forEach((item: CartItem) => { 
                if (!item) return; 
                const productId = item.id; 
                if (!productData[productId]) {
                    productData[productId] = { totalUnits: 0, totalSales: 0 }; 
                }
                const price = Number(item.price) || 0;
                const quantity = Number(item.quantity) || 0;
                productData[productId].totalUnits += quantity; 
                productData[productId].totalSales += price * quantity; 
            }); 
        });
        return Object.entries(productData).map(([productId, data]) => ({ productId, productName: inventory.find(p => p.id === productId)?.name || 'Producto Desconocido', ...data })).sort((a, b) => b.totalUnits - a.totalUnits).slice(0, 10);
    }, [sales, layaways, inventory, isWithinRange]);
    
    const forecastAnalysis = useMemo(() => {
        const now = new Date(); const currentDay = now.getDate(); const totalDaysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1); const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
        const firstQuincenaEnd = new Date(now.getFullYear(), now.getMonth(), 15, 23, 59, 59);
        
        let totalPaymentsThisMonth = 0;
        let currentUnitsSold = 0;
        let q1Units = 0;
        let q2Units = 0;

        sales.forEach(sale => { 
            const payments = (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[]; 
            if (payments) { 
                payments.forEach(p => { 
                    const paymentDate = new Date(p.date); 
                    if (paymentDate >= startOfMonth && paymentDate <= endOfMonth) totalPaymentsThisMonth += Number(p.amount); 
                }); 
            } else if (sale.paymentMethod && !sale.layawayId) { 
                const saleDate = new Date(sale.createdAt); 
                if (saleDate >= startOfMonth && saleDate <= endOfMonth) totalPaymentsThisMonth += sale.totalAmount; 
            } 

            const createdAt = new Date(sale.createdAt);
            if (createdAt >= startOfMonth && createdAt <= endOfMonth) {
                const items = (Array.isArray(sale.items) ? sale.items : Object.values(sale.items || {})) as CartItem[];
                const units = items.reduce((sum, item) => sum + (item.quantity || 0), 0);
                currentUnitsSold += units;
                if (createdAt <= firstQuincenaEnd) q1Units += units;
                else q2Units += units;
            }
        });

        layaways.forEach(layaway => { 
            const payments = (Array.isArray(layaway.payments) ? layaway.payments : Object.values(layaway.payments || {})) as Payment[]; 
            if (payments) { 
                payments.forEach(p => { 
                    const paymentDate = new Date(p.date); 
                    if (paymentDate >= startOfMonth && paymentDate <= endOfMonth) totalPaymentsThisMonth += Number(p.amount); 
                }); 
            } 
        });

        const dailyAverage = currentDay > 0 ? totalPaymentsThisMonth / currentDay : 0;
        const dailyUnitsAverage = currentDay > 0 ? currentUnitsSold / currentDay : 0;
        const projectedTotal = dailyAverage * totalDaysInMonth;
        const projectedUnits = Math.round(dailyUnitsAverage * totalDaysInMonth);

        return { 
            currentTotal: totalPaymentsThisMonth, 
            projectedTotal,
            ambitiousTotal: projectedTotal * 1.15,
            eliteTotal: projectedTotal * 1.30,
            currentUnits: currentUnitsSold,
            projectedUnits,
            ambitiousUnits: Math.round(projectedUnits * 1.15),
            eliteUnits: Math.round(projectedUnits * 1.30),
            q1Units,
            q2Units,
            dailyAverage, 
            monthProgress: (currentDay / totalDaysInMonth) * 100, 
            daysRemaining: totalDaysInMonth - currentDay, 
            incentives: [
                { tier: 'BASE', target: projectedTotal, reward: 'Bono Standard', units: projectedUnits },
                { tier: 'AMBICIOSA', target: projectedTotal * 1.15, reward: 'Incentivo 15% + Día Libre', units: Math.round(projectedUnits * 1.15) },
                { tier: 'ÉLITE', target: projectedTotal * 1.30, reward: 'Mega-Incentivo 30% + Premio Especial', units: Math.round(projectedUnits * 1.30) }
            ],
            strategies: currentDay <= 10 ? [{ title: "Impulso Inicial", desc: "Contacta a los 5 mejores clientes del mes pasado para mostrar novedades.", type: "marketing" as const }, { title: "Exhibición", desc: "Rota los maniquíes y vitrina para dar sensación de novedad total.", type: "sales" as const }, { title: "Metas Claras", desc: "Asegúrate que cada vendedor conozca su meta diaria para este mes.", type: "admin" as const }] : (currentDay <= 20 ? [{ title: "Movimiento de Stock", desc: "Identifica los 3 productos menos vendidos y ármalos en outfits atractivos.", type: "sales" as const }, { title: "Activación de Clientes", desc: "Envía mensajes de 'Te extrañamos' a clientes que no han venido en 2 meses.", type: "marketing" as const }, { title: "Revisión de Inventario", desc: "Haz un conteo rápido de las categorías más vendidas para evitar quiebres.", type: "admin" as const }] : [{ title: "Cierre de Mes", desc: "Enfócate en cerrar los abonos pendientes para sumar al flujo de caja.", type: "sales" as const }, { title: "Liquidación Express", desc: "Si la meta está lejos, considera una promo flash de fin de semana.", type: "marketing" as const }, { title: "Pre-Venta", desc: "Ofrece apartar prendas de la próxima colección para asegurar ventas futuras.", type: "sales" as const }]) 
        };
    }, [sales, layaways]);

  const churnAnalysis = useMemo(() => {
    const today = new Date(); const customerMap = new Map<string, { name: string; phone: string; lastPurchaseDate: Date; totalSpent: number; purchaseCount: number; paymentMethods: Record<string, number>; }>();
    const processTransaction = (customerName: string, customerPhone: string, date: string, amount: number, payments?: Payment[], paymentMethod?: string) => { 
      if (!customerName || customerName === 'Cliente Mostrador' || !customerPhone || customerPhone.length < 10) return; 
      const key = `${(customerName || '').toLowerCase()}-${customerPhone || ''}`; 
      const existing = customerMap.get(key); 
      const transactionDate = new Date(date); 
      const methodsUsed: string[] = []; 
      if (payments) payments.forEach(p => methodsUsed.push(p.method)); 
      else if (paymentMethod) methodsUsed.push(paymentMethod); 
      if (existing) { 
        existing.lastPurchaseDate = transactionDate > existing.lastPurchaseDate ? transactionDate : existing.lastPurchaseDate; 
        existing.totalSpent += amount; 
        existing.purchaseCount += 1; 
        methodsUsed.forEach(m => { existing.paymentMethods[m] = (existing.paymentMethods[m] || 0) + 1; }); 
      } else { 
        const initialMethods: Record<string, number> = {}; 
        methodsUsed.forEach(m => initialMethods[m] = 1); 
        customerMap.set(key, { name: customerName, phone: customerPhone, lastPurchaseDate: transactionDate, totalSpent: amount, purchaseCount: 1, paymentMethods: initialMethods }); 
      } 
    };
    sales.filter(s => !s.layawayId).forEach(sale => processTransaction(sale.customerName, sale.customerPhone, sale.createdAt, sale.totalAmount, sale.payments, sale.paymentMethod));
    layaways.filter(l => l.status === 'completed').forEach(layaway => processTransaction(layaway.customerName, layaway.customerPhone, layaway.createdAt, layaway.totalAmount, layaway.payments));
    return Array.from(customerMap.values()).filter(c => ((today.getTime() - c.lastPurchaseDate.getTime()) / (1000 * 60 * 60 * 24)) > 45 && c.purchaseCount > 1).map(c => { let preferredMethod = 'Desconocido'; let maxCount = 0; Object.entries(c.paymentMethods).forEach(([method, count]) => { if (count > maxCount) { maxCount = count; preferredMethod = method; } }); return { ...c, daysSince: Math.floor((today.getTime() - c.lastPurchaseDate.getTime()) / (1000 * 60 * 60 * 24)), preferredMethod }; }).sort((a, b) => b.totalSpent - a.totalSpent).slice(0, 20);
  }, [sales, layaways]);

  const salesChartData = useMemo(() => {
    if (props.monthlySummary) {
      const summary = props.monthlySummary;
      const field = chartMetric === 'income' ? 'income' : 'sales';
      if (chartViewMode === 'daily') return summary.days.filter(d => d.date! >= startDate && d.date! <= endDate).map(d => ({ label: d.date!, total: d[field], partialTotal: d[field] }));
      const cutoff = Number(bogotaDateKey(new Date()).slice(-2));
      return completeChartYear(summary.months.map(month => ({ label: month.month, total: Object.values(month.days).reduce((sum: number, day: any) => sum + (day[field] || 0), 0) as number, partialTotal: Object.entries(month.days).reduce((sum, [date, day]: [string, any]) => sum + (Number(date.slice(-2)) <= cutoff ? day[field] || 0 : 0), 0) })), chartYear);
    }
    if (chartMetric === 'income') {
      if (chartViewMode === 'daily') return buildIncomeChart(detailedReportData.allPayments, 'daily');
      return completeChartYear(buildIncomeChart(loadedPaymentLedger, 'monthly'), chartYear);
    }
    const dataMap = new Map<string, { total: number; partialTotal: number }>();
    const currentDay = Number(bogotaDateKey(new Date()).slice(-2));
    const allTransactions: (Sale | Layaway)[] = [...sales.filter(s => !s.layawayId), ...layaways.filter(l => l.status === 'active' || l.status === 'completed')];
    allTransactions.forEach(t => {
        const dateKey = bogotaDateKey(t.createdAt);
        if (!dateKey) return;
        let label = '';
        if (chartViewMode === 'daily') { label = dateKey; } else { label = dateKey.slice(0, 7); }
        const existing = dataMap.get(label) || { total: 0, partialTotal: 0 };
        existing.total += t.totalAmount;
        if (chartViewMode !== 'daily') { if (Number(dateKey.slice(-2)) <= currentDay) { existing.partialTotal += t.totalAmount; } } else { existing.partialTotal = existing.total; }
        dataMap.set(label, existing);
    });
    const points = Array.from(dataMap.entries()).map(([label, { total, partialTotal }]) => ({ label, total, partialTotal })).sort((a, b) => a.label.localeCompare(b.label));
    return chartViewMode === 'daily' ? points : completeChartYear(points, chartYear);
  }, [sales, layaways, chartViewMode, chartMetric, detailedReportData.allPayments, loadedPaymentLedger, chartYear, props.monthlySummary, startDate, endDate]);

  const availableMonths = useMemo(() => {
    const monthsSet = new Set<string>();
    const addDate = (dStr: string) => {
      if (!dStr) return;
      const d = new Date(dStr);
      if (!isNaN(d.getTime())) {
        const ym = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}`;
        monthsSet.add(ym);
      }
    };
    if (props.onSalesRangesChange) { const now = new Date(); for (let i=0;i<24;i++) addDate(new Date(now.getFullYear(),now.getMonth()-i,15).toISOString()); }
    for(const month of props.activityMonths || [])monthsSet.add(month);
    sales.forEach(s => addDate(s.createdAt));
    layaways.forEach(l => addDate(l.createdAt));

    const MONTH_NAMES = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];

    return Array.from(monthsSet)
      .sort((a, b) => b.localeCompare(a))
      .map(ym => {
        const [year, month] = ym.split('-');
        const monthIndex = parseInt(month, 10) - 1;
        const monthName = MONTH_NAMES[monthIndex] || month;
        return {
          value: ym,
          label: `${monthName} ${year}`
        };
      });
  }, [sales, layaways, props.onSalesRangesChange, props.activityMonths]);

  const managedSales = useMemo(() => {
    const layawayIds = new Set(layaways.map(l => l.id));
    const cleanSales = sales.filter(s => !layawayIds.has(s.id));
    const allTransactions: UnifiedSaleTransaction[] = [
      ...cleanSales.map(s => ({ ...s, transactionType: 'sale' as const })),
      ...layaways.map(l => ({ ...l, transactionType: 'layaway' as const, layawayStatus: l.status }))
    ];
    return allTransactions.filter(transaction => { 
      const lowerCaseSearchTerm = (salesSearchTerm || '').toLowerCase(); 
      const itemsArray: CartItem[] = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})).filter(Boolean) as CartItem[]; 
      const invNum = (transaction.invoiceNumber ?? '').toString();
      const custName = (transaction.customerName || '').toLowerCase();
      const custPhone = transaction.customerPhone || '';
      const matchesSearch = invNum.includes(salesSearchTerm) || 
        custName.includes(lowerCaseSearchTerm) || 
        custPhone.includes(salesSearchTerm) || 
        itemsArray.some((item: CartItem) => item && ((item.name || '').toLowerCase().includes(lowerCaseSearchTerm) || (item.supplier && (item.supplier || '').toLowerCase().includes(lowerCaseSearchTerm)))); 
      const matchesSeller = salesSellerFilter ? transaction.seller === salesSellerFilter : true; 
      const matchesCategory = salesCategoryFilter ? itemsArray.some((item: CartItem) => item && item.categoryId === salesCategoryFilter) : true; 
      
      let matchesMonth = true;
      if (salesMonthFilter) {
        const d = new Date(transaction.createdAt);
        if (!isNaN(d.getTime())) {
          const ym = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}`;
          matchesMonth = (ym === salesMonthFilter);
        } else {
          matchesMonth = false;
        }
      }
      let matchesDateRange = salesMonthFilter ? true : isWithinRange(transaction.createdAt);
      if (!salesMonthFilter && (salesHistoryStartDate || salesHistoryEndDate)) {
        const d = new Date(transaction.createdAt);
        const customStart = salesHistoryStartDate ? new Date(salesHistoryStartDate + 'T00:00:00') : null;
        const customEnd = salesHistoryEndDate ? new Date(salesHistoryEndDate + 'T23:59:59.999') : null;
        matchesDateRange = (!customStart || d >= customStart) && (!customEnd || d <= customEnd);
      }

      return matchesSearch && matchesSeller && matchesCategory && matchesMonth && matchesDateRange; 
    }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [sales, layaways, salesSearchTerm, salesSellerFilter, salesCategoryFilter, salesMonthFilter, salesHistoryStartDate, salesHistoryEndDate, isWithinRange]);

  const handleExportSalesHistoryExcel = () => {
    if (managedSales.length === 0) {
      alert('No hay ventas registradas que coincidan con los filtros actuales para exportar.');
      return;
    }

    const categoryMap = new Map(categories.map(c => [c.id, c.name]));
    const storeName = currentStore?.name || 'Sede';

    const headers = [
      'Nro Factura',
      'Tipo Transaccion',
      'Fecha',
      'Hora',
      'Ano',
      'Mes',
      'Cliente Nombre',
      'Cliente Telefono',
      'Vendedor',
      'Sede / Local',
      'SKU / Ref',
      'Producto / Item',
      'Categoria',
      'Proveedor',
      'Cantidad Vendida',
      'Precio Unitario ($)',
      'Costo Unitario ($)',
      'Precio Base ($)',
      'Subtotal Venta ($)',
      'Costo Total ($)',
      'Ganancia Neta ($)',
      'Medio(s) de Pago',
      'Total Factura ($)',
      'Estado'
    ];

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvRows: string[] = [headers.map(escapeCsv).join(',')];

    const MONTH_NAMES = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];

    managedSales.forEach((transaction) => {
      const d = new Date(transaction.createdAt);
      const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('es-CO') : '';
      const timeStr = !isNaN(d.getTime()) ? d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
      const yearStr = !isNaN(d.getTime()) ? d.getFullYear().toString() : '';
      const monthStr = !isNaN(d.getTime()) ? MONTH_NAMES[d.getMonth()] : '';

      const itemsArray: CartItem[] = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})).filter(Boolean) as CartItem[];

      let paymentMethodsText = '';
      if (Array.isArray(transaction.payments) && transaction.payments.length > 0) {
        paymentMethodsText = transaction.payments.map(p => `${p.method}: $${p.amount}`).join(' | ');
      } else if ('paymentMethod' in transaction && transaction.paymentMethod) {
        paymentMethodsText = String(transaction.paymentMethod);
      } else {
        paymentMethodsText = 'N/A';
      }

      const transactionType = transaction.transactionType === 'layaway' ? 'Plan Separe / Abono' : 'Venta Directa';
      const statusText = (transaction as any).layawayStatus || 'Completada';

      if (itemsArray.length > 0) {
        itemsArray.forEach((item) => {
          const catName = categoryMap.get(item.categoryId) || 'Sin Categoria';
          const qty = item.quantity || 1;
          const price = item.price || 0;
          const cost = item.cost || 0;
          const basePrice = item.basePrice || price;
          const subtotal = price * qty;
          const totalCost = cost * qty;
          const profit = (price - cost) * qty;

          const row = [
            `#${transaction.invoiceNumber}`,
            transactionType,
            dateStr,
            timeStr,
            yearStr,
            monthStr,
            transaction.customerName || 'Cliente Mostrador',
            transaction.customerPhone || 'N/A',
            transaction.seller || 'N/A',
            storeName,
            item.sku || 'N/A',
            item.name || 'Producto Desconocido',
            catName,
            item.supplier || 'N/A',
            qty,
            price,
            cost,
            basePrice,
            subtotal,
            totalCost,
            profit,
            paymentMethodsText,
            transaction.totalAmount,
            statusText
          ];
          csvRows.push(row.map(escapeCsv).join(','));
        });
      } else {
        const row = [
          `#${transaction.invoiceNumber}`,
          transactionType,
          dateStr,
          timeStr,
          yearStr,
          monthStr,
          transaction.customerName || 'Cliente Mostrador',
          transaction.customerPhone || 'N/A',
          transaction.seller || 'N/A',
          storeName,
          'N/A',
          'Venta Sin Items',
          'N/A',
          'N/A',
          1,
          transaction.totalAmount,
          0,
          transaction.totalAmount,
          transaction.totalAmount,
          0,
          transaction.totalAmount,
          paymentMethodsText,
          transaction.totalAmount,
          statusText
        ];
        csvRows.push(row.map(escapeCsv).join(','));
      }
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
    const monthSuffix = salesMonthFilter ? `_${salesMonthFilter}` : (salesHistoryStartDate || salesHistoryEndDate) ? `_${salesHistoryStartDate || 'inicio'}_a_${salesHistoryEndDate || 'hoy'}` : `_${startDate}_a_${endDate}`;
    const fileName = `historial_ventas_${storeName.toLowerCase().replace(/[^a-z0-9]/g, '_')}${monthSuffix}.csv`;

    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', fileName);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleShareCurrentStore = async () => {
    const { totalUnitsSold, totalProfit, averageTicketSize, totalDirectSalesValue } = metricsForCurrentStore;
    
    // 1. Detalle Diario Cronológico (Usando sortedGroups de detailedReportData)
    // Mostramos cronología ascendente para el reporte compartido (del más antiguo al más reciente)
    const dailyIncomeText = [...detailedReportData.sortedGroups]
        .reverse() 
        .map(([date, group]) => {
            // Dinero recibido por día, incluidos recaudos, sin bonos usados como pago.
            const dailyNet = group.items
                .filter(i => isPeriodIncome(i.paymentMethod))
                .reduce((sum, item) => sum + item.amount, 0);
            return ` • *${date}:* ${formatCOP(dailyNet)}`;
        })
        .join('\n');

    // 2. Desglose por Método de Pago (Acumulado periodo)
    const paymentBreakdownText = Object.entries(detailedReportData.totalsByMethod)
        .map(([method, total]) => { 
            if (method === 'Recaudo Sistecredito') return null; 
            const commission = detailedReportData.commissionsByMethod[method]; 
            let line = ` • *${method}:* ${formatCOP(Number(total) || 0)}`; 
            if (commission > 0) line += ` (desc. ${formatCOP(Number(commission))})`; 
            return line; 
        })
        .filter(Boolean)
        .join('\n');

    const summaryText = `*Resumen de Rendimiento - ${currentStore?.name || 'Tienda Actual'}*\n` +
        `_Periodo: ${startDate} al ${endDate}_\n\n` +
        `🗓 *DETALLE DIARIO (Ingresos Netos):*\n${dailyIncomeText}\n\n` +
        `💰 *TOTALES POR MÉTODO (Periodo):*\n${paymentBreakdownText}\n\n` +
        `📈 *INGRESOS TOTALES (VENTAS):* ${formatCOP(totalDirectSalesValue)}\n` +
        `🧾 *TICKET PROMEDIO:* ${formatCOP(averageTicketSize)}\n` +
        `📦 *UNIDADES VENDIDAS:* ${totalUnitsSold}\n\n` +
        `-----------------------------------\n` +
        `💵 *NETO TOTAL PERIODO:* *${formatCOP(totalPeriodIncome)}*` +
        `${totalRecaudos > 0 ? `\n✳️ *RECAUDOS SISTECREDITO:* ${formatCOP(totalRecaudos)}` : ''}` +
        `\n-----------------------------------\n\n` +
        `_Informe generado por Sistema POS._`;

    try { 
        if (navigator.share) {
            await navigator.share({ title: `Reporte ${currentStore?.name || 'Ventas'}`, text: summaryText }); 
        } else { 
            await navigator.clipboard.writeText(summaryText); 
            alert('Resumen detallado copiado al portapapeles.'); 
        } 
    } catch (error) { 
        console.error('Error al compartir:', error); 
    }
  };

  const scrollToSection = (id: string) => { const element = document.getElementById(id); if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  
  return (
    <div className="max-w-7xl mx-auto min-w-0 space-y-4 sm:space-y-8 overflow-x-clip pb-[calc(12rem+env(safe-area-inset-bottom))] lg:pb-0">
      {/* Mobile compact date controls and shortcuts, directly above bottom navigation. */}
      <div className="lg:hidden fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-[95] bg-white/95 dark:bg-slate-900/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-700 shadow-lg px-2 py-1.5 space-y-1">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto whitespace-nowrap pb-0.5">
          <button onClick={setToday} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-200 text-xs font-bold">Hoy</button>

          <button onClick={setLast7Days} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">Semana</button>
          <button onClick={setThisMonth} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">Mes</button>
          
          <input aria-label="Fecha desde" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="shrink-0 w-[115px] rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-1 py-1.5 text-xs" />
          <span className="text-xs text-slate-400">–</span>
          <input aria-label="Fecha hasta" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="shrink-0 w-[115px] rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-1 py-1.5 text-xs" />
          <div className="ml-auto flex shrink-0 items-center gap-1 rounded-xl border border-accent/20 bg-accent/10 p-0.5 shadow-sm"><button aria-label="Día anterior" onClick={handlePreviousDay} className="shrink-0 px-1.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800"><ChevronLeftIcon className="w-4 h-4" /></button><button aria-label="Día siguiente" onClick={handleNextDay} disabled={isNextDayDisabled} className="shrink-0 px-1.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"><ChevronRightIcon className="w-4 h-4" /></button></div>
          
        </div>
        <div className="flex items-center justify-between gap-1 overflow-x-auto whitespace-nowrap">
          <button onClick={() => scrollToSection('payment-report')} className="px-2 py-1 text-[11px] font-semibold text-accent">Pagos</button>
          <button onClick={() => scrollToSection('price-analysis')} className="px-2 py-1 text-[11px] font-semibold text-accent">Precios</button>
          <button onClick={() => scrollToSection('sales-history')} className="px-2 py-1 text-[11px] font-semibold text-accent">Historial</button>
          <button onClick={() => scrollToSection('sales-chart')} className="px-2 py-1 text-[11px] font-semibold text-accent">Gráficos</button>
          <button onClick={onOpenVerification} className="px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-300">Inventario</button>
        </div>
      </div>
      {/* Top Control Panel */}
      <div className="hidden lg:block bg-white dark:bg-secondary p-3 sm:p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 sm:gap-4">
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center min-w-0">
                <div className="grid grid-cols-4 sm:flex items-center gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl w-full sm:w-auto">
                    <button onClick={setToday} className="px-3 py-1 text-sm hover:bg-white dark:hover:bg-gray-700 rounded-md transition-colors text-gray-600 dark:text-gray-300">Hoy</button>

                    <button onClick={setLast7Days} className="px-3 py-1 text-sm hover:bg-white dark:hover:bg-gray-700 rounded-md transition-colors text-gray-600 dark:text-gray-300">7 Días</button>
                    <button onClick={setThisMonth} className="px-3 py-1 text-sm hover:bg-white dark:hover:bg-gray-700 rounded-md transition-colors text-gray-600 dark:text-gray-300">Mes</button>
                </div>
                <div className="grid grid-cols-4 sm:flex items-center gap-1 bg-accent/10 p-1 rounded-xl w-full sm:w-auto">
                    <button onClick={() => scrollToSection('payment-report')} className="px-3 py-1 text-sm hover:bg-accent/20 rounded-md transition-colors text-accent font-medium flex items-center gap-1"><DollarIcon className="w-3 h-3"/> Pagos</button>
                    <button onClick={() => scrollToSection('price-analysis')} className="px-3 py-1 text-sm hover:bg-accent/20 rounded-md transition-colors text-accent font-medium flex items-center gap-1"><PriceIcon className="w-3 h-3"/> Precios</button>
                    <button onClick={() => scrollToSection('sales-history')} className="px-3 py-1 text-sm hover:bg-accent/20 rounded-md transition-colors text-accent font-medium flex items-center gap-1"><ReceiptIcon className="w-3 h-3"/> Historial</button>
                    <button onClick={() => scrollToSection('sales-chart')} className="px-3 py-1 text-sm hover:bg-accent/20 rounded-md transition-colors text-accent font-medium flex items-center gap-1"><ChartBarIcon className="w-3 h-3"/> Gráficos</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button onClick={onOpenVerification} className="relative px-3 py-2 text-xs sm:text-sm bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2 shadow-md shadow-blue-600/20">
                        <ClipboardListIcon className="w-4 h-4" />
                        <span>Verificar Inventario</span>
                    </button>


                </div>
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-1 sm:gap-2 min-w-0 w-full lg:w-auto rounded-xl bg-gray-50 dark:bg-gray-800/50 p-1.5"><button onClick={handlePreviousDay} className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800"><ChevronLeftIcon className="w-4 h-4" /></button><input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="bg-transparent text-sm border-b border-gray-300 dark:border-gray-700 focus:border-accent outline-none min-w-0 w-full sm:w-32 text-center"/><span className="text-gray-400">-</span><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="bg-transparent text-sm border-b border-gray-300 dark:border-gray-700 focus:border-accent outline-none w-32"/><button onClick={handleNextDay} disabled={isNextDayDisabled} className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"><ChevronRightIcon className="w-4 h-4" /></button></div>
        </div>
      </div>

      {/* El asistente de IA se consulta desde la pestaña IA de CEO Center. */}

      {/* Main Reports */}
      <div id="payment-report" className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-2xl font-bold text-accent whitespace-nowrap">Resumen del negocio</h2>
          <button onClick={handleShareCurrentStore} className="shrink-0 p-2 rounded-full text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700" aria-label="Compartir resumen"><ShareIcon className="w-5 h-5" /></button>
        </div>
        <div className="mt-3 mb-2 rounded-xl bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/40 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800 px-4 py-3 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Ingresos del período</p><p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-emerald-600 dark:text-emerald-400">{metricMoney(totalPeriodIncome)}</p></div>{previousPeriodIncome && !props.activityLoading && <div className="min-w-0 text-left sm:text-right"><p className="text-[11px] text-slate-600 dark:text-slate-300">Período anterior: {formatCOP(previousPeriodIncome.total)}</p><p className={`text-sm font-extrabold ${totalPeriodIncome >= previousPeriodIncome.total ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'}`}>{previousPeriodIncome.total === 0 ? (totalPeriodIncome === 0 ? 'Sin variación' : 'Sin base comparable') : `${totalPeriodIncome >= previousPeriodIncome.total ? '▲ +' : '▼ '}${(((totalPeriodIncome - previousPeriodIncome.total) / previousPeriodIncome.total) * 100).toFixed(1)}%`}</p><p className="text-[10px] text-slate-500 dark:text-slate-400">{previousPeriodIncome.start} – {previousPeriodIncome.end}</p></div>}</div></div>
        <div className="mt-4 pt-4 border-t-2 border-accent/30">
                 <div className="grid grid-cols-2 md:grid-cols-4 2xl:grid-cols-8 gap-2 sm:gap-3 mb-6">
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ventas cobradas</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{metricMoney(metricsForCurrentStore.salesCollected)}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Excluye recaudos y ajustes de caja</p></div>
                    <button type="button" onClick={() => setIsUnitsSoldExpanded(!isUnitsSoldExpanded)} className="min-w-0 text-left rounded-xl border border-accent/20 bg-gradient-to-br from-accent/10 to-white dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-accent">Unidades vendidas</p><p className="mt-1 text-lg sm:text-xl font-extrabold">{props.activityLoading ? '—' : metricsForCurrentStore.totalUnitsSold}</p><p className="mt-1 text-[10px] text-slate-500">Ver desglose por vendedor</p></button>
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Número de ventas</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{props.activityLoading ? '—' : metricsForCurrentStore.transactionCount}</p></div>
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ticket promedio</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{metricMoney(metricsForCurrentStore.averageTicketSize)}</p></div>
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Prendas por venta</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{props.activityLoading ? '—' : metricsForCurrentStore.unitsPerTransaction.toFixed(2)}</p></div>
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Margen bruto estimado</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{props.activityLoading ? '—' : metricsForCurrentStore.grossMarginPercent.toFixed(1)+'%'}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Según costos asociados a los pagos</p></div>
                    <button type="button" onClick={handleToggleInventoryBreakdown} aria-expanded={isInventoryBreakdownExpanded} className="min-w-0 text-left rounded-xl border border-accent/20 bg-gradient-to-br from-accent/10 to-white dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-accent">Valor del inventario</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight break-words">{props.inventorySummary ? props.inventorySummary.value === null ? '—' : formatCOP(props.inventorySummary.value) : formatCOP(metricsForCurrentStore.totalInventoryValue)}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Actual · a costo · {isInventoryBreakdownExpanded ? 'Ocultar detalle' : 'Ver por categoría'}</p></button>
                    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 px-3 py-3 shadow-sm hover:shadow-md transition-shadow"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Utilidad estimada</p><p className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-800 dark:text-slate-100 break-words">{metricMoney(metricsForCurrentStore.netProfit)}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Después de gastos operativos</p></div>
                 </div>
                {isInventoryBreakdownExpanded && (
                  <div className="bg-white dark:bg-slate-800/70 p-4 rounded-xl border border-accent/25 shadow-sm animate-fade-in mb-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-2">
                      <div>
                        <h4 className="font-bold text-sm text-accent">Desglose de Inventario por Categoría (a costo)</h4>
                        {inventoryBreakdown && (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Total: {formatCOP(inventoryBreakdown.totalValue)} · {inventoryBreakdown.totalUnits} uds
                            {inventoryBreakdown.totalWarehouseUnits > 0 ? ` (${inventoryBreakdown.totalStoreUnits} tienda · ${inventoryBreakdown.totalWarehouseUnits} bodega)` : ''}
                          </p>
                        )}
                      </div>
                      <button type="button" onClick={() => setIsInventoryBreakdownExpanded(false)} className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white">Cerrar</button>
                    </div>
                    {inventoryBreakdownLoading ? (
                      <p role="status" className="text-xs text-slate-500 py-2">Cargando desglose por categoría…</p>
                    ) : inventoryBreakdownError ? (
                      <div role="alert" className="text-xs text-red-500 flex items-center gap-2 py-2">
                        <span>{inventoryBreakdownError}</span>
                        <button type="button" onClick={() => void loadInventoryBreakdown()} className="underline font-bold">Reintentar</button>
                      </div>
                    ) : inventoryBreakdown && inventoryBreakdown.categories.length > 0 ? (
                      <>
                        {inventoryBreakdown.hasMenCategories && inventoryBreakdown.segments && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/30 p-3">
                              <p className="text-[10px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-300">Categorías Hombre</p>
                              <p className="text-lg font-extrabold text-sky-900 dark:text-sky-100 mt-0.5">{formatCOP(inventoryBreakdown.segments.men.value)}</p>
                              <p className="text-xs text-sky-700/80 dark:text-sky-300/80">
                                {inventoryBreakdown.segments.men.units} uds · {inventoryBreakdown.segments.men.categoriesCount} {inventoryBreakdown.segments.men.categoriesCount === 1 ? 'categoría' : 'categorías'} · {inventoryBreakdown.segments.men.percent.toFixed(1)}%
                              </p>
                            </div>
                            <div className="rounded-xl border border-pink-200 dark:border-pink-800/60 bg-pink-50/70 dark:bg-pink-950/30 p-3">
                              <p className="text-[10px] font-black uppercase tracking-wider text-pink-700 dark:text-pink-300">Categorías Mujer</p>
                              <p className="text-lg font-extrabold text-pink-900 dark:text-pink-100 mt-0.5">{formatCOP(inventoryBreakdown.segments.women.value)}</p>
                              <p className="text-xs text-pink-700/80 dark:text-pink-300/80">
                                {inventoryBreakdown.segments.women.units} uds · {inventoryBreakdown.segments.women.categoriesCount} {inventoryBreakdown.segments.women.categoriesCount === 1 ? 'categoría' : 'categorías'} · {inventoryBreakdown.segments.women.percent.toFixed(1)}%
                              </p>
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {inventoryBreakdown.categories.map(cat => (
                            <div key={cat.categoryId} className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 p-2.5 rounded-lg">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-xs font-bold truncate">{cat.name}</p>
                                  {inventoryBreakdown.hasMenCategories && (
                                    <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full ${cat.segment === 'men' ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300' : 'bg-pink-100 text-pink-700 dark:bg-pink-900/50 dark:text-pink-300'}`}>
                                      {cat.segment === 'men' ? 'Hombre' : 'Mujer'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {cat.units} uds{cat.warehouseUnits > 0 ? ` (${cat.storeUnits} tda · ${cat.warehouseUnits} bod)` : ''} · {cat.percent.toFixed(1)}%
                                </p>
                              </div>
                              <span className="text-xs font-extrabold text-accent shrink-0">{formatCOP(cat.value)}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-slate-500 py-2">No hay existencias valorizadas en esta sede.</p>
                    )}
                  </div>
                )}
                {isUnitsSoldExpanded && (<div className="bg-white dark:bg-gray-700/50 p-3 rounded-lg border border-gray-200 dark:border-gray-600 animate-fade-in mb-6"><h4 className="font-bold text-sm mb-2 text-gray-700 dark:text-gray-200">Desglose por Vendedor</h4><div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{metricsForCurrentStore.unitsBySeller.map((item) => (<div key={item.sellerName} className="flex justify-between items-center bg-gray-50 dark:bg-gray-800 p-2 rounded"><span className="text-xs font-medium">{item.sellerName}</span><span className="text-xs font-bold text-accent">{item.units}</span></div>))}</div></div>)}
                <div className="mb-6"><h3 className="text-lg font-semibold text-gray-800 dark:text-text-light mb-2">Medios de pago</h3><div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3"><div className={`min-w-0 border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 p-3 rounded-xl text-left shadow-sm transition-all duration-200 cursor-pointer hover:shadow-md ${paymentMethodFilter.includes('Efectivo') ? 'ring-2 ring-accent shadow-lg' : 'hover:shadow-md'}`} onClick={(e) => { e.stopPropagation(); togglePaymentMethodFilter('Efectivo'); if (!paymentMethodFilter.includes('Efectivo')) setIsCashBreakdownVisible(true); }}><div className="flex justify-between items-center"><p className="font-bold text-gray-800 dark:text-text-light">Efectivo (Neto)</p><button onClick={(e) => { e.stopPropagation(); setIsCashBreakdownVisible(!isCashBreakdownVisible); }} className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full"><ChevronDownIcon className={`w-4 h-4 transition-transform ${isCashBreakdownVisible ? 'rotate-180' : ''}`} /></button></div><p className="text-2xl font-extrabold text-accent">{metricMoney(cashBreakdown?.netTotal || 0)}</p>{isCashBreakdownVisible && cashBreakdown && (<div className="mt-2 pt-2 border-t border-dashed text-xs space-y-1 animate-fade-in" onClick={e => e.stopPropagation()}><div className="flex justify-between"><span>Ventas:</span><span>{formatCOP(cashBreakdown.salesCash)}</span></div><div className="flex justify-between"><span>Abonos:</span><span>{formatCOP(cashBreakdown.layawaysCash)}</span></div>{cashBreakdown.totalSistecreditoCollections > 0 && (<div className="flex justify-between text-purple-600 font-semibold"><span>Recaudos Sistec.:</span><span>+{formatCOP(cashBreakdown.totalSistecreditoCollections)}</span></div>)}{cashBreakdown.totalExchangeSurplusesCash > 0 && (<div className="flex justify-between text-green-600 font-semibold"><span>Excedentes Cambios:</span><span>+{formatCOP(cashBreakdown.totalExchangeSurplusesCash)}</span></div>)}{cashBreakdown.incomeAdjustments.length > 0 && (<div className="flex justify-between text-green-600"><span>Ingresos Extra:</span><span>+{formatCOP(cashBreakdown.incomeAdjustments.reduce((sum, i) => sum + (i.adjustmentAmount || 0), 0))}</span></div>)}{cashBreakdown.expenseAdjustments.length > 0 && (<div className="flex justify-between text-red-500"><span>Gastos/Salidas:</span><span>-{formatCOP(cashBreakdown.expenseAdjustments.reduce((sum, i) => sum + (i.adjustmentAmount || 0), 0))}</span></div>)}</div>)}</div><button onClick={() => togglePaymentMethodFilter('Recaudo Sistecredito')} className={`min-w-0 border border-purple-200 dark:border-purple-800 bg-gradient-to-br from-purple-50 to-white dark:from-purple-950/40 dark:to-slate-900 p-3 rounded-xl text-left shadow-sm transition-all duration-200 hover:shadow-md ${paymentMethodFilter.includes('Recaudo Sistecredito') ? 'ring-2 ring-purple-500 shadow-lg' : 'hover:shadow-md'}`}><p className="font-bold text-purple-800 dark:text-purple-300">Recaudos Sistec.</p><p className="text-xl font-extrabold text-purple-600 dark:text-purple-400">{metricMoney(totalRecaudos)}</p></button>{Object.entries(detailedReportData.totalsByMethod).filter(([method]) => method !== 'Efectivo' && method !== 'Recaudo Sistecredito').map(([method, total]) => { return (<button key={method} onClick={() => togglePaymentMethodFilter(method)} className={`min-w-0 border border-slate-200/80 dark:border-slate-700/80 bg-gradient-to-br from-slate-50 to-white dark:from-slate-800 dark:to-slate-900 p-3 rounded-xl text-left shadow-sm transition-all duration-200 hover:shadow-md ${paymentMethodFilter.includes(method) ? 'ring-2 ring-accent shadow-lg' : 'hover:shadow-md'}`}><p className="font-bold text-gray-800 dark:text-text-light">{method}</p><p className="text-xl font-extrabold text-accent">{formatCOP(Number(total) || 0)}</p>{(COMMISSION_RATES[method as PaymentMethod] || 0) > 0 && <p className="text-[10px] leading-tight text-slate-500 dark:text-slate-400">Descuento {(COMMISSION_RATES[method as PaymentMethod] * 100).toLocaleString('es-CO', { maximumFractionDigits: 2 })}%: -{formatCOP(detailedReportData.commissionsByMethod[method] || 0)}</p>}</button>)})}</div>{paymentMethodFilter.length > 0 && detailedReportData.sortedGroups.length > 0 && (<div className="mt-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3 border border-gray-200 dark:border-gray-700 animate-fade-in"><div className="flex justify-between items-center mb-4"><h4 className="font-bold text-lg text-accent">Detalle por Días: {paymentMethodFilter.join('+')}</h4><button onClick={(e) => { e.stopPropagation(); setPaymentMethodFilter([]); }} className="text-xs text-red-500 hover:underline">Limpiar Filtros</button></div><div className="max-h-96 overflow-y-auto space-y-4">{detailedReportData.sortedGroups.map(([date, group]) => { const dayTotal = getDayTotalForFilteredMethods(group.items); if (dayTotal === 0 && paymentMethodFilter.length > 0 && !group.items.some(i => paymentMethodFilter.includes(String(i.paymentMethod)))) return null; return (<div key={date} className="bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow-sm"><div className="bg-gray-100 dark:bg-gray-800 px-4 py-2 flex justify-between items-center border-b dark:border-gray-700"><span className="font-bold text-sm text-gray-700 dark:text-gray-200">{date}</span><span className="font-black text-sm text-accent">Total Seleccionado: {formatCOP(dayTotal)}</span></div><table className="w-full text-xs text-left"><thead className="bg-gray-50 dark:bg-gray-900/50 text-gray-500"><tr><th className="p-3">Hora</th><th className="p-3">Tipo / Factura</th><th className="p-3">Cliente</th><th className="p-3 text-right">Monto</th></tr></thead><tbody>{group.items.filter(i => paymentMethodFilter.length === 0 || paymentMethodFilter.includes(String(i.paymentMethod))).map(t => (<tr key={t.id} className="border-b dark:border-gray-800 last:border-0 hover:bg-accent/5 transition-colors"><td className="p-3 whitespace-nowrap text-gray-400 font-mono">{new Date(t.date).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true })}</td><td className="p-3"><p className="font-bold text-gray-600 dark:text-gray-300">{t.type}</p><p className="text-[10px] text-gray-400">{t.invoiceNumber !== '-' ? `Ref: #${t.invoiceNumber}` : ''}</p></td><td className="p-3"><p className="font-semibold">{t.customer}</p><p className="text-[10px] text-gray-400">{t.seller}</p></td><td className="p-3 text-right font-black text-accent">{formatCOP(t.amount)}</td></tr>))}</tbody></table></div>); })}</div></div>)}</div>
            </div>
      </div>

      <div id="price-analysis" className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg">
        <div onClick={() => setIsPriceAnalysisVisible(!isPriceAnalysisVisible)} className="cursor-pointer flex justify-between items-center"><h2 className="text-2xl font-bold text-accent">Análisis de Precios y Diferencias</h2><ChevronDownIcon className={`w-6 h-6 transition-transform ${isPriceAnalysisVisible ? 'rotate-180' : ''}`} /></div>
        {isPriceAnalysisVisible && (<> {inventoryReportsPending ? <p role={props.inventoryStatus?.error ? "alert" : "status"} className="py-4 text-sm">{inventoryReportMessage}</p> : (
            <div className="mt-4 pt-4 border-t-2 border-accent/30 animate-fade-in"><div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6"><div className="bg-green-100 dark:bg-green-900/30 p-4 rounded-lg border-l-4 border-green-500"><p className="text-sm font-semibold text-green-700 dark:text-green-300 uppercase">Total Valorización (Markups)</p><p className="text-2xl font-extrabold text-green-600 dark:text-green-400">{formatCOP(priceVariationReportData.summary.totalMarkup)}</p></div><div className="bg-red-100 dark:bg-red-900/30 p-4 rounded-lg border-l-4 border-red-500"><p className="text-sm font-semibold text-red-700 dark:text-red-300 uppercase">Total Descuentos (Discounts)</p><p className="text-2xl font-extrabold text-green-600 dark:text-green-400">{formatCOP(priceVariationReportData.summary.totalDiscount)}</p></div><div className={`p-4 rounded-lg border-l-4 ${priceVariationReportData.summary.netDifference >= 0 ? 'bg-blue-100 dark:bg-blue-900/30 border-blue-500' : 'bg-orange-100 dark:bg-orange-900/30 border-orange-500'}`}><p className="text-sm font-semibold uppercase">Diferencia Neta</p><p className={`text-2xl font-extrabold ${priceVariationReportData.summary.netDifference >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-orange-600 dark:text-orange-400'}`}>{formatCOP(priceVariationReportData.summary.netDifference)}</p></div></div><div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
    <div className="space-y-2">
        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest pl-1">Filtrar por Vendedores</label>
        <div className="flex flex-wrap gap-1 bg-gray-50 dark:bg-gray-900/50 p-2 rounded-lg border border-gray-100 dark:border-gray-700">
            {sellers.map(s => (
                <button
                    key={s.id}
                    onClick={() => setPriceVariationSellerFilters(prev => prev.includes(s.name) ? prev.filter(f => f !== s.name) : [...prev, s.name])}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md transition-all ${priceVariationSellerFilters.includes(s.name) ? 'bg-accent text-white shadow-sm' : 'bg-white dark:bg-gray-800 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                >
                    {s.name}
                </button>
            ))}
            {priceVariationSellerFilters.length > 0 && (
                <button onClick={() => setPriceVariationSellerFilters([])} className="px-2 py-1 text-[10px] font-bold text-red-500 hover:underline ml-auto">Limpiar</button>
            )}
        </div>
    </div>
    <div className="space-y-2">
        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest pl-1">Filtrar por Métodos de Pago</label>
        <div className="flex flex-wrap gap-1 bg-gray-50 dark:bg-gray-900/50 p-2 rounded-lg border border-gray-100 dark:border-gray-700">
            {Object.values(PaymentMethod).map(m => (
                <button
                    key={m}
                    onClick={() => setPriceVariationPaymentMethodFilters(prev => prev.includes(m) ? prev.filter(f => f !== m) : [...prev, m])}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md transition-all ${priceVariationPaymentMethodFilters.includes(m) ? 'bg-accent text-white shadow-sm' : 'bg-white dark:bg-gray-800 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                >
                    {m}
                </button>
            ))}
            {priceVariationPaymentMethodFilters.length > 0 && (
                <button onClick={() => setPriceVariationPaymentMethodFilters([])} className="px-2 py-1 text-[10px] font-bold text-red-500 hover:underline ml-auto">Limpiar</button>
            )}
        </div>
    </div>
</div><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-gray-100 dark:bg-gray-800"><tr><th className="p-2 font-semibold">Fecha/Factura</th><th className="p-2 font-semibold">Producto</th><th className="p-2 font-semibold">Vendedor</th><th className="p-2 font-semibold text-right">P. Sistema</th><th className="p-2 font-semibold text-right">P. Venta</th><th className="p-2 font-semibold text-right">Dif. Unit</th><th className="p-2 font-semibold text-right">Dif. Total</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-700">{priceVariationReportData.items.map(item => (<tr key={item.id} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"><td className="p-2"><p className="font-mono text-xs">{new Date(item.date).toLocaleDateString()}</p><p className="text-accent font-bold">#{item.invoiceNumber}</p></td><td className="p-2 font-medium">{item.productName} <span className="text-gray-400">(x{item.quantity})</span></td><td className="p-2">{item.seller}</td><td className="p-2 text-right text-gray-500">{formatCOP(item.currentPrice)}</td><td className="p-2 text-right font-bold">{formatCOP(item.soldPrice)}</td><td className={`p-2 text-right font-bold ${item.variation > 0 ? 'text-green-500' : item.variation < 0 ? 'text-red-500' : ''}`}>{item.variation > 0 ? `+${formatCOP(item.variation)}` : formatCOP(item.variation)}</td><td className={`p-2 text-right font-bold ${item.totalVariation > 0 ? 'text-green-500' : item.totalVariation < 0 ? 'text-red-500' : ''}`}>{item.totalVariation > 0 ? `+${formatCOP(item.totalVariation)}` : formatCOP(item.totalVariation)}</td></tr>))}</tbody></table>{priceVariationReportData.items.length === 0 && <p className="text-center py-6 text-gray-500">Sin variaciones registradas.</p>}</div></div>
        )}</>)}
      </div>

      <div id="sales-history" className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg">
        <div onClick={() => setIsSalesHistoryVisible(!isSalesHistoryVisible)} className="cursor-pointer flex justify-between items-center">
          <h2 className="text-2xl font-bold text-accent">Historial de Ventas</h2>
          <ChevronDownIcon className={`w-6 h-6 transition-transform ${isSalesHistoryVisible ? 'rotate-180' : ''}`} />
        </div>
        {isSalesHistoryVisible && (
          <div className="mt-4 pt-4 border-t-2 border-accent/30 animate-fade-in">
            <div className="flex flex-col gap-2 mb-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 flex-1 items-start">
                <div className="relative">
                  <input 
                    type="text" 
                    placeholder="Factura, cliente, producto..." 
                    value={salesSearchTerm} 
                    onChange={e => setSalesSearchTerm(e.target.value)} 
                    className="w-full bg-gray-100 dark:bg-primary border border-gray-300 dark:border-gray-700 rounded-md p-2 pl-10 pr-10 focus:ring-2 focus:ring-accent focus:border-accent outline-none text-sm" 
                  />
                  <div className="absolute top-0 left-0 inline-flex items-center justify-center h-full w-10 text-gray-400">
                    <SearchIcon />
                  </div>
                </div>

                <select 
                  value={salesMonthFilter} 
                  onChange={e => setSalesMonthFilter(e.target.value)} 
                  className="w-full bg-gray-100 dark:bg-primary border border-gray-300 dark:border-gray-700 rounded-md p-2 text-sm font-medium text-gray-700 dark:text-gray-200"
                >
                  <option value="">📅 Rango de fechas</option>
                  {availableMonths.map(m => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>


                <select 
                  value={salesSellerFilter} 
                  onChange={e => setSalesSellerFilter(e.target.value)} 
                  className="w-full bg-gray-100 dark:bg-primary border border-gray-300 dark:border-gray-700 rounded-md p-2 text-sm text-gray-700 dark:text-gray-200"
                >
                  <option value="">Todos los vendedores</option>
                  {sellers.map(seller => (
                    <option key={seller.id} value={seller.name}>{seller.name}</option>
                  ))}
                </select>

                <select 
                  value={salesCategoryFilter} 
                  onChange={e => setSalesCategoryFilter(e.target.value)} 
                  className="w-full bg-gray-100 dark:bg-primary border border-gray-300 dark:border-gray-700 rounded-md p-2 text-sm text-gray-700 dark:text-gray-200"
                >
                  <option value="">Todas las categorías</option>
                  {categories.map(category => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </div>
              {!salesMonthFilter && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 px-3 py-2">
                  <label className="flex flex-col gap-1 text-[10px] font-bold text-slate-500 uppercase">Desde
                    <input aria-label="Historial desde" type="date" value={salesHistoryStartDate} onChange={e => setSalesHistoryStartDate(e.target.value)} className="min-w-0 w-[140px] rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-100" />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] font-bold text-slate-500 uppercase">Hasta
                    <input aria-label="Historial hasta" type="date" value={salesHistoryEndDate} onChange={e => setSalesHistoryEndDate(e.target.value)} className="min-w-0 w-[140px] rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-100" />
                  </label>
                  <button type="button" onClick={() => { setSalesHistoryStartDate(''); setSalesHistoryEndDate(''); }} className="px-2 py-1.5 text-xs font-semibold text-accent hover:underline">Restablecer</button>
                </div>
              )}

              <button
                type="button"
                onClick={handleExportSalesHistoryExcel}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-lg shadow-md hover:shadow-lg flex items-center justify-center gap-2 transition-all shrink-0 active:scale-95"
                title="Descargar historial de ventas con todos sus campos en Excel (.csv)"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <span>Descargar Excel</span>
              </button>
            </div>{managedSales.length > 0 ? (<div className="overflow-x-auto"><table className="w-full text-left"><thead className="bg-gray-100 dark:bg-gray-800"><tr><th className="p-3 text-sm font-semibold">Factura</th><th className="p-3 text-sm font-semibold">Fecha y Hora</th><th className="p-3 text-sm font-semibold">Cliente</th><th className="p-3 text-sm font-semibold text-right">Total</th><th className="p-3 text-sm font-semibold text-right">Ganancia</th><th className="p-3 text-sm font-semibold">Medio Pago</th><th className="p-3 text-sm font-semibold">Vendedor</th><th className="p-3 text-sm font-semibold text-center">Acciones</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-700">{managedSales.map((transaction) => { const profit = calculateSaleProfit(transaction); const isExpanded = expandedSaleId === transaction.id; const itemsArray: CartItem[] = (Array.isArray(transaction.items) ? transaction.items : Object.values(transaction.items || {})).filter(Boolean) as CartItem[]; return (<React.Fragment key={transaction.id}><tr className={`hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer ${isExpanded ? 'bg-accent/5' : ''}`} onClick={() => setExpandedSaleId(isExpanded ? null : transaction.id)}><td className="p-3 font-mono text-accent"><div className="flex items-center gap-2"><ChevronDownIcon className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} /><span>#{transaction.invoiceNumber}</span>{transaction.transactionType === 'layaway' && (<span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-blue-500/20 text-blue-600 dark:text-blue-400">ABONO</span>)}</div></td><td className="p-3 text-sm whitespace-nowrap">{new Date(transaction.createdAt).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}</td><td className="p-3"><p className="font-medium text-sm">{transaction.customerName}</p><p className="text-[10px] text-gray-500">{transaction.customerPhone}</p></td><td className="p-3 text-right font-semibold">{formatCOP(transaction.totalAmount)}</td><td className={`p-3 text-right font-bold ${profit >= 0 ? 'text-green-500' : 'text-red-500'}`}>{formatCOP(profit)}</td><td className="p-3 text-sm">{renderPaymentMethods(transaction)}</td><td className="p-3 text-sm font-medium">{transaction.seller}</td><td className="p-3 text-center"><div className="flex items-center justify-center gap-1"><button onClick={(e) => { e.stopPropagation(); if(transaction.transactionType==='layaway'&&props.onResolveLayaway)void resolveLayaway(transaction as unknown as Layaway,original=>onReprintSale(original as unknown as Sale));else onReprintSale(transaction as Sale); }} className="text-gray-500 hover:text-blue-500 p-1.5 rounded-full hover:bg-blue-100 transition-colors" title="Reimprimir Factura"><PrintIcon className="w-4 h-4" /></button><button onClick={(e) => { e.stopPropagation(); if (transaction.transactionType === 'layaway') { void openLayaway(transaction as unknown as Layaway); } else { setEditingSale(transaction as Sale); } }} disabled={loadingLayaway===transaction.id} className="text-gray-500 hover:text-accent p-1.5 rounded-full hover:bg-accent/10 transition-colors disabled:opacity-50" title="Editar"><EditIcon className="w-4 h-4"/></button>{isAdmin && transaction.transactionType === 'sale' && (<button onClick={(e) => { e.stopPropagation(); setSaleToDelete(transaction as Sale); }} className="text-gray-500 hover:text-red-500 p-1.5 rounded-full hover:bg-red-100 transition-colors" title="Eliminar Venta"><TrashIcon className="w-4 h-4" /></button>)}</div></td></tr>{isExpanded && (<tr className="bg-gray-50 dark:bg-gray-800/40"><td colSpan={8} className="p-4 pt-0"><div className="bg-white dark:bg-secondary border border-accent/20 rounded-lg p-3 shadow-inner"><h4 className="text-xs font-bold text-gray-400 uppercase mb-2">Productos en esta venta</h4><div className="space-y-2">{itemsArray.map((item, idx) => { const isPromo = (item.discountPrice !== undefined && item.discountPrice === item.price) || (item.basePrice !== undefined && item.basePrice > item.price); return (<div key={idx} className="flex justify-between items-center text-sm border-b border-gray-100 dark:border-gray-700 pb-1 last:border-0"><div><span className="font-bold text-accent">{item.quantity}x</span> {item.name}{isPromo && (<span className="ml-2 px-1.5 py-0.5 text-[9px] font-black rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 uppercase">🏷️ Promoción</span>)}<p className="text-[10px] text-gray-400">{item.supplier || 'N/A'}</p></div><div className="text-right"><p className="font-semibold">{formatCOP(item.price * item.quantity)}</p><p className="text-[10px] text-gray-400">{formatCOP(item.price)} c/u{item.basePrice && item.basePrice > item.price && (<span className="line-through text-gray-400 ml-1">{formatCOP(item.basePrice)}</span>)}</p></div></div>); })}</div><div className="mt-3 pt-2 border-t border-dashed flex justify-between items-center"><p className="text-xs text-gray-500">Vendedor responsable: <span className="font-bold">{transaction.seller}</span></p><div className="flex gap-2">{renderPaymentMethods(transaction)}</div></div></div></td></tr>)}</React.Fragment>);})}</tbody></table></div>) : <p className="text-center text-gray-500 py-8">Sin resultados.</p>}</div>)}</div>

       <div id="top-products" className="grid grid-cols-1 lg:grid-cols-2 gap-8"><div className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg"><div className="flex items-center gap-2 mb-4"><h3 className="text-xl font-bold text-accent">Ventas por Categoría</h3><button type="button" onClick={() => setIsCategoryChartVisible(value => !value)} aria-expanded={isCategoryChartVisible} aria-controls="category-sales-chart" aria-label={isCategoryChartVisible ? 'Ocultar gráfico circular de categorías' : 'Mostrar gráfico circular de categorías'} title="Gráfico circular" className={`shrink-0 p-2 rounded-lg text-accent hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${isCategoryChartVisible ? 'bg-accent/10' : ''}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-5 h-5" aria-hidden="true"><path d="M11 3a9 9 0 1 0 10 10H11V3Z" /><path d="M15 3.5V9h5.5A9 9 0 0 0 15 3.5Z" /></svg></button></div>{isCategoryChartVisible && <div id="category-sales-chart"><CategorySalesChart scopeKey={`${companyId}:${currentStore?.id}`} data={categoryReport} /></div>}<div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">{categoryReport.map(cat => (<div key={cat.categoryId} className="border border-gray-100 dark:border-gray-800 rounded-lg overflow-hidden"><div onClick={() => setExpandedCategoryId(expandedCategoryId === cat.categoryId ? null : cat.categoryId)} className="flex justify-between items-center p-3 bg-gray-50 dark:bg-gray-800 cursor-pointer hover:bg-accent/5 transition-colors"><div className="flex items-center gap-2"><ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${expandedCategoryId === cat.categoryId ? 'rotate-180' : ''}`} /><div><p className="font-bold">{cat.categoryName}</p><p className="text-xs text-gray-500">{cat.totalUnits} uds vendidas</p></div></div><p className="text-lg font-bold text-accent">{formatCOP(cat.totalSales)}</p></div>{expandedCategoryId === cat.categoryId && (<div className="p-3 bg-white dark:bg-secondary animate-fade-in"><div className="space-y-2">{cat.productList.map((prod, pidx) => (<div key={pidx} className="flex justify-between items-center text-sm p-2 border-b border-gray-50 dark:border-gray-800 last:border-0"><div className="flex items-center gap-3"><span className="bg-accent/10 text-accent text-[10px] font-bold px-1.5 py-0.5 rounded">x{prod.qty}</span><span className="font-medium text-gray-700 dark:text-gray-300">{prod.name}</span></div><span className="font-bold text-gray-600 dark:text-gray-400">{formatCOP(prod.revenue)}</span></div>))}</div></div>)}</div>))}</div></div><div className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg"><h3 className="text-xl font-bold text-accent mb-4">Top Productos</h3>{inventoryReportsPending ? <p role={props.inventoryStatus?.error ? "alert" : "status"}>{inventoryReportMessage}</p> : (<div className="space-y-2 max-h-[500px] overflow-y-auto pr-2">{topProductsReport.map((prod, index) => (<div key={prod.productId} className="flex justify-between items-center p-3 bg-gray-50 dark:bg-gray-800 rounded-lg"><div className="flex items-center gap-3"><span className="text-gray-400 font-bold">{index + 1}.</span><p className="font-bold">{prod.productName}</p></div><p className="text-lg font-bold text-accent">{prod.totalUnits} uds</p></div>))}</div>)}</div></div>
        <section id="sales-chart" className="min-w-0 max-w-full bg-white dark:bg-secondary p-3 sm:p-6 rounded-xl shadow-lg mt-8 scroll-mt-20">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
            <h2 className="text-xl sm:text-2xl font-bold text-accent">{chartMetric === 'income' ? (chartViewMode === 'daily' ? 'Ingresos del período' : 'Ingresos del año') : 'Ventas históricas'}</h2>
            <div className="flex flex-wrap gap-2">
              {(['income', 'sales'] as const).map(metric => <button type="button" key={metric} aria-pressed={chartMetric === metric} onClick={() => setChartMetric(metric)} className={`px-3 py-1 text-sm rounded-full font-semibold ${chartMetric === metric ? 'bg-accent text-white' : 'bg-gray-200 dark:bg-gray-700'}`}>{metric === 'income' ? 'Dinero recibido' : 'Valor de prendas'}</button>)}
              {(['daily', 'monthly'] as const).map(mode => <button type="button" key={mode} aria-pressed={chartViewMode === mode} onClick={() => setChartViewMode(mode)} className={`px-3 py-1 text-sm rounded-full font-semibold ${chartViewMode === mode ? 'bg-accent text-white' : 'bg-gray-200 dark:bg-gray-700'}`}>{mode === 'daily' ? 'Diario' : 'Mensual'}</button>)}
              {chartViewMode !== 'daily' && <label className="flex items-center gap-1 text-sm">Año <input type="number" aria-label="Año del gráfico" min="2000" max="2100" value={chartYear} onChange={event => { const year = Number(event.target.value); if (year >= 2000 && year <= 2100) setChartYear(year); }} className="w-20 rounded-lg bg-gray-100 dark:bg-gray-800 px-2 py-1" /></label>}
            </div>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{chartMetric === 'income' ? `${chartViewMode === 'daily' ? `${startDate} al ${endDate}` : `Enero a diciembre de ${chartYear} · Meses completos, independientes del filtro de fechas`} · Pagos recibidos, recaudos, ingresos y excedentes de cambios. Excluye bonos usados como pago. Sin aplicar filtros por medio de pago.` : `${chartViewMode === 'daily' ? 'Histórico cargado' : `Enero a diciembre de ${chartYear}`} de la sede, sin el filtro de fechas. Valor completo de ventas y apartados activos o completados, según su creación; incluye saldos pendientes de pago.`}</p>
          {chartMetric === 'income' && <p className="mb-3 font-bold text-accent">{chartViewMode === 'daily' ? 'Total del período' : `Total ${chartYear}`}: {formatCOP(salesChartData.reduce((sum, point) => sum + point.total, 0))}</p>}
          {props.monthlySummary && (props.monthlySummary.loading || props.monthlySummary.chartLoading || props.monthlySummary.error || !props.monthlySummary.ready) ? <p role="status" className="text-sm text-accent">{props.monthlySummary.error || (props.monthlySummary.loading || props.monthlySummary.chartLoading ? "Cargando gráfico…" : "El resumen del gráfico no está verificado para esta sede.")}</p> : <SalesHistoryChart key={`${chartMetric}:${chartViewMode}:${chartYear}:${currentStore?.id}:${startDate}:${endDate}`} data={salesChartData} viewMode={chartViewMode} seriesLabel={chartMetric === 'income' ? (chartViewMode === 'daily' ? 'Ingresos del período' : 'Dinero recibido por mes') : chartViewMode === 'daily' ? 'Ventas del día' : 'Ventas del mes completo'} showPartial={chartViewMode !== 'daily'} />}
        </section>
        {needsEditInventory && !inventoryEditReady && <div className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/60 p-4"><div className="rounded-xl bg-white dark:bg-secondary p-6"><p role={props.inventoryStatus?.error ? "alert" : "status"}>{props.inventoryStatus?.error || 'Cargando productos para editar…'}</p><button type="button" className="mt-4 font-bold text-accent" onClick={() => { setEditingSale(null); setEditingLayaway(null); }}>Cancelar</button></div></div>}
        {editingSale && inventoryEditReady && (<EditSaleModal isOpen={!!editingSale} onClose={() => setEditingSale(null)} sale={editingSale} sellers={sellers} inventory={inventory} onUpdateSale={onUpdateSale} />)}
        {editingLayaway && inventoryEditReady && (<EditLayawayModal isOpen={!!editingLayaway} onClose={() => setEditingLayaway(null)} layaway={editingLayaway} sellers={sellers} inventory={inventory} onUpdateLayaway={onUpdateLayaway || (() => {})} />)}

        <DeleteConfirmationModal
            isOpen={!!saleToDelete}
            onClose={() => setSaleToDelete(null)}
            onConfirm={() => {
                if (saleToDelete) {
                    onDeleteSale(saleToDelete.id);
                    setSaleToDelete(null);
                }
            }}
            title="¿Eliminar Venta?"
            message="¿Estás seguro de que deseas eliminar esta venta? Las unidades vendidas volverán al inventario. Esta acción no se puede deshacer."
            itemName={`Factura #${saleToDelete?.invoiceNumber}`}
        />
    </div>
  );
};

export default DashboardView;
