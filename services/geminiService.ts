import { auth } from '../firebase';

export type GeminiChatMessage = {
  role: 'user' | 'model';
  parts: { text: string }[];
};

const appEnv = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_APP_ENV || 'staging';

export function geminiServiceTarget(projectId: string | undefined) {
  const production = appEnv === 'production';
  if (production ? projectId !== 'factura2-6e811' : appEnv !== 'staging' || projectId !== 'vestika-staging') {
    throw new Error('El servicio de IA no corresponde a este entorno.');
  }
  return production
    ? { region: 'us-central1', callable: 'productionPosGemini' }
    : { region: 'us-central1', callable: 'vestikaStagingGemini' };
}

async function callGeminiBackend(payload: Record<string, unknown>): Promise<string> {
  const target = geminiServiceTarget(auth.app.options.projectId);
  const sdk = await import('firebase/functions');
  const callable = sdk.httpsCallable<Record<string, unknown>, { text?: string }>(
    sdk.getFunctions(auth.app, target.region),
    target.callable,
    { timeout: 60000 },
  );
  const response = await callable(payload);
  const text = response?.data?.text;
  if (!text || !text.trim()) {
    throw new Error('El servicio de IA devolvió una respuesta vacía.');
  }
  return text.trim();
}

export const generateDescription = async (productName: string): Promise<string> => {
  if (!productName.trim()) {
    throw new Error('Product name cannot be empty.');
  }
  try {
    const text = await callGeminiBackend({ action: 'generateDescription', productName: productName.trim() });
    return text.replace(/^"|"$/g, '');
  } catch (error) {
    console.error('Error calling Gemini backend for description:', error);
    throw error instanceof Error ? error : new Error('No se pudo generar la descripción con IA.');
  }
};

export const analyzeSalesData = async (salesData: any, userQuery: string): Promise<string> => {
  if (!salesData || !userQuery) {
    throw new Error('Sales data and user query cannot be empty.');
  }
  try {
    return await callGeminiBackend({ action: 'analyzeSalesData', salesData, userQuery });
  } catch (error) {
    console.error('Error calling Gemini backend for sales analysis:', error);
    throw error instanceof Error ? error : new Error('No se pudo generar el análisis de ventas con IA.');
  }
};

export const generateStrategicReport = async (data: any): Promise<string> => {
  if (!data) {
    throw new Error('Data for report cannot be empty.');
  }
  try {
    return await callGeminiBackend({ action: 'generateStrategicReport', data });
  } catch (error) {
    console.error('Error calling Gemini backend for strategic report:', error);
    throw error instanceof Error ? error : new Error('No se pudo generar el reporte estratégico con IA.');
  }
};

export const getAccountingChatResponse = async (
  accountingData: any,
  history: GeminiChatMessage[],
  userMessage: string,
): Promise<string> => {
  try {
    return await callGeminiBackend({
      action: 'getAccountingChatResponse',
      accountingData,
      history,
      userMessage,
    });
  } catch (error) {
    console.error('Gemini Accounting Chat Error:', error);
    throw error;
  }
};

export const getCeoCenterChatResponse = async (
  ceoData: any,
  history: GeminiChatMessage[],
  userMessage: string,
): Promise<string> => {
  try {
    return await callGeminiBackend({
      action: 'getCeoCenterChatResponse',
      ceoData,
      history,
      userMessage,
    });
  } catch (error) {
    console.error('Gemini CEO Chat Error:', error);
    throw error;
  }
};

export const generateProactiveCeoInsights = async (ceoData: any): Promise<string> => {
  try {
    return await callGeminiBackend({
      action: 'generateProactiveCeoInsights',
      ceoData,
    });
  } catch (error) {
    console.error('Gemini proactive insights error:', error);
    return 'No se pudieron calcular insights proactivos en este momento.';
  }
};
