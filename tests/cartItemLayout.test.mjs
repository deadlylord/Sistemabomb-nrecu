import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('El nombre del producto puede ocupar dos líneas sin desplazar los controles del carrito', async () => {
  const source = await readFile(new URL('../components/CartPanel.tsx', import.meta.url), 'utf8');
  const item = source.split('cartItems.map(item => (')[1].split('id="cart-total-display"')[0];
  assert.match(item, /className="min-w-0 flex-1 mr-2"/);
  assert.match(item, /title=\{item.name\} className="[^"]*line-clamp-2 break-words[^"]*"\>\{item.name\}/);
  assert.match(item, /className="flex shrink-0 items-center space-x-1.5"/);
  assert.match(item, /onRemoveFromCart\(item.id\).*className="ml-2 shrink-0 /);
  assert.match(item, /onUpdateQuantity\(item.id, item.quantity - 1\)/);
  assert.match(item, /onUpdateQuantity\(item.id, item.quantity \+ 1\)/);
  assert.match(item, /className="w-24 max-w-full /);
  assert.match(item, /className="flex flex-wrap items-baseline gap-x-2"/);
});
