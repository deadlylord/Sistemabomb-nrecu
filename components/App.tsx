import { storeSettingsPatch } from '../services/storeSettingsPatch';
import { customerSuggestions } from '../services/customerSuggestions';
import { serverTransferApprovalEnabled, callServerTransferApproval } from '../services/serverTransferApproval';
import { inventoryVerificationClosed, inventoryVerificationClosedMessage } from '../services/inventoryVerificationCutoff';
import { warehouseEnabled, type WarehouseDirection } from '../services/warehouse';
import { pendingTransferId, completeTransferId } from '../services/transferCheckout';
import { pendingSaleId, completeSaleId, saleFingerprint } from '../services/saleCheckout';
import { useMeasurementVisibility } from '../services/diagnosticsVisibility';
import { beginDiagnosticPhase, finishDiagnosticPhase, clearReadMeasurement, setReadContext, measureDiagnosticPhase } from '../services/readDiagnostics';
import { verifiedIdentityEnabled, productionIdentityEnabled } from '../services/identityConfig';
import type { VerifiedSession } from './VerifiedEntry';
import { loginVerified, logoutVerified, manageVerifiedUser, manageVerifiedRole, manageVerifiedPlatform, watchVerifiedIdentity } from '../services/verifiedAuth';
import { assertCartAvailability } from '../services/cartAvailability';
import { planDamagedReceipt } from '../services/damagedReceipt';
import { isTenantAdministrator, resolveTenantRole, tenantPermissions, tenantOperationPermissions } from '../services/tenantIdentity';
import { createVerifiedCompanyAdmin } from '../services/createVerifiedCompanyAdmin';
import { ensureCompanyRole } from '../services/companyRoles';
import { createTenantWriter, assertTenantData } from '../services/tenantWrites';
import { useBusinessSummary } from '../services/useBusinessSummary';
import { bogotaDateKey } from '../services/incomeChart';
import { useDashboardInventory, type DashboardInventoryRequest } from '../services/useDashboardInventory';
import { useDashboardActivity } from '../services/useDashboardActivity';
import { useDashboardSales } from '../services/useDashboardSales';
import { currentSalesMonth, type SalesRange } from '../services/dashboardSalesRange';
import { useCompanyCollection } from '../services/useCompanyCollection';
import { subscribeStoreRows } from '../services/storeSubscriptions';
import { isolateLegacyCategoryForStore } from '../services/legacyCategoryIsolation';
import { belongsToCompany, selectCompanyCategories } from '../services/companyCategories';
import { hasPlatformDeveloperAccess, isPlatformOwner, isPlatformRole, assertCompanyRole, assertPlatformOwnerAction, PLATFORM_OWNER_USER_ID, type PlatformDeveloperGrant } from '../services/developerAccess';
import { setPlatformDeveloper } from '../services/platformDevelopers';
import { operationContextKey } from '../services/operationContext';
import { commitUniqueLegacyUser } from '../services/uniqueLegacyUsers';

