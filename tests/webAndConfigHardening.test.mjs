import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveFirebaseConfig } from '../services/firebaseConfig.ts';

const baseStagingEnv = {
  VITE_APP_ENV: 'staging',
  VITE_USE_FIREBASE_EMULATORS: 'false',
  VITE_FIREBASE_API_KEY: 'staging-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'vestika-staging.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'vestika-staging',
  VITE_FIREBASE_STORAGE_BUCKET: 'vestika-staging.firebasestorage.app',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
  VITE_FIREBASE_APP_ID: '1:123456:web:abcdef',
};

test('resolveFirebaseConfig blocks production storageBucket, authDomain, or databaseURL in staging', () => {
  assert.doesNotThrow(() => resolveFirebaseConfig(baseStagingEnv));

  assert.throws(
    () => resolveFirebaseConfig({ ...baseStagingEnv, VITE_FIREBASE_STORAGE_BUCKET: 'factura2-6e811.firebasestorage.app' }),
    /Safety guard: staging cannot use production Firebase/,
  );

  assert.throws(
    () => resolveFirebaseConfig({ ...baseStagingEnv, VITE_FIREBASE_AUTH_DOMAIN: 'factura2-6e811.firebaseapp.com' }),
    /Safety guard: staging cannot use production Firebase/,
  );

  assert.throws(
    () => resolveFirebaseConfig({ ...baseStagingEnv, VITE_FIREBASE_DATABASE_URL: 'https://factura2-6e811-default-rtdb.firebaseio.com' }),
    /Safety guard: staging cannot use production Firebase/,
  );
});

test('netlify.toml sets required HTTP security headers while preserving camera access for barcode scanning', async () => {
  const toml = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.ok(toml.includes('X-Frame-Options = "DENY"'));
  assert.ok(toml.includes('X-Content-Type-Options = "nosniff"'));
  assert.ok(toml.includes('Referrer-Policy = "strict-origin-when-cross-origin"'));
  assert.ok(toml.includes('Permissions-Policy = "camera=(self), microphone=(), geolocation=()"'));
  assert.ok(toml.includes('Strict-Transport-Security ='));
  assert.ok(toml.includes('Content-Security-Policy ='));
  assert.ok(toml.includes("frame-ancestors 'none'"));
  assert.ok(toml.includes("object-src 'none'"));
  assert.equal(toml.includes('cdn.jsdelivr.net'), false);
});

test('index.html removes obsolete importmap and stale sw.js version query string', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(html.includes('type="importmap"'), false);
  assert.equal(html.includes('esm.sh'), false);
  assert.equal(html.includes('aistudiocdn.com'), false);
  assert.equal(html.includes('sw.js?v='), false);
  assert.ok(html.includes("new URL('/sw.js', window.location.origin)"));
});

test('verifiedAuth fails closed on auth import error and App clears activeCompanyId on logout', async () => {
  const verifiedAuth = await readFile(new URL('../services/verifiedAuth.ts', import.meta.url), 'utf8');
  const appSource = await readFile(new URL('../components/App.tsx', import.meta.url), 'utf8');
  const firebaseSource = await readFile(new URL('../firebase.ts', import.meta.url), 'utf8');

  assert.ok(verifiedAuth.includes('.catch(invalidateOnce)'));
  assert.match(appSource, /const handleLogout = [\s\S]*localStorage\.removeItem\('currentStoreId'\);[\s\S]*localStorage\.removeItem\('activeCompanyId'\);/);
  assert.ok(appSource.includes("uploadImageAndGetURL(imageFile, 'medium', operationalCompanyId)"));
  // Multi-tenant cache safety: verified identity must retain memoryLocalCache to avoid cross-company IndexedDB leakage
  assert.ok(firebaseSource.includes('memoryLocalCache()'));
});

test('DeveloperCenterView removes admin123 default and respects verifiedIdentityEnabled for passwords', async () => {
  const devCenter = await readFile(new URL('../components/DeveloperCenterView.tsx', import.meta.url), 'utf8');
  assert.equal(devCenter.includes('admin123'), false, 'weak admin123 default/placeholder must be removed');
  assert.ok(devCenter.includes('verifiedIdentityEnabled'));
  assert.ok(devCenter.includes('Protegida (hash)'));
});

test('staging storage rules isolate companies, whitelist raster images, deny client deletes, and are wired in firebase.staging.json', async () => {
  const rules = await readFile(new URL('../security/storage.staging.rules', import.meta.url), 'utf8');
  const storageService = await readFile(new URL('../services/storageService.ts', import.meta.url), 'utf8');
  const firebaseStaging = JSON.parse(await readFile(new URL('../firebase.staging.json', import.meta.url), 'utf8'));

  assert.ok(rules.includes('match /companies/{companyId}/{allPaths=**}'));
  assert.ok(rules.includes("request.auth.token.companyId == companyId"));
  assert.ok(rules.includes("['image/jpeg', 'image/png', 'image/webp']"));
  assert.ok(rules.includes('allow delete: if false;'));
  assert.equal(rules.includes('image/svg+xml'), false);
  assert.ok(rules.includes('match /product_images/{fileName}'));
  assert.ok(rules.includes('allow write: if false;'));
  assert.equal(firebaseStaging.storage?.rules, 'security/storage.staging.rules');
  assert.ok(storageService.includes("imageFile.type === 'image/svg+xml'"));
  assert.ok(storageService.includes('companies/${safeCompany}/product_images/'));
});

test('product image create, replace, and delete flows never call deleteObject and remain compatible with staging Storage rules', async () => {
  const editImageModal = await readFile(new URL('../components/EditProductImageModal.tsx', import.meta.url), 'utf8');
  const editProductModal = await readFile(new URL('../components/EditProductModal.tsx', import.meta.url), 'utf8');
  const addProductForm = await readFile(new URL('../components/AddProductForm.tsx', import.meta.url), 'utf8');
  const storageService = await readFile(new URL('../services/storageService.ts', import.meta.url), 'utf8');

  for (const [name, src] of [
    ['EditProductImageModal.tsx', editImageModal],
    ['EditProductModal.tsx', editProductModal],
    ['AddProductForm.tsx', addProductForm],
    ['storageService.ts', storageService],
  ]) {
    assert.equal(src.includes('deleteObject'), false, `${name} must not depend on client Storage deleteObject`);
  }
  // Deleting an image clears imageUrl in Firestore without deleting Storage objects
  assert.ok(editImageModal.includes("imageUrl: ''"));
  // Replacing/creating always writes a new timestamped JPEG object
  assert.ok(storageService.includes('Date.now()'));
  assert.ok(storageService.includes("contentType: blob.type || 'image/jpeg'"));
});
