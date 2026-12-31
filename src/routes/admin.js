'use strict';

const express = require('express');
const { run, get, all, tx, getSettings, setSetting } = require('../db');
const auth = require('../auth');
const { audit } = require('../services/audit');
const { enqueueOrderDelivery, processQueue, retryQueueItem, rconPublicInfo } = require('../services/delivery');
const { presetOptions, isPresetKey } = require('../services/commands');
const { isEmailConfigured } = require('../services/mail');
const {
  serializeProduct,
  serializeOrderAdmin,
  serializePayment,
  PRODUCT_ICONS,
  PRODUCT_ACCENTS,
  PRODUCT_CATEGORIES,
  parseSections,
} = require('../serialize');
const u = require('../util');

const router = express.Router();

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

function kickoffQueue() {
  processQueue({ force: true }).catch(() => {});
}

/* ------------------------------------------------------------------ admin auth */

router.post('/auth/login', (req, res) => {
  const ip = u.clientIp(req);
  const email = u.normalizeEmail(req.body.email);
  if (!u.rateLimit(`admin-login:${ip}:${email}`, 6, 15 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas tentativas de acesso administrativo. Aguarde alguns minutos.');
  }
  if (!u.isValidEmail(email) || typeof req.body.password !== 'string') {
    throw new u.HttpError(401, 'invalid_credentials', 'Credenciais administrativas inválidas.');
  }
  const adminRow = get('SELECT * FROM admin_users WHERE email = ?', [email]);
  if (!adminRow || adminRow.is_active !== 1 || !auth.verifyPassword(req.body.password, adminRow.password_hash)) {
    audit({ req, actorType: 'admin', actor: { id: adminRow?.id || null, email }, action: 'admin.login_failed' });
    throw new u.HttpError(401, 'invalid_credentials', 'Credenciais administrativas inválidas.');
  }
  run('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?', [u.nowIso(), u.nowIso(), adminRow.id]);
  const session = auth.createSession('admin', adminRow.id, req, auth.ADMIN_SESSION_MS);
  auth.setSessionCookie(req, res, auth.COOKIE_ADMIN, session.token, auth.ADMIN_SESSION_MS);
  audit({ req, actorType: 'admin', actor: adminRow, action: 'admin.login', entityType: 'admin_user', entityId: adminRow.id });
  res.json({ admin: auth.publicAdmin(loadAdminWithPermissions(adminRow.id)) });
});

router.post('/auth/logout', (req, res) => {
  if (req.admin) {
    audit({ req, actorType: 'admin', actor: req.admin, action: 'admin.logout', entityType: 'admin_user', entityId: req.admin.id });
  }
  auth.destroySession(req, 'admin');
  auth.clearSessionCookie(req, res, auth.COOKIE_ADMIN);
  res.json({ ok: true });
});

router.get('/auth/me', (req, res) => {
  res.json({ admin: req.admin ? auth.publicAdmin(req.admin) : null });
});

function loadAdminWithPermissions(adminId) {
  const admin = get(
    `SELECT a.*, r.name AS role_name, r.is_system AS role_is_system
       FROM admin_users a JOIN admin_roles r ON r.id = a.role_id WHERE a.id = ?`,
    [adminId],
  );
  if (!admin) return null;
  admin.permissions = all('SELECT permission_key FROM admin_role_permissions WHERE role_id = ?', [admin.role_id]).map((row) => row.permission_key);
  return admin;
}

/* ------------------------------------------------- everything below requires admin */

router.use(auth.requireAdmin);

// Backend authorization for every privileged action: the admin must hold the
// specific permission granted by their role. Never rely on the UI hiding tabs.
const can = (permission) => auth.requirePermission(permission);

/* ------------------------------------------------------------------ overview */

router.get('/overview', can('overview.view'), (req, res) => {
  const settings = getSettings();
  const payments = all('SELECT amount_cents, status, verified_at, created_at FROM payments');
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  let revenueTotal = 0;
  let revenueToday = 0;
  let revenue30d = 0;
  let confirmedPayments = 0;
  let pendingPayments = 0;
  let awaitingReview = 0;
  let rejectedPayments = 0;
  for (const p of payments) {
    if (p.status === 'confirmed') {
      confirmedPayments += 1;
      revenueTotal += p.amount_cents;
      const verified = Date.parse(p.verified_at || p.created_at);
      if (verified >= startOfDay.getTime()) revenueToday += p.amount_cents;
      if (verified >= thirtyDaysAgo) revenue30d += p.amount_cents;
    } else if (p.status === 'pending' || p.status === 'awaiting_review') {
      pendingPayments += 1;
      if (p.status === 'awaiting_review') awaitingReview += 1;
    } else if (p.status === 'rejected') {
      rejectedPayments += 1;
    }
  }
  const totalCustomers = get('SELECT COUNT(*) AS c FROM profiles').c;
  const totalOrders = get('SELECT COUNT(*) AS c FROM orders').c;
  const ordersByStatus = all('SELECT status, COUNT(*) AS count FROM orders GROUP BY status');
  const queueStats = all('SELECT status, COUNT(*) AS count FROM delivery_queue GROUP BY status');
  const topProducts = all(
    `SELECT i.product_id, i.product_name, COUNT(*) AS units, SUM(i.unit_price_cents) AS revenue_cents
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status IN ('paid', 'delivered')
      GROUP BY i.product_id, i.product_name
      ORDER BY revenue_cents DESC LIMIT 6`,
  );
  const recentOrders = all(
    `SELECT o.id, o.order_number, o.status, o.amount_cents, o.minecraft_username, o.created_at,
            p.email AS customer_email,
            (SELECT product_name FROM order_items WHERE order_id = o.id LIMIT 1) AS product_name
       FROM orders o JOIN profiles p ON p.id = o.user_id
      ORDER BY o.created_at DESC LIMIT 8`,
  );
  const recentAudit = all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 6');

  res.json({
    stats: {
      revenue_total_cents: revenueTotal,
      revenue_today_cents: revenueToday,
      revenue_30d_cents: revenue30d,
      total_customers: totalCustomers,
      total_orders: totalOrders,
      confirmed_payments: confirmedPayments,
      pending_payments: pendingPayments,
      awaiting_review: awaitingReview,
      rejected_payments: rejectedPayments,
      orders_by_status: Object.fromEntries(ordersByStatus.map((r) => [r.status, r.count])),
      delivery_by_status: Object.fromEntries(queueStats.map((r) => [r.status, r.count])),
    },
    top_products: topProducts,
    recent_orders: recentOrders,
    recent_audit: recentAudit.map((row) => ({ ...row, details: safeJson(row.details) })),
    integrations: {
      rcon: rconPublicInfo(),
      webhook_configured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET),
      email_configured: isEmailConfigured(),
      delivery_auto: settings.delivery_auto === '1',
    },
  });
});

