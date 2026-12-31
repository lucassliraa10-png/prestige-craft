'use strict';

const express = require('express');
const crypto = require('node:crypto');
const { run, get } = require('../db');
const auth = require('../auth');
const { audit } = require('../services/audit');
const { isEmailConfigured, sendPasswordResetEmail } = require('../services/mail');
const u = require('../util');

const router = express.Router();

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

router.post('/register', (req, res) => {
  const ip = u.clientIp(req);
  if (!u.rateLimit(`register:${ip}`, 8, 60 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas tentativas de cadastro. Tente novamente mais tarde.');
  }
  const email = u.normalizeEmail(req.body.email);
  if (!u.isValidEmail(email)) throw new u.HttpError(422, 'invalid_email', 'Informe um e-mail válido.');
  const password = req.body.password;
  const pwError = u.validatePassword(password);
  if (pwError) throw new u.HttpError(422, 'invalid_password', pwError);

  const displayName = req.body.display_name == null ? '' : u.asString(req.body.display_name, 60);
  if (displayName === null) throw new u.HttpError(422, 'invalid_name', 'Nome inválido.');

  let mcUsername = null;
  if (req.body.minecraft_username) {
    if (!u.isValidMinecraftUsername(req.body.minecraft_username)) {
      throw new u.HttpError(
        422,
        'invalid_minecraft_username',
        'Nickname inválido. Use de 3 a 16 caracteres entre letras, números e _.',
      );
    }
    mcUsername = req.body.minecraft_username;
  }

  if (get('SELECT id FROM profiles WHERE email = ?', [email])) {
    throw new u.HttpError(409, 'email_taken', 'Este e-mail já está cadastrado. Faça login para continuar.');
  }

  const id = u.uuid();
  const now = u.nowIso();
  run(
    `INSERT INTO profiles (id, email, password_hash, display_name, minecraft_username, is_blocked, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    [id, email, auth.hashPassword(password), displayName, mcUsername, now, now],
  );

  const session = auth.createSession('customer', id, req, auth.CUSTOMER_SESSION_MS);
  auth.setSessionCookie(req, res, auth.COOKIE_CUSTOMER, session.token, auth.CUSTOMER_SESSION_MS);
  audit({
    req,
    actorType: 'customer',
    actor: { id, email },
    action: 'customer.register',
    entityType: 'profile',
    entityId: id,
  });

  res.status(201).json({ customer: auth.publicCustomer(get('SELECT * FROM profiles WHERE id = ?', [id])) });
});

router.post('/login', (req, res) => {
  const ip = u.clientIp(req);
  const email = u.normalizeEmail(req.body.email);
  if (!u.rateLimit(`login:${ip}:${email}`, 10, 10 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas tentativas de login. Aguarde alguns minutos.');
  }
  if (!u.isValidEmail(email) || typeof req.body.password !== 'string') {
    throw new u.HttpError(401, 'invalid_credentials', 'E-mail ou senha incorretos.');
  }
  const profile = get('SELECT * FROM profiles WHERE email = ?', [email]);
  if (!profile || !auth.verifyPassword(req.body.password, profile.password_hash)) {
    audit({ req, actorType: 'customer', actor: { id: profile?.id || null, email }, action: 'customer.login_failed' });
    throw new u.HttpError(401, 'invalid_credentials', 'E-mail ou senha incorretos.');
  }
  if (profile.is_blocked) {
    throw new u.HttpError(403, 'account_blocked', 'Esta conta está bloqueada. Entre em contato com o suporte.');
  }
  const session = auth.createSession('customer', profile.id, req, auth.CUSTOMER_SESSION_MS);
  auth.setSessionCookie(req, res, auth.COOKIE_CUSTOMER, session.token, auth.CUSTOMER_SESSION_MS);
  audit({ req, actorType: 'customer', actor: profile, action: 'customer.login', entityType: 'profile', entityId: profile.id });
  res.json({ customer: auth.publicCustomer(profile) });
});

router.post('/logout', (req, res) => {
  auth.destroySession(req, 'customer');
  auth.clearSessionCookie(req, res, auth.COOKIE_CUSTOMER);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({ customer: auth.publicCustomer(req.customer) });
});

router.patch('/me', auth.requireCustomer, (req, res) => {
  const updates = [];
  const params = [];
  if (req.body.display_name !== undefined) {
    const value = req.body.display_name === null ? '' : u.asString(req.body.display_name, 60);
    if (value === null) throw new u.HttpError(422, 'invalid_name', 'Nome inválido.');
    updates.push('display_name = ?');
    params.push(value);
  }
  if (req.body.minecraft_username !== undefined) {
    const raw = String(req.body.minecraft_username || '').trim();
    if (raw && !u.isValidMinecraftUsername(raw)) {
      throw new u.HttpError(
        422,
        'invalid_minecraft_username',
        'Nickname inválido. Use de 3 a 16 caracteres entre letras, números e _.',
      );
    }
    updates.push('minecraft_username = ?');
    params.push(raw || null);
  }
  if (!updates.length) throw new u.HttpError(422, 'no_changes', 'Nenhuma alteração enviada.');
  updates.push('updated_at = ?');
  params.push(u.nowIso(), req.customer.id);
  run(`UPDATE profiles SET ${updates.join(', ')} WHERE id = ?`, params);
  audit({
    req,
    actorType: 'customer',
    actor: req.customer,
    action: 'customer.profile_updated',
    entityType: 'profile',
    entityId: req.customer.id,
  });
  res.json({ customer: auth.publicCustomer(get('SELECT * FROM profiles WHERE id = ?', [req.customer.id])) });
});

router.post('/me/password', auth.requireCustomer, (req, res) => {
  if (!u.rateLimit(`password:${req.customer.id}`, 5, 15 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde alguns minutos.');
  }
  if (!auth.verifyPassword(String(req.body.current_password || ''), req.customer.password_hash)) {
    throw new u.HttpError(401, 'invalid_current_password', 'Senha atual incorreta.');
  }
  const pwError = u.validatePassword(req.body.new_password);
  if (pwError) throw new u.HttpError(422, 'invalid_password', pwError);
  run('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?', [
    auth.hashPassword(req.body.new_password),
    u.nowIso(),
    req.customer.id,
  ]);
  auth.invalidateActorSessions('customer', req.customer.id);
  const session = auth.createSession('customer', req.customer.id, req, auth.CUSTOMER_SESSION_MS);
  auth.setSessionCookie(req, res, auth.COOKIE_CUSTOMER, session.token, auth.CUSTOMER_SESSION_MS);
  audit({
    req,
    actorType: 'customer',
    actor: req.customer,
    action: 'customer.password_changed',
    entityType: 'profile',
    entityId: req.customer.id,
  });
  res.json({ ok: true });
});

router.post('/forgot', async (req, res) => {
  const ip = u.clientIp(req);
  if (!u.rateLimit(`forgot:${ip}`, 6, 15 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas solicitações. Aguarde alguns minutos.');
  }
  const email = u.normalizeEmail(req.body.email);
  const emailConfigured = isEmailConfigured();
  const generic = { ok: true, email_configured: emailConfigured };
  if (!u.isValidEmail(email)) return res.json(generic);

  const profile = get('SELECT * FROM profiles WHERE email = ?', [email]);
  if (!profile) return res.json(generic);

  const token = crypto.randomBytes(32).toString('hex');
  run(
    'INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
    [u.uuid(), profile.id, u.sha256(token), new Date(Date.now() + 30 * 60 * 1000).toISOString(), u.nowIso()],
  );
  const resetUrl = `${baseUrl(req)}/#/redefinir-senha?token=${token}`;
  audit({
    req,
    actorType: 'customer',
    actor: profile,
    action: 'customer.password_reset_requested',
    entityType: 'profile',
    entityId: profile.id,
  });
  if (emailConfigured) {
    await sendPasswordResetEmail({ to: email, resetUrl, storeName: 'PRESTIGE' });
  }
  res.json(generic);
});

router.post('/reset', (req, res) => {
  const ip = u.clientIp(req);
  if (!u.rateLimit(`reset:${ip}`, 8, 15 * 60 * 1000)) {
    throw new u.HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde alguns minutos.');
  }
  const token = u.asString(req.body.token, 200, { min: 20 });
  if (!token) throw new u.HttpError(422, 'invalid_token', 'Link de redefinição inválido.');
  const pwError = u.validatePassword(req.body.password);
  if (pwError) throw new u.HttpError(422, 'invalid_password', pwError);

  const reset = get('SELECT * FROM password_resets WHERE token_hash = ?', [u.sha256(token)]);
  if (!reset || reset.used_at || Date.parse(reset.expires_at) <= Date.now()) {
    throw new u.HttpError(400, 'invalid_token', 'Este link de redefinição expirou ou já foi utilizado.');
  }
  const now = u.nowIso();
  run('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?', [
    auth.hashPassword(req.body.password),
    now,
    reset.user_id,
  ]);
  run('UPDATE password_resets SET used_at = ? WHERE id = ?', [now, reset.id]);
  run('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL', [reset.user_id]);
  auth.invalidateActorSessions('customer', reset.user_id);
  const profile = get('SELECT id, email FROM profiles WHERE id = ?', [reset.user_id]);
  audit({
    req,
    actorType: 'customer',
    actor: profile,
    action: 'customer.password_reset',
    entityType: 'profile',
    entityId: reset.user_id,
  });
  res.json({ ok: true });
});

module.exports = router;
