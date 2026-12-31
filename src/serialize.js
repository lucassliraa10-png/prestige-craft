'use strict';

const { get, all, getSettings } = require('./db');

const PRODUCT_ICONS = ['diamond', 'sword', 'crown', 'emerald', 'flame', 'star', 'shield', 'chest'];
const PRODUCT_ACCENTS = ['gold', 'diamond', 'amethyst', 'redstone'];
const PRODUCT_CATEGORIES = ['kits', 'vantagens', 'extras'];
const CATEGORY_LABELS = { kits: 'Kits', vantagens: 'Vantagens', extras: 'Extras' };

function parseSections(json) {
  try {
    const parsed = JSON.parse(json || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((section) => section && typeof section === 'object')
      .slice(0, 12)
      .map((section) => ({
        title: typeof section.title === 'string' ? section.title.slice(0, 60) : '',
        text: typeof section.text === 'string' ? section.text.slice(0, 400) : '',
        items: Array.isArray(section.items)
          ? section.items.filter((i) => typeof i === 'string').slice(0, 10).map((i) => i.slice(0, 90))
          : [],
      }));
  } catch (_) {
    return [];
  }
}

function serializeProduct(row, { admin = false } = {}) {
  const base = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    subtitle: row.subtitle || '',
    category: row.category,
    category_label: CATEGORY_LABELS[row.category] || row.category,
    price_cents: row.price_cents,
    icon_key: row.icon_key,
    accent: row.accent,
    image_url: row.image_url || null,
    badge: row.badge || null,
    description: parseSections(row.description),
    is_available: Boolean(row.is_available),
    sort_order: row.sort_order,
  };
  if (admin) {
    base.delivery_action = row.delivery_action;
    base.created_at = row.created_at;
    base.updated_at = row.updated_at;
  }
  return base;
}

function publicSettings(settings) {
  const s = settings || getSettings();
  return {
    store_name: s.store_name,
    store_open: s.store_open === '1',
    pix_key: s.pix_key,
    pix_receiver_name: s.pix_receiver_name,
    java_address: s.java_address,
    bedrock_address: s.bedrock_address,
    bedrock_port: s.bedrock_port,
    support_email: s.support_email || '',
    support_discord: s.support_discord || '',
    delivery_auto: s.delivery_auto === '1',
  };
}

function serializePayment(payment, { admin = false } = {}) {
  if (!payment) return null;
  const base = {
    id: payment.id,
    method: payment.method,
    amount_cents: payment.amount_cents,
    status: payment.status,
    receipt_uploaded_at: payment.receipt_uploaded_at || null,
    verified_at: payment.verified_at || null,
    rejection_reason: payment.rejection_reason || null,
    has_receipt: Boolean(payment.receipt_file),
  };
  if (admin) {
    base.provider = payment.provider || null;
    base.provider_tx_id = payment.provider_tx_id || null;
    base.verified_by = payment.verified_by || null;
    base.created_at = payment.created_at;
  }
  return base;
}

function orderItems(orderId) {
  return all(
    `SELECT i.*, p.slug AS product_slug, p.icon_key, p.accent, p.subtitle, p.badge, p.image_url
       FROM order_items i
       LEFT JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ?
      ORDER BY i.created_at ASC`,
    [orderId],
  );
}

function serializeOrderCustomer(order, { withPix = false, settings = null } = {}) {
  const items = orderItems(order.id);
  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  const s = settings || getSettings();
  const first = items[0] || {};
  const awaiting = ['pending', 'awaiting_verification'].includes(order.status);
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    minecraft_username: order.minecraft_username,
    amount_cents: order.amount_cents,
    created_at: order.created_at,
    updated_at: order.updated_at,
    product: {
      id: first.product_id || null,
      name: first.product_name || 'Item',
      slug: first.product_slug || null,
      subtitle: first.subtitle || '',
      icon_key: first.icon_key || 'diamond',
      accent: first.accent || 'gold',
      badge: first.badge || null,
      image_url: first.image_url || null,
    },
    items: items.map((item) => ({
      id: item.id,
      product_name: item.product_name,
      unit_price_cents: item.unit_price_cents,
      quantity: item.quantity,
      delivery_status: item.delivery_status,
    })),
    payment: serializePayment(payment),
    pix: withPix && awaiting ? { key: s.pix_key, receiver: s.pix_receiver_name, amount_cents: order.amount_cents } : null,
  };
}

function serializeOrderAdmin(orderId) {
  const order = get(
    `SELECT o.*, p.email AS customer_email, p.display_name AS customer_name, p.minecraft_username AS customer_mc
       FROM orders o JOIN profiles p ON p.id = o.user_id WHERE o.id = ?`,
    [orderId],
  );
  if (!order) return null;
  const items = orderItems(order.id);
  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  const queue = all('SELECT * FROM delivery_queue WHERE order_id = ? ORDER BY created_at ASC', [order.id]);
  const verifier = payment && payment.verified_by
    ? get('SELECT email, name FROM admin_users WHERE id = ?', [payment.verified_by])
    : null;

  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    minecraft_username: order.minecraft_username,
    amount_cents: order.amount_cents,
    created_at: order.created_at,
    updated_at: order.updated_at,
    customer: {
      id: order.user_id,
      email: order.customer_email,
      display_name: order.customer_name || '',
      minecraft_username: order.customer_mc || '',
    },
    items: items.map((item) => ({
      id: item.id,
      product_id: item.product_id,
      product_name: item.product_name,
      unit_price_cents: item.unit_price_cents,
      quantity: item.quantity,
      delivery_action: item.delivery_action,
      delivery_status: item.delivery_status,
    })),
    payment: payment
      ? {
          ...serializePayment(payment, { admin: true }),
          verified_by_email: verifier ? verifier.email : null,
        }
      : null,
    delivery: queue.map((item) => ({
      id: item.id,
      order_item_id: item.order_item_id,
      minecraft_username: item.minecraft_username,
      delivery_action: item.delivery_action,
      status: item.status,
      attempts: item.attempts,
      max_attempts: item.max_attempts,
      last_error: item.last_error || null,
      next_attempt_at: item.next_attempt_at || null,
      delivered_at: item.delivered_at || null,
      created_at: item.created_at,
      logs: all('SELECT * FROM delivery_logs WHERE queue_id = ? ORDER BY created_at ASC LIMIT 30', [item.id]),
    })),
  };
}

module.exports = {
  PRODUCT_ICONS,
  PRODUCT_ACCENTS,
  PRODUCT_CATEGORIES,
  CATEGORY_LABELS,
  parseSections,
  serializeProduct,
  publicSettings,
  serializePayment,
  serializeOrderCustomer,
  serializeOrderAdmin,
};
