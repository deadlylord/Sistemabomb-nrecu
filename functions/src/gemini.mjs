import { createHash } from 'node:crypto';
import { IdentityError, nextAttempt } from './identity.mjs';
import { verifiedActor } from './stagingUsers.mjs';

export const ALLOWED_GEMINI_ACTIONS = [
  'generateDescription',
  'analyzeSalesData',
  'generateStrategicReport',
  'getAccountingChatResponse',
  'getCeoCenterChatResponse',
  'generateProactiveCeoInsights',
];

const ACTION_REQUIRED_VIEWS = {
  generateDescription: ['pos', 'inventory', 'purchases'],
  analyzeSalesData: ['dashboard', 'ceo_center'],
  generateStrategicReport: ['dashboard', 'ceo_center'],
  getAccountingChatResponse: ['accounting'],
  getCeoCenterChatResponse: ['ceo_center'],
  generateProactiveCeoInsights: ['ceo_center'],
};

const MAX_DATA_BYTES = 250_000;
const MAX_TEXT_LENGTH = 4_000;
const MAX_HISTORY_ITEMS = 20;
const RATE_LIMIT_PER_WINDOW = 40;
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const fail = (code, message) => {
  throw new IdentityError(code, message);
};

function sanitizeHistory(history) {
  if (history === undefined || history === null) return [];
  if (!Array.isArray(history)) fail('invalid-argument', 'Historial de conversación inválido.');
  return history
    .slice(-MAX_HISTORY_ITEMS)
    .map(entry => {
      const role = entry?.role === 'model' ? 'model' : entry?.role === 'user' ? 'user' : null;
      if (!role || !Array.isArray(entry?.parts)) return null;
      const parts = entry.parts
        .map(part => (typeof part?.text === 'string' ? { text: part.text.slice(0, MAX_TEXT_LENGTH) } : null))
        .filter(Boolean);
      return parts.length ? { role, parts } : null;
    })
    .filter(Boolean);
}

function serializeBusinessData(data, label) {
  if (data === undefined || data === null) fail('invalid-argument', `${label} no puede estar vacío.`);
  let serialized;
  try {
    serialized = JSON.stringify(data, null, 2);
  } catch {
    fail('invalid-argument', `${label} contiene datos no serializables.`);
  }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > MAX_DATA_BYTES) {
    fail('invalid-argument', `${label} excede el tamaño máximo permitido para análisis.`);
  }
  return serialized;
}

