import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const tempDir = await mkdtemp(join(process.cwd(), 'tests/.layaway-exchange-'));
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
      export { PaymentMethod, ProductChangeType, IncidentType, IncidentStatus } from './types';
      export { assertCartAvailability } from './services/cartAvailability';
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

const modalBundle = await build({
  entryPoints: ['components/EditExchangeIncidentModal.tsx'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  external: ['react'],
});
const modalPath = join(tempDir, 'EditExchangeIncidentModal.mjs');
await writeFile(modalPath, modalBundle.outputFiles[0].text);
const { default: EditExchangeIncidentModal } = await import(pathToFileURL(modalPath).href);

function createMemoryDb(seed) {
  const records = new Map(seed.map(([k, v]) => [k, structuredClone(v)]));
  let next = 0;
  let beforeCommit = null;
  const db = {};
  const helpers = {
    db,
    increment: delta => ({ delta }),
    cleanObject: value => value,
    formatCOP: String,
    collection: (_, name) => ({ name }),
    doc: (...args) => {
      const path = args.length === 1 ? `${args[0].name}/gen-${++next}` : `${args[1]}/${args[2]}`;
      return { path, id: path.split('/').at(-1) };
    },
    runTransaction: async (_, callback) => {
      const ops = [];
      const res = await callback({
        get: async ref => {
          assert.equal(ops.length, 0, 'All transaction reads must precede writes');
          const row = records.get(ref.path);
          return { exists: () => !!row, data: () => structuredClone(row) };
        },
        set: (ref, data) => ops.push({ type: 'set', ref, data }),
        update: (ref, data) => ops.push({ type: 'update', ref, data }),
        delete: ref => ops.push({ type: 'delete', ref }),
      });
      if (beforeCommit) {
        const fn = beforeCommit;
        beforeCommit = null;
        await fn();
      }
      for (const op of ops) {
        if (op.type === 'delete') records.delete(op.ref.path);
        else if (op.type === 'set') records.set(op.ref.path, structuredClone(op.data));
        else if (op.type === 'update') {
          const row = { ...records.get(op.ref.path) };
          for (const [k, v] of Object.entries(op.data)) {
            row[k] = v && typeof v === 'object' && 'delta' in v ? (row[k] || 0) + v.delta : v;
          }
          records.set(op.ref.path, row);
        }
      }
      return res;
    },
  };
  return { records, helpers, set beforeCommit(fn) { beforeCommit = fn; } };
}

test('handleCreateLayaway and handleAddPaymentToLayaway reject Bono, overpayment and duplicate concurrent payment', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const validateTransactionCart = async'),
    appSource.indexOf('  const handleHoldSale = async')
  ) + '\n' + appSource.slice(
    appSource.indexOf('  const handleCreateLayaway = async'),
    appSource.indexOf('  const handleFulfillPreOrder = async')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    ['stores/a1', { companyId: 'a', nextInvoiceNumber: 50 }],
    ['inventory/p', { id: 'p', companyId: 'a', storeId: 'a1', name: 'Vestido', stock: 3 }],
    ['layaways/l1', {
      id: 'l1', invoiceNumber: '50', companyId: 'a', storeId: 'a1',
      customerName: 'Cli', customerPhone: '', totalAmount: 100000, paidAmount: 60000,
      payments: [{ amount: 60000, method: 'Efectivo', date: '2026-10-01', seller: 'Ana' }],
      items: [{ id: 'p', name: 'Vestido', quantity: 1, price: 100000 }], status: 'active',
    }],
  ]);
  const receipts = [];
  const scope = {
    ...shared, ...f.helpers,
    layawaysInFlight: { current: new Set() }, currentStoreId: 'a1', currentUser: { id: 'u1', name: 'Ana' },
    operationalCompanyId: 'a', visibleStoreIds: new Set(['a1']),
    activeCart: [{ id: 'p', name: 'Vestido', quantity: 1, price: 100000 }],
    operationContextRef: { current: {} }, handleClearCart: () => {},
    setSaleForReceipt: r => receipts.push(r), setShowReceiptModal: () => {}, console: { error() {} },
  };
  const { createLayaway, addPayment } = new Function('scope', `with(scope){${code};return {createLayaway:handleCreateLayaway, addPayment:handleAddPaymentToLayaway};}`)(scope);

  await assert.rejects(createLayaway('C', '', '', 'Ana', { amount: 20000, method: shared.PaymentMethod.Bono }, new Date(), false), /bonos de regalo/i);
  await assert.rejects(createLayaway('C', '', '', 'Ana', { amount: 150000, method: shared.PaymentMethod.Efectivo }, new Date(), false), /superar el total/);

  // Auto-assign invoice number when blank
  await createLayaway('C', '', '', 'Ana', { amount: 20000, method: shared.PaymentMethod.Efectivo }, new Date(), false);
  assert.equal(f.records.get('stores/a1').nextInvoiceNumber, 51);
  assert.equal(f.records.get('inventory/p').stock, 2);

  // Payment rejects Bono and overpayment
  await assert.rejects(addPayment('l1', 10000, shared.PaymentMethod.Bono, 'Ana'), /bonos de regalo/i);
  await assert.rejects(addPayment('l1', 50000, shared.PaymentMethod.Efectivo, 'Ana'), /supera el saldo/);

  // Concurrent double click submits once
  const results = await Promise.allSettled([
    addPayment('l1', 40000, shared.PaymentMethod.Efectivo, 'Ana'),
    addPayment('l1', 40000, shared.PaymentMethod.Efectivo, 'Ana'),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.records.get('layaways/l1').paidAmount, 100000);
  assert.equal(f.records.get('layaways/l1').status, 'completed');
  assert.equal(receipts.length, 1);
});

