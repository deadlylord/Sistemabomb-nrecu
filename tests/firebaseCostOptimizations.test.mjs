import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';
import { manageProductionPlatform } from '../functions/src/productionPlatform.mjs';
import { identityUid } from '../functions/src/stagingUsers.mjs';
import { OWNER_ID } from '../functions/src/identity.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const fakeFirestore = `
  export const data = new Map(), connections = [];
  export const stats = { getDocCalls: 0, getDocsCalls: 0, docReads: 0, listenerReads: 0 };
  export const doc = (_, path) => ({ path });
  export const collection = (_, path) => ({ path });
  export const collectionGroup = (_, id) => ({ path: id });
  export const where = (field, op, value) => ({ type: 'where', field, op, value });
  export const orderBy = (field, direction) => ({ type: 'order', field, direction });
  export const limit = value => ({ type: 'limit', value });
  export const startAfter = value => ({ type: 'cursor', value });
  export const query = (source, ...constraints) => ({ source, constraints });
  const snap = ref => ({ id: ref.path.split('/').at(-1), exists: () => data.has(ref.path), data: () => data.get(ref.path) });
  const evalQuery = q => {
    let docs = [...data].filter(([p]) => p.startsWith(q.source.path + '/') && !p.slice(q.source.path.length + 1).includes('/')).map(([p]) => snap({ path: p }));
    for (const c of q.constraints) {
      if (c.type === 'where' && c.op === '==') docs = docs.filter(d => d.data()[c.field] === c.value);
      if (c.type === 'where' && c.op === '>=') docs = docs.filter(d => (d.data()[c.field] || 0) >= c.value);
      if (c.type === 'where' && c.op === '<=') docs = docs.filter(d => (d.data()[c.field] || 0) <= c.value);
      if (c.type === 'order') docs.sort((a, b) => (c.direction === 'desc' ? -1 : 1) * ((a.data()[c.field] || 0) - (b.data()[c.field] || 0)));
      if (c.type === 'cursor') docs = docs.slice(docs.findIndex(d => d.id === c.value.id) + 1);
      if (c.type === 'limit') docs = docs.slice(0, c.value);
    }
    return { docs, size: docs.length, docChanges: () => docs.map(doc => ({ type: 'added', doc })) };
  };
  export const getDoc = async ref => { stats.getDocCalls++; stats.docReads++; return snap(ref); };
  export const getDocFromServer = getDoc;
  export const getDocs = async q => { stats.getDocsCalls++; const r = evalQuery(q); stats.docReads += r.size; return r; };
  export const getDocsFromServer = getDocs;
  export const runTransaction = async (_, fn) => fn({});
  export const sum = field => field;
  export const getAggregateFromServer = async () => ({ data: () => ({ amount: 0 }) });
  export const onSnapshot = (q, apply) => {
    const c = { q, closed: false, emit: () => { if (!c.closed) { const res = q.source ? evalQuery(q) : snap(q); stats.listenerReads += q.source ? res.size : 1; apply(res); } } };
    connections.push(c);
    queueMicrotask(c.emit);
    return () => { c.closed = true; };
  };