function safeJson(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch (_) {
    return null;
  }
}

/* ------------------------------------------------------------------ products */

function slugify(name) {
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

function validateSections(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw new u.HttpError(422, 'invalid_description', 'Descrição inválida.');
  if (input.length > 12) throw new u.HttpError(422, 'invalid_description', 'Máximo de 12 blocos de descrição.');
  return input.map((section) => {
    if (!section || typeof section !== 'object') throw new u.HttpError(422, 'invalid_description', 'Bloco de descrição inválido.');
    const title = section.title == null ? '' : u.asString(section.title, 60);
    const text = section.text == null ? '' : u.asString(section.text, 400);
    if (title === null || text === null) throw new u.HttpError(422, 'invalid_description', 'Bloco de descrição inválido.');
    let items = [];
    if (section.items != null) {
      if (!Array.isArray(section.items) || section.items.length > 10) {
        throw new u.HttpError(422, 'invalid_description', 'Lista de itens inválida.');
      }
      items = section.items.map((item) => {
        const clean = u.asString(item, 90);
        if (clean === null) throw new u.HttpError(422, 'invalid_description', 'Item de descrição inválido.');
        return clean;
      }).filter(Boolean);
    }
    if (!title && !text && !items.length) return null;
    return { title, text, items };
  }).filter(Boolean);
}

function validateProductInput(body, { partial }) {
  const out = {};
  const has = (key) => body[key] !== undefined;

  if (has('name') || !partial) {
    const name = u.asString(body.name, 50, { min: 2 });
    if (!name) throw new u.HttpError(422, 'invalid_name', 'Informe o nome do produto (2 a 50 caracteres).');
    out.name = name;
  }
  if (has('slug') || (!partial && body.slug)) {
    const slug = u.asString(body.slug, 50);
    if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      throw new u.HttpError(422, 'invalid_slug', 'Slug inválido. Use apenas letras minúsculas, números e hífen.');
    }
    out.slug = slug;
  }
  if (has('subtitle') || !partial) {
    const subtitle = body.subtitle == null || body.subtitle === '' ? '' : u.asString(body.subtitle, 90);
    if (subtitle === null) throw new u.HttpError(422, 'invalid_subtitle', 'Subtítulo inválido.');
    out.subtitle = subtitle;
  }
  if (has('category') || !partial) {
    if (!PRODUCT_CATEGORIES.includes(body.category)) {
      throw new u.HttpError(422, 'invalid_category', 'Categoria inválida.');
    }
    out.category = body.category;
  }
  if (has('price_cents') || !partial) {
    const price = Number(body.price_cents);
    if (!Number.isInteger(price) || price < 50 || price > 500000) {
      throw new u.HttpError(422, 'invalid_price', 'Preço inválido. Informe entre R$ 0,50 e R$ 5.000,00.');
    }
    out.price_cents = price;
  }
  if (has('icon_key') || !partial) {
    if (!PRODUCT_ICONS.includes(body.icon_key)) throw new u.HttpError(422, 'invalid_icon', 'Ícone inválido.');
    out.icon_key = body.icon_key;
  }
  if (has('accent') || !partial) {
    if (!PRODUCT_ACCENTS.includes(body.accent)) throw new u.HttpError(422, 'invalid_accent', 'Cor de destaque inválida.');
    out.accent = body.accent;
  }
  if (has('image_url')) {
    if (body.image_url == null || body.image_url === '') {
      out.image_url = null;
    } else {
      const url = u.asString(body.image_url, 400);
      if (!url || !/^https:\/\//i.test(url)) {
        throw new u.HttpError(422, 'invalid_image', 'A imagem deve ser uma URL https válida.');
      }
      out.image_url = url;
    }
  } else if (!partial) {
    out.image_url = null;
  }
  if (has('badge') || !partial) {
    const badge = body.badge == null || body.badge === '' ? null : u.asString(body.badge, 30);
    if (badge === null && body.badge != null && body.badge !== '') {
      throw new u.HttpError(422, 'invalid_badge', 'Selo inválido.');
    }
    out.badge = badge || null;
  }
  if (has('description') || !partial) {
    out.description = JSON.stringify(validateSections(body.description ?? []) || []);
  }
  if (has('delivery_action') || !partial) {
    if (!isPresetKey(body.delivery_action)) throw new u.HttpError(422, 'invalid_delivery_action', 'Comando de entrega inválido.');
    out.delivery_action = body.delivery_action;
  }
  if (has('is_available') || !partial) {
    out.is_available = body.is_available === undefined ? 1 : body.is_available ? 1 : 0;
  }
  if (has('sort_order') || !partial) {
    const order = Number(body.sort_order ?? 0);
    if (!Number.isInteger(order) || order < 0 || order > 999) {
      throw new u.HttpError(422, 'invalid_sort_order', 'Ordem de exibição inválida.');
    }
    out.sort_order = order;
  }
  return out;
}

