'use strict';

/**
 * Payment provider webhook (secure, opt-in).
 *
 * Contract: POST /api/webhooks/payments/:provider
 *   Headers: x-prestige-signature: hex HMAC-SHA256(rawBody, PAYMENT_WEBHOOK_SECRET)
 *   Body:    { event: "payment.approved" | "payment.rejected",
 *              order_number | order_id, transaction_id, amount_cents }
 *   The payment is confirmed ONLY when the signature is valid AND the informed amount matches the
 *   order amount. If PAYMENT_WEBHOOK_SECRET is not configured the endpoint refuses every request.
 */

const express = require('express');
const crypto = require('node:crypto');
const { run, get, tx } = require('../db');
const { audit } = require('../services/audit');
const { enqueueOrderDelivery } = require('../services/delivery');
const u = require('../util');

const router = express.Router();

function verifySignature(rawBody, signature) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret || typeof signature !== 'string') return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  let provided;
  try {
    provided = Buffer.from(signature.trim(), 'hex');
  } catch (_) {
    return false;
  }
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

router.post('/payments/:provider', (req, res) => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) {
    throw new u.HttpError(503, 'webhook_not_configured', 'Integração de pagamento automática não configurada.');
  }
  const provider = u.asString(req.params.provider, 40, { min: 2 });
  if (!provider || !/^[a-z0-9_-]+$/i.test(provider)) {
    throw new u.HttpError(400, 'invalid_provider', 'Provedor inválido.');
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifySignature(rawBody, req.headers['x-prestige-signature'])) {
    audit({ req, actorType: 'system', action: 'webhook.invalid_signature', details: { provider } });
    throw new u.HttpError(401, 'invalid_signature', 'Assinatura inválida.');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (_) {
    throw new u.HttpError(400, 'invalid_payload', 'Payload inválido.');
  }

  const event = payload.event;
  const transactionId = u.asString(payload.transaction_id, 120, { min: 1 });
  const amount = Number(payload.amount_cents);
  if (!['payment.approved', 'payment.rejected'].includes(event) || !transactionId || !Number.isInteger(amount)) {
    throw new u.HttpError(422, 'invalid_event', 'Evento de pagamento inválido.');
  }

  let order = null;
  if (payload.order_id) order = get('SELECT * FROM orders WHERE id = ?', [String(payload.order_id)]);
  else if (payload.order_number) order = get('SELECT * FROM orders WHERE order_number = ?', [String(payload.order_number)]);
  if (!order) throw new u.HttpError(404, 'order_not_found', 'Pedido não encontrado.');
  if (amount !== order.amount_cents) {
    audit({
      req,
      actorType: 'system',
      action: 'webhook.amount_mismatch',
      entityType: 'order',
      entityId: order.id,
      details: { provider, informed: amount, expected: order.amount_cents, transaction_id: transactionId },
    });
    throw new u.HttpError(422, 'amount_mismatch', 'Valor divergente do pedido.');
  }

  const payment = get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
  if (!payment) throw new u.HttpError(404, 'payment_not_found', 'Pagamento não encontrado.');
  if (payment.status === 'confirmed') {
    return res.json({ ok: true, already_processed: true, order_status: order.status });
  }
  if (event === 'payment.rejected') {
    if (order.status === 'cancelled') return res.json({ ok: true, already_processed: true });
    tx(() => {
      run(
        `UPDATE payments SET status = 'rejected', provider = ?, provider_tx_id = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`,
        [provider, transactionId, 'Pagamento recusado pelo provedor.', u.nowIso(), payment.id],
      );
      run("UPDATE orders SET status = 'pending', updated_at = ? WHERE id = ?", [u.nowIso(), order.id]);
    });
    audit({
      req,
      actorType: 'system',
      action: 'payment.provider_rejected',
      entityType: 'order',
      entityId: order.id,
      details: { provider, transaction_id: transactionId, event },
    });
    return res.json({ ok: true, status: 'rejected' });
  }

  const now = u.nowIso();
  tx(() => {
    run(
      `UPDATE payments SET status = 'confirmed', method = 'pix_provider', provider = ?, provider_tx_id = ?,
         verified_at = ?, rejection_reason = NULL, updated_at = ? WHERE id = ?`,
      [provider, transactionId, now, now, payment.id],
    );
    run("UPDATE orders SET status = 'paid', updated_at = ? WHERE id = ?", [now, order.id]);
  });
  enqueueOrderDelivery(order.id);
  audit({
    req,
    actorType: 'system',
    action: 'payment.provider_confirmed',
    entityType: 'order',
    entityId: order.id,
    details: { provider, transaction_id: transactionId, amount_cents: amount, order_number: order.order_number },
  });
  res.json({ ok: true, status: 'confirmed' });
});

module.exports = router;