test('handleUpdateLayaway blocks Bono addition and negative stock; handleDeleteLayaway restores stock once', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleUpdateLayaway ='),
    appSource.indexOf('  const handleUpdateSale =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    ['layaways/l1', {
      id: 'l1', invoiceNumber: '10', companyId: 'a', storeId: 'a1', status: 'active',
      items: [{ id: 'p', name: 'P', quantity: 1, price: 50 }],
      payments: [{ amount: 20, method: 'Efectivo', date: '2026-10-01', seller: 'Ana' }],
    }],
    ['inventory/p', { id: 'p', companyId: 'a', storeId: 'a1', stock: 1 }],
    ['sales/l1', { id: 'l1' }],
  ]);
  const scope = {
    ...shared, ...f.helpers, currentUser: { name: 'Admin' }, operationalCompanyId: 'a',
    visibleStoreIds: new Set(['a1']), isAdmin: true, isDeveloper: false, window: { confirm: () => true },
  };
  const { updateLayaway, deleteLayaway } = new Function('scope', `with(scope){${code};return {updateLayaway:handleUpdateLayaway, deleteLayaway:handleDeleteLayaway};}`)(scope);

  const base = f.records.get('layaways/l1');
  await assert.rejects(
    updateLayaway({ ...base, payments: [...base.payments, { amount: 10, method: shared.PaymentMethod.Bono, date: '2026-10-02', seller: 'Ana' }] }, base),
    /bonos de regalo/i
  );
  await assert.rejects(
    updateLayaway({ ...base, paidAmount: 50 }, { ...base, paidAmount: 10 }),
    /fue modificado mientras lo editabas/
  );
  await assert.rejects(
    updateLayaway({ ...base, items: [{ id: 'p', name: 'P', quantity: 5, price: 50 }] }, base),
    /No hay stock suficiente/
  );

  // Double delete restores stock only once and cleans accidental sales/l1 duplicate
  await deleteLayaway('l1');
  await deleteLayaway('l1');
  assert.equal(f.records.get('inventory/p').stock, 2);
  assert.equal(f.records.has('layaways/l1'), false);
  assert.equal(f.records.has('sales/l1'), false);
});