function getProductRow(id) {
  const row = get('SELECT * FROM products WHERE id = ?', [id]);
  if (!row) throw new u.HttpError(404, 'product_not_found', 'Produto não encontrado.');
  return row;
}

router.get('/products', can('products.manage'), (req, res) => {
  res.json({
    products: all('SELECT * FROM products ORDER BY sort_order ASC, name ASC').map((row) => serializeProduct(row, { admin: true })),
    presets: presetOptions(),
    icons: PRODUCT_ICONS,
    accents: PRODUCT_ACCENTS,
    categories: PRODUCT_CATEGORIES,
  });
});

router.post('/products', can('products.manage'), (req, res) => {
  const data = validateProductInput(req.body || {}, { partial: false });
  let slug = data.slug || slugify(data.name);
  if (!slug) slug = 'kit-' + u.uuid().slice(0, 6);
  if (!data.slug) {
    let candidate = slug;
    let n = 2;
    while (get('SELECT id FROM products WHERE slug = ?', [candidate])) {
      candidate = `${slug}-${n}`;
      n += 1;
    }
    slug = candidate;
  } else if (get('SELECT id FROM products WHERE slug = ?', [slug])) {
    throw new u.HttpError(409, 'slug_taken', 'Já existe um produto com este slug.');
  }
  const id = u.uuid();
  const now = u.nowIso();
  run(
    `INSERT INTO products (id, slug, name, subtitle, category, price_cents, icon_key, accent, image_url, badge,
       description, delivery_action, is_available, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, slug, data.name, data.subtitle, data.category, data.price_cents, data.icon_key, data.accent,
      data.image_url, data.badge, data.description, data.delivery_action, data.is_available, data.sort_order, now, now],
  );
  audit({ req, actorType: 'admin', actor: req.admin, action: 'product.created', entityType: 'product', entityId: id, details: { name: data.name, price_cents: data.price_cents } });
  res.status(201).json({ product: serializeProduct(getProductRow(id), { admin: true }) });
});

router.patch('/products/:id', can('products.manage'), (req, res) => {
  const existing = getProductRow(req.params.id);
  const data = validateProductInput(req.body || {}, { partial: true });
  if (data.slug && data.slug !== existing.slug && get('SELECT id FROM products WHERE slug = ?', [data.slug])) {
    throw new u.HttpError(409, 'slug_taken', 'Já existe um produto com este slug.');
  }
  const keys = Object.keys(data);
  if (!keys.length) throw new u.HttpError(422, 'no_changes', 'Nenhuma alteração enviada.');
  const sets = keys.map((key) => `${key} = ?`);
  sets.push('updated_at = ?');
  run(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...keys.map((k) => data[k]), u.nowIso(), existing.id]);
  audit({ req, actorType: 'admin', actor: req.admin, action: 'product.updated', entityType: 'product', entityId: existing.id, details: { fields: keys } });
  res.json({ product: serializeProduct(getProductRow(existing.id), { admin: true }) });
});

router.delete('/products/:id', can('products.manage'), (req, res) => {
  const existing = getProductRow(req.params.id);
  const used = get('SELECT COUNT(*) AS c FROM order_items WHERE product_id = ?', [existing.id]).c;
  if (used > 0) {
    run('UPDATE products SET is_available = 0, updated_at = ? WHERE id = ?', [u.nowIso(), existing.id]);
    audit({ req, actorType: 'admin', actor: req.admin, action: 'product.archived', entityType: 'product', entityId: existing.id, details: { history: used } });
    return res.json({ archived: true, message: 'Produto possui pedidos no histórico e foi arquivado (indisponível na loja).' });
  }
  run('DELETE FROM products WHERE id = ?', [existing.id]);
  audit({ req, actorType: 'admin', actor: req.admin, action: 'product.deleted', entityType: 'product', entityId: existing.id });
  res.json({ deleted: true });
});

/* ------------------------------------------------------------------ customers */

router.get('/customers', can('customers.manage'), (req, res) => {
  const q = u.asString(req.query.q, 60) || '';
  const like = `%${q.toLowerCase()}%`;
  const rows = all(
    `SELECT p.id, p.email, p.display_name, p.minecraft_username, p.is_blocked, p.created_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = p.id) AS orders_count,
            (SELECT COALESCE(SUM(pay.amount_cents), 0) FROM payments pay JOIN orders o ON o.id = pay.order_id
               WHERE o.user_id = p.id AND pay.status = 'confirmed') AS total_spent_cents
       FROM profiles p
      WHERE ? = '' OR LOWER(p.email) LIKE ? OR LOWER(COALESCE(p.display_name, '')) LIKE ?
            OR LOWER(COALESCE(p.minecraft_username, '')) LIKE ?
      ORDER BY p.created_at DESC LIMIT 200`,
    [q, like, like, like],
  );
  res.json({ customers: rows.map((row) => ({ ...row, is_blocked: Boolean(row.is_blocked) })) });
});

router.get('/customers/:id', can('customers.manage'), (req, res) => {
  const profile = get('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
  if (!profile) throw new u.HttpError(404, 'customer_not_found', 'Cliente não encontrado.');
  const orders = all('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 60', [profile.id]);
  res.json({
    customer: {
      id: profile.id,
      email: profile.email,
      display_name: profile.display_name || '',
      minecraft_username: profile.minecraft_username || '',
      is_blocked: Boolean(profile.is_blocked),
      created_at: profile.created_at,
    },
    orders: orders.map((order) => ({
      id: order.id,
      order_number: order.order_number,
      status: order.status,
      minecraft_username: order.minecraft_username,
      amount_cents: order.amount_cents,
      created_at: order.created_at,
    })),
  });
});

router.patch('/customers/:id', can('customers.manage'), (req, res) => {
  const profile = get('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
  if (!profile) throw new u.HttpError(404, 'customer_not_found', 'Cliente não encontrado.');
  if (typeof req.body.is_blocked !== 'boolean') throw new u.HttpError(422, 'invalid_input', 'Informe is_blocked.');
  run('UPDATE profiles SET is_blocked = ?, updated_at = ? WHERE id = ?', [req.body.is_blocked ? 1 : 0, u.nowIso(), profile.id]);
  if (req.body.is_blocked) auth.invalidateActorSessions('customer', profile.id);
  audit({
    req,
    actorType: 'admin',
    actor: req.admin,
    action: req.body.is_blocked ? 'customer.blocked' : 'customer.unblocked',
    entityType: 'profile',
    entityId: profile.id,
    details: { email: profile.email },
  });
  res.json({ ok: true, is_blocked: req.body.is_blocked });
});

router.post('/customers/:id/reset-link', can('customers.manage'), (req, res) => {
  const profile = get('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
  if (!profile) throw new u.HttpError(404, 'customer_not_found', 'Cliente não encontrado.');
  const token = require('node:crypto').randomBytes(32).toString('hex');
  run(
    'INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
    [u.uuid(), profile.id, u.sha256(token), new Date(Date.now() + 30 * 60 * 1000).toISOString(), u.nowIso()],
  );
  audit({ req, actorType: 'admin', actor: req.admin, action: 'customer.reset_link_issued', entityType: 'profile', entityId: profile.id });
  res.json({ url: `${baseUrl(req)}/#/redefinir-senha?token=${token}`, expires_in_minutes: 30 });
});

