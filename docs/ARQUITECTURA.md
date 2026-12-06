# Vestika POS — Arquitectura y límites conocidos

**Repositorio canónico:** https://github.com/deadlylord/Sistemabomb-nrecu  
**Estado de esta documentación:** actualizada 2026-12-06 tras auditoría integral de solo lectura y cierre de Fase 0 en `staging` (`1.1.227`). Contrastar siempre con el código activo antes de intervenir.

## Evidencia verificada en repositorio
- `package.json`: versión `1.1.227` en `staging` (`1.1.226` en `main`); React 19, Firebase 12, TypeScript ~5.8 (con `@types/react` y `@types/react-dom` añadidos en Fase 0), Vite 6; Recharts, Lucide, Motion, html5-qrcode, `@google/genai`.
- Scripts existentes: `dev`, `build`, `preview`, `lint` (`tsc --noEmit`), `test:performance`, `test:firestore:rules`, `test:staging:rules`, `test:staging:emulator` (8 suites Firestore sin `.local`), `build:styles`.
- `firebase.ts` inicializa la aplicación y Firestore; `services/firebaseConfig.ts` resuelve configuración desde variables de entorno y bloquea el uso del proyecto de producción (`factura2-6e811`) en entornos no productivos.
- `netlify.toml` diferencia contextos `production`, `staging`, `deploy-preview` y `branch-deploy`. **No se han verificado aquí las variables reales configuradas en el panel Netlify**.
- `firebase.staging.emulator.json` apunta a `security/firestore.staging.rules` e índices `security/firestore.staging.indexes.json`; las 8 suites sin `.local` corren localmente contra el emulador (`55/55` tests).
- Firebase de producción configurado en código: proyecto `factura2-6e811` (empaquetado en codebases aislados por scripts `functions/scripts/production*.mjs`). Staging usa `vestika-staging` y `functions/src/index.mjs`.
- `staging` (`437295d`, `1.1.227`) contiene el 100% de `main` (`c24e933`, `1.1.226`) más el borrador automático de lote de Compras (`services/purchaseBatchDraft.ts`). `staging-v2` es una rama histórica separada; no confundirla con `staging`.

## Mapa de código verificado
- **Entrada y navegación:** `index.html` → `index.tsx` → `AppErrorBoundary` → `VerifiedEntry.tsx` (cuando `VITE_VERIFIED_IDENTITY === 'true'`) → `components/App.tsx` (estado `currentView: View` sin React Router; 21 vistas activas en `types.ts`). `components/SalesView.tsx` y `components/PwaInstallModal.tsx` existen en disco pero actualmente no se renderizan.
- **Capa `services/`:** inicialización y guard (`firebaseConfig.ts`, `verifiedAuth.ts`, `identityConfig.ts`), telemetría (`measuredFirestore.ts`, `readDiagnostics.ts`), suscripciones compartidas (`storeSubscriptions.ts`, `useStoreCollection.ts`, `useCompanyCollection.ts`), escritor tenant (`tenantWrites.ts`, `financialMutations.ts`), permisos (`tenantIdentity.ts`, `developerAccess.ts`), proyecciones (`useBusinessSummary.ts`, `useFinancialLedger.ts`, `useDashboardSales.ts`, `useDashboardActivity.ts`, `useDashboardInventory.ts`), bodega/traslados (`warehouse.ts`, `serverTransferApproval.ts`), borradores (`purchaseBatchDraft.ts`) e IA cliente (`geminiService.ts`).
- **Backend `functions/src/`:** identidad (`identity.mjs`, `stagingIdentity.mjs`, `productionIdentity.mjs`, `stagingUsers.mjs`, `stagingRoles.mjs`, `productionPlatform.mjs`), proyecciones (`financialProjection.mjs`, `onlineFinancialLedger.mjs`, `businessSummary.mjs`, `onlineBusinessSummary.mjs`, `dashboardActivity.mjs`), bodega (`warehouse.mjs`, `warehouseCallable.mjs`, `productionWarehouse.mjs`) y traslados (`transferApproval.mjs`, `transferApprovalCallable.mjs`).

## Riesgos de arquitectura priorizados (Fases 1–4)
1. **Seguridad:** reglas compatibles de producción permisivas (`inventory`/`categories` públicos), `GEMINI_API_KEY` en bundle cliente, XSS en `LabelPrintModal`/`LabelConfigPanel`/`SimpleMarkdownRenderer`, brecha de permiso `'warehouse'` en `functions/src/warehouse.mjs` y 6 debilidades dentro de `security/firestore.staging.rules`.
2. **Costos Firebase:** `memoryLocalCache()` + `clearIndexedDbPersistence` en cada arranque con `VITE_VERIFIED_IDENTITY=true`, imágenes base64 en `stores` retransmitidas en cada venta, listeners POS sin `limit()`, `readAll()` automático en búsqueda de conciliación y contención transaccional en el doc raíz de `businessSummaryCompanies`.
3. **Integridad comercial:** doble gasto de bonos en POS y `Bono` en apartados sin redimir `giftVouchers`; edición/borrado de ventas, apartados, traslados y conteos de tienda fuera de transacción; cierres de conciliación que omiten `Nequi`/`Daviplata`/`Tarjeta`; nómina sin idempotencia ni vínculo a `financialRecords`.
4. **Rendimiento y mantenibilidad:** monolito `components/App.tsx` (3,907 líneas), `InventoryView` con recálculo `O(P×T)` por pulsación, `constants.ts` (122.5 KB) arrastrado por `Header.tsx`, y ausencia de suite E2E (Playwright).