`;

test('useFinancialLedger scans full account once per search session and ignores 1-char typing and background revisions', async () => {
  const dir = await mkdtemp(join(process.cwd(), 'tests', '.cost-ledger-'));
  try {
    const built = await build({
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['react'],
      define: { 'import.meta.env': JSON.stringify({ VITE_FINANCIAL_LEDGER_INDEXED: 'true' }) },
      stdin: {
        contents: `export { useFinancialLedger } from './services/useFinancialLedger'; export { data, connections, stats } from 'firebase/firestore';`,
        resolveDir: process.cwd(),
      },
      plugins: [{
        name: 'cost-bench',
        setup(b) {
          b.onResolve({ filter: /^firebase\/firestore$|^\.\.\/firebase$|tenantWrites$/ }, a => ({
            path: a.path.endsWith('tenantWrites') ? 'tenantWrites' : a.path,
            namespace: 'cost-bench',
          }));
          b.onLoad({ filter: /.*/, namespace: 'cost-bench' }, a => ({
            contents: a.path === '../firebase'
              ? 'export const db = {};'
              : a.path === 'tenantWrites'
                ? 'export function assertTenantData(){}'
                : fakeFirestore,
          }));
        },
      }],
    });
    const modPath = join(dir, 'bench.mjs');
    await writeFile(modPath, built.outputFiles[0].text);
    const { useFinancialLedger, data, connections, stats } = await import(pathToFileURL(modPath).href);

    const root = 'financialLedgerCompanies/bombon/stores/metro';
    data.set(root, { companyId: 'bombon', storeId: 'metro', schemaVersion: 1, ready: true, accounts: { cash: 500000 }, peers: {}, count: 500, revision: 1 });
    for (let i = 0; i < 500; i++) {
      data.set(`${root}/accounts/cash/entries/${i}`, { companyId: 'bombon', storeId: 'metro', accountType: 'cash', amount: 1000, description: `Mov ${i}`, ledgerTime: i });
    }

    let latest;
    let renderer;
    function Screen({ search = '' }) {
      latest = useFinancialLedger({
        companyId: 'bombon',
        storeId: 'metro',
        storeIds: ['metro'],
        scopeKey: 'qa:bombon',
        accountType: 'cash',
        month: '2026-12',
        showGlobal: false,
        search,
        rangeStart: '',
        rangeEnd: '',
        setRows: () => {},
      });
      return null;
    }

    const wait = ms => new Promise(r => setTimeout(r, ms));
    await act(async () => { renderer = create(React.createElement(Screen, { search: '' })); });

    // 1-character search must NOT trigger full account scan
    await act(async () => { renderer.update(React.createElement(Screen, { search: 'a' })); await wait(350); });
    assert.equal(stats.getDocsCalls, 0, '1-char search must not scan full account');

    // Multi-pause typing must scan full account ONCE (3 paginated pages of 200 for 500 rows)
    for (const term of ['ar', 'arr', 'arriendo']) {
      await act(async () => { renderer.update(React.createElement(Screen, { search: term })); await wait(350); });
    }
    assert.equal(stats.getDocsCalls, 3, 'refined search terms must reuse cached full-account scan');
    assert.equal(stats.docReads, 502, 'exactly one full scan (500 docs + 2 revision checks)');

    // Background revisions on UNRELATED accounts (cash balance unchanged) must not re-scan or truncate results
    for (const rev of [2, 3]) {
      data.set(root, { ...data.get(root), revision: rev, accounts: { cash: 500000, qr: rev * 1000 } });
      const metaConn = connections.find(c => !c.q.source && c.q.path === root && !c.closed);
      await act(async () => { metaConn.emit(); });
      await act(async () => { await wait(350); });
    }
    assert.equal(stats.getDocsCalls, 3, 'unrelated-account revisions must not trigger repeated full scans');
    assert.equal(latest.accountRows.length, 500, 'active search results must stay intact across unrelated revisions');

    // Mutation on the ACTIVE account (cash balance changed) MUST refresh rows so rolling balances never desync
    data.set(`${root}/accounts/cash/entries/500`, { companyId: 'bombon', storeId: 'metro', accountType: 'cash', amount: 5000, description: 'Nuevo ingreso', ledgerTime: 500 });
    data.set(root, { ...data.get(root), revision: 4, accounts: { cash: 505000, qr: 3000 }, count: 501 });
    const metaConn = connections.find(c => !c.q.source && c.q.path === root && !c.closed);
    await act(async () => { metaConn.emit(); });
    await act(async () => { await wait(350); });
    assert.equal(stats.getDocsCalls, 6, 'active-account balance change must resync search rows');
    assert.equal(latest.accountRows.length, 501, 'new active-account record appears immediately');

    await act(async () => renderer.unmount());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('manageProductionPlatform initializes dashboardActivityVersion=1 on createStore and createCompany', async () => {
  const storeDocs = new Map([
    [`sellers/${OWNER_ID}`, { id: OWNER_ID, name: 'Carlos', username: 'carlos', companyId: 'default_company', storeId: 's1', roleId: 'r1', authVersion: 1 }],
    ['stores/s1', { id: 's1', companyId: 'default_company', name: 'Sede 1' }],
    ['roles/r1', { id: 'r1', companyId: 'default_company', name: 'Administrator', userType: 'admin', permissions: ['stores'] }],
    ['companies/default_company', { id: 'default_company', name: 'Comp 1', status: 'active', maxStores: 5 }],
  ]);
  let autoId = 0;
  const fakeDb = {
    doc: path => ({ path }),
    collection: name => ({
      doc: () => ({ id: `${name}_${++autoId}`, path: `${name}/${name}_${autoId}` }),
      where: (f, _op, v) => ({ _filter: [name, f, v] }),
    }),
    runTransaction: async fn => fn({
      get: async target => {
        if (target._filter) {
          const [col, f, v] = target._filter;
          const docs = [...storeDocs].filter(([p, d]) => p.startsWith(col + '/') && d[f] === v).map(([p, d]) => ({ id: p.split('/')[1], data: () => d }));
          return { size: docs.length, docs };
        }
        return { exists: storeDocs.has(target.path), data: () => storeDocs.get(target.path) };
      },
      set: (ref, val) => storeDocs.set(ref.path, val),
      update: (ref, val) => storeDocs.set(ref.path, { ...storeDocs.get(ref.path), ...val }),
    }),
  };

  const auth = { uid: identityUid(OWNER_ID), token: { identityVersion: 1, sellerId: OWNER_ID, companyId: 'default_company', storeId: 's1', roleId: 'r1', authVersion: 1 } };
  const createdStore = await manageProductionPlatform(fakeDb, auth, { action: 'createStore', companyId: 'default_company', store: { name: 'Sede Nueva' } });
  const storeSummary = storeDocs.get(`businessSummaryCompanies/default_company/stores/${createdStore.id}`);
  assert.equal(storeSummary.dashboardActivityVersion, 1);
  assert.deepEqual(storeSummary.dashboardActivityMonths, {});

  const createdCompany = await manageProductionPlatform(fakeDb, auth, {
    action: 'createCompany',
    company: { name: 'Nueva Empresa' },
    initialStoreName: 'Principal',
  });
  const companySummary = storeDocs.get(`businessSummaryCompanies/${createdCompany.id}/stores/${createdCompany.storeId}`);
  assert.equal(companySummary.dashboardActivityVersion, 1);
  assert.deepEqual(companySummary.dashboardActivityMonths, {});
});

test('App.tsx prevents empty runColorMigration commits and removes redundant verification, accounting, and purchase getDocs', async () => {
  const app = await readFile(new URL('../components/App.tsx', import.meta.url), 'utf8');

  // 1. runColorMigration must only set needsUpdate = true inside matching store branches
  const migrationMatch = app.match(/const runColorMigration = async \(\) => \{[\s\S]*?runColorMigration\(\);/);
  assert.ok(migrationMatch, 'runColorMigration block must exist');
  const needsUpdateMatches = migrationMatch[0].match(/needsUpdate = true;/g) || [];
  assert.equal(needsUpdateMatches.length, 3, 'needsUpdate = true should only be set inside the 3 matching store branches');

  // 2. Verification modal reuses inventoryByStoreRef ONLY when liveInventoryStoresRef confirms active subscription
  assert.ok(app.includes('isAdmin && liveInventoryStoresRef.current.has(currentStoreId)'));

  // 3. Accounting default category seeding waits for listener settlement
  assert.ok(app.includes('expenseCategoriesLoadedKey === storeScopeKey'));
  assert.ok(app.includes('!expenseCategoriesSeededKeysRef.current.has(storeScopeKey)'));

  // 4. handleMultiStorePurchase reuses companyGlobalDocs instead of per-store getDocs
  const multiPurchaseMatch = app.match(/const handleMultiStorePurchase = async[\s\S]*?const purchaseRef = doc\(collection\(db, 'purchases'\)\);/);
  assert.ok(multiPurchaseMatch, 'handleMultiStorePurchase block must exist');
  assert.ok(multiPurchaseMatch[0].includes('existingByStore.get(storeId)'));
  assert.equal(multiPurchaseMatch[0].includes('await getDocs(q)'), false, 'handleMultiStorePurchase must not repeat per-store getDocs');
});