/* ------------------------------------------------------------------ orders & payments */

router.get('/orders', can('orders.manage'), (req, res) => {
  const status = u.asString(req.query.status, 30) || '';
  const q = u.asString(req.query.q, 60) || '';
  const like = `%${q.toLowerCase()}%`;
  const rows = all(
    `SELECT o.id, o.order_number, o.status, o.amount_cents, o.minecraft_username, o.created_at, o.updated_at,
            p.email AS customer_email, p.display_name AS customer_name,
            (SELECT status FROM payments WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1) AS payment_status,
            (SELECT product_name FROM order_items WHERE order_id = o.id LIMIT 1) AS product_name,
            (SELECT COUNT(*) FROM delivery_queue q WHERE q.order_id = o.id AND q.status = 'delivered') AS delivery_delivered,
            (SELECT COUNT(*) FROM delivery_queue q WHERE q.order_id = o.id AND q.status IN ('pending', 'processing')) AS delivery_pending,
            (SELECT COUNT(*) FROM delivery_queue q WHERE q.order_id = o.id AND q.status = 'failed') AS delivery_failed
       FROM orders o JOIN profiles p ON p.id = o.user_id
      WHERE (? = '' OR o.status = ?)
        AND (? = '' OR LOWER(o.order_number) LIKE ? OR LOWER(p.email) LIKE ? OR LOWER(o.minecraft_username) LIKE ?)
      ORDER BY o.created_at DESC LIMIT 200`,
    [status, status, q, like, like, like],
  );
  res.json({ orders: rows });
});

function getOrderRow(id) {
  const order = get('SELECT * FROM orders WHERE id = ?', [id]);
  if (!order) throw new u.HttpError(404, 'order_not_found', 'Pedido não encontrado.');
  return order;
}

router.get('/orders/:id', can('orders.manage'), (req, res) => {
  const order = getOrderRow(req.params.id);
  res.json({ order: serializeOrderAdmin(order.id) });
});

