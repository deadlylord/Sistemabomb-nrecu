import { getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { IdentityError } from './identity.mjs';
import { geminiOperation } from './gemini.mjs';

const geminiApiKey = defineSecret('GEMINI_API_KEY');

// Staging-only AI proxy. Keeps GEMINI_API_KEY strictly on the server and enforces
// verified identity, tenant module permissions, and per-company rate limits.
export const vestikaStagingGemini = onCall(
  {
    region: 'us-central1',
    enforceAppCheck: false,
    maxInstances: 3,
    memory: '256MiB',
    timeoutSeconds: 60,
    secrets: [geminiApiKey],
  },
  async request => {
    if ((getApp().options.projectId || process.env.GCLOUD_PROJECT) !== 'vestika-staging') {
      throw new HttpsError('failed-precondition', 'Asistente IA disponible únicamente en staging.');
    }
    try {
      return await geminiOperation(getFirestore(), request.auth, request.data, {
        apiKey: geminiApiKey.value() || process.env.GEMINI_API_KEY,
      });
    } catch (error) {
      if (error instanceof IdentityError) throw new HttpsError(error.code, error.message);
      console.error('staging-gemini-operation-failed', { code: String(error?.code || 'internal') });
      throw new HttpsError('internal', 'No se pudo completar la consulta de IA.');
    }
  },
);
