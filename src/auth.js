'use strict';

const crypto = require('node:crypto');
const { run, get, all, PERMISSIONS } = require('./db');
const { nowIso, uuid, sha256, HttpError, clientIp, normalizeEmail, isValidEmail, validatePassword } = require('./util');
const { audit } = require('./services/audit');

const COOKIE_CUSTOMER = 'prestige_session';
const COOKIE_ADMIN = 'prestige_admin';
const CUSTOMER_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 })
    .toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nRaw, rRaw, pRaw, salt, hash] = parts;
  try {
    const N = Number(nRaw);
    const r = Number(rRaw);
    const p = Number(pRaw);
    const derived = crypto.scryptSync(String(password), salt, 64, { N, r, p });
    const expected = Buffer.from(hash, 'hex');
    if (expected.length !== derived.length) return false;
    return crypto.timingSafeEqual(expected, derived);
  } catch (_) {
    return false;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function createSession(actorType, actorId, req, ttlMs) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  run(
    'INSERT INTO sessions (token_hash, actor_type, actor_id, expires_at, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      sha256(token),
      actorType,
      actorId,
      expiresAt,
      clientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 200),
      nowIso(),
    ],
  );
  return { token, expiresAt, ttlMs };
}

function setSessionCookie(req, res, cookieName, token, ttlMs) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${cookieName}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(ttlMs / 1000)}${secure}`,
  );
}

function clearSessionCookie(req, res, cookieName) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
}

function readSession(req, actorType) {
  const cookieName = actorType === 'admin' ? COOKIE_ADMIN : COOKIE_CUSTOMER;
  const token = parseCookies(req)[cookieName];
  if (!token || token.length > 200) return null;
  const session = get('SELECT * FROM sessions WHERE token_hash = ? AND actor_type = ?', [
    sha256(token),
    actorType,
  ]);
  if (!session) return null;
  if (Date.parse(session.expires_at) <= Date.now()) {
    run('DELETE FROM sessions WHERE token_hash = ?', [session.token_hash]);
    return null;
  }
  return session;
}

function destroySession(req, actorType) {
  const cookieName = actorType === 'admin' ? COOKIE_ADMIN : COOKIE_CUSTOMER;
  const token = parseCookies(req)[cookieName];
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
}

function invalidateActorSessions(actorType, actorId) {
  run('DELETE FROM sessions WHERE actor_type = ? AND actor_id = ?', [actorType, actorId]);
}

function publicCustomer(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name || '',
    minecraft_username: row.minecraft_username || '',
    is_blocked: Boolean(row.is_blocked),
    created_at: row.created_at,
  };
}

function publicAdmin(admin) {
  return {
    id: admin.id,
    email: admin.email,
    name: admin.name || '',
    role: { id: admin.role_id, name: admin.role_name, is_system: Boolean(admin.role_is_system) },
    permissions: admin.permissions,
    last_login_at: admin.last_login_at || null,
  };
}

/** Loads req.customer for valid customer sessions. */
function attachCustomer(req, _res, next) {
  const session = readSession(req, 'customer');
  if (!session) return next();
  const row = get('SELECT * FROM profiles WHERE id = ?', [session.actor_id]);
  if (row && !row.is_blocked) req.customer = row;
  next();
}

/** Loads req.admin (with permissions) for valid admin sessions. */
function attachAdmin(req, _res, next) {
  const session = readSession(req, 'admin');
  if (!session) return next();
  const admin = get(
    `SELECT a.*, r.name AS role_name, r.is_system AS role_is_system
       FROM admin_users a JOIN admin_roles r ON r.id = a.role_id
      WHERE a.id = ?`,
    [session.actor_id],
  );
  if (!admin || !admin.is_active) return next();
  const permissions = all(
    'SELECT permission_key FROM admin_role_permissions WHERE role_id = ?',
    [admin.role_id],
  ).map((row) => row.permission_key);
  admin.permissions = permissions;
  req.admin = admin;
  next();
}

function requireCustomer(req, _res, next) {
  if (!req.customer) return next(new HttpError(401, 'auth_required', 'Faça login para continuar.'));
  next();
}

function requireAdmin(req, _res, next) {
  if (!req.admin) return next(new HttpError(401, 'admin_auth_required', 'Acesso administrativo necessário.'));
  next();
}

function hasPermission(admin, permission) {
  return Boolean(admin && admin.permissions.includes(permission));
}

function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.admin) return next(new HttpError(401, 'admin_auth_required', 'Acesso administrativo necessário.'));
    if (!hasPermission(req.admin, permission)) {
      return next(new HttpError(403, 'forbidden', 'Você não tem permissão para esta ação.'));
    }
    next();
  };
}

/** CSRF mitigation: mutations must carry the custom header and same-origin Origin when present. */
function mutationGuard(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (req.path.startsWith('/webhooks')) return next();
  if (req.headers['x-prestige-request'] !== 'fetch') {
    return next(new HttpError(403, 'csrf_header_missing', 'Requisição inválida.'));
  }
  const origin = req.headers.origin;
  if (origin) {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch (_) {
      return next(new HttpError(403, 'bad_origin', 'Origem inválida.'));
    }
    if (originHost !== req.headers.host) {
      return next(new HttpError(403, 'bad_origin', 'Origem inválida.'));
    }
  }
  next();
}

function listPermissions() {
  return PERMISSIONS.map(([key, label, group]) => ({ key, label, group }));
}

/**
 * Provisions the first administrator from BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD.
 * Runs only when no admin exists yet — there is no public administrator registration.
 */
function bootstrapAdminFromEnv() {
  const email = normalizeEmail(process.env.BOOTSTRAP_ADMIN_EMAIL || '');
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  if (!email || !password) return false;
  if (!isValidEmail(email)) {
    console.warn('[bootstrap] BOOTSTRAP_ADMIN_EMAIL inválido; administrador inicial não foi criado.');
    return false;
  }
  const existing = get('SELECT COUNT(*) AS c FROM admin_users');
  if (existing && existing.c > 0) return false;
  const pwError = validatePassword(password, { min: 10 });
  if (pwError) {
    console.warn('[bootstrap] BOOTSTRAP_ADMIN_PASSWORD atende à política? Não:', pwError);
    return false;
  }
  const role = get("SELECT id FROM admin_roles WHERE id = 'role-owner'") || get('SELECT id FROM admin_roles ORDER BY is_system DESC LIMIT 1');
  if (!role) return false;
  const id = uuid();
  const now = nowIso();
  run(
    'INSERT INTO admin_users (id, email, name, password_hash, role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [id, email, 'Proprietário', hashPassword(password), role.id, now, now],
  );
  audit({ actorType: 'system', action: 'admin.bootstrap_created', entityType: 'admin_user', entityId: id, details: { email } });
  console.log('[bootstrap] Administrador proprietário provisionado a partir das variáveis de ambiente.');
  return true;
}

module.exports = {
  PERMISSIONS,
  listPermissions,
  bootstrapAdminFromEnv,
  COOKIE_CUSTOMER,
  COOKIE_ADMIN,
  CUSTOMER_SESSION_MS,
  ADMIN_SESSION_MS,
  hashPassword,
  verifyPassword,
  parseCookies,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  destroySession,
  readSession,
  invalidateActorSessions,
  publicCustomer,
  publicAdmin,
  attachCustomer,
  attachAdmin,
  requireCustomer,
  requireAdmin,
  requirePermission,
  hasPermission,
  mutationGuard,
};
