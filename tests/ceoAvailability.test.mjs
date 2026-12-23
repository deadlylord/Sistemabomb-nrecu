import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

test('CEO comparte la escucha, distingue caché, confirmación vacía y error, y cancela al salir', async () => {
  const src = await readFile(new URL('../services/storeSubscriptions.ts', import.meta.url), 'utf8');
  const body = stripTypeScriptTypes(src.replace(/^import .*$/gm, '').replace(/^export /gm, ''));
  let count = 0, closed = 0, next, fail;
  const listen = (target, options, callback, error) => {
    count++;
    assert.equal(options.includeMetadataChanges, true);
    next = callback;
    fail = error;
    return () => closed++;
  };
  const subscribe = new Function('db','collection','where','query','onSnapshot','console',body + '\nreturn subscribeStoreRows')(
    {}, () => {}, () => {}, () => {}, listen, { error() {} });
  const states = [], rows = [];
  const stop = subscribe('sales','metro','admin:empresa', items => rows.push(items), s => states.push(s));
  const snapshot = fromCache => ({ metadata: { fromCache }, docs: [], docChanges: () => [] });
  next(snapshot(true));
  const shared = [];
  const stop2 = subscribe('sales','metro','admin:empresa', () => {}, s => shared.push(s));
  next(snapshot(false));
  assert.equal(count, 1);
  assert.deepEqual(rows, [[]]);
  assert.deepEqual(states, ['loading','ready']);
  stop2();
  assert.equal(closed, 0);
  next(snapshot(true));
  fail(new Error('offline'));
  assert.deepEqual(states, ['loading','ready','loading','error']);
  assert.deepEqual(shared, ['loading','ready']);
  stop();
  assert.equal(closed, 1);
  next(snapshot(false));
  assert.equal(states.at(-1), 'error');
});

test('CEO carga inventario al activarse y mantiene la clave al cambiar filtros y sede de análisis', async () => {
  const src = await readFile(new URL('../components/App.tsx', import.meta.url), 'utf8');
  const key = src.split('const inventoryStoreKey =')[1].split(';')[0];
  const getKey = new Function('liveCeo','isAdmin','ceoSelectedStoreId','productPerfFilter',
    "const scopedStoreLoadingEnabled=true,isGlobalMode=false,isReportsModalOpen=false,currentView='ceo',View={PURCHASES:'purchases'},needsInventory=false,visibleStoreIds=new Set(['metro','divino']);return "+key);
  assert.equal(getKey(false,true), '[]');
  assert.equal(getKey(true,false), '[]');
  assert.equal(getKey(true,true,'metro','all'), '["divino","metro"]');
  assert.equal(getKey(true,true,'all','negative'), getKey(true,true,'metro','all'));
});

test('CEO interrumpe la carga sin permiso o al cambiar de empresa', async () => {
  const src = await readFile(new URL('../components/App.tsx', import.meta.url), 'utf8');
  const expression = src.split('const liveCeo =')[1].split(';')[0];
  const active = new Function('canAccessCurrentView', 'ceoActivationScope',
    "const isAppReady=true,isAuthReady=true,currentUser={id:'admin'},currentView='ceo',View={CEO_CENTER:'ceo'},isCeoCenterActivated=true,dataScope='admin:empresa';return " + expression);
  assert.equal(active(true, 'admin:empresa'), true);
  assert.equal(active(false, 'admin:empresa'), false);
  assert.equal(active(true, 'admin:otra'), false);
});