router.post('/orders/:id/confirm-payment', can('payments.verify'), (req, res) => {
  const order = getOrderRow(req.params.id);
  if (order.status === 'cancelled') throw new u.HttpError(409, 'order_cancelled', 'Pedido cancelado não pode ser confirmado.');
  if (order.status === 'paid' || order.status === 'delivered') {
    throw new u.HttpError(409, 'already_confirmed', 'O pagamento deste pedido já foi confirmado.');
  }
  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  if (!payment) throw new u.HttpError(404, 'payment_not_found', 'Pagamento não encontrado.');
  if (payment.status === 'confirmed') throw new u.HttpError(409, 'already_confirmed', 'Pagamento já confirmado.');
  const now = u.nowIso();
  tx(() => {
    run(
      `UPDATE payments SET status = 'confirmed', verified_at = ?, verified_by = ?, rejection_reason = NULL, updated_at = ? WHERE id = ?`,
      [now, req.admin.id, now, payment.id],
    );
    run("UPDATE orders SET status = 'paid', updated_at = ? WHERE id = ?", [now, order.id]);
  });
  const queued = enqueueOrderDelivery(order.id);
  audit({
    req,
    actorType: 'admin',
    actor: req.admin,
    action: 'payment.manual_confirmed',
    entityType: 'order',
    entityId: order.id,
    details: { order_number: order.order_number, amount_cents: order.amount_cents, queued_items: queued },
  });
  kickoffQueue();
  res.json({ order: serializeOrderAdmin(order.id), queued_items: queued, delivery_auto: getSettings().delivery_auto === '1' });
});

router.post('/orders/:id/reject-payment', can('payments.verify'), (req, res) => {
  const order = getOrderRow(req.params.id);
  const reason = u.asString(req.body.reason, 200) || 'Comprovante não reconhecido pela administração.';
  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  if (!payment) throw new u.HttpError(404, 'payment_not_found', 'Pagamento não encontrado.');
  if (payment.status === 'confirmed') throw new u.HttpError(409, 'already_confirmed', 'Pagamento já confirmado não pode ser recusado.');
  const now = u.nowIso();
  tx(() => {
    run(
      `UPDATE payments SET status = 'rejected', verified_at = ?, verified_by = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`,
      [now, req.admin.id, reason, now, payment.id],
    );
    run("UPDATE orders SET status = 'pending', updated_at = ? WHERE id = ?", [now, order.id]);
  });
  audit({
    req,
    actorType: 'admin',
    actor: req.admin,
    action: 'payment.rejected',
    entityType: 'order',
    entityId: order.id,
    details: { order_number: order.order_number, reason },
  });
  res.json({ order: serializeOrderAdmin(order.id) });
});

router.post('/orders/:id/cancel', can('orders.manage'), (req, res) => {
  const order = getOrderRow(req.params.id);
  if (!['pending', 'awaiting_verification'].includes(order.status)) {
    throw new u.HttpError(409, 'cannot_cancel', 'Somente pedidos aguardando pagamento podem ser cancelados.');
  }
  const reason = u.asString(req.body.reason, 200) || 'Pedido cancelado pela administração.';
  const now = u.nowIso();
  tx(() => {
    run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [now, order.id]);
    run(
      `UPDATE payments SET status = 'rejected', rejection_reason = ?, updated_at = ? WHERE order_id = ? AND status != 'confirmed'`,
      [reason, now, order.id],
    );
  });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'order.cancelled', entityType: 'order', entityId: order.id, details: { order_number: order.order_number, reason } });
  res.json({ order: serializeOrderAdmin(order.id) });
});

router.post('/orders/:id/retry-delivery', can('delivery.manage'), async (req, res) => {
  const order = getOrderRow(req.params.id);
  const failed = all("SELECT * FROM delivery_queue WHERE order_id = ? AND status = 'failed'", [order.id]);
  if (!failed.length) throw new u.HttpError(409, 'nothing_to_retry', 'Nenhuma entrega falha para reenviar neste pedido.');
  for (const item of failed) retryQueueItem(item.id, { resetAttempts: true });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'delivery.retry_requested', entityType: 'order', entityId: order.id, details: { items: failed.length } });
  await processQueue({ force: true }).catch(() => {});
  res.json({ order: serializeOrderAdmin(order.id) });
});

/* ------------------------------------------------------------------ delivery queue */

router.get('/delivery', can('delivery.manage'), (req, res) => {
  const status = u.asString(req.query.status, 30) || '';
  const rows = all(
    `SELECT q.*, o.order_number, o.status AS order_status, p.email AS customer_email
       FROM delivery_queue q
       JOIN orders o ON o.id = q.order_id
       JOIN profiles p ON p.id = o.user_id
      WHERE (? = '' OR q.status = ?)
      ORDER BY q.created_at DESC LIMIT 200`,
    [status, status],
  );
  const accessible = rows.map((row) => ({
    ...row,
    logs: all('SELECT * FROM delivery_logs WHERE queue_id = ? ORDER BY created_at DESC LIMIT 10', [row.id]),
  }));
  res.json({
    queue: accessible,
    integrations: { rcon: rconPublicInfo(), delivery_auto: getSettings().delivery_auto === '1' },
  });
});

router.post('/delivery/process', can('delivery.manage'), async (req, res) => {
  const result = await processQueue({ force: true });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'delivery.process_run', details: result });
  res.json(result);
});

