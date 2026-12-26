import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import React from 'react';
import { create, act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const tempDir = await mkdtemp(join(process.cwd(), 'tests/.payroll-integrity-'));
test.after(async () => { await rm(tempDir, { recursive: true, force: true }); });

const appSource = await readFile('components/App.tsx', 'utf8');
const accountantSource = await readFile('components/SmartAccountantView.tsx', 'utf8');

const tenantIdentityBundle = await build({
  entryPoints: ['services/tenantIdentity.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { isTenantAdministrator, isUserTenantAdministrator, resolveTenantRole } = await import(
  'data:text/javascript;base64,' + Buffer.from(tenantIdentityBundle.outputFiles[0].text).toString('base64')
);

const commBundle = await build({
  entryPoints: ['components/ChristmasCommissionsView.tsx'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  external: ['react'],
});
const commPath = join(tempDir, 'ChristmasCommissionsView.mjs');
await writeFile(commPath, commBundle.outputFiles[0].text);
const { default: ChristmasCommissionsView } = await import(pathToFileURL(commPath).href);

test('handleSavePayroll rejects negative totals, checks permissions, avoids accent collisions, stays <= 128 chars, and never auto-writes financialRecords', async () => {
  const section = appSource.slice(
    appSource.indexOf('  const handleSavePayroll ='),
    appSource.indexOf('  const handleDeletePayroll =')
  );
  const { code } = await transform(section, { loader: 'ts' });
  const records = new Map();
  let autoId = 0;
  const makeSavePayroll = overrides => new Function('scope', `with(scope){${code};return handleSavePayroll;}`)({
    canLoadStore: true, currentStoreId: 's1', operationalCompanyId: 'company_with_very_long_identifier_value',
    currentUser: { name: 'Admin' }, isAdmin: true, isDeveloper: false, userPermissions: [], View: { PAYROLL: 'payroll' },
    db: {}, cleanObject: v => v,
    collection: (_, name) => ({ name }),
    doc: (...args) => args.length === 1 ? { path: `${args[0].name}/gen-${++autoId}`, id: `gen-${autoId}` } : { path: `${args[1]}/${args[2]}`, id: args[2] },
    runTransaction: async (_, callback) => {
      const ops = [];
      await callback({
        get: async ref => ({ exists: () => records.has(ref.path), data: () => records.get(ref.path) }),
        set: (ref, data) => ops.push([ref.path, data]),
      });
      for (const [k, v] of ops) records.set(k, v);
    },
    ...overrides,
  });

  const savePayroll = makeSavePayroll({});
  const base = {
    companyId: 'company_with_very_long_identifier_value', storeId: 's1', sellerId: 'u1', sellerName: 'Ana',
    startDate: '2026-12-01', endDate: '2026-12-15', paymentType: 'nomina', totalToPay: 500000,
  };
  await assert.rejects(makeSavePayroll({ isAdmin: false, userPermissions: [] })(base), /No tienes permiso/);
  await assert.rejects(savePayroll({ ...base, totalToPay: -100 }), /negativo/);
  await savePayroll(base);
  assert.equal([...records.keys()].filter(k => k.startsWith('payrollHistory/')).length, 1);
  assert.equal([...records.keys()].filter(k => k.startsWith('financialRecords/')).length, 0);

  // Duplicate same person/period/type must fail with admin delete guidance
  await assert.rejects(savePayroll(base), /administrador debe eliminar primero/);

  // Manual recipients differing only by accented character must not collide and ID must stay <= 128 chars
  await savePayroll({ ...base, sellerId: undefined, sellerName: 'José', paymentType: 'admin' });
  await savePayroll({ ...base, sellerId: undefined, sellerName: 'Josá', paymentType: 'admin' });
  const ids = [...records.keys()].filter(k => k.startsWith('payrollHistory/')).map(k => k.split('/')[1]);
  assert.equal(ids.length, 3);
  assert.ok(ids.every(id => id.length <= 128), `Expected all deterministic IDs <= 128 chars, got ${ids.map(i => i.length)}`);

  // Different period is allowed
  await savePayroll({ ...base, startDate: '2026-12-16', endDate: '2026-12-31' });
  assert.equal([...records.keys()].filter(k => k.startsWith('payrollHistory/')).length, 4);
});

test('ChristmasCommissionsView scopes by company/store, excludes legacy default_company rows without currentStore, and includes completed layaways', async () => {
  const stores = [{ id: 's1', name: 'Sede 1', companyId: 'c1' }, { id: 's2', name: 'Sede 2', companyId: 'c1' }];
  const roles = [
    { id: 'rAdmin', name: 'Administrador Staging', userType: 'admin', companyId: 'c1', permissions: ['payroll'] },
    { id: 'rSeller', name: 'Vendedor', userType: 'seller', companyId: 'c1', permissions: ['pos'] },
  ];
  const sellers = [
    { id: 'adm', name: 'Carlos Admin', storeId: 's1', companyId: 'c1', roleId: 'rAdmin' },
    { id: 'sel1', name: 'Laura', storeId: 's1', companyId: 'c1', roleId: 'rSeller' },
    { id: 'sel2', name: 'Foreign', storeId: 's2', companyId: 'c1', roleId: 'rSeller' },
  ];
  const sales = [
    { id: 's1', storeId: 's1', companyId: 'c1', seller: 'Laura', createdAt: '2026-12-05T15:00:00Z', totalAmount: 200000, items: [{ id: 'p1', quantity: 6, price: 35000 }] },
    { id: 's2', storeId: 's2', companyId: 'c1', seller: 'Laura', createdAt: '2026-12-05T15:00:00Z', totalAmount: 900000, items: [{ id: 'p1', quantity: 20, price: 45000 }] },
  ];
  const layaways = [
    { id: 'l1', storeId: 's1', companyId: 'c1', seller: 'Laura', status: 'completed', createdAt: '2026-12-05T16:00:00Z', totalAmount: 100000, items: [{ id: 'p2', quantity: 2, price: 50000 }], payments: [] },
  ];
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(ChristmasCommissionsView, {
      companyId: 'c1', currentStore: stores[0], sellers, sales, layaways, loginHistory: [], roles, inventory: [], stores,
    }));
  });
  try {
    const selects = renderer.root.findAllByType('select');
    const optionTexts = selects[0].findAllByType('option').map(o => o.children.join(''));
    assert.ok(optionTexts.includes('Laura'));
    assert.equal(optionTexts.includes('Carlos Admin'), false);
    assert.equal(optionTexts.includes('Foreign'), false);

    // Select Laura and 1st fortnight of Dec (2026-12-01..15)
    await act(async () => { selects[0].props.onChange({ target: { value: 'Laura' } }); });
    const inputs = renderer.root.findAllByType('input');
    const dateInputs = inputs.filter(i => i.props.type === 'date');
    await act(async () => {
      dateInputs[0].props.onChange({ target: { value: '2026-12-01' } });
      dateInputs[1].props.onChange({ target: { value: '2026-12-15' } });
    });
    const textOf = node => typeof node === 'string' || typeof node === 'number'
      ? String(node)
      : Array.isArray(node?.children) ? node.children.map(textOf).join('') : '';
    const cells = renderer.root.findAllByType('td').map(textOf);
    assert.ok(cells.some(t => t.trim() === '8'), `Expected 8 units for Laura in table cells, got: ${JSON.stringify(cells)}`);
    assert.ok(cells.some(t => t.includes('5 x $0 + 3 x $1.000')), `Expected 5+3 breakdown, got: ${JSON.stringify(cells)}`);
  } finally {
    await act(async () => renderer.unmount());
  }

  // Without currentStore, companyId 'company-b' must exclude legacy records missing companyId (default_company)
  let r2;
  await act(async () => {
    r2 = create(React.createElement(ChristmasCommissionsView, {
      companyId: 'company-b',
      sellers: [
        { id: 'leg', name: 'LegacySeller', storeId: 'old', roleId: 'rs' },
        { id: 'cb', name: 'CompanyBSeller', storeId: 'sb', companyId: 'company-b', roleId: 'rs' },
      ],
      sales: [], layaways: [], loginHistory: [],
      roles: [{ id: 'rs', name: 'Vendedor', userType: 'seller', companyId: 'company-b', permissions: [] }],
      inventory: [], stores: [],
    }));
  });
  try {
    const opts = r2.root.findAllByType('select')[0].findAllByType('option').map(o => o.children.join(''));
    assert.ok(opts.includes('CompanyBSeller'));
    assert.equal(opts.includes('LegacySeller'), false);
  } finally {
    await act(async () => r2.unmount());
  }
});

test('SmartAccountantView requires r.amount < 0 for payroll and merchandise purchase expenses', () => {
  assert.match(accountantSource, /const monthlyPayrollFromConciliation[\s\S]{0,350}r\.amount\s*<\s*0\s*&&\s*isPayroll/);
  assert.match(accountantSource, /const monthlyPurchases[\s\S]{0,350}r\.amount\s*<\s*0\s*&&\s*isPurchase/);
});

test('All views use unified isUserTenantAdministrator helper enforcing disabled, developer, and company isolation', async () => {
  for (const file of ['DashboardView.tsx', 'InventoryView.tsx', 'PosView.tsx', 'SettingsView.tsx', 'ChristmasCommissionsView.tsx']) {
    const content = await readFile(`components/${file}`, 'utf8');
    assert.match(content, /isUserTenantAdministrator\(/, `${file} must use isUserTenantAdministrator`);
    assert.equal(content.includes("name === 'Administrator'"), false, `${file} must not hardcode English Administrator name`);
  }
  const stores = [{ id: 's1', name: 'S1', companyId: 'c1' }];
  const roles = [
    { id: 'r1', name: 'Administrador Staging', userType: 'admin', companyId: 'c1', permissions: [] },
    { id: 'r2', name: 'Administrator', userType: 'seller', companyId: 'c1', permissions: [] },
    { id: 'rDev', name: 'Administrator', userType: 'developer', companyId: 'c1', permissions: ['ceo_center'] },
    { id: 'rOther', name: 'Administrador', userType: 'admin', companyId: 'c2', permissions: [] },
  ];
  assert.equal(isTenantAdministrator(resolveTenantRole({ id: 'u1', roleId: 'r1', storeId: 's1', companyId: 'c1' }, roles, stores)), true);
  assert.equal(isTenantAdministrator(resolveTenantRole({ id: 'u2', roleId: 'r2', storeId: 's1', companyId: 'c1' }, roles, stores)), false);
  assert.equal(isTenantAdministrator(roles[2]), false);
  assert.equal(isUserTenantAdministrator({ id: 'u1', roleId: 'r1', storeId: 's1', companyId: 'c1', isDisabled: true }, roles, [], 'c1'), false);
  assert.equal(isUserTenantAdministrator({ id: 'uDev', roleId: 'rDev', storeId: 's1', companyId: 'c1' }, roles, [], 'c1'), false);
  assert.equal(isUserTenantAdministrator({ id: 'uCross', roleId: 'rOther', storeId: 's1', companyId: 'c1' }, roles, [], 'c1'), false);
  assert.equal(isUserTenantAdministrator({ id: 'uOk', roleId: 'r1', storeId: 's1', companyId: 'c1' }, roles, [], 'c1'), true);
});
