import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build, transform } from 'esbuild';
import { businessContribution } from '../functions/src/businessSummary.mjs';
import { warehouseOperation } from '../functions/src/warehouse.mjs';
import { identityUid } from '../functions/src/stagingUsers.mjs';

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

function createMemoryDb(seed) {
  const records = new Map(seed.map(([k, v]) => [k, structuredClone(v)]));
  let next = 0;
  const db = {};
  const helpers = {
    db,
    increment: delta => ({ delta }),
    cleanObject: value => value,
    collection: (_, name) => ({ name }),
    where: (field, op, value) => ({ field, op, value }),
    limit: value => ({ limit: value }),
    query: (col, ...filters) => ({ col, filters }),
    getDocs: async q => {
      const lim = q.filters.find(f => 'limit' in f)?.limit;
      const docs = [];
      for (const [path, data] of records.entries()) {
        if (!path.startsWith(q.col.name + '/')) continue;
        if (q.filters.every(f => !('field' in f) || data[f.field] === f.value)) {
          docs.push({ id: path.split('/').at(-1), data: () => structuredClone(data) });
        }
      }
      const sliced = lim ? docs.slice(0, lim) : docs;
      return { docs: sliced, empty: sliced.length === 0 };
    },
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
          return { id: ref.id, exists: () => !!row, data: () => structuredClone(row) };
        },
        set: (ref, data) => ops.push({ type: 'set', ref, data }),
        update: (ref, data) => ops.push({ type: 'update', ref, data }),
        delete: ref => ops.push({ type: 'delete', ref }),
      });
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
  return { records, helpers };
}

test('stock takes preserve concurrent sales via delta, reject negative counts and prevent double application', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleSaveStockTake ='),
    appSource.indexOf('  const handleSaveDetailedDraft =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    // Snapshot said 10, concurrent sale brought stock down to 8, physical count found 9 (delta -1 -> expected 7).
    ['inventory/p', { id: 'p', name: 'Camisa', companyId: 'a', storeId: 'a1', stock: 8 }],
    ['stockTakes/st1', {
      id: 'st1', companyId: 'a', storeId: 'a1', seller: 'Ana', createdAt: '2026-10-01T12:00:00Z',
      verification: [], productCounts: { p: 9 }, systemSnapshot: { p: 10 }, isApplied: false,
    }],
  ]);
  const alerts = [];
  const scope = {
    ...shared, ...f.helpers, currentStoreId: 'a1', currentUser: { name: 'Admin' },
    operationalCompanyId: 'a', visibleStoreIds: new Set(['a1']), visibleStores: [{ id: 'a1' }],
    isAdmin: true, assertStoreVerificationOpen: () => {},
    inventoryVerificationClosed: () => false, inventoryVerificationClosedMessage: () => '',
    createProductHistoryLog: (p, changedBy, changeType, details, stockDelta) => ({
      id: `log-${Math.random().toString(36).slice(2)}`, productId: p.id, storeId: p.storeId, changedBy, changeType, details, stockDelta,
    }),
    window: { confirm: () => true }, alert: m => alerts.push(m),
  };
  const { saveStockTake, applyHistorical } = new Function('scope', `with(scope){${code};return {saveStockTake:handleSaveStockTake, applyHistorical:handleApplyHistoricalStockTake};}`)(scope);

  await assert.rejects(
    saveStockTake({ seller: 'Admin', verification: [], productCounts: { p: -1 }, systemSnapshot: { p: 10 } }, true),
    /enteros mayores o iguales a cero/
  );

  await saveStockTake({ seller: 'Admin', verification: [], productCounts: { p: 9 }, systemSnapshot: { p: 10 } }, true);
  assert.equal(f.records.get('inventory/p').stock, 7);

  // Applying historical stock take runs delta on top of 7 -> 6, then second call fails as already applied
  await applyHistorical(f.records.get('stockTakes/st1'));
  assert.equal(f.records.get('inventory/p').stock, 6);
  assert.equal(f.records.get('stockTakes/st1').isApplied, true);

  await applyHistorical({ ...f.records.get('stockTakes/st1'), isApplied: false });
  assert.match(alerts.at(-1) || '', /ya fue aplicado/);
  assert.equal(f.records.get('inventory/p').stock, 6);
});

