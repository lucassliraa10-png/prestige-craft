'use strict';

const path = require('node:path');
const express = require('express');
const db = require('./src/db');
const auth = require('./src/auth');
const u = require('./src/util');
const { processQueue } = require('./src/services/delivery');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

/* ---------------------------------------------------------------- security headers */

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

/* ---------------------------------------------------------------- API */

const api = express.Router();

api.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers.host;
      let ok = false;
      try {
        ok = new URL(origin).host === host;
      } catch (_) {
        ok = false;
      }
      if (!ok) throw new u.HttpError(403, 'bad_origin', 'Origem da requisição não permitida.');
    }
  }
  next();
});

// JSON for everything except raw webhook and receipt upload bodies
api.use((req, res, next) => {
  if (/^\/webhooks\//.test(req.path) || /^\/orders\/[^/]+\/receipt$/.test(req.path)) return next();
  express.json({ limit: '100kb' })(req, res, next);
});
api.use('/webhooks', express.raw({ type: () => true, limit: '200kb' }));

api.use((req, res, next) => {
  auth.attachCustomer(req);
  auth.attachAdmin(req);
  next();
});

api.use('/', require('./src/routes/auth'));
api.use('/', require('./src/routes/store'));
api.use('/', require('./src/routes/payments'));
api.use('/admin', require('./src/routes/admin'));

api.use((req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Recurso não encontrado.' } });
});

app.use('/api', api);

/* ---------------------------------------------------------------- static SPA */

const publicDir = path.join(__dirname, 'public');
app.use(
  express.static(publicDir, {
    index: 'index.html',
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      else res.setHeader('Cache-Control', 'public, max-age=300');
    },
  }),
);
app.use((req, res) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(publicDir, 'index.html'));
  }
  return res.status(404).json({ error: { code: 'not_found', message: 'Recurso não encontrado.' } });
});

/* ---------------------------------------------------------------- error handler */

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof u.HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }
  if (err && err.type === 'entity.too.large') {
    const code = req.path.endsWith('/receipt') ? 'file_too_large' : 'payload_too_large';
    const message = req.path.endsWith('/receipt')
      ? 'Arquivo muito grande. O comprovante deve ter até 4 MB.'
      : 'Requisição muito grande.';
    return res.status(413).json({ error: { code, message } });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'invalid_json', message: 'Corpo da requisição inválido.' } });
  }
  console.error('[error]', err && err.stack ? err.stack : err);
  return res.status(500).json({ error: { code: 'internal_error', message: 'Erro interno do servidor.' } });
});

/* ---------------------------------------------------------------- startup */

async function bootstrap() {
  await db.initDb();
  auth.bootstrapAdminFromEnv();

  // safety net: never confirm a delivery for an order whose payment is not confirmed
  db.run(
    `UPDATE order_items SET delivery_status = 'pending'
      WHERE delivery_status IN ('queued', 'processing')
        AND order_id IN (SELECT id FROM orders WHERE status NOT IN ('paid', 'delivered'))`,
  );

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PRESTIGE store running on http://0.0.0.0:${PORT}`);
  });

  const interval = setInterval(() => {
    processQueue().catch((err) => console.error('[delivery] worker error:', err.message));
  }, 20 * 1000);
  interval.unref();
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
}

module.exports = { app, bootstrap };
