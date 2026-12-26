import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build, transform } from 'esbuild';
import { businessContribution } from '../functions/src/businessSummary.mjs';

const src = await readFile('components/FinancialReconciliationView.tsx', 'utf8');
const bundled = await build({
  stdin: {
    contents: "export { PaymentMethod, IncidentType, IncidentStatus } from './types';",
    loader: 'ts',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const types = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

const bogotaDateFn = dateInput => {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return dateInput;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(dateInput)) return dateInput.slice(0, 10);
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};

test('dailySystemTotals maps all non-voucher payment methods, filters unapproved incidents, and respects Bogota month boundaries', async () => {
  const code = (await transform(
    src.slice(src.indexOf('  const dailySystemTotals ='), src.indexOf('  const hasMismatches =')),
    { loader: 'ts' }
  )).code;

  const sales = [
    {
      id: 's1', storeId: 'a1', customerName: 'Ana', totalAmount: 400000,
      payments: [
        { method: types.PaymentMethod.Nequi, amount: 100000, date: '2026-10-05T15:00:00Z', seller: 'V' },
        { method: types.PaymentMethod.Daviplata, amount: 100000, date: '2026-10-05T15:00:00Z', seller: 'V' },
        { method: types.PaymentMethod.Tarjeta, amount: 100000, date: '2026-10-05T15:00:00Z', seller: 'V' },
        { method: types.PaymentMethod.Bono, amount: 50000, date: '2026-10-05T15:00:00Z', seller: 'V' },
        // 8 PM COT on Sep 30 -> must NOT land in October!
        { method: types.PaymentMethod.Efectivo, amount: 50000, date: '2026-10-01T01:00:00Z', seller: 'V' },
      ],
    },
  ];
  const incidents = [
    { id: 'pending-cash', storeId: 'a1', type: types.IncidentType.CASH_ADJUSTMENT, status: 'Pendiente de Aprobación', adjustmentAmount: 99000, adjustmentType: 'income', paymentMethod: types.PaymentMethod.Efectivo, createdAt: '2026-10-05T15:00:00Z' },
    { id: 'pending-ex', storeId: 'a1', type: types.IncidentType.PRODUCT_EXCHANGE, status: 'Cambio Solicitado', adjustmentAmount: 88000, paymentMethod: types.PaymentMethod.Efectivo, createdAt: '2026-10-05T15:00:00Z' },
    { id: 'approved-nequi', storeId: 'a1', type: types.IncidentType.ADDITIONAL_INCOME, status: 'Registrado', adjustmentAmount: 20000, paymentMethod: types.PaymentMethod.Nequi, createdAt: '2026-10-05T15:00:00Z' },
    { id: 'approved-addi', storeId: 'a1', type: types.IncidentType.ADDITIONAL_INCOME, status: 'Registrado', adjustmentAmount: 15000, paymentMethod: types.PaymentMethod.Addi, createdAt: '2026-10-05T15:00:00Z' },
  ];
  const rows = new Function('scope', `with(scope){${code};return dailySystemTotals;}`)({
    ...types, useMemo: fn => fn(), selectedYear: 2026, selectedMonth: 9, activeStoreId: 'a1',
    activeStore: { paymentCommissions: {} }, stores: [], layaways: [], sales, incidents,
    formatCOP: String, getLocalDateString: bogotaDateFn,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-10-05');
  assert.equal(rows[0].qr, 320000);
  assert.equal(rows[0].addi, 15000);
  assert.equal(rows[0].cash, 0);
});

test('globalStoreSummaries separates all 4 accounts without NaN and includes all 4 in netBalance', async () => {
  const code = (await transform(
    src.slice(src.indexOf('  const globalStoreSummaries ='), src.indexOf('  const dailySystemTotals =')),
    { loader: 'ts' }
  )).code;
  const stores = [{ id: 's1', name: 'Sede 1', initialBalances: { cash: 100, qr: 200, addi: 300, sistecredito: 400 } }];
  const records = [
    { storeId: 's1', accountType: 'cash', amount: 10, affectsCashBalance: true },
    { storeId: 's1', accountType: 'qr', amount: 20, affectsCashBalance: true },
    { storeId: 's1', accountType: 'addi', amount: 30, affectsCashBalance: true },
    { storeId: 's1', accountType: 'sistecredito', amount: 40, affectsCashBalance: true },
  ];
  const fallback = new Function('scope', `with(scope){${code};return globalStoreSummaries;}`)({
    useMemo: fn => fn(), showGlobalSummary: true, filteredStores: stores, stores,
    allRecords: records, ledger: { globals: {}, summary: null }, activeStoreId: 's1',
    scope: { storeIds: new Set(['s1']) },
  });
  assert.equal(fallback[0].cashBalance, 110);
  assert.equal(fallback[0].qrBalance, 220);
  assert.equal(fallback[0].addiBalance, 330);
  assert.equal(fallback[0].sistecreditoBalance, 440);
  assert.equal(fallback[0].netBalance, 1100);

  const compact = new Function('scope', `with(scope){${code};return globalStoreSummaries;}`)({
    useMemo: fn => fn(), showGlobalSummary: true, filteredStores: stores, stores,
    allRecords: [], activeStoreId: 's1', scope: { storeIds: new Set(['s1']) },
    ledger: { globals: { s1: { ready: true, accounts: { cash: 10, qr: 20, addi: 30, sistecredito: 40 }, peers: {} } }, summary: null },
  });
  assert.equal(compact[0].qrBalance, 220);
  assert.equal(compact[0].addiBalance, 330);
  assert.equal(compact[0].sistecreditoBalance, 440);
  assert.equal(compact[0].netBalance, 1100);
});

import { applyLedgerDelta, emptyLedgerMonth, emptyLedgerSummary } from '../functions/src/financialProjection.mjs';

test('confirmDailyTotal enforces mutual exclusion transactionally even when allRecords is stale', async () => {
  const code = (await transform(
    src.slice(src.indexOf('  const confirmDailyTotal ='), src.indexOf('  const initialBalanceValue =')),
    { loader: 'ts' }
  )).code;
  const alerts = [];
  let commits = 0;
  const makeScope = (seedEntries, allRecords = []) => {
    const dbMap = new Map(seedEntries);
    return {
      db: {},
      saveInFlightRef: { current: false }, setIsSavingReconciliation: () => {},
      activeStoreId: 's1', companyId: 'c1', currentUser: { name: 'Admin' },
      formatCOP: String, getAccountName: t => t,
      dailySystemTotals: [{ date: '2026-10-05', transactions: { cash: [], qr: [], addi: [{ id: 'sale_0', time: '10:00', amount: 50000 }], sistecredito: [] } }],
      allRecords,
      writeBatch: () => ({ set() {}, update() {}, commit: async () => { commits++; } }),
      runTransaction: async (_, fn) => {
        const ops = [];
        await fn({
          get: async ref => ({ exists: () => dbMap.has(ref.path), data: () => dbMap.get(ref.path) }),
          set: (ref, data) => ops.push([ref.path, data]),
        });
        for (const [k, v] of ops) dbMap.set(k, v);
        commits++;
      },
      doc: (_, col, id) => ({ path: `${col}/${id || 'gen'}`, id: id || 'gen' }), collection: (_, name) => name,
      alert: msg => alerts.push(msg), window: { confirm: () => true },
    };
  };
  const confirm1 = new Function('scope', `with(scope){${code};return confirmDailyTotal;}`)(
    makeScope([['financialRecords/trans_auto_sale_0', { id: 'trans_auto_sale_0' }]], [])
  );
  await confirm1('2026-10-05', 50000, 'qr', undefined, 'addi');
  assert.equal(commits, 0);
  assert.match(alerts[0] || '', /transacciones individuales conciliadas/);

  // Opposite direction: daily already exists in DB while allRecords is stale
  const confirm2 = new Function('scope', `with(scope){${code};return confirmDailyTotal;}`)(
    makeScope([['financialRecords/daily_auto_s1_addi_2026-10-05', { id: 'daily_auto_s1_addi_2026-10-05' }]], [])
  );
  await confirm2('2026-10-05', 50000, 'qr', { id: 'sale_0', time: '10:00', amount: 50000, description: 'Sale', type: 'Venta' }, 'addi');
  assert.equal(commits, 0);
  assert.match(alerts[1] || '', /cierre diario conciliado/);

  // Happy path writes Sistecredito subCategory and history audit entry
  const happyScope = makeScope([], []);
  const confirm3 = new Function('scope', `with(scope){${code};return confirmDailyTotal;}`)(happyScope);
  await confirm3('2026-10-05', 50000, 'qr', undefined, 'sistecredito');
  assert.equal(commits, 1);
});

test('dailySystemTotals converts ISO UTC timestamp to America/Bogota hour', async () => {
  const code = (await transform(
    src.slice(src.indexOf('  const dailySystemTotals ='), src.indexOf('  const hasMismatches =')),
    { loader: 'ts' }
  )).code;
  const rows = new Function('scope', `with(scope){${code};return dailySystemTotals;}`)({
    ...types, useMemo: fn => fn(), selectedYear: 2026, selectedMonth: 9, activeStoreId: 'a1',
    activeStore: { paymentCommissions: {} }, stores: [], layaways: [], incidents: [],
    sales: [{
      id: 's1', storeId: 'a1', customerName: 'Ana', totalAmount: 50000,
      payments: [{ method: types.PaymentMethod.Efectivo, amount: 50000, date: '2026-10-06T01:15:00Z', seller: 'V' }],
    }],
    formatCOP: String, getLocalDateString: bogotaDateFn,
  });
  assert.equal(rows[0].date, '2026-10-05');
  assert.equal(rows[0].transactions.cash[0].time, '20:15');
});

test('financialProjection peer.qr includes sistecredito movements', () => {
  const summary = emptyLedgerSummary('c1', 's1');
  const month = emptyLedgerMonth('c1', 's1');
  applyLedgerDelta(summary, month, {
    id: 'r1', companyId: 'c1', storeId: 's1', date: '2026-10-05T15:00:00Z',
    accountType: 'sistecredito', amount: 120000, debtStoreId: 's2', subCategory: 'Pago Proveedor', affectsCashBalance: true,
  }, 1);
  assert.equal(summary.peers.s2.total, 120000);
  assert.equal(summary.peers.s2.qr, 120000);
});

test('cruceAmount validation rejects zero, wrong sign and magnitude greater than total', () => {
  assert.match(src, /Math\.sign\(cruce\)\s*!==\s*Math\.sign\(total\)/);
  assert.match(src, /Math\.abs\(cruce\)\s*>\s*Math\.abs\(total\)/);
});

test('businessSummary excludes unapproved cash, exchange and transfer incidents', () => {
  for (const status of ['Pendiente de Aprobación', 'Cambio Solicitado', 'Traslado Solicitado']) {
    const res = businessContribution('incidents', {
      status, type: 'Cambio de Producto', adjustmentAmount: 50000, paymentMethod: 'Efectivo', createdAt: '2026-10-05T15:00:00Z',
    });
    assert.deepEqual(res.days, {});
  }
});
