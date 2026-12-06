import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where } from 'firebase/firestore';
import { identityUid } from '../../functions/src/stagingUsers.mjs';

if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) {
  throw new Error('Local Firestore emulator required');
}

const require = createRequire(new URL('../../functions/package.json', import.meta.url));
const { Firestore } = require('@google-cloud/firestore');
const rules = await readFile(new URL('../../security/firestore.staging.rules', import.meta.url), 'utf8');

test('hardened staging rules enforce multi-tenant/store isolation and immutable audits while preserving legitimate operations', async t => {
  const projectId = 'demo-vestika-hardening';
  const db = new Firestore({ projectId });
  const env = await initializeTestEnvironment({ projectId, firestore: { rules } });

  const adminClaims = { identityVersion: 1, sellerId: 'admin_a', companyId: 'co_a', storeId: 'st_a1', roleId: 'role_admin_a', authVersion: 1, firebase: { sign_in_provider: 'custom' } };
  const sellerClaims = { identityVersion: 1, sellerId: 'seller_a', companyId: 'co_a', storeId: 'st_a1', roleId: 'role_seller_a', authVersion: 1, firebase: { sign_in_provider: 'custom' } };
  const forgedAdminNameClaims = { identityVersion: 1, sellerId: 'seller_forged', companyId: 'co_a', storeId: 'st_a1', roleId: 'role_forged_a', authVersion: 1, firebase: { sign_in_provider: 'custom' } };

  const adminClient = env.authenticatedContext(identityUid('admin_a'), adminClaims).firestore();
  const sellerClient = env.authenticatedContext(identityUid('seller_a'), sellerClaims).firestore();
  const forgedClient = env.authenticatedContext(identityUid('seller_forged'), forgedAdminNameClaims).firestore();

  try {
    await db.doc('companies/co_a').set({ name: 'Empresa A', status: 'active', allowedViews: ['pos', 'inventory', 'layaway', 'incidents', 'customers', 'gift_vouchers', 'financial_reconciliation', 'dashboard', 'stores', 'settings', 'role_manager'] });
    await db.doc('companies/co_b').set({ name: 'Empresa B', status: 'active' });
    await db.doc('stores/st_a1').set({ companyId: 'co_a', name: 'Sede A1', nextInvoiceNumber: 10 });
    await db.doc('stores/st_a2').set({ companyId: 'co_a', name: 'Sede A2', nextInvoiceNumber: 1 });
    await db.doc('stores/st_b1').set({ companyId: 'co_b', name: 'Sede B1', nextInvoiceNumber: 1 });

    await db.doc('roles/role_admin_a').set({ companyId: 'co_a', name: 'Administrador', userType: 'admin', permissions: ['pos', 'inventory', 'layaway', 'incidents', 'customers', 'gift_vouchers', 'financial_reconciliation', 'dashboard', 'stores', 'settings', 'role_manager', 'payroll'] });
    await db.doc('roles/role_seller_a').set({ companyId: 'co_a', name: 'Vendedor', userType: 'seller', permissions: ['pos', 'layaway', 'incidents', 'customers', 'gift_vouchers', 'payroll'] });
    await db.doc('roles/role_forged_a').set({ companyId: 'co_a', name: 'Administrator', userType: 'seller', permissions: ['pos'] });

    await db.doc('sellers/admin_a').set({ companyId: 'co_a', storeId: 'st_a1', roleId: 'role_admin_a', name: 'Admin A', authVersion: 1 });
    await db.doc('sellers/seller_a').set({ companyId: 'co_a', storeId: 'st_a1', roleId: 'role_seller_a', name: 'Seller A', authVersion: 1 });
    await db.doc('sellers/seller_forged').set({ companyId: 'co_a', storeId: 'st_a1', roleId: 'role_forged_a', name: 'Forged Seller', authVersion: 1 });

    await db.doc('inventory/prod_a1').set({ companyId: 'co_a', storeId: 'st_a1', categoryId: 'cat_a', name: 'Camisa A1', stock: 10, price: 50000, cost: 20000 });
    await db.doc('sales/sale_a1').set({ companyId: 'co_a', storeId: 'st_a1', totalAmount: 50000 });
    await db.doc('sales/sale_b1').set({ companyId: 'co_b', storeId: 'st_b1', totalAmount: 90000 });
    await db.doc('layaways/lay_a1').set({ companyId: 'co_a', storeId: 'st_a1', status: 'active', totalAmount: 80000, paidAmount: 20000 });
    await db.doc('layaways/lay_a2').set({ companyId: 'co_a', storeId: 'st_a2', status: 'active', totalAmount: 80000, paidAmount: 20000 });
    await db.doc('incidents/inc_a1').set({ companyId: 'co_a', storeId: 'st_a1', type: 'Cambio de Producto', status: 'Cambio Solicitado' });
    await db.doc('incidents/inc_a2').set({ companyId: 'co_a', storeId: 'st_a2', type: 'Cambio de Producto', status: 'Cambio Solicitado' });
    await db.doc('productHistory/hist_a1').set({ companyId: 'co_a', storeId: 'st_a1', productId: 'prod_a1', stockDelta: -1 });
    await db.doc('loginHistory/login_a1').set({ companyId: 'co_a', storeId: 'st_a1', sellerId: 'seller_a', date: '2026-12-06T12:00:00Z' });
    await db.doc('payrollHistory/pay_a1').set({ companyId: 'co_a', storeId: 'st_a1', totalToPay: 500000 });

    await t.test('preserves legitimate seller operational flows on own store and shared read consultation', async () => {
      // Checkout sale, stock update, invoice increment, productHistory & loginHistory creation
      await assertSucceeds(setDoc(doc(sellerClient, 'sales/sale_new'), { companyId: 'co_a', storeId: 'st_a1', totalAmount: 50000 }));
      await assertSucceeds(updateDoc(doc(sellerClient, 'inventory/prod_a1'), { stock: 9 }));
      await assertSucceeds(updateDoc(doc(sellerClient, 'stores/st_a1'), { nextInvoiceNumber: 11 }));
      await assertSucceeds(setDoc(doc(sellerClient, 'productHistory/hist_new'), { companyId: 'co_a', storeId: 'st_a1', productId: 'prod_a1', stockDelta: -1 }));
      await assertSucceeds(setDoc(doc(sellerClient, 'loginHistory/login_new'), { companyId: 'co_a', storeId: 'st_a1', sellerId: 'seller_a', date: '2026-12-06T13:00:00Z' }));
      // Layaways & incidents: own-store write allowed, cross-store read within company allowed
      await assertSucceeds(updateDoc(doc(sellerClient, 'layaways/lay_a1'), { paidAmount: 40000 }));
      await assertSucceeds(updateDoc(doc(sellerClient, 'incidents/inc_a1'), { description: 'Nota de vendedor' }));
      await assertSucceeds(getDoc(doc(sellerClient, 'layaways/lay_a2')));
      await assertSucceeds(getDoc(doc(sellerClient, 'incidents/inc_a2')));
      // Held carts: seller can create and delete own-store cart
      await assertSucceeds(setDoc(doc(sellerClient, 'heldCarts/cart_1'), { companyId: 'co_a', storeId: 'st_a1', items: [] }));
      await assertSucceeds(deleteDoc(doc(sellerClient, 'heldCarts/cart_1')));
    });

    await t.test('blocks seller cross-store writes on layaways/incidents and destructive deletes on critical collections', async () => {
      // Cross-store writes on layaways and incidents must be denied for sellers
      await assertFails(setDoc(doc(sellerClient, 'layaways/lay_a2_new'), { companyId: 'co_a', storeId: 'st_a2', status: 'active' }));
      await assertFails(updateDoc(doc(sellerClient, 'layaways/lay_a2'), { paidAmount: 50000 }));
      await assertFails(setDoc(doc(sellerClient, 'incidents/inc_a2_new'), { companyId: 'co_a', storeId: 'st_a2', type: 'Garantía' }));
      await assertFails(updateDoc(doc(sellerClient, 'incidents/inc_a2'), { description: 'Tampered' }));
      // Destructive deletes and audit tampering must be denied for sellers
      await assertFails(deleteDoc(doc(sellerClient, 'sales/sale_a1')));
      await assertFails(deleteDoc(doc(sellerClient, 'inventory/prod_a1')));
      await assertFails(deleteDoc(doc(sellerClient, 'layaways/lay_a1')));
      await assertFails(deleteDoc(doc(sellerClient, 'incidents/inc_a1')));
      await assertFails(updateDoc(doc(sellerClient, 'productHistory/hist_a1'), { stockDelta: 99 }));
      await assertFails(deleteDoc(doc(sellerClient, 'productHistory/hist_a1')));
      await assertFails(updateDoc(doc(sellerClient, 'loginHistory/login_a1'), { date: '2020-01-01' }));
      await assertFails(deleteDoc(doc(sellerClient, 'loginHistory/login_a1')));
      // Cross-company reads/writes denied
      await assertFails(getDoc(doc(sellerClient, 'sales/sale_b1')));
      await assertFails(setDoc(doc(sellerClient, 'sales/sale_b_forged'), { companyId: 'co_b', storeId: 'st_b1', totalAmount: 1 }));
    });

    await t.test('preserves legitimate administrator editing, cancellation and deletion flows', async () => {
      await assertSucceeds(updateDoc(doc(adminClient, 'layaways/lay_a2'), { paidAmount: 80000, status: 'completed' }));
      await assertSucceeds(updateDoc(doc(adminClient, 'incidents/inc_a2'), { status: 'Cambio Procesado' }));
      await assertSucceeds(deleteDoc(doc(adminClient, 'sales/sale_a1')));
      await assertSucceeds(deleteDoc(doc(adminClient, 'layaways/lay_a2')));
      await assertSucceeds(deleteDoc(doc(adminClient, 'incidents/inc_a2')));
      await assertSucceeds(deleteDoc(doc(adminClient, 'productHistory/hist_a1')));
      // Even administrators cannot mutate or erase loginHistory
      await assertFails(updateDoc(doc(adminClient, 'loginHistory/login_a1'), { sellerId: 'other' }));
      await assertFails(deleteDoc(doc(adminClient, 'loginHistory/login_a1')));
      // Even administrators cannot access company B
      await assertFails(getDoc(doc(adminClient, 'sales/sale_b1')));
    });

    await t.test('enforces company.allowedViews, blocks forged seller admin name, closes platformDevelopers oracle and sellers password list leak', async () => {
      // company co_a does NOT include 'payroll' in allowedViews -> blocked even though role has 'payroll'
      await assertFails(getDoc(doc(sellerClient, 'payrollHistory/pay_a1')));
      await assertFails(getDoc(doc(adminClient, 'payrollHistory/pay_a1')));
      // Role named 'Administrator' with userType='seller' is NOT an admin
      await assertFails(deleteDoc(doc(forgedClient, 'sales/sale_new')));
      await assertFails(updateDoc(doc(forgedClient, 'layaways/lay_a2'), { paidAmount: 50000 }));
      // platformDevelopers non-owner cannot probe existence of another sellerId (even non-existent)
      await assertFails(getDoc(doc(sellerClient, 'platformDevelopers/non_existent_user')));
      await assertFails(getDoc(doc(adminClient, 'platformDevelopers/other_dev')));
      // Direct get of any seller document still carrying a legacy password field is denied,
      // and listing sellers outside own company is denied.
      await db.doc('sellers/legacy_leak').set({ companyId: 'co_a', storeId: 'st_a1', roleId: 'role_seller_a', name: 'Legacy', password: 'plain' });
      await assertFails(getDoc(doc(sellerClient, 'sellers/legacy_leak')));
      await assertFails(getDocs(collection(sellerClient, 'sellers')));
      await assertFails(getDocs(query(collection(sellerClient, 'sellers'), where('companyId', '==', 'co_b'))));
      await db.doc('sellers/legacy_leak').delete();
      await assertSucceeds(getDocs(query(collection(sellerClient, 'sellers'), where('companyId', '==', 'co_a'))));
    });

    await t.test('supports POS seller stock verification, legacy admin without userType, blocks tienda injection and cross-store invoice bump', async () => {
      // Standard POS seller (without 'inventory' permission) can save stock counts & verification drafts for own store
      await assertSucceeds(setDoc(doc(sellerClient, 'stockTakes/st_pos_1'), { companyId: 'co_a', storeId: 'st_a1', date: '2026-12-06' }));
      await assertSucceeds(setDoc(doc(sellerClient, 'pendingDetailedVerifications/pdv_pos_1'), { companyId: 'co_a', storeId: 'st_a1', status: 'draft' }));
      await assertSucceeds(deleteDoc(doc(sellerClient, 'pendingDetailedVerifications/pdv_pos_1')));

      // Cross-tenant tienda injection and cross-store tienda mutation must be denied
      await assertFails(setDoc(doc(sellerClient, 'daily_notes/dn_forged'), { companyId: 'co_a', storeId: 'st_a1', tienda: 'st_b1', text: 'inject' }));
      await assertSucceeds(setDoc(doc(sellerClient, 'daily_notes/dn_ok'), { companyId: 'co_a', storeId: 'st_a1', tienda: 'st_a1', text: 'ok' }));
      await assertFails(updateDoc(doc(sellerClient, 'daily_notes/dn_ok'), { tienda: 'st_a2' }));

      // Seller can increment nextInvoiceNumber on own store only, NOT on sibling store st_a2
      await db.doc('stores/st_a1').update({ nextInvoiceNumber: 10 });
      await db.doc('stores/st_a2').update({ nextInvoiceNumber: 20 });
      await assertSucceeds(updateDoc(doc(sellerClient, 'stores/st_a1'), { nextInvoiceNumber: 11 }));
      await assertFails(updateDoc(doc(sellerClient, 'stores/st_a2'), { nextInvoiceNumber: 21 }));

      // Legacy admin role without userType field still retains administrator privileges
      await db.doc('roles/role_legacy_admin').set({ companyId: 'co_a', name: 'Administrator', permissions: ['pos', 'inventory', 'sales', 'layaway', 'incidents'] });
      await db.doc('sellers/legacy_admin_1').set({ companyId: 'co_a', storeId: 'st_a1', roleId: 'role_legacy_admin', name: 'LegacyAdmin', authVersion: 1 });
      const legacyAdminClient = env.authenticatedContext(identityUid('legacy_admin_1'), {
        identityVersion: 1, sellerId: 'legacy_admin_1', companyId: 'co_a', storeId: 'st_a1', roleId: 'role_legacy_admin', authVersion: 1,
      }).firestore();
      await assertSucceeds(setDoc(doc(legacyAdminClient, 'sales/sale_legacy_a2'), { companyId: 'co_a', storeId: 'st_a2', totalAmount: 50000 }));
      await assertSucceeds(deleteDoc(doc(legacyAdminClient, 'sales/sale_legacy_a2')));
    });
  } finally {
    await env.cleanup();
    await db.terminate();
  }
});
