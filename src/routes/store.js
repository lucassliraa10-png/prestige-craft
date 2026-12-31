'use strict';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { all, get, run, tx, getSettings, getReceiptsDir } = require('../db');
const auth = require('../auth');
const { audit } = require('../services/audit');
const { serializeProduct, serializeOrderCustomer, publicSettings, CATEGORY_LABELS } = require('../serialize');
const u = require('../util');

const router = express.Router();
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
const MAX_PIXELS = 1200;

function listPublicProducts() {
  return all('SELECT * FROM products WHERE is_available = 1 ORDER BY sort_order ASC, name ASC');
}

router.get('/store', (req, res) => {
  const settings = getSettings();
  const products = listPublicProducts().map((row) => serializeProduct(row));
  const counts = new Map();
  for (const product of products) {
    if (product.category === 'extras') continue;
    counts.set(product.category, (counts.get(product.category) || 0) + 1);
  }
  const categories = Object.keys(CATEGORY_LABELS)
    .filter((key) => key !== 'extras' && counts.get(key))
    .map((key) => ({ key, label: CATEGORY_LABELS[key], count: counts.get(key) }));
  res.json({ settings: publicSettings(settings), products, categories });
});

router.get('/products', (req, res) => {
  res.json({ products: listPublicProducts().map((row) => serializeProduct(row)) });
});

function uniqueOrderNumber() {
  for (let i = 0; i < 8; i += 1) {
    const candidate = u.orderNumber();
    if (!get('SELECT id FROM orders WHERE order_number = ?', [candidate])) return candidate;
  }
  return 'PR-' + u.uuid().slice(0, 8).toUpperCase();
}

