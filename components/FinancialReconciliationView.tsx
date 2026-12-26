import FinancialRecordConcept from './FinancialRecordConcept';
import ManualEntryModalShell from './ManualEntryModalShell';
import { useReconciliationSources } from '../services/useReconciliationSources';
import { beginDiagnosticPhase, finishDiagnosticPhase, safeDiagnosticErrorCode } from '../services/readDiagnostics';
import { useFinancialDraft } from '../services/useFinancialDraft';
import { useFinancialLedger, LEDGER_PAGE_SIZE } from '../services/useFinancialLedger';
import { useViewFilter } from '../services/viewFilters';
import { analyticsScope, selectAnalyticsRows } from '../services/analyticsScope';
import { createTenantWriter } from '../services/tenantWrites';
import { useCompanyCollection } from '../services/useCompanyCollection';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { DEFAULT_COMPANY_ID, FinancialRecord, Store, PaymentMethod, Payment, Seller, Expense, Incident, IncidentType, View, CartItem } from '../types';
import { formatCOP } from '../constants';
import { DollarIcon, BuildingStorefrontIcon, PlusCircleIcon, TrashIcon, CheckIcon, CrossIcon, SearchIcon, HistoryIcon, ChartBarIcon, PlusIcon, SparklesIcon, AlertTriangleIcon, SwapIcon, TagIcon, EditIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, SettingsIcon, EyeIcon, CopyIcon, ArrowPathIcon, DownloadIcon } from './Icons';
import { db } from '../firebase';
import { collection, query, where, onSnapshot, doc as nativeDoc } from '../services/measuredFirestore';

interface FinancialReconciliationViewProps {
  companyId: string;
  isAdmin: boolean;
  stores: Store[];
  activeStoreId?: string;
  onSetActiveStoreId?: (id: string) => void;
  incidents: Incident[];
  currentUser: Seller;
  onNavigate?: (view: View) => void;
  onAddExpense?: (expense: Omit<Expense, 'id'>) => void;
  onUpdateStore?: (store: Store) => void;
}

type AccountType = 'cash' | 'qr' | 'addi' | 'sistecredito';

interface TransactionDetail {
    id: string;
    time: string;
    amount: number;
    description: string;
    type: 'Venta' | 'Abono' | 'Ajuste' | 'Excedente';
}

interface DailySystemTotal {
    cash: number;
    qr: number;
    addi: number;
    sistecredito: number;
    date: string;
    details: string[];
    transactions: {
        cash: TransactionDetail[];
        qr: TransactionDetail[];
        addi: TransactionDetail[];
        sistecredito: TransactionDetail[];
    };
}

interface ManualEntry {
    tempId: string;
    date: string;
    time: string; 
    amount: string; 
    cruceAmount?: string; // Parte que corresponde al otro local
    description: string;
    accountType: AccountType;
    subCategory: string;
    debtStoreId?: string;
    mirrorCategory?: string; 
    physicalStoreId: string; 
}

interface PaymentSummaryData {
    operationId: string;
    date: string;
    targetStoreId: string;
    targetStoreName: string;
    amount: number;
    sourceAccount: AccountType;
    debtReferenceDates: string; 
    history: FinancialRecord[];
}

const STATIC_CATEGORIES: Record<string, string[]> = {
    'Servicios': ['luz', 'agua', 'gas', 'internet', 'claro', 'tigo', 'movistar', 'energia', 'vanti', 'acueducto'],
    'Local/Arriendo': ['arriendo', 'canon', 'administracion', 'local', 'alquiler'],
    'Personal': ['nomina', 'sueldo', 'pago', 'bono', 'comision', 'auxilio'],
    'Mantenimiento': ['arreglo', 'reparacion', 'pintura', 'limpieza', 'aseo', 'insumos', 'bombillo'],
    'Papelería/Bolsas': ['bolsas', 'papel', 'lapicero', 'impresion', 'cinta', 'empaque'],
    'Logística': ['transporte', 'flete', 'domicilio', 'envio', 'servientrega', 'interrapidisimo', 'uber', 'taxi'],
    'Mercancía/Compras': ['mercancia', 'prendas', 'ropa', 'pedido', 'compra', 'lote', 'proveedor'],
    'Otros': []
};

const EXCLUDED_OPERATING_CATEGORIES = ['MERCANCIA', 'COMPRA MERCANCIA', 'INVENTARIO', 'ACTIVOS', 'INVERSION'];

const cleanObject = (obj: any) => {
  const newObj = { ...obj };
  Object.keys(newObj).forEach(key => {
    if (newObj[key] === undefined) {
      delete newObj[key];
    }
  });
  return newObj;
};