test('revertInventoryTransfer blocks insufficient destination stock and preserves unrelated historical transfers', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const revertInventoryTransfer ='),
    appSource.indexOf('  const handleDeleteIncident =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    ['inventory/p1', { id: 'p1', name: 'Jean', companyId: 'a', storeId: 's1', stock: 2 }],
    ['inventory/p2', { id: 'p2', name: 'Jean', companyId: 'a', storeId: 's2', stock: 1 }],
    ['inventoryTransfers/request_inc1', { id: 'request_inc1', companyId: 'a', fromStoreId: 's1', toStoreId: 's2', productId: 'p1', toProductId: 'p2', productName: 'Jean', quantity: 2 }],
    ['inventoryTransfers/old_transfer', { id: 'old_transfer', companyId: 'a', fromStoreId: 's1', toStoreId: 's2', productId: 'p1', toProductId: 'p2', productName: 'Jean', quantity: 1 }],
    ['incidents/inc1', { id: 'inc1', companyId: 'a', storeId: 's1', fromStoreId: 's1', toStoreId: 's2', productId: 'p1', productName: 'Jean', quantity: 2 }],
  ]);
  const revert = new Function('scope', `with(scope){${code};return revertInventoryTransfer;}`)({
    ...shared, ...f.helpers, currentUser: { name: 'Admin' }, isAdmin: true, isDeveloper: false,
    recordReadOnly: false, operationalCompanyId: 'a', visibleStoreIds: new Set(['s1', 's2']),
    inventoryTransfers: [f.records.get('inventoryTransfers/request_inc1')],
    incidents: [f.records.get('incidents/inc1')],
    getStoreName: id => id,
    createProductHistoryLog: (p, changedBy, changeType, details, stockDelta) => ({
      id: `log-${Math.random().toString(36).slice(2)}`, productId: p.id, storeId: p.storeId, changedBy, changeType, details, stockDelta,
    }),
  });

  await assert.rejects(revert({ transferId: 'request_inc1', incidentId: 'inc1', reason: 'test' }), /stock suficiente/);
  assert.equal(f.records.get('inventory/p1').stock, 2);
  assert.equal(f.records.get('inventory/p2').stock, 1);

  f.records.get('inventory/p2').stock = 3;
  await revert({ transferId: 'request_inc1', incidentId: 'inc1', reason: 'test' });
  assert.equal(f.records.get('inventory/p1').stock, 4);
  assert.equal(f.records.get('inventory/p2').stock, 1);
  assert.equal(f.records.has('inventoryTransfers/request_inc1'), false);
  assert.equal(f.records.has('incidents/inc1'), false);
  assert.equal(f.records.has('inventoryTransfers/old_transfer'), true, 'Unrelated historical transfer must survive');
});

test('purchase edit/delete enforce warehouseUnitsSent guards', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleUpdatePurchase ='),
    appSource.indexOf('  const assertCategoryAccess =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const f = createMemoryDb([
    ['purchases/pu1', { id: 'pu1', companyId: 'a', storeId: 'a1', productId: 'p1', productName: 'Camisa', quantity: 5, warehouseUnitsSent: 3 }],
    ['inventory/p1', { id: 'p1', companyId: 'a', storeId: 'a1', stock: 10 }],
  ]);
  const alerts = [];
  const { updatePurchase, deletePurchase } = new Function('scope', `with(scope){${code};return {updatePurchase:handleUpdatePurchase, deletePurchase:handleDeletePurchase};}`)({
    ...shared, ...f.helpers, currentUser: { name: 'Admin' }, operationalCompanyId: 'a',
    visibleStoreIds: new Set(['a1']), purchases: [f.records.get('purchases/pu1')],
    window: { confirm: () => true }, alert: m => alerts.push(m),
  });

  await assert.rejects(
    updatePurchase({ id: 'pu1', companyId: 'a', storeId: 'a1', productId: 'p1', productName: 'Camisa', quantity: 2, cost: 10, supplier: 'S' }, 5, 20),
    /ya enviadas a bodega/
  );
  await deletePurchase('pu1');
  assert.match(alerts[0] || '', /Revierte primero el movimiento en Bodega/);
  assert.equal(f.records.has('purchases/pu1'), true);
});

