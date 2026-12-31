'use strict';

const crypto = require('node:crypto');

function nowIso() {
  return new Date().toISOString();
}

function uuid() {
  return crypto.randomUUID();
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isValidEmail(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,63}$/.test(value);
}

const MC_USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

function isValidMinecraftUsername(value) {
  return typeof value === 'string' && MC_USERNAME_RE.test(value);
}

function validatePassword(value) {
  if (typeof value !== 'string') return 'Senha inválida.';
  if (value.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (value.length > 128) return 'A senha é muito longa.';
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
    return 'A senha deve conter letras e números.';
  }
  return null;
}

function formatBRL(cents) {
  return 'R$ ' + (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
}

function orderNumber() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[crypto.randomInt(alphabet.length)];
  return 'PR-' + out;
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function asString(value, max, { min = 0, trim = true } = {}) {
  if (typeof value !== 'string') return null;
  const out = trim ? value.trim() : value;
  if (out.length < min || out.length > max) return null;
  return out;
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return null;
}

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

/** Very small in-memory fixed window limiter (per process). */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}
function resetRateLimit(key) {
  buckets.delete(key);
}
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of buckets) {
    if (value.resetAt <= now) buckets.delete(key);
  }
}, 60000).unref();

module.exports = {
  nowIso,
  uuid,
  sha256,
  normalizeEmail,
  isValidEmail,
  isValidMinecraftUsername,
  MC_USERNAME_RE,
  validatePassword,
  formatBRL,
  orderNumber,
  HttpError,
  asString,
  toBool,
  clientIp,
  rateLimit,
  resetRateLimit,
};