router.post('/delivery/:id/retry', can('delivery.manage'), async (req, res) => {
  const item = get('SELECT * FROM delivery_queue WHERE id = ?', [req.params.id]);
  if (!item) throw new u.HttpError(404, 'queue_item_not_found', 'Item de entrega não encontrado.');
  if (item.status === 'delivered') throw new u.HttpError(409, 'already_delivered', 'Esta entrega já foi concluída.');
  retryQueueItem(item.id, { resetAttempts: true });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'delivery.item_retry', entityType: 'delivery_queue', entityId: item.id });
  await processQueue({ force: true }).catch(() => {});
  const updated = get(
    `SELECT q.*, o.order_number, o.status AS order_status, p.email AS customer_email
       FROM delivery_queue q JOIN orders o ON o.id = q.order_id JOIN profiles p ON p.id = o.user_id WHERE q.id = ?`,
    [item.id],
  );
  res.json({
    item: { ...updated, logs: all('SELECT * FROM delivery_logs WHERE queue_id = ? ORDER BY created_at DESC LIMIT 20', [item.id]) },
  });
});

/* ------------------------------------------------------------------ roles & admins */

router.get('/permissions', can('roles.manage'), (req, res) => {
  res.json({ permissions: auth.listPermissions() });
});

function validatePermissionList(perms) {
  if (!Array.isArray(perms)) throw new u.HttpError(422, 'invalid_permissions', 'Lista de permissões inválida.');
  const known = new Set(auth.PERMISSIONS.map((p) => p.key));
  const clean = [...new Set(perms.map((p) => String(p)))];
  for (const perm of clean) {
    if (!known.has(perm)) throw new u.HttpError(422, 'invalid_permissions', `Permissão desconhecida: ${perm}`);
  }
  return clean;
}

function serializeRole(row) {
  const perms = all('SELECT permission_key FROM admin_role_permissions WHERE role_id = ? ORDER BY permission_key ASC', [row.id]).map((p) => p.permission_key);
  const count = get('SELECT COUNT(*) AS c FROM admin_users WHERE role_id = ?', [row.id]).c;
  return { key: row.id, label: row.name, description: row.description || '', is_system: Boolean(row.is_system), permissions: perms, admins_count: count };
}

router.get('/roles', can('roles.manage'), (req, res) => {
  const rows = all('SELECT * FROM admin_roles ORDER BY is_system DESC, name ASC');
  res.json({ roles: rows.map(serializeRole) });
});

router.post('/roles', can('roles.manage'), (req, res) => {
  const name = u.asString(req.body.name, 40, { min: 2 });
  if (!name) throw new u.HttpError(422, 'invalid_name', 'Informe um nome para o cargo (2 a 40 caracteres).');
  const description = req.body.description == null ? '' : u.asString(req.body.description, 120) ?? '';
  const permissions = validatePermissionList(req.body.permissions || []);
  if (!permissions.length) throw new u.HttpError(422, 'invalid_permissions', 'Selecione ao menos uma permissão.');
  if (get('SELECT id FROM admin_roles WHERE LOWER(name) = LOWER(?)', [name])) {
    throw new u.HttpError(409, 'role_exists', 'Já existe um cargo com este nome.');
  }
  const id = 'role-' + u.uuid().slice(0, 8);
  const now = u.nowIso();
  tx(() => {
    run('INSERT INTO admin_roles (id, name, description, is_system, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)', [id, name, description, now, now]);
    for (const permission of permissions) run('INSERT INTO admin_role_permissions (role_id, permission_key) VALUES (?, ?)', [id, permission]);
  });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'role.created', entityType: 'role', entityId: id, details: { name, permissions } });
  res.status(201).json({ role: serializeRole(get('SELECT * FROM admin_roles WHERE id = ?', [id])) });
});

router.patch('/roles/:id', can('roles.manage'), (req, res) => {
  const role = get('SELECT * FROM admin_roles WHERE id = ?', [req.params.id]);
  if (!role) throw new u.HttpError(404, 'role_not_found', 'Cargo não encontrado.');
  if (role.is_system) throw new u.HttpError(409, 'system_role', 'Cargos do sistema não podem ser alterados.');
  let name = role.name;
  if (req.body.name !== undefined) {
    name = u.asString(req.body.name, 40, { min: 2 });
    if (!name) throw new u.HttpError(422, 'invalid_name', 'Informe um nome para o cargo (2 a 40 caracteres).');
    if (get('SELECT id FROM admin_roles WHERE LOWER(name) = LOWER(?) AND id != ?', [name, role.id])) {
      throw new u.HttpError(409, 'role_exists', 'Já existe um cargo com este nome.');
    }
  }
  const description = req.body.description === undefined ? role.description || '' : u.asString(req.body.description, 120) ?? '';
  const permissions = req.body.permissions === undefined ? null : validatePermissionList(req.body.permissions);
  if (permissions && !permissions.length) throw new u.HttpError(422, 'invalid_permissions', 'Selecione ao menos uma permissão.');
  tx(() => {
    run('UPDATE admin_roles SET name = ?, description = ?, updated_at = ? WHERE id = ?', [name, description, u.nowIso(), role.id]);
    if (permissions) {
      run('DELETE FROM admin_role_permissions WHERE role_id = ?', [role.id]);
      for (const permission of permissions) run('INSERT INTO admin_role_permissions (role_id, permission_key) VALUES (?, ?)', [role.id, permission]);
    }
  });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'role.updated', entityType: 'role', entityId: role.id, details: { name, permissions } });
  res.json({ role: serializeRole(get('SELECT * FROM admin_roles WHERE id = ?', [role.id])) });
});

