import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('El encabezado del lote permanece en el mismo contenedor desplazable y conserva el orden de las sedes', async () => {
  const source = await readFile(new URL('../components/PurchasesView.tsx', import.meta.url), 'utf8');
  const batch = source.split('VISTA DEL LOTE ACTUAL')[1].split('HISTORIAL DE COMPRAS')[0];
  const table = batch.split('<table')[1].split('</table>')[0];
  assert.match(batch, /max-h-\[65dvh\] overflow-auto" role="region" aria-label="Productos del lote por local"/);
  assert.match(table, /<thead className="sticky top-0 z-20 bg-gray-100 dark:bg-gray-800/);
  assert.match(table.split('</thead>')[0], /activeStoreIds\.map\(sid =>/);
  assert.match(table.split('</thead>')[0], /\{store\?\.name\}/);
  assert.match(table.split('<tbody')[1], /activeStoreIds\.map\(\(sid, idx\) =>/);
  assert.match(table, /min-w-\[300px\]/);
  assert.match(batch.split('</table>')[1], /Total de unidades por local/);
  assert.match(batch.split('</table>')[1], /onClick=\{handleProcessBatch\}/);
});