import React, { useState, useCallback, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { db, auth } from '../firebase';
import { 
  collection, 
  doc as nativeDoc,
  getDoc, 
  getDocs, 
  setDoc as nativeSetDoc,
  updateDoc as nativeUpdateDoc,
  deleteDoc as nativeDeleteDoc,
  writeBatch as nativeWriteBatch,
  increment, 
  query, 
  where, 
  limit, 
  onSnapshot,
  addDoc as nativeAddDoc,
  DocumentReference,
  Query,
  WriteBatch,
  arrayUnion,
  runTransaction as nativeRunTransaction,
  orderBy,
  deleteField
} from '../services/measuredFirestore';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { Product, CartItem, View, PaymentMethod, HeldCart, Layaway, Category, Sale, Purchase, Seller, StockTake, DailyNote, CeoDailyNote, Role, LoginRecord, Store, InventoryTransfer, Incident, IncidentType, IncidentStatus, ProductHistoryLog, ProductChangeType, PayrollRecord, Customer, Payment, PendingDetailedVerification, Expense, ExpenseCategory, GiftVoucher, FinancialRecord, Loan, Company, DEFAULT_COMPANY_ID, DEFAULT_CLIENT_ALLOWED_VIEWS } from '../types';
import Header from './Header';
import { ViewFiltersProvider } from '../services/viewFilters';
import AppErrorBoundary from './AppErrorBoundary';
import VestikaLoader from './VestikaLoader';
import { useStoreCollection } from '../services/useStoreCollection';
import type { PurchaseStockSourceState } from '../services/purchaseStock';
import LoginView from './LoginView';
const ReportsModal = lazy(() => import('./ReportsView'));
import { INITIAL_CATEGORIES, INITIAL_PRODUCTS, INITIAL_ROLES, INITIAL_SELLERS, INITIAL_STORES, formatCOP, toTitleCase, generateUniqueSku, normalizeText } from '../constants';
import ReceiptModal from './ReceiptModal';
import RecaudoReceiptModal from './RecaudoReceiptModal';
import { reuploadImageFromUrl, uploadImageAndGetURL } from '../services/storageService';
import { InventoryVerificationModal } from './InventoryVerificationModal';
import PendingIncidentsBriefingModal from './PendingIncidentsBriefingModal';
import { PwaInstallModal } from './PwaInstallModal';

const PosView = lazy(() => import('./PosView'));
const InventoryView = lazy(() => import('./InventoryView'));
const InventoryTransferView = lazy(() => import('./InventoryTransferView').then(module => ({ default: module.InventoryTransferView })));
const WarehousePanel = lazy(() => import('./WarehousePanel'));
const WarehouseSettingsDialog = lazy(() => import('./WarehouseSettingsDialog'));
const InventoryWarehouseSection = lazy(() => import('./InventoryWarehouseSection'));
const LayawayView = lazy(() => import('./LayawayView').then(module => ({ default: module.LayawayView })));
const SalesView = lazy(() => import('./SalesView'));
const PurchasesView = lazy(() => import('./PurchasesView'));
const SellersView = lazy(() => import('./SellersView'));
const StoresView = lazy(() => import('./StoresView'));
const StockTakeHistoryView = lazy(() => import('./StockTakeHistoryView'));
const CustomersView = lazy(() => import('./CustomersView'));
const SettingsView = lazy(() => import('./SettingsView').then(module => ({ default: module.SettingsView })));
const PayrollView = lazy(() => import('./PayrollView'));
const RoleManagerView = lazy(() => import('./RoleManagerView'));
const IncidentsView = lazy(() => import('./IncidentsView'));
const CeoCenterView = lazy(() => import('./CeoCenterView').then(module => ({ default: module.CeoCenterView })));
const DeveloperCenterView = lazy(() => import('./DeveloperCenterView'));
const ReadDiagnosticsPanel = lazy(() => import('./ReadDiagnosticsPanel'));
const DashboardView = lazy(() => import('./DashboardView'));
const BusinessOverview = lazy(() => import('./BusinessOverview'));
const dashboardInventorySummaryEnabled = import.meta.env?.VITE_DASHBOARD_INVENTORY_SUMMARY === 'true';
const monthlyDashboardChartEnabled = import.meta.env?.VITE_DASHBOARD_MONTHLY_CHART === 'true';
const dashboardActivityEnabled = import.meta.env?.VITE_DASHBOARD_ACTIVITY_SUMMARY === 'true';
const paymentIndexRequired = import.meta.env?.VITE_DASHBOARD_PAYMENT_INDEX === 'true';
const monthlyDashboardSalesEnabled = import.meta.env?.VITE_DASHBOARD_MONTHLY_SALES === 'true';
const dailySummaryEnabled = import.meta.env?.VITE_DASHBOARD_SUMMARY === 'true';
const scopedStoreLoadingEnabled = import.meta.env?.VITE_STORE_SCOPED_LOADING === 'true';
const SmartAccountantView = lazy(() => import('./SmartAccountantView'));
const FinancialReconciliationView = lazy(() => import('./FinancialReconciliationView'));
const GiftVouchersView = lazy(() => import('./GiftVouchersView'));
const TagScanningView = lazy(() => import('./TagScanningView').then(module => ({ default: module.TagScanningView })));

const hexToRgb = (hex: string) => {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : null;
};

const attachFirestoreListener = <T extends { id: string }>(query: Query, setter: React.Dispatch<React.SetStateAction<T[]>>) => {
  let active = true;
  const unsubscribe = onSnapshot(query, snapshot => {
    if (!active) return;
    const list: T[] = snapshot.docs.map(doc => ({ ...(doc.data() as object), id: doc.id } as T));
    setter(list);
  }, error => {
    console.error(`Error attaching listener:`, error);
  });
  return () => { active = false; unsubscribe(); };
};

const cleanObject = (obj: any) => {
  const newObj = { ...obj };
  Object.keys(newObj).forEach(key => {
    if (newObj[key] === undefined) {
      delete newObj[key];
    }
  });
  return newObj;
};

const getRoleUserType = (role?: Role): 'admin' | 'seller' | 'developer' => {
  if (!role) return 'seller';
  const normalizedName = (role.name || '').toLowerCase().trim();
  if (
    role.userType === 'developer' ||
    normalizedName === 'developer' ||
    normalizedName === 'desarrollador'
  ) return 'developer';
  if (
    role.userType === 'admin' ||
    normalizedName === 'administrator' ||
    normalizedName === 'administrador' ||
    role.permissions?.includes(View.ROLE_MANAGER) ||
    role.permissions?.includes(View.CEO_CENTER)
  ) return 'admin';
  return 'seller';
};

const App: React.FC<{ initialSession?: VerifiedSession }> = ({ initialSession }) => {
  const measurementVisible = useMeasurementVisibility();
  const [giftVouchers, setGiftVouchers] = useState<GiftVoucher[]>([]);
  const [currentView, setCurrentView] = useState<View>(() => initialSession && getRoleUserType(initialSession.role) === 'seller' ? View.POS : View.DASHBOARD);
  useEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, [currentView]);
  const [inventory, setInventory] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [layaways, setLayaways] = useState<Layaway[]>([]);
  const [stockTakes, setStockTakes] = useState<StockTake[]>([]);
  const [dailyNotes, setDailyNotes] = useState<DailyNote[]>([]);
  const [ceoNotes, setCeoNotes] = useState<CeoDailyNote[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginRecord[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [productHistory, setProductHistory] = useState<ProductHistoryLog[]>([]);
  const [payrollHistory, setPayrollHistory] = useState<PayrollRecord[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>([]);
  const [categoryState, setCategoryState] = useState<{ companyId: string; items: Category[] }>({ companyId: '', items: [] });
  const categoryRepairs = useRef(new Set<string>());
  const [sellers, setSellers] = useState<Seller[]>(initialSession ? [initialSession.user] : []);
  const [roles, setRoles] = useState<Role[]>(initialSession ? [initialSession.role] : []);
  const [stores, setStores] = useState<Store[]>(initialSession ? [initialSession.store] : []);
  const [companies, setCompanies] = useState<Company[]>(initialSession ? [initialSession.company] : []);
  const [activeCompanyId, setActiveCompanyId] = useState<string>(initialSession?.user.companyId || localStorage.getItem('activeCompanyId') || DEFAULT_COMPANY_ID);
  const [allSales, setAllSales] = useState<Sale[]>([]);
  const [allLayaways, setAllLayaways] = useState<Layaway[]>([]);
  const [allIncidents, setAllIncidents] = useState<Incident[]>([]);
  const transfersInFlight = useRef(new Set<string>());
  const salesInFlight = useRef(new Set<string>());
  const layawaysInFlight = useRef(new Set<string>());
  const [activeCart, setActiveCart] = useState<CartItem[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [inventoryTransfers, setInventoryTransfers] = useState<InventoryTransfer[]>([]);
  const [currentUser, setCurrentUser] = useState<Seller | null>(initialSession?.user || null);
  const [developerGrant, setDeveloperGrant] = useState<PlatformDeveloperGrant | null>(null);
  const [developerGrants, setDeveloperGrants] = useState<PlatformDeveloperGrant[]>([]);
  const [currentStoreId, setCurrentStoreId] = useState<string | null>(initialSession?.user.storeId || localStorage.getItem('currentStoreId'));
  const currentStoreIdRef = useRef<string | null>(currentStoreId);
  const inventoryByStoreRef = useRef<Map<string, Product[]>>(new Map());
  const [theme, setTheme] = useState<'light' | 'dark'>(localStorage.getItem('theme') as 'light' | 'dark' || 'dark');
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isAppReady, setIsAppReady] = useState(false);
  const [saleForReceipt, setSaleForReceipt] = useState<Sale | null>(null);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [lastRecaudo, setLastRecaudo] = useState<Incident | null>(null);
  const [showRecaudoReceipt, setShowRecaudoReceipt] = useState(false);
  const [isRecompressing, setIsRecompressing] = useState(false);
  const [recompressProgress, setRecompressProgress] = useState({ current: 0, total: 0 });
  const [shouldIncludeDisabledProducts, setShouldIncludeDisabledProducts] = useState<boolean>(false);
  const [isGlobalMode, setIsGlobalMode] = useState<boolean>(false);
  const [globalInventoryForSearch, setGlobalInventoryForSearch] = useState<Product[]>([]);
  const [purchaseStockStatus, setPurchaseStockStatus] = useState<{ key: string; states: Map<string, PurchaseStockSourceState> }>({ key: '', states: new Map() });
  const [verifiedProducts, setVerifiedProducts] = useState<Set<string>>(new Set());
  const [isReportsModalOpen, setIsReportsModalOpen] = useState(false);
  const [dashboardDetail, setDashboardDetail] = useState<{ key: string; section?: string } | null>(null);
  const [warehouseView, setWarehouseView] = useState<
    { mode: 'history' | 'settings' | 'count' } | { mode: 'move'; productId: string; direction: WarehouseDirection } | null
  >(null);
  const [isVerificationModalOpen, setIsVerificationModalOpen] = useState(false);
  const [isVerificationInventoryLoading, setIsVerificationInventoryLoading] = useState(false);
  const [verificationInventoryError, setVerificationInventoryError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [ceoActivationScope, setCeoActivationScope] = useState('');
  const [ceoSelectedStoreId, setCeoSelectedStoreId] = useState<string>('all');
  const [ceoSales, setCeoSales] = useState<Sale[]>([]);
  const [ceoLayaways, setCeoLayaways] = useState<Layaway[]>([]);
  const [ceoPurchases, setCeoPurchases] = useState<Purchase[]>([]);
  const [ceoExpenses, setCeoExpenses] = useState<Expense[]>([]);
  const [isCeoCenterActivated, setIsCeoCenterActivated] = useState(false);
  
  const [hasShownBriefing, setHasShownBriefing] = useState(false);
  const [isBriefingModalOpen, setIsBriefingModalOpen] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      // Prevent standard browser bar from displaying
      e.preventDefault();
      // Store the event so it can be triggered later
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const [loadFullPurchases, setLoadFullPurchases] = useState(false);

  const [accountingChatScope, setAccountingChatScope] = useState('');
  const [accountingChatHistory, setAccountingChatHistory] = useState<any[]>([]);
  const [financialRecords, setFinancialRecords] = useState<FinancialRecord[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);

  const handleToggleProductVerification = (productId: string) => {
    setVerifiedProducts(prev => {
        const newSet = new Set(prev);
        if (newSet.has(productId)) newSet.delete(productId);
        else newSet.add(productId);
        return newSet;
    });
  };

  const handleClearVerifications = useCallback(() => {
      setVerifiedProducts(new Set());
  }, []);

  const isOwner = isPlatformOwner(currentUser);
  const isDeveloper = hasPlatformDeveloperAccess(currentUser, developerGrant);
  // Identity stays attached to the signed-in user; operational context can only
  // be changed across companies by an authorized platform developer.
  const operationalCompanyId = isDeveloper
    ? activeCompanyId || DEFAULT_COMPANY_ID
    : currentUser?.companyId || stores.find(store => store.id === currentUser?.storeId)?.companyId || DEFAULT_COMPANY_ID;

  const selectStore = (id: string | null) => {
    currentStoreIdRef.current = id;
    setInventory(id ? inventoryByStoreRef.current.get(id) || [] : []);
    setCurrentStoreId(id);
    if (id) localStorage.setItem('currentStoreId', id);
    else localStorage.removeItem('currentStoreId');
  };

  const handleSwitchStore = (id: string) => {
    if (!currentUser || !stores.some(store => store.id === id && (store.companyId || DEFAULT_COMPANY_ID) === operationalCompanyId)) return;
    if (id === currentStoreIdRef.current) return;
    // Never leave the previous store's products visible. Administrators already
    // keep each authorized store inventory in memory, so revisiting a store is instant.
    selectStore(id);
  };

  const handleConnectCompany = (id: string) => {
    if (!isDeveloper || !companies.some(company => company.id === id)) return;
    const companyStores = stores.filter(store => (store.companyId || DEFAULT_COMPANY_ID) === id);
    const storeId = companyStores.find(store => store.id === currentStoreIdRef.current)?.id || companyStores[0]?.id || null;
    if (id !== operationalCompanyId) inventoryByStoreRef.current.clear();
    setActiveCompanyId(id);
    localStorage.setItem('activeCompanyId', id);
    selectStore(storeId);
  };
  
  const currentStore = useMemo(() => {
    const store = stores.find(s => s.id === currentStoreId && (s.companyId || DEFAULT_COMPANY_ID) === operationalCompanyId);
    const company = companies.find(c => c.id === operationalCompanyId);

    const primaryColor = store?.accentColor || company?.primaryColor || '#ff007f';
    const primaryHover = store?.accentColorHover || company?.primaryColorHover || '#d9006c';
    const secondaryColor = store?.secondaryColor || store?.accentColorHover || company?.secondaryColor || '#8b5cf6';

    const rgb = hexToRgb(primaryColor);
    if (rgb) document.documentElement.style.setProperty('--color-accent', `${rgb.r} ${rgb.g} ${rgb.b}`);
    const hoverRgb = hexToRgb(primaryHover);
    if (hoverRgb) document.documentElement.style.setProperty('--color-accent-hover', `${hoverRgb.r} ${hoverRgb.g} ${hoverRgb.b}`);
    const secRgb = hexToRgb(secondaryColor);
    if (secRgb) document.documentElement.style.setProperty('--color-accent-secondary', `${secRgb.r} ${secRgb.g} ${secRgb.b}`);

    return store;
  }, [currentStoreId, stores, companies, operationalCompanyId]);

  const currentCompany = useMemo(() => {
    if (!currentUser) return null;
    return companies.find(c => c.id === operationalCompanyId) || null;
  }, [currentUser, operationalCompanyId, companies]);

  const isAdmin = useMemo(() => {
      if (!currentUser || !roles.length) return false;
      return getRoleUserType(resolveTenantRole(currentUser, roles, stores)) === 'admin';
  }, [currentUser, roles, stores]);

  useEffect(() => {
    setDeveloperGrant(null);
    if (!isAuthReady || !currentUser || isOwner) return;
    let active = true;
    const unsubscribe = onSnapshot(nativeDoc(db, 'platformDevelopers', currentUser.id), snapshot => {
      if (active) setDeveloperGrant(snapshot.exists() ? snapshot.data() as PlatformDeveloperGrant : null);
    }, () => { if (active) setDeveloperGrant(null); });
    return () => { active = false; unsubscribe(); };
  }, [isAuthReady, currentUser?.id, isOwner]);
  useEffect(() => {
    setDeveloperGrants([]);
    if (!isAuthReady || !isOwner || currentView !== View.DEVELOPER_CENTER) return;
    let active = true;
    const unsubscribe = onSnapshot(collection(db, 'platformDevelopers'), snapshot => {
      if (active) setDeveloperGrants(snapshot.docs.map(document => document.data() as PlatformDeveloperGrant).filter(grant => grant.grantedBy === PLATFORM_OWNER_USER_ID));
    });
    return () => { active = false; unsubscribe(); };
  }, [isAuthReady, isOwner, currentView]);

  // Multi-company isolation: every operational view is scoped to exactly one company.
  // Developers can switch the operational context from Developer Center, but only
  // Developer Center itself receives the global companies/stores/users collections.
  const categories = useMemo(() => selectCompanyCategories(categoryState, operationalCompanyId), [categoryState, operationalCompanyId]);

  const visibleStores = useMemo(() => {
    return stores.filter(s => (s.companyId || DEFAULT_COMPANY_ID) === operationalCompanyId);
  }, [stores, operationalCompanyId]);

  const visibleStoreIds = useMemo(() => {
    return new Set(visibleStores.map(s => s.id));
  }, [visibleStores]);

  const isOperationalView = currentView !== View.DEVELOPER_CENTER;
  const companyStoreKey = JSON.stringify([...visibleStoreIds].sort());
  const dataScope = `${currentUser?.id || ''}:${operationalCompanyId}`;
  const dashboardKey = `${dataScope}:${currentStoreId}`;
  const [dashboardSalesRequest, setDashboardSalesRequest] = useState<{ key: string; ranges: SalesRange[] }>({ key: '', ranges: [currentSalesMonth()] });
  const onDashboardSalesRanges = useCallback((ranges: SalesRange[]) => setDashboardSalesRequest(previous => previous.key === dashboardKey && JSON.stringify(previous.ranges) === JSON.stringify(ranges) ? previous : { key: dashboardKey, ranges }), [dashboardKey]);
  const [dashboardSummaryRequest, setDashboardSummaryRequest] = useState({ key: "", start: bogotaDateKey(new Date()), end: bogotaDateKey(new Date()), year: new Date().getFullYear() });
  const onDashboardSummaryRange = useCallback((value: { start: string; end: string; year: number }) => setDashboardSummaryRequest(previous => previous.key === dashboardKey && previous.start === value.start && previous.end === value.end && previous.year === value.year ? previous : { key: dashboardKey, ...value }), [dashboardKey]);
  const summaryRange = dashboardSummaryRequest.key === dashboardKey ? dashboardSummaryRequest : { start: bogotaDateKey(new Date()), end: bogotaDateKey(new Date()), year: new Date().getFullYear() };
  const dashboardBusinessSummary = useBusinessSummary(operationalCompanyId, currentStoreId || "", summaryRange.start, summaryRange.end, summaryRange.year, dataScope, currentView === View.DASHBOARD && (monthlyDashboardChartEnabled || monthlyDashboardSalesEnabled || dashboardInventorySummaryEnabled));
  const monthlyDashboard = monthlyDashboardSalesEnabled && currentView === View.DASHBOARD && (!paymentIndexRequired || dashboardBusinessSummary.ready && !dashboardBusinessSummary.error && dashboardBusinessSummary.meta?.paymentIndexVersion === 1);
  const dashboardSummaryPending = monthlyDashboardSalesEnabled && paymentIndexRequired && currentView === View.DASHBOARD && !dashboardBusinessSummary.metadataLoaded && !dashboardBusinessSummary.error;
  const activityRequested = dashboardActivityEnabled && currentView === View.DASHBOARD && !!currentUser;
  const activityReady = activityRequested && dashboardBusinessSummary.ready && !dashboardBusinessSummary.error && dashboardBusinessSummary.meta?.dashboardActivityVersion === 1;
  const dashboardActivity = useDashboardActivity(operationalCompanyId, currentStoreId, dataScope, !!activityReady && isAuthReady, dashboardSalesRequest.key === dashboardKey ? dashboardSalesRequest.ranges : [currentSalesMonth()]);
  const activityMode = activityRequested && !dashboardBusinessSummary.error && (!dashboardBusinessSummary.metadataLoaded || activityReady && !dashboardActivity.error);
  const activityLoading = activityMode && (!activityReady || dashboardActivity.loading);
  const dashboardLayaways = activityMode ? dashboardActivity.layaways : layaways;
  const dashboardIncidents = activityMode ? dashboardActivity.incidents : incidents;
  const inventorySummaryReady = !!dashboardBusinessSummary.ready && Number.isFinite(dashboardBusinessSummary.meta?.inventoryValue);
  const summaryInventoryMode = dashboardInventorySummaryEnabled && currentView === View.DASHBOARD && !dashboardBusinessSummary.error && (!dashboardBusinessSummary.metadataLoaded || inventorySummaryReady);
  const [dashboardInventoryRequest, setDashboardInventoryRequest] = useState<{ key: string; request: DashboardInventoryRequest }>({ key: '', request: { productIds: [], full: false } });
  const onDashboardInventoryRequest = useCallback((request: DashboardInventoryRequest) => setDashboardInventoryRequest(previous => previous.key === dashboardKey && JSON.stringify(previous.request) === JSON.stringify(request) ? previous : { key: dashboardKey, request }), [dashboardKey]);
  useEffect(() => { if (currentView !== View.DASHBOARD) setDashboardInventoryRequest({ key: '', request: { productIds: [], full: false } }); }, [currentView]);
  const summaryOnly = dailySummaryEnabled && currentView === View.DASHBOARD && dashboardDetail?.key !== dashboardKey;
  const openDashboardDetails = (section?: string) => setDashboardDetail({ key: dashboardKey, section });
  useEffect(() => { setDashboardDetail(null); }, [currentView, dashboardKey]);
  const operationContext = operationContextKey(currentUser?.id, operationalCompanyId, currentStoreId);
  const [settledDataContext, setSettledDataContext] = useState(operationContext);
  const dataContextReady = settledDataContext === operationContext;
  const suggestedCustomers = useMemo(() => customerSuggestions(operationalCompanyId, currentStoreId || '', customers, sales, layaways), [operationalCompanyId, currentStoreId, customers, sales, layaways]);
  const overlayScope = `${operationContext}:${currentView}`;
  const [settledOverlayScope, setSettledOverlayScope] = useState(overlayScope);
  useEffect(() => {
    setWarehouseView(null); setIsReportsModalOpen(false); setIsVerificationModalOpen(false); setIsBriefingModalOpen(false);
    setShowReceiptModal(false); setSaleForReceipt(null); setShowRecaudoReceipt(false); setLastRecaudo(null);
    setVerificationInventoryError(null); setIsVerificationInventoryLoading(false);
    setSettledOverlayScope(overlayScope);
  }, [overlayScope]);
  const operationContextRef = useRef({ key: operationContext, version: 0 });
  if (operationContextRef.current.key !== operationContext) operationContextRef.current = { key: operationContext, version: operationContextRef.current.version + 1 };
  const contextAtRender = operationContextRef.current;
  useEffect(() => {
    setLastRecaudo(null); setShowRecaudoReceipt(false);
    setActiveCart([]); setVerifiedProducts(new Set()); setSaleForReceipt(null); setShowReceiptModal(false);
    setSales([]); setPurchases([]); setLayaways([]); setStockTakes([]);
    setDailyNotes([]); setLoginHistory([]); setProductHistory([]);
    setPayrollHistory([]); setCustomers([]); setHeldCarts([]); setExpenses([]);
    setIncidents([]); setGiftVouchers([]); setFinancialRecords([]); setLoans([]); setExpenseCategories([]); setAccountingChatHistory([]);
    setSettledDataContext(operationContext);
  }, [currentStoreId, dataScope]);
  useEffect(() => {
    inventoryByStoreRef.current.clear();
    setInventory([]); setInventoryTransfers([]); setCeoNotes([]);
    setCeoSales([]); setCeoLayaways([]); setCeoPurchases([]); setCeoExpenses([]);
    setIsCeoCenterActivated(false); setCeoSelectedStoreId('all'); setIsReportsModalOpen(false);
    setAllSales([]); setAllLayaways([]); setAllIncidents([]); setGlobalInventoryForSearch([]);
    setPurchaseStockStatus({ key: '', states: new Map() });
  }, [dataScope]);
  // Store metadata may arrive after the active catalog. Keep authorized rows;
  // the seller listener stays connected and will not resend an unchanged snapshot.
  useEffect(() => {
    for (const id of inventoryByStoreRef.current.keys()) {
      if (!visibleStoreIds.has(id)) inventoryByStoreRef.current.delete(id);
    }
    setGlobalInventoryForSearch(previous => {
      const next = previous.filter(product => visibleStoreIds.has(product.storeId));
      return next.length === previous.length ? previous : next;
    });
  }, [dataScope, companyStoreKey]);
  const readMeasurementUser = useRef(currentUser?.id);
  useEffect(() => {
    // Preserve an enabled measurement through the first anonymous -> user handoff.
    // Logout or replacement of an existing user still clears all observations.
    const previousUser = readMeasurementUser.current;
    if (previousUser && previousUser !== currentUser?.id || !measurementVisible) clearReadMeasurement();
    readMeasurementUser.current = currentUser?.id;
    setReadContext(currentUser ? { view: String(currentView), companyId: operationalCompanyId, storeId: currentStoreId || '' } : { view: 'Login', companyId: '', storeId: '' });
  }, [currentView, operationalCompanyId, currentStoreId, currentUser?.id, measurementVisible]);
  const tenantWriter = useMemo(() => createTenantWriter(db, { companyId: operationalCompanyId, storeIds: visibleStoreIds }), [operationalCompanyId, visibleStoreIds]);
  const { setDoc, updateDoc, deleteDoc, addDoc, runTransaction } = tenantWriter;
  const doc = ((...args: any[]) => { const ref = (nativeDoc as any)(...args); if (args.length === 1) tenantWriter.registerNew(ref); return ref; }) as typeof nativeDoc;
  const writeBatch = (_?: any) => tenantWriter.writeBatch();

  const visibleRoles = useMemo(() => roles.filter(role => (role.companyId || DEFAULT_COMPANY_ID) === operationalCompanyId && !isPlatformRole(role)).map(role => ({ ...role, permissions: role.permissions.filter(view => view !== View.DEVELOPER_CENTER) })), [roles, operationalCompanyId]);
  const roleRepairs = useRef(new Set<string>());
  const isolateSellerRole = async (seller: Seller) => {
    const companyId = seller.companyId || stores.find(store => store.id === seller.storeId)?.companyId || DEFAULT_COMPANY_ID;
    const roleId = await ensureCompanyRole(db, seller.roleId, companyId);
    if (roleId === seller.roleId) return;
    const scope = { companyId, storeIds: new Set<string>(stores.filter(store => (store.companyId || DEFAULT_COMPANY_ID) === companyId).map(store => store.id)) };
    await createTenantWriter(db, scope).updateDoc(doc(db, 'sellers', seller.id), { roleId, companyId });
  };
  useEffect(() => {
    if (!currentUser || !isAppReady) return;
    sellers.forEach(seller => {
      const companyId = seller.companyId || stores.find(store => store.id === seller.storeId)?.companyId || DEFAULT_COMPANY_ID;
      const role = roles.find(item => item.id === seller.roleId);
      if (companyId !== operationalCompanyId || !role || isPlatformRole(role) || companyId === DEFAULT_COMPANY_ID || (role.companyId || DEFAULT_COMPANY_ID) !== DEFAULT_COMPANY_ID || roleRepairs.current.has(seller.id)) return;
      roleRepairs.current.add(seller.id);
      isolateSellerRole(seller).catch(error => console.error('Error isolating user role:', error)).finally(() => roleRepairs.current.delete(seller.id));
    });
  }, [currentUser?.id, isAppReady, sellers, stores, roles, operationalCompanyId]);
  useEffect(() => {
    if (!currentUser) return;
    const seller = sellers.find(item => item.id === currentUser.id);
    const store = stores.find(item => item.id === seller?.storeId);
    const sellerCompanyId = seller?.companyId || store?.companyId || DEFAULT_COMPANY_ID;
    if (seller && (seller.isDisabled || seller.storeId !== currentUser.storeId || sellerCompanyId !== currentUser.companyId)) {
      handleLogout();
      return;
    }
    if (seller && seller.roleId !== currentUser.roleId) setCurrentUser(user => user ? { ...user, roleId: seller.roleId } : user);
  }, [sellers, stores, currentUser?.id, currentUser?.roleId, currentUser?.storeId, currentUser?.companyId]);

  const visibleSellers = useMemo(() => sellers.filter(seller => {
    try { assertTenantData('sellers', seller, { companyId: operationalCompanyId, storeIds: visibleStoreIds }); return true; } catch { return false; }
  }), [sellers, operationalCompanyId, visibleStoreIds]);

  // If a developer changes company context, never leave an operational store from
  // another company selected. This prevents store-specific listeners from reading
  // data belonging to the previous company.
  useEffect(() => {
    if (!currentUser) return;
    if (currentStoreId && visibleStoreIds.has(currentStoreId)) return;
    const nextStoreId = isDeveloper ? visibleStores[0]?.id || null : visibleStoreIds.has(currentUser.storeId) ? currentUser.storeId : null;
    if (currentStoreId !== nextStoreId) selectStore(nextStoreId);
  }, [currentUser?.id, currentUser?.storeId, isDeveloper, currentStoreId, companyStoreKey]);

  const userPermissions = useMemo(() => tenantPermissions(currentUser, roles, stores, isDeveloper ? undefined : currentCompany?.allowedViews), [currentUser, roles, stores, isDeveloper, currentCompany]);
  const operationPermissions = tenantOperationPermissions(currentUser, roles, stores, currentCompany?.allowedViews);
  const recordReadOnly = !isDeveloper && !operationPermissions.includes(currentView);
  const warehouseAdmin = isTenantAdministrator(resolveTenantRole(currentUser, roles, stores));
  const warehouseInScope = warehouseEnabled && !!currentStore && !!currentUser
    && currentUser.companyId === operationalCompanyId
    && (warehouseAdmin || currentUser.storeId === currentStore.id)
    && !currentStore.isDisabled && currentStore.status !== 'inactive';
  const warehouseAvailable = warehouseInScope && (warehouseAdmin || operationPermissions.includes(View.WAREHOUSE));
  const verificationCutoff = currentStore?.inventoryVerificationCutoffMinutes;
  const [verificationClock, setVerificationClock] = useState(() => Math.floor(Date.now() / 60000));
  const storeVerificationClosed = verificationCutoff != null && inventoryVerificationClosed(verificationCutoff, new Date(verificationClock * 60000));
  useEffect(() => {
    if (!isVerificationModalOpen || verificationCutoff == null) return;
    const refreshClock = () => setVerificationClock(Math.floor(Date.now() / 60000));
    refreshClock();
    const timer = window.setInterval(refreshClock, 1000);
    return () => window.clearInterval(timer);
  }, [isVerificationModalOpen, verificationCutoff]);

  const assertStoreVerificationOpen = () => {
    if (verificationCutoff != null && inventoryVerificationClosed(verificationCutoff)) {
      throw new Error(inventoryVerificationClosedMessage(verificationCutoff));
    }
  };

  const openInventoryVerification = () => {
    if (!warehouseAvailable && verificationCutoff != null && inventoryVerificationClosed(verificationCutoff)) {
      alert(inventoryVerificationClosedMessage(verificationCutoff));
      return;
    }
    setVerificationClock(Math.floor(Date.now() / 60000));
    setIsVerificationModalOpen(true);
  };
  const canConfigureWarehouse = warehouseAdmin && warehouseInScope && (warehouseAvailable || operationPermissions.includes(View.PURCHASES));
  const canAccessCurrentView = isDeveloper || userPermissions.includes(currentView);

  // Enforce role permissions at the view level, not only in navigation.
  // This prevents login/default/stale views from exposing modules the role cannot access.
  useEffect(() => {
    if (!currentUser || isDeveloper || roles.length === 0) return;

    if (userPermissions.includes(currentView)) return;

    const fallbackView =
      (userPermissions.includes(View.POS) && View.POS) ||
      (userPermissions.includes(View.DASHBOARD) && View.DASHBOARD) ||
      userPermissions[0];

    if (!fallbackView && currentView === View.DEVELOPER_CENTER) setCurrentView(View.POS);
    if (fallbackView) {
      setCurrentView(fallbackView as View);
    }
  }, [currentView, currentUser, isDeveloper, roles.length, userPermissions]);

  const isVendedor = useMemo(() => {
      if (!currentUser || !roles.length) return false;
      const userRole = resolveTenantRole(currentUser, roles, stores);
      if (!userRole || !userRole.name) return false;
      const name = userRole.name.toLowerCase();
      return name === 'vendedor' || name === 'vendedores';
  }, [currentUser, roles, stores]);
  
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      if (verifiedIdentityEnabled) {
        setIsAuthReady(true);
        if (!user) setCurrentUser(null);
        return;
      }
      if (user) setIsAuthReady(true);
      else {
        signInAnonymously(auth).catch(error => {
          console.error("Anonymous sign-in failed:", error);
          alert("Error de conexión. No se pudo autenticar de forma segura.");
        });
      }
    });
    return () => unsubscribe();
  }, []);
  
  // Login must not wait for tenant data, database seeding or collection listeners.
  useEffect(() => {
    if (isAuthReady) setIsAppReady(true);
  }, [isAuthReady]);

  useEffect(() => {
    if (!isAppReady || !isAuthReady || !currentUser) return;
    const unsubscribers = [
      attachFirestoreListener(verifiedIdentityEnabled && !isDeveloper ? query(collection(db, 'stores'), where('companyId', '==', currentUser.companyId)) : query(collection(db, 'stores')), setStores),
      attachFirestoreListener(verifiedIdentityEnabled && !isDeveloper ? query(collection(db, 'roles'), where('companyId', '==', currentUser.companyId)) : query(collection(db, 'roles')), setRoles),
      attachFirestoreListener(verifiedIdentityEnabled && !isDeveloper ? query(collection(db, 'companies'), where('__name__', '==', currentUser.companyId)) : query(collection(db, 'companies')), setCompanies),
    ];
    return () => unsubscribers.forEach(unsub => unsub());
  }, [isAppReady, isAuthReady, currentUser?.id, currentUser?.companyId, isDeveloper]);

  useEffect(() => {
    if (!isOperationalView || !isAppReady || !isAuthReady || !currentUser || scopedStoreLoadingEnabled && ![View.POS,View.CEO_CENTER].includes(currentView)) return;
    let active = true;
    const rows = new Map<string, CeoDailyNote[]>();
    const queries = operationalCompanyId === DEFAULT_COMPANY_ID
      ? [...visibleStoreIds].map(id => query(collection(db, 'daily_notes'), where('tienda', '==', id)))
      : [query(collection(db, 'daily_notes'), where('companyId', '==', operationalCompanyId))];
    if (operationalCompanyId === DEFAULT_COMPANY_ID) queries.push(query(collection(db, 'daily_notes'), where('tienda', '==', 'all')));
    const unsubscribers = queries.map((q, index) => onSnapshot(q, snapshot => {
      if (!active) return;
      rows.set(String(index), snapshot.docs.map(document => ({ ...document.data(), id: document.id } as CeoDailyNote)).filter(note => { try { assertTenantData('daily_notes', note, { companyId: operationalCompanyId, storeIds: visibleStoreIds }); return true; } catch { return false; } }));
      setCeoNotes([...new Map([...rows.values()].flat().map(note => [note.id, note])).values()]);
    }));
    return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()); };
  }, [isOperationalView, isAppReady, isAuthReady, currentUser?.id, operationalCompanyId, companyStoreKey, currentView]);

  useEffect(() => {
    if (!isAppReady || !isAuthReady || !currentUser) return;
    const unsubscribers = [
      attachFirestoreListener(verifiedIdentityEnabled && !isDeveloper ? query(collection(db, 'sellers'), where('companyId', '==', currentUser.companyId)) : query(collection(db, 'sellers')), setSellers)
    ];
    return () => unsubscribers.forEach(unsub => unsub());
  }, [currentUser?.id, currentUser?.companyId, isAppReady, isAuthReady, isDeveloper]);
  
  useEffect(() => {
    if (!isOperationalView || !isAppReady || !isAuthReady || !currentUser) return;
    const companyId = operationalCompanyId;
    // The original company also retains its historical untagged categories.
    const categoryQuery = companyId === DEFAULT_COMPANY_ID
      ? query(collection(db, 'categories'))
      : query(collection(db, 'categories'), where('companyId', '==', companyId));
    let active = true;
    const unsubscribe = onSnapshot(categoryQuery, snapshot => {
      if (!active) return;
      const items = snapshot.docs.map(document => ({ ...document.data(), id: document.id } as Category));
      setCategoryState({ companyId, items: items.filter(category => belongsToCompany(category, companyId)) });
    }, error => {
      if (!active) return;
      console.error('Error loading company categories:', error);
      setCategoryState({ companyId, items: [] });
    });
    return () => { active = false; unsubscribe(); };
  }, [isOperationalView, isAppReady, isAuthReady, currentUser?.id, operationalCompanyId]);

  useEffect(() => {
    if (!isOperationalView || !isAppReady || !isAuthReady || !currentUser || scopedStoreLoadingEnabled && currentView !== View.INVENTORY_TRANSFER) return;
    let active = true;
    const ids = [...visibleStoreIds];
    const rows = new Map<string, InventoryTransfer[]>();
    const unsubscribers = ids.map(id => onSnapshot(query(collection(db, 'inventoryTransfers'), where('fromStoreId', '==', id)), snapshot => {
      if (!active) return;
      rows.set(id, snapshot.docs.map(document => ({ ...document.data(), id: document.id } as InventoryTransfer)));
      setInventoryTransfers(ids.flatMap(store => rows.get(store) || []).filter(transfer => {
        try { assertTenantData('inventoryTransfers', transfer, { companyId: operationalCompanyId, storeIds: visibleStoreIds }); return true; } catch { return false; }
      }));
    }));
    return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()); };
  }, [isOperationalView, isAppReady, isAuthReady, currentUser?.id, operationalCompanyId, companyStoreKey, currentView]);

  const liveInventoryStoresRef = useRef<Set<string>>(new Set());
  const needsInventory = (isVerificationModalOpen && !storeVerificationClosed || !summaryOnly && [...(!summaryInventoryMode ? [View.DASHBOARD] : []), View.POS, View.INVENTORY, View.WAREHOUSE, View.INVENTORY_TRANSFER, View.LAYAWAY, View.PURCHASES, View.SETTINGS, View.INCIDENTS, View.ACCOUNTING, View.TAG_SCANNING].includes(currentView));
  const liveCeo = isAppReady && isAuthReady && !!currentUser && currentView === View.CEO_CENTER && isCeoCenterActivated && ceoActivationScope === dataScope;
  const inventoryStoreKey = scopedStoreLoadingEnabled
    ? JSON.stringify(isGlobalMode && needsInventory || isReportsModalOpen || currentView === View.PURCHASES || (liveCeo && isAdmin) ? [...visibleStoreIds].sort() : needsInventory && currentStoreId && visibleStoreIds.has(currentStoreId) ? [currentStoreId] : [])
    : companyStoreKey;
  const purchaseStockKey = JSON.stringify([dataScope, inventoryStoreKey]);
  const purchaseStockStores = useMemo(() => visibleStores.filter(store =>
    isAdmin || (store.id === currentStoreId && store.id === currentUser?.storeId)
  ), [visibleStores, isAdmin, currentStoreId, currentUser?.storeId]);
  const purchaseSearchInventory = useMemo(() => currentView === View.PURCHASES
    ? globalInventoryForSearch.filter(product => visibleStoreIds.has(product.storeId)) : [],
    [currentView, globalInventoryForSearch, visibleStoreIds]);
  // A seller keeps the existing store-only catalogue; without metadata confirmation
  // we show its last available values, not a confirmed zero for missing products.
  const purchaseStockStates = useMemo<ReadonlyMap<string, PurchaseStockSourceState>>(() => {
    if (isAdmin) return purchaseStockStatus.key === purchaseStockKey ? purchaseStockStatus.states : new Map();
    return new Map(purchaseStockStores.map(store => [store.id, 'unconfirmed'] as const));
  }, [isAdmin, purchaseStockStatus, purchaseStockKey, purchaseStockStores]);
  useEffect(() => {
    if (!isOperationalView || !isAdmin || !currentUser || !isAuthReady) {
      setPurchaseStockStatus(previous => previous.key ? { key: '', states: new Map() } : previous);
      return;
    }
    let active = true;
    const storeIds: string[] = JSON.parse(inventoryStoreKey);
    const delivered = new Set<string>();
    setPurchaseStockStatus({ key: purchaseStockKey, states: new Map() });
    const updateStockStatus = (storeId: string, status: PurchaseStockSourceState) => {
      if (!active) return;
      setPurchaseStockStatus(previous => {
        if (previous.key !== purchaseStockKey || previous.states.get(storeId) === status) return previous;
        const states = new Map(previous.states);
        states.set(storeId, status);
        return { key: purchaseStockKey, states };
      });
    };
    const unsubscribers = storeIds.map(storeId => onSnapshot(query(collection(db, 'inventory'), where('storeId', '==', storeId)), { includeMetadataChanges: true }, snapshot => {
      if (!active) return;
      // Metadata-only events confirm an existing listener's data; do not rebuild
      // the catalogue or start another query when only synchronization changes.
      if (!delivered.has(storeId) || snapshot.docChanges().length > 0) {
        delivered.add(storeId);
        liveInventoryStoresRef.current.add(storeId);
        const storeInventory = snapshot.docs.map(document => ({ ...document.data(), id: document.id } as Product)).filter(isOwnInventory);
        inventoryByStoreRef.current.set(storeId, storeInventory);
        setGlobalInventoryForSearch(storeIds.flatMap(id => inventoryByStoreRef.current.get(id) || []));
        if (currentStoreIdRef.current === storeId) setInventory(storeInventory);
      }
      updateStockStatus(storeId, snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites ? 'unconfirmed' : 'ready');
    }, error => {
      liveInventoryStoresRef.current.delete(storeId);
      updateStockStatus(storeId, 'error');
      console.error(`Error loading inventory for store ${storeId}:`, error);
    }));
    return () => { active = false; storeIds.forEach(id => liveInventoryStoresRef.current.delete(id)); unsubscribers.forEach(unsubscribe => unsubscribe()); };
  }, [isOperationalView, isAdmin, currentUser?.id, inventoryStoreKey, dataScope, isAuthReady, purchaseStockKey]);


  const liveAnalytics = !!currentUser && isAdmin && (isReportsModalOpen || !scopedStoreLoadingEnabled && currentView === View.DASHBOARD && !summaryOnly);
  const companyStoreIds = [...visibleStoreIds];
  useCompanyCollection('sales', companyStoreIds, dataScope, liveAnalytics, setAllSales);
  useCompanyCollection('layaways', companyStoreIds, dataScope, liveAnalytics, setAllLayaways);
  useCompanyCollection('incidents', companyStoreIds, dataScope, liveAnalytics, setAllIncidents);
  const ceoStoreIds = ceoSelectedStoreId === 'all' ? companyStoreIds : companyStoreIds.filter(id => id === ceoSelectedStoreId);
  const ceoSalesStatus = useCompanyCollection('sales', ceoStoreIds, dataScope, liveCeo, setCeoSales, ceoStoreIds, true);
  // Non-admin sessions can only use the assigned store, even in the consolidated view.
  const [ceoLocalInventory, setCeoLocalInventory] = useState<Product[]>([]);
  const localIds = !isAdmin && currentUser?.storeId && visibleStoreIds.has(currentUser.storeId)
    && currentStoreId === currentUser.storeId ? [currentUser.storeId] : [];
  const localStockStatus = useCompanyCollection('inventory', localIds, dataScope, liveCeo && !isAdmin, setCeoLocalInventory, localIds, true);
  const ceoStockStates = isAdmin
    ? companyStoreIds.map(id => purchaseStockStates.get(id))
    : localIds.map(id => localStockStatus[id]);
  const ceoInventoryStatus = !ceoStockStates.length || ceoStockStates.includes('error')
    || (!isAdmin && ceoStoreIds.some(id => !localIds.includes(id))) ? 'error'
    : ceoStockStates.every(state => state === 'ready') ? 'ready' : 'loading';
  useCompanyCollection('layaways', ceoStoreIds, dataScope, liveCeo, setCeoLayaways);
  useCompanyCollection('purchases', ceoStoreIds, dataScope, liveCeo, setCeoPurchases);
  useCompanyCollection('expenses', ceoStoreIds, dataScope, liveCeo, setCeoExpenses);

  useEffect(() => {
    if (!isGlobalMode || !isAppReady || !currentUser) {
        if (globalInventoryForSearch.length > 0 && !isAdmin) setGlobalInventoryForSearch([]);
        return;
    }
    // Multisede inventory is cached by the on-demand loader above. Store inventory
    // continues real-time in the active operational view, avoiding a second global listener.
  }, [isGlobalMode, isAppReady, currentUser, isAdmin, globalInventoryForSearch.length]);
  
  useEffect(() => {
    if (!isOperationalView || activityMode || !currentUser || !currentStoreId || !visibleStoreIds.has(currentStoreId)) return;
    return subscribeStoreRows('incidents', currentStoreId, dataScope, rows => setIncidents(rows.filter(row => {
      try { assertTenantData('incidents', row, { companyId: operationalCompanyId, storeIds: visibleStoreIds }); return true; }
      catch { return false; }
    })));
  }, [isOperationalView, activityMode, currentUser?.id, currentStoreId, dataScope, companyStoreKey]);

  const hasDataAccess = !!currentUser && canAccessCurrentView;
  const canLoadStore = isOperationalView && isAppReady && isAuthReady && hasDataAccess && !!currentStoreId && visibleStoreIds.has(currentStoreId);


  // The verification dialog also needs inventory when opened outside a catalog view.
  // Reuse inventory ONLY when a live listener is actively keeping this store up to date;
  // otherwise fetch fresh from Firestore without persisting a frozen cache entry.
  useEffect(() => {
    if (!isVerificationModalOpen || storeVerificationClosed) return;
    let active = true;
    setVerificationInventoryError(null);
    if (!canLoadStore || !currentStoreId) {
      setVerificationInventoryError('Selecciona una sede con acceso antes de verificar inventario.');
      setIsVerificationInventoryLoading(false);
      return;
    }
    const liveStoreInventory = isAdmin && liveInventoryStoresRef.current.has(currentStoreId)
      ? inventoryByStoreRef.current.get(currentStoreId)
      : undefined;
    if (liveStoreInventory) {
      setInventory(liveStoreInventory);
      setIsVerificationInventoryLoading(false);
      return;
    }
    setIsVerificationInventoryLoading(true);
    getDocs(query(collection(db, 'inventory'), where('storeId', '==', currentStoreId)))
      .then(snapshot => {
        if (!active) return;
        const items = snapshot.docs.map(document => ({ ...document.data(), id: document.id } as Product)).filter(isOwnInventory);
        if (isAdmin && liveInventoryStoresRef.current.has(currentStoreId)) {
          inventoryByStoreRef.current.set(currentStoreId, items);
        }
        setInventory(items);
      })
      .catch(error => {
        if (!active) return;
        console.error('Error loading verification inventory:', error);
        setVerificationInventoryError('No se pudo cargar el inventario. Cierra y vuelve a abrir para reintentar.');
      })
      .finally(() => { if (active) setIsVerificationInventoryLoading(false); });
    return () => { active = false; };
  }, [isVerificationModalOpen, storeVerificationClosed, canLoadStore, currentStoreId, dataScope, isAdmin]);

  useEffect(() => {
    if (!canLoadStore || !currentStoreId || operationalCompanyId === DEFAULT_COMPANY_ID || categoryState.companyId !== operationalCompanyId) return;
    const companyId = operationalCompanyId;
    const storeId = currentStoreId;
    const ownIds = new Set(categories.map(category => category.id));
    const foreignIds = [...new Set<string>(inventory.filter(product => product.storeId === storeId && product.categoryId && !ownIds.has(product.categoryId)).map(product => product.categoryId))];
    foreignIds.forEach(originalId => {
      const repairKey = `${companyId}:${storeId}:${originalId}`;
      if (categoryRepairs.current.has(repairKey)) return;
      categoryRepairs.current.add(repairKey);
      const productIds = inventory.filter(product => product.storeId === storeId && product.categoryId === originalId).map(product => product.id);
      const repair = () => isolateLegacyCategoryForStore(db, companyId, storeId, originalId, productIds);
      repair().catch(error => console.error('Error isolating legacy category:', error)).finally(() => categoryRepairs.current.delete(repairKey));
    });
  }, [canLoadStore, currentStoreId, operationalCompanyId, categoryState, inventory]);

  const dashboardInventory = useDashboardInventory(operationalCompanyId, currentStoreId, dataScope, canLoadStore && summaryInventoryMode, dashboardInventoryRequest.key === dashboardKey ? dashboardInventoryRequest.request : { productIds: [], full: false });
  useStoreCollection('inventory', currentStoreId, dataScope, canLoadStore && !isAdmin && needsInventory, setInventory);
  const dashboardSalesStatus = useDashboardSales(operationalCompanyId, currentStoreId, dataScope, canLoadStore && monthlyDashboard, dashboardSalesRequest.key === dashboardKey ? dashboardSalesRequest.ranges : [currentSalesMonth()], setSales);
  useStoreCollection('sales', currentStoreId, dataScope, canLoadStore && !summaryOnly && !monthlyDashboard && !dashboardSummaryPending && [View.DASHBOARD, View.POS, View.INVENTORY, View.CUSTOMERS, View.PAYROLL, View.INCIDENTS, View.ACCOUNTING].includes(currentView), setSales);
  // Dashboard's visible reports do not consume purchase records. Load them
  // in the operational screens that need them instead of during every login.
  useStoreCollection('purchases', currentStoreId, dataScope, canLoadStore && [View.POS, View.INVENTORY, View.PURCHASES, View.ACCOUNTING].includes(currentView), setPurchases);
  useStoreCollection('layaways', currentStoreId, dataScope, canLoadStore && !activityMode && [View.DASHBOARD, View.POS, View.INVENTORY, View.LAYAWAY, View.CUSTOMERS, View.PAYROLL, View.ACCOUNTING].includes(currentView), setLayaways);
  useStoreCollection('giftVouchers', currentStoreId, dataScope, canLoadStore && [View.POS, View.GIFT_VOUCHERS].includes(currentView), setGiftVouchers);

  useEffect(() => {
    if (!canLoadStore || !currentStoreId) return;

    let active = true;
    const unsubscribers: (() => void)[] = [];
    const attach = <T extends { id: string }>(query: Query, setter: React.Dispatch<React.SetStateAction<T[]>>) => {
        unsubscribers.push(attachFirestoreListener(query, setter));
    };
    const attachStore = <T extends { id: string }>(name: string, setter: React.Dispatch<React.SetStateAction<T[]>>) => {
      unsubscribers.push(subscribeStoreRows(name, currentStoreId, dataScope, rows => setter(rows as T[])));
    };

    switch (currentView) {
        case View.DASHBOARD:
            if (!summaryOnly) {
              if (scopedStoreLoadingEnabled) attachStore('expenses', setExpenses);
            }
            break;
        case View.POS:
            attachStore('dailyNotes', setDailyNotes);
            // Shared live data stays connected while navigating operational screens.
            attachStore('customers', setCustomers);
            attachStore('heldCarts', setHeldCarts);
            break;
        case View.INVENTORY:
            attachStore('productHistory', setProductHistory);
            break;
        case View.CUSTOMERS:
            attachStore('customers', setCustomers);
            break;
        case View.STOCK_TAKE_HISTORY:
            attachStore('stockTakes', setStockTakes);
            break;
        case View.PAYROLL:
            attachStore('loginHistory', setLoginHistory);
            attachStore('payrollHistory', setPayrollHistory);
            break;
        case View.INCIDENTS:
            attachStore('customers', setCustomers);
            break;
        case View.ACCOUNTING:
            attachStore('expenses', setExpenses);
            unsubscribers.push(subscribeStoreRows('expenseCategories', currentStoreId, dataScope, rows => {
              setExpenseCategories(rows as ExpenseCategory[]);
              setExpenseCategoriesLoadedKey(`${dataScope}:${currentStoreId}`);
            }));
            attachStore('payrollHistory', setPayrollHistory);
            attachStore('financialRecords', setFinancialRecords);
            attachStore('loans', setLoans);
            const chatRef = doc(db, 'accountingChatHistory', currentStoreId);
            unsubscribers.push(onSnapshot(chatRef, snapshot => {
              if (!active) return;
              setAccountingChatScope(`${dataScope}:${currentStoreId}`);
              const data = snapshot.exists() ? snapshot.data() : null;
              try {
                if (!data) { setAccountingChatHistory([]); return; }
                assertTenantData('accountingChatHistory', data, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId]) });
                setAccountingChatHistory(Array.isArray(data.messages) ? data.messages : []);
              } catch { setAccountingChatHistory([]); }
            }));
            break;
    }
    return () => { active = false; unsubscribers.forEach(unsub => unsub()); };
  }, [canLoadStore, currentStoreId, currentView, dataScope, summaryOnly]);
  useEffect(() => {
    if (currentUser && !activityLoading && !hasShownBriefing && dataContextReady && currentView !== View.DEVELOPER_CENTER) {
      const pendingIncidentsCount = dashboardIncidents.filter(i =>
        [IncidentStatus.DAÑADO_REPORTADO, IncidentStatus.CAMBIO_SOLICITADO, IncidentStatus.TRASLADO_SOLICITADO, IncidentStatus.WARRANTY_ACTIVE].includes(i.status)
      ).length;

      const pendingPreOrdersCount = dashboardLayaways.filter(l => l.status === 'pre-order').length;
      const totalPending = pendingIncidentsCount + pendingPreOrdersCount;

      if (totalPending > 0) {
        const todayStr = new Date().toISOString().split('T')[0];
        const lastShownDate = localStorage.getItem(`lastBriefingDate_${currentUser.id}`);

        if (isAdmin) {
            if (lastShownDate !== todayStr) {
                setIsBriefingModalOpen(true);
            } else {
                setHasShownBriefing(true);
            }
        } else {
            setIsBriefingModalOpen(true);
        }
      } else {
        setHasShownBriefing(true);
      }
    }
  }, [currentUser, dashboardIncidents, dashboardLayaways, activityLoading, hasShownBriefing, isAdmin, dataContextReady, currentView]);

  const [expenseCategoriesLoadedKey, setExpenseCategoriesLoadedKey] = useState<string | null>(null);
  const expenseCategoriesSeededKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isAppReady || stores.length === 0) return;
    const runColorMigration = async () => {
      const batch = writeBatch(db);
      let needsUpdate = false;
      visibleStores.forEach(store => {
          if (operationalCompanyId === DEFAULT_COMPANY_ID && !store.accentColorsUpdated) {
              const ref = doc(db, 'stores', store.id);
              if (store.name === 'Centro Comercial') {
                batch.update(ref, { accentColor: '#00aaff', accentColorHover: '#0095e6', accentColorsUpdated: true });
                needsUpdate = true;
              } else if (store.name === 'Metro') {
                batch.update(ref, { accentColor: '#9d00ff', accentColorHover: '#8c00e6', accentColorsUpdated: true });
                needsUpdate = true;
              } else if (store.name === 'Divino') {
                batch.update(ref, { accentColor: '#ff007f', accentColorHover: '#e60073', accentColorsUpdated: true });
                needsUpdate = true;
              }
          }
      });
      if (needsUpdate) {
        try { await batch.commit(); } catch (error) { console.error("Failed to run accent color migration:", error); }
      }
    };
    runColorMigration();
  }, [isAppReady, stores]);

  useEffect(() => {
    const storeScopeKey = `${dataScope}:${currentStoreId || ''}`;
    if (
      currentView === View.ACCOUNTING &&
      canLoadStore &&
      currentStoreId &&
      expenseCategories.length === 0 &&
      expenseCategoriesLoadedKey === storeScopeKey &&
      !expenseCategoriesSeededKeysRef.current.has(storeScopeKey)
    ) {
        expenseCategoriesSeededKeysRef.current.add(storeScopeKey);
        const startedContext = operationContextRef.current;
        const checkAndInitCategories = async () => {
            const q = query(collection(db, 'expenseCategories'), where('storeId', '==', currentStoreId));
            const snap = await getDocs(q);
            if (operationContextRef.current !== startedContext) return;
            if (snap.empty) {
                const defaults = ["Arriendo", "Servicios", "Publicidad", "Insumos", "Mantenimiento", "Otro"];
                const batch = writeBatch(db);
                defaults.forEach(name => {
                    const ref = doc(collection(db, 'expenseCategories'));
                    batch.set(ref, { id: ref.id, name, storeId: currentStoreId });
                });
                await batch.commit();
            }
        };
        checkAndInitCategories().catch(() => {
          expenseCategoriesSeededKeysRef.current.delete(storeScopeKey);
        });
    }
  }, [currentView, expenseCategories.length, expenseCategoriesLoadedKey, currentStoreId, canLoadStore, dataScope]);

  useEffect(() => {
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    localStorage.setItem('theme', theme);
  }, [theme]);
  
  const getStoreName = (storeId: string) => stores.find(s => s.id === storeId)?.name || 'Tienda Desconocida';

  const toggleTheme = () => setTheme(prevTheme => (prevTheme === 'dark' ? 'light' : 'dark'));

  const createProductHistoryLog = (product: { id: string; name: string; storeId: string; [key: string]: any }, changedBy: string, changeType: ProductChangeType, details: string, stockDelta?: number): ProductHistoryLog => {
    const newLogRef = doc(collection(db, 'productHistory'));
    return {
      id: newLogRef.id,
      productId: product.id,
      productName: product.name,
      storeId: product.storeId,
      changedBy,
      timestamp: new Date().toISOString(),
      changeType,
      details,
      ...(stockDelta === undefined ? {} : { stockDelta }),
    };
  };

  const handleAddToCart = (product: Product) => {
    const sellingPrice = product.discountPrice !== undefined ? product.discountPrice : product.price;
    setActiveCart(prev => {
        const existing = prev.find(p => p.id === product.id);
        if (existing) {
            return prev.map(p => p.id === product.id ? { 
                ...p, 
                quantity: p.quantity + 1,
                price: sellingPrice,
                basePrice: product.price
            } : p);
        }
        return [...prev, { ...product, price: sellingPrice, basePrice: product.price, quantity: 1 }];
    });
  };

  const handleUpdateCartQuantity = (productId: string, newQuantity: number) => {
    if (newQuantity <= 0) setActiveCart(prev => prev.filter(p => p.id !== productId));
    else setActiveCart(prev => prev.map(p => p.id === productId ? { ...p, quantity: newQuantity } : p));
  };

  const handleUpdateCartItemPrice = (productId: string, newPrice: number) => {
    setActiveCart(prev => prev.map(p => p.id === productId ? { ...p, price: newPrice } : p));
  };

  const handleRemoveFromCart = (productId: string) => setActiveCart(prev => prev.filter(p => p.id !== productId));

  const handleClearCart = () => setActiveCart([]);

  const validateTransactionCart = async (transaction: any, items: CartItem[], storeId: string, requireStock: boolean, allowVouchers = false) => {
    const products: Product[] = [];
    for (const id of new Set(items.map(item => item.id))) {
      if (allowVouchers && id.startsWith('voucher-')) continue;
      const snapshot = await transaction.get(doc(db, 'inventory', id));
      if (snapshot.exists()) products.push({ ...snapshot.data(), id } as Product);
    }
    assertCartAvailability(items, products, operationalCompanyId, storeId, requireStock, allowVouchers);
  };

  const handleProcessSale = async (saleData: { checkoutId?: string; payments: Payment[]; customerName: string; customerPhone: string; seller: string; items?: CartItem[]; discountPercent?: number; discountAmount?: number; paymentSurchargeAmount?: number; }, saleDate: Date) => {
    if (!currentStore || !currentStoreId || !currentUser) throw new Error('Selecciona una sede e inicia sesión.');
    const startedContext = operationContextRef.current;

    const checkoutScope = JSON.stringify([currentUser.id, operationalCompanyId, currentStoreId]);
    if (salesInFlight.current.has(checkoutScope)) throw new Error('La venta se está guardando. Espera la confirmación.');
    salesInFlight.current.add(checkoutScope);
    try {
        const operationId = pendingSaleId(checkoutScope, saleData.checkoutId);
        const saleRef = doc(db, 'sales', `checkout_${operationId}`);
        const itemsToProcess = (saleData.items || activeCart).map(item => ({ ...item }));
        const fingerprint = await saleFingerprint({
          day: bogotaDateKey(saleDate), customerName: saleData.customerName, customerPhone: saleData.customerPhone, seller: saleData.seller,
          items: itemsToProcess.map(item => ({id:item.id,quantity:item.quantity,price:item.price,cost:item.cost,basePrice:item.basePrice,discountPrice:item.discountPrice})),
          payments: saleData.payments.map(({date, ...payment}) => payment),
          discountPercent:saleData.discountPercent || 0, discountAmount:saleData.discountAmount || 0, paymentSurchargeAmount:saleData.paymentSurchargeAmount || 0
        });
        let savedSale: Sale | null = null;
        let conflictingReceipt: Sale | null = null;

        await runTransaction(db, async (transaction) => {
            const receipt = await transaction.get(saleRef);
            if (receipt.exists()) {
              const existing = { ...receipt.data(), id: saleRef.id } as Sale;
              assertTenantData('sales', existing, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId]) });
              if (existing.storeId !== currentStoreId || existing.checkoutUserId !== currentUser.id) {
                throw new Error('La venta anterior ya fue registrada con otros datos. Revisa las facturas antes de volver a cobrar.');
              }
              savedSale = existing;
              if (existing.checkoutFingerprint !== fingerprint) conflictingReceipt = existing;
              return;
            }
            const storeRef = doc(db, 'stores', currentStoreId);
            const storeDoc = await transaction.get(storeRef);
            if (!storeDoc.exists()) {
                throw new Error("Store document does not exist!");
            }

            // Pre-fetch voucher documents if any to satisfy Firestore requirement (all reads before writes)
            const voucherAmounts = new Map<string, number>();
            for (const payment of saleData.payments) {
                if (payment.method === PaymentMethod.Bono) {
                    const paymentAmount = Number(payment.amount);
                    if (!payment.voucherId || !Number.isFinite(paymentAmount) || paymentAmount <= 0) {
                        throw new Error('Pago con bono inválido. Selecciona un bono válido con monto positivo.');
                    }
                    voucherAmounts.set(payment.voucherId, (voucherAmounts.get(payment.voucherId) || 0) + paymentAmount);
                }
            }
            const voucherDocs: { ref: any, doc: any, paymentAmount: number }[] = [];
            for (const [voucherId, paymentAmount] of voucherAmounts.entries()) {
                const voucherRef = doc(db, 'giftVouchers', voucherId);
                const voucherDoc = await transaction.get(voucherRef);
                if (!voucherDoc.exists()) {
                    throw new Error('El bono de regalo no existe o fue eliminado.');
                }
                const voucherData = voucherDoc.data();
                assertTenantData('giftVouchers', { ...voucherData, id: voucherId }, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId]) });
                if (voucherData.status && voucherData.status !== 'active') {
                    throw new Error('El bono de regalo ya fue redimido o está inactivo.');
                }
                const currentVal = Number(voucherData.currentValue || 0);
                if (!Number.isFinite(currentVal) || currentVal + 0.01 < paymentAmount) {
                    throw new Error('Saldo insuficiente en el bono de regalo.');
                }
                voucherDocs.push({ ref: voucherRef, doc: voucherDoc, paymentAmount });
            }

            let currentInvoiceNumber = storeDoc.data().nextInvoiceNumber;
            
            if (typeof currentInvoiceNumber !== 'number') {
                currentInvoiceNumber = Number(currentInvoiceNumber);
            }
            if (isNaN(currentInvoiceNumber)) {
                currentInvoiceNumber = 1;
            }

            await validateTransactionCart(transaction, itemsToProcess, currentStoreId, true, true);
            const subtotal = itemsToProcess.reduce((sum, item) => sum + item.price * item.quantity, 0);
            const discountPercent = saleData.discountPercent || 0;
            const discountAmount = saleData.discountAmount || (discountPercent > 0 ? Math.round(subtotal * (discountPercent / 100)) : 0);
            const paymentSurchargeAmount = saleData.paymentSurchargeAmount || 0;
            const totalAmount = subtotal - discountAmount + paymentSurchargeAmount;

            if (saleData.payments.some(p => !Number.isFinite(Number(p.amount)) || Number(p.amount) < 0)) {
                throw new Error('Revisa los importes de los pagos.');
            }
            if (totalAmount > 0 && saleData.payments.length === 0) {
                throw new Error('Debes registrar al menos un medio de pago para finalizar la venta.');
            }
            const totalPaid = Math.round(saleData.payments.reduce((sum, p) => sum + Number(p.amount || 0), 0) * 100) / 100;
            const expectedTotal = Math.round(totalAmount * 100) / 100;
            if (Math.abs(totalPaid - expectedTotal) > 0.01) {
                throw new Error('La suma de los pagos no coincide con el total de la venta.');
            }

            const newSale: Sale = {
                id: saleRef.id,
                checkoutFingerprint: fingerprint,
                checkoutUserId: currentUser.id,
                invoiceNumber: currentInvoiceNumber,
                customerName: saleData.customerName,
                customerPhone: saleData.customerPhone,
                items: itemsToProcess,
                totalAmount,
                payments: saleData.payments,
                paymentMethod: saleData.payments[0]?.method,
                seller: saleData.seller,
                createdAt: saleDate.toISOString(),
                storeId: currentStoreId,
                companyId: operationalCompanyId,
                discountPercent,
                discountAmount,
                paymentSurchargeAmount,
            };

            savedSale = newSale;

            transaction.set(saleRef, cleanObject(newSale));

            // Handle Gift Voucher Redemptions
            for (const { ref, doc, paymentAmount } of voucherDocs) {
                const currentVal = Number(doc.data().currentValue || 0);
                const newVal = Math.max(0, Math.round((currentVal - paymentAmount) * 100) / 100);
                transaction.update(ref, { 
                    currentValue: newVal,
                    status: newVal <= 0 ? 'redeemed' : 'active'
                });
            }

            itemsToProcess.forEach(item => {
                // Only update stock and history if it's a real product (vouchers start with 'voucher-')
                if (!item.id.startsWith('voucher-')) {
                    const productRef = doc(db, 'inventory', item.id);
                    transaction.update(productRef, { stock: increment(-item.quantity) });

                    const isPromo = (item.discountPrice !== undefined && item.discountPrice === item.price) || (item.basePrice !== undefined && item.basePrice > item.price);
                    const logRef = doc(collection(db, 'productHistory'));
                    const log: ProductHistoryLog = {
                        id: logRef.id,
                        productId: item.id,
                        productName: item.name,
                        companyId: operationalCompanyId,
                        storeId: currentStoreId,
                        changedBy: saleData.seller,
                        timestamp: saleDate.toISOString(),
                        changeType: ProductChangeType.SALE,
                        stockDelta: -item.quantity,
                        details: `Venta #${currentInvoiceNumber}. Cantidad: -${item.quantity}. Precio Venta: ${formatCOP(item.price)}${isPromo ? ' (Precio Promoción)' : ''}`
                    };
                    transaction.set(logRef, log);
                }
            });

            transaction.update(storeRef, { nextInvoiceNumber: currentInvoiceNumber + 1 });

            // 2. Handle new vouchers being sold
            for (const item of itemsToProcess) {
                if (item.id.startsWith('voucher-')) {
                    const baseCode = item.id.replace('voucher-', '');
                    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
                    const firstPaymentMethod = saleData.payments && saleData.payments[0] ? saleData.payments[0].method : undefined;
                    for (let i = 0; i < qty; i++) {
                        const code = qty > 1 ? `${baseCode}-${i + 1}` : baseCode;
                        const voucherRef = doc(collection(db, 'giftVouchers'));
                        transaction.set(voucherRef, {
                            id: voucherRef.id,
                            code,
                            initialValue: item.price,
                            currentValue: item.price,
                            status: 'active',
                            createdAt: saleDate.toISOString(),
                            customerName: saleData.customerName,
                            customerPhone: saleData.customerPhone,
                            companyId: operationalCompanyId,
                            storeId: currentStoreId,
                            createdBy: saleData.seller,
                            saleId: saleRef.id,
                            paymentMethod: firstPaymentMethod,
                        });
                    }
                }
            }
        });

        completeSaleId(checkoutScope, operationId);
        if (conflictingReceipt) throw new Error(`La factura #${conflictingReceipt.invoiceNumber} ya fue registrada con otros datos. Revisa esa factura; no se ha registrado otro cobro.`);
        if (savedSale && operationContextRef.current === startedContext) {
            setSaleForReceipt(savedSale);
            setShowReceiptModal(true);
            if (!saleData.items) {
                handleClearCart();
            }
        }

    } catch (e) {
        console.error("Transaction failed: ", e);
        throw e instanceof Error ? e : new Error('Error procesando la venta. Por favor, intente nuevamente.');
    } finally {
        salesInFlight.current.delete(checkoutScope);
    }
  };

  const handleHoldSale = async (data?: { customer?: { name: string; phone: string }; sellerName?: string; }) => {
    if (!currentStoreId) return;
    const startedContext = operationContextRef.current;
    const cartRef = doc(collection(db, 'heldCarts'));
    const heldCart: HeldCart = {
        id: cartRef.id,
        items: activeCart,
        storeId: currentStoreId,
        companyId: operationalCompanyId,
        customerName: data?.customer?.name ?? null,
        customerPhone: data?.customer?.phone ?? null,
        sellerName: data?.sellerName ?? null,
    };
    await setDoc(cartRef, heldCart);
    if (operationContextRef.current === startedContext) handleClearCart();
  };

  const handleResumeSale = async (heldCartId: string) => {
    const cart = heldCarts.find(c => c.id === heldCartId);
    if (cart) {
        const startedContext = operationContextRef.current;
        await deleteDoc(doc(db, 'heldCarts', heldCartId));
        if (operationContextRef.current === startedContext) setActiveCart(cart.items);
    }
  };

  const handleCreateLayaway = async (customerName: string, customerPhone: string, invoiceNumber: string, seller: string, initialPayment: { amount: number; method: PaymentMethod; }, saleDate: Date, isPreOrder: boolean, description?: string) => {
    if (!currentStoreId || !currentUser) throw new Error("Selecciona una sede para crear el encargo.");
    if (activeCart.length === 0) throw new Error("Agrega al menos una prenda para crear el apartado.");
    if (initialPayment.method === PaymentMethod.Bono) {
      throw new Error("Los bonos de regalo no se pueden usar directamente en apartados; úsalos en ventas de contado.");
    }
    if (!Number.isFinite(initialPayment.amount) || initialPayment.amount < 0) {
      throw new Error("El abono inicial debe ser un monto válido mayor o igual a cero.");
    }
    const lockKey = `create:${JSON.stringify([currentUser.id, operationalCompanyId, currentStoreId])}`;
    if (layawaysInFlight.current.has(lockKey)) {
      throw new Error("El apartado se está guardando. Espera la confirmación.");
    }
    const startedContext = operationContextRef.current;
    layawaysInFlight.current.add(lockKey);

    try {
        await runTransaction(db, async (transaction) => {
            const storeRef = doc(db, 'stores', currentStoreId);
            const storeDoc = await transaction.get(storeRef);
            if (!storeDoc.exists()) throw new Error("Store not found");

            let dbNextInvoice = storeDoc.data().nextInvoiceNumber;
            
            if (typeof dbNextInvoice !== 'number') dbNextInvoice = Number(dbNextInvoice);
            if (isNaN(dbNextInvoice)) dbNextInvoice = 1;

            const trimmedInvoice = (invoiceNumber || '').trim();
            let finalInvoiceNumber = trimmedInvoice || String(dbNextInvoice);
            let shouldIncrementStoreCounter = !trimmedInvoice;

            const inputInvoiceNum = parseInt(trimmedInvoice, 10);

            if (!isNaN(inputInvoiceNum) && inputInvoiceNum === dbNextInvoice) {
                shouldIncrementStoreCounter = true;
            }

            await validateTransactionCart(transaction, activeCart, currentStoreId, !isPreOrder);
            const totalAmount = activeCart.reduce((sum, item) => sum + item.price * item.quantity, 0);
            if (initialPayment.amount > totalAmount + 0.01) {
                throw new Error("El abono inicial no puede superar el total del apartado.");
            }
            const layawayRef = doc(collection(db, 'layaways'));
            const payment: Payment = { amount: initialPayment.amount, method: initialPayment.method, date: saleDate.toISOString(), seller: seller };
            
            const newLayaway: Layaway = {
                id: layawayRef.id,
                invoiceNumber: finalInvoiceNumber,
                customerName,
                customerPhone,
                items: activeCart,
                totalAmount,
                paidAmount: initialPayment.amount,
                payments: [payment],
                status: isPreOrder ? 'pre-order' : 'active',
                createdAt: saleDate.toISOString(),
                seller,
                storeId: currentStoreId,
                companyId: operationalCompanyId,
                description,
            };

            transaction.set(layawayRef, cleanObject(newLayaway));

            if (!isPreOrder) {
                activeCart.forEach(item => {
                    const productRef = doc(db, 'inventory', item.id);
                    transaction.update(productRef, { stock: increment(-item.quantity) });

                    const logRef = doc(collection(db, 'productHistory'));
                    const log: ProductHistoryLog = {
                        id: logRef.id,
                        productId: item.id,
                        productName: item.name,
                        companyId: operationalCompanyId,
                        storeId: currentStoreId,
                        changedBy: seller,
                        timestamp: saleDate.toISOString(),
                        changeType: ProductChangeType.LAYAWAY_RESERVED,
                        stockDelta: -item.quantity,
                        details: `Apartado por Abono #${finalInvoiceNumber}. Cantidad: -${item.quantity}.`
                    };
                    transaction.set(logRef, log);
                });
            }

            if (shouldIncrementStoreCounter) {
                transaction.update(storeRef, { nextInvoiceNumber: dbNextInvoice + 1 });
            }
        });

        if (operationContextRef.current === startedContext) handleClearCart();
    } catch (e) {
        console.error("Layaway transaction failed:", e);
        throw e instanceof Error ? e : new Error("Error al crear abono. Intente nuevamente.");
    } finally {
        layawaysInFlight.current.delete(lockKey);
    }
  };

  const handleAddPaymentToLayaway = async (layawayId: string, amount: number, method: PaymentMethod, seller: string) => {
    if (!currentUser) throw new Error("Inicia sesión para registrar un abono.");
    if (method === PaymentMethod.Bono) {
      throw new Error("Los bonos de regalo no se pueden usar directamente en apartados; úsalos en ventas de contado.");
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Ingresa un monto de abono válido mayor a cero.");
    }
    const lockKey = `pay:${layawayId}`;
    if (layawaysInFlight.current.has(lockKey)) {
      throw new Error("El abono se está guardando. Espera la confirmación.");
    }
    const startedContext = operationContextRef.current;
    layawaysInFlight.current.add(lockKey);
    let completedTransactionReceipt: Sale | null = null;
    try {
      const layawayRef = doc(db, 'layaways', layawayId);
      const paymentDate = new Date().toISOString();
      const newPayment: Payment = { date: paymentDate, amount, method, seller };

      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(layawayRef);
        if (!snap.exists()) throw new Error("El apartado ya no existe.");
        const persisted = { ...snap.data(), id: layawayId } as Layaway;
        assertTenantData('layaways', persisted, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
        if (persisted.status !== 'active' && persisted.status !== 'pre-order') {
          throw new Error("Este apartado ya no admite abonos.");
        }
        const currentPaid = Number(persisted.paidAmount || 0);
        const total = Number(persisted.totalAmount || 0);
        const remaining = Math.round((total - currentPaid) * 100) / 100;
        if (total > 0 && amount > remaining + 0.01) {
          throw new Error(`El abono (${formatCOP(amount)}) supera el saldo pendiente (${formatCOP(Math.max(0, remaining))}).`);
        }
        const persistedPayments = (Array.isArray(persisted.payments) ? persisted.payments : Object.values(persisted.payments || {})) as Payment[];
        const fullPaymentsList = [...persistedPayments, newPayment];
        const newPaidAmount = Math.round((currentPaid + amount) * 100) / 100;
        const updateData: any = {
          payments: fullPaymentsList,
          paidAmount: newPaidAmount,
        };
        // El pago no confirma la llegada de un encargo ni descuenta sus existencias.
        if (newPaidAmount >= total - 0.01 && total > 0 && persisted.status === 'active') {
          updateData.status = 'completed';
          completedTransactionReceipt = {
            id: persisted.id,
            invoiceNumber: Number(persisted.invoiceNumber),
            customerName: persisted.customerName,
            customerPhone: persisted.customerPhone,
            items: persisted.items,
            totalAmount: persisted.totalAmount,
            payments: fullPaymentsList,
            seller: seller,
            createdAt: paymentDate,
            storeId: persisted.storeId,
            companyId: persisted.companyId || operationalCompanyId,
          };
        }
        transaction.update(layawayRef, cleanObject(updateData));
      });

      if (completedTransactionReceipt && operationContextRef.current === startedContext) {
        setSaleForReceipt(completedTransactionReceipt);
        setShowReceiptModal(true);
      }
    } finally {
      layawaysInFlight.current.delete(lockKey);
    }
  };

  const handleFulfillPreOrder = async (layawayId: string) => {
      try {
          await runTransaction(db, async (transaction) => {
              const layawayRef = doc(db, 'layaways', layawayId);
              const layawayDoc = await transaction.get(layawayRef);
              if (!layawayDoc.exists()) return;
              
              const layawayData = { id: layawayDoc.id, ...layawayDoc.data() } as Layaway;
              // Validación atómica: si ya no es 'pre-order' (por ejemplo, por doble clic o ejecución paralela), cancelamos la operación
              if (layawayData.status !== 'pre-order') return;
              await validateTransactionCart(transaction, layawayData.items, layawayData.storeId, true);

              layawayData.items.forEach(item => {
                  if (item && item.id) {
                      const productRef = doc(db, 'inventory', item.id);
                      transaction.update(productRef, { stock: increment(-item.quantity) });

                      const logRef = doc(collection(db, 'productHistory'));
                      const log: ProductHistoryLog = {
                          id: logRef.id,
                          productId: item.id,
                          productName: item.name,
                          storeId: layawayData.storeId,
                          changedBy: currentUser?.name || 'Sistema',
                          timestamp: new Date().toISOString(),
                          changeType: ProductChangeType.PRE_ORDER_FULFILLED,
                          stockDelta: -item.quantity,
                          details: `Encargo #${layawayData.invoiceNumber} recibido. Cantidad: -${item.quantity}.`
                      };
                      transaction.set(logRef, log);
                  }
              });

              transaction.update(layawayRef, { status: layawayData.totalAmount > 0 && layawayData.paidAmount >= layawayData.totalAmount ? 'completed' : 'active' });
          });
      } catch (error) {
          console.error("Error al marcar encargo como recibido:", error);
          alert(error instanceof Error ? error.message : "Error al procesar el encargo. Intente nuevamente.");
      }
  };

  // Used by both direct transfers and approved requests. The transaction reads
  // both products again; an intervening sale/transfer forces a fresh stock check.
  const applyInventoryTransfer = async (transaction: any, data: { fromStoreId: string; toStoreId: string; productId: string; quantity: number; sellerName: string }, transferRef: any, parallelOriginRead = false) => {
    const { fromStoreId, toStoreId, productId, quantity, sellerName } = data;
    if (!currentUser || (!isAdmin && !isDeveloper) || recordReadOnly) throw new Error('No tienes permiso para realizar traslados.');
    if (!visibleStoreIds.has(fromStoreId) || !visibleStoreIds.has(toStoreId) || fromStoreId === toStoreId) throw new Error('Origen y destino deben ser sedes distintas de la empresa activa.');
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('La cantidad debe ser un número entero positivo.');
    const scope = { companyId: operationalCompanyId, storeIds: visibleStoreIds };
    const fromRef = doc(db, 'inventory', productId);
    // A pending request already needs both documents. Read them together;
    // direct receipt recovery keeps its cheaper receipt-only path.
    const [receipt, originSnapshot] = parallelOriginRead
      ? await Promise.all([transaction.get(transferRef), transaction.get(fromRef)])
      : [await transaction.get(transferRef), undefined];
    if (receipt.exists()) {
      const saved = receipt.data();
      assertTenantData('inventoryTransfers', saved, scope);
      if (saved.processedByUserId !== currentUser.id) throw new Error('Este traslado pertenece a otra operación.');
      return saved.fromStoreId === fromStoreId && saved.toStoreId === toStoreId && saved.productId === productId && saved.quantity === quantity;
    }
    const fromSnapshot = originSnapshot ?? await transaction.get(fromRef);
    if (!fromSnapshot.exists()) throw new Error('No se encontró el producto de origen.');
    const fromProduct = { ...fromSnapshot.data(), id: fromSnapshot.id } as Product;
    assertTenantData('inventory', fromProduct, scope);
    if (fromProduct.storeId !== fromStoreId) throw new Error('El producto no pertenece a la sede de origen.');
    if (!Number.isFinite(fromProduct.stock) || fromProduct.stock < quantity) throw new Error('Stock insuficiente. Otra operación pudo cambiar las existencias.');
    // Web transactions read documents, not queries. Resolve the legacy name link
    // then re-read and validate that destination within the transaction.
    const matches = await getDocs(query(collection(db, 'inventory'), where('name', '==', fromProduct.name), where('storeId', '==', toStoreId), limit(2)));
    if (matches.docs.length !== 1) throw new Error(matches.empty ? 'El producto debe existir en la sede de destino.' : 'Hay varios productos con ese nombre en destino. Revisa cuál corresponde antes de trasladar.');
    const toRef = doc(db, 'inventory', matches.docs[0].id);
    const toSnapshot = await transaction.get(toRef);
    if (!toSnapshot.exists()) throw new Error('El producto de destino ya no existe.');
    const toProduct = { ...toSnapshot.data(), id: toSnapshot.id } as Product;
    assertTenantData('inventory', toProduct, scope);
    if (toProduct.storeId !== toStoreId || toProduct.name !== fromProduct.name || !Number.isFinite(toProduct.stock)) throw new Error('El producto de destino cambió o no pertenece a la sede indicada.');
    transaction.update(fromRef, { stock: increment(-quantity) });
    transaction.update(toRef, { stock: increment(quantity), ...(toProduct.isDisabled ? { isDisabled: false } : {}) });
    transaction.set(transferRef, {
      id: transferRef.id, companyId: operationalCompanyId, fromStoreId, toStoreId, productId, toProductId: toProduct.id,
      productName: fromProduct.name, quantity, productCost: fromProduct.cost, totalCost: fromProduct.cost * quantity,
      createdAt: new Date().toISOString(), sellerName, processedByUserId: currentUser.id, settled: false
    });
    const outLog = createProductHistoryLog(fromProduct, sellerName, ProductChangeType.TRANSFER_OUT, `-${quantity} a ${getStoreName(toStoreId)} (antes: ${fromProduct.stock})`, -quantity);
    const inLog = createProductHistoryLog(toProduct, sellerName, ProductChangeType.TRANSFER_IN, `+${quantity} desde ${getStoreName(fromStoreId)} (antes: ${toProduct.stock})`, quantity);
    transaction.set(doc(db, 'productHistory', outLog.id), { ...outLog, transferId: transferRef.id });
    transaction.set(doc(db, 'productHistory', inLog.id), { ...inLog, transferId: transferRef.id });
    return true;
  };

  const handleInventoryTransfer = async (data: { operationId?: string; fromStoreId: string; toStoreId: string; productId: string; quantity: number; sellerName: string }) => {
    if (operationContextRef.current !== contextAtRender || !currentUser) throw new Error('La sesión o sede cambió. Vuelve a abrir el traslado.');
    const startedContext = operationContextRef.current;
    const scope = JSON.stringify([currentUser.id, operationalCompanyId, data.fromStoreId, data.toStoreId]);
    if (transfersInFlight.current.has(scope)) throw new Error('El traslado se está guardando. Espera la confirmación.');
    transfersInFlight.current.add(scope);
    try {
      const operationId = pendingTransferId(scope, data.operationId);
      const transferRef = doc(db, 'inventoryTransfers', `transfer_${operationId}`);
      const matches = await runTransaction(db, async transaction => {
        if (operationContextRef.current !== startedContext) throw new Error('La sede cambió. Vuelve a abrir el traslado.');
        const result = await applyInventoryTransfer(transaction, data, transferRef);
        if (operationContextRef.current !== startedContext) throw new Error('La sede cambió. Vuelve a abrir el traslado.');
        return result;
      });
      completeTransferId(scope, operationId);
      if (!matches) throw new Error('El traslado anterior ya se registró con otros datos. Revisa el historial antes de crear otro.');
      if (operationContextRef.current === startedContext) alert('Traslado confirmado.');
    } finally { transfersInFlight.current.delete(scope); }
  };

  const handleDeleteTransfer = async (transferId: string) => {
    if (!currentUser) return;
    const transfer = inventoryTransfers.find(t => t.id === transferId);
    if (!transfer) {
      alert("No se encontró el registro de traslado.");
      return;
    }

    const fromStoreName = getStoreName(transfer.fromStoreId);
    const toStoreName = getStoreName(transfer.toStoreId);

    const confirmMsg = `¿Estás seguro de que deseas anular y eliminar este traslado por error?\n\n` +
      `📦 Producto: ${transfer.productName}\n` +
      `🔢 Cantidad: ${transfer.quantity} unidad(es)\n\n` +
      `• Se devolverán +${transfer.quantity} unidad(es) a: ${fromStoreName}\n` +
      `• Se restarán -${transfer.quantity} unidad(es) de: ${toStoreName}\n\n` +
      `Esta acción restaurará el stock en ambas sedes y eliminará el registro de traslado.`;

    if (!window.confirm(confirmMsg)) return;

    try {
      const incidentId = transferId.startsWith('request_') ? transferId.slice('request_'.length) : undefined;
      const reverted = await revertInventoryTransfer({ transferId, incidentId, reason: 'anulación/reversión de traslado' });
      if (reverted) alert('Traslado eliminado y stock revertido correctamente en ambas sedes.');
    } catch (error: any) {
      console.error("Error al anular y eliminar traslado:", error);
      alert(`Error al eliminar traslado: ${error.message}`);
    }
  };

  const handleResetBalances = async () => {
    if (!window.confirm("Esto marcará todos los traslados visibles como 'liquidados' y reiniciará los saldos. ¿Continuar?")) return;
    try {
        const batch = writeBatch(db);
        const unsettledTransfers = inventoryTransfers.filter(t => !t.settled && visibleStoreIds.has(t.fromStoreId) && visibleStoreIds.has(t.toStoreId));
        if (unsettledTransfers.length === 0) return;
        unsettledTransfers.forEach(transfer => {
            const transferRef = doc(db, 'inventoryTransfers', transfer.id);
            batch.update(transferRef, { settled: true });
        });
        await batch.commit();
        alert(`${unsettledTransfers.length} traslados marcados como liquidados.`);
    } catch (error: any) { console.error("Error reseteando saldos:", error); alert(`Fallo al resetear saldos: ${error.message}`); }
  };

  const handleCreateIncident = async (data: Omit<Incident, 'id' | 'status' | 'createdAt' | 'storeId' | 'sellerName'> & { surplusPaid?: number; surplusPaymentMethod?: PaymentMethod; incidentDate?: string }) => {
    if (!currentUser || !currentStoreId) return;
    if (operationContextRef.current !== contextAtRender) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
    const startedContext = operationContextRef.current;
    const { surplusPaid, surplusPaymentMethod, incidentDate, ...incidentData } = data;
    const batch = writeBatch(db);
    const newIncidentRef = doc(collection(db, 'incidents'));
    const createdAt = incidentDate || new Date().toISOString();
    let initialStatus: IncidentStatus;
    switch(data.type) {
        case IncidentType.CASH_ADJUSTMENT: initialStatus = IncidentStatus.PENDIENTE_APROBACION; break;
        case IncidentType.RECAUDO: initialStatus = IncidentStatus.REGISTRADO; break;
        case IncidentType.ADDITIONAL_INCOME: case IncidentType.NEGATIVE_STOCK_SALE: initialStatus = IncidentStatus.REGISTRADO; break;
        case IncidentType.DAMAGED: initialStatus = IncidentStatus.DAÑADO_REPORTADO; break;
        case IncidentType.PRODUCT_EXCHANGE: initialStatus = IncidentStatus.CAMBIO_SOLICITADO; break;
        case IncidentType.INVENTORY_TRANSFER_REQUEST: initialStatus = IncidentStatus.TRASLADO_SOLICITADO; break;
        case IncidentType.WARRANTY: initialStatus = IncidentStatus.WARRANTY_ACTIVE; break;
        case IncidentType.INVENTORY_INCONSISTENCY: initialStatus = IncidentStatus.REGISTRADO; break;
        default: throw new Error(`Unhandled incident type for status initialization: ${data.type}`);
    }
    const newIncident: Incident = { 
        ...incidentData, 
        id: newIncidentRef.id, 
        status: initialStatus, 
        createdAt: createdAt, 
        sellerName: currentUser.name, 
        storeId: currentStoreId,
        companyId: operationalCompanyId,
        history: [{
            status: initialStatus,
            changedBy: currentUser.name,
            timestamp: new Date().toISOString(),
            notes: 'Registro inicial de la novedad'
        }]
    };
    if (newIncident.type === IncidentType.PRODUCT_EXCHANGE && surplusPaid && surplusPaid > 0 && surplusPaymentMethod) {
        newIncident.adjustmentAmount = surplusPaid;
        newIncident.paymentMethod = surplusPaymentMethod;
    }
    batch.set(newIncidentRef, cleanObject(newIncident));
    await batch.commit();
    if (operationContextRef.current === startedContext && newIncident.type === IncidentType.RECAUDO) { setLastRecaudo(newIncident); setShowRecaudoReceipt(true); }
  };

  const handleApproveIncident = async (incidentId: string) => {
    if (operationContextRef.current !== contextAtRender) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
    if (!currentUser) return;
    const incident = incidents.find(i => i.id === incidentId);
    if (!incident) return;

    if (incident.type === IncidentType.DAMAGED) {
      try {
        const approvalContext = operationContextRef.current;
        const incidentRef = doc(db, 'incidents', incidentId);
        const logRef = doc(collection(db, 'productHistory'));
        await runTransaction(db, async transaction => {
          if (operationContextRef.current !== approvalContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
          const incidentSnapshot = await transaction.get(incidentRef);
          if (!incidentSnapshot.exists()) throw new Error('La novedad ya no existe.');
          const saved = { ...incidentSnapshot.data(), id: incidentId } as Incident;
          if (saved.type !== IncidentType.DAMAGED || saved.status !== IncidentStatus.DAÑADO_REPORTADO) return;
          if (!saved.productId) throw new Error('No se especificó un producto.');
          const savedProductRef = doc(db, 'inventory', saved.productId);
          const productSnapshot = await transaction.get(savedProductRef);
          if (!productSnapshot.exists()) throw new Error('La prenda ya no existe en el inventario.');
          const product = { ...productSnapshot.data(), id: saved.productId } as Product;
          if (product.storeId !== saved.storeId || (product.companyId && product.companyId !== operationalCompanyId)) throw new Error('La prenda no pertenece a la empresa y sede de la novedad.');
          if (Number(product.stock) < 1) throw new Error('No hay stock disponible para marcar esta prenda como dañada.');
          const now = new Date().toISOString();
          const history = [...(saved.history || []), { status: IncidentStatus.EN_ARREGLO_CAMBIO, changedBy: currentUser.name, timestamp: now, notes: 'Novedad aprobada y procesada' }];
          transaction.update(savedProductRef, { stock: increment(-1) });
          transaction.update(incidentRef, { status: IncidentStatus.EN_ARREGLO_CAMBIO, resolutionDate: now, history });
          transaction.set(logRef, {
            id: logRef.id, productId: product.id, productName: product.name,
            companyId: operationalCompanyId, storeId: product.storeId, changedBy: currentUser.name,
            timestamp: now, changeType: ProductChangeType.DAMAGED, stockDelta: -1,
            details: 'Prenda reportada como dañada. Stock rebajado: -1.'
          });
        });
      } catch (error: any) {
        console.error('Error approving damaged incident:', error);
        alert(`Error al aprobar: ${error.message}`);
      }
      return;
    }
    if (incident.type === IncidentType.PRODUCT_EXCHANGE) {
      try {
        if (recordReadOnly || (!isAdmin && !isDeveloper)) throw new Error('No tienes permiso para aprobar cambios.');
        const approvalContext = operationContextRef.current;
        const incidentRef = doc(db, 'incidents', incidentId);
        await runTransaction(db, async transaction => {
          if (operationContextRef.current !== approvalContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
          const snapshot = await transaction.get(incidentRef);
          if (!snapshot.exists()) throw new Error('La novedad ya no existe.');
          // The persisted state is the receipt: transaction conflicts retry against
          // the committed status, so another device cannot process it again.
          const incident = { ...snapshot.data(), id: incidentId } as Incident;
          const scope = { companyId: operationalCompanyId, storeIds: new Set([currentStoreId!]) };
          assertTenantData('incidents', incident, scope);
          if (incident.type !== IncidentType.PRODUCT_EXCHANGE || incident.status !== IncidentStatus.CAMBIO_SOLICITADO) return;
          const deltas = new Map<string, number>();
          for (const [items, sign] of [[incident.returnedItems || [], 1], [incident.takenItems || [], -1]] as const) {
            for (const item of items) {
              if (!item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error('Revisa las cantidades del cambio.');
              deltas.set(item.productId, (deltas.get(item.productId) || 0) + sign * item.quantity);
            }
          }
          if (!deltas.size) throw new Error('El cambio no contiene prendas.');
          const exchangeSnapshots = new Map<string, any>();
          const exchangeRefs = [...deltas.keys()].map(id => doc(db, 'inventory', id));
          if (incident.originalSaleId) exchangeRefs.push(doc(db, 'sales', incident.originalSaleId));
          // Independent reads from the persisted request, bounded per attempt.
          // Keep every read in the transaction; never reuse snapshots across retries.
          for (let offset = 0; offset < exchangeRefs.length; offset += 12) {
            await Promise.all(exchangeRefs.slice(offset, offset + 12).map(async ref => {
              exchangeSnapshots.set(ref.path, await transaction.get(ref));
            }));
          }
          for (const [id, delta] of deltas) {
            const productSnapshot = exchangeSnapshots.get(doc(db, 'inventory', id).path);
            if (!productSnapshot.exists()) throw new Error('No se encontró una prenda del cambio.');
            const product = productSnapshot.data();
            assertTenantData('inventory', product, scope);
            if (product.storeId !== incident.storeId) throw new Error('La prenda pertenece a otra sede.');
            if (!Number.isFinite(product.stock) || product.stock + delta < 0) throw new Error('No hay stock suficiente para aprobar el cambio.');
          }
          let savedSale: Sale | undefined;
          if (incident.originalSaleId) {
            const saleSnapshot = exchangeSnapshots.get(doc(db, 'sales', incident.originalSaleId).path);
            if (!saleSnapshot.exists()) throw new Error('No se encontró la venta original del cambio.');
            savedSale = { ...saleSnapshot.data(), id: incident.originalSaleId } as Sale;
            assertTenantData('sales', savedSale, scope);
            if (savedSale.storeId !== incident.storeId) throw new Error('La venta pertenece a otra sede.');
          }
          const takenValue = (incident.takenItems || []).reduce((sum, item) => {
            if (!Number.isFinite(item.price) || item.price < 0) throw new Error('Revisa el precio cobrado de las prendas a llevar.');
            return sum + item.price * item.quantity;
          }, 0);
          if ((incident.adjustmentAmount || 0) > 0) {
            const returnedValue = (incident.returnedItems || []).reduce((sum, item) => sum + item.price * item.quantity, 0);
            if (!incident.paymentMethod || !Number.isFinite(returnedValue) || Math.abs(takenValue - returnedValue - incident.adjustmentAmount!) > 0.01) {
              throw new Error('El excedente no coincide con los precios del cambio. Revisa la novedad antes de aprobar.');
            }
          }
          if (incident.originalSaleId && savedSale) {
            const remainingSaleItems = (Array.isArray(savedSale.items) ? savedSale.items : Object.values(savedSale.items || {})).map((item: any) => ({ ...item }));
            for (const ret of (incident.returnedItems || [])) {
              const idx = remainingSaleItems.findIndex(i => i.id === ret.productId && (ret.price === undefined || i.price === ret.price));
              if (idx === -1 || Number(remainingSaleItems[idx].quantity || 0) < ret.quantity) {
                throw new Error('Una prenda devuelta no coincide con la factura original o supera la cantidad facturada.');
              }
              remainingSaleItems[idx].quantity -= ret.quantity;
            }
          }
          if (operationContextRef.current !== approvalContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
            incident.returnedItems?.forEach(item => {
                transaction.update(doc(db, 'inventory', item.productId), { stock: increment(item.quantity) });
                const exchangeInLogRef = doc(collection(db, 'productHistory'));
                const exchangeInLog: ProductHistoryLog = {
                    id: exchangeInLogRef.id,
                    productId: item.productId,
                    productName: item.productName,
                    companyId: operationalCompanyId,
                    storeId: incident.storeId,
                    changedBy: currentUser.name,
                    timestamp: new Date().toISOString(),
                    changeType: ProductChangeType.EXCHANGE_IN,
                    stockDelta: item.quantity,
                    details: `Devolución por cambio (Factura #${incident.originalSaleInvoiceNumber}). Stock: +${item.quantity}`
                };
                transaction.set(exchangeInLogRef, exchangeInLog);
            });
            incident.takenItems?.forEach(item => {
                transaction.update(doc(db, 'inventory', item.productId), { stock: increment(-item.quantity) });
                const exchangeOutLogRef = doc(collection(db, 'productHistory'));
                const exchangeOutLog: ProductHistoryLog = {
                    id: exchangeOutLogRef.id,
                    productId: item.productId,
                    productName: item.productName,
                    companyId: operationalCompanyId,
                    storeId: incident.storeId,
                    changedBy: currentUser.name,
                    timestamp: new Date().toISOString(),
                    changeType: ProductChangeType.EXCHANGE_OUT,
                    stockDelta: -item.quantity,
                    details: `Salida por cambio (Factura #${incident.originalSaleInvoiceNumber}). Stock: -${item.quantity}`
                };
                transaction.set(exchangeOutLogRef, exchangeOutLog);
            });

            if (incident.originalSaleId) {
                const originalSale = savedSale;
                if (originalSale) {
                    const saleRef = doc(db, 'sales', originalSale.id);
                    let updatedItems = originalSale.items.map(item => ({ ...item }));

                    incident.returnedItems?.forEach(ret => {
                        const idx = updatedItems.findIndex(i => i.id === ret.productId && (ret.price === undefined || i.price === ret.price));
                        if (idx !== -1) {
                            updatedItems[idx].quantity -= ret.quantity;
                            if (updatedItems[idx].quantity <= 0) updatedItems.splice(idx, 1);
                        }
                    });

                    incident.takenItems?.forEach(taken => {
                        const idx = updatedItems.findIndex(i => i.id === taken.productId && i.price === taken.price);
                        if (idx !== -1) {
                            updatedItems[idx].quantity += taken.quantity;
                        } else {
                            updatedItems.push({
                                id: taken.productId,
                                name: taken.productName,
                                sku: taken.sku || '',
                                categoryId: taken.categoryId || '',
                                price: taken.price,
                                cost: taken.cost,
                                quantity: taken.quantity,
                                storeId: originalSale.storeId,
                                description: 'Artículo por cambio',
                                imageUrl: ''
                            } as CartItem);
                        }
                    });

                    const oldSubtotal = originalSale.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
                    const newSubtotal = updatedItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
                    const newTotal = Math.round((originalSale.totalAmount + newSubtotal - oldSubtotal) * 100) / 100;
                    // Preserve the money actually received. Legacy invoices must stop
                    // deriving their original payment from a total changed by an exchange.
                    const payments = (Array.isArray(originalSale.payments) ? originalSale.payments : Object.values(originalSale.payments || {})) as Payment[];
                    const originalPayments = payments.length ? payments : originalSale.paymentMethod ? [{
                      amount: originalSale.totalAmount, method: originalSale.paymentMethod,
                      date: originalSale.createdAt, seller: originalSale.seller
                    }] : [];
                    transaction.update(saleRef, { items: updatedItems, totalAmount: newTotal, ...(originalPayments.length ? { payments: originalPayments } : {}) });
                }
            }

          const now = new Date().toISOString();
          transaction.update(incidentRef, {
            status: IncidentStatus.CAMBIO_PROCESADO, resolutionDate: now,
            history: [...(incident.history || []), { status: IncidentStatus.CAMBIO_PROCESADO, changedBy: currentUser.name, timestamp: now, notes: 'Novedad aprobada y procesada' }]
          });
        });
      } catch (error: any) {
        console.error('Error approving exchange incident:', error);
        alert(`Error al aprobar: ${error.message}`);
      }
      return;
    }
    if (incident.type === IncidentType.INVENTORY_TRANSFER_REQUEST) {
      try {
        const approvalContext = operationContextRef.current;
        if (serverTransferApprovalEnabled) {
          if (recordReadOnly || (!isAdmin && !isDeveloper)) throw new Error('No tienes permiso para aprobar traslados.');
          await callServerTransferApproval(operationalCompanyId, currentStoreId!, incidentId);
          if (operationContextRef.current !== approvalContext) throw new Error('La sede o sesión cambió. Revisa el estado del traslado en su sede original.');
          return;
        }
        const incidentRef = doc(db, 'incidents', incidentId);
        await runTransaction(db, async transaction => {
          if (operationContextRef.current !== approvalContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
          const snapshot = await transaction.get(incidentRef);
          if (!snapshot.exists()) throw new Error('La solicitud ya no existe.');
          const saved = { ...snapshot.data(), id: incidentId } as Incident;
          assertTenantData('incidents', saved, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
          if (saved.storeId !== currentStoreId) throw new Error('La solicitud pertenece a otra sede.');
          if (saved.type !== IncidentType.INVENTORY_TRANSFER_REQUEST || saved.status !== IncidentStatus.TRASLADO_SOLICITADO) return;
          if (!saved.fromStoreId || !saved.toStoreId || !saved.productId || !saved.quantity) throw new Error('La solicitud de traslado está incompleta.');
          const matches = await applyInventoryTransfer(transaction, {
            fromStoreId: saved.fromStoreId, toStoreId: saved.toStoreId, productId: saved.productId,
            quantity: saved.quantity, sellerName: saved.sellerName
          }, doc(db, 'inventoryTransfers', `request_${incidentId}`), true);
          if (!matches) throw new Error('La solicitud ya tiene un traslado registrado con otros datos.');
          if (operationContextRef.current !== approvalContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
          const now = new Date().toISOString();
          transaction.update(incidentRef, {
            status: IncidentStatus.TRASLADO_COMPLETADO, resolutionDate: now,
            history: [...(saved.history || []), { status: IncidentStatus.TRASLADO_COMPLETADO, changedBy: currentUser.name, timestamp: now, notes: 'Novedad aprobada y procesada' }]
          });
        });
      } catch (error: any) {
        console.error('Error approving transfer request:', error);
        const rejected = ['functions/permission-denied','functions/unauthenticated','functions/invalid-argument','functions/failed-precondition','functions/already-exists'].includes(error?.code);
        alert(serverTransferApprovalEnabled
          ? rejected ? `No se aprobó el traslado: ${error.message}` : 'No se pudo confirmar la respuesta del servidor. Revisa el estado de la solicitud antes de reintentar; no se ejecutará otro traslado automáticamente.'
          : `Error al aprobar: ${error.message}`);
      }
      return;
    }
    const batch = writeBatch(db);
    const incidentRef = doc(db, 'incidents', incidentId);
    let newStatus: IncidentStatus;
    try {
        switch (incident.type) {
          case IncidentType.CASH_ADJUSTMENT:
            if (incident.status !== IncidentStatus.PENDIENTE_APROBACION) return;
            newStatus = IncidentStatus.REGISTRADO;
            break;
          default: return;
        }
        const updatedHistory = [
            ...(incident.history || []),
            {
                status: newStatus,
                changedBy: currentUser.name,
                timestamp: new Date().toISOString(),
                notes: 'Novedad aprobada y procesada'
            }
        ];
        batch.update(incidentRef, { 
            status: newStatus, 
            resolutionDate: new Date().toISOString(),
            history: updatedHistory
        });
        await batch.commit();
    } catch (error: any) { console.error("Error approving incident:", error); alert(`Error al aprobar: ${error.message}`); }
  };

  const handleResolveIncident = async (incidentId: string, receivedProductId?: string) => {
    const incident = incidents.find(i => i.id === incidentId);
    if (!incident || !currentUser) throw new Error('No se encontró la novedad o la sesión cambió.');
    if (incident.type === IncidentType.DAMAGED) {
      if (recordReadOnly || !currentStoreId || operationContextRef.current !== contextAtRender) throw new Error('No puedes recibir prendas en esta sesión o la sede cambió.');
      const receivingContext = operationContextRef.current;
      const receivingStore = currentStoreId;
      const receivingCompany = operationalCompanyId;
      const receivingUser = currentUser.name;
      const targetId = receivedProductId || incident.productId;
      if (!targetId) throw new Error('Selecciona la prenda recibida.');
      const receiptRef = doc(db, 'incidents', incidentId);
      const targetRef = doc(db, 'inventory', targetId);
      const logRef = doc(collection(db, 'productHistory'));
      await runTransaction(db, async transaction => {
        if (operationContextRef.current !== receivingContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
        const receiptSnapshot = await transaction.get(receiptRef);
        const productSnapshot = await transaction.get(targetRef);
        if (!receiptSnapshot.exists() || !productSnapshot.exists()) throw new Error('La novedad o la prenda ya no existen.');
        const savedIncident = { ...receiptSnapshot.data(), id: incidentId } as Incident;
        const receivedProduct = { ...productSnapshot.data(), id: targetId } as Product;
        const plan = planDamagedReceipt(savedIncident, receivedProduct, receivingCompany, receivingStore, isAdmin || isDeveloper, receivingUser, new Date().toISOString());
        if (!plan) return;
        if (operationContextRef.current !== receivingContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
        transaction.update(targetRef, { stock: increment(1) });
        transaction.update(receiptRef, plan.update);
        transaction.set(logRef, {
          id: logRef.id, productId: targetId, productName: receivedProduct.name,
          companyId: receivingCompany, storeId: receivingStore, changedBy: receivingUser,
          timestamp: plan.update.resolutionDate, changeType: ProductChangeType.DAMAGED_RETURNED, stockDelta: 1,
          details: `${plan.notes} Novedad: ${incidentId}.`
        });
      });
      return;
    }
    const batch = writeBatch(db);
    const incidentRef = doc(db, 'incidents', incidentId);
    let newStatus: IncidentStatus | null = null;
    if (incident.type === IncidentType.WARRANTY && incident.status === IncidentStatus.WARRANTY_ACTIVE) newStatus = IncidentStatus.WARRANTY_RETURNED;
    if (newStatus) { 
        const updatedHistory = [
            ...(incident.history || []),
            {
                status: newStatus,
                changedBy: currentUser.name,
                timestamp: new Date().toISOString(),
                notes: 'Novedad resuelta/finalizada'
            }
        ];
        batch.update(incidentRef, { 
            status: newStatus, 
            resolutionDate: new Date().toISOString(),
            history: updatedHistory
        }); 
        await batch.commit(); 
    }
  };

  const handleUpdateIncident = async (incident: Incident) => { 
    if (operationContextRef.current !== contextAtRender) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
    const existingIncident = incidents.find(i => i.id === incident.id);
    if (!existingIncident || existingIncident.storeId !== incident.storeId) throw new Error('La novedad no pertenece a esta sede.');
    if (incident.type === IncidentType.DAMAGED) {
      const editContext = operationContextRef.current;
      const incidentRef = doc(db, 'incidents', incident.id);
      const logRef = doc(collection(db, 'productHistory'));
      await runTransaction(db, async transaction => {
        if (operationContextRef.current !== editContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
        const snapshot = await transaction.get(incidentRef);
        if (!snapshot.exists()) throw new Error('La novedad ya no existe.');
        const saved = { ...snapshot.data(), id: incident.id } as Incident;
        if (saved.type !== IncidentType.DAMAGED || saved.storeId !== incident.storeId) throw new Error('La novedad no pertenece a esta sede.');
        if (saved.damagedReceipt && (incident.status !== saved.status || incident.productId !== saved.productId)) throw new Error('La recepción ya está registrada. No se puede modificar su estado ni la prenda enviada desde la edición general.');
        if (saved.status === IncidentStatus.EN_ARREGLO_CAMBIO && incident.productId !== saved.productId) throw new Error('No se puede cambiar la prenda original mientras está en arreglo/cambio. Registra el reemplazo al recibirla.');

        const oldImpact = saved.status === IncidentStatus.EN_ARREGLO_CAMBIO ? -1 : 0;
        const newImpact = incident.status === IncidentStatus.EN_ARREGLO_CAMBIO ? -1 : 0;
        const stockChange = newImpact - oldImpact;
        const timestamp = new Date().toISOString();
        const nextHistory = incident.status === saved.status ? (saved.history || []) : [
          ...(saved.history || []),
          { status: incident.status, changedBy: currentUser?.name || 'Sistema', timestamp, notes: 'Estado actualizado manualmente por administrador' }
        ];

        if (stockChange !== 0) {
          if (!incident.productId) throw new Error('No se especificó un producto para ajustar el inventario.');
          const productRef = doc(db, 'inventory', incident.productId);
          const productSnapshot = await transaction.get(productRef);
          if (!productSnapshot.exists()) throw new Error('La prenda no existe en el inventario.');
          const product = { ...productSnapshot.data(), id: incident.productId } as Product;
          if (product.storeId !== incident.storeId || (product.companyId && product.companyId !== operationalCompanyId)) throw new Error('La prenda no pertenece a la empresa y sede de la novedad.');
          if (Number(product.stock) + stockChange < 0) throw new Error('No hay stock disponible para marcar esta prenda como dañada.');
          transaction.update(productRef, { stock: increment(stockChange) });
          transaction.set(logRef, {
            id: logRef.id, productId: product.id, productName: product.name,
            companyId: operationalCompanyId, storeId: product.storeId,
            changedBy: currentUser?.name || 'Sistema', timestamp,
            changeType: stockChange > 0 ? ProductChangeType.DAMAGED_RETURNED : ProductChangeType.DAMAGED,
            stockDelta: stockChange,
            details: `Estado de novedad modificado manualmente de ${saved.status} a ${incident.status}. Ajuste de stock: ${stockChange > 0 ? '+' : ''}${stockChange}.`
          });
        }

        const { damagedReceipt: savedReceipt, ...updates } = cleanObject(incident);
        transaction.set(incidentRef, {
          ...updates,
          history: nextHistory,
          ...(saved.damagedReceipt ? { damagedReceipt: saved.damagedReceipt } : savedReceipt ? { damagedReceipt: savedReceipt } : {})
        }, { merge: true });
      });
      return;
    }
    const editContext = operationContextRef.current;
    const incidentRef = doc(db, 'incidents', incident.id);
    await runTransaction(db, async transaction => {
      if (operationContextRef.current !== editContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
      const snapshot = await transaction.get(incidentRef);
      if (!snapshot.exists()) throw new Error('La novedad ya no existe.');
      const saved = { ...snapshot.data(), id: incident.id } as Incident;
      assertTenantData('incidents', saved, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
      if (saved.storeId !== incident.storeId) throw new Error('La novedad no pertenece a esta sede.');

      const updates: any = cleanObject({ ...incident });
      if (saved.type === IncidentType.PRODUCT_EXCHANGE && saved.status === IncidentStatus.CAMBIO_PROCESADO) {
        updates.status = saved.status;
        updates.originalSaleId = saved.originalSaleId;
        updates.originalSaleInvoiceNumber = saved.originalSaleInvoiceNumber;
        updates.returnedItems = saved.returnedItems;
        updates.takenItems = saved.takenItems;
        updates.adjustmentAmount = saved.adjustmentAmount;
        updates.adjustmentType = saved.adjustmentType;
        updates.paymentMethod = saved.paymentMethod;
      }
      const finalStatus = updates.status ?? saved.status;
      const nextHistory = finalStatus === saved.status ? (saved.history || []) : [
        ...(saved.history || []),
        {
          status: finalStatus,
          changedBy: currentUser?.name || 'Sistema',
          timestamp: new Date().toISOString(),
          notes: 'Estado actualizado manualmente por administrador'
        }
      ];
      transaction.set(incidentRef, cleanObject({ ...updates, history: nextHistory }), { merge: true });
    });

    // Shared subscriptions deliver the committed change in its original scope.

  };

  const revertInventoryTransfer = async ({ transferId, incidentId, reason }: { transferId?: string; incidentId?: string; reason: string }): Promise<boolean> => {
    if (!currentUser || (!isAdmin && !isDeveloper) || recordReadOnly) {
      throw new Error('No tienes permiso para revertir traslados.');
    }
    const resolvedTransferId = transferId || (incidentId ? `request_${incidentId}` : undefined);
    const resolvedIncidentId = incidentId || (resolvedTransferId?.startsWith('request_') ? resolvedTransferId.slice('request_'.length) : undefined);
    if (!resolvedTransferId && !resolvedIncidentId) {
      throw new Error('No se identificó el traslado a revertir.');
    }

    const scope = { companyId: operationalCompanyId, storeIds: visibleStoreIds };
    const transferRef = resolvedTransferId ? doc(db, 'inventoryTransfers', resolvedTransferId) : null;
    const incidentRef = resolvedIncidentId ? doc(db, 'incidents', resolvedIncidentId) : null;

    const hintTransfer = resolvedTransferId ? inventoryTransfers.find(t => t.id === resolvedTransferId) : undefined;
    const hintIncident = resolvedIncidentId ? incidents.find(i => i.id === resolvedIncidentId) : undefined;
    const hintToStoreId = hintTransfer?.toStoreId || hintIncident?.toStoreId;
    const hintFromStoreId = hintTransfer?.fromStoreId || hintIncident?.fromStoreId;
    const hintName = hintTransfer?.productName || hintIncident?.productName;

    let fallbackFromId: string | undefined;
    let fallbackToId: string | undefined = hintTransfer?.toProductId;
    if (!fallbackToId && hintToStoreId && hintName) {
      const snapTo = await getDocs(query(collection(db, 'inventory'), where('name', '==', hintName), where('storeId', '==', hintToStoreId), limit(2)));
      if (snapTo.docs.length === 1) fallbackToId = snapTo.docs[0].id;
    }
    if (!hintTransfer?.productId && !hintIncident?.productId && hintFromStoreId && hintName) {
      const snapFrom = await getDocs(query(collection(db, 'inventory'), where('name', '==', hintName), where('storeId', '==', hintFromStoreId), limit(2)));
      if (snapFrom.docs.length === 1) fallbackFromId = snapFrom.docs[0].id;
    }

    let reverted = false;
    await runTransaction(db, async transaction => {
      const [transferSnap, incidentSnap] = await Promise.all([
        transferRef ? transaction.get(transferRef) : Promise.resolve(null),
        incidentRef ? transaction.get(incidentRef) : Promise.resolve(null),
      ]);
      if (transferId && (!transferSnap || !transferSnap.exists())) return;
      if (!transferId && incidentId && (!incidentSnap || !incidentSnap.exists())) return;

      const persistedTransfer = transferSnap?.exists() ? { id: transferSnap.id, ...transferSnap.data() } as InventoryTransfer : undefined;
      const persistedIncident = incidentSnap?.exists() ? { id: incidentSnap.id, ...incidentSnap.data() } as Incident : undefined;
      if (persistedTransfer) assertTenantData('inventoryTransfers', persistedTransfer, scope);
      if (persistedIncident) assertTenantData('incidents', persistedIncident, scope);
      if (persistedIncident && (!persistedTransfer || (!transferId && incidentId)) && persistedIncident.status !== IncidentStatus.TRASLADO_COMPLETADO) {
        throw new Error('Esta novedad de traslado no está en estado completado y no puede revertirse.');
      }

      const fromStoreId = persistedTransfer?.fromStoreId || persistedIncident?.fromStoreId;
      const toStoreId = persistedTransfer?.toStoreId || persistedIncident?.toStoreId;
      const quantity = Number(persistedTransfer?.quantity ?? persistedIncident?.quantity ?? 0);
      const fromProductId = persistedTransfer?.productId || persistedIncident?.productId || fallbackFromId;
      const toProductId = persistedTransfer?.toProductId || fallbackToId;
      const usedNameFallback = (!persistedTransfer?.productId && !persistedIncident?.productId) || !persistedTransfer?.toProductId;

      if (!fromStoreId || !toStoreId || fromStoreId === toStoreId || !visibleStoreIds.has(fromStoreId) || !visibleStoreIds.has(toStoreId)) {
        throw new Error('Origen y destino deben ser sedes distintas de la empresa activa.');
      }
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error('La cantidad del traslado a revertir es inválida.');
      }
      if (!fromProductId || !toProductId) {
        throw new Error('No se pudieron identificar exactamente los productos de origen y destino para revertir el traslado.');
      }

      const fromProductRef = doc(db, 'inventory', fromProductId);
      const toProductRef = doc(db, 'inventory', toProductId);
      const [fromProductSnap, toProductSnap] = await Promise.all([
        transaction.get(fromProductRef),
        transaction.get(toProductRef),
      ]);
      if (!fromProductSnap.exists()) throw new Error('No se encontró el producto en la sede de origen.');
      if (!toProductSnap.exists()) throw new Error('No se encontró el producto en la sede de destino.');

      const fromProduct = { id: fromProductSnap.id, ...fromProductSnap.data() } as Product;
      const toProduct = { id: toProductSnap.id, ...toProductSnap.data() } as Product;
      assertTenantData('inventory', fromProduct, scope);
      assertTenantData('inventory', toProduct, scope);
      if (fromProduct.storeId !== fromStoreId || toProduct.storeId !== toStoreId) {
        throw new Error('Los productos del traslado no coinciden con las sedes registradas.');
      }
      if (usedNameFallback && (fromProduct.name || '').trim().toLowerCase() !== (toProduct.name || '').trim().toLowerCase()) {
        throw new Error('Los nombres de los productos de origen y destino no coinciden para revertir el traslado por nombre.');
      }
      if (!Number.isFinite(toProduct.stock) || Number(toProduct.stock) < quantity) {
        throw new Error('La sede destino no tiene stock suficiente para revertir este traslado.');
      }

      const fromStoreName = getStoreName(fromStoreId);
      const toStoreName = getStoreName(toStoreId);
      transaction.update(fromProductRef, { stock: increment(quantity) });
      transaction.update(toProductRef, { stock: increment(-quantity) });

      const outLog = createProductHistoryLog(
        fromProduct,
        currentUser.name,
        ProductChangeType.TRANSFER_DELETED,
        `+${quantity} devueltas por ${reason} a ${toStoreName}`,
        quantity
      );
      const inLog = createProductHistoryLog(
        toProduct,
        currentUser.name,
        ProductChangeType.TRANSFER_DELETED,
        `-${quantity} descontadas por ${reason} desde ${fromStoreName}`,
        -quantity
      );
      transaction.set(doc(db, 'productHistory', outLog.id), { ...outLog, companyId: operationalCompanyId, ...(resolvedTransferId ? { transferId: resolvedTransferId } : {}) });
      transaction.set(doc(db, 'productHistory', inLog.id), { ...inLog, companyId: operationalCompanyId, ...(resolvedTransferId ? { transferId: resolvedTransferId } : {}) });

      if (transferRef && transferSnap?.exists()) transaction.delete(transferRef);
      if (incidentRef && incidentSnap?.exists()) transaction.delete(incidentRef);
      reverted = true;
    });
    return reverted;
  };

  const handleDeleteIncident = async (incidentId: string) => {
    if (operationContextRef.current !== contextAtRender) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
    if (!currentUser) return;
    const incident = incidents.find(i => i.id === incidentId);
    if (!incident) return;

    // 1. Si es un traslado completado que movió inventario
    if (incident.type === IncidentType.INVENTORY_TRANSFER_REQUEST && 
        incident.status === IncidentStatus.TRASLADO_COMPLETADO) {
      
      const fromStoreName = getStoreName(incident.fromStoreId || '');
      const toStoreName = getStoreName(incident.toStoreId || '');
      const qty = incident.quantity || 1;

      const confirmMsg = `Esta novedad corresponde a un traslado de inventario que ya fue procesado.\n\n` +
        `📦 Producto: ${incident.productName || 'Producto'}\n` +
        `🔢 Cantidad: ${qty} unidad(es)\n\n` +
        `¿Deseas ELIMINAR esta novedad y REVERTIR el stock?\n` +
        `• Se devolverán +${qty} unidad(es) a: ${fromStoreName}\n` +
        `• Se restarán -${qty} unidad(es) de: ${toStoreName}\n` +
        `• Se eliminará también el registro del historial de traslados.`;

      if (!window.confirm(confirmMsg)) return;

      try {
        const reverted = await revertInventoryTransfer({ incidentId, reason: 'anulación de novedad de traslado' });
        if (reverted) alert('Novedad eliminada, stock revertido y traslado anulado exitosamente.');
        return;
      } catch (error: any) {
        console.error("Error al revertir traslado desde novedad:", error);
        alert(`Error al eliminar novedad: ${error.message}`);
        return;
      }
    }

    if ((!isAdmin && !isDeveloper) || recordReadOnly) {
      alert('No tienes permiso para eliminar novedades.');
      return;
    }

    // 2. Si es una novedad de prenda dañada que estaba en arreglo
    if (incident.type === IncidentType.DAMAGED && incident.status === IncidentStatus.EN_ARREGLO_CAMBIO && incident.productId) {
      if (window.confirm('¿Eliminar novedad de prenda dañada? Se restaurará +1 unidad al inventario.')) {
        try {
          const deleteContext = operationContextRef.current;
          const incidentRef = doc(db, 'incidents', incidentId);
          const logRef = doc(collection(db, 'productHistory'));
          let restored = false;
          await runTransaction(db, async transaction => {
            if (operationContextRef.current !== deleteContext) throw new Error('La sede cambió. Vuelve a abrir la novedad.');
            const incidentSnapshot = await transaction.get(incidentRef);
            if (!incidentSnapshot.exists()) return;
            const saved = { ...incidentSnapshot.data(), id: incidentId } as Incident;
            assertTenantData('incidents', saved, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
            if (saved.type !== IncidentType.DAMAGED || saved.status !== IncidentStatus.EN_ARREGLO_CAMBIO || saved.damagedReceipt || !saved.productId) return;
            const productRef = doc(db, 'inventory', saved.productId);
            const productSnapshot = await transaction.get(productRef);
            if (!productSnapshot.exists()) throw new Error('La prenda ya no existe en el inventario.');
            const product = { ...productSnapshot.data(), id: saved.productId } as Product;
            if (product.storeId !== saved.storeId || (product.companyId && product.companyId !== operationalCompanyId)) throw new Error('La prenda no pertenece a la empresa y sede de la novedad.');
            transaction.update(productRef, { stock: increment(1) });
            transaction.delete(incidentRef);
            transaction.set(logRef, {
              id: logRef.id, productId: product.id, productName: product.name,
              companyId: operationalCompanyId, storeId: product.storeId,
              changedBy: currentUser.name, timestamp: new Date().toISOString(),
              changeType: ProductChangeType.DAMAGED_RETURNED, stockDelta: 1,
              details: 'Novedad de prenda dañada eliminada. Stock restaurado: +1'
            });
            restored = true;
          });
          if (!restored) return;
          alert('Novedad eliminada y stock restaurado.');
          return;
        } catch (error: any) {
          console.error("Error al eliminar novedad de daño:", error);
          alert(`Error al eliminar novedad: ${error.message}`);
          return;
        }
      }
      return;
    }

    // 3. Novedades estándar
    if (window.confirm('¿Eliminar novedad permanentemente?')) {
      try {
        assertTenantData('incidents', incident, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
        await deleteDoc(doc(db, 'incidents', incidentId));
      } catch (error: any) {
        console.error('Error al eliminar novedad:', error);
        alert(`Error al eliminar novedad: ${error?.message || 'No se pudo eliminar la novedad.'}`);
      }
    }
  };
  
  const handleUpdateLayaway = async (updatedLayaway: Layaway, _originalLayaway: Layaway) => {
      if (!currentUser) return;
      const layawayRef = doc(db, 'layaways', updatedLayaway.id);
      const duplicateSaleRef = doc(db, 'sales', updatedLayaway.id);

      await runTransaction(db, async (transaction) => {
          const [layawaySnap, duplicateSaleSnap] = await Promise.all([
              transaction.get(layawayRef),
              transaction.get(duplicateSaleRef),
          ]);
          if (!layawaySnap.exists()) throw new Error('El apartado ya no existe.');
          const persisted = { ...layawaySnap.data(), id: updatedLayaway.id } as Layaway;
          assertTenantData('layaways', persisted, { companyId: operationalCompanyId, storeIds: visibleStoreIds });

          const persistedPayments = (Array.isArray(persisted.payments) ? persisted.payments : Object.values(persisted.payments || {})) as Payment[];
          const updatedPayments = (Array.isArray(updatedLayaway.payments) ? updatedLayaway.payments : Object.values(updatedLayaway.payments || {})) as Payment[];
          const persistedItems = (Array.isArray(persisted.items) ? persisted.items : Object.values(persisted.items || {})) as CartItem[];
          const updatedItems = (Array.isArray(updatedLayaway.items) ? updatedLayaway.items : Object.values(updatedLayaway.items || {})) as CartItem[];

          if (_originalLayaway && _originalLayaway.id === updatedLayaway.id) {
              const origPayments = (Array.isArray(_originalLayaway.payments) ? _originalLayaway.payments : Object.values(_originalLayaway.payments || {})) as Payment[];
              const origItems = (Array.isArray(_originalLayaway.items) ? _originalLayaway.items : Object.values(_originalLayaway.items || {})) as CartItem[];
              const qtyKey = (list: CartItem[]) => {
                  const map = new Map<string, number>();
                  list.forEach(item => { if (item?.id) map.set(item.id, (map.get(item.id) || 0) + Number(item.quantity || 0)); });
                  return JSON.stringify([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));
              };
              const paidDiff = Math.abs(Number(persisted.paidAmount || 0) - Number(_originalLayaway.paidAmount || 0));
              if (persisted.status !== _originalLayaway.status || persistedPayments.length !== origPayments.length || paidDiff > 0.01 || qtyKey(persistedItems) !== qtyKey(origItems)) {
                  throw new Error('Este apartado fue modificado mientras lo editabas (por ejemplo, se registró un abono o cambió de estado). Cierra y vuelve a abrirlo para evitar sobrescribir cambios.');
              }
          }

          const persistedBono = persistedPayments.filter(p => p?.method === PaymentMethod.Bono);
          const updatedBono = updatedPayments.filter(p => p?.method === PaymentMethod.Bono);
          const persistedBonoSum = persistedBono.reduce((s, p) => s + Number(p.amount || 0), 0);
          const updatedBonoSum = updatedBono.reduce((s, p) => s + Number(p.amount || 0), 0);
          if (updatedBono.length > persistedBono.length || updatedBonoSum > persistedBonoSum + 0.01) {
              throw new Error('Los bonos de regalo no se pueden agregar directamente en apartados.');
          }

          const isOrigReserved = persisted.status === 'active' || persisted.status === 'completed';
          const isNewReserved = updatedLayaway.status === 'active' || updatedLayaway.status === 'completed';

          const netDeltas = new Map<string, number>();
          const itemNames = new Map<string, string>();
          if (isOrigReserved) {
              persistedItems.forEach(item => {
                  if (item?.id) {
                      netDeltas.set(item.id, (netDeltas.get(item.id) || 0) + Number(item.quantity || 0));
                      itemNames.set(item.id, item.name);
                  }
              });
          }
          if (isNewReserved) {
              updatedItems.forEach(item => {
                  if (item?.id) {
                      netDeltas.set(item.id, (netDeltas.get(item.id) || 0) - Number(item.quantity || 0));
                      itemNames.set(item.id, item.name);
                  }
              });
          }

          const changedIds = Array.from(netDeltas.entries()).filter(([, delta]) => delta !== 0);
          const productSnaps = new Map<string, any>();
          for (const [productId] of changedIds) {
              productSnaps.set(productId, await transaction.get(doc(db, 'inventory', productId)));
          }

          const verifiedChanges: { productId: string; delta: number; name: string }[] = [];
          for (const [productId, delta] of changedIds) {
              const snap = productSnaps.get(productId);
              const name = itemNames.get(productId) || productId;
              if (!snap || !snap.exists()) {
                  if (delta < 0) throw new Error(`La prenda "${name}" ya no existe en el inventario.`);
                  continue;
              }
              const productData = snap.data();
              assertTenantData('inventory', productData, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
              if (productData.storeId !== persisted.storeId) {
                  throw new Error(`La prenda "${name}" pertenece a otra sede.`);
              }
              const nextStock = Number(productData.stock || 0) + delta;
              if (!Number.isFinite(nextStock) || nextStock < 0) {
                  throw new Error(`No hay stock suficiente para "${name}" al actualizar el apartado.`);
              }
              verifiedChanges.push({ productId, delta, name });
          }

          // Si existía un documento duplicado accidental en la colección 'sales' por ediciones anteriores, lo eliminamos
          if (duplicateSaleSnap.exists() && (isAdmin || isDeveloper)) {
              transaction.delete(duplicateSaleRef);
          }

          const now = new Date().toISOString();
          for (const { productId, delta, name } of verifiedChanges) {
              transaction.update(doc(db, 'inventory', productId), { stock: increment(delta) });
              const logRef = doc(collection(db, 'productHistory'));
              const log: ProductHistoryLog = {
                  id: logRef.id,
                  productId,
                  productName: name,
                  companyId: operationalCompanyId,
                  storeId: persisted.storeId,
                  changedBy: currentUser.name,
                  timestamp: now,
                  changeType: delta > 0 ? ProductChangeType.LAYAWAY_DELETED : ProductChangeType.LAYAWAY_RESERVED,
                  stockDelta: delta,
                  details: delta > 0
                      ? `Abono #${persisted.invoiceNumber} editado (producto liberado). Stock devuelto: +${delta}`
                      : `Abono #${updatedLayaway.invoiceNumber} editado (producto reservado). Stock restado: ${delta}`
              };
              transaction.set(logRef, log);
          }

          transaction.set(layawayRef, cleanObject({ ...updatedLayaway, storeId: persisted.storeId, companyId: persisted.companyId || operationalCompanyId }));
      });
  };

  const handleDeleteLayaway = async (layawayId: string) => {
      if (!currentUser) return;
      if (!window.confirm('¿Eliminar abono? Las unidades apartadas volverán al inventario.')) return;

      const layawayRef = doc(db, 'layaways', layawayId);
      const duplicateSaleRef = doc(db, 'sales', layawayId);
      await runTransaction(db, async (transaction) => {
          const [layawaySnap, duplicateSaleSnap] = await Promise.all([
              transaction.get(layawayRef),
              transaction.get(duplicateSaleRef),
          ]);
          if (!layawaySnap.exists()) return;
          const persisted = { ...layawaySnap.data(), id: layawayId } as Layaway;
          assertTenantData('layaways', persisted, { companyId: operationalCompanyId, storeIds: visibleStoreIds });

          const isReserved = persisted.status === 'active' || persisted.status === 'completed';
          const restoreByProduct = new Map<string, { quantity: number; name: string }>();
          if (isReserved) {
              const items = (Array.isArray(persisted.items) ? persisted.items : Object.values(persisted.items || {})) as CartItem[];
              items.forEach(item => {
                  if (item?.id) {
                      const prev = restoreByProduct.get(item.id);
                      restoreByProduct.set(item.id, {
                          quantity: (prev?.quantity || 0) + Number(item.quantity || 0),
                          name: item.name,
                      });
                  }
              });
          }

          const productSnaps = new Map<string, any>();
          for (const productId of restoreByProduct.keys()) {
              productSnaps.set(productId, await transaction.get(doc(db, 'inventory', productId)));
          }

          const now = new Date().toISOString();
          for (const [productId, { quantity, name }] of restoreByProduct.entries()) {
              const snap = productSnaps.get(productId);
              if (!snap || !snap.exists()) continue;
              const productData = snap.data();
              if (productData.storeId !== persisted.storeId || (productData.companyId && productData.companyId !== operationalCompanyId)) continue;
              transaction.update(doc(db, 'inventory', productId), { stock: increment(quantity) });
              const logRef = doc(collection(db, 'productHistory'));
              const log: ProductHistoryLog = {
                  id: logRef.id,
                  productId,
                  productName: name,
                  companyId: operationalCompanyId,
                  storeId: persisted.storeId,
                  changedBy: currentUser.name,
                  timestamp: now,
                  changeType: ProductChangeType.LAYAWAY_DELETED,
                  stockDelta: quantity,
                  details: `Abono eliminado/cancelado. Stock devuelto: +${quantity}`
              };
              transaction.set(logRef, log);
          }

          if (duplicateSaleSnap.exists() && (isAdmin || isDeveloper)) {
              transaction.delete(duplicateSaleRef);
          }
          transaction.delete(layawayRef);
      });
  };

  const handleUpdateSale = async (updatedSale: Sale, originalSale: Sale) => {
      if (!currentUser) return;
      const saleRef = doc(db, 'sales', updatedSale.id);
      const updatedItemsPreview = (Array.isArray(updatedSale.items) ? updatedSale.items : Object.values(updatedSale.items || {})) as CartItem[];
      const shouldSyncVouchers = updatedSale.createdAt !== originalSale.createdAt &&
          updatedItemsPreview.some(item => item && item.id && item.id.startsWith('voucher-'));
      let candidateVoucherIds: string[] = [];
      if (shouldSyncVouchers) {
          const voucherCodes = new Set(
              updatedItemsPreview
                  .filter(item => item?.id?.startsWith('voucher-'))
                  .map(item => item.id.replace('voucher-', ''))
          );
          const matched = new Set(
              giftVouchers
                  .filter(v => v.saleId === updatedSale.id || voucherCodes.has(v.code))
                  .map(v => v.id)
          );
          const matchedCodes = new Set(
              giftVouchers
                  .filter(v => matched.has(v.id) && v.code)
                  .map(v => v.code)
          );
          if (originalSale.storeId) {
              const snap = await getDocs(query(collection(db, 'giftVouchers'), where('storeId', '==', originalSale.storeId), where('saleId', '==', updatedSale.id)));
              snap.docs.forEach(d => {
                  const data = d.data();
                  if (!data.companyId || data.companyId === operationalCompanyId) {
                      matched.add(d.id);
                      if (data.code) matchedCodes.add(data.code);
                  }
              });
              for (const code of voucherCodes) {
                  if (matchedCodes.has(code)) continue;
                  const codeSnap = await getDocs(query(collection(db, 'giftVouchers'), where('storeId', '==', originalSale.storeId), where('code', '==', code)));
                  codeSnap.docs.forEach(d => {
                      const data = d.data();
                      if ((!data.companyId || data.companyId === operationalCompanyId) && (!data.saleId || data.saleId === updatedSale.id)) {
                          matched.add(d.id);
                      }
                  });
              }
          }
          candidateVoucherIds = Array.from(matched);
      }

      await runTransaction(db, async transaction => {
          const saleSnap = await transaction.get(saleRef);
          if (!saleSnap.exists()) throw new Error('La venta ya no existe.');
          const persistedSale = { ...saleSnap.data(), id: updatedSale.id } as Sale;
          assertTenantData('sales', persistedSale, { companyId: operationalCompanyId, storeIds: visibleStoreIds });

          const persistedItems = (Array.isArray(persistedSale.items) ? persistedSale.items : Object.values(persistedSale.items || {})) as CartItem[];
          const updatedItems = (Array.isArray(updatedSale.items) ? updatedSale.items : Object.values(updatedSale.items || {})) as CartItem[];
          const persistedPayments = (Array.isArray(persistedSale.payments) ? persistedSale.payments : Object.values(persistedSale.payments || {})) as Payment[];
          const updatedPayments = (Array.isArray(updatedSale.payments) ? updatedSale.payments : Object.values(updatedSale.payments || {})) as Payment[];

          const qtyKey = (list: CartItem[]) => {
              const map = new Map<string, number>();
              list.forEach(item => { if (item?.id) map.set(item.id, (map.get(item.id) || 0) + Number(item.quantity || 0)); });
              return JSON.stringify([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));
          };
          const payKey = (list: Payment[]) => JSON.stringify([
              list.length,
              Math.round(list.reduce((s, p) => s + Number(p?.amount || 0), 0) * 100),
              list.map(p => String(p?.method || ''))
          ]);
          if (originalSale && originalSale.id === updatedSale.id) {
              const origItems = (Array.isArray(originalSale.items) ? originalSale.items : Object.values(originalSale.items || {})) as CartItem[];
              const origPayments = (Array.isArray(originalSale.payments) ? originalSale.payments : Object.values(originalSale.payments || {})) as Payment[];
              if (qtyKey(persistedItems) !== qtyKey(origItems) || payKey(persistedPayments) !== payKey(origPayments)) {
                  throw new Error('Esta venta fue modificada por otra operación mientras la editabas. Cierra y vuelve a abrirla para ver los datos actualizados.');
              }
          }

          for (const item of updatedItems) {
              if (item?.id && !item.id.startsWith('voucher-')) {
                  const qty = Number(item.quantity);
                  if (!Number.isSafeInteger(qty) || qty <= 0) {
                      throw new Error(`La cantidad de "${item.name || item.id}" debe ser un número entero mayor a cero.`);
                  }
              }
          }

          const bonoMethod = PaymentMethod?.Bono || 'Bono de Regalo';
          const bonoSig = (list: Payment[]) => JSON.stringify(
              list
                  .filter(p => p?.method === bonoMethod)
                  .map(p => [String(p?.voucherId || ''), Math.round(Number(p?.amount || 0) * 100)])
                  .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1]))
          );
          if (bonoSig(persistedPayments) !== bonoSig(updatedPayments)) {
              throw new Error('No se pueden agregar, modificar ni eliminar pagos con Bono de Regalo desde la edición de venta. Anula la venta y regístrala nuevamente para preservar el saldo del bono.');
          }

          const originalQuantities = new Map<string, number>();
          const updatedQuantities = new Map<string, number>();
          persistedItems.forEach(item => {
              if (item?.id && !item.id.startsWith('voucher-')) originalQuantities.set(item.id, (originalQuantities.get(item.id) || 0) + item.quantity);
          });
          updatedItems.forEach(item => {
              if (item?.id && !item.id.startsWith('voucher-')) updatedQuantities.set(item.id, (updatedQuantities.get(item.id) || 0) + item.quantity);
          });
          const itemById = new Map([...persistedItems, ...updatedItems].filter(item => item?.id).map(item => [item.id, item]));
          const productIds = Array.from(new Set([...originalQuantities.keys(), ...updatedQuantities.keys()]));

          // All reads before writes
          const productSnaps = new Map<string, any>();
          for (const productId of productIds) {
              const snap = await transaction.get(doc(db, 'inventory', productId));
              productSnaps.set(productId, snap);
          }
          const voucherSnaps: { ref: any; snap: any }[] = [];
          for (const voucherId of candidateVoucherIds) {
              const vRef = doc(db, 'giftVouchers', voucherId);
              const vSnap = await transaction.get(vRef);
              voucherSnaps.push({ ref: vRef, snap: vSnap });
          }

          const stockAdjustments: { productId: string; ref: any; stockDelta: number; item: CartItem }[] = [];
          for (const productId of productIds) {
              const stockDelta = (originalQuantities.get(productId) || 0) - (updatedQuantities.get(productId) || 0);
              if (stockDelta === 0) continue;
              const snap = productSnaps.get(productId);
              const item = itemById.get(productId)!;
              if (!snap || !snap.exists()) {
                  if (stockDelta < 0) throw new Error(`El producto "${item.name}" ya no existe en el inventario.`);
                  continue;
              }
              const productData = snap.data();
              assertTenantData('inventory', productData, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
              if (productData.storeId !== persistedSale.storeId) {
                  throw new Error(`El producto "${item.name}" pertenece a otra sede.`);
              }
              const nextStock = Number(productData.stock || 0) + stockDelta;
              if (!Number.isFinite(nextStock) || nextStock < 0) {
                  throw new Error(`No hay stock suficiente para "${item.name}" al actualizar la venta.`);
              }
              stockAdjustments.push({ productId, ref: doc(db, 'inventory', productId), stockDelta, item });
          }

          for (const { productId, ref, stockDelta, item } of stockAdjustments) {
              transaction.update(ref, { stock: increment(stockDelta) });
              const logRef = doc(collection(db, 'productHistory'));
              const log: ProductHistoryLog = {
                  id: logRef.id,
                  productId,
                  productName: item.name,
                  companyId: operationalCompanyId,
                  storeId: persistedSale.storeId,
                  changedBy: currentUser.name,
                  timestamp: new Date().toISOString(),
                  changeType: ProductChangeType.RETURN,
                  stockDelta,
                  details: `Factura #${updatedSale.invoiceNumber} editada. Ajuste de stock: ${stockDelta > 0 ? '+' : ''}${stockDelta}.`
              };
              transaction.set(logRef, log);
          }

          if (updatedSale.createdAt !== persistedSale.createdAt) {
              for (const { ref, snap } of voucherSnaps) {
                  if (snap.exists()) {
                      const vData = snap.data();
                      if ((!vData.companyId || vData.companyId === operationalCompanyId) && vData.storeId === persistedSale.storeId) {
                          transaction.update(ref, { createdAt: updatedSale.createdAt });
                      }
                  }
              }
          }

          transaction.set(saleRef, cleanObject({ ...updatedSale, storeId: persistedSale.storeId, companyId: persistedSale.companyId || operationalCompanyId }));
      });
  };

  const handleDeleteSale = async (saleId: string) => {
      if (!currentUser) return;
      const knownSale = (allSales.length > 0 ? allSales : sales).find(s => s.id === saleId);
      const canDeleteFinancial = isDeveloper || userPermissions.includes(View.FINANCIAL_RECONCILIATION) || userPermissions.includes(View.ACCOUNTING);

      try {
          const saleRef = doc(db, 'sales', saleId);
          let salePreview: Sale | undefined = knownSale;
          if (!salePreview) {
              const preSnap = await getDoc(saleRef);
              if (!preSnap.exists()) return;
              salePreview = { ...preSnap.data(), id: saleId } as Sale;
              assertTenantData('sales', salePreview, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
          }
          const targetStoreId = salePreview.storeId || currentStoreId;
          const previewItems = (Array.isArray(salePreview.items) ? salePreview.items : Object.values(salePreview.items || {})) as CartItem[];
          const knownVoucherCodes = new Set(
              previewItems
                  .filter(item => item?.id?.startsWith('voucher-'))
                  .map(item => item.id.replace('voucher-', ''))
          );
          const emittedVoucherIds = new Set<string>(
              giftVouchers
                  .filter(v => v.saleId === saleId || (!v.saleId && knownVoucherCodes.has(v.code)))
                  .map(v => v.id)
          );
          const matchedVoucherCodes = new Set<string>(
              giftVouchers.filter(v => emittedVoucherIds.has(v.id) && v.code).map(v => v.code)
          );
          if (targetStoreId && (knownVoucherCodes.size > 0 || emittedVoucherIds.size > 0)) {
              const voucherQuerySnap = await getDocs(query(collection(db, 'giftVouchers'), where('storeId', '==', targetStoreId), where('saleId', '==', saleId)));
              voucherQuerySnap.docs.forEach(d => {
                  const data = d.data();
                  if (!data.companyId || data.companyId === operationalCompanyId) {
                      emittedVoucherIds.add(d.id);
                      if (data.code) matchedVoucherCodes.add(data.code);
                  }
              });
              for (const code of knownVoucherCodes) {
                  if (matchedVoucherCodes.has(code)) continue;
                  const codeSnap = await getDocs(query(collection(db, 'giftVouchers'), where('storeId', '==', targetStoreId), where('code', '==', code)));
                  codeSnap.docs.forEach(d => {
                      const data = d.data();
                      if ((!data.companyId || data.companyId === operationalCompanyId) && (!data.saleId || data.saleId === saleId)) {
                          emittedVoucherIds.add(d.id);
                      }
                  });
              }
          }

          await runTransaction(db, async transaction => {
              const saleSnap = await transaction.get(saleRef);
              if (!saleSnap.exists()) return;
              const persistedSale = { ...saleSnap.data(), id: saleId } as Sale;
              assertTenantData('sales', persistedSale, { companyId: operationalCompanyId, storeIds: visibleStoreIds });

              const persistedItems = (Array.isArray(persistedSale.items) ? persistedSale.items : Object.values(persistedSale.items || {})) as CartItem[];
              const paymentsArray = (Array.isArray(persistedSale.payments) ? persistedSale.payments : Object.values(persistedSale.payments || {})) as Payment[];

              // Consolidate redeemed vouchers
              const redeemedAmounts = new Map<string, number>();
              paymentsArray.forEach(payment => {
                  if (payment && payment.method === PaymentMethod.Bono && payment.voucherId) {
                      const amt = Number(payment.amount || 0);
                      if (Number.isFinite(amt) && amt > 0) {
                          redeemedAmounts.set(payment.voucherId, (redeemedAmounts.get(payment.voucherId) || 0) + amt);
                      }
                  }
              });

              // Collect fallback voucher ids for legacy items lacking saleId
              const persistedVoucherCodes = new Set(
                  persistedItems.filter(item => item?.id?.startsWith('voucher-')).map(item => item.id.replace('voucher-', ''))
              );
              giftVouchers.forEach(v => {
                  if (v.saleId === saleId || (!v.saleId && persistedVoucherCodes.has(v.code))) {
                      emittedVoucherIds.add(v.id);
                  }
              });

              // All reads before writes
              const productSnaps = new Map<string, any>();
              const productIds = Array.from(new Set(
                  persistedItems.filter(item => item?.id && !item.id.startsWith('voucher-')).map(item => item.id)
              ));
              for (const productId of productIds) {
                  productSnaps.set(productId, await transaction.get(doc(db, 'inventory', productId)));
              }

              const emittedVoucherSnaps: { ref: any; snap: any }[] = [];
              for (const voucherId of emittedVoucherIds) {
                  const vRef = doc(db, 'giftVouchers', voucherId);
                  emittedVoucherSnaps.push({ ref: vRef, snap: await transaction.get(vRef) });
              }

              const redeemedVoucherSnaps: { ref: any; snap: any; amount: number }[] = [];
              for (const [voucherId, amount] of redeemedAmounts.entries()) {
                  const vRef = doc(db, 'giftVouchers', voucherId);
                  redeemedVoucherSnaps.push({ ref: vRef, snap: await transaction.get(vRef), amount });
              }

              const financialSnaps: { ref: any; snap: any; recordId: string }[] = [];
              if (canDeleteFinancial) {
                  for (let idx = 0; idx < paymentsArray.length; idx++) {
                      const recordId = `trans_auto_${saleId}_${idx}`;
                      const fRef = doc(db, 'financialRecords', recordId);
                      financialSnaps.push({ ref: fRef, snap: await transaction.get(fRef), recordId });
                  }
              }

              // Validate no emitted voucher was already redeemed
              for (const { snap } of emittedVoucherSnaps) {
                  if (!snap.exists()) continue;
                  const vData = snap.data();
                  if (vData.companyId && vData.companyId !== operationalCompanyId) continue;
                  if (vData.status === 'redeemed' || (Number.isFinite(Number(vData.initialValue)) && Number(vData.currentValue) < Number(vData.initialValue))) {
                      throw new Error(`No se puede eliminar la venta #${persistedSale.invoiceNumber} porque el bono ${vData.code} ya fue redimido parcial o totalmente.`);
                  }
              }

              // Restore product stock and write kardex logs
              const now = new Date().toISOString();
              const restoredByProduct = new Map<string, { quantity: number; name: string }>();
              persistedItems.forEach(item => {
                  if (item?.id && !item.id.startsWith('voucher-')) {
                      const prev = restoredByProduct.get(item.id);
                      restoredByProduct.set(item.id, {
                          quantity: (prev?.quantity || 0) + item.quantity,
                          name: item.name,
                      });
                  }
              });
              for (const [productId, { quantity, name }] of restoredByProduct.entries()) {
                  const snap = productSnaps.get(productId);
                  if (!snap || !snap.exists()) continue;
                  const productData = snap.data();
                  if (productData.storeId !== persistedSale.storeId || (productData.companyId && productData.companyId !== operationalCompanyId)) continue;
                  transaction.update(doc(db, 'inventory', productId), { stock: increment(quantity) });
                  const logRef = doc(collection(db, 'productHistory'));
                  const log: ProductHistoryLog = {
                      id: logRef.id,
                      productId,
                      productName: name,
                      companyId: operationalCompanyId,
                      storeId: persistedSale.storeId,
                      changedBy: currentUser.name,
                      timestamp: now,
                      changeType: ProductChangeType.SALE_DELETED,
                      stockDelta: quantity,
                      details: `Venta #${persistedSale.invoiceNumber} eliminada. Stock restaurado: +${quantity}`
                  };
                  transaction.set(logRef, log);
              }

              // Delete emitted unused vouchers
              for (const { ref, snap } of emittedVoucherSnaps) {
                  if (!snap.exists()) continue;
                  const vData = snap.data();
                  if (vData.companyId && vData.companyId !== operationalCompanyId) continue;
                  if (vData.storeId !== persistedSale.storeId) continue;
                  transaction.delete(ref);
              }

              // Restore redeemed voucher balances
              for (const { ref, snap, amount } of redeemedVoucherSnaps) {
                  if (!snap.exists()) continue;
                  const vData = snap.data();
                  if (vData.companyId && vData.companyId !== operationalCompanyId) continue;
                  if (vData.storeId !== persistedSale.storeId) continue;
                  const maxVal = Number.isFinite(Number(vData.initialValue)) && Number(vData.initialValue) > 0 ? Number(vData.initialValue) : Infinity;
                  const newVal = Math.min(maxVal, Math.round((Number(vData.currentValue || 0) + amount) * 100) / 100);
                  transaction.update(ref, {
                      currentValue: newVal,
                      status: vData.status === 'cancelled' ? 'cancelled' : 'active'
                  });
              }

              // Delete associated individual reconciliation records if present
              for (const { ref, snap, recordId } of financialSnaps) {
                  if (!snap.exists()) continue;
                  const fData = snap.data();
                  if (fData.storeId !== persistedSale.storeId || (fData.companyId && fData.companyId !== operationalCompanyId) || fData.relatedRecordId) continue;
                  transaction.delete(ref);
                  const historyRef = doc(collection(db, 'financialRecordsHistory'));
                  transaction.set(historyRef, {
                      id: historyRef.id,
                      recordId,
                      action: 'delete',
                      timestamp: now,
                      changedBy: currentUser.name,
                      previousState: fData,
                      companyId: operationalCompanyId,
                      storeId: persistedSale.storeId,
                      accountType: fData.accountType
                  });
              }

              transaction.delete(saleRef);
          });
      } catch (error) {
          console.error('Error deleting sale:', error);
          alert(error instanceof Error ? error.message : 'No se pudo eliminar la venta.');
      }
  };

  const handleReprintSale = (sale: Sale) => { setSaleForReceipt(sale); setShowReceiptModal(true); };

  const handleSaveStockTake = async (stockTakeData: Omit<StockTake, 'id' | 'createdAt' | 'storeId'>, applyNow: boolean) => {
    assertStoreVerificationOpen();
      if (!currentStoreId || !currentUser) return;
      const effectiveApplyNow = applyNow && (isAdmin || isDeveloper);
      const countEntries = Object.entries(stockTakeData.productCounts || {});
      if (countEntries.length > 400) {
        throw new Error('Este conteo incluye más de 400 referencias. Guarda o aplica el conteo por categorías.');
      }
      for (const [, count] of countEntries) {
        if (!Number.isSafeInteger(count) || count < 0) {
          throw new Error('Las cantidades del conteo físico deben ser números enteros mayores o iguales a cero.');
        }
      }
      const snapshot = stockTakeData.systemSnapshot;
      const newRef = doc(collection(db, 'stockTakes'));
      const now = new Date().toISOString();
      const stockTake: StockTake = cleanObject({ ...stockTakeData, id: newRef.id, createdAt: now, storeId: currentStoreId, companyId: operationalCompanyId, isApplied: effectiveApplyNow });

      await runTransaction(db, async transaction => {
        const productSnaps: { pid: string; count: number; ref: any; snap: any }[] = [];
        if (effectiveApplyNow && countEntries.length > 0) {
          for (let offset = 0; offset < countEntries.length; offset += 20) {
            const chunk = countEntries.slice(offset, offset + 20);
            const snaps = await Promise.all(chunk.map(async ([pid, count]) => {
              const productRef = doc(db, 'inventory', pid);
              return { pid, count, ref: productRef, snap: await transaction.get(productRef) };
            }));
            productSnaps.push(...snaps);
          }
        }

        const adjustments: { ref: any; product: Product; nextStock: number; delta: number }[] = [];
        for (const { pid, count, ref, snap } of productSnaps) {
          if (!snap.exists()) continue;
          const product = { id: snap.id, ...snap.data() } as Product;
          assertTenantData('inventory', product, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId]) });
          if (product.storeId !== currentStoreId) {
            throw new Error('El conteo contiene un producto de otra sede.');
          }
          const currentStock = Number(product.stock || 0);
          const snapVal = snapshot && Object.prototype.hasOwnProperty.call(snapshot, pid) ? Number(snapshot[pid]) : NaN;
          const hasSnapshot = Number.isFinite(snapVal);
          const delta = hasSnapshot ? count - snapVal : count - currentStock;
          const nextStock = hasSnapshot ? currentStock + delta : count;
          if (!Number.isSafeInteger(nextStock) || nextStock < 0) {
            throw new Error(`El stock de "${product.name}" cambió durante el conteo y quedaría en ${nextStock}. Recuenta esta referencia antes de aplicar.`);
          }
          if (delta !== 0) adjustments.push({ ref, product, nextStock, delta });
        }
        if (adjustments.length > 200) {
          throw new Error('Este conteo tiene más de 200 ajustes distintos. Aplícalo por categorías para garantizar la transacción.');
        }

        transaction.set(newRef, stockTake);

        // Check for inconsistencies (differences in category counts)
        const inconsistencies = stockTake.verification.filter(v => v.difference !== 0);
        if (inconsistencies.length > 0 && !isAdmin) {
          const incidentRef = doc(collection(db, 'incidents'));
          const details = inconsistencies.map(v => `${v.categoryName}: ${v.difference > 0 ? '+' : ''}${v.difference} prendas`).join(', ');
          const newIncident: Incident = {
            id: incidentRef.id,
            type: IncidentType.INVENTORY_INCONSISTENCY,
            status: IncidentStatus.REGISTRADO,
            description: `Inconsistencia detectada en conteo físico por categorías. Diferencias: ${details}`,
            createdAt: stockTake.createdAt,
            sellerName: currentUser.name,
            storeId: currentStoreId,
            companyId: operationalCompanyId,
            history: [{
              status: IncidentStatus.REGISTRADO,
              changedBy: 'Sistema (Automático)',
              timestamp: now,
              notes: `Novedad generada automáticamente por descuadre en inventario reportado por ${currentUser.name}`
            }]
          };
          transaction.set(incidentRef, newIncident);
        }

        for (const { ref, product, nextStock, delta } of adjustments) {
          transaction.update(ref, { stock: nextStock });
          const log = createProductHistoryLog(product, currentUser.name, ProductChangeType.STOCK_TAKE_APPLIED, `Ajuste de inventario vía conteo físico a ${nextStock} unidades (antes: ${product.stock}).`, delta);
          transaction.set(doc(db, 'productHistory', log.id), { ...log, companyId: operationalCompanyId });
        }
      });

      if (effectiveApplyNow) alert("Verificación guardada y stock actualizado correctamente.");
      else alert("Verificación guardada. Pendiente por aplicar por un administrador.");
  };

  const handleApplyHistoricalStockTake = async (stockTake: StockTake) => {
    if (!isAdmin || !currentUser || !stockTake.productCounts || stockTake.isApplied) return;
    const cutoff = visibleStores.find(store => store.id === stockTake.storeId)?.inventoryVerificationCutoffMinutes;
    if (cutoff != null && inventoryVerificationClosed(cutoff)) {
        alert(inventoryVerificationClosedMessage(cutoff));
        return;
    }
    if (!window.confirm(`¿Estás seguro de aplicar este conteo físico realizado por ${stockTake.seller}? El stock será ajustado respetando los movimientos posteriores si existe foto inicial.`)) return;

    try {
      const stockTakeRef = doc(db, 'stockTakes', stockTake.id);
      await runTransaction(db, async transaction => {
        const persistedSnap = await transaction.get(stockTakeRef);
        if (!persistedSnap.exists()) throw new Error('El conteo físico ya no existe.');
        const persisted = { id: persistedSnap.id, ...persistedSnap.data() } as StockTake;
        assertTenantData('stockTakes', persisted, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
        if (persisted.isApplied) throw new Error('Este conteo físico ya fue aplicado.');

        const countEntries = Object.entries(persisted.productCounts || {});
        if (countEntries.length > 400) {
          throw new Error('Este conteo incluye más de 400 referencias. Aplícalo por categorías para garantizar la transacción.');
        }
        for (const [, count] of countEntries) {
          if (!Number.isSafeInteger(count) || count < 0) {
            throw new Error('Las cantidades del conteo físico deben ser números enteros mayores o iguales a cero.');
          }
        }
        const productSnaps: { pid: string; count: number; ref: any; snap: any }[] = [];
        for (let offset = 0; offset < countEntries.length; offset += 20) {
          const chunk = countEntries.slice(offset, offset + 20);
          const snaps = await Promise.all(chunk.map(async ([pid, count]) => {
            const productRef = doc(db, 'inventory', pid);
            return { pid, count, ref: productRef, snap: await transaction.get(productRef) };
          }));
          productSnaps.push(...snaps);
        }

        const snapshot = persisted.systemSnapshot;
        const adjustments: { ref: any; product: Product; nextStock: number; delta: number }[] = [];
        for (const { pid, count, ref, snap } of productSnaps) {
          if (!snap.exists()) continue;
          const product = { id: snap.id, ...snap.data() } as Product;
          assertTenantData('inventory', product, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
          if (product.storeId !== persisted.storeId) continue;
          const currentStock = Number(product.stock || 0);
          const snapVal = snapshot && Object.prototype.hasOwnProperty.call(snapshot, pid) ? Number(snapshot[pid]) : NaN;
          const hasSnapshot = Number.isFinite(snapVal);
          const delta = hasSnapshot ? count - snapVal : count - currentStock;
          const nextStock = hasSnapshot ? currentStock + delta : count;
          if (!Number.isSafeInteger(nextStock) || nextStock < 0) {
            throw new Error(`El stock de "${product.name}" cambió desde el conteo y quedaría en ${nextStock}. Recuenta esta referencia antes de aplicar.`);
          }
          if (delta !== 0) adjustments.push({ ref, product, nextStock, delta });
        }
        if (adjustments.length > 200) {
          throw new Error('Este conteo tiene más de 200 ajustes distintos. Aplícalo por categorías para garantizar la transacción.');
        }

        for (const { ref, product, nextStock, delta } of adjustments) {
          transaction.update(ref, { stock: nextStock });
          const log = createProductHistoryLog(product, currentUser.name, ProductChangeType.STOCK_TAKE_APPLIED, `Ajuste diferido de inventario (Conteo del ${new Date(persisted.createdAt).toLocaleDateString()}) a ${nextStock} unidades (antes: ${product.stock}).`, delta);
          transaction.set(doc(db, 'productHistory', log.id), { ...log, companyId: operationalCompanyId });
        }
        transaction.update(stockTakeRef, { isApplied: true });
      });
      alert("Stock actualizado exitosamente.");
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo aplicar el conteo físico.');
    }
  };

  const handleSaveDetailedDraft = async (categoryId: string, counts: Record<string, number>, systemSnapshot: Record<string, number>) => {
    assertStoreVerificationOpen();
    if (!currentStoreId || !currentUser) return;
    
    const draftId = `${categoryId}_${currentStoreId}`;
    const draftRef = doc(db, 'pendingDetailedVerifications', draftId);
    const now = new Date().toISOString();
    
    const draftData: PendingDetailedVerification = { 
        id: draftId, 
        categoryId, 
        storeId: currentStoreId, 
        counts, 
        systemSnapshot, // Guardamos la foto del sistema al momento de guardar
        lastUpdatedBy: currentUser.name, 
        updatedAt: now 
    };
    const batch = writeBatch(db);
    batch.set(draftRef, cleanObject(draftData));

    const historyRef = doc(collection(db, 'detailedVerificationHistory'));
    
    const historicalCounts: Record<string, { physical: number; system: number }> = {};
    Object.keys(systemSnapshot).forEach(pid => {
        historicalCounts[pid] = {
            physical: counts[pid] !== undefined ? counts[pid] : 0, 
            system: systemSnapshot[pid] || 0
        };
    });

    batch.set(historyRef, cleanObject({
        ...draftData,
        id: historyRef.id,
        draftId: draftId,
        counts: historicalCounts, 
        updatedAt: now 
    }));
    await measureDiagnosticPhase('Borrador: validar y guardar', () => batch.commit());
  };

  const handleApplyDetailedVerification = async (categoryId: string, counts: Record<string, number>, systemSnapshot?: Record<string, number>) => {
    assertStoreVerificationOpen();
    if (!currentStoreId || !currentUser || !isAdmin) return;
    const countEntries = Object.entries(counts);
    if (countEntries.length > 400) {
      throw new Error('Este conteo incluye más de 400 referencias. Divide la categoría antes de aplicar.');
    }
    for (const [, count] of countEntries) {
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('Las cantidades del conteo físico deben ser números enteros mayores o iguales a cero.');
      }
    }
    const draftRef = doc(db, 'pendingDetailedVerifications', `${categoryId}_${currentStoreId}`);
    await runTransaction(db, async transaction => {
      const draftSnap = await transaction.get(draftRef);
      const effectiveSnapshot = systemSnapshot || (draftSnap.exists() ? draftSnap.data().systemSnapshot : undefined);
      const productSnaps: { pid: string; count: number; ref: any; snap: any }[] = [];
      for (let offset = 0; offset < countEntries.length; offset += 20) {
        const chunk = countEntries.slice(offset, offset + 20);
        const snaps = await Promise.all(chunk.map(async ([pid, count]) => {
          const productRef = doc(db, 'inventory', pid);
          return { pid, count, ref: productRef, snap: await transaction.get(productRef) };
        }));
        productSnaps.push(...snaps);
      }

      const adjustments: { ref: any; product: Product; nextStock: number; delta: number }[] = [];
      for (const { pid, count, ref, snap } of productSnaps) {
        if (!snap.exists()) throw new Error('El conteo contiene un producto que ya no existe.');
        const product = { id: snap.id, ...snap.data() } as Product;
        if (!isOwnInventory(product) || product.storeId !== currentStoreId || product.categoryId !== categoryId) {
          throw new Error('El conteo contiene un producto de otra sede o categoría.');
        }
        const currentStock = Number(product.stock || 0);
        const snapVal = effectiveSnapshot && Object.prototype.hasOwnProperty.call(effectiveSnapshot, pid) ? Number(effectiveSnapshot[pid]) : NaN;
        const hasSnapshot = Number.isFinite(snapVal);
        const delta = hasSnapshot ? count - snapVal : count - currentStock;
        const nextStock = hasSnapshot ? currentStock + delta : count;
        if (!Number.isSafeInteger(nextStock) || nextStock < 0) {
          throw new Error(`El stock de "${product.name}" cambió durante el conteo y quedaría en ${nextStock}. Recuenta esta referencia antes de aplicar.`);
        }
        if (delta !== 0) adjustments.push({ ref, product, nextStock, delta });
      }
      if (adjustments.length > 200) {
        throw new Error('Este conteo tiene más de 200 ajustes distintos. Divide la categoría antes de aplicar.');
      }

      for (const { ref, product, nextStock, delta } of adjustments) {
        transaction.update(ref, { stock: nextStock });
        const log = createProductHistoryLog(product, currentUser.name, ProductChangeType.STOCK_TAKE_APPLIED, `Ajuste detallado de stock a ${nextStock} unidades (antes: ${product.stock}) por administrador.`, delta);
        transaction.set(doc(db, 'productHistory', log.id), { ...log, companyId: operationalCompanyId });
      }
      if (draftSnap.exists()) transaction.delete(draftRef);
    });
  };

  const handleAddDailyNote = async (content: string, seller: string) => {
      if (!currentStoreId) return;
      const newRef = doc(collection(db, 'dailyNotes'));
      await setDoc(newRef, { id: newRef.id, content, seller, createdAt: new Date().toISOString(), storeId: currentStoreId, companyId: operationalCompanyId });
  };

  const handleSaveCeoNote = async (data: Omit<CeoDailyNote, 'id' | 'createdAt'>) => {
    const newRef = doc(collection(db, 'daily_notes'));
    await setDoc(newRef, {
      ...data,
      id: newRef.id,
      createdAt: new Date().toISOString(),
      companyId: operationalCompanyId
    });
  };

  const handleUpdateVoucherStatus = async (voucherId: string, status: 'active' | 'redeemed' | 'cancelled') => {
    try {
      await updateDoc(doc(db, 'giftVouchers', voucherId), { status });
    } catch (error) {
      console.error("Error updating voucher status:", error);
      alert("Error al actualizar el estado del bono.");
    }
  };

  const handleDeleteVoucher = async (voucherId: string) => {
    try {
      const canDeleteFinancial = isDeveloper || userPermissions.includes(View.FINANCIAL_RECONCILIATION) || userPermissions.includes(View.ACCOUNTING);
      const knownVoucher = giftVouchers.find(v => v.id === voucherId);
      let fallbackSaleId = knownVoucher?.saleId;
      if (!fallbackSaleId && knownVoucher?.code) {
        const saleToCancel = (allSales.length > 0 ? allSales : sales).find(s =>
          s.items.some(item => item && item.id === `voucher-${knownVoucher.code}`)
        );
        if (saleToCancel) fallbackSaleId = saleToCancel.id;
      }

      const voucherRef = doc(db, 'giftVouchers', voucherId);
      await runTransaction(db, async transaction => {
        const voucherSnap = await transaction.get(voucherRef);
        if (!voucherSnap.exists()) return;
        const voucher = { ...voucherSnap.data(), id: voucherId } as GiftVoucher;
        assertTenantData('giftVouchers', voucher, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
        if (voucher.status === 'redeemed' || (Number.isFinite(Number(voucher.initialValue)) && Number(voucher.currentValue) < Number(voucher.initialValue))) {
          throw new Error('No se puede eliminar un bono que ya fue redimido.');
        }

        const saleIdToCheck = voucher.saleId || fallbackSaleId;
        let saleRef: any = null;
        let saleToDelete: Sale | null = null;
        let financialSnaps: { ref: any; snap: any; recordId: string }[] = [];
        if (saleIdToCheck) {
          saleRef = doc(db, 'sales', saleIdToCheck);
          const saleSnap = await transaction.get(saleRef);
          if (saleSnap.exists()) {
            const sale = { ...saleSnap.data(), id: saleIdToCheck } as Sale;
            assertTenantData('sales', sale, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
            const items = (Array.isArray(sale.items) ? sale.items : Object.values(sale.items || {})) as CartItem[];
            const isSingleVoucherLine = items.length === 1 && items[0]?.id === `voucher-${voucher.code}`;
            const isSingleMatchingVoucher = isSingleVoucherLine && Number(items[0]?.quantity || 1) === 1;
            if (!isSingleMatchingVoucher) {
              throw new Error(
                isSingleVoucherLine
                  ? `Este bono pertenece a la factura #${sale.invoiceNumber} que incluye varios bonos o artículos. Anula la factura desde el Dashboard para no afectar el inventario ni otros bonos.`
                  : `Este bono pertenece a la factura #${sale.invoiceNumber} que contiene otros artículos. Anula o edita la factura desde el Dashboard para no afectar el inventario.`
              );
            }
            saleToDelete = sale;
            if (canDeleteFinancial) {
              const paymentsArray = (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[];
              const readCount = Math.max(1, paymentsArray.length);
              for (let idx = 0; idx < readCount; idx++) {
                const recordId = `trans_auto_${saleIdToCheck}_${idx}`;
                const fRef = doc(db, 'financialRecords', recordId);
                financialSnaps.push({ ref: fRef, snap: await transaction.get(fRef), recordId });
              }
            }
          }
        }

        if (saleToDelete && saleRef) {
          const now = new Date().toISOString();
          for (const { ref, snap, recordId } of financialSnaps) {
            if (!snap.exists()) continue;
            const fData = snap.data();
            if (fData.storeId !== saleToDelete.storeId || (fData.companyId && fData.companyId !== operationalCompanyId) || fData.relatedRecordId) continue;
            transaction.delete(ref);
            const historyRef = doc(collection(db, 'financialRecordsHistory'));
            transaction.set(historyRef, {
              id: historyRef.id,
              recordId,
              action: 'delete',
              timestamp: now,
              changedBy: currentUser?.name || 'Sistema',
              previousState: fData,
              companyId: operationalCompanyId,
              storeId: saleToDelete.storeId,
              accountType: fData.accountType
            });
          }
          transaction.delete(saleRef);
        }

        transaction.delete(voucherRef);
      });
    } catch (error) {
      console.error("Error deleting voucher:", error);
      alert(error instanceof Error ? error.message : "Error al eliminar el bono.");
    }
  };

  const handleCreateGiftVoucher = async (voucher: Omit<GiftVoucher, 'id'>) => {
    try {
      const newRef = doc(collection(db, 'giftVouchers'));
      await setDoc(newRef, { ...voucher, id: newRef.id });
    } catch (error) {
      console.error("Error creating gift voucher:", error);
      throw error;
    }
  };

  const handleUpdateGiftVoucher = async (voucherId: string, updates: Partial<GiftVoucher>) => {
    try {
      await updateDoc(doc(db, 'giftVouchers', voucherId), updates);
    } catch (error) {
      console.error("Error updating gift voucher:", error);
      throw error;
    }
  };

  const isOwnInventory = (data: Product) => {
    try { assertTenantData('inventory', data, { companyId: operationalCompanyId, storeIds: visibleStoreIds }); return true; } catch { return false; }
  };

  const findCompanyProducts = async (name: string) => {
    const snapshots = await Promise.all([...visibleStoreIds].map(storeId => getDocs(query(collection(db, 'inventory'), where('storeId', '==', storeId), where('name', '==', name)))));
    const docs = snapshots.flatMap(snapshot => snapshot.docs).filter(document => isOwnInventory(document.data() as Product));
    return { docs, empty: docs.length === 0 };
  };

  const handleAddProduct = async (newProductData: any, selectedStoreIds: string[], imageFile?: File) => {
      const inputName = newProductData.name;
      const allowedStoreIds = new Set(visibleStores.map(s => s.id));
      const invalidStoreIds = selectedStoreIds.filter(id => !allowedStoreIds.has(id));
      if (invalidStoreIds.length > 0) throw new Error('Intento bloqueado: no se pueden crear productos en tiendas de otra empresa.');
      
      await assertCategoryAccess(newProductData.categoryId);
      const rawSnapshot = await findCompanyProducts(inputName);
      // Product identity propagation must never cross company boundaries.
      const companyDocs = rawSnapshot.docs.filter(d => allowedStoreIds.has((d.data() as Product).storeId));
      const snapshot = { ...rawSnapshot, docs: companyDocs, empty: companyDocs.length === 0 } as typeof rawSnapshot;
      
      let imageUrl = '';
      let existingDescription = newProductData.description;
      let existingCategoryId = newProductData.categoryId;
      let existingSku = '';

      if (!snapshot.empty) {
          const firstMatch = snapshot.docs[0].data() as Product;
          imageUrl = firstMatch.imageUrl;
          existingDescription = firstMatch.description;
          existingCategoryId = firstMatch.categoryId;
          existingSku = firstMatch.sku;
      }

      if (imageFile) {
          imageUrl = await uploadImageAndGetURL(imageFile, 'medium', operationalCompanyId);
      }

      const batch = writeBatch(db);
      
      snapshot.docs.forEach(docSnap => {
          batch.update(docSnap.ref, {
              imageUrl,
              description: existingDescription,
              categoryId: existingCategoryId
          });
      });

      const existingSkus = new Set<string>(inventory.map(p => p.sku).filter(Boolean) as string[]);
      const sku = existingSku || generateUniqueSku(inputName, existingSkus);
      const existingStoreIds = snapshot.docs.map(d => (d.data() as Product).storeId);

      selectedStoreIds.forEach(storeId => {
          if (existingStoreIds.includes(storeId)) {
              const existingDoc = snapshot.docs.find(d => (d.data() as Product).storeId === storeId);
              if (existingDoc) {
                  const currentStock = (existingDoc.data() as Product).stock || 0;
                  batch.update(existingDoc.ref, { 
                      stock: increment(newProductData.stock)
                  });
                  const logRef = doc(collection(db, 'productHistory'));
                  batch.set(logRef, {
                      id: logRef.id,
                      productId: existingDoc.id,
                      productName: inputName,
                      storeId,
                      companyId: operationalCompanyId,
                      changedBy: currentUser?.name || 'Administrador',
                      timestamp: new Date().toISOString(),
                      changeType: ProductChangeType.MANUAL_EDIT,
                      stockDelta: newProductData.stock,
                      details: `Incremento de stock por adición: +${newProductData.stock} (antes: ${currentStock})`
                  });
              }
          } else {
              const newRef = doc(collection(db, 'inventory'));
              batch.set(newRef, cleanObject({ 
                  ...newProductData, 
                  description: existingDescription,
                  categoryId: existingCategoryId,
                  id: newRef.id, 
                  sku, 
                  imageUrl, 
                  storeId,
                  companyId: operationalCompanyId,
                  isDisabled: false 
              }));

              const logRef = doc(collection(db, 'productHistory'));
              batch.set(logRef, {
                  id: logRef.id,
                  productId: newRef.id,
                  productName: inputName,
                  storeId,
                  changedBy: currentUser?.name || 'Administrador',
                  timestamp: new Date().toISOString(),
                  changeType: ProductChangeType.CREATED,
                  details: `Creación de producto. Stock inicial: ${newProductData.stock || 0}`
              });
          }
      });
      await batch.commit();
  };

  const handleUpdateProduct = async (updatedProduct: Product, imageFile?: File) => {
      await assertCategoryAccess(updatedProduct.categoryId);
      const productRef = doc(db, 'inventory', updatedProduct.id);
      
      const currentSnap = await getDoc(productRef);
      if (!currentSnap.exists() || !isOwnInventory(currentSnap.data() as Product)) throw new Error('Producto no autorizado.');
      if ((currentSnap.data().warehouseUnits || 0) > 0 && currentSnap.data().categoryId !== updatedProduct.categoryId) throw new Error('Regresa primero las unidades de bodega al local antes de cambiar su categoría.');
      const nameInDb = currentSnap.exists() ? currentSnap.data().name : updatedProduct.name;
      const oldStock = currentSnap.exists() ? (currentSnap.data().stock || 0) : 0;
      const oldPrice = currentSnap.exists() ? (currentSnap.data().price || 0) : 0;
      
      let newImageUrl = updatedProduct.imageUrl;
      if (imageFile) {
        newImageUrl = await uploadImageAndGetURL(imageFile, 'medium', operationalCompanyId);
      }

      const batch = writeBatch(db);
      
      const rawSnapshot = await findCompanyProducts(nameInDb);
      const companyDocs = rawSnapshot.docs.filter(d => visibleStoreIds.has((d.data() as Product).storeId));
      const snapshot = { ...rawSnapshot, docs: companyDocs, empty: companyDocs.length === 0 } as typeof rawSnapshot;
      
      if (!visibleStoreIds.has(updatedProduct.storeId)) throw new Error('Intento bloqueado: el producto pertenece a otra empresa.');
      if (snapshot.empty) {
          batch.update(productRef, {
              name: updatedProduct.name,
              imageUrl: newImageUrl,
              description: updatedProduct.description,
              categoryId: updatedProduct.categoryId,
              stock: updatedProduct.stock,
              price: updatedProduct.price,
              cost: updatedProduct.cost,
              supplier: updatedProduct.supplier,
              isDisabled: updatedProduct.isDisabled,
              discountPrice: updatedProduct.discountPrice !== undefined ? updatedProduct.discountPrice : deleteField()
          });
      } else {
          if (snapshot.docs.some(d => (d.data().warehouseUnits || 0) > 0 && d.data().categoryId !== updatedProduct.categoryId)) throw new Error('Una referencia relacionada tiene unidades en bodega; regresa esas unidades antes de cambiar la categoría.');
          snapshot.docs.forEach(docSnap => {
              const updateData: any = { 
                  name: updatedProduct.name, 
                  imageUrl: newImageUrl,
                  description: updatedProduct.description,
                  categoryId: updatedProduct.categoryId
              };
              
              if (docSnap.id === updatedProduct.id) {
                  updateData.stock = updatedProduct.stock;
                  updateData.price = updatedProduct.price;
                  updateData.cost = updatedProduct.cost;
                  updateData.supplier = updatedProduct.supplier;
                  updateData.isDisabled = updatedProduct.isDisabled;
                  updateData.discountPrice = updatedProduct.discountPrice !== undefined ? updatedProduct.discountPrice : deleteField();
              }
              batch.update(docSnap.ref, updateData);
          });
      }

      if (oldStock !== updatedProduct.stock || oldPrice !== updatedProduct.price) {
          const logRef = doc(collection(db, 'productHistory'));
          let details = `Ajuste manual: `;
          if (oldStock !== updatedProduct.stock) details += `Stock ${oldStock} -> ${updatedProduct.stock}. `;
          if (oldPrice !== updatedProduct.price) details += `Precio ${formatCOP(oldPrice)} -> ${formatCOP(updatedProduct.price)}. `;
          
          const log: ProductHistoryLog = {
              id: logRef.id,
              productId: updatedProduct.id,
              productName: updatedProduct.name,
              storeId: updatedProduct.storeId,
              changedBy: currentUser?.name || 'Administrador',
              timestamp: new Date().toISOString(),
              changeType: ProductChangeType.MANUAL_EDIT,
              stockDelta: updatedProduct.stock - oldStock,
              details
          };
          batch.set(logRef, log);
      }
      
      await batch.commit();
  };

  const handleDeleteProduct = async (productId: string) => {
      if ((inventory.find(p => p.id === productId)?.warehouseUnits || 0) > 0) throw new Error('No puedes eliminar una referencia con unidades en bodega. Regresa primero la mercancía al local.');
      await deleteDoc(doc(db, 'inventory', productId));
  };
  
  const handleRegenerateAllSkus = async () => {
    if (!isAdmin) return;
    if (!window.confirm('¿ESTÁS ABSOLUTAMENTE SEGURO? Esta acción reemplazará TODOS los SKUs actuales (incluyendo los que están bien) por formatos cortos y coherentes (PREF1234). Los códigos de barras impresos anteriormente dejarán de funcionar. Esta acción no se puede deshacer.')) {
      return;
    }
    
    setIsLoading(true);
    try {
      const batch = writeBatch(db);
      const usedSkus = new Set<string>();
      const skuByName = new Map<string, string>(); // Mapa para mantener consistencia del SKU basado en el nombre
      
      // Ordenamos por nombre para que los prefijos sean coherentes si hay repetidos
      const sortedInventory = [...inventory].sort((a, b) => a.name.localeCompare(b.name));
      
      sortedInventory.forEach(product => {
        if (!product || !product.name) return;
        const uniqueKey = (product.name || '').trim().toLowerCase();
        let newSku = skuByName.get(uniqueKey);
        
        if (!newSku) {
          newSku = generateUniqueSku(product.name, usedSkus);
          usedSkus.add(newSku);
          skuByName.set(uniqueKey, newSku);
        }
        
        const productRef = doc(db, 'inventory', product.id);
        batch.update(productRef, { sku: newSku });
      });
      
      await batch.commit();
      alert(`Éxito: Se han reconsolidado y regenerado ${sortedInventory.length} SKUs de forma consistente en todos los locales.`);
    } catch (error) {
      console.error("Error al regenerar SKUs:", error);
      alert('Hubo un error al regenerar los SKUs. Por favor, intenta de nuevo.');
    } finally {
      setIsLoading(false);
    }
  };
  
  const handleBulkAddProducts = async (products: any[], storeId: string) => {
      if (!currentUser || !storeId || !visibleStoreIds.has(storeId)) {
        throw new Error('Selecciona una tienda autorizada antes de importar.');
      }
      if (!products.length) return;
      const batch = writeBatch(db);
      const existingSkus = new Set<string>(inventory.map(p => p.sku).filter(Boolean) as string[]);
      const skuByName = new Map<string, string>();
      
      // Llenamos el mapa con los SKUs de los productos que ya existen en inventario
      inventory.forEach(p => {
        if (p.name && p.sku) {
          skuByName.set(p.name.trim().toLowerCase(), p.sku);
        }
      });
      
      // Resolve categories once and save new categories atomically with products.
      const categoryByName = new Map<string, Category>(categories.map(category => [normalizeText(category.name), category]));
      let writeCount = 0;
      products.forEach(p => {
          const categoryName = (p.categoryName || '').trim();
          if (!p.name?.trim() || !categoryName || ![p.price, p.cost, p.stock].every(value => Number.isFinite(value) && value >= 0) || !Number.isInteger(p.stock)) {
            throw new Error(`Datos inválidos para "${p.name || 'Producto'}". Revisa nombre, categoría, precio, costo y stock.`);
          }
          const categoryKey = normalizeText(categoryName);
          let matchedCategory = categoryByName.get(categoryKey);
          if (!matchedCategory) {
            const categoryRef = doc(collection(db, 'categories'));
            matchedCategory = { id: categoryRef.id, name: toTitleCase(categoryName), companyId: operationalCompanyId };
            categoryByName.set(categoryKey, matchedCategory);
            batch.set(categoryRef, matchedCategory);
            writeCount++;
          }
          writeCount += 2;
          if (writeCount > 500) {
            throw new Error('La carga es demasiado grande. Divide los productos en grupos de máximo 150.');
          }

          const uniqueKey = p.name ? p.name.trim().toLowerCase() : '';
          let sku = skuByName.get(uniqueKey);
          
          if (!sku) {
            sku = generateUniqueSku(p.name, existingSkus);
            existingSkus.add(sku);
            if (uniqueKey) {
              skuByName.set(uniqueKey, sku);
            }
          }
          
          const newRef = doc(collection(db, 'inventory'));
          const { categoryName: _categoryName, ...productData } = p;
          batch.set(newRef, cleanObject({
            ...productData,
            id: newRef.id,
            sku,
            categoryId: matchedCategory.id,
            storeId,
            companyId: operationalCompanyId,
            isDisabled: false
          }));

          const logRef = doc(collection(db, 'productHistory'));
          batch.set(logRef, {
              id: logRef.id,
              productId: newRef.id,
              productName: p.name || 'Producto',
              storeId,
              companyId: operationalCompanyId,
              changedBy: currentUser?.name || 'Administrador',
              timestamp: new Date().toISOString(),
              changeType: ProductChangeType.CREATED,
              details: `Creación masiva de producto. Stock inicial: ${p.stock || 0}`
          });
      });
      await batch.commit();
  };

  const handleMultiStorePurchase = async (data: {
    productInfo: { name: string; categoryId: string; };
    storeEntries: Record<string, { quantity: number; cost: number; price: number; supplier: string }>;
  }): Promise<Purchase[]> => {
    if (!currentUser) throw new Error('La sesión no está disponible.');
    
    const { productInfo, storeEntries } = data;
    const inputName = productInfo.name;
    const requestedStoreIds = Object.keys(storeEntries);
    if (requestedStoreIds.some(id => !visibleStoreIds.has(id))) {
      throw new Error('Intento bloqueado: una compra incluye una tienda de otra empresa.');
    }
    
    await assertCategoryAccess(productInfo.categoryId);
    // Reuse product metadata only inside the active company.
    const rawGlobalSnap = await findCompanyProducts(inputName);
    const companyGlobalDocs = rawGlobalSnap.docs.filter(d => visibleStoreIds.has((d.data() as Product).storeId));
    const globalSnap = { ...rawGlobalSnap, docs: companyGlobalDocs, empty: companyGlobalDocs.length === 0 } as typeof rawGlobalSnap;
    
    let globalImage = '';
    let globalDesc = 'Sin descripción...';
    let globalCategoryId = productInfo.categoryId;
    let globalSku = '';

    if (!globalSnap.empty) {
        const d = globalSnap.docs[0].data() as Product;
        globalImage = d.imageUrl;
        globalDesc = d.description;
        globalCategoryId = d.categoryId;
        globalSku = d.sku || '';
    }

    const batch = writeBatch(db);
    const savedPurchases: Purchase[] = [];
    const existingByStore = new Map<string, typeof companyGlobalDocs[number]>();
    for (const docSnap of companyGlobalDocs) {
      const sId = (docSnap.data() as Product).storeId;
      if (sId && !existingByStore.has(sId)) existingByStore.set(sId, docSnap);
    }

    try {
        for (const [storeId, entry] of Object.entries(storeEntries)) {
            const docSnap = existingByStore.get(storeId);
            
            let productRef;
            let currentStock = 0;
            let productId;

            if (docSnap) {
                productRef = docSnap.ref;
                const existingData = docSnap.data();
                currentStock = existingData.stock || 0;
                productId = docSnap.id;
                
                batch.update(productRef, {
                    stock: increment(entry.quantity),
                    cost: entry.cost,
                    price: entry.price,
                    supplier: entry.supplier,
                    imageUrl: globalImage || existingData.imageUrl, 
                    description: globalDesc || existingData.description,
                    categoryId: globalCategoryId,
                    isDisabled: false
                });
            } else {
                const newProductRef = doc(collection(db, 'inventory'));
                productRef = newProductRef;
                productId = newProductRef.id;
                
                const existingSkus = new Set<string>(inventory.map(p => p.sku).filter(Boolean) as string[]);
                const sku = globalSku || generateUniqueSku(inputName, existingSkus);
                if (!globalSku) globalSku = sku; // So other iterations also use it!
                
                batch.set(newProductRef, cleanObject({
                    id: productId,
                    name: inputName,
                    categoryId: globalCategoryId,
                    sku,
                    cost: entry.cost,
                    price: entry.price,
                    stock: entry.quantity,
                    supplier: entry.supplier,
                    storeId,
                    companyId: operationalCompanyId,
                    imageUrl: globalImage,
                    description: globalDesc,
                    isDisabled: false
                }));
            }

            const purchaseRef = doc(collection(db, 'purchases'));
            const purchase: Purchase = {
                id: purchaseRef.id,
                productId: productId,
                productName: inputName,
                quantity: entry.quantity,
                cost: entry.cost,
                totalCost: entry.quantity * entry.cost,
                supplier: entry.supplier,
                createdAt: new Date().toISOString(),
                storeId: storeId,
                companyId: operationalCompanyId
            };
            batch.set(purchaseRef, cleanObject(purchase));
            savedPurchases.push(purchase);

            const logRef = doc(collection(db, 'productHistory'));
            const log = {
                id: logRef.id,
                productId,
                productName: inputName,
                storeId,
                companyId: operationalCompanyId,
                changedBy: currentUser.name,
                timestamp: new Date().toISOString(),
                changeType: ProductChangeType.PURCHASE,
                stockDelta: entry.quantity,
                details: `Compra de ${entry.quantity} unidades (Antes: ${currentStock})`
            };
            batch.set(logRef, log);
        }

        await batch.commit();
        return savedPurchases;
    } catch (error: any) {
        console.error("Error al registrar compras multi-tienda:", error);
        alert(`Error al procesar la compra: ${error.message}`);
        throw error;
    }
  };

  const handleUpdatePurchase = async (updatedPurchase: Purchase, _originalQuantity: number, newProductPrice: number) => {
    if (!currentUser) return;
    if (!Number.isSafeInteger(updatedPurchase.quantity) || updatedPurchase.quantity <= 0) {
      throw new Error('La cantidad de la compra debe ser un número entero positivo.');
    }
    const purchaseRef = doc(db, 'purchases', updatedPurchase.id);
    const productRef = doc(db, 'inventory', updatedPurchase.productId);
    const logRef = doc(collection(db, 'productHistory'));

    await runTransaction(db, async transaction => {
      const existing = await transaction.get(purchaseRef);
      if (!existing.exists()) throw new Error('Compra no encontrada.');
      assertTenantData('purchases', existing.data(), { companyId: operationalCompanyId, storeIds: visibleStoreIds });
      if (existing.data().storeId !== updatedPurchase.storeId || existing.data().productId !== updatedPurchase.productId) throw new Error('No se puede cambiar la sede o el producto de una compra existente.');
      const sent = Number(existing.data().warehouseUnitsSent || 0);
      if (updatedPurchase.quantity < sent) {
        throw new Error(`No puedes reducir la compra por debajo de las ${sent} unidades ya enviadas a bodega.`);
      }
      const product = await transaction.get(productRef);
      if (!product.exists() || product.data().storeId !== updatedPurchase.storeId) throw new Error('Producto de la compra no encontrado en esta sede.');
      const qtyDiff = updatedPurchase.quantity - existing.data().quantity;
      if (qtyDiff < 0 && product.data().stock + qtyDiff < 0) {
        throw new Error('La tienda no tiene unidades suficientes para reducir esta compra. Revisa las existencias y las unidades enviadas a bodega.');
      }
      const { warehouseUnitsSent: _ignoredWarehouseSent, warehouseSentAt: _ignoredWarehouseSentAt, ...editablePurchase } = updatedPurchase;
      transaction.update(purchaseRef, editablePurchase);
      transaction.update(productRef, { stock: increment(qtyDiff), cost: updatedPurchase.cost, price: newProductPrice, supplier: updatedPurchase.supplier });
      transaction.set(logRef, {
        id: logRef.id,
        productId: updatedPurchase.productId,
        productName: updatedPurchase.productName,
        companyId: operationalCompanyId,
        storeId: updatedPurchase.storeId,
        changedBy: currentUser.name,
        timestamp: new Date().toISOString(),
        changeType: ProductChangeType.PURCHASE_EDIT,
        stockDelta: qtyDiff,
        details: `Edición de compra. Ajuste stock: ${qtyDiff > 0 ? '+' : ''}${qtyDiff}`
      });
    });
  };

  const handleDeletePurchase = async (purchaseId: string) => {
    if (!purchases.some(p => p.id === purchaseId) || !currentUser) return;
    if (!window.confirm('¿Eliminar compra? El stock se restará del inventario.')) return;
    const purchaseRef = doc(db, 'purchases', purchaseId);
    const logRef = doc(collection(db, 'productHistory'));
    try {
      await runTransaction(db, async transaction => {
        const existing = await transaction.get(purchaseRef);
        if (!existing.exists()) return;
        const purchase = existing.data() as Purchase;
        const sent = Number(purchase.warehouseUnitsSent || 0);
        if (sent > 0) {
          throw new Error(`Esta compra tiene ${sent} unidad(es) enviadas a bodega. Revierte primero el movimiento en Bodega antes de eliminar la compra.`);
        }
        const productRef = doc(db, 'inventory', purchase.productId);
        const product = await transaction.get(productRef);
        if (!product.exists() || product.data().storeId !== purchase.storeId) throw new Error('Producto de la compra no encontrado en esta sede.');
        if (product.data().stock < purchase.quantity) {
          throw new Error('La tienda no tiene unidades suficientes para eliminar esta compra. Revisa las existencias y las unidades enviadas a bodega.');
        }
        transaction.delete(purchaseRef);
        transaction.update(productRef, { stock: increment(-purchase.quantity) });
        transaction.set(logRef, {
          id: logRef.id,
          productId: purchase.productId,
          productName: purchase.productName,
          companyId: operationalCompanyId,
          storeId: purchase.storeId,
          changedBy: currentUser.name,
          timestamp: new Date().toISOString(),
          changeType: ProductChangeType.PURCHASE_DELETE,
          stockDelta: -purchase.quantity,
          details: `Compra eliminada. Se restaron ${purchase.quantity} unidades.`
        });
      });
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo eliminar la compra.');
    }
  };

  const assertCategoryAccess = async (id: string) => {
    const snapshot = await getDoc(doc(db, 'categories', id));
    if (!snapshot.exists() || !belongsToCompany({ ...snapshot.data(), id } as Category, operationalCompanyId)) {
      throw new Error('La categoría no pertenece a la empresa seleccionada.');
    }
  };
  const handleAddCategory = async (name: string) => {
    const newRef = doc(collection(db, 'categories'));
    await setDoc(newRef, { id: newRef.id, name, companyId: operationalCompanyId });
  };
  const handleUpdateCategory = async (id: string, name: string) => {
    await assertCategoryAccess(id);
    await updateDoc(doc(db, 'categories', id), { name, companyId: operationalCompanyId });
  };
  const handleDeleteCategory = async (id: string) => {
    try {
      await assertCategoryAccess(id);
      // Check persisted products, including disabled/zero-stock products and
      // stores not currently loaded in the category manager.
      const references = await getDocs(query(collection(db, 'inventory'), where('categoryId', '==', id), limit(1)));
      if (!references.empty) {
        alert('No se puede eliminar esta categoría: todavía tiene productos vinculados. Reasígnalos antes de eliminarla.');
        return;
      }
      await deleteDoc(doc(db, 'categories', id));
    } catch (error) {
      console.error('Error deleting category:', error);
      alert('No se pudo eliminar la categoría. Verifica la conexión y la empresa seleccionada.');
    }
  };
  
  const handleAddExpenseCategory = async (name: string) => {
    if (!currentStoreId) return;
    const newRef = doc(collection(db, 'expenseCategories'));
    await setDoc(newRef, { id: newRef.id, name, storeId: currentStoreId });
  };
  const handleUpdateExpenseCategory = async (id: string, name: string) => await updateDoc(doc(db, 'expenseCategories', id), { name });
  const handleDeleteExpenseCategory = async (id: string) => await deleteDoc(doc(db, 'expenseCategories', id));

  const handleAddStore = async (store: Store) => {
    const userCompanyId = operationalCompanyId;
    const storeToSave: Store = {
      ...store,
      companyId: isDeveloper ? (store.companyId || userCompanyId) : userCompanyId
    };
    if (productionIdentityEnabled) { await manageVerifiedPlatform({ action: 'createStore', companyId: storeToSave.companyId, store: cleanObject(storeToSave) }); return; }
    await setDoc(doc(db, 'stores', storeToSave.id), cleanObject(storeToSave) as any);
  };
  const handleUpdateStore = async (updatedStore: Store, changes?: Partial<Store>) => {
    if (operationContextRef.current !== contextAtRender) throw new Error('La empresa o sede cambió. Vuelve a abrir Ajustes.');
    const before = visibleStores.find(store => store.id === updatedStore.id);
    if (!before) throw new Error('La sede no pertenece a la empresa activa.');
    const patch = storeSettingsPatch(before, changes ? { ...before, ...changes, id: updatedStore.id, companyId: updatedStore.companyId } : updatedStore, operationalCompanyId);
    if ('inventoryVerificationCutoffMinutes' in patch) {
      const cutoff = patch.inventoryVerificationCutoffMinutes;
      if (!warehouseAdmin) throw new Error('Solo un administrador puede cambiar la hora límite.');
      if (cutoff !== null && (typeof cutoff !== 'number' || !Number.isInteger(cutoff) || cutoff < 0 || cutoff >= 1440)) {
        throw new Error('Ingresa una hora límite válida.');
      }
    }
    if (!Object.keys(patch).length) return;
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', updatedStore.id), cleanObject(patch));
    // Labels remain shared only within the current company, only when edited.
    if (patch.labelConfig) {
      visibleStores.forEach(store => {
        if (store.id !== updatedStore.id) batch.update(doc(db, 'stores', store.id), { labelConfig: patch.labelConfig });
      });
    }
    await batch.commit();
  };
  const handleDeleteStore = async (id: string) => { if(window.confirm('¿Eliminar tienda?')) await deleteDoc(doc(db, 'stores', id)); };

  // Handlers for Developer Center & Multi-Tenant Management
  const handleCreateCompany = async (
    companyData: Partial<Company>, 
    initialStoreName: string, 
    adminUserData?: { name: string; username: string; password: string }
  ) => {
    if (!isDeveloper) throw new Error('Solo Developer puede gestionar empresas y sus usuarios iniciales.');
    if (productionIdentityEnabled) { await manageVerifiedPlatform({ action: 'createCompany', company: { ...companyData, allowedViews: companyData.allowedViews?.length ? companyData.allowedViews : DEFAULT_CLIENT_ALLOWED_VIEWS }, initialStoreName, ...(adminUserData ? { admin: adminUserData } : {}) }); return; }
    const companyRef = doc(collection(db, 'companies'));
    const companyId = companyRef.id;

    const newCompany: Company = {
      id: companyId,
      name: companyData.name || 'Nueva Empresa',
      nit: companyData.nit || '',
      phone: companyData.phone || '',
      email: companyData.email || '',
      address: companyData.address || '',
      maxStores: Math.max(1, Number(companyData.maxStores) || 2),
      maxAdmins: Math.max(1, Number(companyData.maxAdmins) || 1),
      maxSellers: Math.max(0, Number(companyData.maxSellers) || 0),
      status: 'active',
      createdAt: new Date().toISOString(),
      allowedViews: companyData.allowedViews && companyData.allowedViews.length > 0 
        ? companyData.allowedViews 
        : DEFAULT_CLIENT_ALLOWED_VIEWS
    };

    const initialWrites: { ref: DocumentReference; data: any }[] = [{ ref: companyRef, data: cleanObject(newCompany) }];

    // Create initial Store for this company
    const storeRef = doc(collection(db, 'stores'));
    const initialStore: Store = {
      id: storeRef.id,
      name: initialStoreName || 'Sede Principal',
      companyId: companyId,
      logo: null,
      contactInfo: companyData.phone || '',
      footerText: '¡Gracias por su compra!',
      whatsappFooterText: 'Gracias por preferirnos.',
      addiLink: '',
      sistecreditoLink: '',
      accentColor: '#4f46e5',
      accentColorHover: '#4338ca',
      nextInvoiceNumber: 1,
      initialBalances: { cash: 0, qr: 0 }
    };
    initialWrites.push({ ref: storeRef, data: cleanObject(initialStore) });
    let initialAdmin: { ref: DocumentReference; data: Seller } | undefined;

    // Create initial Admin user if provided
    if (adminUserData) {
      const adminRole = roles.find(r => r.name === 'Administrator' && (r.companyId || DEFAULT_COMPANY_ID) === DEFAULT_COMPANY_ID);
      if (!adminRole) throw new Error('No existe el rol Administrator.');
      const roleRef = doc(db, 'roles', `${companyId}__role__${adminRole.id}`);
      initialWrites.push({ ref: roleRef, data: { ...adminRole, id: roleRef.id, companyId } });
      const sellerRef = doc(collection(db, 'sellers'));
      const newAdmin: Seller = {
        id: sellerRef.id,
        name: adminUserData.name || 'Administrador',
        username: adminUserData.username,
        password: adminUserData.password,
        roleId: roleRef.id,
        storeId: storeRef.id,
        companyId: companyId,
        isDisabled: false
      };
      initialAdmin = { ref: sellerRef, data: cleanObject(newAdmin) as Seller };
    }

    if (initialAdmin) {
      await commitUniqueLegacyUser(db, { ...initialAdmin, action: 'create' }, transaction => {
        initialWrites.forEach(write => transaction.set(write.ref, write.data));
      });
    } else {
      const batch = nativeWriteBatch(db);
      initialWrites.forEach(write => batch.set(write.ref, write.data));
      await batch.commit();
    }
  };

  const handleUpdateCompany = async (company: Company) => {
    if (!isDeveloper) throw new Error('Solo Developer puede gestionar empresas y sus usuarios iniciales.');
    await nativeUpdateDoc(doc(db, 'companies', company.id), cleanObject(company) as any);
  };

  const handleDeleteCompany = async (companyId: string) => {
    if (!isDeveloper) throw new Error('Solo Developer puede gestionar empresas y sus usuarios iniciales.');
    if (companyId === DEFAULT_COMPANY_ID) {
      alert('No se puede eliminar la empresa principal.');
      return;
    }
    await nativeDeleteDoc(doc(db, 'companies', companyId));
  };

  const handleCreateStoreForCompany = async (companyId: string, storeData: Partial<Store>) => {
    if (!isDeveloper) throw new Error('Solo Developer puede gestionar empresas y sus usuarios iniciales.');
    if (productionIdentityEnabled) { await manageVerifiedPlatform({ action: 'createStore', companyId, store: cleanObject({ ...storeData, name: storeData.name || 'Nueva Sede' }) }); return; }
    const storeRef = doc(collection(db, 'stores'));
    const newStore: Store = {
      id: storeRef.id,
      name: storeData.name || 'Nueva Sede',
      companyId: companyId,
      logo: storeData.logo || null,
      contactInfo: storeData.contactInfo || '',
      footerText: storeData.footerText || '¡Gracias por su compra!',
      whatsappFooterText: storeData.whatsappFooterText || 'Gracias por preferirnos.',
      addiLink: storeData.addiLink || '',
      sistecreditoLink: storeData.sistecreditoLink || '',
      accentColor: storeData.accentColor || '#ff007f',
      accentColorHover: storeData.accentColorHover || '#d9006c',
      nextInvoiceNumber: storeData.nextInvoiceNumber || 1,
      initialBalances: storeData.initialBalances || { cash: 0, qr: 0 }
    };
    await nativeSetDoc(storeRef, cleanObject(newStore));
  };

  const assertUserLimit = (companyId: string, roleId: string, excludedUserId?: string) => {
    const role = roles.find(r => r.id === roleId);
    const userType = getRoleUserType(role);
    if (isPlatformRole(role)) throw new Error('Developer solo se asigna desde Developer Center por Carlos.');

    const company = companies.find(c => c.id === companyId);
    if (!company) throw new Error('No se encontró la empresa del usuario.');

    const companyUsers = sellers.filter(s => {
      if (s.id === excludedUserId) return false;
      const sellerCompanyId = s.companyId || stores.find(store => store.id === s.storeId)?.companyId || DEFAULT_COMPANY_ID;
      return s.id !== PLATFORM_OWNER_USER_ID && s.platformRole !== 'developer' && sellerCompanyId === companyId && getRoleUserType(roles.find(r => r.id === s.roleId)) === userType;
    });
    const configuredLimit = userType === 'admin' ? company.maxAdmins : company.maxSellers;
    const effectiveLimit = configuredLimit === undefined ? companyUsers.length : configuredLimit;
    const label = userType === 'admin' ? 'administradores' : 'vendedores';

    if (companyUsers.length >= effectiveLimit) {
      throw new Error(`La empresa alcanzó el límite de ${label} (${effectiveLimit}). El desarrollador debe ampliar la licencia.`);
    }
  };

  const handleCreateAdminUser = async (
    companyId: string,
    storeId: string,
    adminData: { name: string; username: string; password: string }
  ) => {
    if (!isDeveloper) throw new Error('Solo Developer puede gestionar empresas y sus usuarios iniciales.');
    if (verifiedIdentityEnabled) {
      const company = companies.find(company => company.id === companyId);
      if (!company) throw new Error('No se encontró la empresa del usuario.');
      const snapshot = await getDoc(doc(db, 'stores', storeId));
      if (!snapshot.exists()) throw new Error('No se encontró la sede del usuario.');
      await createVerifiedCompanyAdmin(company, { ...snapshot.data(), id: storeId } as Store, roles, adminData, manageVerifiedRole, manageVerifiedUser);
      return;
    }
    const adminRole = roles.find(r => r.name === 'Administrator' && (r.companyId || DEFAULT_COMPANY_ID) === DEFAULT_COMPANY_ID);
    if (!adminRole) throw new Error('No existe el rol Administrator.');
    assertUserLimit(companyId, adminRole.id);
    const store = await getDoc(doc(db, 'stores', storeId));
    if (!store.exists() || (store.data().companyId || DEFAULT_COMPANY_ID) !== companyId) throw new Error('La sede pertenece a otra empresa.');
    const isolatedRoleId = await ensureCompanyRole(db, adminRole.id, companyId);
    const sellerRef = doc(collection(db, 'sellers'));
    const newAdmin: Seller = {
      id: sellerRef.id,
      name: adminData.name,
      username: adminData.username,
      password: adminData.password,
      roleId: isolatedRoleId,
      storeId: storeId,
      companyId: companyId,
      isDisabled: false
    };
    await commitUniqueLegacyUser(db, { ref: sellerRef, action: 'create', data: cleanObject(newAdmin) });
  };
  const assertCanManageUser = async (id: string) => {
    if (isOwner) return;
    if (id === PLATFORM_OWNER_USER_ID) throw new Error('Solo Carlos puede modificar su cuenta de propietario.');
    const grant = await getDoc(nativeDoc(db, 'platformDevelopers', id));
    if (grant.exists() && grant.data().active) throw new Error('Solo Carlos puede modificar una cuenta de plataforma.');
  };
  const handleSetPlatformDeveloper = async (userId: string, active: boolean) => {
    if (productionIdentityEnabled) { assertPlatformOwnerAction(currentUser, currentView); await manageVerifiedPlatform({ action: 'setDeveloper', userId, active }); return; }
    await setPlatformDeveloper(db, currentUser, currentView, userId, active);
  };
  const handleCreatePlatformDeveloper = async (data: { name: string; username: string; password: string; storeId: string }) => {
    assertPlatformOwnerAction(currentUser, currentView);
    if (!data.name.trim() || !data.username.trim() || !data.password.trim()) throw new Error('Completa nombre, usuario y contraseña.');
    if (productionIdentityEnabled) { await manageVerifiedPlatform({ action: 'createDeveloper', ...data }); return; }
    const store = await getDoc(nativeDoc(db, 'stores', data.storeId));
    if (!store.exists()) throw new Error('Selecciona una sede existente para el usuario.');
    const companyId = store.data().companyId || DEFAULT_COMPANY_ID;
    const adminRole = roles.find(role => role.name === 'Administrator' && (role.companyId || DEFAULT_COMPANY_ID) === DEFAULT_COMPANY_ID);
    if (!adminRole) throw new Error('No se encontró el rol base de la empresa.');
    const roleId = await ensureCompanyRole(db, adminRole.id, companyId);
    const ref = nativeDoc(collection(db, 'sellers'));
    await commitUniqueLegacyUser(db, { ref, action: 'create', data: { id: ref.id, name: data.name.trim(), username: data.username.trim(), password: data.password.trim(), storeId: data.storeId, companyId, roleId, platformRole: 'developer', isDisabled: false } }, transaction => {
      transaction.set(nativeDoc(db, 'platformDevelopers', ref.id), { userId: ref.id, role: 'developer', active: true, grantedBy: PLATFORM_OWNER_USER_ID, grantedAt: new Date().toISOString() });
    });
  };
  const handleAddSeller = async (name: string, password: string, roleId: string, storeId: string, username?: string) => {
    if (verifiedIdentityEnabled) { await manageVerifiedUser({ action: 'create', name, password, roleId, storeId, username, companyId: operationalCompanyId }); return; }
    const userCompanyId = operationalCompanyId;
    if (!visibleStoreIds.has(storeId)) throw new Error('No se puede crear un usuario en una tienda de otra empresa.');
    const assignedRole = roles.find(role => role.id === roleId);
    assertCompanyRole(assignedRole);
    assertTenantData('roles', assignedRole, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
    assertUserLimit(userCompanyId, roleId);
    const newRef = doc(collection(db, 'sellers'));
    const newSellerData: any = {
      id: newRef.id,
      name,
      password,
      roleId,
      storeId,
      companyId: userCompanyId,
      isDisabled: false
    };
    if (username) newSellerData.username = username;
    await commitUniqueLegacyUser(db, {
      ref: nativeDoc(db, 'sellers', newRef.id), action: 'create', data: cleanObject(newSellerData),
      validate: (_before, next) => assertTenantData('sellers', next, { companyId: userCompanyId, storeIds: visibleStoreIds })
    });
  };
  const handleUpdateSeller = async (id: string, name: string, password: string, roleId: string, storeId: string, username?: string) => {
    if (verifiedIdentityEnabled) { await manageVerifiedUser({ action: 'update', id, name, password, roleId, storeId, username }); return; }
    await assertCanManageUser(id);
    const assignedRole = roles.find(role => role.id === roleId);
    assertCompanyRole(assignedRole);
    assertTenantData('roles', assignedRole, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
    const targetSeller = sellers.find(s => s.id === id);
    const userCompanyId = operationalCompanyId;
    if (!visibleStoreIds.has(storeId)) throw new Error('La sede pertenece a otra empresa.');
    assertTenantData('sellers', targetSeller, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
    if (!targetSeller) throw new Error('No se encontró el usuario.');
    const oldType = getRoleUserType(roles.find(r => r.id === targetSeller.roleId));
    const newType = getRoleUserType(roles.find(r => r.id === roleId));
    if (oldType !== newType) assertUserLimit(userCompanyId, roleId, id);
    const data: any = { name, roleId, storeId, companyId: userCompanyId };
    if (password) data.password = password;
    if (username !== undefined) data.username = username;
    await commitUniqueLegacyUser(db, {
      ref: nativeDoc(db, 'sellers', id), action: 'update', data: cleanObject(data),
      validate: (before, next) => {
        assertTenantData('sellers', before, { companyId: userCompanyId, storeIds: visibleStoreIds });
        assertTenantData('sellers', next, { companyId: userCompanyId, storeIds: visibleStoreIds });
      }
    });
  };
  const handleDeleteSeller = async (id: string) => { if (verifiedIdentityEnabled) { if(window.confirm('¿Eliminar vendedor?')) await manageVerifiedUser({ action: 'delete', id }); return; } await assertCanManageUser(id); if (id === PLATFORM_OWNER_USER_ID) throw new Error('No puedes eliminar al propietario Carlos.'); if(window.confirm('¿Eliminar vendedor?')) await commitUniqueLegacyUser(db, { ref: nativeDoc(db, 'sellers', id), action: 'delete', validate: before => assertTenantData('sellers', before, { companyId: operationalCompanyId, storeIds: visibleStoreIds }) }); };
  const handleToggleSellerStatus = async (id: string) => { if (verifiedIdentityEnabled) { await manageVerifiedUser({ action: 'toggle', id }); return; } await assertCanManageUser(id); if (id === PLATFORM_OWNER_USER_ID) throw new Error('No puedes desactivar al propietario Carlos.'); const seller = sellers.find(s => s.id === id); if (seller) await updateDoc(doc(db, 'sellers', id), { isDisabled: !seller.isDisabled }); };
  const handleAddRole = async (name: string, userType: 'admin' | 'seller' | 'developer' = 'seller') => { if (verifiedIdentityEnabled) { await manageVerifiedRole({ action: 'create', name, userType, permissions: [], companyId: operationalCompanyId }); return; } assertCompanyRole({ id: '', name, permissions: [], userType }); const newRef = doc(collection(db, 'roles')); await setDoc(newRef, { id: newRef.id, name, permissions: [], userType, companyId: operationalCompanyId }); };
  const handleUpdateRole = async (updatedRole: Role) => {
    if (verifiedIdentityEnabled) { await manageVerifiedRole({ action: 'update', id: updatedRole.id, name: updatedRole.name, userType: getRoleUserType(updatedRole), permissions: updatedRole.permissions }); return; }
    const original = roles.find(role => role.id === updatedRole.id);
    assertTenantData('roles', original, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
    assertTenantData('roles', updatedRole, { companyId: operationalCompanyId, storeIds: visibleStoreIds });
    const hasSharedLegacyUsers = sellers.some(seller => seller.roleId === updatedRole.id && (seller.companyId || stores.find(store => store.id === seller.storeId)?.companyId || DEFAULT_COMPANY_ID) !== operationalCompanyId);
    if (hasSharedLegacyUsers && !isOwner) throw new Error('Carlos debe separar los roles históricos antes de editar este rol compartido.');
    const resolvedType = getRoleUserType(updatedRole);
    assertCompanyRole(updatedRole);
    if (isPlatformRole(roles.find(role => role.id === updatedRole.id))) throw new Error('Este rol de plataforma no se modifica desde roles de empresa.');
    await Promise.all(sellers.filter(seller => seller.roleId === updatedRole.id && (seller.companyId || stores.find(store => store.id === seller.storeId)?.companyId || DEFAULT_COMPANY_ID) !== operationalCompanyId).map(isolateSellerRole));
    await setDoc(doc(db, 'roles', updatedRole.id), cleanObject({ ...updatedRole, userType: resolvedType }));
  };
  
  const handleSavePayroll = async (payrollData: any) => {
      if (!canLoadStore || !currentStoreId || !currentUser || payrollData.storeId !== currentStoreId || payrollData.companyId !== operationalCompanyId) throw new Error('El cálculo no corresponde a la empresa y sede activas.');
      if (!isAdmin && !isDeveloper && !userPermissions.includes(View.PAYROLL)) throw new Error('No tienes permiso para registrar nómina.');
      const totalToPay = Number(payrollData.totalToPay);
      if (!Number.isFinite(totalToPay) || totalToPay < 0) {
        throw new Error('El total a pagar no puede ser negativo. Revisa las deducciones.');
      }
      const slug = (value: string) => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 16) || 'na';
      const shortHash = (input: string) => {
        let hash = 0x811c9dc5;
        for (let i = 0; i < input.length; i++) {
          hash ^= input.charCodeAt(i);
          hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        return hash.toString(16).padStart(8, '0');
      };
      const sellerKey = String(payrollData.sellerId || payrollData.sellerName || '').trim().toLowerCase();
      const rawKey = `${operationalCompanyId}|${currentStoreId}|${sellerKey}|${payrollData.startDate}|${payrollData.endDate}|${payrollData.paymentType}`;
      const deterministicId = (payrollData.startDate && payrollData.endDate && payrollData.paymentType)
        ? `payroll_${slug(operationalCompanyId)}_${slug(currentStoreId)}_${slug(sellerKey)}_${slug(payrollData.startDate)}_${slug(payrollData.endDate)}_${slug(payrollData.paymentType)}_${shortHash(rawKey)}`.slice(0, 128)
        : null;
      const payrollRef = deterministicId ? doc(db, 'payrollHistory', deterministicId) : doc(collection(db, 'payrollHistory'));
      const paidAt = payrollData.paidAt || new Date().toISOString();
      await runTransaction(db, async transaction => {
        if (deterministicId) {
          const existingSnap = await transaction.get(payrollRef);
          if (existingSnap.exists()) {
            throw new Error('Ya existe un pago registrado para esta persona, tipo y período. Si necesitas corregirlo, un administrador debe eliminar primero el pago anterior del historial.');
          }
        }
        transaction.set(payrollRef, cleanObject({ ...payrollData, totalToPay, id: payrollRef.id, paidAt, paidBy: currentUser.name, storeId: currentStoreId, companyId: operationalCompanyId }));
      });
  };

  const handleDeletePayroll = async (payrollId: string) => {
      if (!canLoadStore || !currentStoreId || !currentUser) throw new Error('Selecciona una sede autorizada.');
      const ref = doc(db, 'payrollHistory', payrollId);
      const snapshot = await getDoc(ref);
      const data = snapshot.data();
      if (!data || data.storeId !== currentStoreId || (data.companyId && data.companyId !== operationalCompanyId)) throw new Error('El pago pertenece a otra empresa o sede.');
      await deleteDoc(ref);
  };
  
  const handleBulkAddCustomers = async (newCustomers: any[]) => {
      if (!currentStoreId || operationContextRef.current !== contextAtRender || !visibleStoreIds.has(currentStoreId)) throw new Error('Selecciona una sede de la empresa activa.');
      const batch = writeBatch(db);
      newCustomers.forEach(c => {
          const newRef = doc(collection(db, 'customers'));
          batch.set(newRef, cleanObject({ ...c, id: newRef.id, storeId: currentStoreId, companyId: operationalCompanyId, createdAt: new Date().toISOString() }));
      });
      await batch.commit();
  };
  const handleUpdateCustomer = async (id: string, name: string, phone: string) => {
    if (!currentStoreId || operationContextRef.current !== contextAtRender) throw new Error('La sede cambió. Vuelve a abrir el cliente.');
    await createTenantWriter(db, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId]) }).updateDoc(doc(db, 'customers', id), { name, phone });
  };

  const handleAddExpense = async (expenseData: Omit<Expense, 'id'>) => {
      if (!currentStoreId || !currentUser) return;
      const newRef = doc(collection(db, 'financialRecords'));
      // Mapeamos Expense a FinancialRecord
      const financialRecord: FinancialRecord = {
        id: newRef.id,
        date: expenseData.date === 'TEMPLATE' ? new Date().toISOString() : expenseData.date,
        storeId: currentStoreId,
        companyId: operationalCompanyId,
        accountType: 'cash', // Por defecto a caja si se crea desde contabilidad, o podrías pedirlo
        amount: -Math.abs(expenseData.amount),
        type: 'expense',
        description: expenseData.description,
        subCategory: expenseData.category,
        registeredBy: currentUser.name,
        isConfirmed: true,
        affectsCashBalance: true
      };
      
      // Si es una plantilla, seguimos guardándola en 'expenses' para persistencia de plantillas
      if (expenseData.isRecurring) {
        const templateRef = doc(collection(db, 'expenses'));
        await setDoc(templateRef, { ...expenseData, id: templateRef.id, storeId: currentStoreId, companyId: operationalCompanyId });
      } else {
        const batch = writeBatch(db);
        batch.set(newRef, cleanObject(financialRecord));

        // Log history
        const historyRef = doc(collection(db, 'financialRecordsHistory'));
        batch.set(historyRef, {
            id: historyRef.id,
            recordId: newRef.id,
            action: 'create',
            timestamp: new Date().toISOString(),
            changedBy: currentUser?.name || 'Sistema',
            newState: financialRecord,
            storeId: currentStoreId,
            companyId: operationalCompanyId,
            accountType: 'cash'
        });
        await batch.commit();
      }
  };

  const handleUpdateExpense = async (expense: Expense) => {
    if (expense.isRecurring) {
      await updateDoc(doc(db, 'expenses', expense.id), { ...expense });
      return;
    }
    await runTransaction(db, async transaction => {
      const recordRef = doc(db, 'financialRecords', expense.id);
      const snapshot = await transaction.get(recordRef);
      if (!snapshot.exists()) throw new Error('No se encontró el gasto.');
      const previousState = snapshot.data() as FinancialRecord;
      const updateData = { description: expense.description, amount: -Math.abs(expense.amount), subCategory: expense.category, date: expense.date };
      transaction.update(recordRef, updateData);
      const historyRef = doc(collection(db, 'financialRecordsHistory'));
      transaction.set(historyRef, { id: historyRef.id, recordId: expense.id, action: 'update', timestamp: new Date().toISOString(), changedBy: currentUser?.name || 'Sistema', previousState, newState: { ...previousState, ...updateData }, storeId: previousState.storeId, accountType: previousState.accountType || 'cash' });
    });
  };

  const handleDeleteExpense = async (id: string) => {
    if (!window.confirm('¿Eliminar este registro de gasto?')) return;
    await runTransaction(db, async transaction => {
      const expenseRef = doc(db, 'expenses', id);
      const expense = await transaction.get(expenseRef);
      if (expense.exists()) { transaction.delete(expenseRef); return; }
      const financialRef = doc(db, 'financialRecords', id);
      const snapshot = await transaction.get(financialRef);
      if (!snapshot.exists()) return;
      const previousState = snapshot.data() as FinancialRecord;
      const historyRef = doc(collection(db, 'financialRecordsHistory'));
      transaction.set(historyRef, { id: historyRef.id, recordId: id, action: 'delete', timestamp: new Date().toISOString(), changedBy: currentUser?.name || 'Sistema', previousState, storeId: previousState.storeId, accountType: previousState.accountType || 'cash' });
      transaction.delete(financialRef);
    });
  };

  const handleToggleFinancialRecordAccounting = async (id: string, exclude: boolean) => {
    const recordRef = doc(db, 'financialRecords', id);
    await updateDoc(recordRef, { excludeFromAccounting: exclude });
  };

  const handleUpdateAccountingChat = async (messages: any[]) => {
    if (!currentStoreId || operationContextRef.current !== contextAtRender) return;
    const chatRef = doc(db, 'accountingChatHistory', currentStoreId);
    await setDoc(chatRef, { messages, lastUpdated: new Date().toISOString(), storeId: currentStoreId, companyId: operationalCompanyId });
  };

  const handleAddLoan = async (loanData: Omit<Loan, 'id' | 'storeId' | 'createdAt'>) => {
    if (!currentStoreId) return;
    const ref = doc(collection(db, 'loans'));
    const finalLoan: Loan = {
      ...loanData,
      id: ref.id,
      storeId: currentStoreId,
      companyId: operationalCompanyId,
      createdAt: new Date().toISOString()
    };
    await setDoc(ref, cleanObject(finalLoan));
  };

  const handleUpdateLoan = async (loan: Loan) => {
    await updateDoc(doc(db, 'loans', loan.id), { ...cleanObject(loan) });
  };

  const handleDeleteLoan = async (id: string) => {
    if (!window.confirm('¿Deseas eliminar este préstamo?')) return;
    await deleteDoc(doc(db, 'loans', id));
  };

  const handleLogin = async (identifier: string, passwordAttempt: string) => {
    const loginTiming = beginDiagnosticPhase('Inicio de sesión: verificar acceso');
    let loginSucceeded = false;
    try {
    if (verifiedIdentityEnabled) {
      try {
        const result = await loginVerified(identifier, passwordAttempt);
        setStores([result.store]); setRoles([result.role]); setCompanies([result.company]); setSellers([result.user]);
        loginSucceeded = true;
        setCurrentUser(result.user); setActiveCompanyId(result.user.companyId!);
        localStorage.setItem('activeCompanyId', result.user.companyId!);
        selectStore(result.user.storeId);
        setCurrentView(getRoleUserType(result.role) === 'seller' ? View.POS : View.DASHBOARD);
        nativeAddDoc(collection(db, 'loginHistory'), { sellerId: result.user.id, sellerName: result.user.name, storeId: result.user.storeId, companyId: result.user.companyId, date: new Date().toISOString() }).catch(() => console.warn('No se pudo registrar el historial de ingreso.'));
      } catch (error: any) {
        alert(error?.code === 'functions/resource-exhausted' ? 'Demasiados intentos. Espera unos minutos.' : error?.code === 'functions/unauthenticated' ? 'Usuario o contraseña incorrecta.' : 'No se pudo verificar el acceso. Intenta nuevamente.');
      }
      return;
    }
    const cleanId = (identifier || '').trim().toLowerCase();
    const cleanPass = (passwordAttempt || '').trim();
    // Fetch seller records only after the user submits credentials, not at startup.
    // Preserve legacy case-insensitive username/name matching until secure auth migration.
    let loginSellers: Seller[];
    try {
      const snapshot = await getDocs(collection(db, 'sellers'));
      loginSellers = snapshot.docs.map(document => ({ ...document.data(), id: document.id } as Seller));
    } catch (error) {
      console.error('Could not load login identities:', error);
      alert('No se pudieron verificar los usuarios. Intenta nuevamente.');
      return;
    }
    const matches = loginSellers.filter(s =>
      s && (
        (s.username && s.username.trim().toLowerCase() === cleanId) ||
        (s.name && s.name.trim().toLowerCase() === cleanId)
      )
    );
    const seller = matches.find(s => (s.password || '').trim() === cleanPass);

    if (seller) {
      if (seller.isDisabled) {
        alert('Este usuario se encuentra desactivado. Contacta al administrador.');
        return;
      }

      let sellerStore = stores.find(s => s.id === seller.storeId);
      if (!sellerStore && seller.storeId) {
        try {
          const storeSnapshot = await getDoc(doc(db, 'stores', seller.storeId));
          if (storeSnapshot.exists()) sellerStore = { ...storeSnapshot.data(), id: storeSnapshot.id } as Store;
        } catch (error) {
          console.error('Could not load seller store:', error);
        }
      }
      const resolvedCompanyId = seller.companyId || sellerStore?.companyId || DEFAULT_COMPANY_ID;

      if (!sellerStore || (sellerStore.companyId || DEFAULT_COMPANY_ID) !== resolvedCompanyId) { alert('La empresa del usuario no coincide con su sede. Contacta al administrador.'); return; }
      // Compatibility bridge: legacy users continue to work, but every successful
      // login now repairs/persists the tenant identity needed for the secure-auth migration.
      if (!seller.companyId || seller.companyId !== resolvedCompanyId) {
        try {
          await nativeUpdateDoc(doc(db, 'sellers', seller.id), { companyId: resolvedCompanyId });
        } catch (error) {
          console.error('Could not persist seller companyId:', error);
        }
      }

      const sessionUser: Seller = { ...seller, companyId: resolvedCompanyId };
      loginSucceeded = true;
      setCurrentUser(sessionUser);
      setActiveCompanyId(resolvedCompanyId);
      localStorage.setItem('activeCompanyId', resolvedCompanyId);
      selectStore(seller.storeId);

      // Roles are not subscribed before login; fetch only this seller's role.
      let sellerRole = roles.find(role => role.id === seller.roleId);
      if (!sellerRole && seller.roleId) {
        try {
          const roleSnapshot = await getDoc(doc(db, 'roles', seller.roleId));
          if (roleSnapshot.exists()) sellerRole = { ...roleSnapshot.data(), id: roleSnapshot.id } as Role;
        } catch (error) {
          console.error('Could not fetch login role:', error);
        }
      }
      if (sellerRole && (sellerRole.name || '').toLowerCase() === 'vendedor') setCurrentView(View.POS);
      else setCurrentView(View.DASHBOARD);

      const newLoginRecord: Omit<LoginRecord, 'id'> = {
        sellerId: seller.id,
        sellerName: seller.name,
        date: new Date().toISOString(),
        storeId: seller.storeId,
        companyId: resolvedCompanyId
      };
      await nativeAddDoc(collection(db, 'loginHistory'), newLoginRecord);
    } else {
      alert('Usuario o contraseña incorrecta.');
    }
    } finally { finishDiagnosticPhase(loginTiming, !loginSucceeded); }
  };
  
  const handleLogout = () => { if (verifiedIdentityEnabled) logoutVerified(currentUser?.id).catch(() => console.warn('No se pudo cerrar la sesión.')).finally(() => window.location.reload()); setRoles([]); setStores([]); setSellers([]); setCompanies([]); currentStoreIdRef.current = null; inventoryByStoreRef.current.clear(); setCurrentUser(null); setCurrentStoreId(null); localStorage.removeItem('currentStoreId'); localStorage.removeItem('activeCompanyId'); setIsGlobalMode(false); setActiveCart([]); setInventory([]); setHasShownBriefing(false); };

  useEffect(() => {
    if (!verifiedIdentityEnabled || !currentUser) return;
    return watchVerifiedIdentity(currentUser, handleLogout);
  }, [currentUser?.id, currentUser?.authVersion]);

  if (!currentUser) return <><div className="min-h-screen w-full flex items-center justify-center p-4"><LoginView onLogin={handleLogin} isAppReady={isAppReady} /></div>{measurementVisible && <Suspense fallback={null}><ReadDiagnosticsPanel available={true} loginMode={true} /></Suspense>}</>;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 transition-colors duration-300">
      <Header currentView={currentView} setCurrentView={setCurrentView} theme={theme} toggleTheme={toggleTheme} currentUser={currentUser} currentStore={currentStore} currentCompany={currentCompany} userPermissions={userPermissions} onLogout={handleLogout} onOpenWarehouseSettings={canConfigureWarehouse ? () => setWarehouseView({ mode: 'settings' }) : undefined} stores={visibleStores} onSwitchStore={handleSwitchStore} roles={visibleRoles} isGlobalMode={isGlobalMode} onToggleGlobalMode={() => setIsGlobalMode(!isGlobalMode)} incidents={dataContextReady ? dashboardIncidents : []} onOpenBriefing={() => setIsBriefingModalOpen(true)} isDeveloper={isDeveloper} />
      <ViewFiltersProvider key={`filters:${dataScope}`}>
      <main key={`${dataScope}:${currentStoreId}:${currentView}`} className="w-full max-w-[1920px] mx-auto px-2 sm:px-4 lg:px-5 py-3 sm:py-4 pb-20 lg:pb-8 lg:pl-[calc(var(--vestika-sidebar-width,15rem)+1.25rem)] transition-[padding-left] duration-300 overflow-x-hidden">
        {!canAccessCurrentView && <div role="status" className="p-6 text-center">Esperando los permisos de acceso. Si continúa, consulta al administrador.</div>}
        {canAccessCurrentView && dataContextReady && <AppErrorBoundary key={`${dataScope}:${currentStoreId}:${currentView}`}>

        <Suspense fallback={<VestikaLoader />} >
        {(monthlyDashboard || dashboardSummaryPending) && dashboardSalesStatus.error && <div role="alert" className="mb-3 text-sm font-semibold text-accent">{dashboardSalesStatus.error}</div>}
        {summaryOnly && <BusinessOverview key={dashboardKey} companyId={operationalCompanyId} store={currentStore} stores={visibleStores} scope={dataScope} onOpenDetails={openDashboardDetails} onOpenVerification={openInventoryVerification} onSummaryUnavailable={() => openDashboardDetails('summary-unavailable')} />}
        {dailySummaryEnabled && currentView === View.DASHBOARD && !summaryOnly && <div className="mb-4 rounded-xl bg-white dark:bg-slate-800 p-3 flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{dashboardDetail?.section === 'summary-unavailable' ? 'El resumen aún no está verificado; se muestran los datos completos de la sede.' : 'Historial y herramientas de la sede'}</span><button type="button" className="text-accent font-bold" onClick={() => setDashboardDetail(null)}>Volver al resumen</button></div>}
        {currentView === View.DASHBOARD && !summaryOnly && <DashboardView activityLoading={activityLoading || activityMode && dashboardSalesStatus.loading} activityMonths={activityMode ? Object.keys(dashboardBusinessSummary.meta?.dashboardActivityMonths || {}) : undefined} onResolveLayaway={activityMode ? async id => { const snapshot = await getDoc(doc(db, 'layaways', id)); if (!snapshot.exists()) throw new Error('No se encontró el apartado.'); const row = { ...snapshot.data(), id: snapshot.id } as Layaway; assertTenantData('layaways', row, { companyId: operationalCompanyId, storeIds: new Set([currentStoreId!]) }); return row; } : undefined} inventorySummary={summaryInventoryMode ? { value: inventorySummaryReady ? dashboardBusinessSummary.meta!.inventoryValue : null } : undefined} onInventoryRequest={summaryInventoryMode ? onDashboardInventoryRequest : undefined} inventoryStatus={summaryInventoryMode ? dashboardInventory : undefined} monthlySummary={(monthlyDashboardChartEnabled || monthlyDashboardSalesEnabled) && (!paymentIndexRequired || dashboardSummaryPending || dashboardBusinessSummary.ready && !dashboardBusinessSummary.error && dashboardBusinessSummary.meta?.paymentIndexVersion === 1) ? dashboardBusinessSummary : undefined} onSummaryRangeChange={monthlyDashboardChartEnabled || monthlyDashboardSalesEnabled ? onDashboardSummaryRange : undefined} onSalesRangesChange={monthlyDashboardSalesEnabled ? onDashboardSalesRanges : undefined} initialSection={dashboardDetail?.key === dashboardKey ? dashboardDetail.section : undefined} key={`${dataScope}:${currentStoreId}`} companyId={operationalCompanyId} stores={visibleStores} allLayaways={allLayaways.filter(l => visibleStoreIds.has(l.storeId))} allIncidents={(activityMode ? dashboardIncidents : scopedStoreLoadingEnabled ? incidents : allIncidents).filter(i => visibleStoreIds.has(i.storeId))} currentUser={currentUser} roles={visibleRoles} onSwitchStore={handleSwitchStore} onNavigate={setCurrentView} onOpenReports={() => setIsReportsModalOpen(true)} sales={sales} layaways={dashboardLayaways} expenses={expenses} inventory={summaryInventoryMode ? dashboardInventory.rows : inventory} categories={categories} sellers={visibleSellers} dailyNotes={dailyNotes} currentStore={currentStore} onUpdateSale={handleUpdateSale} onUpdateLayaway={handleUpdateLayaway} onDeleteSale={handleDeleteSale} onReprintSale={handleReprintSale} onOpenVerification={openInventoryVerification} purchases={purchases} allSales={allSales.filter(s => visibleStoreIds.has(s.storeId))} allInventory={globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId))} />}
        {currentView === View.POS && <PosView warehouseDialogOpen={!!warehouseView} onMoveWarehouse={warehouseAvailable && !recordReadOnly ? (product, direction) => setWarehouseView({ mode: 'move', productId: product.id, direction }) : undefined} inventory={isGlobalMode ? globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId)) : inventory} categories={categories} sellers={visibleSellers} stores={visibleStores} sales={sales} purchases={purchases} layaways={layaways} allCustomers={suggestedCustomers} activeCart={activeCart} heldCarts={heldCarts} onAddToCart={handleAddToCart} onUpdateCartQuantity={handleUpdateCartQuantity} onUpdateCartItemPrice={handleUpdateCartItemPrice} onRemoveFromCart={handleRemoveFromCart} onClearCart={handleClearCart} onProcessSale={handleProcessSale} onHoldSale={handleHoldSale} onResumeSale={handleResumeSale} onCreateLayaway={handleCreateLayaway} onSaveStockTake={handleSaveStockTake} dailyNotes={dailyNotes} onAddDailyNote={handleAddDailyNote} onNavigate={setCurrentView} canAccessTagScanning={isDeveloper || userPermissions.includes(View.TAG_SCANNING)} currentStore={currentStore} incidents={incidents} onCreateIncident={handleCreateIncident} currentUser={currentUser} roles={visibleRoles} nextInvoiceNumber={currentStore?.nextInvoiceNumber || 1} onUpdateProduct={handleUpdateProduct} verifiedProducts={verifiedProducts} onToggleProductVerification={handleToggleProductVerification} onClearVerifications={handleClearVerifications} onSaveDetailedDraft={handleSaveDetailedDraft} onApplyDetailedVerification={handleApplyDetailedVerification} onUpdateStoreSettings={handleUpdateStore} onOpenVerification={openInventoryVerification} giftVouchers={giftVouchers} onCreateGiftVoucher={handleCreateGiftVoucher} onUpdateGiftVoucher={handleUpdateGiftVoucher} onRegenerateAllSkus={handleRegenerateAllSkus} ceoNotes={ceoNotes} onAddCeoNote={handleSaveCeoNote} />}
        {currentView === View.INVENTORY && <InventoryView key={`${dataScope}:${currentStoreId}`} companyId={operationalCompanyId} inventory={inventory} allInventory={isGlobalMode ? globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId)) : inventory} sales={sales} purchases={purchases} layaways={layaways} categories={categories} stores={visibleStores} currentStoreId={currentStoreId || ''} onAddProduct={handleAddProduct} onUpdateProduct={handleUpdateProduct} onBulkAddProducts={handleBulkAddProducts} onDeleteProduct={handleDeleteProduct} onAddCategory={handleAddCategory} onUpdateCategory={handleUpdateCategory} onDeleteCategory={handleDeleteCategory} onNavigate={setCurrentView} productHistory={productHistory} currentUser={currentUser} roles={visibleRoles} showDisabledProducts={shouldIncludeDisabledProducts} onShowDisabledProductsChange={setShouldIncludeDisabledProducts} onReactivateInconsistentProducts={(ids) => ids.forEach(id => updateDoc(doc(db, 'inventory', id), { isDisabled: false }))} onRegenerateAllSkus={handleRegenerateAllSkus} onDeleteProductHistoryLog={(logId) => deleteDoc(doc(db, 'productHistory', logId))} />}
        {currentView === View.WAREHOUSE && (
          warehouseAvailable && warehouseAdmin && !recordReadOnly && currentStore && currentUser ? (
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4">
              <InventoryWarehouseSection
                config={{
                  userId: currentUser.id,
                  companyId: operationalCompanyId,
                  store: currentStore,
                  isAdmin: warehouseAdmin,
                  canConfigure: canConfigureWarehouse,
                  onMoveWarehouse: (product, direction) => setWarehouseView({ mode: 'move', productId: product.id, direction }),
                  onOpenCount: () => setWarehouseView({ mode: 'count' }),
                  onOpenSettings: canConfigureWarehouse ? () => setWarehouseView({ mode: 'settings' }) : undefined,
                }}
                inventory={inventory}
                categories={categories}
              />
            </div>
          ) : (
            <div className="max-w-2xl mx-auto my-8 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-2">
              <p className="text-base font-black text-slate-900 dark:text-white">Bodega no disponible en esta vista</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {recordReadOnly ? 'Selecciona una sede específica (sal del modo multisede) para administrar su bodega.' : 'La bodega no está habilitada para esta sede o perfil.'}
              </p>
            </div>
          )
        )}
        {currentView === View.INVENTORY_TRANSFER && <InventoryTransferView readOnly={recordReadOnly} inventory={inventory} stores={visibleStores} currentUser={currentUser} transfers={inventoryTransfers.filter(t => visibleStoreIds.has(t.fromStoreId) && visibleStoreIds.has(t.toStoreId) && (!recordReadOnly || t.fromStoreId === currentStoreId || t.toStoreId === currentStoreId))} onTransfer={(data) => handleInventoryTransfer(data)} onDeleteTransfer={handleDeleteTransfer} onResetBalances={handleResetBalances} />}
        {currentView === View.LAYAWAY && <LayawayView stores={visibleStores} readOnly={recordReadOnly} layaways={layaways} sellers={visibleSellers} inventory={inventory} onAddPayment={handleAddPaymentToLayaway} onFulfillPreOrder={handleFulfillPreOrder} onDeleteLayaway={handleDeleteLayaway} onUpdateLayaway={handleUpdateLayaway} currentUser={currentUser} roles={visibleRoles} />}
        {currentView === View.PURCHASES && <PurchasesView key={dataScope} warehouseAccess={warehouseEnabled && currentUser.companyId === operationalCompanyId && !recordReadOnly ? {
          userId: currentUser.id,
          companyId: operationalCompanyId,
          storeIds: new Set(visibleStores.filter(store => (warehouseAdmin || store.id === currentUser.storeId) && !store.isDisabled && store.status !== 'inactive').map(store => store.id)),
        } : undefined} purchases={purchases} inventory={inventory} allInventoryForSearch={purchaseSearchInventory} stockInventory={isAdmin ? purchaseSearchInventory : inventory} stockStores={purchaseStockStores} stockCompanyId={operationalCompanyId} stockStates={purchaseStockStates} showWarehouseStock={warehouseAdmin || operationPermissions.includes(View.WAREHOUSE)} categories={categories} stores={visibleStores} currentStoreId={currentStoreId || ''} onMultiStorePurchase={handleMultiStorePurchase} onUpdatePurchase={handleUpdatePurchase} onDeletePurchase={handleDeletePurchase} onUpdateProduct={handleUpdateProduct} onLoadFullHistory={() => setLoadFullPurchases(true)} isFullHistoryLoaded={loadFullPurchases} />}
        {currentView === View.SELLERS && <SellersView sellers={visibleSellers.filter(user => isOwner || user.id !== PLATFORM_OWNER_USER_ID && user.platformRole !== 'developer')} roles={visibleRoles} stores={visibleStores} onAddSeller={handleAddSeller} onUpdateSeller={handleUpdateSeller} onDeleteSeller={handleDeleteSeller} onToggleSellerStatus={handleToggleSellerStatus} isDeveloper={false} />}
        {currentView === View.STORES && <StoresView stores={visibleStores} onAddStore={handleAddStore} onUpdateStore={handleUpdateStore} onDeleteStore={handleDeleteStore} isDeveloper={isDeveloper} />}
        {currentView === View.CUSTOMERS && <CustomersView key={`${dataScope}:${currentStoreId}`} companyId={operationalCompanyId} storeId={currentStoreId || ''} sales={sales} layaways={layaways} allCustomers={customers} onBulkAddCustomers={handleBulkAddCustomers} onUpdateCustomer={handleUpdateCustomer} />}
        {currentView === View.STOCK_TAKE_HISTORY && (
          <StockTakeHistoryView
            key={`${dataScope}:${currentStoreId}`}
            stockTakes={stockTakes}
            sellers={visibleSellers}
            categories={categories}
            companyId={operationalCompanyId}
            storeId={currentStoreId || ''}
            warehouseCountsAvailable={warehouseAvailable && warehouseAdmin && !recordReadOnly}
            onDeleteStockTake={(id) => deleteDoc(doc(db, 'stockTakes', id))}
            onAddNoteToStockTake={(id, note) => updateDoc(doc(db, 'stockTakes', id), { notes: arrayUnion({ content: note, author: currentUser.name, date: new Date().toISOString() }) })}
            onApplyStockTake={handleApplyHistoricalStockTake}
            currentUser={currentUser}
            roles={visibleRoles}
          />
        )}
        {currentView === View.PAYROLL && canLoadStore && <PayrollView key={`${dataScope}:${currentStoreId}`} companyId={operationalCompanyId} sellers={visibleSellers} sales={sales} layaways={layaways} loginHistory={loginHistory} payrollHistory={payrollHistory} onSavePayroll={handleSavePayroll} onDeletePayroll={handleDeletePayroll} currentUser={currentUser} currentStore={currentStore} />}
        {currentView === View.SETTINGS && <SettingsView key={`${dataScope}:${currentStoreId}`} activeStoreId={currentStoreId || undefined} companyId={operationalCompanyId} stores={visibleStores} allInventory={isGlobalMode ? globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId)) : inventory} categories={categories} onSave={handleUpdateStore} onResetStoreData={() => {}} currentUser={currentUser} roles={visibleRoles} onRecompressAllProductImages={() => {}} isRecompressing={isRecompressing} recompressProgress={recompressProgress} onGenerateTestData={() => {}} onReactivateAllProducts={() => {}} />}
        {currentView === View.ROLE_MANAGER && <RoleManagerView roles={visibleRoles} onAddRole={handleAddRole} onUpdateRole={handleUpdateRole} isDeveloper={false} />}
        {currentView === View.INCIDENTS && <IncidentsView readOnly={recordReadOnly} key={`${dataScope}:${currentStoreId}`} companyId={operationalCompanyId} activeStoreId={currentStoreId || ''} incidents={incidents} inventory={inventory} currentUser={currentUser} roles={visibleRoles} sales={sales} stores={visibleStores} customers={suggestedCustomers} onCreateIncident={handleCreateIncident} onApproveIncident={handleApproveIncident} onResolveIncident={handleResolveIncident} onUpdateIncident={handleUpdateIncident} onDeleteIncident={handleDeleteIncident} />}
        {currentView === View.ACCOUNTING && canLoadStore && (
          <SmartAccountantView key={`${dataScope}:${currentStoreId}`}
            sales={sales} 
            layaways={layaways} 
            expenses={expenses} 
            payrollHistory={payrollHistory} 
            inventory={inventory} 
            purchases={purchases} 
            financialRecords={financialRecords}
            loans={loans}
            currentStore={currentStore} 
            currentUser={currentUser} 
            onAddExpense={handleAddExpense} 
            onUpdateExpense={handleUpdateExpense} 
            onDeleteExpense={handleDeleteExpense} 
            onAddLoan={handleAddLoan}
            onUpdateLoan={handleUpdateLoan}
            onDeleteLoan={handleDeleteLoan}
            chatMessages={accountingChatScope === `${dataScope}:${currentStoreId}` ? accountingChatHistory : []}
            onUpdateChatMessages={handleUpdateAccountingChat}
            onToggleFinancialRecordAccounting={handleToggleFinancialRecordAccounting}
            onNavigate={setCurrentView}
          />
        )}
        {currentView === View.FINANCIAL_RECONCILIATION && (
            <FinancialReconciliationView key={dataScope} companyId={operationalCompanyId} isAdmin={isAdmin}
                stores={visibleStores} 
                activeStoreId={currentStoreId || ''}
                onSetActiveStoreId={handleSwitchStore}
                incidents={incidents}
                currentUser={currentUser!}
                onNavigate={setCurrentView}
                onAddExpense={handleAddExpense}
                onUpdateStore={handleUpdateStore}
            />
        )}
        {currentView === View.GIFT_VOUCHERS && currentUser && (
          <GiftVouchersView 
            vouchers={giftVouchers} 
            sellers={visibleSellers} 
            stores={visibleStores} 
            currentUser={currentUser} 
            isAdmin={isAdmin}
            onUpdateVoucherStatus={handleUpdateVoucherStatus} 
            onDeleteVoucher={handleDeleteVoucher}
            sales={sales}
          />
        )}
        {currentView === View.CEO_CENTER && currentUser && (!isCeoCenterActivated || ceoActivationScope !== dataScope) && (
          <div className="max-w-2xl mx-auto mt-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center shadow-sm">
            <div className="text-4xl mb-4">💎</div>
            <h2 className="text-xl font-black text-slate-900 dark:text-white">CEO Center</h2>
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">El análisis está en pausa para mantener el sistema ligero. Los datos y cálculos del CEO Center solo se cargarán cuando tú los solicites.</p>
            <button onClick={() => { setCeoSelectedStoreId(currentStoreId && visibleStoreIds.has(currentStoreId) ? currentStoreId : visibleStores[0]?.id || 'all'); setCeoActivationScope(dataScope); setIsCeoCenterActivated(true); }} className="mt-6 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-black shadow-lg">Cargar y analizar CEO Center</button>
          </div>
        )}
        {currentView === View.CEO_CENTER && currentUser && isCeoCenterActivated && ceoActivationScope === dataScope && (
          <CeoCenterView
            companyId={operationalCompanyId}
            selectedStoreId={ceoSelectedStoreId}
            onSelectStore={setCeoSelectedStoreId}
            sales={ceoSales}
            salesStatusByStore={ceoSalesStatus}
            inventoryStatus={ceoInventoryStatus}
            layaways={ceoLayaways}
            inventory={ceoInventoryStatus !== 'ready' ? [] : isAdmin ? globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId)) : ceoLocalInventory}
            purchases={ceoPurchases}
            expenses={ceoExpenses}
            stores={visibleStores}
            sellers={visibleSellers}
            ceoNotes={ceoNotes}
            currentUser={currentUser}
            onAddCeoNote={handleSaveCeoNote}
            onNavigate={setCurrentView}
            categories={categories}
          />
        )}
        {currentView === View.TAG_SCANNING && currentUser && currentStore && (
          <TagScanningView
            key={`${dataScope}:${currentStoreId}`}
            inventory={inventory}
            store={currentStore}
            currentUser={currentUser}
            categories={categories}
            isAdmin={isAdmin}
          />
        )}
        {currentView === View.DEVELOPER_CENTER && isDeveloper && (
          <DeveloperCenterView
            isOwner={isOwner}
            developerGrants={developerGrants}
            onSetPlatformDeveloper={handleSetPlatformDeveloper}
            onCreatePlatformDeveloper={handleCreatePlatformDeveloper}
            companies={companies}
            stores={stores}
            sellers={sellers}
            roles={roles.filter(role => !isPlatformRole(role)).map(role => ({ ...role, permissions: role.permissions.filter(view => view !== View.DEVELOPER_CENTER) }))}
            activeCompanyId={activeCompanyId}
            onSetActiveCompanyId={handleConnectCompany}
            onCreateCompany={handleCreateCompany}
            onUpdateCompany={handleUpdateCompany}
            onDeleteCompany={handleDeleteCompany}
            onCreateStoreForCompany={handleCreateStoreForCompany}
            onUpdateStore={handleUpdateStore}
            onDeleteStore={handleDeleteStore}
            onCreateAdminUser={handleCreateAdminUser}
            onUpdateUser={handleUpdateSeller}
            onDeleteUser={handleDeleteSeller}
            onToggleUserStatus={handleToggleSellerStatus}
          />
        )}
        </Suspense>

        </AppErrorBoundary>}
      </main>
      {measurementVisible && <Suspense fallback={null}><ReadDiagnosticsPanel available={true} firstReadTarget={currentView === View.INCIDENTS && dataContextReady && (isAdmin || isDeveloper) ? (() => {
        const record = incidents.find(row => row.companyId === operationalCompanyId && row.storeId === currentStoreId);
        return record ? { companyId: operationalCompanyId, storeId: record.storeId, incidentId: record.id } : undefined;
      })() : undefined} /></Suspense>}
      </ViewFiltersProvider>
      {dataContextReady && settledOverlayScope === overlayScope && <React.Fragment key={overlayScope}>
      {isReportsModalOpen && <Suspense fallback={<VestikaLoader fullScreen />}><ReportsModal key={`reports:${overlayScope}`} companyId={operationalCompanyId} isOpen={isReportsModalOpen} onClose={() => setIsReportsModalOpen(false)} allSales={allSales.filter(s => visibleStoreIds.has(s.storeId))} allInventory={globalInventoryForSearch.length > 0 ? globalInventoryForSearch.filter(p => visibleStoreIds.has(p.storeId)) : inventory} stores={visibleStores} categories={categories} /></Suspense>}
      {showReceiptModal && saleForReceipt && <ReceiptModal sale={saleForReceipt} store={currentStore || null} company={currentCompany} onClose={() => setShowReceiptModal(false)} />}
      {currentUser && showRecaudoReceipt && lastRecaudo && lastRecaudo.storeId === currentStoreId && (!lastRecaudo.companyId || lastRecaudo.companyId === operationalCompanyId) && <RecaudoReceiptModal incident={lastRecaudo} store={currentStore || null} onClose={() => setShowRecaudoReceipt(false)} />}
      {canConfigureWarehouse && currentStore && warehouseView?.mode === 'settings' && (
        <Suspense fallback={<VestikaLoader fullScreen />}>
          <WarehouseSettingsDialog companyId={operationalCompanyId} store={currentStore} onClose={() => setWarehouseView(null)} />
        </Suspense>
      )}
      {warehouseAvailable && currentStore && warehouseView && warehouseView.mode !== 'settings' && (warehouseView.mode !== 'history' || warehouseAdmin) && (
        <Suspense fallback={<VestikaLoader fullScreen />}>
          <WarehousePanel
            mode={warehouseView.mode}
            movement={warehouseView.mode === 'move' ? warehouseView : undefined}
            userId={currentUser.id}
            companyId={operationalCompanyId}
            store={currentStore}
            inventory={inventory}
            categories={categories}
            isAdmin={warehouseAdmin}
            onClose={() => setWarehouseView(null)}
          />
        </Suspense>
      )}
      {isVerificationModalOpen && (
          <InventoryVerificationModal
              isOpen={isVerificationModalOpen}
              storeClosedMessage={storeVerificationClosed && verificationCutoff != null ? inventoryVerificationClosedMessage(verificationCutoff) : undefined}
              warehouseContent={warehouseAvailable && currentStore ? (
                <Suspense fallback={<p role="status">Cargando bodega…</p>}>
                  <WarehousePanel embedded userId={currentUser.id} companyId={operationalCompanyId} store={currentStore}
                    inventory={inventory} categories={categories} isAdmin={warehouseAdmin}
                    onClose={() => setIsVerificationModalOpen(false)} />
                </Suspense>
              ) : undefined}
              isLoadingInventory={isVerificationInventoryLoading}
              inventoryError={verificationInventoryError}
              isAdmin={isAdmin}
              isVendedor={isVendedor}
              currentStore={currentStore}
              onClose={() => setIsVerificationModalOpen(false)}
              inventory={inventory}
              categories={categories}
              sellers={visibleSellers}
              onSaveStockTake={handleSaveStockTake}
              onSaveDetailedDraft={handleSaveDetailedDraft}
              onApplyDetailedVerification={handleApplyDetailedVerification}
              onUpdateStoreSettings={handleUpdateStore}
          />
      )}
      
      <PendingIncidentsBriefingModal 
        isOpen={isBriefingModalOpen}
        onClose={() => {
            setIsBriefingModalOpen(false);
            setHasShownBriefing(true);
            if (currentUser) {
              const todayStr = new Date().toISOString().split('T')[0];
              localStorage.setItem(`lastBriefingDate_${currentUser.id}`, todayStr);
            }
        }}
        incidents={dashboardIncidents}
        layaways={dashboardLayaways}
        onNavigate={setCurrentView}
      />
      </React.Fragment>}
    </div>
  );
};

export default App;

// VERSION: 1.1.54