router.delete('/roles/:id', can('roles.manage'), (req, res) => {
  const role = get('SELECT * FROM admin_roles WHERE id = ?', [req.params.id]);
  if (!role) throw new u.HttpError(404, 'role_not_found', 'Cargo não encontrado.');
  if (role.is_system) throw new u.HttpError(409, 'system_role', 'Cargos do sistema não podem ser removidos.');
  const inUse = get('SELECT COUNT(*) AS c FROM admin_users WHERE role_id = ?', [role.id]).c;
  if (inUse > 0) throw new u.HttpError(409, 'role_in_use', 'Este cargo está atribuído a administradores. Reatribua-os antes de remover.');
  tx(() => {
    run('DELETE FROM admin_role_permissions WHERE role_id = ?', [role.id]);
    run('DELETE FROM admin_roles WHERE id = ?', [role.id]);
  });
  audit({ req, actorType: 'admin', actor: req.admin, action: 'role.deleted', entityType: 'role', entityId: role.id, details: { name: role.name } });
  res.json({ deleted: true });
});

router.get('/admins', can('roles.manage'), (req, res) => {
  const rows = all(
    `SELECT a.id, a.email, a.name, a.role_id, a.is_active, a.last_login_at, a.created_at, r.name AS role_name
       FROM admin_users a JOIN admin_roles r ON r.id = a.role_id ORDER BY a.created_at ASC`,
  );
  res.json({
    admins: rows.map((row) => ({
      id: row.id, email: row.email, name: row.name || '', role_id: row.role_id, role_name: row.role_name,
      is_active: Boolean(row.is_active), last_login_at: row.last_login_at || null, created_at: row.created_at,
    })),
  });
});

router.post('/admins', can('roles.manage'), (req, res) => {
  const email = u.normalizeEmail(req.body.email);
  if (!u.isValidEmail(email)) throw new u.HttpError(422, 'invalid_email', 'Informe um e-mail válido.');
  const name = req.body.name == null ? '' : u.asString(req.body.name, 60) ?? '';
  const password = req.body.password;
  const pwError = u.validatePassword(password, { min: 10 });
  if (pwError) throw new u.HttpError(422, 'invalid_password', pwError);
  const role = get('SELECT * FROM admin_roles WHERE id = ?', [String(req.body.role_id || '')]);
  if (!role) throw new u.HttpError(422, 'invalid_role', 'Cargo inválido.');
  if (get('SELECT id FROM admin_users WHERE email = ?', [email])) {
    throw new u.HttpError(409, 'admin_exists', 'Já existe um administrador com este e-mail.');
  }
  const id = u.uuid();
  run(
    'INSERT INTO admin_users (id, email, name, password_hash, role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [id, email, name, auth.hashPassword(password), role.id, u.nowIso(), u.nowIso()],
  );
  audit({ req, actorType: 'admin', actor: req.admin, action: 'admin.created', entityType: 'admin_user', entityId: id, details: { email, role: role.id } });
  res.status(201).json({
    admin: { id, email, name, role_id: role.id, role_name: role.name, is_active: true },
  });
});

function activeManagers() {
  return all(
    `SELECT a.id FROM admin_users a JOIN admin_role_permissions p ON p.role_id = a.role_id
      WHERE a.is_active = 1 AND p.permission_key = 'roles.manage'`,
  );
}

router.patch('/admins/:id', can('roles.manage'), (req, res) => {
  const target = get('SELECT * FROM admin_users WHERE id = ?', [req.params.id]);
  if (!target) throw new u.HttpError(404, 'admin_not_found', 'Administrador não encontrado.');
  const updates = [];
  const params = [];
  if (req.body.name !== undefined) {
    updates.push('name = ?');
    params.push(u.asString(req.body.name, 60) ?? '');
  }
  if (req.body.role_id !== undefined) {
    if (target.id === req.admin.id) throw new u.HttpError(409, 'self_edit', 'Você não pode alterar o próprio cargo.');
    const role = get('SELECT * FROM admin_roles WHERE id = ?', [String(req.body.role_id)]);
    if (!role) throw new u.HttpError(422, 'invalid_role', 'Cargo inválido.');
    updates.push('role_id = ?');
    params.push(role.id);
  }
  if (req.body.is_active !== undefined) {
    if (typeof req.body.is_active !== 'boolean') throw new u.HttpError(422, 'invalid_input', 'is_active deve ser booleano.');
    if (target.id === req.admin.id && !req.body.is_active) {
      throw new u.HttpError(409, 'self_disable', 'Você não pode desativar o próprio acesso.');
    }
    updates.push('is_active = ?');
    params.push(req.body.is_active ? 1 : 0);
  }
  if (req.body.password !== undefined) {
    const pwError = u.validatePassword(req.body.password, { min: 10 });
    if (pwError) throw new u.HttpError(422, 'invalid_password', pwError);
    updates.push('password_hash = ?');
    params.push(auth.hashPassword(req.body.password));
    if (target.id !== req.admin.id) auth.invalidateActorSessions('admin', target.id);
  }
  if (!updates.length) throw new u.HttpError(422, 'no_changes', 'Nenhuma alteração enviada.');
  updates.push('updated_at = ?');
  params.push(u.nowIso(), target.id);
  run(`UPDATE admin_users SET ${updates.join(', ')} WHERE id = ?`, params);

  const managers = activeManagers();
  if (!managers.length) throw new u.HttpError(409, 'last_manager', 'É necessário manter ao menos um administrador ativo com a permissão de gerenciar cargos.');
  if (req.body.is_active === false) auth.invalidateActorSessions('admin', target.id);

  audit({ req, actorType: 'admin', actor: req.admin, action: 'admin.updated', entityType: 'admin_user', entityId: target.id, details: { fields: Object.keys(req.body) } });
  const updated = get(
    `SELECT a.id, a.email, a.name, a.role_id, a.is_active, a.created_at, r.name AS role_name
       FROM admin_users a JOIN admin_roles r ON r.id = a.role_id WHERE a.id = ?`,
    [target.id],
  );
  res.json({ admin: { ...updated, is_active: Boolean(updated.is_active) } });
});