const FinancialReconciliationView: React.FC<FinancialReconciliationViewProps> = ({ companyId, isAdmin, stores: rawStores, activeStoreId: propsActiveStoreId, onSetActiveStoreId, incidents: rawIncidents, currentUser, onNavigate, onAddExpense }) => {
  const stores = useMemo(() => rawStores.filter(store => (store.companyId || DEFAULT_COMPANY_ID) === companyId), [companyId, rawStores]);
  const scope = useMemo(() => analyticsScope(companyId, stores), [companyId, stores]);
  const incidents = useMemo(() => selectAnalyticsRows<Incident>('incidents', rawIncidents, scope), [rawIncidents, scope]);
  const storeKey = JSON.stringify(stores.map(store => store.id).sort());
  const writer = useMemo(() => createTenantWriter(db, { companyId, storeIds: new Set<string>(JSON.parse(storeKey)) }), [companyId, storeKey]);
  const { setDoc, updateDoc, deleteDoc, runTransaction } = writer;
  const doc = ((...args: any[]) => { const ref = (nativeDoc as any)(...args); if (args.length === 1) writer.registerNew(ref); return ref; }) as typeof nativeDoc;
  const writeBatch = (_?: any) => writer.writeBatch();
  const filteredStores = useMemo(() => stores.filter(s => !(s.name || '').toLowerCase().includes('training')), [stores]);
  const [internalActiveStoreId, setInternalActiveStoreId] = useState<string>(currentUser.storeId || filteredStores[0]?.id || '');
  
  const activeStoreId = propsActiveStoreId || internalActiveStoreId;
  const setActiveStoreId = onSetActiveStoreId || setInternalActiveStoreId;


  const [rawAllRecords, setAllRecords] = useState<FinancialRecord[]>([]);
  const allRecords = useMemo(() => selectAnalyticsRows<FinancialRecord>('financialRecords', rawAllRecords, scope), [rawAllRecords, scope]);
  const records = useMemo(() => allRecords.filter(record => record.storeId === activeStoreId).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || b.id.localeCompare(a.id)), [allRecords, activeStoreId]);
  const [activeTab, setActiveTab] = useViewFilter<AccountType>('FinancialReconciliationView:activeTab', 'cash');
  const [closuresActiveTab, setClosuresActiveTab] = useViewFilter<AccountType>('FinancialReconciliationView:closuresActiveTab', 'cash');
  const [sisteRangeStart, setSisteRangeStart] = useViewFilter('FinancialReconciliationView:sisteRangeStart', '');
  const [sisteRangeEnd, setSisteRangeEnd] = useViewFilter('FinancialReconciliationView:sisteRangeEnd', '');
  const [searchTerm, setSearchTerm] = useViewFilter('FinancialReconciliationView:searchTerm', '');
  
  // Filtros de fecha adicionales para la tabla principal
  const [ledgerStartDate, setLedgerStartDate] = useViewFilter('FinancialReconciliationView:ledgerStartDate', '');
  const [ledgerEndDate, setLedgerEndDate] = useViewFilter('FinancialReconciliationView:ledgerEndDate', '');

  // Filtro de tipo de movimiento (Ingreso / Egreso) sincronizado con las pestañas de resumen
  const [financeTypeFilter, setFinanceTypeFilter] = useViewFilter<'all' | 'income' | 'expense'>('FinancialReconciliationView:financeTypeFilter', 'all');
  const [summaryActiveTab, setSummaryActiveTab] = useState<'expense' | 'income'>('expense');

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useViewFilter('FinancialReconciliationView:selectedMonth', now.getMonth());
  const [selectedYear, setSelectedYear] = useViewFilter('FinancialReconciliationView:selectedYear', now.getFullYear());
  const [isSystemLoadsOpen, setIsSystemLoadsOpen] = useViewFilter('FinancialReconciliationView:isSystemLoadsOpen', false);
  const [isDebtsSectionOpen, setIsDebtsSectionOpen] = useState(true);
  const [showBothClosures, setShowBothClosures] = useViewFilter('FinancialReconciliationView:showBothClosures', false);
  const [showGlobalSummary, setShowGlobalSummary] = useState(false);
  const [showInterStoreModal, setShowInterStoreModal] = useState(false);
  const [interStoreFilterStoreId, setInterStoreFilterStoreId] = useState<string>('all');
  const [interStoreSearchQuery, setInterStoreSearchQuery] = useViewFilter<string>('FinancialReconciliationView:interStoreSearchQuery', '');
  const [showSettledBalances, setShowSettledBalances] = useState<boolean>(false);
  const [expandedDebtStoreId, setExpandedDebtStoreId] = useState<string | null>(null);
  const [expandedSystemLoadId, setExpandedSystemLoadId] = useState<string | null>(null); 
  const [paymentSummary, setPaymentSummary] = useFinancialDraft<PaymentSummaryData | null>(`financialPayment:${currentUser.id}:${companyId}:${activeStoreId}`, null);
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const [isEditingNames, setIsEditingNames] = useState(false);
  const [tempAccountNames, setTempAccountNames] = useState({ cash: '', qr: '', addi: '' });
  const [tempInitialBalances, setTempInitialBalances] = useState<{ cash: number; qr: number; addi: number; sistecredito?: number }>({ cash: 0, qr: 0, addi: 0, sistecredito: 0 });

  // Historial y restauración de auditoría para el libro mayor
  const [rawHistoryLogs, setHistoryLogs] = useState<any[]>([]);
  const historyLogs = useMemo(() => selectAnalyticsRows<any>('financialRecordsHistory', rawHistoryLogs, scope), [rawHistoryLogs, scope]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historySearchTerm, setHistorySearchTerm] = useViewFilter('FinancialReconciliationView:historySearchTerm', '');
  const [historyActionFilter, setHistoryActionFilter] = useViewFilter<'all' | 'create' | 'update' | 'delete' | 'restore'>('FinancialReconciliationView:historyActionFilter', 'all');

  // Selección múltiple de movimientos estilo Excel y cálculo en tiempo real
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());
  const [copiedSum, setCopiedSum] = useState(false);

  const getLocalDateString = (dateInput: string | Date) => {
    if (!dateInput) return '';
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
        return dateInput;
    }
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(dateInput)) {
        return dateInput.slice(0, 10);
    }
    const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  };

  const activeStore = useMemo(() => stores.find(s => s.id === activeStoreId), [activeStoreId, stores]);

  const years = useMemo(() => {
    const currentY = new Date().getFullYear();
    return Array.from({ length: 5 }, (_, i) => currentY - 2 + i);
  }, []);

  const [showAddModal, setShowAddModal] = useState(false);
  const [manualEntries, setManualEntries] = useFinancialDraft<ManualEntry[]>(`financialDraft:${currentUser.id}:${companyId}:${activeStoreId}`, []);
  
  const [editingRecord, setEditingRecord] = useState<(FinancialRecord & { amountString?: string, timeString?: string, dateString?: string }) | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<FinancialRecord | null>(null);
  const [isSavingReconciliation, setIsSavingReconciliation] = useState(false);
  const saveInFlightRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<{ state: 'idle' | 'saving' | 'saved' | 'error'; message: string }>({ state: 'idle', message: '' });
  useEffect(() => {
    if (saveStatus.state !== 'saving') return;
    const timer = setTimeout(() => setSaveStatus(status => status.state === 'saving' ? { ...status, message: navigator.onLine ? 'Esperando confirmación. No repitas el movimiento.' : 'Sin conexión. Esperando confirmación del movimiento.' } : status), 5000);
    return () => clearTimeout(timer);
  }, [saveStatus.state]);

  const monthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

  const closureSources = useReconciliationSources(companyId, activeStoreId, `${currentUser.id}:${companyId}`, isSystemLoadsOpen && scope.storeIds.has(activeStoreId));
  const sales = closureSources.sales;
  const layaways = closureSources.layaways;

  const ledger = useFinancialLedger({ companyId, storeId: activeStoreId, storeIds: stores.map(store => store.id), scopeKey: `${currentUser.id}:${companyId}`,
    accountType: activeTab, month: `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`, showGlobal: showGlobalSummary, showClosures: isSystemLoadsOpen,
    search: searchTerm, rangeStart: ledgerStartDate, rangeEnd: ledgerEndDate, setRows: setAllRecords });
  useCompanyCollection('financialRecordsHistory', [activeStoreId].filter(id => scope.storeIds.has(id)), `${currentUser.id}:${companyId}`, showHistoryModal, setHistoryLogs, stores.map(store => store.id));



  // Limpiar selección de movimientos al cambiar de cuenta o de sede
  useEffect(() => {
    setSelectedRecordIds(new Set());
  }, [activeTab, activeStoreId]);

  const learnedKnowledge = useMemo(() => {
    const directMap: Record<string, string> = {};
    const keywordWeight: Record<string, Record<string, number>> = {};

    records.forEach(r => {
        if (!r.subCategory || r.subCategory === 'Cierre Diario' || r.subCategory === 'Manual') return;
        const desc = r.description.toLowerCase().trim();
        directMap[desc] = r.subCategory;
        const words = desc.split(/\s+/).filter(w => w.length > 3);
        words.forEach(word => {
            if (!keywordWeight[word]) keywordWeight[word] = {};
            keywordWeight[word][r.subCategory] = (keywordWeight[word][r.subCategory] || 0) + 1;
        });
    });
    return { directMap, keywordWeight };
  }, [records]);

  const autoCategorize = (desc: string): string => {
      const lowerDesc = desc.toLowerCase().trim();
      if (!lowerDesc) return '';
      if (learnedKnowledge.directMap[lowerDesc]) return learnedKnowledge.directMap[lowerDesc];
      const words = lowerDesc.split(/\s+/).filter(w => w.length > 3);
      for (const word of words) {
          if (learnedKnowledge.keywordWeight[word]) {
              const bestCat = Object.entries(learnedKnowledge.keywordWeight[word])
                  .sort((a: [string, number], b: [string, number]) => b[1] - a[1])[0][0];
              return bestCat;
          }
      }
      for (const [cat, keywords] of Object.entries(STATIC_CATEGORIES)) {
          if (keywords.some(k => lowerDesc.includes(k))) return cat;
      }
      return 'Otros';
  };

  const categoryStats = useMemo(() => {
      if (ledger.indexed) {
        const categories: any[] = Object.values(ledger.month?.categories || {});
        return {
          expenses: categories.filter(c => c.expense > 0).map(c => ({ name: c.name, value: c.expense, accounts: c.expenseAccounts })).sort((a, b) => b.value - a.value),
          incomes: categories.filter(c => c.income > 0).map(c => ({ name: c.name, value: c.income, accounts: c.incomeAccounts })).sort((a, b) => b.value - a.value)
        };
      }
      const expenseStats: Record<string, { total: number, accounts: Record<string, number> }> = {};
      const incomeStats: Record<string, { total: number, accounts: Record<string, number> }> = {};
      const startOfMonth = new Date(selectedYear, selectedMonth, 1);
      const endOfMonth = new Date(selectedYear, selectedMonth + 1, 0, 23, 59, 59);

      records.forEach(r => {
          const d = new Date(r.date);
          if (d.getTime() >= startOfMonth.getTime() && d.getTime() <= endOfMonth.getTime()) {
              const rawCat = r.subCategory || 'Sin Categoría';
              // Normalizar categoría (Mayúsculas y sin espacios extra)
              const cat = rawCat.trim().toUpperCase();
              const account = r.accountType || 'cash';
              
              if (r.amount < 0 && r.subCategory !== 'Cruce Sedes') {
                if (!expenseStats[cat]) expenseStats[cat] = { total: 0, accounts: {} };
                expenseStats[cat].total += Math.abs(r.amount);
                expenseStats[cat].accounts[account] = (expenseStats[cat].accounts[account] || 0) + Math.abs(r.amount);
              } else if (r.amount > 0 && r.subCategory !== 'Cruce Sedes') {
                if (!incomeStats[cat]) incomeStats[cat] = { total: 0, accounts: {} };
                incomeStats[cat].total += r.amount;
                incomeStats[cat].accounts[account] = (incomeStats[cat].accounts[account] || 0) + r.amount;
              }
          }
      });

      const transform = (stats: Record<string, { total: number, accounts: Record<string, number> }>) => Object.entries(stats)
        .sort((a, b) => b[1].total - a[1].total)
        .map(([name, data]) => ({ 
            name, 
            value: data.total, 
            accounts: data.accounts 
        }));

      return {
          expenses: transform(expenseStats),
          incomes: transform(incomeStats)
      };
  }, [records, selectedMonth, selectedYear, ledger.indexed, ledger.month]);

  const allInterStoreBalances = useMemo(() => {
      const balances: Record<string, { total: number, cash: number, qr: number, storeId: string, history: FinancialRecord[] }> = {};
      (ledger.indexed ? ledger.peerRows : records).forEach(r => {
          const otherStoreId = r.debtStoreId;
          if (otherStoreId) {
              if (!balances[otherStoreId]) balances[otherStoreId] = { total: 0, cash: 0, qr: 0, storeId: otherStoreId, history: [] };
              const b = balances[otherStoreId]!;
              const subCatLower = (r.subCategory || '').toLowerCase();
              const isInterStore = subCatLower === 'préstamo a sede' || 
                                  subCatLower === 'cruce sedes' || 
                                  subCatLower.startsWith('cruce') || 
                                  subCatLower.includes('préstamo');
              const netImpact = isInterStore ? -r.amount : r.amount;
              b.total += netImpact;
              b.history.push({ ...r, netImpact } as any);
              if (r.accountType === 'cash') b.cash += netImpact;
              else if (r.accountType === 'qr' || r.accountType === 'addi' || r.accountType === 'sistecredito') b.qr += netImpact;
          }
      });
      if (ledger.indexed) {
        for (const [id, peer] of Object.entries(ledger.summary?.peers || {})) {
          if (!scope.storeIds.has(id)) continue;
          balances[id] = { total: (peer as any).total, cash: (peer as any).cash, qr: (peer as any).qr, storeId: id, history: balances[id]?.history || [] };
        }
      }
      return Object.entries(balances).map(([otherStoreId, stats]) => {
          const sortedHistory = stats.history.sort((a: any, b: any) => new Date(a.date || '').getTime() - new Date(b.date || '').getTime() || a.id.localeCompare(b.id));
          let runningBalance = ledger.indexed ? stats.total - sortedHistory.reduce((sum, r) => sum + ((r as any).netImpact || 0), 0) : 0;
          const historyWithBalance = sortedHistory.map(r => {
              runningBalance += (r as any).netImpact || 0;
              return { ...r, runningBalance };
          });

          return {
              otherStoreName: filteredStores.find(s => s.id === otherStoreId)?.name || 'Local',
              storeId: otherStoreId,
              ...stats,
              history: historyWithBalance.sort((a: any, b: any) => new Date(b.date || '').getTime() - new Date(a.date || '').getTime() || b.id.localeCompare(a.id))
          };
      });
  }, [records, filteredStores, ledger.indexed, ledger.summary, ledger.peerRows]);

  const interStoreBalances = useMemo(() => {
      return allInterStoreBalances.filter(s => Math.abs(s.total) > 0.1);
  }, [allInterStoreBalances]);

  const escapeCsvValue = (val: any): string => {
    if (val === null || val === undefined) return '""';
    const str = String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const peerHistory = (rows: FinancialRecord[], total: number) => {
    let running = total;
    return rows.slice().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || b.id.localeCompare(a.id)).map(record => {
      const category = (record.subCategory || '').toLowerCase();
      const impact = category.startsWith('cruce') || category.includes('préstamo') ? -record.amount : record.amount;
      const result = { ...record, netImpact: impact, runningBalance: running };
      running -= impact;
      return result;
    });
  };
  const handleExportSingleStoreExcel = async (targetStoreBalance: {
    otherStoreName: string;
    storeId: string;
    total: number;
    cash: number;
    qr: number;
    history: FinancialRecord[];
  }) => {
    const activeStoreName = activeStore?.name || 'Local Actual';
    const otherStoreName = targetStoreBalance.otherStoreName;
    let history = targetStoreBalance.history || [];
    if (ledger.indexed) {
      try { history = peerHistory(await ledger.readPeer(targetStoreBalance.storeId), targetStoreBalance.total); }
      catch { setSaveStatus({ state: 'error', message: 'No se pudo completar la exportación del cruce.' }); return; }
    }

    if (history.length === 0) {
      alert(`No hay registros de intercambio con la sede ${otherStoreName}.`);
      return;
    }

    const dateFormatted = getLocalDateString(new Date());
    const cleanFileName = `intercambios_${activeStoreName.replace(/[^a-zA-Z0-9]/g, '_')}_con_${otherStoreName.replace(/[^a-zA-Z0-9]/g, '_')}_${dateFormatted}.csv`;

    const csvRows: string[] = [
      `"REPORTE DE INTERCAMBIO ENTRE SEDES"`,
      `"Sede Principal:",${escapeCsvValue(activeStoreName)}`,
      `"Sede Involucrada:",${escapeCsvValue(otherStoreName)}`,
      `"Fecha de Exportación:",${escapeCsvValue(new Date().toLocaleString())}`,
      `"Saldo Actual:",${targetStoreBalance.total}`,
      `"Estado:",${escapeCsvValue(targetStoreBalance.total > 0 ? 'POR COBRAR' : targetStoreBalance.total < 0 ? 'POR PAGAR' : 'AL DÍA')}`,
      `"Total Efectivo:",${targetStoreBalance.cash}`,
      `"Total QR / Digital:",${targetStoreBalance.qr}`,
      `""`,
      [
        'Fecha',
        'Hora',
        'Sede Principal',
        'Sede Involucrada',
        'Tipo de Movimiento',
        'Cuenta / Método',
        'Descripción / Concepto',
        'Subcategoría',
        'Impacto Neto ($)',
        'Impacto Formateado',
        'Saldo Acumulado ($)',
        'Saldo Acumulado Formateado',
        'Registrado Por',
        'ID Transacción'
      ].map(escapeCsvValue).join(',')
    ];

    const chronologicalHistory = [...history].sort((a: any, b: any) => 
      new Date(a.date || '').getTime() - new Date(b.date || '').getTime() || a.id.localeCompare(b.id)
    );

    chronologicalHistory.forEach(r => {
      const impact = (r as any).netImpact || 0;
      const running = (r as any).runningBalance || 0;
      const timeStr = r.date.includes('T') ? r.date.split('T')[1]?.slice(0, 5) : '--:--';
      const dateStr = getLocalDateString(r.date);
      const methodLabel = r.accountType === 'cash' ? 'Efectivo' : (r.accountType === 'qr' ? 'QR' : (r.accountType === 'addi' ? 'Addi' : (r.accountType === 'sistecredito' ? 'Sistecrédito' : 'Banco')));
      const tipoMovimiento = impact > 0 ? 'A favor / Cobro (+)' : (impact < 0 ? 'En contra / Deuda (-)' : 'Neutral');

      const row = [
        escapeCsvValue(dateStr),
        escapeCsvValue(timeStr),
        escapeCsvValue(activeStoreName),
        escapeCsvValue(otherStoreName),
        escapeCsvValue(tipoMovimiento),
        escapeCsvValue(methodLabel),
        escapeCsvValue(r.description || ''),
        escapeCsvValue(r.subCategory || 'Cruce Sedes'),
        impact,
        escapeCsvValue(formatCOP(impact)),
        running,
        escapeCsvValue(formatCOP(running)),
        escapeCsvValue(r.registeredBy || 'Sistema'),
        escapeCsvValue(r.id)
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', cleanFileName);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  const handleExportAllInterStoreExcel = async () => {
    const activeStoreName = activeStore?.name || 'Local Actual';
    let balances = allInterStoreBalances.length > 0 ? allInterStoreBalances : interStoreBalances;
    if (ledger.indexed) {
      try { const rows = await ledger.readAllPeers(); balances = balances.map(balance => ({ ...balance, history: peerHistory(rows.filter(r => r.debtStoreId === balance.storeId), balance.total) })); }
      catch { setSaveStatus({ state: 'error', message: 'No se pudo completar la exportación de intercambios.' }); return; }
    }
    const totalRecords = balances.reduce((acc, b) => acc + (b.history?.length || 0), 0);

    if (totalRecords === 0) {
      alert("No hay movimientos de intercambio de sedes para exportar.");
      return;
    }

    const dateFormatted = getLocalDateString(new Date());
    const cleanFileName = `intercambios_sedes_${activeStoreName.replace(/[^a-zA-Z0-9]/g, '_')}_consolidado_${dateFormatted}.csv`;

    const csvRows: string[] = [
      `"REPORTE CONSOLIDADO DE INTERCAMBIO DE SEDES"`,
      `"Sede Principal:",${escapeCsvValue(activeStoreName)}`,
      `"Fecha de Exportación:",${escapeCsvValue(new Date().toLocaleString())}`,
      `"Total Por Cobrar Global:",${globalDebtsSummary.toCollect}`,
      `"Total Por Pagar Global:",${globalDebtsSummary.toPay}`,
      `"Balance Neto Red:",${globalDebtsSummary.toCollect - globalDebtsSummary.toPay}`,
      `""`,
      [
        'Fecha',
        'Hora',
        'Sede Principal',
        'Sede Involucrada',
        'Tipo de Movimiento',
        'Cuenta / Método',
        'Descripción / Concepto',
        'Subcategoría',
        'Impacto Neto ($)',
        'Impacto Formateado',
        'Saldo Acumulado en Sede ($)',
        'Saldo Acumulado Formateado',
        'Registrado Por',
        'ID Transacción'
      ].map(escapeCsvValue).join(',')
    ];

    balances.forEach(b => {
      const otherStoreName = b.otherStoreName;
      const chronological = [...b.history].sort((x: any, y: any) => 
        new Date(x.date || '').getTime() - new Date(y.date || '').getTime() || x.id.localeCompare(y.id)
      );

      chronological.forEach(r => {
        const impact = (r as any).netImpact || 0;
        const running = (r as any).runningBalance || 0;
        const timeStr = r.date.includes('T') ? r.date.split('T')[1]?.slice(0, 5) : '--:--';
        const dateStr = getLocalDateString(r.date);
        const methodLabel = r.accountType === 'cash' ? 'Efectivo' : (r.accountType === 'qr' ? 'QR' : (r.accountType === 'addi' ? 'Addi' : (r.accountType === 'sistecredito' ? 'Sistecrédito' : 'Banco')));
        const tipoMovimiento = impact > 0 ? 'A favor / Cobro (+)' : (impact < 0 ? 'En contra / Deuda (-)' : 'Neutral');

        const row = [
          escapeCsvValue(dateStr),
          escapeCsvValue(timeStr),
          escapeCsvValue(activeStoreName),
          escapeCsvValue(otherStoreName),
          escapeCsvValue(tipoMovimiento),
          escapeCsvValue(methodLabel),
          escapeCsvValue(r.description || ''),
          escapeCsvValue(r.subCategory || 'Cruce Sedes'),
          impact,
          escapeCsvValue(formatCOP(impact)),
          running,
          escapeCsvValue(formatCOP(running)),
          escapeCsvValue(r.registeredBy || 'Sistema'),
          escapeCsvValue(r.id)
        ];
        csvRows.push(row.join(','));
      });
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', cleanFileName);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  const globalDebtsSummary = useMemo(() => {
      let toCollect = 0; let toPay = 0;
      interStoreBalances.forEach(b => { if (b.total > 0) toCollect += b.total; else toPay += Math.abs(b.total); });
      return { toCollect, toPay };
  }, [interStoreBalances]);

  const globalStoreSummaries = useMemo(() => {
    if (!showGlobalSummary) return [];
    return filteredStores.map(store => {
      const storeRecords = allRecords.filter(r => r.storeId === store.id);
      const compact = ledger.globals[store.id] || (store.id === activeStoreId ? ledger.summary : null);
      if (compact?.ready) {
        const cashBalance = (store.initialBalances?.cash || 0) + (compact.accounts.cash || 0);
        const qrBalance = (store.initialBalances?.qr || 0) + (compact.accounts.qr || 0);
        const addiBalance = (store.initialBalances?.addi || 0) + (compact.accounts.addi || 0);
        const sistecreditoBalance = ((store.initialBalances as any)?.sistecredito || 0) + (compact.accounts.sistecredito || 0);
        const storeBalances = Object.entries(compact.peers).filter(([id]) => scope.storeIds.has(id)).map(([id, peer]) => ({ storeId: id, storeName: stores.find(s => s.id === id)?.name || 'Sede', balance: (peer as any).total }));
        const totalToCollect = storeBalances.reduce((sum, p) => sum + Math.max(0, p.balance), 0);
        const totalDebts = storeBalances.reduce((sum, p) => sum + Math.max(0, -p.balance), 0);
        return { storeId: store.id, storeName: store.name, cashBalance, qrBalance, addiBalance, sistecreditoBalance, totalToCollect, totalDebts, storeBalances, netBalance: cashBalance + qrBalance + addiBalance + sistecreditoBalance + totalToCollect - totalDebts };
      }
      
      const cashBalance = (store.initialBalances?.cash || 0) + 
        storeRecords.filter(r => r.accountType === 'cash' && r.affectsCashBalance !== false)
                    .reduce((acc, r) => acc + r.amount, 0);
                    
      const qrBalance = (store.initialBalances?.qr || 0) + 
        storeRecords.filter(r => r.accountType === 'qr' && r.affectsCashBalance !== false)
                    .reduce((acc, r) => acc + r.amount, 0);

      const addiBalance = (store.initialBalances?.addi || 0) + 
        storeRecords.filter(r => r.accountType === 'addi' && r.affectsCashBalance !== false)
                    .reduce((acc, r) => acc + r.amount, 0);

      const sistecreditoBalance = ((store.initialBalances as any)?.sistecredito || 0) + 
        storeRecords.filter(r => r.accountType === 'sistecredito' && r.affectsCashBalance !== false)
                    .reduce((acc, r) => acc + r.amount, 0);

      let totalToCollect = 0;
      let totalDebts = 0;
      
      const balances: Record<string, number> = {};
      storeRecords.forEach(r => {
        if (r.debtStoreId) {
          const subCatLower = (r.subCategory || '').toLowerCase();
          const isInterStore = subCatLower === 'préstamo a sede' || 
                              subCatLower === 'cruce sedes' || 
                              subCatLower.startsWith('cruce') || 
                              subCatLower.includes('préstamo');
          const netImpact = isInterStore ? -r.amount : r.amount;
          balances[r.debtStoreId] = (balances[r.debtStoreId] || 0) + netImpact;
        }
      });
      
      Object.values(balances).forEach(val => {
        if (val > 0) totalToCollect += val;
        else totalDebts += Math.abs(val);
      });

      const storeBalances: { storeId: string, storeName: string, balance: number }[] = [];
      Object.entries(balances).forEach(([id, val]) => {
          const s = stores.find(st => st.id === id);
          if (s) storeBalances.push({ storeId: id, storeName: s.name, balance: val });
      });

      return {
        storeId: store.id,
        storeName: store.name,
        cashBalance,
        qrBalance,
        addiBalance,
        sistecreditoBalance,
        totalDebts,
        totalToCollect,
        storeBalances,
        netBalance: cashBalance + qrBalance + addiBalance + sistecreditoBalance + totalToCollect - totalDebts
      };
    });
  }, [filteredStores, allRecords, ledger.globals, ledger.summary, activeStoreId, showGlobalSummary]);

  const dailySystemTotals = useMemo(() => {
    const totalsMap = new Map<string, DailySystemTotal>();
    const monthPrefix = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
    const unapprovedStatuses = new Set(['Pendiente de Aprobación', 'Cambio Solicitado', 'Traslado Solicitado']);
    const bankMethods = new Set<string>([PaymentMethod.QR, PaymentMethod.Nequi, PaymentMethod.Daviplata, PaymentMethod.Tarjeta]);
    const roundMoney = (val: number) => Math.round(val * 100) / 100;
    const getBogotaTime = (raw: string): string => {
        if (!raw) return '--:--';
        if (/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)) {
            const parsed = new Date(raw);
            if (!Number.isNaN(parsed.getTime())) {
                return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed);
            }
        }
        return raw.split('T')[1]?.slice(0, 5) || '--:--';
    };

    const getExisting = (dateStr: string): DailySystemTotal => {
        return totalsMap.get(dateStr) || { 
            cash: 0, qr: 0, addi: 0, sistecredito: 0, date: dateStr, details: [], 
            transactions: { cash: [], qr: [], addi: [], sistecredito: [] } 
        };
    }

    const processPayment = (p: Payment, type: 'Venta' | 'Abono' | 'Excedente', refId: string, customer: string, index: number) => {
        const dateStr = getLocalDateString(p.date);
        if (!dateStr || !dateStr.startsWith(monthPrefix)) return;

        let amount = Number(p.amount) || 0;
        let description = `${type} [${p.method.toUpperCase()}] ${customer}`;

        // Aplicar comisión si existe para el medio de pago
        const commission = activeStore?.paymentCommissions?.[p.method] || 0;
        if (commission > 0) {
            const originalAmount = amount;
            amount = roundMoney(amount * (1 - commission));
            description = `${type} [${p.method.toUpperCase()}] ${customer} (Venta: ${dateStr}) - Valor: ${formatCOP(originalAmount)} | Neto: ${formatCOP(amount)}`;
        } else {
            amount = roundMoney(amount);
        }

        const existing = getExisting(dateStr);
        const time = getBogotaTime(p.date);
        
        const detail: TransactionDetail = {
            id: `${refId}_${index}`,
            time,
            amount,
            description,
            type
        };

        if (p.method === PaymentMethod.Efectivo) {
            existing.cash = roundMoney(existing.cash + amount);
            existing.transactions.cash.push(detail);
        } else if (bankMethods.has(String(p.method))) {
            existing.qr = roundMoney(existing.qr + amount);
            existing.transactions.qr.push(detail);
        } else if (p.method === PaymentMethod.Addi) {
            existing.addi = roundMoney(existing.addi + amount);
            existing.transactions.addi.push(detail);
        } else if (p.method === PaymentMethod.Sistecredito) {
            existing.sistecredito = roundMoney(existing.sistecredito + amount);
            existing.transactions.sistecredito.push(detail);
        }
        totalsMap.set(dateStr, existing);
    };

    sales.filter(s => s.storeId === activeStoreId).forEach(sale => {
        const payments = (Array.isArray(sale.payments) ? sale.payments : Object.values(sale.payments || {})) as Payment[];
        if (payments.length > 0) payments.forEach((p, idx) => processPayment(p, 'Venta', sale.id, sale.customerName, idx));
        else if (sale.paymentMethod) processPayment({ amount: sale.totalAmount, method: sale.paymentMethod, date: sale.createdAt, seller: sale.seller }, 'Venta', sale.id, sale.customerName, 0);
    });

    layaways.filter(l => l.storeId === activeStoreId).forEach(layaway => {
        const payments = (Array.isArray(layaway.payments) ? layaway.payments : Object.values(layaway.payments || {})) as Payment[];
        payments.forEach((p, idx) => processPayment(p, 'Abono', layaway.id, layaway.customerName, idx));
    });

    incidents.filter(i => i.storeId === activeStoreId && i.adjustmentAmount && i.adjustmentAmount > 0 && !(i.status && unapprovedStatuses.has(String(i.status)))).forEach(incident => {
        if (incident.type === IncidentType.PRODUCT_EXCHANGE) {
            if (incident.paymentMethod) processPayment({ amount: Number(incident.adjustmentAmount), method: incident.paymentMethod, date: incident.createdAt, seller: incident.sellerName }, 'Excedente', incident.id, incident.customerName || '', 0);
            return;
        }
        const dateStr = getLocalDateString(incident.createdAt);
        if (!dateStr || !dateStr.startsWith(monthPrefix)) return;
        const existing = getExisting(dateStr);
        const amount = roundMoney(Number(incident.adjustmentAmount));
        const isExpense = incident.adjustmentType === 'expense';
        const finalAmount = isExpense ? -amount : amount;
        const method = incident.paymentMethod || PaymentMethod.Efectivo;
        const time = getBogotaTime(incident.createdAt);
        
        const detail: TransactionDetail = {
            id: incident.id,
            time,
            amount: finalAmount,
            description: `Ajuste ${incident.type}`,
            type: 'Ajuste'
        };

        if (method === PaymentMethod.Efectivo) {
            existing.cash = roundMoney(existing.cash + finalAmount);
            existing.transactions.cash.push(detail);
        } else if (bankMethods.has(String(method))) {
            existing.qr = roundMoney(existing.qr + finalAmount);
            existing.transactions.qr.push(detail);
        } else if (method === PaymentMethod.Addi) {
            existing.addi = roundMoney(existing.addi + finalAmount);
            existing.transactions.addi.push(detail);
        } else if (method === PaymentMethod.Sistecredito) {
            existing.sistecredito = roundMoney(existing.sistecredito + finalAmount);
            existing.transactions.sistecredito.push(detail);
        }
        existing.details.push(`Ajuste ${incident.type}: ${isExpense ? '-' : '+'}${formatCOP(amount)}`);
        totalsMap.set(dateStr, existing);
    });

    return Array.from(totalsMap.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [sales, layaways, incidents, activeStoreId, selectedMonth, selectedYear, stores]);

  const hasMismatches = useMemo(() => {
    return dailySystemTotals.some(item => {
        const cashRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_cash_${item.date}`);
        const qrRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_qr_${item.date}`);
        const addiRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_addi_${item.date}`);
        const sisteRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_sistecredito_${item.date}`);
        
        return (cashRecord && Math.abs(cashRecord.amount - item.cash) > 0.1) ||
               (qrRecord && Math.abs(qrRecord.amount - item.qr) > 0.1) ||
               (addiRecord && Math.abs(addiRecord.amount - item.addi) > 0.1) ||
               (sisteRecord && Math.abs(sisteRecord.amount - item.sistecredito) > 0.1);
    });
  }, [dailySystemTotals, records, activeStoreId]);

  const syncAllMismatches = async () => {
    if (saveInFlightRef.current) return;
    if (!window.confirm('¿Deseas actualizar todos los cierres que tienen diferencias con el sistema para este mes?')) return;
    saveInFlightRef.current = true;
    setIsSavingReconciliation(true);
    try {
      const batch = writeBatch(db);
      let count = 0;

      dailySystemTotals.forEach(item => {
          const checkAndUpdate = (type: AccountType, amount: number, idPrefix?: string) => {
              const recordId = `daily_auto_${activeStoreId}_${idPrefix || type}_${item.date}`;
              const existing = records.find(r => r.id === recordId);
              if (existing && Math.abs(existing.amount - amount) > 0.1) {
                  const updatedFields = { 
                      amount: amount,
                      description: `Cierre Diario ${idPrefix === 'addi' ? 'Addi' : (idPrefix === 'sistecredito' ? 'Sistecredito' : getAccountName(type))} (${item.date}) [SINCRONIZADO]`
                  };
                  batch.update(doc(db, 'financialRecords', recordId), updatedFields);

                  const historyRef = doc(collection(db, 'financialRecordsHistory'));
                  batch.set(historyRef, {
                      id: historyRef.id,
                      companyId,
                      recordId: recordId,
                      action: 'update',
                      timestamp: new Date().toISOString(),
                      changedBy: currentUser.name,
                      previousState: existing,
                      newState: { ...existing, ...updatedFields },
                      storeId: activeStoreId,
                      accountType: type
                  });
                  count++;
              }
          };

          checkAndUpdate('cash', item.cash);
          checkAndUpdate('qr', item.qr);
          checkAndUpdate('qr', item.addi, 'addi');
          checkAndUpdate('qr', item.sistecredito, 'sistecredito');
      });

      if (count > 0) {
          await batch.commit();
          alert(`${count} registros actualizados correctamente.`);
      } else {
          alert("No se encontraron diferencias para actualizar.");
      }
    } catch (error) {
      console.error("Error syncing mismatches:", error);
      alert("Error al sincronizar los registros.");
    } finally {
      saveInFlightRef.current = false;
      setIsSavingReconciliation(false);
    }
  };

  const getAccountName = (type: AccountType): string => {
    if (type === 'addi') return 'Addi';
    if (type === 'sistecredito') return 'Sistecredito';
    if (activeStore?.accountNames?.[type as any]) return (activeStore.accountNames as any)[type];
    if (type === 'cash') return 'Efectivo';
    if (type === 'qr') return 'Bancolombia (QR)';
    return 'Bancos';
  };

  const handleOpenEditNames = () => {
    setTempAccountNames({
        cash: activeStore?.accountNames?.cash || 'Efectivo',
        qr: activeStore?.accountNames?.qr || 'Bancolombia (QR)',
        addi: activeStore?.accountNames?.addi || 'Addi'
    });
    setTempInitialBalances({
        cash: activeStore?.initialBalances?.cash || 0,
        qr: activeStore?.initialBalances?.qr || 0,
        addi: activeStore?.initialBalances?.addi || 0,
        sistecredito: (activeStore?.initialBalances as any)?.sistecredito || 0
    });
    setIsEditingNames(true);
  };

  const handleSaveAccountNames = async () => {
    if (!activeStoreId) return;
    try {
        await updateDoc(doc(db, 'stores', activeStoreId), {
            accountNames: tempAccountNames,
            initialBalances: tempInitialBalances
        });
        setIsEditingNames(false);
    } catch (error) {
        console.error("Error saving account settings:", error);
        alert("Error al guardar los ajustes de la sede.");
    }
  };

  const confirmDailyTotal = async (dateStr: string, amount: number, accountType: AccountType, transaction?: TransactionDetail, idPrefix?: string) => {
    if (saveInFlightRef.current) return;
    const bucket: AccountType = (idPrefix as AccountType) || accountType;
    const recordId = transaction 
        ? `trans_auto_${transaction.id}`
        : `daily_auto_${activeStoreId}_${idPrefix || accountType}_${dateStr}`;
    
    const existing = allRecords.find(r => r.id === recordId);

    if (!existing) {
        if (!transaction) {
            const dailyItem = dailySystemTotals.find(d => d.date === dateStr);
            const hasIndividual = dailyItem?.transactions[bucket]?.some(t => allRecords.some(r => r.id === `trans_auto_${t.id}`));
            if (hasIndividual) {
                alert('Ya existen transacciones individuales conciliadas para este día y medio de pago. Concilia las transacciones restantes individualmente o elimina las individuales para usar el cierre diario.');
                return;
            }
        } else {
            const dailyId = `daily_auto_${activeStoreId}_${idPrefix || accountType}_${dateStr}`;
            if (allRecords.some(r => r.id === dailyId)) {
                alert('Ya existe un cierre diario conciliado para este día y medio de pago. Elimina el cierre diario antes de conciliar transacciones individuales.');
                return;
            }
        }
    }
    
    saveInFlightRef.current = true;
    setIsSavingReconciliation(true);
    try {
      if (existing) {
          const amountDiffers = Math.abs(existing.amount - amount) > 0.1;
          // Si el monto o la cuenta cambiaron, permitimos actualizar el registro
          if (amountDiffers || (existing.accountType !== accountType && !idPrefix)) {
              const diffMsg = amountDiffers
                  ? `El monto del sistema (${formatCOP(amount)}) es diferente al conciliado (${formatCOP(existing.amount)}).`
                  : `La cuenta del sistema (${accountType}) es diferente a la conciliada (${existing.accountType}).`;

              if (window.confirm(`${diffMsg} ¿Deseas actualizar el registro de conciliación?`)) {
                  const updatedFields = { 
                      amount: amount,
                      accountType: accountType,
                      description: transaction 
                          ? `${transaction.description} (${getAccountName(accountType)}) [ACTUALIZADO]`
                          : `Cierre Diario ${idPrefix === 'addi' ? 'Addi' : (idPrefix === 'sistecredito' ? 'Sistecredito' : getAccountName(accountType))} (${dateStr}) [ACTUALIZADO]`
                  };
                  const batch = writeBatch(db);
                  batch.update(doc(db, 'financialRecords', recordId), updatedFields);

                  const historyRef = doc(collection(db, 'financialRecordsHistory'));
                  batch.set(historyRef, {
                      id: historyRef.id,
                      companyId,
                      recordId: recordId,
                      action: 'update',
                      timestamp: new Date().toISOString(),
                      changedBy: currentUser.name,
                      previousState: existing,
                      newState: { ...existing, ...updatedFields },
                      storeId: activeStoreId,
                      accountType: accountType
                  });
                  await batch.commit();
              }
              return;
          }
          
          if (transaction) {
              alert("Esta transacción ya fue conciliada y coincide con el sistema.");
              return;
          }
          
          alert("Este total diario ya fue conciliado y coincide con el sistema."); 
          return; 
      }

      let typeLabel = idPrefix === 'addi' ? 'Addi' : (idPrefix === 'sistecredito' ? 'Sistecredito' : getAccountName(accountType));
      const dateTime = transaction ? `${dateStr}T${transaction.time}:00` : `${dateStr}T23:59:59`;
      const description = transaction 
          ? `${transaction.description} (${typeLabel})`
          : `Cierre Diario ${typeLabel} (${dateStr})`;

      const newRecord: FinancialRecord = { 
          id: recordId, 
          companyId,
          date: dateTime, 
          storeId: activeStoreId, 
          accountType: accountType as any, 
          amount: amount, 
          type: 'income_sales', 
          description: description, 
          subCategory: transaction ? 'Venta Individual' : (idPrefix === 'addi' ? 'Cierre Addi' : (idPrefix === 'sistecredito' ? 'Cierre Sistecredito' : 'Cierre Diario')), 
          registeredBy: currentUser.name, 
          isConfirmed: true, 
          affectsCashBalance: true 
      };
      const dailyItem = !transaction ? dailySystemTotals.find(d => d.date === dateStr) : undefined;
      const individualRefs = !transaction ? (dailyItem?.transactions[bucket] || []).map(t => doc(db, 'financialRecords', `trans_auto_${t.id}`)) : [];
      const dailyId = `daily_auto_${activeStoreId}_${idPrefix || accountType}_${dateStr}`;
      const recordRef = doc(db, 'financialRecords', recordId);
      const historyRef = doc(collection(db, 'financialRecordsHistory'));

      await runTransaction(db, async tx => {
          const recordSnap = await tx.get(recordRef);
          if (recordSnap.exists()) {
              throw new Error(transaction
                  ? 'Esta transacción ya fue conciliada por otra sesión. Actualiza la vista.'
                  : 'Este total diario ya fue conciliado por otra sesión. Actualiza la vista.');
          }
          if (!transaction) {
              for (let offset = 0; offset < individualRefs.length; offset += 20) {
                  const snaps = await Promise.all(individualRefs.slice(offset, offset + 20).map(ref => tx.get(ref)));
                  if (snaps.some(snap => snap.exists())) {
                      throw new Error('Ya existen transacciones individuales conciliadas para este día y medio de pago. Concilia las transacciones restantes individualmente o elimina las individuales para usar el cierre diario.');
                  }
              }
          } else {
              const dailySnap = await tx.get(doc(db, 'financialRecords', dailyId));
              if (dailySnap.exists()) {
                  throw new Error('Ya existe un cierre diario conciliado para este día y medio de pago. Elimina el cierre diario antes de conciliar transacciones individuales.');
              }
          }
          tx.set(recordRef, newRecord);
          tx.set(historyRef, {
              id: historyRef.id,
              companyId,
              recordId: recordId,
              action: 'create',
              timestamp: new Date().toISOString(),
              changedBy: currentUser.name,
              newState: newRecord,
              storeId: activeStoreId,
              accountType: accountType
          });
      });
    } catch (error) {
      console.error('Error confirming daily total:', error);
      alert(error instanceof Error ? error.message : 'Error al registrar la conciliación.');
    } finally {
      saveInFlightRef.current = false;
      setIsSavingReconciliation(false);
    }
  };

  const initialBalanceValue = useMemo(() => {
    if (!activeStore || !activeStore.initialBalances) return 0;
    return activeStore.initialBalances[activeTab] || 0;
  }, [activeStore, activeTab]);

  const filteredRecords = useMemo(() => {
    const search = searchTerm.toLowerCase();
    const start = ledgerStartDate ? new Date(ledgerStartDate + 'T00:00:00').getTime() : null;
    const end = ledgerEndDate ? new Date(ledgerEndDate + 'T23:59:59').getTime() : null;
    return (ledger.indexed ? ledger.accountRows : records).filter(r => {
        if (r.accountType !== activeTab) return false;
        if (financeTypeFilter === 'income' && r.amount <= 0) return false;
        if (financeTypeFilter === 'expense' && r.amount >= 0) return false;
        if (search && !(r.description || '').toLowerCase().includes(search) &&
            !(r.subCategory || '').toLowerCase().includes(search)) return false;
        if (start === null && end === null) return true;
        const date = new Date(r.date).getTime();
        return (start === null || date >= start) && (end === null || date <= end);
    });
  }, [records, activeTab, searchTerm, ledgerStartDate, ledgerEndDate, financeTypeFilter, ledger.indexed, ledger.accountRows]);

  const currentBalance = useMemo(() => {
      if (ledger.indexed) return initialBalanceValue + (ledger.summary?.accounts[activeTab] || 0);
      // El saldo real se calcula siempre sobre TODOS los registros de la cuenta para ser consistente
      const recordsSum = records
        .filter(r => r.accountType === activeTab && r.affectsCashBalance !== false)
        .reduce((sum, r) => sum + r.amount, 0);
      return initialBalanceValue + recordsSum;
  }, [records, activeTab, initialBalanceValue, ledger.indexed, ledger.summary]);

  // Totales visibles (para el pie de tabla)
  const visibleTotals = useMemo(() => {
    return filteredRecords.reduce((acc, r) => {
        if (r.amount > 0) acc.income += r.amount;
        else acc.expense += Math.abs(r.amount);
        acc.net += r.amount;
        return acc;
    }, { income: 0, expense: 0, net: 0 });
  }, [filteredRecords]);

  const recordsWithBalance = useMemo(() => {
    if (ledger.indexed) {
      let rolling = currentBalance - (ledger.accountNewerTotal || 0);
      const balances = new Map<string, number>();
      for (const record of ledger.accountRows) {
        balances.set(record.id, rolling);
        if (record.affectsCashBalance !== false) rolling -= record.amount;
      }
      return filteredRecords.filter(record => balances.has(record.id)).map(record => ({ ...record, saldo: balances.get(record.id)! }));
    }
    // records is already sorted newest-first. Reverse once for the running balance,
    // avoiding two date-parsing sorts every time a reconciliation entry is saved.
    const balanceMap = new Map<string, number>();
    let rolling = initialBalanceValue;
    for (let i = records.length - 1; i >= 0; i--) {
      const record = records[i];
      if (record.accountType !== activeTab) continue;
      if (record.affectsCashBalance !== false) rolling += record.amount;
      balanceMap.set(record.id, rolling);
    }

    // filteredRecords retains the same newest-first order as records.
    return filteredRecords.map(record => ({ ...record, saldo: balanceMap.get(record.id) ?? 0 }));
  }, [filteredRecords, records, activeTab, initialBalanceValue, ledger.indexed, ledger.accountRows, ledger.accountNewerTotal, currentBalance]);

  const [ledgerPage, setLedgerPage] = useState(0);
  useEffect(() => { setLedgerPage(0); }, [activeStoreId, activeTab, searchTerm, ledgerStartDate, ledgerEndDate, financeTypeFilter, ledger.indexed]);
  const maxLedgerPage = Math.max(0, Math.ceil(recordsWithBalance.length / LEDGER_PAGE_SIZE) - 1);
  const pageIndex = Math.min(ledgerPage, maxLedgerPage);
  const displayedRecords = recordsWithBalance.slice(pageIndex * LEDGER_PAGE_SIZE, (pageIndex + 1) * LEDGER_PAGE_SIZE);
  useEffect(() => {
    if (ledger.indexed && expandedDebtStoreId) ledger.loadPeerPage(expandedDebtStoreId).catch(() => setSaveStatus({ state: 'error', message: 'No se pudo cargar el historial del cruce.' }));
  }, [activeStoreId, expandedDebtStoreId, ledger.indexed, ledger.summary?.revision]);

  // Estadísticas estilo Excel para movimientos seleccionados
  const selectedStats = useMemo(() => {
    if (selectedRecordIds.size === 0) return null;
    const selectedList = recordsWithBalance.filter(r => selectedRecordIds.has(r.id));
    if (selectedList.length === 0) return null;

    let sum = 0;
    let positiveSum = 0;
    let negativeSum = 0;
    const count = selectedList.length;

    selectedList.forEach(r => {
      sum += r.amount;
      if (r.amount > 0) positiveSum += r.amount;
      else negativeSum += Math.abs(r.amount);
    });

    const average = count > 0 ? sum / count : 0;

    return {
      count,
      sum,
      positiveSum,
      negativeSum,
      average,
      records: selectedList
    };
  }, [selectedRecordIds, recordsWithBalance]);

  const isAllVisibleSelected = recordsWithBalance.length > 0 && recordsWithBalance.every(r => selectedRecordIds.has(r.id));
  const isSomeVisibleSelected = recordsWithBalance.some(r => selectedRecordIds.has(r.id)) && !isAllVisibleSelected;

  const handleToggleSelectAll = () => {
    if (isAllVisibleSelected) {
      setSelectedRecordIds(prev => {
        const next = new Set(prev);
        recordsWithBalance.forEach(r => next.delete(r.id));
        return next;
      });
    } else {
      setSelectedRecordIds(prev => {
        const next = new Set(prev);
        recordsWithBalance.forEach(r => next.add(r.id));
        return next;
      });
    }
  };

  const handleToggleSelectRecord = (recordId: string) => {
    setSelectedRecordIds(prev => {
      const next = new Set(prev);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  };

  const handleCopySum = () => {
    if (!selectedStats) return;
    try {
      navigator.clipboard?.writeText(String(selectedStats.sum));
      setCopiedSum(true);
      setTimeout(() => setCopiedSum(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleExportAccountExcel = async (customRecords?: any[], customFilenamePrefix?: string) => {
    let exportRows = customRecords || recordsWithBalance;
    if (ledger.indexed && !customRecords) {
      try {
        const result = await ledger.readAccount();
        let rolling = currentBalance - result.newerTotal;
        exportRows = result.rows.map(record => { const row = { ...record, saldo: rolling }; if (record.affectsCashBalance !== false) rolling -= record.amount; return row; }).filter(r => {
          const date = getLocalDateString(r.date);
          const search = searchTerm.toLowerCase();
          return (!ledgerStartDate || date >= ledgerStartDate) && (!ledgerEndDate || date <= ledgerEndDate) &&
            (financeTypeFilter === 'all' || (financeTypeFilter === 'income' ? r.amount > 0 : r.amount < 0)) &&
            (!search || (r.description || '').toLowerCase().includes(search) || (r.subCategory || '').toLowerCase().includes(search));
        });
      } catch { setSaveStatus({ state: 'error', message: 'No se pudo completar la exportación del libro.' }); return; }
    }
    const listToExport = selectAnalyticsRows<any>('financialRecords', exportRows, { companyId, storeIds: new Set(scope.storeIds.has(activeStoreId) ? [activeStoreId] : []) });
    if (listToExport.length === 0) {
      alert("No hay movimientos para exportar en esta cuenta.");
      return;
    }

    const activeStoreName = activeStore?.name || 'Local Actual';
    const accountLabel = getAccountName(activeTab);
    const dateFormatted = getLocalDateString(new Date());
    const isFiltered = !!(ledgerStartDate || ledgerEndDate || searchTerm || financeTypeFilter !== 'all');
    const filterTag = isFiltered && !customFilenamePrefix ? '_filtrado' : '';
    const prefix = customFilenamePrefix || `movimientos_${accountLabel.toLowerCase().replace(/[^a-zA-Z0-9]/g, '_')}_${activeStoreName.replace(/[^a-zA-Z0-9]/g, '_')}${filterTag}`;
    const cleanFileName = `${prefix}_${dateFormatted}.csv`;

    let sumTotal = 0;
    let sumIncome = 0;
    let sumExpense = 0;
    listToExport.forEach(r => {
      sumTotal += r.amount;
      if (r.amount > 0) sumIncome += r.amount;
      else sumExpense += Math.abs(r.amount);
    });

    const csvRows: string[] = [
      `"LIBRO MAYOR DE CUENTA - REPORTE DE MOVIMIENTOS"`,
      `"Sede:",${escapeCsvValue(activeStoreName)}`,
      `"Cuenta:",${escapeCsvValue(accountLabel)}`,
      `"Fecha de Exportación:",${escapeCsvValue(new Date().toLocaleString())}`,
      `"Saldo Inicial Apertura:",${initialBalanceValue}`,
      `"Saldo Actual de la Cuenta:",${currentBalance}`,
      `"Total Ingresos:",${sumIncome}`,
      `"Total Gastos:",${sumExpense}`,
      `"Neto Movimientos Exportados:",${sumTotal}`,
      `"Filtro Fechas:",${escapeCsvValue((ledgerStartDate || 'Inicio') + ' a ' + (ledgerEndDate || 'Hoy'))}`,
      `"Filtro Búsqueda:",${escapeCsvValue(searchTerm || 'Ninguno')}`,
      `"Filtro Tipo:",${escapeCsvValue(financeTypeFilter === 'all' ? 'Todos' : (financeTypeFilter === 'income' ? 'Solo Ingresos' : 'Solo Gastos'))}`,
      `"Cantidad de Registros:",${listToExport.length}`,
      `""`,
      [
        'Fecha',
        'Hora',
        'Sede',
        'Cuenta',
        'Tipo de Movimiento',
        'Concepto / Descripción',
        'Subcategoría',
        'Monto ($)',
        'Monto Formateado',
        'Saldo Acumulado ($)',
        'Saldo Formateado',
        'Cruce con Otra Sede',
        'Afecta Saldo de Caja',
        'Registrado Por',
        'ID Movimiento'
      ].map(escapeCsvValue).join(',')
    ];

    const chronological = [...listToExport].sort((a, b) => 
      new Date(a.date).getTime() - new Date(b.date).getTime() || a.id.localeCompare(b.id)
    );

    chronological.forEach(r => {
      const timeStr = r.date.includes('T') ? r.date.split('T')[1]?.slice(0, 5) : '--:--';
      const dateStr = getLocalDateString(r.date);
      const isPositive = r.amount >= 0;
      const typeLabel = r.type === 'initial_balance' ? 'Apertura' : (isPositive ? 'Ingreso (+)' : 'Gasto (-)');
      const debtStore = r.debtStoreId ? (filteredStores.find(s => s.id === r.debtStoreId)?.name || 'Otra Sede') : 'N/A';
      const affectsBalance = r.affectsCashBalance !== false ? 'Sí' : 'No';

      const row = [
        escapeCsvValue(dateStr),
        escapeCsvValue(timeStr),
        escapeCsvValue(activeStoreName),
        escapeCsvValue(accountLabel),
        escapeCsvValue(typeLabel),
        escapeCsvValue(r.description || ''),
        escapeCsvValue(r.subCategory || 'Varios'),
        r.amount,
        escapeCsvValue(formatCOP(r.amount)),
        r.saldo !== undefined ? r.saldo : '',
        escapeCsvValue(r.saldo !== undefined ? formatCOP(r.saldo) : ''),
        escapeCsvValue(debtStore),
        escapeCsvValue(affectsBalance),
        escapeCsvValue(r.registeredBy || 'Sistema'),
        escapeCsvValue(r.id)
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', cleanFileName);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  const handleAddRow = () => {
    if (saveInFlightRef.current) return;
    const lastEntry = manualEntries[manualEntries.length - 1];
    const date = lastEntry ? lastEntry.date : getLocalDateString(new Date());
    const time = lastEntry ? lastEntry.time : new Date().toTimeString().slice(0, 5);

    setManualEntries([...manualEntries, {
        tempId: crypto.randomUUID(),
        date: date,
        time: time,
        amount: '',
        cruceAmount: '',
        description: '',
        accountType: activeTab,
        subCategory: '',
        debtStoreId: '',
        mirrorCategory: '',
        physicalStoreId: activeStoreId 
    }]);
  };

  const handleDuplicateRow = (tempId: string) => {
    if (saveInFlightRef.current) return;
    const index = manualEntries.findIndex(e => e.tempId === tempId);
    if (index === -1) return;
    
    const entryToClone = manualEntries[index];
    const newEntries = [...manualEntries];
    newEntries.splice(index + 1, 0, {
        ...entryToClone,
        tempId: crypto.randomUUID(),
    });
    
    setManualEntries(newEntries);
  };

  const initiateSettlement = (targetStoreId: string, targetStoreName: string, amount: number, sourceAccount: AccountType, history: FinancialRecord[]) => {
      const dates = [...new Set(history.map(h => getLocalDateString(h.date)))].sort().join(', ');
      setPaymentSummary({
          operationId: crypto.randomUUID(),
          date: new Date().toISOString(),
          targetStoreId,
          targetStoreName,
          amount,
          sourceAccount,
          debtReferenceDates: dates || 'saldo consolidado',
          history
      });
  };

  const handleConfirmSettlement = async () => {
      if (!paymentSummary || saveInFlightRef.current) return;
      saveInFlightRef.current = true;
      setIsSavingReconciliation(true);
      setSaveStatus({ state: 'saving', message: 'Registrando pago entre sedes…' });
      const { targetStoreId, targetStoreName, amount, sourceAccount, debtReferenceDates } = paymentSummary;
      try {
          if (!Number.isFinite(amount) || amount <= 0 || !scope.storeIds.has(targetStoreId) || targetStoreId === activeStoreId) throw new Error('Revisa el monto y las sedes del pago.');
          const batch = writeBatch(db);
          const activeStoreName = activeStore?.name || 'Local Actual';
          const nowIso = paymentSummary.date;
          const mainRef = draftRef('financialRecords', `${paymentSummary.operationId}_main`);
          const mirrorRef = draftRef('financialRecords', `${paymentSummary.operationId}_mirror`);
          const mainRecord: FinancialRecord = { id: mainRef.id, date: nowIso, storeId: activeStoreId, accountType: sourceAccount, amount: -amount, type: 'expense', description: `Cruce ${targetStoreName}: Pago deuda ref. ${debtReferenceDates}`, subCategory: 'Cruce Sedes', registeredBy: currentUser.name, isConfirmed: true, debtStoreId: targetStoreId, affectsCashBalance: true };
          const mirrorRecord: FinancialRecord = { id: mirrorRef.id, date: nowIso, storeId: targetStoreId, accountType: sourceAccount, amount: amount, type: 'income_manual', description: `Cruce ${activeStoreName}: Recibo pago deuda ref. ${debtReferenceDates}`, subCategory: 'Cruce Sedes', registeredBy: `${currentUser.name} (vía ${activeStoreName})`, isConfirmed: true, debtStoreId: activeStoreId, relatedRecordId: mainRef.id, affectsCashBalance: true };
          mainRecord.relatedRecordId = mirrorRef.id;
          
          batch.set(mainRef, mainRecord); 
          batch.set(mirrorRef, mirrorRecord);

          // Log history
          const hMainRef = draftRef('financialRecordsHistory', `${paymentSummary.operationId}_main_audit`);
          batch.set(hMainRef, {
              id: hMainRef.id,
              recordId: mainRef.id,
              action: 'create',
              timestamp: nowIso,
              changedBy: currentUser.name,
              newState: cleanObject(mainRecord),
              storeId: activeStoreId,
              accountType: sourceAccount
          });

          const hMirrorRef = draftRef('financialRecordsHistory', `${paymentSummary.operationId}_mirror_audit`);
          batch.set(hMirrorRef, {
              id: hMirrorRef.id,
              recordId: mirrorRef.id,
              action: 'create',
              timestamp: nowIso,
              changedBy: `${currentUser.name} (vía ${activeStoreName})`,
              newState: cleanObject(mirrorRecord),
              storeId: targetStoreId,
              accountType: sourceAccount
          });

          await batch.commit();
          setPaymentSummary(null);
          setSaveStatus({ state: 'saved', message: 'Pago confirmado en ambas sedes.' });
      } catch (error) { setSaveStatus({ state: 'error', message: error instanceof Error ? error.message : 'No se confirmó el pago. Puedes reintentarlo con el mismo borrador.' }); }
      finally { saveInFlightRef.current = false; setIsSavingReconciliation(false); }
  };

  const parseInputToNumber = (val: string) => val.replace(/[^0-9-]/g, '');
  const formatInputDisplay = (val: string) => {
      if (!val) return '';
      if (val === '-') return '-';
      const num = parseInt(val, 10);
      if (isNaN(num)) return '';
      return num.toLocaleString('es-CO');
  };

  const handleUpdateEntryField = (tempId: string, field: keyof ManualEntry, value: any) => {
    if (saveInFlightRef.current) return;
    setManualEntries(previous => previous.map(e => {
        if (e.tempId === tempId) {
            let finalValue = value;
            if (field === 'amount' || field === 'cruceAmount') finalValue = parseInputToNumber(value);
            const updated = { ...e, [field]: finalValue };
            if (field === 'description') { const suggestedCat = autoCategorize(value); if (suggestedCat) updated.subCategory = suggestedCat; }
            return updated;
        }
        return e;
    }));
  };

  const adjustEntryDate = (tempId: string, days: number) => {
      setManualEntries(previous => previous.map(e => {
          if (e.tempId === tempId) {
              const d = new Date(e.date + 'T12:00:00');
              d.setDate(d.getDate() + days);
              return { ...e, date: getLocalDateString(d) };
          }
          return e;
      }));
  };

  const draftRef = (name: string, id: string) => doc(db, name, `fin_${encodeURIComponent(companyId)}_${encodeURIComponent(activeStoreId)}_${encodeURIComponent(id)}`);
  const handleSaveManualEntries = async () => {
    if (saveInFlightRef.current) return;
    if (manualEntries.length === 0) { alert("Agrega al menos un movimiento antes de procesar."); return; }
    const incompleteEntry = manualEntries.find(e => !e.amount.trim() || !e.description.trim());
    if (incompleteEntry) {
        if (!incompleteEntry.amount.trim() && !incompleteEntry.description.trim()) alert("Hay una fila vacía. Por favor, llénala o elimínala antes de procesar.");
        else if (!incompleteEntry.amount.trim()) alert(`Falta ingresar el MONTO para el movimiento: "${incompleteEntry.description}"`);
        else alert(`Falta ingresar la DESCRIPCIÓN para el movimiento de: ${formatCOP(parseFloat(incompleteEntry.amount))}`);
        return;
    }
    const invalid = manualEntries.find(entry => {
      const total = Number(entry.amount);
      if (!Number.isFinite(total) || !entry.date || !entry.time) return true;
      if (entry.cruceAmount) {
        const cruce = Number(entry.cruceAmount);
        if (!Number.isFinite(cruce)) return true;
        if (entry.debtStoreId && (cruce === 0 || Math.sign(cruce) !== Math.sign(total) || Math.abs(cruce) > Math.abs(total))) return true;
      }
      if (entry.debtStoreId && (!scope.storeIds.has(entry.debtStoreId) || entry.debtStoreId === activeStoreId)) return true;
      if (entry.debtStoreId && entry.physicalStoreId !== activeStoreId && entry.physicalStoreId !== entry.debtStoreId) return true;
      return false;
    });
    if (invalid) { alert('Revisa el monto, el valor del cruce (mismo signo y no mayor al total), la fecha y las dos sedes del cruce.'); return; }
    if (manualEntries.length > 60) { alert('Procesa máximo 60 filas por lote.'); return; }
    const saveTiming = beginDiagnosticPhase('Guardar conciliación: hasta confirmación en cliente');
    let saveFailed = true;
    let saveError: unknown;
    saveInFlightRef.current = true;
    setIsSavingReconciliation(true);
    setSaveStatus({ state: 'saving', message: 'Guardando movimientos…' });
    try {
    const batch = writeBatch(db);
    const activeStoreName = activeStore?.name || 'Local Actual';
    manualEntries.forEach(e => {
        const totalAmountVal = parseFloat(e.amount);
        const cruceAmountVal = e.cruceAmount ? parseFloat(e.cruceAmount) : totalAmountVal;
        const localAmountVal = totalAmountVal - cruceAmountVal;
        const dateTime = `${e.date}T${e.time}:00`;
        const activeStoreName = activeStore?.name || 'Local Actual';
        const targetStoreName = e.debtStoreId ? filteredStores.find(s => s.id === e.debtStoreId)?.name || 'Otra Sede' : '';

        // 1. Registro Local (si hay remanente)
        if (localAmountVal !== 0 || !e.debtStoreId) {
            const localRef = draftRef('financialRecords', `${e.tempId}_local`);
            const localRecord: FinancialRecord = { 
                id: localRef.id, 
                date: dateTime, 
                storeId: activeStoreId, 
                accountType: e.accountType as any, 
                amount: e.debtStoreId ? localAmountVal : totalAmountVal, 
                type: (e.debtStoreId ? localAmountVal : totalAmountVal) < 0 ? 'expense' : 'income_manual', 
                description: e.description, 
                subCategory: e.subCategory || 'Manual', 
                registeredBy: currentUser.name, 
                isConfirmed: true, 
                affectsCashBalance: true 
            };
            batch.set(localRef, cleanObject(localRecord));

            const historyRef = draftRef('financialRecordsHistory', `${e.tempId}_local_audit`);
            batch.set(historyRef, {
                id: historyRef.id,
                recordId: localRef.id,
                action: 'create',
                timestamp: new Date().toISOString(),
                changedBy: currentUser.name,
                newState: cleanObject(localRecord),
                storeId: activeStoreId,
                accountType: e.accountType
            });
        }

        // 2. Registro de Cruce (si hay deuda)
        if (e.debtStoreId && cruceAmountVal !== 0) {
            const mainRef = draftRef('financialRecords', `${e.tempId}_main`);
            const mirrorRef = draftRef('financialRecords', `${e.tempId}_mirror`);
            
            const mainSubCategory = e.subCategory === 'Cruce Sedes' ? 'Cruce Sedes' : `Cruce ${targetStoreName}`;
            const affectsMainBalance = e.physicalStoreId === activeStoreId;

            const mainDescription = e.description 
                ? `Cruce ${targetStoreName}: ${e.description}` 
                : `Cruce ${targetStoreName}`;

            const mainRecord: FinancialRecord = { 
                id: mainRef.id, 
                date: dateTime, 
                storeId: activeStoreId, 
                accountType: e.accountType as any, 
                amount: cruceAmountVal, 
                type: cruceAmountVal < 0 ? 'expense' : 'income_manual', 
                description: mainDescription, 
                subCategory: mainSubCategory, 
                registeredBy: currentUser.name, 
                isConfirmed: true, 
                affectsCashBalance: affectsMainBalance, 
                debtStoreId: e.debtStoreId,
                relatedRecordId: mirrorRef.id
            };
            batch.set(mainRef, cleanObject(mainRecord));

            const mainHistoryRef = draftRef('financialRecordsHistory', `${e.tempId}_main_audit`);
            batch.set(mainHistoryRef, {
                id: mainHistoryRef.id,
                recordId: mainRef.id,
                action: 'create',
                timestamp: new Date().toISOString(),
                changedBy: currentUser.name,
                newState: cleanObject(mainRecord),
                storeId: activeStoreId,
                accountType: e.accountType
            });

            const isPureTransfer = !e.subCategory || e.subCategory === 'Cruce Sedes' || e.subCategory === 'Préstamo a Sede' || (e.subCategory && e.subCategory.toLowerCase().startsWith('cruce'));
            const mirrorAmount = isPureTransfer ? -cruceAmountVal : cruceAmountVal;
            const affectsMirrorBalance = e.physicalStoreId === e.debtStoreId;
            const mirrorDescription = e.description ? `Cruce ${activeStoreName}: ${e.description}` : `Cruce ${activeStoreName}`;
            
            const mirrorSubCategory = isPureTransfer 
                ? (e.subCategory === 'Cruce Sedes' ? 'Cruce Sedes' : `Cruce ${activeStoreName}`)
                : (e.subCategory || 'Varios');
            
            const mirrorRecord = { 
                id: mirrorRef.id, 
                date: dateTime, 
                storeId: e.debtStoreId, 
                accountType: e.accountType as any, 
                amount: mirrorAmount, 
                type: mirrorAmount < 0 ? 'expense' : 'income_manual', 
                description: mirrorDescription, 
                subCategory: mirrorSubCategory, 
                registeredBy: `${currentUser.name} (vía ${activeStoreName})`, 
                isConfirmed: true, 
                debtStoreId: activeStoreId, 
                relatedRecordId: mainRef.id, 
                affectsCashBalance: affectsMirrorBalance 
            };
            batch.set(mirrorRef, cleanObject(mirrorRecord));

            const mirrorHistoryRef = draftRef('financialRecordsHistory', `${e.tempId}_mirror_audit`);
            batch.set(mirrorHistoryRef, {
                id: mirrorHistoryRef.id,
                recordId: mirrorRef.id,
                action: 'create',
                timestamp: new Date().toISOString(),
                changedBy: `${currentUser.name} (vía ${activeStoreName})`,
                newState: cleanObject(mirrorRecord),
                storeId: e.debtStoreId,
                accountType: e.accountType
            });
        }
    });
      await batch.commit();
      setShowAddModal(false);
      setManualEntries([]);
      setSaveStatus({ state: 'saved', message: 'Movimientos confirmados.' });
      saveFailed = false;
    } catch (error) {
      setShowAddModal(true);
      saveError = error;
      console.error('Error saving reconciliation entries:', error);
      setSaveStatus({ state: 'error', message: `${error instanceof Error ? error.message : 'No se confirmó el guardado.'}${safeDiagnosticErrorCode(error) ? ` (Código: ${safeDiagnosticErrorCode(error)})` : ''} Conservamos el borrador para revisarlo o reintentarlo.` });
    } finally {
      finishDiagnosticPhase(saveTiming, saveFailed, saveError);
      saveInFlightRef.current = false;
      setIsSavingReconciliation(false);
    }
  };

  const editingOriginalRef = useRef<FinancialRecord | null>(null);
  const handleOpenEdit = (record: FinancialRecord) => {
      if (saveInFlightRef.current) return;
      editingOriginalRef.current = record;
      const datePart = getLocalDateString(record.date);
      const timePart = record.date.includes('T') ? record.date.split('T')[1]?.slice(0, 5) : '12:00';
      setEditingRecord({
          ...record,
          amountString: record.amount.toString(),
          dateString: datePart,
          timeString: timePart
      });
  };

  const handleUpdateSingleRecord = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!editingRecord || saveInFlightRef.current) return;
      saveInFlightRef.current = true;
      setIsSavingReconciliation(true);
      setSaveStatus({ state: 'saving', message: 'Guardando el cambio…' });
      try {
      const { amountString, timeString, dateString, ...recordToSave } = editingRecord;
      if ('saldo' in recordToSave) delete (recordToSave as any).saldo;
      const amountVal = parseFloat(amountString || '0');
      const dateTime = `${dateString || getLocalDateString(new Date())}T${timeString || '12:00'}:00`;
      recordToSave.date = dateTime; recordToSave.amount = amountVal;

      const originalRecord = editingOriginalRef.current;
      const batch = writeBatch(db);
      batch.set(doc(db, 'financialRecords', recordToSave.id), recordToSave, { merge: true });

      if (originalRecord) {
          const historyRef = doc(collection(db, 'financialRecordsHistory'));
          batch.set(historyRef, {
              id: historyRef.id,
              recordId: recordToSave.id,
              action: 'update',
              timestamp: new Date().toISOString(),
              changedBy: currentUser.name,
              previousState: originalRecord,
              newState: recordToSave,
              storeId: recordToSave.storeId || activeStoreId,
              accountType: recordToSave.accountType
          });
      }

      await batch.commit();
      setEditingRecord(null);
      setSaveStatus({ state: 'saved', message: 'Cambio confirmado.' });
      } catch (error) {
          setSaveStatus({ state: 'error', message: error instanceof Error ? error.message : 'No se confirmó el cambio. El formulario conserva tus datos.' });
      } finally {
          saveInFlightRef.current = false;
          setIsSavingReconciliation(false);
      }
  };

  // Cada eliminación se controla por ID: una confirmación lenta no bloquea las demás.
  // Diagnóstico local: no genera consultas ni escrituras adicionales.
  const deletionMetricsRef = useRef<Map<string, { startedAt: number; commitAt?: number }>>(new Map());
  useEffect(() => {
      for (const [id, metric] of deletionMetricsRef.current) {
          if (rawAllRecords.some(record => record.id === id)) continue;
          if (metric.commitAt !== undefined) {
              console.info('[Conciliación][diagnóstico] Registro ausente tras sincronización', {
                  id, totalMs: Math.round(performance.now() - metric.startedAt),
                  afterCommitMs: Math.round(performance.now() - metric.commitAt),
                  loadedRecords: rawAllRecords.length, storeRecords: records.length
              });
              deletionMetricsRef.current.delete(id);
          }
      }
  }, [rawAllRecords, records.length]);
  const pendingDeletionIdsRef = useRef<Set<string>>(new Set());
  const handleDeleteRecord = (record: FinancialRecord) => {
      if (!pendingDeletionIdsRef.current.has(record.id)) setRecordToDelete(record);
  };

  const confirmDelete = async () => {
      if (!recordToDelete || saveInFlightRef.current || pendingDeletionIdsRef.current.has(recordToDelete.id)) return;
      saveInFlightRef.current = true;
      setIsSavingReconciliation(true);
      setSaveStatus({ state: 'saving', message: 'Eliminando el movimiento…' });
      const target = recordToDelete;
      pendingDeletionIdsRef.current.add(target.id);
      const startedAt = performance.now();
      const loadedRecords = rawAllRecords.length;
      const storeRecords = records.length;
      deletionMetricsRef.current.set(target.id, { startedAt });
      console.info('[Conciliación][diagnóstico] Inicio eliminación', { loadedRecords, storeRecords, visibleRecords: filteredRecords.length });
      setRecordToDelete(null);

      requestAnimationFrame(() => requestAnimationFrame(() => {
          console.info('[Conciliación][diagnóstico] Interfaz actualizada', { id: target.id, elapsedMs: Math.round(performance.now() - startedAt), loadedRecords, storeRecords });
      }));
      try {
          const batch = writeBatch(db);
          const historyRef = doc(collection(db, 'financialRecordsHistory'));
          batch.set(historyRef, {
              id: historyRef.id,
              recordId: target.id,
              action: 'delete',
              timestamp: new Date().toISOString(),
              changedBy: currentUser.name,
              previousState: target,
              storeId: target.storeId || activeStoreId,
              accountType: target.accountType
          });
          batch.delete(doc(db, 'financialRecords', target.id));
          await batch.commit();
          const commitAt = performance.now();
          const metric = deletionMetricsRef.current.get(target.id);
          if (metric) metric.commitAt = commitAt;
          setSaveStatus({ state: 'saved', message: 'Eliminación confirmada.' });
          console.info('[Conciliación][diagnóstico] Firebase confirmó eliminación', { id: target.id, durationMs: Math.round(commitAt - startedAt), loadedRecords, storeRecords });
      } catch (error) {
          deletionMetricsRef.current.delete(target.id);
          console.error('[Conciliación][diagnóstico] Error al eliminar registro', { elapsedMs: Math.round(performance.now() - startedAt), error });
          setAllRecords(previous => previous.some(record => record.id === target.id) ? previous : [...previous, target]);
          setSaveStatus({ state: 'error', message: error instanceof Error ? error.message : 'No se pudo eliminar el movimiento.' });
      } finally {
          pendingDeletionIdsRef.current.delete(target.id);
          saveInFlightRef.current = false;
          setIsSavingReconciliation(false);
      }
  };

  const handleRestoreRecord = async (log: any) => {
      const confirmMsg = log.action === 'delete' 
          ? `¿Estás seguro de que deseas restaurar este registro? Se volverá a registrar exactamente como estaba en el libro de caja.`
          : `¿Estás seguro de que deseas volver este registro a su versión anterior? Esto revertirá los cambios hechos por ${log.changedBy}.`;
      if (!log.previousState) { alert("No hay estado anterior capturado para restaurar."); return; }
      if (saveInFlightRef.current || !window.confirm(confirmMsg)) return;
      saveInFlightRef.current = true;
      setIsSavingReconciliation(true);
      setSaveStatus({ state: 'saving', message: 'Restaurando movimiento…' });

      try {
          const recordId = log.recordId;
          const recordToRestore = log.previousState;
          if (!recordToRestore) {
              alert("No hay estado anterior capturado para restaurar.");
              return;
          }

          // Fetch the current record first to see if it still exists (and log current state as previousState in the restore log)
          const currentRecord = allRecords.find(r => r.id === recordId);

          // Restore record in Firestore
          const batch = writeBatch(db);
          batch.set(doc(db, 'financialRecords', recordId), recordToRestore);

          // Log restore action
          const historyRef = doc(collection(db, 'financialRecordsHistory'));
          batch.set(historyRef, {
              id: historyRef.id,
              recordId: recordId,
              action: 'restore',
              timestamp: new Date().toISOString(),
              changedBy: currentUser.name,
              previousState: currentRecord || null,
              newState: recordToRestore,
              relatedPreviousState: log.relatedPreviousState || null,
              storeId: log.storeId,
              accountType: log.accountType,
              description: `Restaurado a la versión modificada el ${new Date(log.timestamp).toLocaleString()}`
          });

          await batch.commit();
          setSaveStatus({ state: 'saved', message: 'Restauración confirmada.' });
      } catch (error) {
          console.error("Error restoring record:", error);
          setSaveStatus({ state: 'error', message: error instanceof Error ? error.message : 'No se pudo restaurar el movimiento.' });
      } finally { saveInFlightRef.current = false; setIsSavingReconciliation(false); }
  };

  const handleFilterBySummary = (type: 'income' | 'expense', catName: string | null) => {
      setFinanceTypeFilter(type);
      setSearchTerm(catName || '');
  }

  const changeMonth = (delta: number) => {
      let newMonth = selectedMonth + delta;
      let newYear = selectedYear;
      if (newMonth < 0) {
          newMonth = 11;
          newYear--;
      } else if (newMonth > 11) {
          newMonth = 0;
          newYear++;
      }
      setSelectedMonth(newMonth);
      setSelectedYear(newYear);
  };

  return (
    <div className="w-full space-y-4 sm:space-y-6 animate-fade-in px-2 sm:px-4 lg:px-8">
        {(saveStatus.message || ledger.error) && <div role={saveStatus.state === 'error' ? 'alert' : 'status'} aria-live="polite" className={`sticky top-0 z-[10000] rounded-xl px-4 py-3 text-sm font-semibold shadow ${saveStatus.state === 'error' ? 'bg-red-50 text-red-700' : 'bg-white text-accent dark:bg-slate-900'}`}>
          {saveStatus.message || ledger.error}
        </div>}

        {/* Modal de Edición de Nombres de Cuentas */}
        {isEditingNames && (
            <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                <div className="bg-white dark:bg-secondary w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-accent/20">
                    <div className="p-6 border-b dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-900/50">
                        <h3 className="text-lg font-black text-accent uppercase tracking-widest flex items-center gap-2">
                            <SettingsIcon className="w-5 h-5" /> Nombres de Cuentas
                        </h3>
                        <button onClick={() => setIsEditingNames(false)} className="p-2 text-gray-400 hover:text-red-500 transition-colors"><CrossIcon className="w-6 h-6" /></button>
                    </div>
                    <div className="p-6 space-y-4">
                        <p className="text-xs text-gray-500 dark:text-gray-400 italic">Personaliza los nombres de las cuentas y sus saldos iniciales para esta sede.</p>
                        
                        <div className="space-y-6">
                            <div className="p-4 bg-green-50 dark:bg-green-900/10 rounded-2xl border border-green-100 dark:border-green-900/30 space-y-4">
                                <h4 className="text-[10px] font-black text-green-600 uppercase tracking-widest">Cuenta Efectivo</h4>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Nombre Personalizado</label>
                                    <input 
                                        type="text" 
                                        value={tempAccountNames.cash} 
                                        onChange={e => setTempAccountNames({...tempAccountNames, cash: e.target.value})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-bold text-sm focus:border-green-500"
                                        placeholder="Efectivo"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Saldo Inicial $</label>
                                    <input 
                                        type="number" 
                                        value={tempInitialBalances.cash} 
                                        onChange={e => setTempInitialBalances({...tempInitialBalances, cash: parseFloat(e.target.value) || 0})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-black text-sm text-green-600 focus:border-green-500"
                                    />
                                </div>
                            </div>

                            <div className="p-4 bg-blue-50 dark:bg-blue-900/10 rounded-2xl border border-blue-100 dark:border-blue-900/30 space-y-4">
                                <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest">Cuenta QR</h4>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Nombre Personalizado</label>
                                    <input 
                                        type="text" 
                                        value={tempAccountNames.qr} 
                                        onChange={e => setTempAccountNames({...tempAccountNames, qr: e.target.value})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-bold text-sm focus:border-blue-500"
                                        placeholder="Bancolombia (QR)"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Saldo Inicial $</label>
                                    <input 
                                        type="number" 
                                        value={tempInitialBalances.qr} 
                                        onChange={e => setTempInitialBalances({...tempInitialBalances, qr: parseFloat(e.target.value) || 0})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-black text-sm text-blue-600 focus:border-blue-500"
                                    />
                                </div>
                            </div>

                            <div className="p-4 bg-indigo-50 dark:bg-indigo-900/10 rounded-2xl border border-indigo-100 dark:border-indigo-900/30 space-y-4">
                                <h4 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">Cuenta Addi</h4>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Nombre Personalizado</label>
                                    <input 
                                        type="text" 
                                        value={tempAccountNames.addi} 
                                        onChange={e => setTempAccountNames({...tempAccountNames, addi: e.target.value})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-bold text-sm focus:border-indigo-500"
                                        placeholder="Addi"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Saldo Inicial $</label>
                                    <input 
                                        type="number" 
                                        value={tempInitialBalances.addi} 
                                        onChange={e => setTempInitialBalances({...tempInitialBalances, addi: parseFloat(e.target.value) || 0})}
                                        className="w-full bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-black text-sm text-indigo-600 focus:border-indigo-500"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="pt-4 flex gap-3">
                            <button onClick={() => setIsEditingNames(false)} className="flex-1 py-3 text-[10px] font-black uppercase text-gray-400 bg-gray-100 dark:bg-gray-800 rounded-xl hover:bg-gray-200 transition-all">Cancelar</button>
                            <button onClick={handleSaveAccountNames} className="flex-1 py-3 text-[10px] font-black uppercase text-white bg-accent rounded-xl shadow-lg shadow-accent/20 hover:scale-105 transition-all">Guardar Cambios</button>
                        </div>
                    </div>
                </div>
            </div>
        )}
        
        {/* Modal de Estado General Global */}
        {showGlobalSummary && (
            <div className="fixed inset-0 z-[400] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                <div className="bg-white dark:bg-secondary w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden border border-accent/20 flex flex-col max-h-[90vh]">
                    <div className="p-4 sm:p-6 border-b dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-900/50 shrink-0">
                        <div>
                            <h3 className="text-lg sm:text-xl font-black text-accent uppercase tracking-widest flex items-center gap-2">
                                <ChartBarIcon className="w-6 h-6" /> Estado General de Sedes
                            </h3>
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-tighter mt-1">Resumen consolidado de saldos y deudas por tienda</p>
                        </div>
                        <button onClick={() => setShowGlobalSummary(false)} className="p-2 text-gray-400 hover:text-red-500 transition-colors bg-white dark:bg-gray-800 rounded-full shadow-sm"><CrossIcon className="w-6 h-6" /></button>
                    </div>
                    
                    <div className="p-4 sm:p-6 overflow-y-auto scrollbar-hide space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            {globalStoreSummaries.map(summary => (
                                <div key={summary.storeId} className="bg-gray-50 dark:bg-gray-900/40 p-4 rounded-2xl border border-gray-100 dark:border-gray-800 hover:border-accent/30 transition-all group">
                                    <div className="flex justify-between items-start mb-3">
                                        <h4 className="text-sm font-black text-gray-800 dark:text-white uppercase truncate max-w-[150px]">{summary.storeName}</h4>
                                        <div className={`px-2 py-0.5 rounded-full text-[8px] font-black uppercase ${summary.netBalance >= 0 ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'}`}>
                                            Neto: {formatCOP(summary.netBalance)}
                                        </div>
                                    </div>
                                    
                                    <div className="space-y-2">
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">Efectivo:</span>
                                            <span className="font-black text-green-600">{formatCOP(summary.cashBalance)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">QR:</span>
                                            <span className="font-black text-blue-600">{formatCOP(summary.qrBalance)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">Addi:</span>
                                            <span className="font-black text-indigo-600">{formatCOP(summary.addiBalance)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">Sistecredito:</span>
                                            <span className="font-black text-orange-600">{formatCOP(summary.sistecreditoBalance)}</span>
                                        </div>
                                        <div className="h-px bg-gray-200 dark:bg-gray-800 my-1"></div>
                                        
                                        <div className="space-y-1 mt-2">
                                            <p className="text-[8px] font-black text-gray-400 uppercase tracking-widest mb-1">Saldos Individuales:</p>
                                            {summary.storeBalances.length > 0 ? summary.storeBalances.map(sb => (
                                                <div key={sb.storeId} className="flex justify-between items-center text-[9px]">
                                                    <span className="text-gray-500 font-medium truncate max-w-[100px]">{sb.storeName}:</span>
                                                    <span className={`font-black ${sb.balance > 0 ? 'text-green-500' : 'text-red-500'}`}>
                                                        {sb.balance > 0 ? '+' : ''}{formatCOP(sb.balance)}
                                                    </span>
                                                </div>
                                            )) : <p className="text-[8px] text-gray-400 italic">Sin saldos con otras sedes</p>}
                                        </div>
                                        
                                        <div className="h-px bg-gray-200 dark:bg-gray-800 my-1"></div>
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">Total Por Cobrar:</span>
                                            <span className="font-black text-green-500">+{formatCOP(summary.totalToCollect)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px]">
                                            <span className="text-gray-400 font-bold uppercase">Total Por Pagar:</span>
                                            <span className="font-black text-red-500">-{formatCOP(summary.totalDebts)}</span>
                                        </div>
                                    </div>
                                    
                                    <button 
                                        onClick={() => { setActiveStoreId(summary.storeId); setShowGlobalSummary(false); }}
                                        className="w-full mt-4 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-[9px] font-black uppercase text-gray-500 hover:text-accent hover:border-accent transition-all"
                                    >
                                        Ir a Conciliación
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                    
                    <div className="p-4 bg-gray-50 dark:bg-gray-900/80 border-t dark:border-gray-800 flex justify-between items-center shrink-0">
                        <div className="flex flex-wrap gap-4">
                            <div className="flex flex-col">
                                <span className="text-[8px] font-black text-gray-400 uppercase">Total Efectivo Global</span>
                                <span className="text-sm font-black text-green-600">{formatCOP(globalStoreSummaries.reduce((acc, s) => acc + s.cashBalance, 0))}</span>
                            </div>
                            <div className="flex flex-col">
                                <span className="text-[8px] font-black text-gray-400 uppercase">Total QR Global</span>
                                <span className="text-sm font-black text-blue-600">{formatCOP(globalStoreSummaries.reduce((acc, s) => acc + s.qrBalance, 0))}</span>
                            </div>
                            <div className="flex flex-col">
                                <span className="text-[8px] font-black text-gray-400 uppercase">Total Addi Global</span>
                                <span className="text-sm font-black text-indigo-600">{formatCOP(globalStoreSummaries.reduce((acc, s) => acc + s.addiBalance, 0))}</span>
                            </div>
                            <div className="flex flex-col">
                                <span className="text-[8px] font-black text-gray-400 uppercase">Total Sistecredito Global</span>
                                <span className="text-sm font-black text-orange-600">{formatCOP(globalStoreSummaries.reduce((acc, s) => acc + s.sistecreditoBalance, 0))}</span>
                            </div>
                        </div>
                        <div className="text-right">
                            <span className="text-[8px] font-black text-gray-400 uppercase">Balance Neto Red</span>
                            <span className="text-lg font-black text-accent">{formatCOP(globalStoreSummaries.reduce((acc, s) => acc + s.netBalance, 0))}</span>
                        </div>
                    </div>
                </div>
            </div>
        )}

        {/* Modal de Intercambio de Sedes y Descarga Excel */}
        {showInterStoreModal && (
            <div className="fixed inset-0 z-[400] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                <div className="bg-white dark:bg-secondary w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden border border-accent/20 flex flex-col max-h-[90vh]">
                    {/* Header del Modal */}
                    <div className="p-4 sm:p-6 border-b dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-900/50 shrink-0">
                        <div className="min-w-0 pr-2">
                            <h3 className="text-base sm:text-xl font-black text-accent uppercase tracking-widest flex items-center gap-2 truncate">
                                <SwapIcon className="w-5 h-5 sm:w-6 sm:h-6 text-accent shrink-0" />
                                <span>Intercambio de Sedes y Conciliación</span>
                            </h3>
                            <p className="text-[10px] sm:text-xs font-bold text-gray-400 uppercase tracking-tighter mt-1 truncate">
                                Sede Activa: <span className="text-accent font-black">{activeStore?.name || 'Local'}</span> • Historial de cruces, préstamos y exportación a Excel
                            </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button 
                                onClick={handleExportAllInterStoreExcel}
                                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-md font-black text-[9px] sm:text-xs uppercase flex items-center gap-1.5 transition-all hover:scale-[1.02]"
                                title="Descargar reporte consolidado de todos los intercambios en Excel"
                            >
                                <DownloadIcon className="w-4 h-4" />
                                <span className="hidden sm:inline">Descargar Todo (Excel)</span>
                                <span className="sm:hidden">Excel</span>
                            </button>
                            <button 
                                onClick={() => setShowInterStoreModal(false)} 
                                className="p-2 text-gray-400 hover:text-red-500 transition-colors bg-white dark:bg-gray-800 rounded-full shadow-sm"
                            >
                                <CrossIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                            </button>
                        </div>
                    </div>

                    {/* Resumen Global Rápido de Intercambios */}
                    <div className="p-3 sm:p-4 bg-gray-100/70 dark:bg-gray-800/40 border-b dark:border-gray-800 shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4">
                        <div className="bg-white dark:bg-gray-800/80 p-2.5 sm:p-3 rounded-xl border border-green-200 dark:border-green-900/40 shadow-sm">
                            <span className="text-[8px] sm:text-[9px] font-black text-green-600 dark:text-green-400 uppercase tracking-wider block">Total Por Cobrar</span>
                            <span className="text-sm sm:text-lg font-black text-green-600 dark:text-green-400">+{formatCOP(globalDebtsSummary.toCollect)}</span>
                        </div>
                        <div className="bg-white dark:bg-gray-800/80 p-2.5 sm:p-3 rounded-xl border border-red-200 dark:border-red-900/40 shadow-sm">
                            <span className="text-[8px] sm:text-[9px] font-black text-red-600 dark:text-red-400 uppercase tracking-wider block">Total Por Pagar</span>
                            <span className="text-sm sm:text-lg font-black text-red-600 dark:text-red-400">-{formatCOP(globalDebtsSummary.toPay)}</span>
                        </div>
                        <div className="bg-white dark:bg-gray-800/80 p-2.5 sm:p-3 rounded-xl border border-accent/20 shadow-sm">
                            <span className="text-[8px] sm:text-[9px] font-black text-gray-400 uppercase tracking-wider block">Balance Neto</span>
                            <span className={`text-sm sm:text-lg font-black ${(globalDebtsSummary.toCollect - globalDebtsSummary.toPay) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                {formatCOP(globalDebtsSummary.toCollect - globalDebtsSummary.toPay)}
                            </span>
                        </div>
                        <div className="bg-white dark:bg-gray-800/80 p-2.5 sm:p-3 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm flex items-center justify-between">
                            <div>
                                <span className="text-[8px] sm:text-[9px] font-black text-gray-400 uppercase tracking-wider block">Sedes Involucradas</span>
                                <span className="text-sm sm:text-lg font-black text-accent">{allInterStoreBalances.length}</span>
                            </div>
                            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-accent/10 text-accent">
                                {interStoreBalances.length} pendientes
                            </span>
                        </div>
                    </div>

                    {/* Barra de Filtros y Búsqueda */}
                    <div className="p-3 sm:p-4 border-b dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/20 flex flex-col sm:flex-row gap-2.5 items-center justify-between shrink-0">
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto flex-1">
                            {/* Filtro por Sede */}
                            <select
                                value={interStoreFilterStoreId}
                                onChange={(e) => setInterStoreFilterStoreId(e.target.value)}
                                className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-1.5 text-xs font-bold text-gray-700 dark:text-gray-200 outline-none focus:border-accent"
                            >
                                <option value="all">Todas las Sedes</option>
                                {allInterStoreBalances.map(b => (
                                    <option key={b.storeId} value={b.storeId}>{b.otherStoreName}</option>
                                ))}
                            </select>

                            {/* Búsqueda */}
                            <div className="relative flex-1 min-w-[180px]">
                                <input
                                    type="text"
                                    placeholder={ledger.indexed ? 'Buscar en los movimientos cargados...' : 'Buscar en descripción, categoría o usuario...'}
                                    value={interStoreSearchQuery}
                                    onChange={(e) => setInterStoreSearchQuery(e.target.value)}
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl py-1.5 pl-8 pr-3 text-xs font-bold outline-none focus:border-accent"
                                />
                                <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 w-3.5 h-3.5" />
                            </div>
                        </div>

                        {/* Toggle saldos liquidados */}
                        <label className="flex items-center gap-2 cursor-pointer select-none text-[9px] sm:text-xs font-bold text-gray-500 dark:text-gray-400">
                            <input
                                type="checkbox"
                                checked={showSettledBalances}
                                onChange={(e) => setShowSettledBalances(e.target.checked)}
                                className="w-3.5 h-3.5 rounded text-accent focus:ring-accent"
                            />
                            <span>Ver saldos en $0 (liquidados)</span>
                        </label>
                    </div>

                    {/* Lista de Sedes y Movimientos */}
                    <div className="p-3 sm:p-6 overflow-y-auto flex-1 space-y-4">
                        {(() => {
                            const sourceList = showSettledBalances ? allInterStoreBalances : interStoreBalances;
                            const filteredList = sourceList
                                .filter(b => interStoreFilterStoreId === 'all' || b.storeId === interStoreFilterStoreId)
                                .map(b => {
                                    if (!interStoreSearchQuery.trim()) return b;
                                    const q = interStoreSearchQuery.toLowerCase();
                                    const matchesHistory = b.history.filter(r => 
                                        (r.description || '').toLowerCase().includes(q) ||
                                        (r.subCategory || '').toLowerCase().includes(q) ||
                                        (r.registeredBy || '').toLowerCase().includes(q) ||
                                        (r.date || '').toLowerCase().includes(q)
                                    );
                                    return { ...b, history: matchesHistory };
                                })
                                .filter(b => b.history.length > 0 || ((ledger.indexed || showSettledBalances) && interStoreSearchQuery === ''));

                            if (filteredList.length === 0) {
                                return (
                                    <div className="text-center py-12">
                                        <SwapIcon className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-3 opacity-50" />
                                        <p className="text-sm font-black text-gray-400 uppercase tracking-widest">No hay movimientos de intercambio encontrados</p>
                                        <p className="text-xs text-gray-500 mt-1">Prueba cambiando los filtros o activando la opción de saldos liquidados.</p>
                                    </div>
                                );
                            }

                            return filteredList.map((item) => (
                                <div 
                                    key={item.storeId} 
                                    className="bg-white dark:bg-gray-800/60 rounded-2xl border-2 border-gray-100 dark:border-gray-700/60 shadow-sm overflow-hidden"
                                >
                                    {/* Header de la Sede */}
                                    <div className="p-3 sm:p-4 bg-gray-50/70 dark:bg-gray-800/90 border-b dark:border-gray-700/60 flex flex-wrap justify-between items-center gap-2">
                                        <div className="flex items-center gap-2">
                                            <div className="w-2.5 h-2.5 rounded-full bg-accent"></div>
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <h4 className="text-xs sm:text-base font-black uppercase text-gray-800 dark:text-gray-100">{item.otherStoreName}</h4>
                                                    <span className={`text-[8px] sm:text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${
                                                        item.total > 0 
                                                            ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' 
                                                            : item.total < 0 
                                                                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300' 
                                                                : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                                                    }`}>
                                                        {item.total > 0 ? 'POR COBRAR' : item.total < 0 ? 'POR PAGAR' : 'AL DÍA ($0)'}
                                                    </span>
                                                </div>
                                                <p className="text-[8px] sm:text-[9px] font-bold text-gray-400 uppercase mt-0.5">
                                                    Efectivo: {formatCOP(item.cash)} • QR: {formatCOP(item.qr)} • {item.history.length} movimientos
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2">
                                            <div className="text-right mr-1 sm:mr-3">
                                                <span className="text-[7px] sm:text-[8px] font-black uppercase text-gray-400 block">Saldo Actual</span>
                                                <span className={`text-sm sm:text-lg font-black ${
                                                    item.total > 0 ? 'text-green-600' : item.total < 0 ? 'text-red-600' : 'text-gray-500'
                                                }`}>
                                                    {formatCOP(Math.abs(item.total))}
                                                </span>
                                            </div>
                                            
                                            {/* Botón Descargar Excel para este local */}
                                            <button
                                                onClick={() => handleExportSingleStoreExcel(item)}
                                                className="px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-600 text-emerald-700 dark:text-emerald-300 hover:text-white border border-emerald-300 dark:border-emerald-800 rounded-xl font-black text-[9px] sm:text-[10px] uppercase flex items-center gap-1.5 transition-all shadow-sm"
                                                title={`Descargar historial de intercambios con ${item.otherStoreName} en formato Excel`}
                                            >
                                                <DownloadIcon className="w-3.5 h-3.5" />
                                                <span>Descargar Excel</span>
                                            </button>

                                            {item.total < 0 && (
                                                <div className="flex gap-1">
                                                    <button 
                                                        onClick={() => {
                                                            setShowInterStoreModal(false);
                                                            initiateSettlement(item.storeId, item.otherStoreName, Math.abs(item.total), 'cash', item.history);
                                                        }} 
                                                        className="px-2 py-1 bg-green-600 hover:bg-green-700 text-white rounded-lg text-[8px] sm:text-[9px] font-black uppercase"
                                                    >
                                                        Pagar Efec
                                                    </button>
                                                    <button 
                                                        onClick={() => {
                                                            setShowInterStoreModal(false);
                                                            initiateSettlement(item.storeId, item.otherStoreName, Math.abs(item.total), 'qr', item.history);
                                                        }} 
                                                        className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[8px] sm:text-[9px] font-black uppercase"
                                                    >
                                                        Pagar QR
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Tabla detallada de movimientos */}
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left border-collapse text-[9px] sm:text-xs">
                                            <thead>
                                                <tr className="border-b dark:border-gray-700/60 bg-gray-50/40 dark:bg-gray-900/30 text-gray-400 uppercase font-black tracking-wider text-[8px]">
                                                    <th className="p-2 sm:p-3">Fecha y Hora</th>
                                                    <th className="p-2 sm:p-3">Cuenta</th>
                                                    <th className="p-2 sm:p-3">Descripción / Concepto</th>
                                                    <th className="p-2 sm:p-3">Subcategoría</th>
                                                    <th className="p-2 sm:p-3 text-right">Impacto</th>
                                                    <th className="p-2 sm:p-3 text-right">Saldo Acumulado</th>
                                                    <th className="p-2 sm:p-3 text-center">Registrado Por</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                                {item.history.map((record) => {
                                                    const impact = (record as any).netImpact || 0;
                                                    const running = (record as any).runningBalance || 0;
                                                    const methodLabel = record.accountType === 'cash' ? 'EFEC' : (record.accountType === 'qr' ? 'QR' : (record.accountType === 'addi' ? 'ADDI' : (record.accountType === 'sistecredito' ? 'SISTECRÉDITO' : 'BANCO')));
                                                    const methodBadge = record.accountType === 'cash' 
                                                        ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800' 
                                                        : (record.accountType === 'qr' 
                                                            ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800' 
                                                            : 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800');

                                                    return (
                                                        <tr key={record.id} className="hover:bg-gray-50/60 dark:hover:bg-gray-800/40 transition-colors">
                                                            <td className="p-2 sm:p-3 whitespace-nowrap font-medium text-gray-600 dark:text-gray-300">
                                                                <span className="font-bold">{getLocalDateString(record.date)}</span>
                                                                <span className="text-[8px] text-accent ml-1.5 font-bold">{record.date.includes('T') ? record.date.split('T')[1]?.slice(0, 5) : '--:--'}</span>
                                                            </td>
                                                            <td className="p-2 sm:p-3 whitespace-nowrap">
                                                                <span className={`text-[7px] sm:text-[8px] font-black uppercase px-1.5 py-0.5 border rounded-md ${methodBadge}`}>
                                                                    {methodLabel}
                                                                </span>
                                                            </td>
                                                            <td className="p-2 sm:p-3 text-xs max-w-[200px] sm:max-w-xs">
                                                                <FinancialRecordConcept record={record} stores={filteredStores} />
                                                            </td>
                                                            <td className="p-2 sm:p-3 whitespace-nowrap">
                                                                <span className="text-[8px] sm:text-[9px] font-black text-accent uppercase bg-accent/5 px-2 py-0.5 rounded">
                                                                    {record.subCategory || 'Cruce Sedes'}
                                                                </span>
                                                            </td>
                                                            <td className="p-2 sm:p-3 whitespace-nowrap text-right font-black">
                                                                <span className={impact > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                                                                    {impact > 0 ? '+' : ''}{formatCOP(impact)}
                                                                </span>
                                                            </td>
                                                            <td className="p-2 sm:p-3 whitespace-nowrap text-right font-bold text-gray-600 dark:text-gray-300">
                                                                {formatCOP(Math.abs(running))}
                                                                <span className="text-[7px] uppercase text-gray-400 ml-1">
                                                                    {running > 0 ? '(Favor)' : running < 0 ? '(Deuda)' : ''}
                                                                </span>
                                                            </td>
                                                            <td className="p-2 sm:p-3 whitespace-nowrap text-center text-gray-400 text-[8px] font-bold">
                                                                {record.registeredBy || 'Sistema'}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                    {ledger.indexed && (!item.history.length || ledger.peerHasMore(item.storeId)) && (
                                        <button type="button" disabled={ledger.peerLoading(item.storeId)} onClick={() => ledger.loadPeerPage(item.storeId, item.history.length > 0).catch(() => setSaveStatus({ state: 'error', message: 'No se pudo cargar el historial del cruce.' }))} className="m-3 px-3 py-2 rounded-lg bg-accent/10 text-xs font-bold disabled:opacity-40">
                                            {ledger.peerLoading(item.storeId) ? 'Cargando movimientos…' : item.history.length ? 'Cargar más movimientos' : 'Ver movimientos'}
                                        </button>
                                    )}
                                </div>
                            ));
                        })()}
                    </div>

                    {/* Footer del Modal */}
                    <div className="p-3 sm:p-4 border-t dark:border-gray-800 bg-gray-50/70 dark:bg-gray-900/50 flex flex-wrap justify-between items-center gap-2 shrink-0">
                        <p className="text-[9px] sm:text-xs text-gray-400">
                            * Los reportes descargados en Excel son compatibles con Microsoft Excel, Google Sheets y LibreOffice.
                        </p>
                        <button
                            onClick={() => setShowInterStoreModal(false)}
                            className="px-4 py-1.5 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-xl text-xs font-black uppercase transition-all"
                        >
                            Cerrar
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* Modal de Historial de Auditoría y Restauración */}
        {showHistoryModal && (
            <div className="fixed inset-0 z-[400] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                <div className="bg-white dark:bg-secondary w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden border border-accent/20 flex flex-col max-h-[90vh]">
                    <div className="p-4 sm:p-6 border-b dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-900/50 shrink-0">
                        <div>
                            <h3 className="text-lg sm:text-xl font-black text-accent uppercase tracking-widest flex items-center gap-2">
                                <HistoryIcon className="w-6 h-6" /> Historial de Auditoría y Restauración
                            </h3>
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-tighter mt-1">Control de modificaciones, eliminaciones y restauración de todas las cuentas del Libro Mayor</p>
                        </div>
                        <button onClick={() => setShowHistoryModal(false)} className="p-2 text-gray-400 hover:text-red-500 transition-colors bg-white dark:bg-gray-800 rounded-full shadow-sm"><CrossIcon className="w-6 h-6" /></button>
                    </div>

                    {/* Filtros de Historial */}
                    <div className="p-4 border-b dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/20 flex flex-col sm:flex-row gap-3 items-center shrink-0 w-full">
                        <div className="relative w-full sm:w-64">
                            <input 
                                type="text" 
                                placeholder="Buscar por concepto o usuario..." 
                                value={historySearchTerm} 
                                onChange={e => setHistorySearchTerm(e.target.value)} 
                                className="w-full bg-white dark:bg-gray-800 border-2 border-transparent outline-none focus:border-accent rounded-xl py-1.5 px-8 text-xs font-bold shadow-inner" 
                            />
                            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                        </div>
                        <div className="flex gap-1 overflow-x-auto w-full sm:w-auto scrollbar-hide">
                            {(['all', 'create', 'update', 'delete', 'restore'] as const).map(action => {
                                const actionLabels = {
                                    all: 'TODOS',
                                    create: 'CREACIONES',
                                    update: 'EDICIONES',
                                    delete: 'ELIMINACIONES',
                                    restore: 'RESTAURACIONES'
                                };
                                const colors = {
                                    all: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
                                    create: 'bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-400',
                                    update: 'bg-blue-100 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400',
                                    delete: 'bg-red-100 text-red-700 dark:bg-red-900/20 dark:text-red-400',
                                    restore: 'bg-purple-100 text-purple-700 dark:bg-purple-900/20 dark:text-purple-400'
                                };
                                const activeColors = {
                                    all: 'bg-gray-800 text-white dark:bg-gray-200 dark:text-black',
                                    create: 'bg-green-600 text-white border-green-700',
                                    update: 'bg-blue-600 text-white border-blue-700',
                                    delete: 'bg-red-600 text-white border-red-700',
                                    restore: 'bg-purple-600 text-white border-purple-700'
                                };
                                const isActive = historyActionFilter === action;
                                return (
                                    <button
                                        key={action}
                                        onClick={() => setHistoryActionFilter(action)}
                                        className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase transition-all ${isActive ? activeColors[action] : colors[action]} hover:scale-[1.02] border border-transparent shrink-0`}
                                    >
                                        {actionLabels[action]}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    
                    {/* Lista de Registros */}
                    <div className="p-4 sm:p-6 overflow-y-auto scrollbar-hide flex-grow space-y-3">
                        {historyLogs.filter(log => {
                            const matchesAction = historyActionFilter === 'all' || log.action === historyActionFilter;
                            const desc = (log.newState?.description || log.previousState?.description || log.description || '').toLowerCase();
                            const user = (log.changedBy || '').toLowerCase();
                            const matchesSearch = desc.includes(historySearchTerm.toLowerCase()) || user.includes(historySearchTerm.toLowerCase());
                            return matchesAction && matchesSearch;
                        }).length === 0 ? (
                            <div className="text-center py-12">
                                <p className="text-xs text-gray-400 italic">No se encontraron registros de auditoría que coincidan con los filtros.</p>
                            </div>
                        ) : (
                            historyLogs.filter(log => {
                                const matchesAction = historyActionFilter === 'all' || log.action === historyActionFilter;
                                const desc = (log.newState?.description || log.previousState?.description || log.description || '').toLowerCase();
                                const user = (log.changedBy || '').toLowerCase();
                                const matchesSearch = desc.includes(historySearchTerm.toLowerCase()) || user.includes(historySearchTerm.toLowerCase());
                                return matchesAction && matchesSearch;
                            }).map(log => {
                                const logDate = new Date(log.timestamp);
                                const actionColors = {
                                    create: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border border-green-200',
                                    update: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border border-blue-200',
                                    delete: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border border-red-200',
                                    restore: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 border border-purple-200'
                                };
                                const actionLabels = {
                                    create: 'CREADO',
                                    update: 'MODIFICADO',
                                    delete: 'ELIMINADO',
                                    restore: 'RESTAURADO'
                                };
                                const stateToShow = log.newState || log.previousState;

                                // Compare fields for updates to show dynamic audit diffs
                                const showDiffs = log.action === 'update' && log.previousState && log.newState;
                                const diffList = [];
                                if (showDiffs) {
                                    if (log.previousState.amount !== log.newState.amount) {
                                        diffList.push({ field: 'Monto', from: formatCOP(log.previousState.amount), to: formatCOP(log.newState.amount) });
                                    }
                                    if (log.previousState.description !== log.newState.description) {
                                        diffList.push({ field: 'Concepto', from: log.previousState.description, to: log.newState.description });
                                    }
                                    if (log.previousState.accountType !== log.newState.accountType) {
                                        diffList.push({ field: 'Cuenta', from: getAccountName(log.previousState.accountType), to: getAccountName(log.newState.accountType) });
                                    }
                                    if (log.previousState.subCategory !== log.newState.subCategory) {
                                        diffList.push({ field: 'Categoría', from: log.previousState.subCategory, to: log.newState.subCategory });
                                    }
                                    if (log.previousState.date !== log.newState.date) {
                                        diffList.push({ field: 'Fecha', from: new Date(log.previousState.date).toLocaleString(), to: new Date(log.newState.date).toLocaleString() });
                                    }
                                }

                                return (
                                    <div key={log.id} className="p-4 bg-gray-50 dark:bg-gray-900/20 rounded-2xl border border-gray-100 dark:border-gray-800/80 flex flex-col md:flex-row justify-between gap-4 hover:border-accent/10 transition-all items-start md:items-center">
                                        <div className="flex flex-col space-y-1.5 flex-grow min-w-0 pr-4">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className={`text-[8px] font-black uppercase px-2 py-0.5 rounded-lg ${actionColors[log.action as 'create' | 'update' | 'delete' | 'restore']}`}>
                                                    {actionLabels[log.action as 'create' | 'update' | 'delete' | 'restore']}
                                                </span>
                                                <span className="text-[7px] sm:text-[9px] font-black text-gray-400 uppercase">
                                                    {logDate.toLocaleDateString()} a las {logDate.toLocaleTimeString()}
                                                </span>
                                                <span className="text-[7px] sm:text-[9px] text-accent font-black uppercase">
                                                    POR: {log.changedBy}
                                                </span>
                                                {log.storeId && (
                                                    <span className="text-[7px] sm:text-[9px] text-gray-400 font-extrabold bg-gray-100 dark:bg-gray-800 px-1 py-0.5 rounded uppercase">
                                                        Sede: {stores.find(s => s.id === log.storeId)?.name || 'Sede Local'}
                                                    </span>
                                                )}
                                            </div>

                                            <div className="text-xs font-bold text-gray-700 dark:text-gray-300">
                                                <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block mb-0.5">Concepto / Actividad:</span>
                                                <p className="truncate sm:whitespace-normal font-black">{stateToShow?.description || log.description || 'Sin concepto'}</p>
                                            </div>

                                            {showDiffs && diffList.length > 0 ? (
                                                <div className="mt-2 p-3 bg-white dark:bg-slate-900/40 rounded-xl border border-gray-100 dark:border-gray-800 text-[10px] space-y-1.5">
                                                    <span className="text-[8px] font-black text-blue-500 uppercase tracking-widest block mb-1">Cambios realizados en edición:</span>
                                                    {diffList.map((d, i) => (
                                                        <div key={i} className="flex justify-between gap-2 border-b border-gray-50 dark:border-gray-900/50 pb-1 last:border-none last:pb-0">
                                                            <span className="font-extrabold text-gray-400 uppercase text-[8px]">{d.field}:</span>
                                                            <span className="text-gray-600 dark:text-gray-400 truncate max-w-[40%] font-semibold italic">{d.from}</span>
                                                            <span className="text-gray-400">➡️</span>
                                                            <span className="text-gray-800 dark:text-white font-black truncate max-w-[40%]">{d.to}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[9px] bg-white dark:bg-slate-900/40 p-2 rounded-xl mt-1.5 max-w-fit">
                                                    <div>
                                                        <span className="text-gray-400 font-bold uppercase">Monto: </span>
                                                        <span className={`font-black ${stateToShow?.amount < 0 ? 'text-red-500' : 'text-green-600'}`}>{formatCOP(stateToShow?.amount || 0)}</span>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-400 font-bold uppercase">Cuenta: </span>
                                                        <span className="font-black uppercase text-gray-600 dark:text-gray-300">{getAccountName(stateToShow?.accountType || 'cash')}</span>
                                                    </div>
                                                    {stateToShow?.subCategory && (
                                                        <div>
                                                            <span className="text-gray-400 font-bold uppercase">Categoría: </span>
                                                            <span className="font-black uppercase text-blue-500">{stateToShow.subCategory}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        <div className="shrink-0 flex items-center md:self-stretch">
                                            {(log.action === 'delete' || log.action === 'update') ? (
                                                <button
                                                    onClick={() => handleRestoreRecord(log)}
                                                    className="w-full md:w-auto px-4 py-2 bg-accent hover:bg-accent/80 text-white text-[10px] font-black uppercase rounded-2xl flex items-center gap-1.5 shadow-md cursor-pointer transition-all hover:scale-105"
                                                >
                                                    <ArrowPathIcon className="w-4 h-4" /> Restaurar
                                                </button>
                                            ) : (
                                                <span className="text-[8px] font-bold text-gray-400 italic uppercase">No restaurable</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        )}

        <div className="sticky top-0 z-[60] bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm -mx-2 px-2 py-3 mb-4 shadow-md sm:mb-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-secondary p-4 sm:p-6 rounded-2xl shadow-lg border-b-8" style={{ borderBottomColor: activeStore?.accentColor || '#ff007f' }}>
                <div className="flex items-center gap-3 sm:gap-4">
                    <div className="p-2 sm:p-3 bg-accent/10 rounded-2xl text-accent shadow-inner"><ChartBarIcon className="w-8 h-8 sm:w-10 sm:h-10" /></div>
                    <div>
                        <h2 className="text-xl sm:text-3xl font-black text-gray-800 dark:text-white tracking-tight uppercase leading-none">Libro de Caja / Conciliación</h2>
                        <p className="text-[10px] sm:text-sm font-black text-gray-400 uppercase tracking-widest mt-1 sm:mt-2 flex items-center gap-1.5">
                             INFORMACIÓN DE SEDE CONSOLIDADA
                        </p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-1.5 w-full md:w-auto items-center">
                    {isAdmin && (
                        <div className="flex gap-1.5">
                            <button 
                                onClick={() => onNavigate?.(View.ACCOUNTING)}
                                className="p-2 bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-accent rounded-xl transition-colors flex items-center gap-1.5 border border-transparent hover:border-accent/20"
                                title="Ir a Contabilidad Inteligente"
                            >
                                <SparklesIcon className="w-4 h-4" />
                                <span className="text-[9px] font-black uppercase hidden sm:inline">Contabilidad</span>
                            </button>
                            <button 
                                onClick={() => setShowGlobalSummary(true)}
                                className="p-2 bg-accent/10 text-accent hover:bg-accent hover:text-white rounded-xl transition-all flex items-center gap-1.5 shadow-sm border border-accent/20"
                                title="Ver estado general de todas las sedes"
                            >
                                <ChartBarIcon className="w-4 h-4" />
                                <span className="text-[9px] font-black uppercase hidden sm:inline">Estado General</span>
                            </button>
                            <button 
                                onClick={() => setShowHistoryModal(true)}
                                className="p-2 bg-accent/10 text-accent hover:bg-accent hover:text-white rounded-xl transition-all flex items-center gap-1.5 shadow-sm border border-accent/20"
                                title="Historial de Auditoría y Restauración"
                            >
                                <HistoryIcon className="w-4 h-4" />
                                <span className="text-[9px] font-black uppercase hidden sm:inline">Historial/Auditoría</span>
                            </button>
                            <button 
                                onClick={() => setShowInterStoreModal(true)}
                                className="p-2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white rounded-xl transition-all flex items-center gap-1.5 shadow-sm border border-emerald-500/20"
                                title="Modal de Intercambio de Sedes y Descarga Excel"
                            >
                                <SwapIcon className="w-4 h-4" />
                                <span className="text-[9px] font-black uppercase hidden sm:inline">Intercambios</span>
                            </button>
                            <button 
                                onClick={handleOpenEditNames}
                                className="p-2 bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-accent rounded-xl transition-colors"
                                title="Editar nombres de cuentas"
                            >
                                <SettingsIcon className="w-4 h-4" />
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
            <div className="bg-white dark:bg-secondary p-4 sm:p-5 rounded-2xl shadow-md border border-accent/20">
                <div onClick={() => setIsDebtsSectionOpen(!isDebtsSectionOpen)} className="flex justify-between items-center cursor-pointer mb-3 group">
                    <h3 className="text-[10px] sm:text-sm font-black text-accent uppercase tracking-widest flex items-center gap-2"><SwapIcon className="w-4 h-4 sm:w-5 h-5" /> Intercambios Sedes</h3>
                    <div className="flex items-center gap-1.5 sm:gap-2">
                        {globalDebtsSummary.toCollect > 0 && <span className="text-[8px] sm:text-[10px] font-bold text-green-600 bg-green-100 dark:bg-green-900/30 px-1.5 py-0.5 rounded truncate max-w-[100px]">COBRAR: {formatCOP(globalDebtsSummary.toCollect)}</span>}
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleExportAllInterStoreExcel(); }}
                            className="px-2 py-1 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border border-emerald-300 dark:border-emerald-800 rounded-lg text-[8px] sm:text-[9px] font-black flex items-center gap-1 transition-all shadow-sm"
                            title="Descargar historial de intercambios en Excel"
                        >
                            <DownloadIcon className="w-3 h-3" />
                            <span className="hidden sm:inline">Excel</span>
                        </button>
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setShowInterStoreModal(true); }}
                            className="px-2 py-1 bg-accent/10 text-accent hover:bg-accent hover:text-white border border-accent/30 rounded-lg text-[8px] sm:text-[9px] font-black flex items-center gap-1 transition-all shadow-sm"
                            title="Abrir modal detallado de intercambios"
                        >
                            <SwapIcon className="w-3 h-3" />
                            <span className="hidden sm:inline">Modal</span>
                        </button>
                        <ChevronDownIcon className={`w-4 h-4 sm:w-5 h-5 text-gray-400 transition-transform ${isDebtsSectionOpen ? 'rotate-180' : ''} group-hover:text-accent`} />
                    </div>
                </div>
                {isDebtsSectionOpen && (
                    <div className="space-y-3 max-h-[350px] overflow-y-auto pr-1 scrollbar-hide animate-fade-in">
                        {interStoreBalances.length > 0 ? interStoreBalances.map((item, idx) => (
                            <div key={idx} className={`p-3 sm:p-4 rounded-xl border-2 flex flex-col justify-between transition-all hover:scale-[1.01] ${item.total > 0 ? 'bg-green-50/50 dark:bg-green-900/10 border-green-200 dark:border-green-800 shadow-sm' : 'bg-red-50/50 dark:bg-red-900/10 border-red-200 dark:border-red-800 shadow-sm'}`}>
                                <div className="flex justify-between items-start gap-2">
                                    <div className="min-w-0">
                                        <p className="text-[8px] font-black text-gray-400 uppercase tracking-widest">Sede Involucrada:</p>
                                        <p className={`text-xs sm:text-sm font-black uppercase truncate ${item.total > 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>{item.otherStoreName}</p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <p className={`text-[9px] sm:text-[10px] font-black uppercase mb-0.5 ${item.total > 0 ? 'text-green-500' : 'text-red-500'}`}>{item.total > 0 ? 'POR COBRAR' : 'POR PAGAR'}</p>
                                        <p className={`text-sm sm:text-lg font-black ${item.total > 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCOP(Math.abs(item.total))}</p>
                                    </div>
                                </div>
                                <div className="mt-2">
                                    <div className="flex items-center justify-between pt-1 border-t border-gray-100 dark:border-gray-700">
                                        <button onClick={() => setExpandedDebtStoreId(expandedDebtStoreId === item.storeId ? null : item.storeId)} className="text-[8px] sm:text-[9px] font-bold text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 flex items-center gap-1">
                                            {expandedDebtStoreId === item.storeId ? 'Ocultar' : 'Historial'}
                                            <ChevronDownIcon className={`w-3 h-3 transition-transform ${expandedDebtStoreId === item.storeId ? 'rotate-180' : ''}`} />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); handleExportSingleStoreExcel(item); }}
                                            className="flex items-center gap-1 text-[8px] sm:text-[9px] font-black text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-md transition-all shadow-xs"
                                            title={`Descargar historial de intercambios con ${item.otherStoreName} en Excel`}
                                        >
                                            <DownloadIcon className="w-3 h-3" />
                                            <span>Descargar Excel</span>
                                        </button>
                                    </div>
                                    {expandedDebtStoreId === item.storeId && (
                                        <div className="mt-2 space-y-1 bg-white/50 dark:bg-black/20 p-2 rounded-lg animate-fade-in">
                                            <div className="flex justify-between items-center pb-1 border-b border-gray-200 dark:border-gray-700 text-[8px] font-bold text-gray-400">
                                                <span>Detalle de intercambios</span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleExportSingleStoreExcel(item)}
                                                    className="text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5"
                                                >
                                                    <DownloadIcon className="w-2.5 h-2.5" />
                                                    <span>Excel</span>
                                                </button>
                                            </div>
                                            {item.history.map(record => {
                                                const impact = (record as any).netImpact || 0;
                                                const running = (record as any).runningBalance || 0;
                                                const methodLabel = record.accountType === 'cash' ? 'EFEC' : (record.accountType === 'qr' ? 'QR' : 'BANCO');
                                                const methodColor = record.accountType === 'cash' ? 'text-green-600 dark:text-green-400' : (record.accountType === 'qr' ? 'text-blue-500' : 'text-purple-500');
                                                return (
                                                    <div key={record.id} className="flex justify-between text-[9px] border-b border-gray-100 dark:border-gray-700 pb-1.5 last:border-0 items-center">
                                                        <div className="flex flex-col min-w-0 pr-2">
                                                            <div className="flex items-center gap-2">
                                                                <div className="flex flex-col">
                                                                    <span className="text-gray-400 font-black uppercase text-[7px]">{getLocalDateString(record.date)}</span>
                                                                    <span className="text-[6px] font-bold text-accent">{record.date.includes('T') ? record.date.split('T')[1]?.slice(0, 5) : '--:--'}</span>
                                                                </div>
                                                                <span className={`text-[7px] font-black uppercase px-1 border border-current rounded ${methodColor}`}>{methodLabel}</span>
                                                            </div>
                                                            <FinancialRecordConcept record={record} stores={filteredStores} />
                                                            {record.subCategory && <span className="text-[7px] text-accent uppercase font-black">{record.subCategory}</span>}
                                                        </div>
                                                        <div className="flex flex-col items-end shrink-0">
                                                            <span className={`font-black ${impact > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                                                {impact > 0 ? '+' : ''}{formatCOP(impact)}
                                                            </span>
                                                            <span className="text-[7px] font-bold text-gray-400 uppercase">
                                                                Saldo: {formatCOP(Math.abs(running))} {running > 0 ? '(Favor)' : running < 0 ? '(Deuda)' : ''}
                                                            </span>
                                                        </div>
                                                    </div>
                                                )
                                            })}
                                            {ledger.indexed && ledger.peerHasMore(item.storeId) && <button type="button" disabled={ledger.peerLoading(item.storeId)} onClick={() => ledger.loadPeerPage(item.storeId, true).catch(() => setSaveStatus({ state: 'error', message: 'No se pudo cargar el historial del cruce.' }))} className="px-3 py-2 rounded-lg bg-accent/10 text-xs font-bold disabled:opacity-40">{ledger.peerLoading(item.storeId) ? 'Cargando movimientos…' : 'Cargar más movimientos'}</button>}
                                        </div>
                                    )}
                                </div>
                                {item.total < 0 && (
                                    <div className="mt-2 pt-2 border-t-2 border-dashed border-red-200 dark:border-red-900/50">
                                        <div className="flex gap-1.5">
                                            <button onClick={() => initiateSettlement(item.storeId, item.otherStoreName, Math.abs(item.total), 'cash', item.history)} className="flex-1 bg-white dark:bg-gray-800 text-green-600 text-[8px] sm:text-[9px] font-black py-1.5 rounded-lg border border-green-200 shadow-sm">PAGAR EFECTIVO</button>
                                            <button onClick={() => initiateSettlement(item.storeId, item.otherStoreName, Math.abs(item.total), 'qr', item.history)} className="flex-1 bg-white dark:bg-gray-800 text-blue-600 text-[8px] sm:text-[9px] font-black py-1.5 rounded-lg border border-blue-200 shadow-sm">PAGAR QR</button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )) : <p className="text-[10px] text-gray-400 italic text-center py-4">Sin saldos pendientes.</p>}
                    </div>
                )}
            </div>

            <div className="bg-white dark:bg-secondary rounded-2xl shadow-md border border-accent/20 overflow-hidden flex flex-col">
                <div className="flex bg-gray-50 dark:bg-gray-800 p-1 border-b dark:border-gray-700">
                    <button 
                        onClick={() => setSummaryActiveTab('expense')}
                        className={`flex-1 py-2 text-[10px] sm:text-xs font-black uppercase tracking-widest rounded-lg transition-all ${summaryActiveTab === 'expense' ? 'bg-white dark:bg-gray-700 text-red-500 shadow-sm' : 'text-gray-400'}`}
                    >
                        Gastos Mensuales
                    </button>
                    <button 
                        onClick={() => setSummaryActiveTab('income')}
                        className={`flex-1 py-2 text-[10px] sm:text-xs font-black uppercase tracking-widest rounded-lg transition-all ${summaryActiveTab === 'income' ? 'bg-white dark:bg-gray-700 text-green-500 shadow-sm' : 'text-gray-400'}`}
                    >
                        Ingresos Mensuales
                    </button>
                </div>
                
                <div className="p-4 sm:p-5 flex-grow">
                    <div className="flex justify-between items-center mb-3">
                        <h3 className="text-[10px] sm:text-sm font-black text-accent uppercase tracking-widest flex items-center gap-2">
                            {summaryActiveTab === 'expense' ? <ChartBarIcon className="w-4 h-4" /> : <PlusCircleIcon className="w-4 h-4" />}
                            Resumen de {summaryActiveTab === 'expense' ? 'Gastos' : 'Ingresos'}
                        </h3>
                        <button 
                            onClick={() => handleFilterBySummary(summaryActiveTab === 'expense' ? 'expense' : 'income', null)}
                            className="text-[9px] font-black text-gray-400 uppercase hover:text-accent underline"
                        >
                            Ver Todo
                        </button>
                    </div>

                    <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1 scrollbar-hide animate-fade-in">
                        {categoryStats[summaryActiveTab === 'expense' ? 'expenses' : 'incomes'].length > 0 ? categoryStats[summaryActiveTab === 'expense' ? 'expenses' : 'incomes'].map((cat, idx) => {
                            const maxVal = categoryStats[summaryActiveTab === 'expense' ? 'expenses' : 'incomes'][0].value;
                            const percentage = (cat.value / maxVal) * 100;
                            const colorClass = summaryActiveTab === 'expense' ? 'bg-red-500' : 'bg-green-500';
                            const textColorClass = summaryActiveTab === 'expense' ? 'text-red-500' : 'text-green-500';
                            const isDirectCost = summaryActiveTab === 'expense' && EXCLUDED_OPERATING_CATEGORIES.some(ex => cat.name.toUpperCase().includes(ex));

                            return (
                                <div key={idx} className="space-y-0.5 group">
                                    <div 
                                        className="flex justify-between items-center text-[9px] sm:text-[11px] font-bold uppercase tracking-tight cursor-pointer hover:bg-accent/5 p-1 rounded transition-all"
                                        onClick={() => {
                                            const key = `${summaryActiveTab}_${cat.name}`;
                                            setExpandedCategories(prev => ({ ...prev, [key]: !prev[key] }));
                                        }}
                                    >
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <ChevronDownIcon className={`w-3 h-3 text-gray-400 transition-transform ${expandedCategories[`${summaryActiveTab}_${cat.name}`] ? 'rotate-180' : ''}`} />
                                            <div className="flex flex-col">
                                                <span className="text-gray-600 dark:text-gray-300 truncate">{cat.name}</span>
                                                {isDirectCost && (
                                                    <span className="text-[6px] text-orange-500 font-black tracking-[0.1em]">COSTO DIRECTO (P&L)</span>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <span className={textColorClass}>{formatCOP(cat.value)}</span>
                                        </div>
                                    </div>
                                    <div className="w-full bg-gray-100 dark:bg-gray-800 h-1 rounded-full overflow-hidden mb-1">
                                        <div className={`${isDirectCost ? 'bg-orange-400' : colorClass} h-full rounded-full transition-all duration-1000`} style={{ width: `${percentage}%` }}></div>
                                    </div>
                                    
                                    {expandedCategories[`${summaryActiveTab}_${cat.name}`] && (
                                        <div className="ml-4 mt-1 mb-3 space-y-1 bg-gray-50 dark:bg-gray-800/40 p-2 rounded-xl border border-gray-100 dark:border-gray-800 animate-slide-in-top">
                                            {isDirectCost && (
                                                <div className="mb-2 p-1.5 bg-orange-50 dark:bg-orange-900/10 rounded-lg border border-orange-100 dark:border-orange-900/20">
                                                    <p className="text-[7px] text-orange-600 dark:text-orange-400 font-black">ℹ️ ESTA CATEGORÍA SE EXCLUYE DE GASTOS OPERATIVOS</p>
                                                    <p className="text-[6px] text-orange-400">Se considera inversión en activos o costo directo de venta.</p>
                                                </div>
                                            )}
                                            <div className="flex justify-between items-center mb-1 pb-1 border-b border-gray-200 dark:border-gray-700">
                                                <span className="text-[7px] font-black text-gray-400 uppercase tracking-widest">Desglose por Cuenta</span>
                                                <button onClick={() => handleFilterBySummary(summaryActiveTab === 'expense' ? 'expense' : 'income', cat.name)} className="text-[7px] font-black text-accent hover:underline uppercase">Ver en Libro</button>
                                            </div>
                                            {Object.entries(cat.accounts).map(([acc, val]) => (
                                                <div key={acc} className="flex justify-between items-center text-[9px]">
                                                    <span className="text-gray-500 font-bold uppercase">{getAccountName(acc as AccountType)}:</span>
                                                    <span className="font-black text-gray-700 dark:text-gray-200">{formatCOP(val as number)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        }) : (
                            <div className="flex flex-col items-center justify-center py-8 opacity-20">
                                <TagIcon className="w-8 h-8 mb-1" />
                                <p className="text-[9px] font-bold uppercase italic">Sin registros</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
            {isSystemLoadsOpen && (closureSources.error ? (
                <div role="alert" className="lg:col-span-4 p-5 rounded-2xl bg-red-50 text-red-800"><p>{closureSources.error}</p><button type="button" onClick={() => setIsSystemLoadsOpen(false)} className="mt-3 underline">Cerrar cierres</button></div>
            ) : ledger.closuresLoading || closureSources.loading ? (
                <div role="status" className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-secondary">
                    <p>Cargando cierres del mes…</p>
                    <button type="button" onClick={() => setIsSystemLoadsOpen(false)} className="mt-3 text-accent">Ocultar cierres</button>
                </div>
            ) : (
                <div className="lg:col-span-4 space-y-4 animate-fade-in">
                    <div className="bg-white dark:bg-secondary p-4 sm:p-5 rounded-2xl shadow-md border border-slate-200 dark:border-slate-800 flex flex-col h-full lg:max-h-[800px]">
                        <div className="mb-4 flex flex-col gap-3">
                            <div className="flex justify-between items-center pb-2 border-b border-slate-100 dark:border-slate-800">
                                <button onClick={() => setIsSystemLoadsOpen(!isSystemLoadsOpen)} className="text-xs sm:text-sm font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2 hover:text-accent transition-colors"><HistoryIcon className="w-4 h-4 text-accent" /> Cierres de Caja <ChevronDownIcon className={`w-4 h-4 transition-transform ${isSystemLoadsOpen ? 'rotate-180' : ''}`} /></button>
                                {isSystemLoadsOpen && hasMismatches && (
                                    <button 
                                        onClick={syncAllMismatches}
                                        className="px-2 py-1.5 bg-red-500 hover:bg-red-600 text-white text-[8px] font-black uppercase rounded-lg shadow-sm animate-pulse flex items-center gap-1 shrink-0"
                                        title="Sincronizar todos los cierres con diferencias"
                                    >
                                        <ArrowPathIcon className="w-3 h-3" /> Sincronizar Todo
                                    </button>
                                )}
                            </div>

                            {/* Combined and Responsive Date Picker ("la fecha") */}
                            <div className="bg-slate-50 dark:bg-slate-900/60 p-2.5 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-1.5">
                               <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block pl-1">Filtrar por Mes/Año</span>
                               <div className="flex items-center justify-between gap-1 bg-white dark:bg-slate-800 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                                  <button onClick={() => changeMonth(-1)} className="p-1.5 hover:bg-slate-50 dark:hover:bg-slate-750 rounded-lg text-accent transition-all" title="Mes Anterior">
                                     <ChevronLeftIcon className="w-4 h-4"/>
                                  </button>
                                  <div className="flex gap-1 text-center flex-grow justify-center min-w-0">
                                     <select value={selectedMonth} onChange={e => setSelectedMonth(parseInt(e.target.value))} className="bg-transparent text-slate-700 dark:text-slate-200 text-xs font-black outline-none border-0 text-center uppercase cursor-pointer max-w-[100px]">{monthNames.map((m, i) => <option key={i} value={i}>{m}</option>)}</select>
                                     <select value={selectedYear} onChange={e => setSelectedYear(parseInt(e.target.value))} className="bg-transparent text-slate-700 dark:text-slate-200 text-xs font-black outline-none border-0 text-center cursor-pointer">{years.map(y => <option key={y} value={y}>{y}</option>)}</select>
                                  </div>
                                  <button onClick={() => changeMonth(1)} className="p-1.5 hover:bg-slate-50 dark:hover:bg-slate-750 rounded-lg text-accent transition-all" title="Siguiente Mes">
                                     <ChevronRightIcon className="w-4 h-4"/>
                                  </button>
                               </div>
                            </div>

                            {/* Toggle Account Visibility */}
                            <div className="flex items-center justify-between gap-2">
                                 <button 
                                    onClick={() => setShowBothClosures(!showBothClosures)}
                                    className={`flex-grow py-2 px-3 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all border flex items-center justify-center gap-1.5
                                      ${showBothClosures 
                                        ? 'bg-accent/10 border-accent/20 text-accent shadow-sm' 
                                        : 'bg-slate-50 dark:bg-slate-850 text-slate-400 border-slate-100 dark:border-slate-750 hover:text-accent'}`}
                                    title="Ver todas las cuentas al tiempo o solo la seleccionada"
                                  >
                                    <SwapIcon className="w-3.5 h-3.5" />
                                    {showBothClosures ? 'Mostrar solo activa' : 'Mostrar todas las cuentas'}
                                  </button>
                            </div>

                            {/* Highly Responsive Tab Grid (Efectivo, QR, Addi, Sistecredito) */}
                            <div className="space-y-1">
                               <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block pl-1">Seleccionar Cuenta</span>
                               <div className="grid grid-cols-2 gap-1.5">
                                   <button 
                                     aria-label="Cuenta de cierres: cash" aria-pressed={closuresActiveTab === 'cash'} onClick={() => setClosuresActiveTab('cash')}
                                     className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border
                                       ${closuresActiveTab === 'cash' 
                                         ? 'bg-emerald-500 border-emerald-500 text-white shadow-md shadow-emerald-500/15' 
                                         : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-100 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750'}`}
                                   >
                                     <span className="text-xs">💵</span> Efectivo
                                   </button>
                                   <button 
                                     aria-label="Cuenta de cierres: qr" aria-pressed={closuresActiveTab === 'qr'} onClick={() => setClosuresActiveTab('qr')}
                                     className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border
                                       ${closuresActiveTab === 'qr' 
                                         ? 'bg-blue-500 border-blue-500 text-white shadow-md shadow-blue-500/15' 
                                         : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-100 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750'}`}
                                   >
                                     <span className="text-xs">📱</span> Pago QR
                                   </button>
                                   <button 
                                     aria-label="Cuenta de cierres: addi" aria-pressed={closuresActiveTab === 'addi'} onClick={() => setClosuresActiveTab('addi')}
                                     className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border
                                       ${closuresActiveTab === 'addi' 
                                         ? 'bg-indigo-600 border-indigo-600 text-white shadow-md shadow-indigo-600/15' 
                                         : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-100 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750'}`}
                                   >
                                     <span className="text-xs">💎</span> Addi
                                   </button>
                                   <button 
                                     aria-label="Cuenta de cierres: sistecredito" aria-pressed={closuresActiveTab === 'sistecredito'} onClick={() => setClosuresActiveTab('sistecredito')}
                                     className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border
                                       ${closuresActiveTab === 'sistecredito' 
                                         ? 'bg-orange-500 border-orange-500 text-white shadow-md shadow-orange-500/15' 
                                         : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-100 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750'}`}
                                   >
                                     <span className="text-xs">💳</span> Sistecredito
                                   </button>
                               </div>
                            </div>
                        </div>
                    {closuresActiveTab === 'sistecredito' && (
                        <div className="mb-4 p-3 bg-orange-50 dark:bg-orange-900/20 rounded-xl border border-orange-200 dark:border-orange-800 animate-fade-in">
                            <p className="text-[10px] font-black text-orange-600 uppercase mb-2 flex items-center gap-1"><HistoryIcon className="w-3 h-3"/> Conciliación por Rango (Sistecredito)</p>
                            <div className="grid grid-cols-2 gap-2 mb-3">
                                <div>
                                    <label className="text-[7px] font-bold text-gray-400 uppercase block mb-1">Desde</label>
                                    <input type="date" value={sisteRangeStart} onChange={e => setSisteRangeStart(e.target.value)} className="w-full bg-white dark:bg-gray-800 p-1.5 rounded-lg text-[9px] border outline-none font-bold" />
                                </div>
                                <div>
                                    <label className="text-[7px] font-bold text-gray-400 uppercase block mb-1">Hasta</label>
                                    <input type="date" value={sisteRangeEnd} onChange={e => setSisteRangeEnd(e.target.value)} className="w-full bg-white dark:bg-gray-800 p-1.5 rounded-lg text-[9px] border outline-none font-bold" />
                                </div>
                            </div>
                            {sisteRangeStart && sisteRangeEnd && (() => {
                                const start = new Date(sisteRangeStart);
                                const end = new Date(sisteRangeEnd);
                                let rangeTotal = 0;
                                let rangeOriginalTotal = 0;
                                let rangeCount = 0;
                                const matchingRangeItems: DailySystemTotal[] = [];
                                
                                dailySystemTotals.forEach(item => {
                                    const itemDate = new Date(item.date);
                                    if (itemDate >= start && itemDate <= end) {
                                        if (item.sistecredito !== 0 || item.transactions.sistecredito.length > 0) matchingRangeItems.push(item);
                                        rangeTotal += item.sistecredito;
                                        item.transactions.sistecredito.forEach(t => {
                                            // Extraer valor original de la descripción si es posible
                                            const match = t.description.match(/Valor: \$([\d.,]+)/);
                                            if (match) {
                                                const val = parseFloat(match[1].replace(/\./g, '').replace(/,/g, ''));
                                                rangeOriginalTotal += val;
                                            } else {
                                                rangeOriginalTotal += t.amount;
                                            }
                                            rangeCount++;
                                        });
                                    }
                                });
                                rangeTotal = Math.round(rangeTotal * 100) / 100;

                                const rangeId = `range_siste_${activeStoreId}_${sisteRangeStart}_${sisteRangeEnd}`;
                                const isRangeConfirmed = allRecords.some(r => r.id === rangeId);

                                return (
                                    <div className="space-y-2">
                                        <div className="flex justify-between items-end border-b border-orange-200 dark:border-orange-800 pb-2">
                                            <div className="flex flex-col">
                                                <span className="text-[8px] font-bold text-gray-500 uppercase">Total Bruto ({rangeCount})</span>
                                                <span className="text-xs font-black text-gray-700 dark:text-gray-300">{formatCOP(rangeOriginalTotal)}</span>
                                            </div>
                                            <div className="flex flex-col items-end">
                                                <span className="text-[8px] font-bold text-orange-600 uppercase">Total Neto (A Consignar)</span>
                                                <span className="text-sm font-black text-orange-600">{formatCOP(rangeTotal)}</span>
                                            </div>
                                        </div>
                                        <button 
                                            onClick={async () => {
                                                if (saveInFlightRef.current || rangeTotal === 0) return;
                                                if (sisteRangeStart.slice(0, 7) !== sisteRangeEnd.slice(0, 7)) {
                                                    const proceed = window.confirm('El rango seleccionado cruza más de un mes. Solo se incluirán las ventas del mes actualmente visible en pantalla. ¿Deseas continuar?');
                                                    if (!proceed) return;
                                                }
                                                saveInFlightRef.current = true;
                                                setIsSavingReconciliation(true);
                                                const description = `Conciliación Sistecredito Rango: ${sisteRangeStart} al ${sisteRangeEnd} (${rangeCount} ventas)`;
                                                const record: FinancialRecord = {
                                                    id: rangeId,
                                                    companyId,
                                                    date: sisteRangeEnd,
                                                    storeId: activeStoreId,
                                                    accountType: 'qr', // Se concilia en QR por defecto
                                                    amount: rangeTotal,
                                                    type: 'income_sales',
                                                    description,
                                                    subCategory: 'Cierre Sistecredito',
                                                    registeredBy: currentUser.name,
                                                    isConfirmed: true,
                                                    affectsCashBalance: true
                                                };
                                                try {
                                                    const rangeRef = doc(db, 'financialRecords', rangeId);
                                                    const collisionRefs = [
                                                        ...matchingRangeItems.map(item => doc(db, 'financialRecords', `daily_auto_${activeStoreId}_sistecredito_${item.date}`)),
                                                        ...matchingRangeItems.flatMap(item => item.transactions.sistecredito.map(t => doc(db, 'financialRecords', `trans_auto_${t.id}`)))
                                                    ];
                                                    const historyRef = doc(collection(db, 'financialRecordsHistory'));
                                                    await runTransaction(db, async tx => {
                                                        const rangeSnap = await tx.get(rangeRef);
                                                        if (rangeSnap.exists()) throw new Error('Este rango de Sistecredito ya fue conciliado.');
                                                        for (let offset = 0; offset < collisionRefs.length; offset += 20) {
                                                            const snaps = await Promise.all(collisionRefs.slice(offset, offset + 20).map(ref => tx.get(ref)));
                                                            if (snaps.some(snap => snap.exists())) {
                                                                throw new Error('Ya existen cierres diarios o transacciones individuales de Sistecredito conciliadas dentro de este rango. Elimínalos antes de conciliar el rango completo.');
                                                            }
                                                        }
                                                        tx.set(rangeRef, record);
                                                        tx.set(historyRef, {
                                                            id: historyRef.id,
                                                            companyId,
                                                            recordId: rangeId,
                                                            action: 'create',
                                                            timestamp: new Date().toISOString(),
                                                            changedBy: currentUser.name,
                                                            newState: record,
                                                            storeId: activeStoreId,
                                                            accountType: 'qr'
                                                        });
                                                    });
                                                    alert("Rango de Sistecredito conciliado correctamente en la cuenta QR.");
                                                } catch (e) {
                                                    console.error(e);
                                                    alert(e instanceof Error ? e.message : "Error al conciliar el rango.");
                                                } finally {
                                                    saveInFlightRef.current = false;
                                                    setIsSavingReconciliation(false);
                                                }
                                            }}
                                            disabled={isRangeConfirmed || rangeTotal === 0 || isSavingReconciliation}
                                            className={`w-full py-2 rounded-xl text-[9px] font-black uppercase transition-all ${isRangeConfirmed ? 'bg-green-500 text-white' : 'bg-orange-600 text-white shadow-lg hover:bg-orange-700 disabled:opacity-60'}`}
                                        >
                                            {isRangeConfirmed ? 'RANGO CONCILIADO OK' : 'CONCILIAR TODO EL RANGO'}
                                        </button>
                                    </div>
                                );
                            })()}
                        </div>
                    )}
                        <div className="space-y-3 overflow-y-auto pr-1 scrollbar-hide animate-fade-in max-h-[300px] lg:max-h-none">
                            {dailySystemTotals.map((item) => {
                                const cashRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_cash_${item.date}`);
                                const isCashConfirmed = !!cashRecord;
                                const isCashMismatch = isCashConfirmed && cashRecord.amount !== item.cash;

                                const qrRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_qr_${item.date}`);
                                const isQrConfirmed = !!qrRecord;
                                const isQrMismatch = isQrConfirmed && qrRecord.amount !== item.qr;

                                const addiRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_addi_${item.date}`);
                                const isAddiConfirmed = !!addiRecord;
                                const isAddiMismatch = isAddiConfirmed && addiRecord.amount !== item.addi;

                                const sisteRecord = records.find(r => r.id === `daily_auto_${activeStoreId}_sistecredito_${item.date}`);
                                const isSisteConfirmed = !!sisteRecord;
                                const isSisteMismatch = isSisteConfirmed && sisteRecord.amount !== item.sistecredito;

                                const isExpanded = expandedSystemLoadId === item.date;
                                
                                return (
                                    <div key={item.date} className="p-3 sm:p-4 bg-gray-5 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-700 rounded-xl space-y-2.5 transition-all">
                                        <div className="flex justify-between items-center border-b dark:border-gray-700 pb-1">
                                            <p className="text-[9px] sm:text-xs font-black text-gray-700 dark:text-gray-300 uppercase tracking-tighter">{item.date}</p>
                                        </div>
                                        {(showBothClosures || closuresActiveTab === 'cash') && (
                                            <div className="flex justify-between items-center">
                                                <div className="min-w-0"><p className="text-[8px] font-black text-gray-400 uppercase">EFEC:</p><p className={`text-xs sm:text-sm font-black ${item.cash >= 0 ? 'text-green-600' : 'text-red-500'}`}>{formatCOP(item.cash)}</p></div>
                                                <button onClick={() => confirmDailyTotal(item.date, item.cash, 'cash')} disabled={(!isCashMismatch && isCashConfirmed) || item.cash === 0} className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase transition-all ${isCashMismatch ? 'bg-red-500 text-white shadow-lg animate-pulse' : (isCashConfirmed ? 'bg-green-500 text-white' : 'bg-white dark:bg-gray-700 text-accent border border-accent/20')}`}>{isCashMismatch ? 'DIFERENCIA' : (isCashConfirmed ? 'OK' : 'CONCILIAR')}</button>
                                            </div>
                                        )}
                                        {(showBothClosures || closuresActiveTab === 'qr') && (
                                            <div className="flex justify-between items-center">
                                                <div className="min-w-0"><p className="text-[8px] font-black text-gray-400 uppercase">QR:</p><p className={`text-xs sm:text-sm font-black ${item.qr >= 0 ? 'text-blue-600' : 'text-red-500'}`}>{formatCOP(item.qr)}</p></div>
                                                <button onClick={() => confirmDailyTotal(item.date, item.qr, 'qr')} disabled={(!isQrMismatch && isQrConfirmed) || item.qr === 0} className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase transition-all ${isQrMismatch ? 'bg-red-500 text-white shadow-lg animate-pulse' : (isQrConfirmed ? 'bg-green-500 text-white' : 'bg-white dark:bg-gray-700 text-accent border border-accent/20')}`}>{isQrMismatch ? 'DIFERENCIA' : (isQrConfirmed ? 'OK' : 'CONCILIAR')}</button>
                                            </div>
                                        )}
                                        {(showBothClosures || closuresActiveTab === 'addi') && (
                                            <div className="flex justify-between items-center">
                                                <div className="min-w-0"><p className="text-[8px] font-black text-gray-400 uppercase">ADDI:</p><p className={`text-xs sm:text-sm font-black ${item.addi >= 0 ? 'text-indigo-600' : 'text-red-500'}`}>{formatCOP(item.addi)}</p></div>
                                                <button onClick={() => confirmDailyTotal(item.date, item.addi, 'qr', undefined, 'addi')} disabled={(!isAddiMismatch && isAddiConfirmed) || item.addi === 0} className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase transition-all ${isAddiMismatch ? 'bg-red-500 text-white shadow-lg animate-pulse' : (isAddiConfirmed ? 'bg-green-500 text-white' : 'bg-white dark:bg-gray-700 text-accent border border-accent/20')}`}>{isAddiMismatch ? 'DIFERENCIA' : (isAddiConfirmed ? 'OK' : 'CONCILIAR')}</button>
                                            </div>
                                        )}
                                        {(showBothClosures || closuresActiveTab === 'sistecredito') && (
                                            <div className="flex justify-between items-center">
                                                <div className="min-w-0"><p className="text-[8px] font-black text-gray-400 uppercase">SISTE:</p><p className={`text-xs sm:text-sm font-black ${item.sistecredito >= 0 ? 'text-orange-600' : 'text-red-500'}`}>{formatCOP(item.sistecredito)}</p></div>
                                                <button onClick={() => confirmDailyTotal(item.date, item.sistecredito, 'qr', undefined, 'sistecredito')} disabled={(!isSisteMismatch && isSisteConfirmed) || item.sistecredito === 0} className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase transition-all ${isSisteMismatch ? 'bg-red-500 text-white shadow-lg animate-pulse' : (isSisteConfirmed ? 'bg-green-500 text-white' : 'bg-white dark:bg-gray-700 text-accent border border-accent/20')}`}>{isSisteMismatch ? 'DIFERENCIA' : (isSisteConfirmed ? 'OK' : 'CONCILIAR')}</button>
                                            </div>
                                        )}

                                        <div className="mt-3 space-y-3 pt-3 border-t border-dashed border-gray-300 dark:border-gray-600 animate-fade-in">
                                            {/* Sección QR */}
                                                {(showBothClosures || closuresActiveTab === 'qr') && (
                                                    <div>
                                                        <p className="text-[8px] font-black text-blue-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                                                            <BuildingStorefrontIcon className="w-2.5 h-2.5" /> Desglose QR ({item.transactions.qr.length})
                                                        </p>
                                                        <div className="space-y-1">
                                                            {item.transactions.qr.length > 0 ? item.transactions.qr.map(t => {
                                                                const recordId = `trans_auto_${t.id}`;
                                                                const existingRecord = allRecords.find(r => r.id === recordId);
                                                                const isTransConfirmed = !!existingRecord;
                                                                const isAmountMismatch = isTransConfirmed && existingRecord.amount !== t.amount;
                                                                const isAccountMismatch = isTransConfirmed && existingRecord.accountType !== 'qr';

                                                                return (
                                                                    <div key={t.id} className={`flex justify-between items-center text-[9px] p-1.5 rounded-lg border ${isAmountMismatch || isAccountMismatch ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800' : 'bg-white dark:bg-black/20 border-gray-100 dark:border-gray-800'}`}>
                                                                        <div className="min-w-0 flex items-center gap-2">
                                                                            <span className="text-gray-400 font-mono">{t.time}</span>
                                                                            <div className="flex flex-col">
                                                                                <span className="font-bold text-gray-700 dark:text-gray-300 truncate inline-block max-w-[100px]">{t.description}</span>
                                                                                {isAmountMismatch && <span className="text-[7px] text-red-500 font-bold">Conciliado: {formatCOP(existingRecord.amount)}</span>}
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex items-center gap-2">
                                                                            <span className="font-black text-blue-600">{formatCOP(t.amount)}</span>
                                                                            <div className="flex flex-col items-end gap-1">
                                                                                <button 
                                                                                    onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t)}
                                                                                    className={`px-1.5 py-0.5 rounded text-[7px] font-black uppercase transition-all ${isTransConfirmed ? (isAmountMismatch || isAccountMismatch ? 'bg-red-500 text-white' : 'bg-green-500 text-white') : 'bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-600 hover:text-white'}`}
                                                                                >
                                                                                    {isTransConfirmed ? (isAmountMismatch ? 'DIFERENCIA' : (isAccountMismatch ? 'OTRA CUENTA' : 'OK')) : 'CONCILIAR'}
                                                                                </button>
                                                                                {isTransConfirmed && (isAmountMismatch || isAccountMismatch) && (
                                                                                    <button 
                                                                                        onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t)}
                                                                                        className="text-[7px] text-blue-500 font-bold hover:underline"
                                                                                    >
                                                                                        ACTUALIZAR
                                                                                    </button>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                );
                                                            }) : <p className="text-[8px] text-gray-400 italic pl-1">Sin transacciones QR</p>}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Sección ADDI */}
                                                {(showBothClosures || closuresActiveTab === 'addi') && (
                                                    <div>
                                                        <p className="text-[8px] font-black text-indigo-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                                                            <PlusCircleIcon className="w-2.5 h-2.5" /> Desglose ADDI ({item.transactions.addi.length})
                                                        </p>
                                                        <div className="space-y-1">
                                                            {item.transactions.addi.length > 0 ? item.transactions.addi.map(t => {
                                                                const recordId = `trans_auto_${t.id}`;
                                                                const existingRecord = allRecords.find(r => r.id === recordId);
                                                                const isTransConfirmed = !!existingRecord;
                                                                const isAmountMismatch = isTransConfirmed && existingRecord.amount !== t.amount;
                                                                const isAccountMismatch = isTransConfirmed && existingRecord.accountType !== 'qr';

                                                                return (
                                                                    <div key={t.id} className={`flex justify-between items-center text-[9px] p-1.5 rounded-lg border ${isAmountMismatch || isAccountMismatch ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800' : 'bg-white dark:bg-black/20 border-gray-100 dark:border-gray-800'}`}>
                                                                        <div className="min-w-0 flex items-center gap-2">
                                                                            <span className="text-gray-400 font-mono">{t.time}</span>
                                                                            <div className="flex flex-col">
                                                                                <span className="font-bold text-gray-700 dark:text-gray-300 truncate inline-block max-w-[100px]">{t.description}</span>
                                                                                {isAmountMismatch && <span className="text-[7px] text-red-500 font-bold">Conciliado: {formatCOP(existingRecord.amount)}</span>}
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex items-center gap-2">
                                                                            <span className={`font-black text-indigo-600`}>{formatCOP(t.amount)}</span>
                                                                            <div className="flex flex-col items-end gap-1">
                                                                                <button 
                                                                                    onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t, 'addi')}
                                                                                    className={`px-1.5 py-0.5 rounded text-[7px] font-black uppercase transition-all ${isTransConfirmed ? (isAmountMismatch || isAccountMismatch ? 'bg-red-500 text-white' : 'bg-green-500 text-white') : 'bg-indigo-50 text-indigo-600 border border-indigo-200 hover:bg-indigo-600 hover:text-white'}`}
                                                                                >
                                                                                    {isTransConfirmed ? (isAmountMismatch ? 'DIFERENCIA' : (isAccountMismatch ? 'OTRA CUENTA' : 'OK')) : 'CONCILIAR'}
                                                                                </button>
                                                                                {isTransConfirmed && (isAmountMismatch || isAccountMismatch) && (
                                                                                    <button 
                                                                                        onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t, 'addi')}
                                                                                        className="text-[7px] text-blue-500 font-bold hover:underline"
                                                                                    >
                                                                                        ACTUALIZAR
                                                                                    </button>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                );
                                                            }) : <p className="text-[8px] text-gray-400 italic pl-1">Sin transacciones Addi</p>}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Sección SISTECREDITO */}
                                                {(showBothClosures || closuresActiveTab === 'sistecredito') && (
                                                    <div>
                                                        <p className="text-[8px] font-black text-orange-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                                                            <PlusCircleIcon className="w-2.5 h-2.5" /> Desglose SISTECREDITO ({item.transactions.sistecredito.length})
                                                        </p>
                                                        <div className="space-y-1">
                                                            {item.transactions.sistecredito.length > 0 ? item.transactions.sistecredito.map(t => {
                                                                const recordId = `trans_auto_${t.id}`;
                                                                const existingRecord = allRecords.find(r => r.id === recordId);
                                                                const isTransConfirmed = !!existingRecord;
                                                                const isAmountMismatch = isTransConfirmed && existingRecord.amount !== t.amount;
                                                                const isAccountMismatch = isTransConfirmed && existingRecord.accountType !== 'qr';

                                                                return (
                                                                    <div key={t.id} className={`flex justify-between items-center text-[9px] p-1.5 rounded-lg border ${isAmountMismatch || isAccountMismatch ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800' : 'bg-white dark:bg-black/20 border-gray-100 dark:border-gray-800'}`}>
                                                                        <div className="min-w-0 flex items-center gap-2">
                                                                            <span className="text-gray-400 font-mono">{t.time}</span>
                                                                            <div className="flex flex-col">
                                                                                <span className="font-bold text-gray-700 dark:text-gray-300 truncate inline-block max-w-[100px]">{t.description}</span>
                                                                                {isAmountMismatch && <span className="text-[7px] text-red-500 font-bold">Conciliado: {formatCOP(existingRecord.amount)}</span>}
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex items-center gap-2">
                                                                            <span className={`font-black text-orange-600`}>{formatCOP(t.amount)}</span>
                                                                            <div className="flex flex-col items-end gap-1">
                                                                                <button 
                                                                                    onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t, 'sistecredito')}
                                                                                    className={`px-1.5 py-0.5 rounded text-[7px] font-black uppercase transition-all ${isTransConfirmed ? (isAmountMismatch || isAccountMismatch ? 'bg-red-500 text-white' : 'bg-green-500 text-white') : 'bg-orange-50 text-orange-600 border border-orange-200 hover:bg-orange-600 hover:text-white'}`}
                                                                                >
                                                                                    {isTransConfirmed ? (isAmountMismatch ? 'DIFERENCIA' : (isAccountMismatch ? 'OTRA CUENTA' : 'OK')) : 'CONCILIAR'}
                                                                                </button>
                                                                                {isTransConfirmed && (isAmountMismatch || isAccountMismatch) && (
                                                                                    <button 
                                                                                        onClick={() => confirmDailyTotal(item.date, t.amount, 'qr', t, 'sistecredito')}
                                                                                        className="text-[7px] text-blue-500 font-bold hover:underline"
                                                                                    >
                                                                                        ACTUALIZAR
                                                                                    </button>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                );
                                                            }) : <p className="text-[8px] text-gray-400 italic pl-1">Sin transacciones Sistecredito</p>}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Sección Efectivo */}
                                                {(showBothClosures || closuresActiveTab === 'cash') && (
                                                    <div>
                                                        <p className="text-[8px] font-black text-green-600 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                                                            <DollarIcon className="w-2.5 h-2.5" /> Desglose EFECTIVO ({item.transactions.cash.length})
                                                        </p>
                                                        <div className="space-y-1">
                                                            {item.transactions.cash.length > 0 ? item.transactions.cash.map(t => {
                                                                const recordId = `trans_auto_${t.id}`;
                                                                const existingRecord = allRecords.find(r => r.id === recordId);
                                                                const isTransConfirmed = !!existingRecord;
                                                                const isAmountMismatch = isTransConfirmed && existingRecord.amount !== t.amount;
                                                                const isAccountMismatch = isTransConfirmed && existingRecord.accountType !== 'cash';

                                                                return (
                                                                    <div key={t.id} className={`flex justify-between items-center text-[9px] p-1.5 rounded-lg border ${isAmountMismatch || isAccountMismatch ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800' : 'bg-white dark:bg-black/20 border-gray-100 dark:border-gray-800'}`}>
                                                                        <div className="min-w-0 flex items-center gap-2">
                                                                            <span className="text-gray-400 font-mono">{t.time}</span>
                                                                            <div className="flex flex-col">
                                                                                <span className="font-bold text-gray-700 dark:text-gray-300 truncate inline-block max-w-[100px]">{t.description}</span>
                                                                                {isAmountMismatch && <span className="text-[7px] text-red-500 font-bold">Conciliado: {formatCOP(existingRecord.amount)}</span>}
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex items-center gap-2">
                                                                            <span className={`font-black ${t.amount >= 0 ? 'text-green-600' : 'text-red-500'}`}>{formatCOP(t.amount)}</span>
                                                                            <div className="flex flex-col items-end gap-1">
                                                                                <button 
                                                                                    onClick={() => confirmDailyTotal(item.date, t.amount, 'cash', t)}
                                                                                    className={`px-1.5 py-0.5 rounded text-[7px] font-black uppercase transition-all ${isTransConfirmed ? (isAmountMismatch || isAccountMismatch ? 'bg-red-500 text-white' : 'bg-green-500 text-white') : 'bg-green-50 text-green-600 border border-green-200 hover:bg-green-600 hover:text-white'}`}
                                                                                >
                                                                                    {isTransConfirmed ? (isAmountMismatch ? 'DIFERENCIA' : (isAccountMismatch ? 'OTRA CUENTA' : 'OK')) : 'CONCILIAR'}
                                                                                </button>
                                                                                {isTransConfirmed && (isAmountMismatch || isAccountMismatch) && (
                                                                                    <button 
                                                                                        onClick={() => confirmDailyTotal(item.date, t.amount, 'cash', t)}
                                                                                        className="text-[7px] text-blue-500 font-bold hover:underline"
                                                                                    >
                                                                                        ACTUALIZAR
                                                                                    </button>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                );
                                                            }) : <p className="text-[8px] text-gray-400 italic pl-1">Sin transacciones efectivo</p>}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                    </div>
                                );
                            })}
                            {dailySystemTotals.length === 0 && <p className="text-[10px] text-center text-gray-400 italic py-4">Sin datos en este periodo.</p>}
                        </div>
                </div>
            </div>
            ))}

            <div className={`${isSystemLoadsOpen ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4 transition-all duration-300`}>
                <div className="sticky top-[120px] md:top-[120px] z-50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm -mx-1 px-1 py-2">
                    <div className="bg-white dark:bg-secondary p-2 rounded-2xl shadow-md border border-slate-200 dark:border-slate-800 flex items-center gap-1.5 sm:gap-2">
                        {!isSystemLoadsOpen && (
                            <button 
                                onClick={() => setIsSystemLoadsOpen(true)}
                                className="p-2 sm:p-2.5 bg-accent/10 text-accent rounded-xl hover:bg-accent hover:text-white transition-all flex items-center gap-1.5 border border-accent/20 h-full"
                                title="Mostrar Cierres de Caja"
                            >
                                <HistoryIcon className="w-4 h-4 sm:w-5 h-5" />
                                <span className="text-[10px] font-black uppercase hidden sm:inline">Cierres</span>
                            </button>
                        )}
                        <button aria-label="Cuenta del libro: cash" aria-pressed={activeTab === 'cash'} onClick={() => setActiveTab('cash')} className={`flex-1 py-2 sm:py-3 rounded-xl text-[8px] sm:text-[10px] font-black uppercase transition-all flex items-center justify-center gap-1.5 ${activeTab === 'cash' ? 'bg-accent text-white shadow-lg' : 'text-gray-400'}`}><DollarIcon className="w-4 h-4 sm:w-5 h-5" /> {getAccountName('cash')}</button>
                        <button aria-label="Cuenta del libro: qr" aria-pressed={activeTab === 'qr'} onClick={() => setActiveTab('qr')} className={`flex-1 py-2 sm:py-3 rounded-xl text-[8px] sm:text-[10px] font-black uppercase transition-all flex items-center justify-center gap-1.5 ${activeTab === 'qr' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400'}`}><BuildingStorefrontIcon className="w-4 h-4 sm:w-5 h-5" /> {getAccountName('qr')}</button>
                    </div>
                </div>

                <div className="bg-white dark:bg-secondary rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col min-h-[500px]">
                    <div className="p-4 border-b dark:border-slate-800 flex flex-col gap-4 bg-gray-50 dark:bg-gray-900/50">
                        {/* Filtros Superiores del Libro */}
                        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                            <div className="relative w-full md:w-64">
                                <input type="text" placeholder="Filtrar libro..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full bg-white dark:bg-gray-800 border-2 border-transparent focus:border-accent rounded-xl py-2 px-10 outline-none text-xs sm:text-sm font-bold shadow-inner" />
                                <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4 sm:w-5 h-5" />
                            </div>

                            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                                <div className="flex items-center gap-1.5 bg-white dark:bg-gray-800 p-1.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-inner flex-grow">
                                    <input type="date" value={ledgerStartDate} onChange={e => setLedgerStartDate(e.target.value)} className="bg-transparent text-[10px] sm:text-xs font-bold outline-none uppercase w-full" />
                                    <span className="text-gray-300">|</span>
                                    <input type="date" value={ledgerEndDate} onChange={e => setLedgerEndDate(e.target.value)} className="bg-transparent text-[10px] sm:text-xs font-bold outline-none uppercase w-full" />
                                </div>
                                <button onClick={() => { setLedgerStartDate(''); setLedgerEndDate(''); setSearchTerm(''); setFinanceTypeFilter('all'); }} className="p-2 text-gray-400 hover:text-red-500" title="Limpiar filtros"><CrossIcon className="w-5 h-5" /></button>
                                <button 
                                    onClick={() => handleExportAccountExcel()} 
                                    className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-md font-black text-[9px] sm:text-xs uppercase flex items-center gap-1.5 transition-all hover:scale-105 shrink-0" 
                                    title="Descargar todos los movimientos de la cuenta en Excel (.csv)"
                                >
                                    <DownloadIcon className="w-4 h-4" />
                                    <span className="hidden sm:inline">Descargar Excel</span>
                                    <span className="sm:hidden">Excel</span>
                                </button>
                            </div>
                        </div>

                        {/* Totales Rápidos de la Vista Filtrada */}
                        <div className="flex justify-between items-center">
                            <div className="flex gap-4">
                                <button 
                                    onClick={() => setFinanceTypeFilter(financeTypeFilter === 'income' ? 'all' : 'income')}
                                    className={`flex flex-col px-3 py-1 rounded-xl transition-all border ${financeTypeFilter === 'income' ? 'bg-green-500 text-white border-green-600 shadow-md' : 'bg-white dark:bg-gray-800 text-gray-500 border-gray-200 dark:border-gray-700'}`}
                                >
                                    <span className="text-[8px] font-black uppercase opacity-80">Visible Ingresos</span>
                                    <span className="text-xs font-black">{formatCOP(visibleTotals.income)}</span>
                                </button>
                                <button 
                                    onClick={() => setFinanceTypeFilter(financeTypeFilter === 'expense' ? 'all' : 'expense')}
                                    className={`flex flex-col px-3 py-1 rounded-xl transition-all border ${financeTypeFilter === 'expense' ? 'bg-red-500 text-white border-red-600 shadow-md' : 'bg-white dark:bg-gray-800 text-gray-500 border-gray-200 dark:border-gray-700'}`}
                                >
                                    <span className="text-[8px] font-black uppercase opacity-80">Visible Gastos</span>
                                    <span className="text-xs font-black">{formatCOP(visibleTotals.expense)}</span>
                                </button>
                            </div>

                            <div className="text-right">
                                <p className="text-[8px] sm:text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">Saldo Real Cuenta</p>
                                <p className={`text-sm sm:text-xl font-black leading-none ${currentBalance >= 0 ? 'text-green-600' : 'text-red-500'}`}>{formatCOP(currentBalance)}</p>
                            </div>
                            <button aria-label="Agregar movimiento" disabled={isSavingReconciliation} onClick={() => { if (!manualEntries.length) handleAddRow(); setShowAddModal(true); }} className="p-2.5 sm:p-3 bg-accent text-white rounded-xl shadow-lg hover:scale-105 transition-all"><PlusCircleIcon className="w-5 h-5 sm:w-6 h-6" /></button>
                        </div>
                    </div>
                    
                    <div className="flex items-center justify-between gap-2 px-4 py-2 border-b dark:border-slate-800 text-xs">
                        <span>{ledger.loading ? 'Cargando libro…' : ledger.reading ? 'Buscando movimientos…' : `${recordsWithBalance.length} movimientos${ledger.hasMore ? ' cargados' : ''}`} · Página {pageIndex + 1}</span>
                        <div className="flex gap-2">
                            <button type="button" disabled={pageIndex === 0} onClick={() => setLedgerPage(pageIndex - 1)} className="px-3 py-2 rounded-lg bg-accent/10 disabled:opacity-40">Anterior</button>
                            <button type="button" disabled={pageIndex === maxLedgerPage && !ledger.hasMore || ledger.reading} onClick={async () => { try { if (pageIndex === maxLedgerPage && ledger.hasMore) await ledger.loadMore(); setLedgerPage(pageIndex + 1); } catch { setSaveStatus({ state: 'error', message: 'No se pudo cargar la siguiente página. Intenta nuevamente.' }); } }} className="px-3 py-2 rounded-lg bg-accent/10 disabled:opacity-40">Siguiente</button>
                        </div>
                    </div>
                    <div className="flex-grow overflow-x-auto">
                        <table className="w-full text-left border-collapse text-[10px] sm:text-xs">
                            <thead>
                                <tr className="bg-gray-100 dark:bg-gray-800 text-[8px] sm:text-[10px] font-black uppercase text-gray-500 border-b dark:border-gray-700">
                                    <th className="p-3 sm:p-4 w-10 text-center" title="Seleccionar o deseleccionar todos los movimientos visibles">
                                        <input 
                                            type="checkbox" 
                                            checked={isAllVisibleSelected} 
                                            ref={input => { if (input) input.indeterminate = isSomeVisibleSelected; }}
                                            onChange={handleToggleSelectAll} 
                                            className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600" 
                                        />
                                    </th>
                                    <th className="p-3 sm:p-4">Fecha</th>
                                    <th className="p-3 sm:p-4">Concepto</th>
                                    <th className="p-3 sm:p-4">Cat.</th>
                                    <th className="p-3 sm:p-4 text-right">Monto</th>
                                    <th className="p-3 sm:p-4 text-right">Saldo</th>
                                    <th className="p-3 sm:p-4 w-12 text-center">Acción</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y dark:divide-gray-800">
                                {!ledger.indexed && pageIndex === maxLedgerPage && (!ledgerStartDate || new Date(ledgerStartDate) <= new Date(records[records.length-1]?.date || Date.now())) && searchTerm === '' && financeTypeFilter === 'all' && (
                                    <tr className="bg-accent/5 font-black italic">
                                        <td className="p-3 sm:p-4 text-center text-gray-300">--</td>
                                        <td className="p-3 sm:p-4 text-gray-400">---</td>
                                        <td className="p-3 sm:p-4 text-accent uppercase tracking-widest">Saldo Inicial Apertura</td>
                                        <td className="p-3 sm:p-4 text-gray-400">APERTURA</td>
                                        <td className="p-3 sm:p-4 text-right">{formatCOP(initialBalanceValue)}</td>
                                        <td className="p-3 sm:p-4 text-right bg-accent/10">{formatCOP(initialBalanceValue)}</td>
                                        <td className="p-3 sm:p-4"></td>
                                    </tr>
                                )}
                                {displayedRecords.map(record => {
                                    const isSelected = selectedRecordIds.has(record.id);
                                    return (
                                        <tr 
                                            key={record.id} 
                                            onClick={() => handleToggleSelectRecord(record.id)}
                                            className={`transition-colors group cursor-pointer select-none ${
                                                isSelected 
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-l-4 border-l-emerald-500 font-medium' 
                                                    : 'hover:bg-accent/5'
                                            } ${record.affectsCashBalance === false ? 'opacity-50 italic' : ''}`}
                                        >
                                            <td className="p-3 sm:p-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                <input 
                                                    type="checkbox" 
                                                    checked={isSelected} 
                                                    onChange={() => handleToggleSelectRecord(record.id)}
                                                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600" 
                                                />
                                            </td>
                                            <td className="p-3 sm:p-4 font-mono text-gray-500 whitespace-nowrap">
                                                <div className="flex flex-col">
                                                    <span>{getLocalDateString(record.date)}</span>
                                                    <span className="text-[8px] sm:text-[10px] font-black text-accent">{record.date.includes('T') ? record.date.split('T')[1]?.slice(0, 5) : '--:--'}</span>
                                                </div>
                                            </td>
                                            <td className="p-3 sm:p-4 min-w-[120px] sm:min-w-[200px]">
                                                <div className="flex flex-col gap-1">
                                                    <FinancialRecordConcept record={record} stores={filteredStores} />
                                                    <p className="text-[8px] text-gray-400">Por: {record.registeredBy}</p>
                                                </div>
                                            </td>
                                            <td className="p-3 sm:p-4 uppercase font-black text-[8px] sm:text-[9px] text-gray-500 truncate max-w-[60px]">{record.subCategory || 'Varios'}</td>
                                            <td className={`p-3 sm:p-4 text-right font-black ${record.amount >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                                                {record.amount >= 0 ? '+' : ''}{formatCOP(record.amount)}
                                            </td>
                                            <td className="p-3 sm:p-4 text-right font-black bg-accent/5">
                                                {record.affectsCashBalance !== false ? formatCOP(record.saldo) : '--'}
                                            </td>
                                            <td className="p-3 sm:p-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                <div className="flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                                                    <button onClick={() => handleOpenEdit(record)} className="p-1.5 text-gray-400 hover:text-accent" title="Editar"><EditIcon className="w-4 h-4" /></button>
                                                    <button onClick={() => handleDeleteRecord(record)} className="p-1.5 text-gray-400 hover:text-red-500" title="Eliminar"><TrashIcon className="w-4 h-4" /></button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-gray-50 dark:bg-gray-900 border-t-2 border-gray-200 dark:border-gray-700">
                                {selectedStats && (
                                    <tr className="bg-emerald-500/15 dark:bg-emerald-950/60 border-b-2 border-emerald-500/40 text-[9px] sm:text-[11px] font-black text-emerald-950 dark:text-emerald-100">
                                        <td className="p-2 sm:p-3 text-center">
                                            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                                        </td>
                                        <td className="p-2 sm:p-3 uppercase text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                                            SELECCIÓN ({selectedStats.count})
                                        </td>
                                        <td className="p-2 sm:p-3">
                                            <div className="flex flex-wrap items-center gap-2 text-[8px] sm:text-[10px] uppercase font-bold text-gray-600 dark:text-gray-300">
                                                <span>Prom: {formatCOP(selectedStats.average)}</span>
                                                {selectedStats.positiveSum > 0 && <span className="text-green-600 dark:text-green-400">+In: {formatCOP(selectedStats.positiveSum)}</span>}
                                                {selectedStats.negativeSum > 0 && <span className="text-red-600 dark:text-red-400">-Out: {formatCOP(selectedStats.negativeSum)}</span>}
                                            </div>
                                        </td>
                                        <td className="p-2 sm:p-3 uppercase text-[8px] sm:text-[9px] text-right text-emerald-700 dark:text-emerald-300">
                                            SUMA EXCEL:
                                        </td>
                                        <td className={`p-2 sm:p-3 text-right text-xs sm:text-sm font-black ${selectedStats.sum >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                                            {selectedStats.sum >= 0 ? '+' : ''}{formatCOP(selectedStats.sum)}
                                        </td>
                                        <td className="p-2 sm:p-3 text-right" colSpan={2}>
                                            <div className="flex items-center justify-end gap-1.5">
                                                <button
                                                    onClick={() => handleExportAccountExcel(selectedStats.records, `seleccion_${getAccountName(activeTab).toLowerCase()}`)}
                                                    className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[8px] sm:text-[9px] font-black uppercase flex items-center gap-1 shadow-xs transition-all"
                                                    title="Descargar selección en Excel"
                                                >
                                                    <DownloadIcon className="w-3 h-3" />
                                                    <span>Excel</span>
                                                </button>
                                                <button
                                                    onClick={() => setSelectedRecordIds(new Set())}
                                                    className="px-2 py-1 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-lg text-[8px] sm:text-[9px] font-black uppercase transition-all"
                                                >
                                                    Limpiar
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                )}
                                <tr className="font-black">
                                    <td className="p-3 sm:p-4 text-center text-gray-400 text-[8px]">{recordsWithBalance.length}</td>
                                    <td className="p-3 sm:p-4 text-gray-400 uppercase text-[8px]">TOTALES VISIBLES</td>
                                    <td className="p-3 sm:p-4">
                                        <div className="flex gap-4 text-[9px] uppercase">
                                            <span className="text-green-600">IN: {formatCOP(visibleTotals.income)}</span>
                                            <span className="text-red-500">OUT: {formatCOP(visibleTotals.expense)}</span>
                                        </div>
                                    </td>
                                    <td className="p-3 sm:p-4 uppercase text-[8px] text-gray-400"></td>
                                    <td className="p-3 sm:p-4 text-right text-gray-400 uppercase text-[8px]">NETO:</td>
                                    <td className={`p-3 sm:p-4 text-right ${visibleTotals.net >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                                        {formatCOP(visibleTotals.net)}
                                    </td>
                                    <td className="p-3 sm:p-4"></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                {/* Barra Flotante de Selección y Suma estilo Excel */}
                {selectedStats && (
                    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[500] w-[95%] max-w-4xl bg-gray-900/95 dark:bg-slate-900/95 text-white backdrop-blur-md px-4 py-3 rounded-2xl shadow-2xl border border-emerald-500/50 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                        <div className="flex items-center gap-3">
                            <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-500 text-gray-950 font-black text-xs">
                                {selectedStats.count}
                            </span>
                            <div className="flex flex-col">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                    Movimientos Seleccionados
                                </span>
                                <span className="text-xs font-semibold text-emerald-400">
                                    Cálculo rápido tipo hoja de cálculo
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 sm:gap-6 bg-gray-800/80 dark:bg-black/50 px-3 sm:px-4 py-2 rounded-xl border border-gray-700/60">
                            <div className="flex flex-col">
                                <span className="text-[8px] sm:text-[9px] uppercase font-bold text-gray-400">Suma Total</span>
                                <span className={`text-sm sm:text-base font-black ${selectedStats.sum >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                    {selectedStats.sum >= 0 ? '+' : ''}{formatCOP(selectedStats.sum)}
                                </span>
                            </div>
                            <div className="h-6 w-px bg-gray-700 hidden sm:block"></div>
                            <div className="flex flex-col hidden sm:flex">
                                <span className="text-[8px] sm:text-[9px] uppercase font-bold text-gray-400">Promedio</span>
                                <span className="text-xs font-black text-gray-200">{formatCOP(selectedStats.average)}</span>
                            </div>
                            {selectedStats.positiveSum > 0 && (
                                <>
                                    <div className="h-6 w-px bg-gray-700 hidden sm:block"></div>
                                    <div className="flex flex-col hidden sm:flex">
                                        <span className="text-[8px] sm:text-[9px] uppercase font-bold text-gray-400">Ingresos</span>
                                        <span className="text-xs font-black text-green-400">+{formatCOP(selectedStats.positiveSum)}</span>
                                    </div>
                                </>
                            )}
                            {selectedStats.negativeSum > 0 && (
                                <>
                                    <div className="h-6 w-px bg-gray-700 hidden sm:block"></div>
                                    <div className="flex flex-col hidden sm:flex">
                                        <span className="text-[8px] sm:text-[9px] uppercase font-bold text-gray-400">Gastos</span>
                                        <span className="text-xs font-black text-red-400">-{formatCOP(selectedStats.negativeSum)}</span>
                                    </div>
                                </>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                onClick={handleCopySum}
                                className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl text-[10px] sm:text-xs font-black uppercase flex items-center gap-1.5 border border-gray-700 transition-all active:scale-95"
                                title="Copiar suma al portapapeles"
                            >
                                <CopyIcon className="w-3.5 h-3.5 text-accent" />
                                <span>{copiedSum ? 'Copiado!' : 'Copiar'}</span>
                            </button>
                            <button
                                onClick={() => handleExportAccountExcel(selectedStats.records, `seleccion_${getAccountName(activeTab).toLowerCase()}`)}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[10px] sm:text-xs font-black uppercase flex items-center gap-1.5 shadow-md transition-all active:scale-95"
                                title="Exportar movimientos seleccionados a Excel"
                            >
                                <DownloadIcon className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Exportar Selección</span>
                                <span className="sm:hidden">Excel</span>
                            </button>
                            <button
                                onClick={() => setSelectedRecordIds(new Set())}
                                className="p-1.5 text-gray-400 hover:text-white rounded-xl transition-all"
                                title="Limpiar selección"
                            >
                                <CrossIcon className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>

        {/* MODAL INGRESOS MANUALES */}
        {showAddModal && (
            <ManualEntryModalShell saving={isSavingReconciliation} onClose={() => setShowAddModal(false)}>
                    <div className="px-3 py-2 sm:p-5 bg-accent text-white flex justify-between items-center gap-2 shrink-0"><div className="flex min-w-0 items-center gap-2 pr-32 sm:pr-0"><PlusCircleIcon className="w-5 h-5 shrink-0" /><h3 id="manual-entry-title" className="text-sm sm:text-xl font-bold truncate">Ingresar Lote <span className="font-normal">({manualEntries.length})</span></h3></div><button disabled={isSavingReconciliation} onClick={() => setShowAddModal(false)} aria-label="Cerrar ingreso de movimientos" className="flex h-10 w-10 shrink-0 items-center justify-center hover:bg-white/20 rounded-full transition-all"><CrossIcon className="w-6 h-6 sm:w-8 sm:h-8" /></button></div>
                    <div className="px-3 py-1.5 sm:px-5 sm:py-2 bg-gray-100 dark:bg-gray-800 border-b dark:border-gray-700 flex items-center justify-between gap-3 shrink-0 text-xs"><span className="min-w-0 truncate font-bold text-accent">{activeStore?.name}</span><span className="shrink-0 text-gray-600 dark:text-gray-300">{getAccountName(activeTab)}</span></div>
                    {saveStatus.message && (saveStatus.state === 'error' || saveStatus.state === 'saving') && <div data-testid="manual-entry-save-feedback" role={saveStatus.state === 'error' ? 'alert' : 'status'} aria-live={saveStatus.state === 'error' ? 'assertive' : 'polite'} className={`shrink-0 border-b px-4 py-3 text-sm font-semibold ${saveStatus.state === 'error' ? 'bg-red-50 text-red-800 border-red-200' : 'bg-amber-50 text-amber-900 border-amber-200'}`}>{saveStatus.message}</div>}
                    <div data-testid="manual-entry-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 sm:p-5 bg-gray-50/50 dark:bg-gray-900/50"><fieldset disabled={isSavingReconciliation} className="contents">
                        <div className="space-y-2 sm:space-y-3">
                            <div className="hidden md:grid grid-cols-12 gap-3 px-4 text-[10px] font-black text-gray-400 uppercase tracking-widest"><div className="col-span-2">Fecha y Hora</div><div className="col-span-1">Cuenta</div><div className="col-span-2">Descripción</div><div className="col-span-2">Categoría</div><div className="col-span-1 text-right">Monto $</div><div className="col-span-3 text-center border-l border-gray-300 dark:border-gray-600">Conf. Cruzada</div><div className="col-span-1"></div></div>
                            {manualEntries.map((entry) => {
                                const amountVal = parseFloat(entry.amount); const isExpense = amountVal < 0;
                                return (
                                <div key={entry.tempId} className={`grid grid-cols-2 md:grid-cols-12 gap-x-2 gap-y-1.5 md:gap-3 items-center bg-white dark:bg-gray-800 p-2 md:p-4 rounded-xl border transition-all ${entry.debtStoreId ? 'border-yellow-500 shadow-md ring-2 ring-yellow-500/10' : 'border-gray-200 dark:border-gray-700'} animate-fade-in relative group`}>
                                    <div className="col-span-2 md:hidden flex justify-between items-center pb-1 border-b border-gray-100 dark:border-gray-700">
                                        <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Movimiento #{manualEntries.indexOf(entry) + 1}</span>
                                        <div className="flex items-center gap-1">
                                            <button onClick={() => handleDuplicateRow(entry.tempId)} className="h-9 w-9 flex items-center justify-center bg-accent/10 text-accent rounded-xl" title="Duplicar"><CopyIcon className="w-4 h-4" /></button>
                                            <button onClick={() => setManualEntries(manualEntries.filter(m => m.tempId !== entry.tempId))} className="h-9 w-9 flex items-center justify-center bg-red-50 text-red-500 rounded-xl"><TrashIcon className="w-4 h-4" /></button>
                                        </div>
                                    </div>
                                    
                                    <div className="col-span-2 md:col-span-2 w-full flex flex-row md:flex-col gap-1">
                                        <div className="flex-grow flex items-center gap-1 bg-gray-50 dark:bg-gray-900 p-1.5 rounded-xl border border-gray-100 dark:border-gray-700">
                                            <button onClick={() => adjustEntryDate(entry.tempId, -1)} className="p-1 hover:bg-accent/10 rounded"><ChevronLeftIcon className="w-3 h-3 text-accent"/></button>
                                            <input type="date" value={entry.date} onChange={e => handleUpdateEntryField(entry.tempId, 'date', e.target.value)} className="flex-grow bg-transparent text-center font-bold text-[10px] outline-none" />
                                            <button onClick={() => adjustEntryDate(entry.tempId, 1)} className="p-1 hover:bg-accent/10 rounded"><ChevronLeftIcon className="w-3 h-3 text-accent rotate-180"/></button>
                                        </div>
                                        <input type="time" value={entry.time} onChange={e => handleUpdateEntryField(entry.tempId, 'time', e.target.value)} className="w-20 md:w-full bg-gray-50 dark:bg-gray-900 p-1.5 rounded-xl border border-gray-100 dark:border-gray-700 font-bold text-[10px] text-center outline-none" />
                                    </div>

                                    <div className="col-span-1 md:col-span-1 w-full">
                                        <label className="md:hidden text-[9px] font-bold uppercase text-gray-400 ml-1">Cuenta</label>
                                        <select value={entry.accountType} onChange={e => handleUpdateEntryField(entry.tempId, 'accountType', e.target.value as any)} className="w-full bg-gray-100 dark:bg-gray-800 p-2 rounded-xl border border-gray-100 dark:border-gray-700 font-bold text-sm uppercase outline-none focus:border-accent">
                                            <option value="cash">Efec</option>
                                            <option value="qr">QR</option>
                                            <option value="addi">Addi</option>
                                        </select>
                                    </div>

                                    <div className="col-span-1 md:hidden w-full">
                                        <label className="md:hidden text-[9px] font-bold uppercase text-gray-400 ml-1">Valor</label>
                                        <input type="text" inputMode="decimal" value={formatInputDisplay(entry.amount)} onChange={e => handleUpdateEntryField(entry.tempId, 'amount', e.target.value)} placeholder="Monto $" className={`w-full bg-gray-50 dark:bg-gray-900 p-2 rounded-xl border border-gray-100 dark:border-gray-700 outline-none font-black text-[11px] text-right ${isExpense ? 'text-red-500' : 'text-green-600'}`} />
                                    </div>

                                    <div className="col-span-1 md:col-span-2 min-w-0 w-full">
                                        <label className="md:hidden text-[9px] font-bold uppercase text-gray-400 ml-1">Descripción</label>
                                        <input type="text" value={entry.description} onChange={e => handleUpdateEntryField(entry.tempId, 'description', e.target.value)} placeholder="Concepto..." className="w-full bg-gray-50 dark:bg-gray-900 p-2 rounded-xl border border-gray-100 dark:border-gray-700 outline-none font-bold text-[11px] focus:border-accent" />
                                    </div>

                                    <div className="col-span-1 md:col-span-2 min-w-0 w-full">
                                        <label className="md:hidden text-[9px] font-bold uppercase text-gray-400 ml-1">Categoría</label>
                                        <input type="text" value={entry.subCategory} onChange={e => handleUpdateEntryField(entry.tempId, 'subCategory', e.target.value)} placeholder="Ej: Servicios..." className="w-full bg-accent/5 dark:bg-accent/10 p-2 rounded-xl border border-accent/20 outline-none font-black text-[10px] uppercase text-accent" />
                                    </div>

                                    <div className="hidden md:block col-span-1 w-full">
                                        <input type="text" inputMode="decimal" value={formatInputDisplay(entry.amount)} onChange={e => handleUpdateEntryField(entry.tempId, 'amount', e.target.value)} placeholder="Monto $" className={`w-full bg-gray-50 dark:bg-gray-900 p-2.5 rounded-xl border border-gray-100 dark:border-gray-700 outline-none font-black text-xs text-right ${isExpense ? 'text-red-500' : 'text-green-600'}`} />
                                    </div>

                                    <div className="col-span-2 md:col-span-3 w-full border-t md:border-t-0 md:border-l border-gray-200 dark:border-gray-700 pt-2 md:pt-0 md:pl-4">
                                        <label className="md:hidden text-[9px] font-bold uppercase text-gray-400 ml-1 mb-0.5 block">¿Pago por otro local?</label>
                                        <select value={entry.debtStoreId} onChange={e => handleUpdateEntryField(entry.tempId, 'debtStoreId', e.target.value)} className="w-full bg-yellow-50 dark:bg-yellow-900/10 p-1.5 rounded-xl border border-yellow-200 dark:border-yellow-900/50 outline-none font-bold text-[9px] uppercase text-yellow-700 dark:text-yellow-400">
                                            <option value="">No es préstamo</option>
                                            {stores.filter(s => s.id !== activeStoreId && !(s.name || '').toLowerCase().includes('training')).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                        </select>
                                        {entry.debtStoreId && (
                                            <div className="mt-1 grid grid-cols-2 gap-2 bg-yellow-100/30 dark:bg-yellow-900/5 p-1.5 rounded-lg border border-yellow-100">
                                                <div className="min-w-0 flex flex-col gap-1">
                                                    <p className="text-[9px] font-bold uppercase text-gray-500 leading-tight">Valor que es Cruce $</p>
                                                    <input 
                                                        type="text" 
                                                        inputMode="decimal" 
                                                        value={formatInputDisplay(entry.cruceAmount || '')} 
                                                        onChange={e => handleUpdateEntryField(entry.tempId, 'cruceAmount', e.target.value)} 
                                                        placeholder="Monto Cruce $" 
                                                        className="w-full bg-white dark:bg-gray-800 p-1.5 rounded border border-yellow-200 outline-none font-black text-[10px] text-right text-yellow-700 dark:text-yellow-400" 
                                                    />
                                                    <p className="text-[9px] text-gray-400">Si se deja vacío, se asume el total.</p>
                                                </div>
                                                <div className="min-w-0 flex flex-col gap-1">
                                                    <p className="text-[9px] font-bold uppercase text-gray-500 leading-tight">Caja física del movimiento</p>
                                                    <select value={entry.physicalStoreId || activeStoreId} onChange={e => handleUpdateEntryField(entry.tempId, 'physicalStoreId', e.target.value)} className="w-full bg-white dark:bg-gray-800 p-1 rounded border border-yellow-200 outline-none font-bold text-[8px] uppercase text-gray-700 dark:text-gray-300">
                                                        <option value={activeStoreId}>{activeStore?.name || 'Local Actual'}</option>
                                                        <option value={entry.debtStoreId}>{stores.find(s => s.id === entry.debtStoreId)?.name || 'Otra Sede'}</option>
                                                    </select>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="col-span-1 hidden md:flex justify-center items-center gap-2">
                                        <button onClick={() => handleDuplicateRow(entry.tempId)} className="p-2 text-gray-300 hover:text-accent transition-all" title="Duplicar registro"><CopyIcon className="w-5 h-5" /></button>
                                        <button onClick={() => setManualEntries(manualEntries.filter(m => m.tempId !== entry.tempId))} className="p-2 text-gray-300 hover:text-red-500 transition-all" title="Eliminar registro"><TrashIcon className="w-5 h-5" /></button>
                                    </div>
                                </div>
                                )})}
                        </div>
                        <button onClick={handleAddRow} className="w-full mt-2 py-2.5 sm:py-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-2xl flex items-center justify-center gap-2 text-gray-400 hover:text-accent hover:border-accent transition-all font-black uppercase tracking-widest text-[10px] sm:text-xs"><PlusIcon className="w-5 h-5 sm:w-6 h-6" /> Añadir otro movimiento</button>
                    </fieldset></div>
                    <div data-testid="manual-entry-footer" className="shrink-0 border-t dark:border-slate-800 bg-white dark:bg-gray-900 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-4 flex items-center gap-2">
                        <span className="hidden sm:block mr-auto text-xs text-gray-500">{manualEntries.length} movimiento(s) · Revisa la sede y los montos antes de guardar.</span>
                        <button type="button" disabled={isSavingReconciliation} onClick={() => setShowAddModal(false)} className="min-h-11 px-3 text-gray-500 font-bold text-xs">Cancelar</button>
                        <button type="button" onClick={handleSaveManualEntries} disabled={isSavingReconciliation} className="min-h-11 flex-1 sm:flex-none bg-accent text-white font-bold py-3 px-5 sm:px-8 rounded-xl shadow-sm hover:bg-accent-hover text-sm disabled:opacity-50 disabled:cursor-not-allowed">{isSavingReconciliation ? 'GUARDANDO...' : 'PROCESAR LOTE'}</button>
                    </div>
            </ManualEntryModalShell>
        )}
        
        {editingRecord && (
             <div className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4 animate-fade-in backdrop-blur-sm">
                <div className="bg-white dark:bg-secondary rounded-2xl shadow-2xl w-full max-w-sm sm:max-w-md overflow-hidden border border-accent/20 animate-scale-up">
                    <div className="p-3.5 bg-accent text-white flex justify-between items-center"><h3 className="font-black uppercase tracking-widest text-xs sm:text-sm">Editar Movimiento</h3><button onClick={() => setEditingRecord(null)} className="hover:bg-white/20 p-1 rounded-full"><CrossIcon className="w-4 h-4" /></button></div>
                    <form onSubmit={handleUpdateSingleRecord} className="p-4 sm:p-5 space-y-3"><fieldset disabled={isSavingReconciliation} className="contents">
                        <div className="grid grid-cols-2 gap-3">
                            <div className="col-span-1">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Fecha</label>
                                <input type="date" value={editingRecord.dateString} onChange={e => setEditingRecord({...editingRecord, dateString: e.target.value})} className="w-full bg-gray-50 dark:bg-gray-800 p-1.5 rounded-lg border dark:border-gray-700 font-bold text-xs outline-none focus:border-accent"/>
                            </div>
                            <div className="col-span-1">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Hora</label>
                                <input type="time" value={editingRecord.timeString} onChange={e => setEditingRecord({...editingRecord, timeString: e.target.value})} className="w-full bg-gray-50 dark:bg-gray-800 p-1.5 rounded-lg border dark:border-gray-700 font-bold text-xs outline-none focus:border-accent" />
                            </div>
                            <div className="col-span-1">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Cuenta</label>
                                <select value={editingRecord.accountType} onChange={e => setEditingRecord({...editingRecord, accountType: e.target.value as AccountType})} className="w-full bg-gray-50 dark:bg-gray-800 p-1.5 rounded-lg border dark:border-gray-700 font-bold text-xs uppercase outline-none focus:border-accent" >
                                    <option value="cash">Efectivo</option>
                                    <option value="qr">QR</option>
                                </select>
                            </div>
                            <div className="col-span-1">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Monto $</label>
                                <input type="number" inputMode="decimal" value={editingRecord.amountString} onChange={e => setEditingRecord({...editingRecord, amountString: e.target.value})} className="w-full bg-gray-50 dark:bg-gray-800 p-1.5 rounded-lg border dark:border-gray-700 font-black text-xs text-right outline-none focus:border-accent" />
                            </div>
                            <div className="col-span-2">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Categoría</label>
                                <input type="text" value={editingRecord.subCategory} onChange={e => setEditingRecord({...editingRecord, subCategory: e.target.value})} className="w-full bg-accent/5 dark:bg-accent/10 p-1.5 rounded-lg border border-accent/20 font-bold text-xs uppercase text-accent outline-none" placeholder="Ej: SERVICIOS, NOMINA..."/>
                            </div>
                            <div className="col-span-2">
                                <label className="text-[9px] font-black text-gray-400 uppercase mb-0.5 block">Descripción</label>
                                <input type="text" value={editingRecord.description} onChange={e => setEditingRecord({...editingRecord, description: e.target.value})} className="w-full bg-gray-50 dark:bg-gray-800 p-1.5 rounded-lg border dark:border-gray-700 font-medium text-xs outline-none focus:border-accent" />
                            </div>
                        </div>
                        <div className="flex gap-2 pt-3 border-t dark:border-gray-700">
                            <button type="button" onClick={() => setEditingRecord(null)} className="flex-1 p-2 text-gray-500 font-bold uppercase text-[10px] hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl transition-colors">Cancelar</button>
                            <button type="submit" disabled={isSavingReconciliation} className="flex-1 bg-accent text-white font-black p-2 rounded-xl shadow-lg hover:bg-accent-hover transition-colors uppercase text-[10px] disabled:opacity-50 disabled:cursor-not-allowed">{isSavingReconciliation ? 'Guardando...' : 'Guardar Cambios'}</button>
                        </div>
                    </fieldset></form>
                </div>
             </div>
        )}

        {paymentSummary && (
             <div className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4 animate-fade-in backdrop-blur-sm">
                 <div className="bg-white dark:bg-secondary rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-accent/20">
                     <div className="p-6 text-center space-y-4">
                         <div className="w-16 h-16 bg-accent/10 text-accent rounded-full flex items-center justify-center mx-auto mb-2">
                             <CheckIcon className="w-10 h-10" />
                         </div>
                         <h3 className="text-xl font-black uppercase tracking-tighter">Confirmar Pago</h3>
                         <p className="text-sm text-gray-500">
                             ¿Deseas registrar el pago de la sede <span className="font-bold text-gray-800 dark:text-white">{activeStore?.name}</span> hacia <span className="font-bold text-gray-800 dark:text-white">{paymentSummary.targetStoreName}</span>?
                         </p>
                         
                         <div className="space-y-3 text-left">
                             <div>
                                 <label className="block text-[8px] font-black text-gray-400 uppercase mb-1 tracking-widest">Monto a Pagar</label>
                                 <input 
                                     type="text" 
                                     value={formatInputDisplay(paymentSummary.amount.toString())}
                                     onChange={(e) => {
                                         const val = parseInputToNumber(e.target.value);
                                         setPaymentSummary({ ...paymentSummary, amount: parseInt(val, 10) || 0 });
                                     }}
                                     className="w-full bg-gray-100 dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700 outline-none font-black text-lg text-accent focus:border-accent"
                                 />
                             </div>
                             
                             <div className="flex gap-2">
                                 <button 
                                     onClick={() => setPaymentSummary({ ...paymentSummary, sourceAccount: 'cash' })}
                                     className={`flex-1 py-2 rounded-lg text-[9px] font-black uppercase transition-all ${paymentSummary.sourceAccount === 'cash' ? 'bg-green-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-400'}`}
                                 >
                                     Efectivo
                                 </button>
                                 <button 
                                     onClick={() => setPaymentSummary({ ...paymentSummary, sourceAccount: 'qr' })}
                                     className={`flex-1 py-2 rounded-lg text-[9px] font-black uppercase transition-all ${paymentSummary.sourceAccount === 'qr' ? 'bg-blue-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-400'}`}
                                 >
                                     QR
                                 </button>
                             </div>
                             
                             <div className="bg-gray-50 dark:bg-gray-900/50 p-3 rounded-xl space-y-1">
                                 <details>
                                     <summary className="cursor-pointer text-xs font-bold text-accent py-1">Ver deudas incluidas en el pago</summary>
                                     <p className="text-xs text-gray-600 dark:text-gray-300 break-words mt-1">{paymentSummary.debtReferenceDates}</p>
                                 </details>
                             </div>
                         </div>
                         
                         <div className="flex gap-2 pt-4">
                             <button disabled={isSavingReconciliation} onClick={() => setPaymentSummary(null)} className="flex-1 p-3 text-gray-500 font-bold uppercase text-xs">Cancelar</button>
                             <button disabled={isSavingReconciliation} onClick={handleConfirmSettlement} className="flex-1 bg-accent text-white font-bold p-3 rounded-xl shadow-lg uppercase text-xs">{isSavingReconciliation ? 'GUARDANDO…' : 'REGISTRAR PAGO'}</button>
                         </div>
                     </div>
                 </div>
             </div>
        )}

        {recordToDelete && (
            <div className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4 animate-fade-in backdrop-blur-sm">
                <div className="bg-white dark:bg-secondary rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-red-500/20">
                    <div className="p-6 text-center space-y-4">
                        <div className="w-16 h-16 bg-red-100 dark:bg-red-900/20 text-red-500 rounded-full flex items-center justify-center mx-auto mb-2">
                            <TrashIcon className="w-10 h-10" />
                        </div>
                        <h3 className="text-xl font-black uppercase tracking-tighter text-red-600">¿Eliminar Registro?</h3>
                        <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl text-left space-y-1 border border-gray-100 dark:border-gray-800">
                            <p className="text-[10px] font-black text-gray-400 uppercase">Concepto:</p>
                            <p className="text-xs font-bold text-gray-700 dark:text-gray-200 uppercase truncate">{recordToDelete.description}</p>
                            <div className="flex justify-between items-end mt-2">
                                <div>
                                    <p className="text-[10px] font-black text-gray-400 uppercase">Monto:</p>
                                    <p className={`text-sm font-black ${recordToDelete.amount >= 0 ? 'text-green-600' : 'text-red-500'}`}>{formatCOP(recordToDelete.amount)}</p>
                                </div>
                                <div className="text-right">
                                    <p className="text-[10px] font-black text-gray-400 uppercase">Fecha:</p>
                                    <p className="text-[10px] font-bold text-gray-500">{getLocalDateString(recordToDelete.date)}</p>
                                </div>
                            </div>
                        </div>
                        <p className="text-[10px] text-gray-400 italic">Esta acción no se puede deshacer y afectará los saldos de conciliación.</p>
                        <div className="flex gap-2 pt-2">
                            <button onClick={() => setRecordToDelete(null)} className="flex-1 p-3 text-gray-500 font-bold uppercase text-[10px] hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl transition-colors">Cancelar</button>
                            <button disabled={isSavingReconciliation} onClick={confirmDelete} className="flex-1 bg-red-500 text-white font-black p-3 rounded-xl shadow-lg hover:bg-red-600 transition-colors uppercase text-[10px]">ELIMINAR AHORA</button>
                        </div>
                    </div>
                </div>
            </div>
        )}

    </div>
  );
};

export default FinancialReconciliationView;