test('handleUpdateIncident preserves CAMBIO_PROCESADO fields transactionally even against a stale edit', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleUpdateIncident ='),
    appSource.indexOf('  const revertInventoryTransfer =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const ctx = {};
  const persisted = {
    id: 'inc1', companyId: 'a', storeId: 'a1', type: shared.IncidentType.PRODUCT_EXCHANGE,
    status: shared.IncidentStatus.CAMBIO_PROCESADO, adjustmentAmount: 25000, paymentMethod: 'Efectivo',
    originalSaleId: 's1', returnedItems: [{ productId: 'old', quantity: 1 }], takenItems: [{ productId: 'new', quantity: 1 }],
    description: 'Original', history: [],
  };
  const f = createMemoryDb([['incidents/inc1', persisted]]);
  const updateIncident = new Function('scope', `with(scope){${code};return handleUpdateIncident;}`)({
    ...shared, ...f.helpers, operationContextRef: { current: ctx }, contextAtRender: ctx,
    operationalCompanyId: 'a', visibleStoreIds: new Set(['a1']),
    currentUser: { name: 'Admin' }, incidents: [{ ...persisted, status: shared.IncidentStatus.CAMBIO_SOLICITADO }],
  });
  await updateIncident({
    ...persisted, status: shared.IncidentStatus.CAMBIO_SOLICITADO, adjustmentAmount: 0,
    returnedItems: [], takenItems: [], description: 'Nota actualizada',
  });
  const saved = f.records.get('incidents/inc1');
  assert.equal(saved.status, shared.IncidentStatus.CAMBIO_PROCESADO);
  assert.equal(saved.adjustmentAmount, 25000);
  assert.deepEqual(saved.returnedItems, persisted.returnedItems);
  assert.deepEqual(saved.takenItems, persisted.takenItems);
  assert.equal(saved.description, 'Nota actualizada');
});

test('EditLayawayModal awaits onUpdateLayaway and stays open if save rejects', async () => {
  const prevDocument = globalThis.document;
  globalThis.document = { body: {} };
  const editBundle = await build({
    entryPoints: ['components/EditLayawayModal.tsx'],
    bundle: true, write: false, format: 'esm', platform: 'node', external: ['react'],
    plugins: [{
      name: 'portal-for-component-test',
      setup(b) {
        b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'react-dom', namespace: 'portal' }));
        b.onLoad({ filter: /.*/, namespace: 'portal' }, () => ({ contents: 'export const createPortal = children => children;' }));
      },
    }],
  });
  const editPath = join(tempDir, 'EditLayawayModal.mjs');
  await writeFile(editPath, editBundle.outputFiles[0].text);
  const { default: EditLayawayModal } = await import(pathToFileURL(editPath).href);
  let closed = false;
  const alerts = [];
  const prevAlert = globalThis.alert;
  globalThis.alert = msg => alerts.push(msg);
  let renderer;
  try {
    await act(async () => {
      renderer = create(React.createElement(EditLayawayModal, {
        isOpen: true, onClose: () => { closed = true; },
        layaway: {
          id: 'l1', invoiceNumber: '10', storeId: 'a1', status: 'active',
          customerName: 'Ana', customerPhone: '3001234567', seller: 'V1',
          createdAt: '2026-10-01T12:00:00Z', totalAmount: 50000, paidAmount: 20000,
          items: [{ id: 'p1', name: 'Blusa', quantity: 1, price: 50000 }],
          payments: [{ amount: 20000, method: shared.PaymentMethod.Efectivo, date: '2026-10-01T12:00:00Z', seller: 'V1' }],
        },
        sellers: [{ id: 's1', name: 'V1', storeId: 'a1', roleId: 'r1' }],
        inventory: [],
        onUpdateLayaway: async () => { throw new Error('Conflicto concurrente'); },
      }));
    });
    await act(async () => {
      await renderer.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(closed, false);
    assert.match(alerts[0] || '', /Conflicto concurrente/);
    await act(async () => renderer.unmount());
  } finally {
    globalThis.alert = prevAlert;
    globalThis.document = prevDocument;
  }
});

