# Mapa rápido para Codex — Vestika POS

Orientación verificada en `staging` el 2026-12-06 (`1.1.227`). **No sustituye la lectura del código**; verificar imports, estado, consultas y dependencias antes de editar.

## Entrada y navegación
- `index.tsx`, `components/VerifiedEntry.tsx`, `components/AppErrorBoundary.tsx`: arranque e identidad verificada.
- `components/App.tsx`: aplicación principal (3,900+ líneas; buscar símbolos antes de leerlo entero).
- `components/Header.tsx`: encabezado, sidebar y selector de sede.
- `components/LoginView.tsx`: inicio de sesión. Tratar cambios de autenticación como CRÍTICOS.
- `components/SettingsView.tsx`: configuración general y etiquetas.
- `components/RoleManagerView.tsx`: roles y permisos (CRÍTICO).

## Punto de venta, ventas y novedades
- `components/PosView.tsx`: interfaz POS.
- `components/CartPanel.tsx`, `components/ProductCard.tsx`, `components/ProductGrid.tsx`: carrito y presentación de productos.
- `components/PaymentModal.tsx`, `components/EditSaleModal.tsx`, `components/LayawayView.tsx`, `components/EditLayawayModal.tsx`: pagos, edición de ventas y apartados (CRÍTICO). *(Nota: `components/SalesView.tsx` existe en disco pero actualmente no se renderiza).*
- `components/IncidentsView.tsx`, `components/CreateIncidentModal.tsx`, `components/EditExchangeIncidentModal.tsx`: novedades, cambios, dañados y solicitudes de traslado (CRÍTICO).
- `components/ReceiptModal.tsx`, `components/RecaudoReceiptModal.tsx`: recibos.

## Inventario, bodega y productos
- `components/InventoryView.tsx`, `components/InventoryTable.tsx`: vistas de inventario.
- `components/InventoryWarehouseSection.tsx`, `components/WarehousePanel.tsx`, `components/WarehouseSettingsDialog.tsx`: bodega por tienda (CRÍTICO).
- `components/InventoryTransferView.tsx`: traslados entre sedes (CRÍTICO).
- `components/InventoryVerificationModal.tsx`, `components/DetailedInventoryVerificationModal.tsx`: verificación y conteo.
- `components/AddProductForm.tsx`, `components/EditProductModal.tsx`: formularios de productos.
- `components/TagScanningView.tsx`, `components/LabelConfigPanel.tsx`, `components/LabelPrintModal.tsx`, `services/safeHtml.ts`: escaneo, etiquetas térmicas y sanitización HTML/Markdown (`components/MarkdownText.tsx`).

## Finanzas, gestión y reportes
- `components/FinancialReconciliationView.tsx`, `services/useFinancialLedger.ts`: conciliación y libro de caja (CRÍTICO).
- `components/DashboardView.tsx`, `components/BusinessOverview.tsx`, `components/CeoCenterView.tsx`, `components/SmartAccountantView.tsx`, `components/ReportsView.tsx`: paneles, contabilidad IA e informes (`services/geminiService.ts` → `functions/src/gemini.mjs`).
- `components/PayrollView.tsx`, `components/ChristmasCommissionsView.tsx`: nómina y comisiones.
- `components/PurchasesView.tsx`, `services/purchaseBatchDraft.ts`: compras y borrador automático de lote.
- `components/DeveloperCenterView.tsx`: herramientas de desarrollo multiempresa.

## Firebase y entorno
- `firebase.ts`, `services/firebaseConfig.ts`: inicialización y separación de entornos (CRÍTICO).
- `firebase.json`, `firebase.staging.json`, `security/firestore.staging.rules`, `security/storage.staging.rules`: configuración y reglas.
- `tests/firestore/`: pruebas de reglas y emulador; las 9 sin `.local` corren con `npm run test:staging:emulator`.

## Comandos existentes en package.json de staging
- `npm run lint`: TypeScript completo (`tsc --noEmit`); limpio (`0` errores) desde Fase 0.
- `npm run build`: compila estilos y luego Vite.
- `npm run test:performance`: ejecuta `tests/*.test.mjs` (105 archivos).
- `npm run test:staging:rules`: emulador y pruebas base de staging (`stagingIdentity` + `businessSummary`).
- `npm run test:staging:emulator`: emulador y las 9 suites Firestore sin dependencia `.local`.
- `npm run test:firestore:rules`: emulador sobre todos los archivos de `tests/firestore/` (incluye 2 tests dependientes de `.local`).

Para una prueba Node focalizada, identificar primero el archivo exacto bajo `tests/` y ejecutar el comando apropiado para ese archivo; no inventar nombres.

## Ruta de decisión rápida
1. Identificar si es SIMPLE, MEDIA o CRÍTICA según `AGENTS.md`.
2. Verificar rama y cambios existentes. Trabajar fuera de `main`.
3. Buscar nombre de vista/componente y leer solo el código relacionado.
4. Editar lo mínimo; revisar diff.
5. Validar según riesgo y reportar qué quedó sin ejecutar.
6. Nunca fusionar ni desplegar sin autorización.
