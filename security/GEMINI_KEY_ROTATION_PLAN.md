# Plan seguro de rotación de la clave anterior de Gemini (sin afectar producción)

**Objetivo:** Eliminar por completo el riesgo de la clave anterior de Gemini que estuvo expuesta en el bundle cliente, **sin interrumpir las funciones de IA de producción (`main` / `factura2-6e811`)** hasta que producción migre también al callable backend.

---

## Principio de seguridad obligatorio

> **NO revocar ni borrar todavía la clave anterior de Gemini.**  
> La rama `main` desplegada en producción (`factura2-6e811`) todavía utiliza la clave inyectada por Netlify en el navegador hasta que se implemente y despliegue `productionPosGemini` en una fase posterior autorizada.

---

## Etapa 1 — Aislamiento inmediato en Staging (`vestika-staging`, ejecutar ahora)

1. **Crear una clave nueva exclusiva para staging** en Google AI Studio / Google Cloud Console (proyecto o credencial separada de producción):
   - Nombre sugerido: `vestika-staging-gemini-server`.
   - **Restricciones de API:** restringir exclusivamente a **Generative Language API**.
   - **Restricciones de cuota:** configurar un límite diario/minuto moderado para entorno de pruebas.
   - **Nunca** copiar esta clave en código, Git, `.env` versionado, Netlify ni en el chat.
2. **Almacenar la clave nueva únicamente en Firebase Secret Manager de `vestika-staging`:**
   ```bash
   firebase functions:secrets:set GEMINI_API_KEY --project vestika-staging
   ```
3. **Desplegar `vestikaStagingGemini` en `vestika-staging`:**
   ```bash
   firebase deploy --config firebase.staging.json --project vestika-staging \
     --only functions:vestika-identity:vestikaStagingGemini
   ```
4. **Limpiar variables viejas en Netlify (solo contexto `staging` / `branch-deploy`):**
   - En Netlify UI → Site configuration → Environment variables, eliminar `API_KEY` y `GEMINI_API_KEY` del alcance de **staging / branch deploy** (manteniendo intacto el contexto **production** por ahora).
   - Confirmar en DevTools → Network en `https://staging--vestikapos.netlify.app` que las llamadas de IA pasan únicamente por `vestikaStagingGemini` y no aparece ninguna clave ni petición directa a `generativelanguage.googleapis.com`.

---

## Etapa 2 — Migración futura de Producción (`factura2-6e811`, cuando Carlos autorice promover a `main`)

1. Crear una **segunda clave nueva exclusiva para producción** (`vestika-production-gemini-server`), restringida únicamente a **Generative Language API** y con monitoreo de cuota/presupuesto en GCP.
2. Guardarla en Firebase Secret Manager de producción (`factura2-6e811`):
   ```bash
   firebase functions:secrets:set GEMINI_API_KEY --project factura2-6e811
   ```
3. Implementar y desplegar el callable `productionPosGemini` en `factura2-6e811` (verificado previamente con pruebas de permisos, cuota y App Check si aplica).
4. Fusionar a `main` y desplegar el nuevo frontend en Netlify producción (`dist/` ya no incluye `@google/genai` ni `API_KEY`).
5. Eliminar `API_KEY` y `GEMINI_API_KEY` del contexto **production** en Netlify UI y disparar un nuevo build limpio de producción.

---

## Etapa 3 — Ventana de gracia y revocación definitiva de la clave anterior

1. Monitorear durante **24 a 48 horas** en Google Cloud Console → APIs & Services → Credentials el tráfico de la clave anterior expuesta (para asegurar que ninguna PWA abierta con caché previa siga usándola).
2. Opcionalmente, restringir la clave anterior por HTTP referrer temporalmente durante la transición antes de eliminarla.
3. Confirmado tráfico en cero (o vencida la ventana de gracia con todos los terminales actualizados a la nueva versión del Service Worker), **revocar y eliminar definitivamente la clave anterior** en Google Cloud Console.
4. Verificar en producción y staging que los 6 flujos de IA (Descripción de producto, Análisis de ventas Dashboard, Reporte Estratégico, Contador Inteligente, Chat CEO e Insights Proactivos CEO) siguen respondiendo con normalidad.
