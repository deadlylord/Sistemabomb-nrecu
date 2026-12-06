import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function withHistoryComponent(run) {
  const dir = await mkdtemp(join(process.cwd(), 'tests', '.stock-take-history-'));
  const oldStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };
  try {
    const built = await build({
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['react', 'react-dom'],
      stdin: {
        contents: `export { default as StockTakeHistoryView } from './components/StockTakeHistoryView';`,
        resolveDir: process.cwd(),
      },
      plugins: [{
        name: 'stub-warehouse',
        setup(b) {
          b.onResolve({ filter: /services\/warehouse$/ }, () => ({ path: 'warehouse', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export const callWarehouse = async () => ({ rows: [], cursor: null });`,
          }));
        },
      }],
    });
    const modPath = join(dir, 'view.mjs');
    await writeFile(modPath, built.outputFiles[0].text);
    const { StockTakeHistoryView } = await import(pathToFileURL(modPath).href);
    await run(StockTakeHistoryView);
  } finally {
    globalThis.localStorage = oldStorage;
    await rm(dir, { recursive: true, force: true });
  }
}

const textOf = node =>
  node == null ? ''
  : typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(textOf).join('')
  : (node.children || []).map(textOf).join('');

test('StockTakeHistoryView discriminates Tienda vs Bodega, detects offsetting category diffs, filters and paginates', () =>
  withHistoryComponent(async StockTakeHistoryView => {
    const roles = [
      { id: 'r_admin', companyId: 'co_1', name: 'Administrator', userType: 'admin', permissions: ['stock_take_history', 'warehouse'] },
    ];
    const adminUser = { id: 'u_admin', name: 'Carlos', companyId: 'co_1', storeId: 'st_1', roleId: 'r_admin' };
    const sellers = [{ id: 'u_seller', name: 'Laura', companyId: 'co_1', storeId: 'st_1', roleId: 'r_seller' }];
    const categories = [
      { id: 'cat_1', name: 'Blusas', companyId: 'co_1' },
      { id: 'cat_2', name: 'Jeans', companyId: 'co_1' },
    ];
    const stockTakes = [
      {
        id: 'st_take_1',
        createdAt: '2026-12-05T15:00:00.000Z',
        seller: 'Laura',
        isApplied: false,
        verification: [
          { categoryId: 'cat_1', categoryName: 'Blusas', systemStock: 10, physicalCount: 10, difference: 0 },
        ],
      },
    ];
    const loadCalls = [];
    const onLoadWarehouseCounts = async cursor => {
      loadCalls.push(cursor || null);
      if (!cursor) {
        return {
          rows: [
            {
              id: 'wh_count_1',
              createdAt: '2026-12-06T14:00:00.000Z',
              actorName: 'Carlos',
              isApplied: false,
              // +2 and -2 net to 0, but MUST still flag CON DIFERENCIAS
              verification: [
                { categoryId: 'cat_1', systemStock: 10, physicalCount: 12, difference: 2 },
                { categoryId: 'cat_2', systemStock: 8, physicalCount: 6, difference: -2 },
              ],
            },
          ],
          cursor: 'cursor_page_2',
        };
      }
      return {
        rows: [
          {
            id: 'wh_count_2',
            createdAt: '2026-12-04T10:00:00.000Z',
            actorName: 'Carlos',
            isApplied: true,
            verification: [{ categoryId: 'cat_1', systemStock: 5, physicalCount: 5, difference: 0 }],
          },
        ],
        cursor: null,
      };
    };

    let renderer;
    await act(async () => {
      renderer = create(React.createElement(StockTakeHistoryView, {
        stockTakes,
        sellers,
        categories,
        companyId: 'co_1',
        storeId: 'st_1',
        warehouseCountsAvailable: true,
        onLoadWarehouseCounts,
        onDeleteStockTake: () => {},
        onAddNoteToStockTake: () => {},
        onApplyStockTake: () => {},
        currentUser: adminUser,
        roles,
      }));
    });

    assert.deepEqual(loadCalls, [null]);
    let rendered = textOf(renderer.toJSON());
    assert.ok(rendered.includes('Último Conteo · Tienda'));
    assert.ok(rendered.includes('Último Conteo · Bodega'));
    assert.ok(rendered.includes('TIENDA'));
    assert.ok(rendered.includes('BODEGA'));
    assert.ok(rendered.includes('CON DIFERENCIAS'), 'offsetting +2/-2 in warehouse count must flag CON DIFERENCIAS');
    assert.ok(rendered.includes('CUADRE OK'));

    // Expand warehouse entry and verify category name mapping + immutable audit message
    const whCardHeader = renderer.root.findAll(n => n.type === 'div' && typeof n.props.onClick === 'function')[0];
    await act(async () => { whCardHeader.props.onClick(); });
    rendered = textOf(renderer.toJSON());
    assert.ok(rendered.includes('Blusas'));
    assert.ok(rendered.includes('Jeans'));
    assert.ok(rendered.includes('Auditoría inmutable de bodega'));

    // Filter to warehouse only
    const originSelect = renderer.root.find(n => n.type === 'select' && n.props['aria-label'] === 'Filtrar por origen');
    await act(async () => { originSelect.props.onChange({ target: { value: 'warehouse' } }); });
    rendered = textOf(renderer.toJSON());
    assert.equal(rendered.includes('Vendedor: Laura'), false);
    assert.ok(rendered.includes('Responsable: Carlos'));

    // Load page 2 of warehouse counts
    const loadMoreBtn = renderer.root.findAllByType('button').find(b => textOf(b).includes('Cargar más conteos de bodega'));
    assert.ok(loadMoreBtn);
    await act(async () => { loadMoreBtn.props.onClick(); });
    assert.deepEqual(loadCalls, [null, 'cursor_page_2']);
    rendered = textOf(renderer.toJSON());
    assert.ok(rendered.includes('AJUSTE APLICADO'));

    await act(async () => renderer.unmount());
  }));

test('StockTakeHistoryView does not load warehouse counts for non-admin sellers', () =>
  withHistoryComponent(async StockTakeHistoryView => {
    const roles = [
      { id: 'r_seller', companyId: 'co_1', name: 'Vendedor', userType: 'seller', permissions: ['pos', 'stock_take_history'] },
    ];
    const sellerUser = { id: 'u_seller', name: 'Laura', companyId: 'co_1', storeId: 'st_1', roleId: 'r_seller' };
    let warehouseCalls = 0;

    let renderer;
    await act(async () => {
      renderer = create(React.createElement(StockTakeHistoryView, {
        stockTakes: [],
        sellers: [sellerUser],
        categories: [],
        companyId: 'co_1',
        storeId: 'st_1',
        warehouseCountsAvailable: true,
        onLoadWarehouseCounts: async () => {
          warehouseCalls += 1;
          return { rows: [], cursor: null };
        },
        onDeleteStockTake: () => {},
        onAddNoteToStockTake: () => {},
        onApplyStockTake: () => {},
        currentUser: sellerUser,
        roles,
      }));
    });

    assert.equal(warehouseCalls, 0, 'non-admin seller must not call warehouse counts');
    const rendered = textOf(renderer.toJSON());
    assert.equal(rendered.includes('Último Conteo · Bodega'), false);
    await act(async () => renderer.unmount());
  }));
