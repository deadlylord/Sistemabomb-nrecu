import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function sliceMemo(file, startMarker, endMarker, names) {
  const source = await readFile(file, 'utf8');
  const start = source.indexOf(startMarker) + startMarker.length;
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= startMarker.length && end > start, `missing slice ${startMarker} in ${file}`);
  const code = `export default function(scope) { const {${names.join(',')}} = scope; ${source.slice(start, end)} }`;
  const result = await transform(code, { loader: 'ts', format: 'esm' });
  return (await import('data:text/javascript;base64,' + Buffer.from(result.code).toString('base64'))).default;
}

const textOf = node => (typeof node === 'string' || typeof node === 'number')
  ? String(node)
  : Array.isArray(node?.children) ? node.children.map(textOf).join('') : '';

test('DashboardView categoryReport and topProductsReport exclude voucher items and fall back to item.name for deleted products', async () => {
  const categoryReport = await sliceMemo(
    'components/DashboardView.tsx',
    '  const categoryReport = useMemo(() => {',
    '  }, [sales, layaways, categories, isWithinRange]);',
    ['sales', 'layaways', 'categories', 'isWithinRange']
  );
  const topProductsReport = await sliceMemo(
    'components/DashboardView.tsx',
    '    const topProductsReport = useMemo(() => {',
    '    }, [sales, layaways, inventory, isWithinRange]);',
    ['sales', 'layaways', 'inventory', 'isWithinRange']
  );

  const scope = {
    isWithinRange: () => true,
    categories: [{ id: 'cat-1', name: 'Camisas' }],
    inventory: [{ id: 'p-live', name: 'Camisa Lino' }],
    layaways: [],
    sales: [
      {
        id: 's-voucher',
        createdAt: '2026-12-28T10:00:00-05:00',
        items: [{ id: 'voucher-BN-123456', name: 'Bono de Regalo BN-123456', categoryId: 'vouchers', price: 50000, quantity: 1 }],
      },
      {
        id: 's-real',
        createdAt: '2026-12-28T11:00:00-05:00',
        items: [
          { id: 'p-live', name: 'Camisa Lino Old', categoryId: 'cat-1', price: 80000, quantity: 2 },
          { id: 'p-deleted', name: 'Blusa Descontinuada', categoryId: 'cat-1', price: 60000, quantity: 1 },
          { id: 'p-nameless', name: '', categoryId: 'cat-1', price: 40000, quantity: 1 },
        ],
      },
    ],
  };

  const categories = categoryReport(scope);
  assert.equal(categories.length, 1);
  assert.equal(categories[0].categoryId, 'cat-1');
  assert.equal(categories[0].totalUnits, 4);
  assert.equal(categories.some(c => c.categoryId === 'vouchers' || c.categoryName === 'Sin Categoría'), false);

  const top = topProductsReport(scope);
  assert.deepEqual(
    top.map(p => [p.productId, p.productName, p.totalUnits]),
    [
      ['p-live', 'Camisa Lino', 2],
      ['p-deleted', 'Blusa Descontinuada', 1],
      ['p-nameless', 'Producto Desconocido', 1],
    ]
  );
  assert.equal(top.some(p => p.productId.startsWith('voucher-')), false);
});

test('ChristmasCommissionsView excludes voucher items from seller unit counts in sales and layaways', async () => {
  const dir = await mkdtemp(fileURLToPath(new URL('./.comm-voucher-', import.meta.url)));
  let renderer;
  try {
    const result = await build({
      entryPoints: ['components/ChristmasCommissionsView.tsx'],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['react'],
    });
    const outPath = join(dir, 'view.mjs');
    await writeFile(outPath, result.outputFiles[0].text);
    const { default: ChristmasCommissionsView } = await import(pathToFileURL(outPath).href);

    const stores = [{ id: 's1', name: 'Sede 1', companyId: 'c1' }];
    const roles = [{ id: 'rSeller', name: 'Vendedor', userType: 'seller', companyId: 'c1', permissions: ['pos'] }];
    const sellers = [{ id: 'sel1', name: 'Laura', storeId: 's1', companyId: 'c1', roleId: 'rSeller' }];
    const sales = [
      { id: 'sv1', storeId: 's1', companyId: 'c1', seller: 'Laura', createdAt: '2026-12-05T15:00:00Z', totalAmount: 50000, items: [{ id: 'voucher-BN-1', quantity: 2, price: 25000 }] },
      { id: 's1', storeId: 's1', companyId: 'c1', seller: 'Laura', createdAt: '2026-12-05T16:00:00Z', totalAmount: 200000, items: [{ id: 'p1', quantity: 6, price: 35000 }] },
    ];
    const layaways = [
      {
        id: 'l1',
        storeId: 's1',
        companyId: 'c1',
        seller: 'Laura',
        status: 'active',
        createdAt: '2026-12-05T17:00:00Z',
        totalAmount: 100000,
        items: [
          { id: 'voucher-BN-2', quantity: 1, price: 50000 },
          { id: 'p2', quantity: 1, price: 50000 },
        ],
        payments: [],
      },
    ];

    await act(async () => {
      renderer = create(React.createElement(ChristmasCommissionsView, {
        companyId: 'c1', currentStore: stores[0], sellers, sales, layaways, loginHistory: [], roles, inventory: [], stores,
      }));
    });

    const select = renderer.root.findAllByType('select')[0];
    await act(async () => { select.props.onChange({ target: { value: 'Laura' } }); });
    const dateInputs = renderer.root.findAllByType('input').filter(i => i.props.type === 'date');
    await act(async () => {
      dateInputs[0].props.onChange({ target: { value: '2026-12-01' } });
      dateInputs[1].props.onChange({ target: { value: '2026-12-15' } });
    });

    const cells = renderer.root.findAllByType('td').map(textOf);
    assert.ok(cells.some(t => t.trim() === '7'), `Expected 7 real units (6 + 1), got: ${JSON.stringify(cells)}`);
    assert.ok(cells.some(t => t.includes('5 x $0 + 2 x $1.000')), `Expected 5+2 breakdown, got: ${JSON.stringify(cells)}`);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    await rm(dir, { recursive: true, force: true });
  }
});

