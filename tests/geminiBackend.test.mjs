import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { geminiOperation, ALLOWED_GEMINI_ACTIONS } from '../functions/src/gemini.mjs';
import { IdentityError, nextAttempt } from '../functions/src/identity.mjs';
import { identityUid } from '../functions/src/stagingUsers.mjs';

function makeActorFixture({
  permissions = ['pos', 'dashboard', 'accounting', 'ceo_center'],
  allowedViews = ['pos', 'dashboard', 'accounting', 'ceo_center'],
  companyName = 'Moda Caribe SAS',
} = {}) {
  const docs = {
    'sellers/s1': {
      id: 's1',
      name: 'Ana',
      username: 'ana',
      companyId: 'comp_caribe',
      storeId: 'store_1',
      roleId: 'role_1',
      authVersion: 2,
      isDisabled: false,
    },
    'companies/comp_caribe': {
      id: 'comp_caribe',
      name: companyName,
      status: 'active',
      allowedViews,
    },
    'roles/role_1': {
      id: 'role_1',
      name: 'Admin',
      userType: 'admin',
      companyId: 'comp_caribe',
      permissions,
    },
    'stores/store_1': {
      id: 'store_1',
      companyId: 'comp_caribe',
      name: 'Sede Norte',
    },
  };
  const auth = {
    uid: identityUid('s1'),
    token: {
      identityVersion: 1,
      sellerId: 's1',
      companyId: 'comp_caribe',
      storeId: 'store_1',
      roleId: 'role_1',
      authVersion: 2,
    },
  };
  const read = async (collection, id) => docs[`${collection}/${id}`] ?? null;
  return { auth, read };
}

test('geminiOperation rejects unauthenticated callers and unauthorized roles/companies', async () => {
  const { auth, read } = makeActorFixture({ permissions: ['pos'], allowedViews: ['pos', 'accounting'] });

  await assert.rejects(
    () => geminiOperation(null, null, { action: 'generateDescription', productName: 'Camisa' }, { read, consumeQuota: async () => {}, apiKey: 'srv-key' }),
    err => err instanceof IdentityError && err.code === 'unauthenticated',
  );

  await assert.rejects(
    () => geminiOperation(null, auth, { action: 'getAccountingChatResponse', accountingData: { sales: 10 }, history: [], userMessage: 'PyG' }, { read, consumeQuota: async () => {}, apiKey: 'srv-key' }),
    err => err instanceof IdentityError && err.code === 'permission-denied',
  );

  const disabledCompany = makeActorFixture({ permissions: ['ceo_center'], allowedViews: ['pos'] });
  await assert.rejects(
    () => geminiOperation(null, disabledCompany.auth, { action: 'generateProactiveCeoInsights', ceoData: { total: 1 } }, { read: disabledCompany.read, consumeQuota: async () => {}, apiKey: 'srv-key' }),
    err => err instanceof IdentityError && err.code === 'permission-denied',
  );
});

test('geminiOperation supports all 6 actions with dynamic tenant branding, header API key, and valid model', async () => {
  const { auth, read } = makeActorFixture({ companyName: 'Boutique Sierra' });
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '"Respuesta para Boutique Sierra"' }] } }],
      }),
    };
  };

  const payloads = {
    generateDescription: { action: 'generateDescription', productName: 'Chaqueta Denim' },
    analyzeSalesData: { action: 'analyzeSalesData', salesData: { total: 500000 }, userQuery: 'Qué rotó más?' },
    generateStrategicReport: { action: 'generateStrategicReport', data: { revenue: 1200000 } },
    getAccountingChatResponse: {
      action: 'getAccountingChatResponse',
      accountingData: { income: 900000 },
      history: [{ role: 'user', parts: [{ text: 'Hola' }] }],
      userMessage: 'Genera el PyG',
    },
    getCeoCenterChatResponse: {
      action: 'getCeoCenterChatResponse',
      ceoData: { stores: 2 },
      history: [],
      userMessage: 'Cómo va la operación?',
    },
    generateProactiveCeoInsights: { action: 'generateProactiveCeoInsights', ceoData: { stores: 2 } },
  };

  for (const action of ALLOWED_GEMINI_ACTIONS) {
    const res = await geminiOperation(null, auth, payloads[action], {
      read,
      consumeQuota: async () => {},
      apiKey: 'secret-server-only-key',
      fetch: fakeFetch,
    });
    assert.ok(res.text.length > 0, `${action} must return text`);
    if (action === 'generateDescription') {
      assert.equal(res.text, 'Respuesta para Boutique Sierra', 'outer quotes should be stripped for descriptions');
    }
  }

  assert.equal(calls.length, ALLOWED_GEMINI_ACTIONS.length);
  for (const call of calls) {
    assert.match(call.url, /models\/gemini-2\.5-flash:generateContent$/);
    assert.equal(call.url.includes('secret-server-only-key'), false, 'API key must never be placed in URL query string');
    assert.equal(call.headers['x-goog-api-key'], 'secret-server-only-key');
    const serialized = JSON.stringify(call.body);
    assert.equal(serialized.includes('Street/Bombón'), false, 'prompts must not hardcode Street/Bombón');
    assert.equal(serialized.includes('Street Legends'), false, 'prompts must not hardcode Street Legends');
  }
  const businessPrompts = calls.slice(1).map(c => JSON.stringify(c.body));
  for (const promptJson of businessPrompts) {
    assert.ok(promptJson.includes('Boutique Sierra'), 'business prompts must inject dynamic tenant company name');
  }
});

test('geminiOperation enforces per-company rate limit and fails cleanly when GEMINI_API_KEY is missing', async () => {
  const { auth, read } = makeActorFixture();

  await assert.rejects(
    () => geminiOperation(null, auth, { action: 'generateDescription', productName: 'Polo' }, { read, consumeQuota: async () => {}, apiKey: '' }),
    err => err instanceof IdentityError && err.code === 'failed-precondition',
  );

  let state = null;
  const consumeQuota = async () => {
    state = nextAttempt(state, 1_000_000, 1);
  };
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
  });

  await geminiOperation(null, auth, { action: 'generateDescription', productName: 'Polo' }, { read, consumeQuota, apiKey: 'srv-key', fetch: fakeFetch });
  await assert.rejects(
    () => geminiOperation(null, auth, { action: 'generateDescription', productName: 'Polo' }, { read, consumeQuota, apiKey: 'srv-key', fetch: fakeFetch }),
    err => err instanceof IdentityError && err.code === 'resource-exhausted',
  );
});

test('client code and Vite config no longer bundle @google/genai or inject Gemini API keys', async () => {
  const viteConfig = await readFile(new URL('../vite.config.ts', import.meta.url), 'utf8');
  const geminiClient = await readFile(new URL('../services/geminiService.ts', import.meta.url), 'utf8');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(viteConfig.includes('GEMINI_API_KEY'), false);
  assert.equal(viteConfig.includes('process.env.API_KEY'), false);
  assert.equal(geminiClient.includes('@google/genai'), false);
  assert.equal(geminiClient.includes('GEMINI_API_KEY'), false);
  assert.equal(geminiClient.includes('process.env.API_KEY'), false);
  assert.equal(geminiClient.includes('gemini-3.5-flash'), false);
  assert.equal(Boolean(pkg.dependencies?.['@google/genai']), false, '@google/genai should be removed from client dependencies');
});