test('reversing a purchaseMove in warehouse.mjs deletes purchaseDispatches and resets warehouseUnitsSent', async () => {
  const rows = new Map([
    ['sellers/u', { companyId: 'co', storeId: 's1', roleId: 'admin', name: 'Admin', authVersion: 1, isDisabled: false }],
    ['roles/admin', { companyId: 'co', name: 'Administrador', userType: 'admin', permissions: ['warehouse', 'purchases'], isDisabled: false }],
    ['companies/co', { status: 'active', allowedViews: ['warehouse', 'purchases'] }],
    ['stores/s1', { companyId: 'co', status: 'active', warehouseSendEnabled: true }],
    ['inventory/p', { companyId: 'co', storeId: 's1', categoryId: 'cat', name: 'Blusa', supplier: 'Prov', stock: 10, warehouseUnits: 0 }],
    ['purchases/pu1', { companyId: 'co', storeId: 's1', productId: 'p', quantity: 4 }],
  ]);
  const makeRef = path => ({
    path,
    collection: name => ({
      doc: id => makeRef(`${path}/${name}/${id}`),
    }),
  });
  const db = {
    collection: name => ({ doc: id => makeRef(`${name}/${id}`) }),
    runTransaction: async fn => {
      const ops = [];
      const res = await fn({
        get: async ref => ({ exists: rows.has(ref.path), data: () => structuredClone(rows.get(ref.path)) }),
        create: (ref, data) => ops.push(['create', ref.path, data]),
        set: (ref, data) => ops.push(['set', ref.path, data]),
        update: (ref, data) => ops.push(['update', ref.path, data]),
        delete: ref => ops.push(['delete', ref.path]),
      });
      for (const [op, path, data] of ops) {
        if (op === 'delete') rows.delete(path);
        else if (op === 'update') rows.set(path, { ...rows.get(path), ...data });
        else rows.set(path, structuredClone(data));
      }
      return res;
    },
  };
  const auth = { uid: identityUid('u'), token: { identityVersion: 1, sellerId: 'u', companyId: 'co', storeId: 's1', roleId: 'admin', authVersion: 1, firebase: { sign_in_provider: 'custom' } } };
  const sent = await warehouseOperation(db, auth, { companyId: 'co', storeId: 's1', action: 'purchaseMove', operationId: 'op1', entries: [{ purchaseId: 'pu1', quantity: 4 }] });
  const dispatchPath = 'warehouseCompanies/co/stores/s1/purchaseDispatches/pu1';
  assert.equal(rows.has(dispatchPath), true);
  assert.equal(rows.get('purchases/pu1').warehouseUnitsSent, 4);

  await warehouseOperation(db, auth, { companyId: 'co', storeId: 's1', action: 'reverse', operationId: 'op2', movementId: `${sent.id}_0` });
  assert.equal(rows.has(dispatchPath), false);
  assert.equal(rows.get('purchases/pu1').warehouseUnitsSent, 0);
  assert.equal(rows.get('purchases/pu1').warehouseSentAt, null);
  assert.equal(rows.get('inventory/p').stock, 10);
  assert.equal(rows.get('inventory/p').warehouseUnits, 0);
});

test('businessSummary excludes disabled inventory products from valuation and units', () => {
  const result = businessContribution('inventory', { stock: 5, warehouseUnits: 2, cost: 10000, isDisabled: true });
  assert.equal(result.inventoryUnits, 0);
  assert.equal(result.inventoryValue, 0);
});
