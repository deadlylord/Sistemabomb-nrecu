import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const source = await readFile(new URL('../components/PurchasesView.tsx', import.meta.url), 'utf8');
const constants = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
const searchStart = source.indexOf('  const suggestedProducts = useMemo(');
const searchEnd = source.indexOf('  const handleProductSearchChange', searchStart);
const normalizationStart = constants.indexOf('export const normalizeText =');
const normalizationEnd = constants.indexOf('export const generateUniqueSku', normalizationStart);
assert.ok(searchStart >= 0 && searchEnd > searchStart);
assert.ok(normalizationStart >= 0 && normalizationEnd > normalizationStart);
const normalization = constants.slice(normalizationStart, normalizationEnd).replace('export const', 'const');
const search = new Function('productSearch', 'searchSource', 'useMemo',
  stripTypeScriptTypes(normalization + source.slice(searchStart, searchEnd)) + '\nreturn suggestedProducts;');

const products = [
  { id: '1', name: 'Blusa satinada', sku: 'BLU123', supplier: 'Moreníta' },
  { id: '2', name: 'Falda plisada', sku: 'FAL123', supplier: 'Moreníta' },
  { id: '3', name: 'Camisa básica', sku: 'CAM123' },
  { id: '4', name: 'Blusa satinada', sku: 'BLU456', supplier: 'Moreníta' },
  { id: '5', name: 'Pantalón', sku: 'PAN123', supplier: 'Otra marca' },
];
const find = (query, source = products) => search(query, source, fn => fn()).map(p => p.id);

test('Compras encuentra marcas completas o parciales sin distinguir tildes ni mayúsculas', () => {
  assert.deepEqual(find('MORENITA'), ['1', '2']);
  assert.deepEqual(find('rení'), ['1', '2']);
  assert.deepEqual(find('otra marca'), ['5']);
});
test('Compras conserva búsqueda por nombre y SKU, incluidos productos sin proveedor', () => {
  assert.deepEqual(find('blusa'), ['1']);
  assert.deepEqual(find('basica'), ['3']);
  assert.deepEqual(find('cam123'), ['3']);
  assert.deepEqual(find('no existe'), []);
  assert.deepEqual(find(''), []);
});
test('Compras conserva deduplicación por nombre y límite de 15 sugerencias', () => {
  const fixtures = Array.from({ length: 20 }, (_, i) => ({ id: String(i), name: 'Prenda ' + i, sku: 'SKU' + i, supplier: 'Marca' }));
  assert.equal(find('marca', fixtures).length, 15);
  assert.deepEqual(find('morenita'), ['1', '2']);
});
