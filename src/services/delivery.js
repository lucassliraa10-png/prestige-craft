'use strict';

/**
 * Delivery queue worker: only processes PAID orders, validates usernames, uses the allowlisted
 * command presets, deduplicates by order_item (UNIQUE), records every attempt and retries safely.
 */

const { all, get, run, tx, getSettings } = require('../db');
const { nowIso, uuid, isValidMinecraftUsername, HttpError } = require('../util');
const { executeCommands } = require('./rcon');
const { buildCommands, classifyResponse } = require('./commands');

const STALE_PROCESSING_MS = 5 * 60 * 1000;
let processing = false;

function rconConfig() {
  const host = process.env.RCON_HOST;
  const password = process.env.RCON_PASSWORD;
  const port = Number(process.env.RCON_PORT || 25575);
  if (!host || !password) return null;
  return { host, port: Number.isFinite(port) ? port : 25575, password, timeoutMs: Number(process.env.RCON_TIMEOUT_MS || 6000) };
}

function isRconConfigured() {
  return Boolean(rconConfig());
}

function rconPublicInfo() {
  const cfg = rconConfig();
  return {
    configured: Boolean(cfg),
    host: cfg ? cfg.host : null,
    port: cfg ? cfg.port : null,
  };
}

/** Creates one queue row per paid order item (dedupe via UNIQUE order_item_id). */
function enqueueOrderDelivery(orderId) {
  const order = get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw new HttpError(404, 'order_not_found', 'Pedido não encontrado.');
  const items = all('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  const now = nowIso();
  tx(() => {
    for (const item of items) {
      if (item.delivery_action === 'none') {
        run("UPDATE order_items SET delivery_status = 'skipped' WHERE id = ?", [item.id]);
        continue;
      }
      const existing = get('SELECT id FROM delivery_queue WHERE order_item_id = ?', [item.id]);
      if (!existing) {
        run(
          `INSERT INTO delivery_queue
            (id, order_id, order_item_id, minecraft_username, delivery_action, status, attempts, max_attempts, next_attempt_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`,
          [uuid(), orderId, item.id, order.minecraft_username, item.delivery_action, 3, now, now, now],
        );
      }
      run("UPDATE order_items SET delivery_status = 'queued' WHERE id = ? AND delivery_status = 'pending'", [item.id]);
    }
    const total = items.length;
    const done = all(
      "SELECT COUNT(*) AS c FROM order_items WHERE order_id = ? AND delivery_status IN ('delivered','skipped')",
      [orderId],
    )[0].c;
    if (total > 0 && done === total) {
      run("UPDATE orders SET status = 'delivered', updated_at = ? WHERE id = ?", [now, orderId]);
    }
  });
}

function orderIsPaid(orderId) {
  const payment = get(
    "SELECT id FROM payments WHERE order_id = ? AND status = 'confirmed' LIMIT 1",
    [orderId],
  );
  return Boolean(payment);
}

function refreshOrderStatus(orderId) {
  const items = all('SELECT delivery_status FROM order_items WHERE order_id = ?', [orderId]);
  if (!items.length) return;
  const allDone = items.every((item) => item.delivery_status === 'delivered' || item.delivery_status === 'skipped');
  if (allDone) {
    run("UPDATE orders SET status = 'delivered', updated_at = ? WHERE id = ? AND status = 'paid'", [nowIso(), orderId]);
  }
}

function logAttempt({ queue, attempt, command, response, status, error, durationMs }) {
  run(
    `INSERT INTO delivery_logs (id, queue_id, order_id, attempt, command, response, status, error, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuid(),
      queue.id,
      queue.order_id,
      attempt,
      String(command).slice(0, 300),
      response ? String(response).slice(0, 2000) : null,
      status,
      error ? String(error).slice(0, 500) : null,
      durationMs ?? null,
      nowIso(),
    ],
  );
}

function markFailure(queue, attemptCount, error) {
  const now = nowIso();
  if (attemptCount >= queue.max_attempts) {
    run(
      `UPDATE delivery_queue SET status = 'failed', attempts = ?, last_error = ?, next_attempt_at = NULL,
         processing_started_at = NULL, updated_at = ? WHERE id = ?`,
      [attemptCount, error, now, queue.id],
    );
    run("UPDATE order_items SET delivery_status = 'failed' WHERE id = ?", [queue.order_item_id]);
  } else {
    const backoffMs = 30000 * Math.pow(2, Math.max(0, attemptCount - 1));
    run(
      `UPDATE delivery_queue SET status = 'pending', attempts = ?, last_error = ?, next_attempt_at = ?,
         processing_started_at = NULL, updated_at = ? WHERE id = ?`,
      [attemptCount, error, new Date(Date.now() + backoffMs).toISOString(), now, queue.id],
    );
  }
}

async function processItem(queue) {
  const now = nowIso();
  // Claim atomically so the item cannot be handled twice.
  const claimed = run(
    "UPDATE delivery_queue SET status = 'processing', processing_started_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending','processing')",
    [now, now, queue.id],
  );
  if (claimed.changes !== 1) return;

  const attempt = queue.attempts + 1;

  if (!orderIsPaid(queue.order_id)) {
    const error = 'Pedido sem pagamento confirmado — entrega bloqueada.';
    logAttempt({ queue, attempt, command: '(bloqueado)', response: '', status: 'blocked', error, durationMs: 0 });
    markFailure(queue, queue.max_attempts, error);
    return;
  }

  if (!isValidMinecraftUsername(queue.minecraft_username)) {
    const error = 'Username do Minecraft inválido — entrega bloqueada.';
    logAttempt({ queue, attempt, command: '(bloqueado)', response: '', status: 'blocked', error, durationMs: 0 });
    markFailure(queue, queue.max_attempts, error);
    return;
  }

  const cfg = rconConfig();
  if (!cfg) {
    const error = 'RCON não configurado (defina RCON_HOST e RCON_PASSWORD no ambiente do servidor).';
    run(
      `UPDATE delivery_queue SET status = 'pending', last_error = ?, next_attempt_at = ?, processing_started_at = NULL, updated_at = ? WHERE id = ?`,
      [error, new Date(Date.now() + 60000).toISOString(), nowIso(), queue.id],
    );
    return;
  }

  let commands;
  try {
    commands = buildCommands(queue.delivery_action, queue.minecraft_username);
  } catch (err) {
    const error = err.message;
    logAttempt({ queue, attempt, command: '(bloqueado)', response: '', status: 'blocked', error, durationMs: 0 });
    markFailure(queue, queue.max_attempts, error);
    return;
  }

  if (!commands.length) {
    run(
      "UPDATE delivery_queue SET status = 'delivered', delivered_at = ?, attempts = ?, last_error = NULL, processing_started_at = NULL, updated_at = ? WHERE id = ?",
      [nowIso(), attempt, nowIso(), queue.id],
    );
    run("UPDATE order_items SET delivery_status = 'skipped' WHERE id = ?", [queue.order_item_id]);
    refreshOrderStatus(queue.order_id);
    return;
  }

  const results = await executeCommands({ ...cfg, commands });
  let failure = null;
  let completed = 0;

  for (const result of results) {
    if (!result.ok) {
      logAttempt({
        queue,
        attempt,
        command: result.command,
        response: result.response,
        status: 'error',
        error: result.error,
        durationMs: result.durationMs,
      });
      failure = failure || result.error || 'Falha ao executar comando no servidor.';
      break;
    }
    const verdict = classifyResponse(result.response);
    if (!verdict.ok) {
      logAttempt({
        queue,
        attempt,
        command: result.command,
        response: result.response,
        status: 'error',
        error: verdict.reason,
        durationMs: result.durationMs,
      });
      failure = failure || verdict.reason;
      break;
    }
    logAttempt({
      queue,
      attempt,
      command: result.command,
      response: result.response,
      status: 'success',
      error: null,
      durationMs: result.durationMs,
    });
    completed += 1;
  }

  if (!failure && completed === commands.length) {
    const nowDone = nowIso();
    run(
      "UPDATE delivery_queue SET status = 'delivered', attempts = ?, last_error = NULL, delivered_at = ?, processing_started_at = NULL, updated_at = ? WHERE id = ?",
      [attempt, nowDone, nowDone, queue.id],
    );
    run("UPDATE order_items SET delivery_status = 'delivered' WHERE id = ?", [queue.order_item_id]);
    refreshOrderStatus(queue.order_id);
    return;
  }

  if (completed > 0) {
    // Partial execution: never re-run already-confirmed commands; require manual review.
    const error = failure || 'Entrega parcial — verifique o servidor.';
    markFailure(queue, queue.max_attempts, error);
    return;
  }

  markFailure(queue, attempt, failure || 'Nenhum comando confirmado pelo servidor.');
}

async function processQueue({ force = false } = {}) {
  if (processing) return { skipped: true, processed: 0 };
  processing = true;
  let processed = 0;
  try {
    if (!force) {
      const settings = getSettings();
      if (settings.delivery_auto !== '1') return { skipped: true, processed: 0 };
    }
    const now = nowIso();
    const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
    // Recover items stuck in "processing" after a crash.
    run(
      "UPDATE delivery_queue SET status = 'pending', processing_started_at = NULL, updated_at = ? WHERE status = 'processing' AND processing_started_at < ?",
      [now, staleBefore],
    );
    const due = all(
      `SELECT * FROM delivery_queue
        WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
        ORDER BY created_at ASC LIMIT 20`,
      [now],
    );
    for (const item of due) {
      await processItem(item);
      processed += 1;
    }
    return { skipped: false, processed };
  } finally {
    processing = false;
  }
}

function retryQueueItem(queueId) {
  const item = get('SELECT * FROM delivery_queue WHERE id = ?', [queueId]);
  if (!item) throw new HttpError(404, 'queue_not_found', 'Item da fila não encontrado.');
  const now = nowIso();
  run(
    "UPDATE delivery_queue SET status = 'pending', attempts = 0, last_error = NULL, next_attempt_at = ?, processing_started_at = NULL, updated_at = ? WHERE id = ?",
    [now, now, queueId],
  );
  run("UPDATE order_items SET delivery_status = 'queued' WHERE id = ? AND delivery_status NOT IN ('delivered','skipped')", [
    item.order_item_id,
  ]);
  return get('SELECT * FROM delivery_queue WHERE id = ?', [queueId]);
}

module.exports = {
  enqueueOrderDelivery,
  processQueue,
  retryQueueItem,
  isRconConfigured,
  rconPublicInfo,
  refreshOrderStatus,
};
