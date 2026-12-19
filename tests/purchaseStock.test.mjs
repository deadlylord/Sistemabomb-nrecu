import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { buildPurchaseStockIndex, purchaseStockAt, purchaseStockTotals, projectedPurchaseStock } from '../services/purchaseStock.ts';

const name = 'Blusa satinada';
const stores = new Set(['divino', 'metro', 'porvenir', 'nueva']);
const product = (id, storeId, stock, warehouseUnits, rest = {}) => ({ id, storeId, name, companyId: 'co', stock, warehouseUnits, ...rest });
const products = [
  product('1', 'divino', 0, 2),
  product('2', 'metro', 5, 0),
  product('3', 'porvenir', 1, 1),
  product('foreign', 'metro', 900, 999, { companyId: 'other' }),
  product('hidden', 'other-store', 999, 999),
  product('legacy', 'metro', 3, undefined, { companyId: undefined, name: 'Falda' }),
];
const index = buildPurchaseStockIndex(products, stores, 'co');
const stock = (store, state = 'ready', warehouse = true, productName = name) => purchaseStockAt(index, store, productName, state, warehouse);

test('stock de tienda y bodega separados y total multisede; excluye registros ajenos', () => {
  const rows = ['divino', 'metro', 'porvenir'].map(store => stock(store));
  assert.deepEqual(rows.map(row => row.stock), [0, 5, 1]);
  assert.deepEqual(rows.map(row => row.warehouse), [2, 0, 1]);
  assert.deepEqual(purchaseStockTotals(rows), { stock: 6, warehouse: 3 });
  assert.equal(stock('metro', 'ready', false).warehouse, null);
  assert.equal(stock('metro', 'ready', true, 'Falda').warehouse, 0);
  assert.equal(stock('other-store').state, 'error');
  const scoped = buildPurchaseStockIndex(products, new Set(['divino']), 'co');
  assert.equal(purchaseStockAt(scoped, 'metro', name, 'ready', false).stock, null);
});

test('cero registrado, una ausencia comprobada, caché, carga y error no se confunden', () => {
  assert.equal(stock('divino').registered, true);
  assert.deepEqual(stock('nueva'), { state: 'ready', stock: 0, warehouse: 0, registered: false, disabled: false });
  assert.equal(purchaseStockAt(index, 'nueva', name, undefined, true).stock, null);
  assert.equal(stock('nueva', 'unconfirmed').stock, null);
  assert.equal(stock('metro', 'unconfirmed').stock, 5);
  assert.equal(stock('metro', 'error').stock, null);
  assert.deepEqual(purchaseStockTotals([stock('divino'), stock('metro', 'unconfirmed')]), { stock: null, warehouse: null });
  assert.deepEqual(purchaseStockTotals([stock('divino', 'ready', false), stock('metro')]), { stock: 5, warehouse: null });
});

test('no se suman homónimos ambiguos ni registros duplicados; identifica inactivos y stock inválido', () => {
  const data = buildPurchaseStockIndex([
    product('a', 'divino', 2, 0), product('b', 'divino', 8, 0),
    product('c', 'metro', 2, 0, { name: 'BLUSA SATINADA' }),
    product('d', 'porvenir', 3, 0, { isDisabled: true }),
    product('e', 'nueva', -2, 0),
  ], stores, 'co');
  const get = store => purchaseStockAt(data, store, name, 'ready', true);
  assert.equal(get('divino').state, 'ambiguous');
  assert.equal(get('metro').state, 'ambiguous');
  assert.equal(get('porvenir').disabled, true);
  assert.equal(get('nueva').state, 'invalid');
  assert.equal(purchaseStockTotals([get('divino'), get('porvenir')]).stock, null);
});