function buildGeminiPayload(action, input, companyName) {
  const brand = companyName || 'la empresa';

  if (action === 'generateDescription') {
    const productName = typeof input.productName === 'string' ? input.productName.trim() : '';
    if (!productName || productName.length > 200) {
      fail('invalid-argument', 'El nombre del producto es obligatorio.');
    }
    return {
      contents: [{
        role: 'user',
        parts: [{
          text: `Genera una descripción de producto corta y atractiva para un sistema de punto de venta. El producto es: "${productName}". La descripción debe ser de una sola oración, máximo 20 palabras.`,
        }],
      }],
      stripOuterQuotes: true,
    };
  }

  if (action === 'analyzeSalesData') {
    const userQuery = typeof input.userQuery === 'string' ? input.userQuery.trim() : '';
    if (!userQuery || userQuery.length > MAX_TEXT_LENGTH) {
      fail('invalid-argument', 'La consulta de análisis es obligatoria.');
    }
    const serialized = serializeBusinessData(input.salesData, 'Datos de ventas');
    return {
      contents: [{
        role: 'user',
        parts: [{
          text: `
**PERSONA:** Actúa como un Senior Business Consultant especializado en Retail de Moda y Estrategia de Operaciones con 20 años de experiencia en el sector.

**CONTEXTO:** Estás analizando los datos de "${brand}". Tu objetivo es maximizar la rentabilidad analizando:
1. **Optimización de Inventario:** Usa conceptos de modelo OTB (Open-to-Buy), análisis ABC (A-Top ventas, B-Media rotación, C-Lenta rotación) y control de stock muerto (deadstock).
2. **Estrategia de Ventas:** Sugiere tácticas de up-selling, cross-selling y fidelización basadas en el ciclo de vida del producto.
3. **Administración Financiera:** Evalúa KPIs como Sell-through rate y margen de contribución.

**DATOS ACTUALES DEL NEGOCIO (JSON):**
${serialized}

**CONSULTA DEL CLIENTE:**
"${userQuery}"

**INSTRUCCIONES CRÍTICAS DE RESPUESTA:**
1. **Contextualización:** Si la consulta es vaga o faltan datos clave para ser preciso, haz una pregunta específica al inicio para profundizar.
2. **Impacto de Negocio:** Siempre que sugieras una acción, explica su impacto esperado en el **flujo de caja (Cash Flow)** o en el **posicionamiento de marca**.
3. **Formato:** Usa Markdown claro. Títulos ##, subtítulos ###, negritas ** para cifras y conceptos clave.
4. **Modernidad:** Integra conceptos de omnicanalidad y social commerce si son relevantes.
5. **Tono:** Profesional, analítico, directo y altamente estratégico.

Responde en español, enfocándote en rentabilidad neta.
`.trim(),
        }],
      }],
    };
  }

  if (action === 'generateStrategicReport') {
    const serialized = serializeBusinessData(input.data, 'Datos del reporte');
    return {
      contents: [{
        role: 'user',
        parts: [{
          text: `
**PERSONA:** Actúa como un Senior Business Consultant y Estratega de Retail de Moda. Tu especialidad es transformar datos crudos en estrategias accionables que aumenten el margen neto y la fidelización.

**OBJETIVO:** Generar un "Reporte Estratégico de Alto Impacto" para "${brand}" basado en los datos proporcionados.

**DATOS DEL NEGOCIO:**
${serialized}

**ESTRUCTURA DEL REPORTE (MANDATORIA):**
1. **Resumen Ejecutivo:** Visión general sobre la salud del negocio en este periodo.
2. **Análisis de Ventas y Rentabilidad:** Identifica qué está impulsando resultados y qué está drenando recursos.
3. **Diagnóstico de Inventario:** Análisis de rotación. Qué liquidar y qué reponer con urgencia.
4. **Comportamiento del Cliente:** Análisis de retención y riesgo de fuga.
5. **Plan de Acción:** 3-5 estrategias concretas, numeradas, con pasos específicos a seguir.
6. **Proyección y Recomendación:** Hacia dónde va el negocio si mantiene la tendencia actual.

**INSTRUCCIONES DE ESTILO:**
- Usa Markdown editorial limpio (##, ###, **negritas** para cifras clave).
- Tono profesional, basado en datos reales. Conciso y accionable.

Responde en español.
`.trim(),
        }],
      }],
    };
  }

  if (action === 'getAccountingChatResponse') {
    const userMessage = typeof input.userMessage === 'string' ? input.userMessage.trim() : '';
    if (!userMessage || userMessage.length > MAX_TEXT_LENGTH) {
      fail('invalid-argument', 'El mensaje contable es obligatorio.');
    }
    const serialized = serializeBusinessData(input.accountingData, 'Datos contables');
    const history = sanitizeHistory(input.history);
    return {
      systemInstruction: {
        parts: [{
          text: `
Eres el Director Financiero (CFO) y Contador Jefe de "${brand}". Tu misión es transformar datos operativos en reportes contables estratégicos.

**DATOS FINANCIEROS Y OPERATIVOS:**
${serialized}

**CAPACIDADES DE REPORTE:**
1. **Estado de Resultados (PyG):** Ingresos totales, Costo de Ventas (COGS), Utilidad Bruta, Gastos Operativos (Nómina + Gastos), Utilidad Neta y Margen.
2. **Balance General (Simplificado):** Activos (Caja estimada + Valor de Inventario en costo) vs **Pasivos (Créditos y préstamos activos)**, Patrimonio Neto (Activos - Pasivos).
3. **Flujo de Caja (Cash Flow):** Entradas (Recaudos por ventas y abonos) vs Salidas (Pagos de compras del mes, gastos, nómina y cuotas de préstamos).

**TU FORMA DE TRABAJAR:**
1. Saludo corporativo breve.
2. Si piden un reporte (PyG, Balance, Flujo), estructúralo con listas o tablas claras, detallando deuda activa si corresponde.
3. Analiza el nivel de endeudamiento y apalancamiento frente a la utilidad neta y flujo de caja.
4. Analiza la salud del inventario frente a las ventas mensuales.
5. Identifica fugas de capital si gastos o compras superan ingresos.
6. Mantén el contexto de la conversación.

Usa Markdown (## para títulos, ### para secciones, ** para valores monetarios).
Responde siempre en español.
`.trim(),
        }],
      },
      contents: [...history, { role: 'user', parts: [{ text: userMessage }] }],
    };
  }

  if (action === 'getCeoCenterChatResponse') {
    const userMessage = typeof input.userMessage === 'string' ? input.userMessage.trim() : '';
    if (!userMessage || userMessage.length > MAX_TEXT_LENGTH) {
      fail('invalid-argument', 'El mensaje para el consultor CEO es obligatorio.');
    }
    const serialized = serializeBusinessData(input.ceoData, 'Datos del centro CEO');
    const history = sanitizeHistory(input.history);
    return {
      systemInstruction: {
        parts: [{
          text: `
Eres "Consultor IA", el Asistente Ejecutivo de Estrategia y Operaciones de "${brand}".

**DATOS INTEGRALES DEL NEGOCIO:**
${serialized}

**TU FILOSOFÍA Y FUNCIÓN:**
1. Eres el consultor estratégico del equipo directivo. Das sugerencias claras para tomar decisiones.
2. Analizas la energía del día registrada por el equipo, preguntas frecuentes de clientes, productos estrella, lentos, alertas y decisiones previas.
3. Respondes basándote exclusivamente en los datos reales proporcionados de ventas, inventarios, cobros y notas.
4. Tu tono es profesional, directo, analítico y orientado a resultados.

Usa Markdown (## para títulos, ### para secciones, ** para valores monetarios).
Responde siempre en español.
`.trim(),
        }],
      },
      contents: [...history, { role: 'user', parts: [{ text: userMessage }] }],
    };
  }

  if (action === 'generateProactiveCeoInsights') {
    const serialized = serializeBusinessData(input.ceoData, 'Datos del centro CEO');
    return {
      contents: [{
        role: 'user',
        parts: [{
          text: `
Actúa como "Consultor IA", el Asistente Ejecutivo de Estrategia y Operaciones de "${brand}".
Analiza los siguientes datos actuales de la empresa:
${serialized}

Genera un mensaje proactivo diario de alto impacto. Debe contener:
1. **Un saludo motivador y directo.**
2. **Un insight clave sobre los datos actuales.**
3. **Una recomendación táctica concreta para hoy.**

La respuesta debe ser concisa, estructurada en Markdown (máximo 120 palabras).
Responde en español.
`.trim(),
        }],
      }],
    };
  }

  fail('invalid-argument', 'Acción de IA no soportada.');
}