test('handleApproveIncident rejects returned item missing from original invoice or exceeding quantity', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleApproveIncident ='),
    appSource.indexOf('  const handleResolveIncident =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const ctx = {};
  const f = createMemoryDb([
    ['incidents/c1', {
      id: 'c1', companyId: 'a', storeId: 'a1', type: shared.IncidentType.PRODUCT_EXCHANGE,
      status: shared.IncidentStatus.CAMBIO_SOLICITADO, originalSaleId: 's1', originalSaleInvoiceNumber: '7',
      returnedItems: [{ productId: 'ghost', quantity: 1, productName: 'Ghost', price: 10 }],
      takenItems: [{ productId: 'new', quantity: 1, productName: 'New', price: 10, cost: 5 }],
    }],
    ['inventory/ghost', { id: 'ghost', companyId: 'a', storeId: 'a1', stock: 1 }],
    ['inventory/new', { id: 'new', companyId: 'a', storeId: 'a1', stock: 5 }],
    ['sales/s1', { id: 's1', companyId: 'a', storeId: 'a1', items: [{ id: 'old', quantity: 1, price: 10 }], totalAmount: 10 }],
  ]);
  const alerts = [];
  const approve = new Function('scope', `with(scope){${code};return handleApproveIncident;}`)({
    ...shared, ...f.helpers, operationContextRef: { current: ctx }, contextAtRender: ctx,
    recordReadOnly: false, isAdmin: true, isDeveloper: false, operationalCompanyId: 'a', currentStoreId: 'a1',
    currentUser: { name: 'Admin' }, incidents: [f.records.get('incidents/c1')],
    alert: msg => alerts.push(msg), console: { error() {} },
  });
  await approve('c1');
  assert.match(alerts[0] || '', /no coincide con la factura original/);
  assert.equal(f.records.get('inventory/new').stock, 5);
  assert.equal(f.records.get('inventory/ghost').stock, 1);
});

test('EditExchangeIncidentModal locks items and surplus fields when incident is CAMBIO_PROCESADO', async () => {
  let saved = null;
  const incident = {
    id: 'inc1', storeId: 'a1', type: shared.IncidentType.PRODUCT_EXCHANGE,
    status: shared.IncidentStatus.CAMBIO_PROCESADO, description: 'Original',
    createdAt: '2026-10-05T15:00:00.000Z', sellerName: 'Ana',
    originalSaleId: 's1', originalSaleInvoiceNumber: '42',
    returnedItems: [{ productId: 'old', productName: 'Old', quantity: 1, price: 50000, cost: 20000 }],
    takenItems: [{ productId: 'new', productName: 'New', quantity: 1, price: 70000, cost: 30000 }],
    adjustmentAmount: 20000, paymentMethod: shared.PaymentMethod.Efectivo,
  };
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(EditExchangeIncidentModal, {
      isOpen: true,
      onClose: () => {},
      incident,
      inventory: [],
      sales: [],
      isAdmin: true,
      onUpdateIncident: async data => { saved = data; },
    }));
  });
  try {
    const statusBanner = renderer.root.findByProps({ role: 'status' });
    assert.ok(statusBanner.children.join('').includes('bloqueados'));
    const surplusInput = renderer.root.findByProps({ id: 'manualSurplus' });
    assert.equal(surplusInput.props.disabled, true);
    const fieldset = renderer.root.findByType('fieldset');
    assert.equal(fieldset.props.disabled, true);

    await act(async () => {
      await renderer.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.ok(saved);
    assert.deepEqual(saved.returnedItems, incident.returnedItems);
    assert.deepEqual(saved.takenItems, incident.takenItems);
    assert.equal(saved.adjustmentAmount, 20000);
    assert.equal(saved.paymentMethod, shared.PaymentMethod.Efectivo);
  } finally {
    await act(async () => renderer.unmount());
  }
});
