import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveFirebaseConfig } from '../services/firebaseConfig.ts';
import { APP_VERSION } from '../services/appVersion.ts';

const stagingBaseEnv = {
  VITE_APP_ENV: 'staging',
  VITE_USE_FIREBASE_EMULATORS: 'false',
  VITE_FIREBASE_API_KEY: 'staging-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'vestika-staging.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'vestika-staging',
  VITE_FIREBASE_STORAGE_BUCKET: 'vestika-staging.firebasestorage.app',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
  VITE_FIREBASE_APP_ID: '1:123456:web:staging',
};

test('firebaseConfig enforces strict staging vs production isolation', () => {
  const staging = resolveFirebaseConfig(stagingBaseEnv);
  assert.equal(staging.appEnv, 'staging');
  assert.equal(staging.firebaseConfig.projectId, 'vestika-staging');

  // Staging must never inherit production defaults when vars are missing.
  assert.throws(
    () => resolveFirebaseConfig({ VITE_APP_ENV: 'staging' }),
    /incomplete for staging/i,
  );

  // Staging must reject production projectId unless emulators are enabled.
  assert.throws(
    () => resolveFirebaseConfig({ ...stagingBaseEnv, VITE_FIREBASE_PROJECT_ID: 'factura2-6e811' }),
    /cannot use production Firebase/i,
  );

  // Production must reject emulators and non-production projectId.
  assert.throws(
    () => resolveFirebaseConfig({ VITE_APP_ENV: 'production', VITE_USE_FIREBASE_EMULATORS: 'true' }),
    /without emulators/i,
  );
  assert.throws(
    () => resolveFirebaseConfig({ VITE_APP_ENV: 'production', VITE_FIREBASE_PROJECT_ID: 'vestika-staging' }),
    /production must use its production Firebase project/i,
  );
});

test('version parity holds across package.json, appVersion.ts, constants.ts and sw.js', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const constantsSource = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
  const swSource = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

  assert.equal(APP_VERSION, pkg.version, 'services/appVersion.ts must match package.json version');

  const currentMatch = constantsSource.match(/\{\s*version:\s*'([^']+)'[^}]*isCurrent:\s*true/);
  assert.ok(currentMatch, 'constants.ts must declare an APP_VERSIONS entry with isCurrent: true');
  assert.equal(currentMatch[1], pkg.version, 'constants.ts isCurrent entry must match package.json version');

  const cacheMatch = swSource.match(/const\s+CACHE_NAME\s*=\s*'([^']+)'/);
  assert.ok(cacheMatch, 'public/sw.js must declare CACHE_NAME');
  assert.ok(
    cacheMatch[1].includes(`v${pkg.version}`),
    `public/sw.js CACHE_NAME (${cacheMatch[1]}) must include v${pkg.version}`,
  );
});