/* ------------------------------------------------------------------ audit logs */

router.get('/audit', can('audit.view'), (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 300);
  const actorType = u.asString(req.query.actor_type, 20) || '';
  const action = u.asString(req.query.action, 60) || '';
  const rows = all(
    `SELECT * FROM audit_logs
      WHERE (? = '' OR actor_type = ?) AND (? = '' OR action LIKE ?)
      ORDER BY created_at DESC LIMIT ?`,
    [actorType, actorType, action, `%${action}%`, limit],
  );
  res.json({ logs: rows.map((row) => ({ ...row, details: safeJson(row.details) })), failed_logins_visible: true });
});

/* ------------------------------------------------------------------ settings */

router.get('/settings', can('settings.manage'), (req, res) => {
  res.json({
    settings: getSettings(),
    integrations: {
      rcon: rconPublicInfo(),
      webhook_configured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET),
      email_configured: isEmailConfigured(),
    },
  });
});

router.put('/settings', can('settings.manage'), (req, res) => {
  const body = req.body || {};
  const allowed = new Set([
    'store_name', 'store_open', 'pix_key', 'pix_receiver_name', 'java_address', 'bedrock_address',
    'bedrock_port', 'support_email', 'support_discord', 'delivery_auto',
  ]);
  const updates = {};
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw new u.HttpError(422, 'invalid_field', `Campo não permitido: ${key}`);
  }
  if (body.store_name !== undefined) {
    const v = u.asString(body.store_name, 40, { min: 2 });
    if (!v) throw new u.HttpError(422, 'invalid_store_name', 'Nome da loja inválido.');
    updates.store_name = v;
  }
  if (body.store_open !== undefined) updates.store_open = body.store_open ? '1' : '0';
  if (body.pix_key !== undefined) {
    const v = u.asString(body.pix_key, 140, { min: 5 });
    if (!v) throw new u.HttpError(422, 'invalid_pix_key', 'Chave PIX inválida.');
    updates.pix_key = v;
  }
  if (body.pix_receiver_name !== undefined) {
    const v = u.asString(body.pix_receiver_name, 80, { min: 2 });
    if (!v) throw new u.HttpError(422, 'invalid_pix_receiver', 'Nome do recebedor inválido.');
    updates.pix_receiver_name = v;
  }
  if (body.java_address !== undefined) {
    const v = u.asString(body.java_address, 100, { min: 3 });
    if (!v) throw new u.HttpError(422, 'invalid_java_address', 'Endereço Java inválido.');
    updates.java_address = v;
  }
  if (body.bedrock_address !== undefined) {
    const v = u.asString(body.bedrock_address, 100, { min: 3 });
    if (!v) throw new u.HttpError(422, 'invalid_bedrock_address', 'Endereço Bedrock inválido.');
    updates.bedrock_address = v;
  }
  if (body.bedrock_port !== undefined) {
    const port = Number(body.bedrock_port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new u.HttpError(422, 'invalid_bedrock_port', 'Porta inválida.');
    updates.bedrock_port = port;
  }
  if (body.support_email !== undefined) {
    const v = body.support_email === '' ? '' : u.normalizeEmail(body.support_email);
    if (v && !u.isValidEmail(v)) throw new u.HttpError(422, 'invalid_support_email', 'E-mail de suporte inválido.');
    updates.support_email = v;
  }
  if (body.support_discord !== undefined) {
    updates.support_discord = u.asString(body.support_discord, 120) ?? '';
  }
  if (body.delivery_auto !== undefined) updates.delivery_auto = body.delivery_auto ? '1' : '0';

  const keys = Object.keys(updates);
  if (!keys.length) throw new u.HttpError(422, 'no_changes', 'Nenhuma alteração enviada.');
  for (const key of keys) setSetting(key, updates[key]);
  audit({ req, actorType: 'admin', actor: req.admin, action: 'settings.updated', details: { fields: keys } });
  res.json({ settings: getSettings() });
});

module.exports = router;