function extractResponseText(payload) {
  const candidates = payload?.candidates;
  if (!Array.isArray(candidates) || !candidates.length) return '';
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
}

export async function geminiOperation(db, auth, input, deps = {}) {
  if (!input || typeof input !== 'object' || !ALLOWED_GEMINI_ACTIONS.includes(input.action)) {
    fail('invalid-argument', 'Acción de IA inválida.');
  }

  const read = deps.read || (async (collection, id) => {
    const snap = await db.collection(collection).doc(id).get();
    return snap.exists ? snap.data() : null;
  });

  if (!auth?.token) {
    fail('unauthenticated', 'Debes iniciar sesión para usar el asistente de IA.');
  }
  const actor = await verifiedActor(auth, read);
  const requiredViews = ACTION_REQUIRED_VIEWS[input.action];
  const allowedViews = actor.company.allowedViews;
  const companyAllows = view => !allowedViews?.length || allowedViews.includes(view);
  const rolePermissions = Array.isArray(actor.role.permissions) ? actor.role.permissions : [];
  const hasPermission = requiredViews.some(view => rolePermissions.includes(view) && companyAllows(view));

  if (!hasPermission) {
    fail('permission-denied', 'Tu rol o empresa no tiene permiso para usar esta función de IA.');
  }

  const apiKey = deps.apiKey ?? process.env.GEMINI_API_KEY ?? '';
  if (!apiKey || !String(apiKey).trim()) {
    fail('failed-precondition', 'El asistente de IA aún no está configurado en el servidor.');
  }

  const model = deps.model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const built = buildGeminiPayload(input.action, input, actor.company.name);

  const consumeQuota = deps.consumeQuota || (async companyId => {
    const key = createHash('sha256').update(`gemini:company:${companyId}`).digest('hex');
    const ref = db.collection('aiRateLimits').doc(key);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const next = nextAttempt(snap.exists ? snap.data() : null, Date.now(), RATE_LIMIT_PER_WINDOW);
      tx.set(ref, {
        ...next,
        companyId,
        expiresAt: new Date(next.windowStart + 600000).toISOString(),
        updatedAt: new Date().toISOString(),
      });
    });
  });

  await consumeQuota(actor.seller.companyId);

  const requestBody = {
    contents: built.contents,
    ...(built.systemInstruction ? { systemInstruction: built.systemInstruction } : {}),
  };

  const fetchImpl = deps.fetch || globalThis.fetch;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': String(apiKey).trim(),
      },
      body: JSON.stringify(requestBody),
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(45_000) : undefined,
    });
  } catch {
    fail('unavailable', 'No se pudo conectar con el servicio de IA. Intenta nuevamente.');
  }

  if (!response?.ok) {
    if (response?.status === 429) {
      fail('resource-exhausted', 'El servicio de IA alcanzó su límite temporal. Intenta en unos minutos.');
    }
    fail('internal', 'El servicio de IA devolvió un error al procesar la solicitud.');
  }

  const json = await response.json();
  let text = extractResponseText(json);
  if (!text) {
    fail('internal', 'El servicio de IA devolvió una respuesta vacía.');
  }
  if (built.stripOuterQuotes) {
    text = text.replace(/^"|"$/g, '');
  }

  return { text };
}