test('PosView hides duplicate catalog Abono por traer button on desktop and CartPanel hides redundant start button when preOrderSelection is active', async () => {
  const dir = await mkdtemp(fileURLToPath(new URL('./.preorder-ui-', import.meta.url)));
  const keys = ['window', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'setTimeout', 'clearTimeout'];
  const previous = Object.fromEntries(keys.map(k => [k, globalThis[k]]));
  let renderer;
  try {
    class Element {}
    class Input extends Element { value = ''; focus() {} }
    Object.assign(globalThis, {
      HTMLElement: Element,
      HTMLInputElement: Input,
      HTMLTextAreaElement: class extends Element {},
      HTMLSelectElement: class extends Element {},
      window: { addEventListener: () => {}, removeEventListener: () => {} },
      setTimeout: () => 1,
      clearTimeout: () => {},
    });

    const result = await build({
      stdin: {
        contents: "export { default as PosView } from './components/PosView'; export { default as CartPanel } from './components/CartPanel'; export { ViewFiltersProvider } from './services/viewFilters';",
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['react', 'react-dom'],
      plugins: [
        {
          name: 'stubs',
          setup(b) {
            b.onResolve({ filter: /^\.\/(ProductGrid|ProductPerformanceModal|DailySalesReportModal|CreateIncidentModal|EditProductImageModal|SellVoucherModal|CheckVoucherModal|EditProductModal|PaymentModal)$/ }, args => ({ path: args.path, namespace: 'stub' }));
            b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default function Stub(){return null}' }));
          },
        },
      ],
    });
    const outPath = join(dir, 'pos-ui.mjs');
    await writeFile(outPath, result.outputFiles[0].text);
    const { PosView, CartPanel, ViewFiltersProvider } = await import(pathToFileURL(outPath).href);

    await act(async () => {
      renderer = create(
        React.createElement(
          ViewFiltersProvider,
          null,
          React.createElement(PosView, {
            inventory: [],
            categories: [],
            sellers: [],
            stores: [],
            sales: [],
            purchases: [],
            layaways: [],
            allCustomers: [],
            activeCart: [],
            heldCarts: [],
            dailyNotes: [],
            incidents: [],
            roles: [],
            giftVouchers: [],
            ceoNotes: [],
            verifiedProducts: new Set(),
            currentUser: { id: 's', roleId: 'seller' },
            currentStore: { id: 'm1' },
            onAddToCart: () => {},
            onClearVerifications: () => {},
          })
        ),
        { createNodeMock: node => (node.type === 'input' ? new Input() : null) }
      );
    });

    const topPreOrderButtons = renderer.root.findAllByType('button').filter(b => textOf(b).trim() === 'Abono por traer');
    assert.equal(topPreOrderButtons.length, 1);
    assert.match(String(topPreOrderButtons[0].props.className || ''), /\blg:hidden\b/);

    const cartStartButtons = renderer.root.findAllByType('button').filter(b => textOf(b).includes('Abono por traer: seleccionar prendas'));
    assert.equal(cartStartButtons.length, 1);

    await act(async () => {
      renderer.update(React.createElement(CartPanel, {
        cartItems: [],
        preOrderSelection: true,
        onStartPreOrder: () => {},
        sellers: [],
        customers: [],
        nextInvoiceNumber: 1,
      }));
    });
    const redundantButtons = renderer.root.findAllByType('button').filter(b => textOf(b).includes('Abono por traer: seleccionar prendas'));
    assert.equal(redundantButtons.length, 0);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    for (const key of keys) {
      if (previous[key] === undefined) delete globalThis[key];
      else globalThis[key] = previous[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
});
