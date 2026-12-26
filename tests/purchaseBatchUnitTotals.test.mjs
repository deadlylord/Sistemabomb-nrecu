import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const source = await readFile(new URL('../components/PurchasesView.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  const { batchGrandTotal, batchTotalUnits, batchUnitsByStore } = useMemo(');
const end = source.indexOf('  const handleProcessBatch', start);
assert.ok(start >= 0 && end > start);
const getTotals = new Function('batchItems', 'activeStoreIds', 'useMemo', stripTypeScriptTypes(source.slice(start, end)) + '\nreturn { batchGrandTotal, batchTotalUnits, batchUnitsByStore };');
const calculate = (batch, stores) => getTotals(batch, stores, fn => fn());

const item = storeEntries => ({ storeEntries });
const entry = (quantity, cost = '10000') => ({ quantity, cost, price: '25000' });

test('suma unidades de todos los productos por cada local seleccionado y conserva el gran total', () => {
  const result = calculate([
    item({ divino: entry('5'), metro: entry('2'), porvenir: entry('10') }),
    item({ divino: entry('3', '20000'), metro: entry('4'), porvenir: entry('') }),
  ], ['divino', 'metro']);
  assert.deepEqual(result, { batchGrandTotal: 170000, batchTotalUnits: 14, batchUnitsByStore: { divino: 8, metro: 6 } });
});

test('refleja cambios de cantidades, exclusión de sedes, y muestra cero en una sede seleccionada sin entradas', () => {
  const batch = [item({ divino: entry('7'), metro: entry('2') }), item({ divino: entry(''), metro: entry('0') })];
  assert.deepEqual(calculate(batch, ['divino', 'metro', 'porvenir']).batchUnitsByStore, { divino: 7, metro: 2, porvenir: 0 });
  batch[0].storeEntries.divino.quantity = '9';
  assert.deepEqual(calculate(batch, ['divino', 'porvenir']).batchUnitsByStore, { divino: 9, porvenir: 0 });
  assert.deepEqual(calculate([], ['divino', 'metro']), { batchGrandTotal: 0, batchTotalUnits: 0, batchUnitsByStore: { divino: 0, metro: 0 } });
});