router.post('/orders', auth.requireCustomer, (req, res) => {
  if (!u.rateLimit(`order:${req.customer.id}`, 12, 10 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitos pedidos em sequência. Aguarde alguns minutos.');
  }
  const settings = getSettings();
  if (settings.store_open !== '1') {
    throw new u.HttpError(409, 'store_closed', 'A loja está temporariamente fechada para novos pedidos.');
  }

  const productKey = u.asString(req.body.product_id || req.body.product_slug, 80, { min: 1 });
  if (!productKey) throw new u.HttpError(422, 'invalid_product', 'Produto inválido.');
  const product = get('SELECT * FROM products WHERE id = ? OR slug = ?', [productKey, productKey]);
  if (!product) throw new u.HttpError(404, 'product_not_found', 'Produto não encontrado.');
  if (!product.is_available) throw new u.HttpError(409, 'product_unavailable', 'Este produto está esgotado no momento.');

  const rawUsername = String(req.body.minecraft_username || req.customer.minecraft_username || '').trim();
  if (!u.isValidMinecraftUsername(rawUsername)) {
    throw new u.HttpError(
      422,
      'invalid_minecraft_username',
      'Informe o nickname do Minecraft (3 a 16 caracteres entre letras, números e _).',
    );
  }

  const now = u.nowIso();
  const orderId = u.uuid();
  const orderNumber = uniqueOrderNumber();

  tx(() => {
    run(
      `INSERT INTO orders (id, order_number, user_id, minecraft_username, amount_cents, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [orderId, orderNumber, req.customer.id, rawUsername, product.price_cents, now, now],
    );
    run(
      `INSERT INTO order_items (id, order_id, product_id, product_name, unit_price_cents, quantity, delivery_action, delivery_status, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, 'pending', ?)`,
      [u.uuid(), orderId, product.id, product.name, product.price_cents, product.delivery_action, now],
    );
    run(
      `INSERT INTO payments (id, order_id, method, amount_cents, status, created_at, updated_at)
       VALUES (?, ?, 'pix_manual', ?, 'pending', ?, ?)`,
      [u.uuid(), orderId, product.price_cents, now, now],
    );
    if (!req.customer.minecraft_username) {
      run('UPDATE profiles SET minecraft_username = ?, updated_at = ? WHERE id = ?', [rawUsername, now, req.customer.id]);
    }
  });

  audit({
    req,
    actorType: 'customer',
    actor: req.customer,
    action: 'order.created',
    entityType: 'order',
    entityId: orderId,
    details: { order_number: orderNumber, product: product.name, amount_cents: product.price_cents },
  });

  const order = get('SELECT * FROM orders WHERE id = ?', [orderId]);
  res.status(201).json({ order: serializeOrderCustomer(order, { withPix: true, settings }) });
});

router.get('/orders', auth.requireCustomer, (req, res) => {
  const settings = getSettings();
  const orders = all('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [req.customer.id]);
  res.json({ orders: orders.map((order) => serializeOrderCustomer(order, { withPix: false, settings })) });
});

function loadOwnedOrder(req) {
  const order = get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!order) throw new u.HttpError(404, 'order_not_found', 'Pedido não encontrado.');
  if (order.user_id !== req.customer.id) throw new u.HttpError(403, 'forbidden', 'Você não tem acesso a este pedido.');
  return order;
}

router.get('/orders/:id', auth.requireCustomer, (req, res) => {
  const order = loadOwnedOrder(req);
  res.json({ order: serializeOrderCustomer(order, { withPix: true }) });
});

function detectReceiptType(buffer) {
  if (buffer.length < 10) return null;
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buffer.slice(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
  return null;
}

router.post(
  '/orders/:id/receipt',
  auth.requireCustomer,
  express.raw({ type: () => true, limit: MAX_RECEIPT_BYTES }),
  (req, res) => {
    if (!u.rateLimit(`receipt:${req.customer.id}`, 12, 10 * 60 * 1000)) {
      throw new u.HttpError(429, 'rate_limited', 'Muitos envios de comprovante. Aguarde alguns minutos.');
    }
    const order = loadOwnedOrder(req);
    if (!['pending', 'awaiting_verification'].includes(order.status)) {
      throw new u.HttpError(409, 'order_not_payable', 'Este pedido não aceita mais comprovantes.');
    }
    const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
    if (!payment || payment.status === 'confirmed') {
      throw new u.HttpError(409, 'payment_confirmed', 'O pagamento deste pedido já foi confirmado.');
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buffer.length) throw new u.HttpError(422, 'empty_file', 'Envie o arquivo do comprovante.');
    const kind = detectReceiptType(buffer);
    if (!kind) {
      throw new u.HttpError(415, 'unsupported_file', 'Formato não suportado. Envie PNG, JPG ou PDF (até 4 MB).');
    }

    const dir = path.join(getReceiptsDir(), order.id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const filename = `${u.uuid()}.${kind.ext}`;
    fs.writeFileSync(path.join(dir, filename), buffer, { mode: 0o600 });

    if (payment.receipt_file) {
      const oldPath = safeReceiptPath(payment.receipt_file);
      if (oldPath) {
        try {
          fs.unlinkSync(oldPath);
        } catch (_) {
          /* ignore */
        }
      }
    }

    const now = u.nowIso();
    tx(() => {
      run(
        `UPDATE payments SET status = 'awaiting_review', receipt_file = ?, receipt_mime = ?, receipt_uploaded_at = ?,
           rejection_reason = NULL, updated_at = ? WHERE id = ?`,
        [`${order.id}/${filename}`, kind.mime, now, now, payment.id],
      );
      run("UPDATE orders SET status = 'awaiting_verification', updated_at = ? WHERE id = ?", [now, order.id]);
    });

    audit({
      req,
      actorType: 'customer',
      actor: req.customer,
      action: 'order.receipt_uploaded',
      entityType: 'order',
      entityId: order.id,
      details: { order_number: order.order_number, mime: kind.mime, size: buffer.length },
    });

    const updated = get('SELECT * FROM orders WHERE id = ?', [order.id]);
    res.json({ order: serializeOrderCustomer(updated, { withPix: true }) });
  },
);

function safeReceiptPath(relativeFile) {
  if (!relativeFile) return null;
  const base = path.resolve(getReceiptsDir());
  const resolved = path.resolve(base, relativeFile);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

router.get('/receipts/:orderId', (req, res) => {
  const order = get('SELECT * FROM orders WHERE id = ?', [req.params.orderId]);
  if (!order) throw new u.HttpError(404, 'order_not_found', 'Pedido não encontrado.');
  const isOwner = req.customer && req.customer.id === order.user_id;
  const isAdmin = req.admin && (auth.hasPermission(req.admin, 'orders.manage') || auth.hasPermission(req.admin, 'payments.verify'));
  if (!isOwner && !isAdmin) throw new u.HttpError(403, 'forbidden', 'Você não tem acesso a este comprovante.');
  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  const filePath = safeReceiptPath(payment?.receipt_file);
  if (!filePath || !fs.existsSync(filePath)) throw new u.HttpError(404, 'receipt_not_found', 'Comprovante não encontrado.');
  const allowed = ['image/png', 'image/jpeg', 'application/pdf'];
  const mime = allowed.includes(payment.receipt_mime) ? payment.receipt_mime : 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `inline; filename="comprovante-${order.order_number}${path.extname(filePath)}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(fs.readFileSync(filePath));
});

module.exports = router;
