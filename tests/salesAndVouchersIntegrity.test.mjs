import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';
import { adjustedSalePayment } from '../services/saleEditTotals.ts';
import { pendingSaleId, completeSaleId, saleFingerprint } from '../services/saleCheckout.ts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const tempDir = await mkdtemp(join(process.cwd(), 'tests/.sales-vouchers-'));
test.after(async () => { await rm(tempDir, { recursive: true, force: true }); });

const appSource = await readFile('components/App.tsx', 'utf8');
const tenantSource = await readFile('services/tenantWrites.ts', 'utf8');
const validator = tenantSource.slice(
  tenantSource.indexOf('export function assertTenantData'),
  tenantSource.indexOf('type Operation =')
);

const sharedBundle = await build({
  stdin: {
    contents: `
      import { DEFAULT_COMPANY_ID, IncidentType } from './types';
      export { PaymentMethod, ProductChangeType, View } from './types';
      export { assertCartAvailability } from './services/cartAvailability';
      export { bogotaDateKey } from './services/incomeChart';
      ${validator}
    `,
    loader: 'ts',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const shared = await import('data:text/javascript;base64,' + Buffer.from(sharedBundle.outputFiles[0].text).toString('base64'));

const paymentModalBundle = await build({
  entryPoints: ['components/PaymentModal.tsx'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  external: ['react'],
});
const paymentModalPath = join(tempDir, 'PaymentModal.mjs');
await writeFile(paymentModalPath, paymentModalBundle.outputFiles[0].text);
const { default: PaymentModal } = await import(pathToFileURL(paymentModalPath).href);

function createMemoryDb(seed) {
  const records = new Map(seed.map(([k, v]) => [k, structuredClone(v)]));
  let next = 0;
  const apply = ops => {
    for (const op of ops) {
      if (op.type === 'delete') {
        records.delete(op.ref.path);
      } else if (op.type === 'set') {
        records.set(op.ref.path, structuredClone(op.data));
      } else if (op.type === 'update') {
        const row = { ...records.get(op.ref.path) };
        for (const [k, v] of Object.entries(op.data)) {
          row[k] = v && typeof v === 'object' && 'delta' in v ? (row[k] || 0) + v.delta : v;
        }
        records.set(op.ref.path, row);
      }
    }
  };
  const db = {};
  const helpers = {
    db,
    increment: delta => ({ delta }),
    cleanObject: value => value,
    formatCOP: String,
    collection: (_, name) => ({ name }),
    where: (field, op, value) => ({ field, op, value }),
    query: (col, ...filters) => ({ col, filters }),
    getDocs: async q => {
      const docs = [];
      for (const [path, data] of records.entries()) {
        if (!path.startsWith(q.col.name + '/')) continue;
        if (q.filters.every(f => f.op === '==' && data[f.field] === f.value)) {
          docs.push({ id: path.split('/').at(-1), data: () => structuredClone(data) });
        }
      }
      return { docs };
    },
    doc: (...args) => {
      const path = args.length === 1 ? `${args[0].name}/gen-${++next}` : `${args[1]}/${args[2]}`;
      return { path, id: path.split('/').at(-1) };
    },
    runTransaction: async (_, callback) => {
      const ops = [];
      const res = await callback({
        get: async ref => {
          assert.equal(ops.length, 0, 'All Firestore transaction reads must precede writes');
          const row = records.get(ref.path);
          return { exists: () => !!row, data: () => structuredClone(row) };
        },
        set: (ref, data) => ops.push({ type: 'set', ref, data }),
        update: (ref, data) => ops.push({ type: 'update', ref, data }),
        delete: ref => ops.push({ type: 'delete', ref }),
      });
      apply(ops);
      return res;
    },
  };
  return { records, helpers };
}

test('saleEditTotals stores surchargePercent as a decimal fraction', () => {
  const updated = adjustedSalePayment(
    { amount: 105000, method: 'Tarjeta', date: '2026-10-01', seller: 'Ana', baseAmount: 100000, surchargeAmount: 5000 },
    105000,
    5000
  );
  assert.equal(updated.surchargePercent, 0.05);
});

test('PaymentModal computes real cash change while submitting exact applied payment and blocks double-spending a voucher', async () => {
  let processed = null;
  let renderer;
  const voucher = { id: 'v1', code: 'BONO100', initialValue: 50000, currentValue: 50000, status: 'active', storeId: 's1', createdAt: '2026-10-01', createdBy: 'Ana' };
  await act(async () => {
    renderer = create(React.createElement(PaymentModal, {
      isOpen: true,
      onClose: () => {},
      total: 80000,
      sellers: [{ id: 'u1', name: 'Ana', storeId: 's1', roleId: 'r1' }],
      customers: [],
      onProcessSale: async data => { processed = data; },
      saleDate: new Date('2026-10-10T15:00:00Z'),
      onHoldSale: () => {},
      initialCustomerInfo: null,
      currentStore: { id: 's1', name: 'Sede 1' },
      giftVouchers: [voucher],
      onUpdateGiftVoucher: async () => {},
    }));
  });
  try {
    const byText = (type, text) => renderer.root.findAllByType(type).find(n =>
      n.children.some(c => typeof c === 'string' && c.includes(text))
    );
    await act(async () => { byText('button', 'Ana').props.onClick(); });
    // Enter voucher code and apply 50000
    const voucherInput = renderer.root.find(n => n.type === 'input' && n.props.placeholder === 'COD. BONO');
    await act(async () => { voucherInput.props.onChange({ target: { value: 'BONO100' } }); });
    const amountInput = renderer.root.find(n => n.type === 'input' && n.props.id === 'amountInput');
    await act(async () => { amountInput.props.onChange({ target: { value: '50000' } }); });
    await act(async () => { await byText('button', 'Redimir').props.onClick(); });

    // Try redeeming the exact same voucher a second time for the remaining 30000
    await act(async () => { voucherInput.props.onChange({ target: { value: 'BONO100' } }); });
    await act(async () => { amountInput.props.onChange({ target: { value: '30000' } }); });
    await act(async () => { await byText('button', 'Redimir').props.onClick(); });
    assert.ok(renderer.root.findAllByType('div').some(d => d.children.some(c => typeof c === 'string' && c.includes('alcanzó su saldo disponible'))));

    // Pay remaining 30000 with a 50000 cash bill -> change must be 20000, applied cash must be 30000
    await act(async () => { amountInput.props.onChange({ target: { value: '50000' } }); });
    await act(async () => { await byText('button', 'Efectivo').props.onClick(); });
    const textDump = JSON.stringify(renderer.toJSON());
    assert.ok(textDump.includes('Cambio / Devolución:'), 'Expected change line to render');
    assert.ok(textDump.includes('20.000'), 'Expected 20.000 change');

    await act(async () => { await byText('button', 'Finalizar Venta').props.onClick(); });
    assert.ok(processed);
    assert.equal(processed.payments.length, 2);
    assert.equal(processed.payments[0].amount, 50000);
    assert.equal(processed.payments[1].amount, 30000);
    assert.equal('tenderedAmount' in processed.payments[1], false);
  } finally {
    await act(async () => renderer.unmount());
  }
});

test('handleProcessSale validates consolidated vouchers, payment totals and emits one voucher per unit with companyId', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const validateTransactionCart = async'),
    appSource.indexOf('  const handleHoldSale = async')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const { records, helpers } = createMemoryDb([
    ['stores/a1', { companyId: 'a', nextInvoiceNumber: 1 }],
    ['inventory/p', { id: 'p', companyId: 'a', storeId: 'a1', name: 'Camisa', stock: 5 }],
    ['giftVouchers/v', { id: 'v', companyId: 'a', storeId: 'a1', status: 'active', initialValue: 50, currentValue: 50 }],
  ]);
  const scope = {
    ...shared, ...helpers, pendingSaleId, completeSaleId, saleFingerprint,
    salesInFlight: { current: new Set() }, currentStore: { id: 'a1' }, currentStoreId: 'a1',
    currentUser: { id: 'u1', name: 'Admin' }, operationalCompanyId: 'a',
    activeCart: [{ id: 'p', name: 'Camisa', quantity: 1, price: 80 }],
    operationContextRef: { current: {} }, setSaleForReceipt: () => {}, setShowReceiptModal: () => {}, handleClearCart: () => {},
    console: { error() {} },
  };
  const handleProcessSale = new Function('scope', `with(scope){${code};return handleProcessSale;}`)(scope);
  const date = new Date('2026-10-30T12:00:00Z');

  // Double spend voucher 50 + 30 > 50 must fail
  await assert.rejects(
    handleProcessSale({
      checkoutId: crypto.randomUUID(),
      payments: [
        { method: shared.PaymentMethod.Bono, voucherId: 'v', amount: 50, date: date.toISOString(), seller: 'Admin' },
        { method: shared.PaymentMethod.Bono, voucherId: 'v', amount: 30, date: date.toISOString(), seller: 'Admin' },
      ],
      customerName: 'Test', customerPhone: '', seller: 'Admin',
    }, date),
    /Saldo insuficiente/
  );

  // Payment sum mismatch must fail
  await assert.rejects(
    handleProcessSale({
      checkoutId: crypto.randomUUID(),
      payments: [{ method: shared.PaymentMethod.Efectivo, amount: 40, date: date.toISOString(), seller: 'Admin' }],
      customerName: 'Test', customerPhone: '', seller: 'Admin',
    }, date),
    /no coincide con el total/
  );

  // Selling voucher with quantity 2 emits 2 documents with companyId
  scope.activeCart = [{ id: 'voucher-GIFT', name: 'Bono Regalo', quantity: 2, price: 50000 }];
  await handleProcessSale({
    checkoutId: crypto.randomUUID(),
    payments: [{ method: shared.PaymentMethod.Efectivo, amount: 100000, date: date.toISOString(), seller: 'Admin' }],
    customerName: 'Test', customerPhone: '', seller: 'Admin',
  }, date);
  const emitted = [...records.entries()]
    .filter(([k, v]) => k.startsWith('giftVouchers/') && v.saleId)
    .map(([, v]) => v);
  assert.equal(emitted.length, 2);
  assert.deepEqual(emitted.map(v => v.code).sort(), ['GIFT-1', 'GIFT-2']);
  assert.ok(emitted.every(v => v.companyId === 'a' && v.currentValue === 50000));
});

test('handleDeleteSale deletes emitted vouchers without mounted listener, cleans trans_auto records, and refuses if voucher was redeemed', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleDeleteSale ='),
    appSource.indexOf('  const handleReprintSale =')
  );
  const { code } = await transform(section, { loader: 'ts' });

  // Case 1: unmounted giftVouchers, unused emitted voucher + trans_auto record
  const f1 = createMemoryDb([
    ['sales/s1', { id: 's1', invoiceNumber: 12, companyId: 'a', storeId: 'a1', items: [{ id: 'voucher-NEW', name: 'Bono', quantity: 1, price: 50000 }], payments: [{ method: 'Efectivo', amount: 50000 }] }],
    ['giftVouchers/gv1', { id: 'gv1', code: 'NEW', companyId: 'a', storeId: 'a1', saleId: 's1', initialValue: 50000, currentValue: 50000, status: 'active' }],
    ['financialRecords/trans_auto_s1_0', { id: 'trans_auto_s1_0', companyId: 'a', storeId: 'a1', accountType: 'cash', amount: 50000 }],
  ]);
  const alerts = [];
  const del1 = new Function('scope', `with(scope){${code};return handleDeleteSale;}`)({
    ...shared, ...f1.helpers, currentUser: { name: 'Admin' }, currentStoreId: 'a1', operationalCompanyId: 'a',
    visibleStoreIds: new Set(['a1']), isDeveloper: false, userPermissions: [shared.View.FINANCIAL_RECONCILIATION],
    allSales: [], sales: [], giftVouchers: [], console: { error() {} }, alert: msg => alerts.push(msg),
  });
  await del1('s1');
  assert.equal(alerts.length, 0);
  assert.equal(f1.records.has('sales/s1'), false);
  assert.equal(f1.records.has('giftVouchers/gv1'), false);
  assert.equal(f1.records.has('financialRecords/trans_auto_s1_0'), false);

  // Case 2: redeemed voucher blocks sale deletion
  const f2 = createMemoryDb([
    ['sales/s2', { id: 's2', invoiceNumber: 13, companyId: 'a', storeId: 'a1', items: [{ id: 'voucher-USED', name: 'Bono', quantity: 1, price: 50000 }], payments: [{ method: 'Efectivo', amount: 50000 }] }],
    ['giftVouchers/gv2', { id: 'gv2', code: 'USED', companyId: 'a', storeId: 'a1', saleId: 's2', initialValue: 50000, currentValue: 20000, status: 'active' }],
  ]);
  const alerts2 = [];
  const del2 = new Function('scope', `with(scope){${code};return handleDeleteSale;}`)({
    ...shared, ...f2.helpers, currentUser: { name: 'Admin' }, currentStoreId: 'a1', operationalCompanyId: 'a',
    visibleStoreIds: new Set(['a1']), isDeveloper: false, userPermissions: [],
    allSales: [], sales: [], giftVouchers: [], console: { error() {} }, alert: msg => alerts2.push(msg),
  });
  await del2('s2');
  assert.match(alerts2[0] || '', /ya fue redimido/);
  assert.equal(f2.records.has('sales/s2'), true);
  assert.equal(f2.records.has('giftVouchers/gv2'), true);
});

test('handleDeleteVoucher refuses to delete a mixed invoice containing physical garments', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleDeleteVoucher ='),
    appSource.indexOf('  const handleCreateGiftVoucher =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    ['giftVouchers/gv1', { id: 'gv1', code: 'MIX', companyId: 'a', storeId: 'a1', saleId: 's1', initialValue: 50000, currentValue: 50000, status: 'active' }],
    ['sales/s1', { id: 's1', invoiceNumber: 99, companyId: 'a', storeId: 'a1', items: [{ id: 'voucher-MIX', quantity: 1 }, { id: 'prod-1', quantity: 1 }] }],
  ]);
  const alerts = [];
  const delVoucher = new Function('scope', `with(scope){${code};return handleDeleteVoucher;}`)({
    ...shared, ...f.helpers, operationalCompanyId: 'a', visibleStoreIds: new Set(['a1']),
    giftVouchers: [], allSales: [], sales: [], console: { error() {} }, alert: msg => alerts.push(msg),
  });
  await delVoucher('gv1');
  assert.match(alerts[0] || '', /otros artículos/);
  assert.equal(f.records.has('sales/s1'), true);
  assert.equal(f.records.has('giftVouchers/gv1'), true);
});