test('proyectar compra usa solo stock confirmado, nunca bodega ni escrituras', () => {
  assert.equal(projectedPurchaseStock(stock('divino'), '5'), 5);
  assert.equal(projectedPurchaseStock(stock('metro'), '3'), 8);
  assert.equal(projectedPurchaseStock(stock('nueva'), '2'), 2);
  assert.equal(projectedPurchaseStock(stock('metro', 'unconfirmed'), '3'), null);
  for (const quantity of ['', '0', '-2', undefined]) assert.equal(projectedPurchaseStock(stock('metro'), quantity), null);
  assert.equal(stock('metro').stock, 5);
});

const app = await readFile(new URL('../components/App.tsx', import.meta.url), 'utf8');
const first = app.indexOf('  useEffect(() => {', app.indexOf('  const purchaseStockStates ='));
const last = app.indexOf('  const liveAnalytics', first);
assert.ok(first >= 0 && last > first);
const listenerCode = stripTypeScriptTypes(app.slice(first, last));

function listenerFixture() {
  const subscriptions = [];
  const updates = [];
  let status;
  const storeIds = ['divino', 'metro'];
  const inventoryByStoreRef = { current: new Map() };
  const scope = {
    liveInventoryStoresRef: { current: new Set() },
    isOperationalView: true, isAdmin: true, currentUser: { id: 'admin' }, isAuthReady: true,
    inventoryStoreKey: JSON.stringify(storeIds), dataScope: 'admin:co', purchaseStockKey: 'scope',
    useEffect: effect => { scope.cleanup = effect(); },
    setPurchaseStockStatus: action => { status = typeof action === 'function' ? action(status) : action; },
    onSnapshot: (target, options, next, error) => {
      const item = { target, options, next, error, closed: false };
      subscriptions.push(item);
      return () => { item.closed = true; };
    },
    query: (...args) => args, collection: (_, name) => name, db: {},
    where: (...args) => args, inventoryByStoreRef, currentStoreIdRef: { current: 'divino' },
    isOwnInventory: row => row.companyId === 'co',
    setGlobalInventoryForSearch: rows => updates.push(rows),
    setInventory: () => {}, console: { error: () => {} },
  };
  new Function(...Object.keys(scope), listenerCode)(...Object.values(scope));
  return { subscriptions, updates, status: () => status.states, cleanup: () => scope.cleanup() };
}
const snapshot = (docs, fromCache, changes, hasPendingWrites = false) => ({
  docs: docs.map(row => ({ id: row.id, data: () => row })),
  metadata: { fromCache, hasPendingWrites }, docChanges: () => Array.from({ length: changes }, () => ({})),
});

test('reutiliza una suscripción por sede; confirmar caché no reconstruye catálogo; error y cancelación se respetan', () => {
  const f = listenerFixture();
  assert.equal(f.subscriptions.length, 2);
  const [divino, metro] = f.subscriptions;
  assert.deepEqual(divino.target, ['inventory', ['storeId', '==', 'divino']]);
  assert.deepEqual(metro.target, ['inventory', ['storeId', '==', 'metro']]);
  assert.equal(f.status().size, 0);
  divino.next(snapshot([products[0]], true, 1));
  assert.equal(f.status().get('divino'), 'unconfirmed');
  assert.equal(f.updates.length, 1);
  divino.next(snapshot([products[0]], false, 0));
  assert.equal(f.status().get('divino'), 'ready');
  assert.equal(f.updates.length, 1);
  metro.next(snapshot([], false, 0));
  assert.equal(f.status().get('metro'), 'ready');
  divino.next(snapshot([products[0]], false, 0, true));
  assert.equal(f.status().get('divino'), 'unconfirmed');
  metro.error(Error('permission denied'));
  assert.equal(f.status().get('metro'), 'error');
  f.cleanup();
  assert.ok(f.subscriptions.every(sub => sub.closed));
  divino.next(snapshot([products[0]], false, 1));
  assert.equal(f.status().get('divino'), 'unconfirmed');
  assert.equal(f.updates.length, 2);
});
