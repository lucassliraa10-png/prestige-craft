'use strict';

/*
 * PRESTIGE — end-to-end API regression test.
 * Boots the real server on a throw-away data directory and drives the full
 * purchase workflow: storefront -> register -> order -> receipt -> admin review
 * -> manual confirmation -> delivery queue, plus admin RBAC, product CRUD,
 * settings, audit trail and customer data isolation.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prestige-test-'));
const PORT = 39100 + Math.floor(Math.random() * 500);
const OWNER_EMAIL = 'owner@prestige.test';
const OWNER_PASSWORD = 'PrestigeOwner#2026';
const CUSTOMER_PASSWORD = 'ClienteSeguro#2026';

process.env.DATA_DIR = dataDir;
process.env.PORT = String(PORT);
process.env.BOOTSTRAP_ADMIN_EMAIL = OWNER_EMAIL;
process.env.BOOTSTRAP_ADMIN_PASSWORD = OWNER_PASSWORD;
// Make sure no real RCON endpoint is reachable from the test run.
for (const key of ['RCON_HOST', 'RCON_PORT', 'RCON_PASSWORD']) delete process.env[key];

const BASE = `http://127.0.0.1:${PORT}`;
const PNG_BODY = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(48, 0x21),
]);

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  \u2714 ${name}`);
}

class Session {
  constructor() {
    this.cookies = new Map();
  }
  absorb(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      const expired = /Expires=Thu, 01 Jan 1970/i.test(raw);
      if (!value || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function call(session, method, urlPath, opts = {}) {
  const headers = { 'X-Prestige-Request': 'fetch', ...(opts.headers || {}) };
  if (session && session.cookies.size) headers.Cookie = session.header();
  let body;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.body !== undefined) {
    body = opts.body;
  }
  const res = await fetch(`${BASE}${urlPath}`, { method, headers, body });
  if (session) session.absorb(res);
  const type = res.headers.get('content-type') || '';
  let data;
  if (type.includes('application/json')) data = await res.json().catch(() => null);
  else data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/store`);
      if (res.ok) return;
    } catch (_) {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server did not start in time');
}

async function main() {
  const boot = require('../server');
  await boot.bootstrap();
  await waitForServer();
  console.log('PRESTIGE API test run');

  /* ------------------------------------------------------------------ storefront */
  const store = await call(null, 'GET', '/api/store');
  assert.equal(store.status, 200, 'GET /api/store');
  const settings = store.data.settings;
  assert.equal(settings.pix_key, 'e7fc0da2-761d-484e-bd14-b776ae7fc2c8', 'PIX key configured');
  assert.equal(settings.store_open, true, 'store open by default');
  const products = store.data.products;
  assert.ok(Array.isArray(products) && products.length >= 3, 'seeded products present');
  const byName = (fragment) => products.find((p) => p.name.toLowerCase().includes(fragment));
  const vip = byName('vip');
  const supremo = byName('supremo');
  const killer = byName('killer');
  assert.ok(vip && supremo && killer, 'VIP, Supremo and Killer exist');
  assert.equal(vip.price_cents, 250, 'VIP price R$ 2,50');
  assert.equal(supremo.price_cents, 490, 'Supremo price R$ 4,90');
  assert.equal(killer.price_cents, 790, 'Killer price R$ 7,90');
  for (const p of [vip, supremo, killer]) {
    assert.ok(p.description, `${p.name} has description`);
    assert.ok(p.icon_key, `${p.name} has icon`);
    assert.equal(typeof p.is_available, 'boolean', `${p.name} has availability`);
  }
  ok('storefront exposes settings, PIX key and the 3 seeded kits with correct prices');

  /* ------------------------------------------------------------------ customer registration + validation */
  const visitor = new Session();
  const badMc = await call(visitor, 'POST', '/api/register', {
    json: { email: 'bad@prestige.test', password: CUSTOMER_PASSWORD, display_name: 'Bad', minecraft_username: 'x' },
  });
  assert.equal(badMc.status, 422, 'invalid minecraft username rejected');
  assert.equal(badMc.data.error && badMc.data.error.code, 'invalid_minecraft_username');

  const weakPw = await call(visitor, 'POST', '/api/register', {
    json: { email: 'weak@prestige.test', password: '123', display_name: 'Weak', minecraft_username: 'ValidName' },
  });
  assert.equal(weakPw.status, 422, 'weak password rejected');

  const alice = new Session();
  const regA = await call(alice, 'POST', '/api/register', {
    json: {
      email: 'alice@prestige.test',
      password: CUSTOMER_PASSWORD,
      display_name: 'Alice',
      minecraft_username: 'Alice_MC',
    },
  });
  assert.equal(regA.status, 201, 'customer registration succeeds');
  assert.equal(regA.data.customer.minecraft_username, 'Alice_MC');
  assert.ok(!('password_hash' in regA.data.customer), 'no password hash leaked');

  const meA = await call(alice, 'GET', '/api/me');
  assert.equal(meA.status, 200);
  assert.equal(meA.data.customer.email, 'alice@prestige.test');

  const dup = await call(new Session(), 'POST', '/api/register', {
    json: { email: 'alice@prestige.test', password: CUSTOMER_PASSWORD, display_name: 'Clone', minecraft_username: 'Clone_MC' },
  });
  assert.equal(dup.status, 409, 'duplicate email rejected');

  const bob = new Session();
  const regB = await call(bob, 'POST', '/api/register', {
    json: { email: 'bob@prestige.test', password: CUSTOMER_PASSWORD, display_name: 'Bob', minecraft_username: 'Bob_MC' },
  });
  assert.equal(regB.status, 201, 'second customer registered');

  const loginWrong = await call(new Session(), 'POST', '/api/login', {
    json: { email: 'alice@prestige.test', password: 'WrongPassword#1' },
  });
  assert.equal(loginWrong.status, 401, 'wrong customer password rejected');
  ok('customer registration, validation, duplicate + login protection work');

  /* ------------------------------------------------------------------ order + PIX + receipt */
  const created = await call(alice, 'POST', '/api/orders', {
    json: { product_slug: vip.slug, minecraft_username: 'Alice_MC' },
  });
  assert.equal(created.status, 201, 'order creation');
  const order = created.data.order;
  assert.equal(order.status, 'pending', 'order starts pending (manual PIX)');
  assert.equal(order.payment.status, 'pending', 'payment starts pending');
  assert.ok(order.pix, 'PIX payload returned for pending order');
  assert.equal(order.pix.key, settings.pix_key);
  assert.equal(order.pix.amount_cents, 250);
  assert.equal(order.amount_cents, 250);
  assert.ok(order.order_number, 'order number generated');
  ok('order created pending with manual PIX payload (never auto-confirmed)');

  const wrongType = await call(alice, 'POST', `/api/orders/${order.id}/receipt`, {
    headers: { 'Content-Type': 'text/plain' },
    body: Buffer.from('not an image'),
  });
  assert.equal(wrongType.status, 415, 'non-image receipt rejected');

  const uploaded = await call(alice, 'POST', `/api/orders/${order.id}/receipt`, {
    headers: { 'Content-Type': 'image/png' },
    body: PNG_BODY,
  });
  assert.equal(uploaded.status, 200, 'receipt upload');
  assert.equal(uploaded.data.order.status, 'awaiting_verification');
  assert.equal(uploaded.data.order.payment.status, 'awaiting_review');
  assert.equal(uploaded.data.order.payment.has_receipt, true);
  ok('receipt upload moves order to awaiting_verification (still unconfirmed)');

  /* ------------------------------------------------------------------ customer isolation */
  const bobRead = await call(bob, 'GET', `/api/orders/${order.id}`);
  assert.equal(bobRead.status, 403, 'other customer cannot read order');
  const bobReceipt = await call(bob, 'GET', `/api/receipts/${order.id}`);
  assert.equal(bobReceipt.status, 403, 'other customer cannot read receipt');
  const bobUpload = await call(bob, 'POST', `/api/orders/${order.id}/receipt`, {
    headers: { 'Content-Type': 'image/png' },
    body: PNG_BODY,
  });
  assert.equal(bobUpload.status, 403, 'other customer cannot modify order');
  const anonAdmin = await call(null, 'GET', '/api/admin/overview');
  assert.equal(anonAdmin.status, 401, 'admin API requires admin session');
  const customerToAdmin = await call(alice, 'GET', '/api/admin/overview');
  assert.equal(customerToAdmin.status, 401, 'customer session is not an admin session');
  ok('customers cannot touch other orders, receipts or admin routes');

  /* ------------------------------------------------------------------ admin auth */
  const adminLoginPage = await call(null, 'GET', '/api/admin/auth/me');
  assert.equal(adminLoginPage.status, 200);
  assert.equal(adminLoginPage.data.admin, null);

  const badAdmin = await call(new Session(), 'POST', '/api/admin/auth/login', {
    json: { email: OWNER_EMAIL, password: 'DefinitelyWrong#1' },
  });
  assert.equal(badAdmin.status, 401, 'wrong admin password rejected');

  const admin = new Session();
  const adminLogin = await call(admin, 'POST', '/api/admin/auth/login', {
    json: { email: OWNER_EMAIL, password: OWNER_PASSWORD },
  });
  assert.equal(adminLogin.status, 200, 'bootstrap owner can log in');
  assert.equal(adminLogin.data.admin.role.is_system, true);
  assert.ok(adminLogin.data.admin.permissions.includes('payments.verify'));
  assert.ok(adminLogin.data.admin.permissions.includes('roles.manage'));
  assert.ok(adminLogin.data.admin.permissions.includes('products.manage'));
  assert.ok(!('password_hash' in adminLogin.data.admin), 'no hash leaked on admin');
  ok('admin backend auth works; owner provisioned via env has full permissions');

  /* ------------------------------------------------------------------ admin overview + order review */
  const overview = await call(admin, 'GET', '/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.data.stats.total_orders >= 1);
  assert.ok(overview.data.stats.awaiting_review >= 1, 'awaiting review counted');
  assert.ok(overview.data.stats.pending_payments >= 1, 'pending payments counted');
  assert.equal(overview.data.stats.revenue_total_cents, 0, 'no revenue before confirmation');
  assert.ok(overview.data.recent_orders.some((o) => o.id === order.id));
  assert.equal(overview.data.integrations.rcon.configured, false, 'RCON honestly reported unconfigured');
  const auditOfUpload = overview.data.recent_audit.find((row) => row.action === 'order.receipt_uploaded');
  assert.ok(auditOfUpload, 'receipt upload recorded in audit log');
  ok('admin overview reflects pending review, zero revenue, unconfigured RCON and audit trail');

  const ordersList = await call(admin, 'GET', '/api/admin/orders?status=awaiting_verification');
  assert.equal(ordersList.status, 200);
  assert.ok(ordersList.data.orders.some((o) => o.id === order.id), 'filter finds awaiting order');
  const searchList = await call(admin, 'GET', '/api/admin/orders?q=alice');
  assert.ok(searchList.data.orders.some((o) => o.id === order.id), 'search finds order');

  const detail = await call(admin, 'GET', `/api/admin/orders/${order.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.order.payment.has_receipt, true);
  assert.equal(detail.data.order.payment.verified_at, null);
  assert.equal(detail.data.order.customer.email, 'alice@prestige.test');
  assert.ok(detail.data.order.items.length === 1 && detail.data.order.items[0].unit_price_cents === 250);

  const adminReceipt = await call(admin, 'GET', `/api/receipts/${order.id}`);
  assert.equal(adminReceipt.status, 200, 'admin can view receipt');
  assert.ok((adminReceipt.headers.get('content-type') || '').includes('image/png'));
  assert.ok(adminReceipt.data.equals(PNG_BODY), 'stored receipt bytes match upload');
  ok('admin can filter/search orders, inspect the order and open the uploaded receipt');

  /* ------------------------------------------------------------------ support role RBAC */
  const supportCreate = await call(admin, 'POST', '/api/admin/admins', {
    json: { email: 'suporte@prestige.test', name: 'Suporte', password: 'SuporteForte#2026', role_id: 'role-suporte' },
  });
  assert.equal(supportCreate.status, 201, 'owner creates support admin');
  const support = new Session();
  const supportLogin = await call(support, 'POST', '/api/admin/auth/login', {
    json: { email: 'suporte@prestige.test', password: 'SuporteForte#2026' },
  });
  assert.equal(supportLogin.status, 200);
  assert.ok(!supportLogin.data.admin.permissions.includes('payments.verify'));
  const supportOverview = await call(support, 'GET', '/api/admin/overview');
  assert.equal(supportOverview.status, 200, 'support can see overview');
  const supportConfirm = await call(support, 'POST', `/api/admin/orders/${order.id}/confirm-payment`, {
    json: { note: 'tentativa sem permissao' },
  });
  assert.equal(supportConfirm.status, 403, 'support cannot confirm payment');
  const supportAudit = await call(support, 'GET', '/api/admin/audit');
  assert.equal(supportAudit.status, 403, 'support cannot read audit logs');
  const supportSettings = await call(support, 'PUT', '/api/admin/settings', { json: { store_name: 'Hacked' } });
  assert.equal(supportSettings.status, 403, 'support cannot change settings');
  ok('role permissions are enforced on the backend (support blocked from payment verification)');

  const stillPending = await call(alice, 'GET', `/api/orders/${order.id}`);
  assert.equal(stillPending.data.order.status, 'awaiting_verification', 'order unchanged after denied attempt');
  assert.equal(stillPending.data.order.payment.status, 'awaiting_review');

  /* ------------------------------------------------------------------ reject -> re-upload -> confirm */
  const rejected = await call(admin, 'POST', `/api/admin/orders/${order.id}/reject-payment`, {
    json: { reason: 'Comprovante de teste ilegivel' },
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.order.status, 'pending', 'rejected payment returns order to pending');
  assert.equal(rejected.data.order.payment.status, 'rejected');
  assert.equal(rejected.data.order.payment.rejection_reason, 'Comprovante de teste ilegivel');
  const afterReject = await call(alice, 'GET', `/api/orders/${order.id}`);
  assert.equal(afterReject.data.order.status, 'pending');
  assert.ok(afterReject.data.order.pix, 'pending order shows PIX again for retry');

  const reupload = await call(alice, 'POST', `/api/orders/${order.id}/receipt`, {
    headers: { 'Content-Type': 'image/png' },
    body: PNG_BODY,
  });
  assert.equal(reupload.status, 200);
  assert.equal(reupload.data.order.status, 'awaiting_verification');
  ok('admin rejection returns order to pending with reason; customer can re-upload');

  const confirm = await call(admin, 'POST', `/api/admin/orders/${order.id}/confirm-payment`, {
    json: { note: 'PIX recebido' },
  });
  assert.equal(confirm.status, 200, 'admin confirms manual payment');
  assert.equal(confirm.data.order.status, 'paid', 'confirmed order is paid (not delivered)');
  assert.equal(confirm.data.order.payment.status, 'confirmed');
  assert.ok(confirm.data.order.payment.verified_by, 'verifier recorded');
  assert.ok(confirm.data.order.payment.verified_at, 'verification timestamp recorded');
  assert.ok(confirm.data.ordered !== undefined || confirm.data.order);
  ok('manual PIX confirmation records verifier, marks paid and queues delivery');

  // Give the async delivery kickoff a moment, then check it never claims a fake success.
  await new Promise((r) => setTimeout(r, 600));
  const paidDetail = await call(admin, 'GET', `/api/admin/orders/${order.id}`);
  const queue = paidDetail.data.order.delivery;
  assert.ok(Array.isArray(queue) && queue.length === 1, 'one delivery queue item created');
  assert.ok(['pending', 'failed', 'processing'].includes(queue[0].status), 'delivery not falsely delivered without RCON');
  assert.ok(paidDetail.data.order.items.every((item) => item.delivery_status !== 'delivered'), 'item not marked delivered');
  assert.ok((paidDetail.data.order.delivery_logs || []).every((row) => row.status !== 'success'), 'no fake success log');
  const doubleConfirm = await call(admin, 'POST', `/api/admin/orders/${order.id}/confirm-payment`, { json: {} });
  assert.ok([200, 409].includes(doubleConfirm.status), 'double confirmation handled');
  const afterConfirmQueue = await call(admin, 'GET', `/api/admin/orders/${order.id}`);
  assert.equal(afterConfirmQueue.data.order.delivery.length, 1, 'no duplicate delivery created');
  ok('delivery queue deduplicates and never reports delivery without a real RCON result');

  const alicePaid = await call(alice, 'GET', `/api/orders/${order.id}`);
  assert.equal(alicePaid.data.order.status, 'paid');
  assert.equal(alicePaid.data.order.payment.status, 'confirmed');
  const aliceOrders = await call(alice, 'GET', '/api/orders');
  assert.equal(aliceOrders.status, 200);
  assert.ok(aliceOrders.data.orders.some((o) => o.id === order.id), 'order in purchase history');
  ok('customer sees confirmed payment in profile purchase history');

  /* ------------------------------------------------------------------ delivery queue admin view */
  const queueList = await call(admin, 'GET', '/api/admin/delivery');
  assert.equal(queueList.status, 200, 'delivery queue list');
  assert.ok(Array.isArray(queueList.data.queue) && queueList.data.queue.some((q) => q.order_id === order.id));
  const queueRow = queueList.data.queue.find((q) => q.order_id === order.id);
  assert.ok(Array.isArray(queueRow.logs), 'queue list rows expose attempt logs');
  assert.ok(Array.isArray(queue[0].logs), 'order detail exposes delivery attempt logs');
  assert.ok(queueRow.order_number, 'queue row carries the order number');
  assert.equal(queueList.data.integrations.rcon.configured, false);
  ok('admin delivery endpoints expose queue and logs');

  /* ------------------------------------------------------------------ product CRUD */
  const createdProduct = await call(admin, 'POST', '/api/admin/products', {
    json: {
      name: 'Kit Teste Automatizado',
      subtitle: 'Produto criado pelo teste',
      category: 'extras',
      price_cents: 990,
      icon_key: vip.icon_key,
      accent: vip.accent,
      delivery_action: 'none',
      is_available: true,
      description: [{ title: 'Inclui', items: ['Item de teste'] }],
    },
  });
  assert.equal(createdProduct.status, 201, 'admin creates product');
  const testProduct = createdProduct.data.product;
  assert.equal(testProduct.price_cents, 990);

  const patched = await call(admin, 'PATCH', `/api/admin/products/${testProduct.id}`, {
    json: { price_cents: 1190, is_available: false },
  });
  assert.equal(patched.status, 200, 'admin updates product');
  assert.equal(patched.data.product.price_cents, 1190);
  assert.equal(patched.data.product.is_available, false);

  const storeAfter = await call(null, 'GET', '/api/store');
  assert.ok(!storeAfter.data.products.some((p) => p.slug === testProduct.slug), 'unavailable product hidden from storefront');

  const deleted = await call(admin, 'DELETE', `/api/admin/products/${testProduct.id}`);
  assert.equal(deleted.status, 200, 'admin deletes unused product');
  assert.equal(deleted.data.deleted, true);

  const usedDelete = await call(admin, 'DELETE', `/api/admin/products/${vip.id}`);
  assert.equal(usedDelete.status, 200, 'product with history archived instead of deleted');
  assert.equal(usedDelete.data.archived, true);
  const reEnable = await call(admin, 'PATCH', `/api/admin/products/${vip.id}`, { json: { is_available: true } });
  assert.equal(reEnable.status, 200);
  ok('product create/update/delete + archive protection verified on the backend');

  /* ------------------------------------------------------------------ settings + audit */
  const updatedSettings = await call(admin, 'PUT', '/api/admin/settings', {
    json: { store_name: 'PRESTIGE', java_address: 'play.prestige.test', delivery_auto: false },
  });
  assert.equal(updatedSettings.status, 200, 'admin updates settings');
  assert.equal(updatedSettings.data.settings.java_address, 'play.prestige.test');
  const badSetting = await call(admin, 'PUT', '/api/admin/settings', { json: { unknown_key: 'x' } });
  assert.equal(badSetting.status, 422, 'unknown setting rejected');

  const audit = await call(admin, 'GET', '/api/admin/audit?limit=100');
  assert.equal(audit.status, 200);
  const actions = audit.data.logs.map((row) => row.action);
  for (const expected of ['payment.manual_confirmed', 'payment.rejected', 'product.created', 'admin.created', 'settings.updated', 'customer.login_failed']) {
    assert.ok(actions.includes(expected), `audit contains ${expected}`);
  }
  const adminCreateAudit = audit.data.logs.find((row) => row.action === 'admin.created');
  assert.ok(!JSON.stringify(adminCreateAudit).includes('SuporteForte'), 'audit log never stores passwords');
  ok('settings update validates fields; audit trail captures every sensitive action without secrets');

  /* ------------------------------------------------------------------ customers admin */
  const customers = await call(admin, 'GET', '/api/admin/customers?q=alice');
  assert.equal(customers.status, 200);
  const aliceRow = customers.data.customers.find((c) => c.email === 'alice@prestige.test');
  assert.ok(aliceRow && aliceRow.orders_count === 1 && aliceRow.total_spent_cents === 250);
  const block = await call(admin, 'PATCH', `/api/admin/customers/${aliceRow.id}`, { json: { is_blocked: true } });
  assert.equal(block.status, 200);
  const blockedLogin = await call(new Session(), 'POST', '/api/login', {
    json: { email: 'alice@prestige.test', password: CUSTOMER_PASSWORD },
  });
  assert.equal(blockedLogin.status, 403, 'blocked customer cannot log in');
  const unblock = await call(admin, 'PATCH', `/api/admin/customers/${aliceRow.id}`, { json: { is_blocked: false } });
  assert.equal(unblock.status, 200);
  ok('admin customer list shows order totals and block/unblock is enforced');

  /* ------------------------------------------------------------------ profile + logout */
  const relogin = await call(alice, 'POST', '/api/login', {
    json: { email: 'alice@prestige.test', password: CUSTOMER_PASSWORD },
  });
  assert.equal(relogin.status, 200, 'customer can log in again after being unblocked');
  const profile = await call(alice, 'PATCH', '/api/me', { json: { display_name: 'Alice Silva', minecraft_username: 'Alice_New' } });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.customer.minecraft_username, 'Alice_New');
  const logout = await call(alice, 'POST', '/api/logout');
  assert.equal(logout.status, 200);
  const afterLogout = await call(alice, 'GET', '/api/me');
  assert.equal(afterLogout.data.customer, null, 'session revoked after logout');
  const adminLogout = await call(admin, 'POST', '/api/admin/auth/logout');
  assert.equal(adminLogout.status, 200);
  const adminAfter = await call(admin, 'GET', '/api/admin/overview');
  assert.equal(adminAfter.status, 401, 'admin session revoked after logout');
  ok('profile update + session revocation on logout');

  console.log(`\nPRESTIGE API test: ${passed} groups passed.`);
}

main()
  .then(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nPRESTIGE API test FAILED');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
