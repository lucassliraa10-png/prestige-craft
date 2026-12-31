// Thin API client for the PRESTIGE backend. All requests are same-origin with cookies.

const BASE = '/api';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || 'Algo deu errado. Tente novamente.');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'error';
  }
}

async function request(method, path, body, opts = {}) {
  const headers = { 'X-Prestige-Request': 'fetch' };
  let payload;
  if (body !== undefined && body !== null) {
    if (opts.raw) {
      headers['Content-Type'] = opts.contentType || 'application/octet-stream';
      payload = body;
    } else {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch (_) {
    throw new ApiError(0, 'network', 'Não foi possível conectar ao servidor. Verifique sua conexão.');
  }
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    try { data = await res.json(); } catch (_) { data = null; }
  }
  if (!res.ok) {
    const err = (data && data.error) || {};
    throw new ApiError(res.status, err.code || `http_${res.status}`, err.message || 'Algo deu errado. Tente novamente.');
  }
  return data || {};
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body === undefined ? {} : body),
  patch: (path, body) => request('PATCH', path, body),
  put: (path, body) => request('PUT', path, body),
  del: (path) => request('DELETE', path),
  upload: (path, buffer, contentType) => request('POST', path, buffer, { raw: true, contentType }),
};

export function errorMessage(err) {
  if (err && err.message) return err.message;
  return 'Algo deu errado. Tente novamente.';
}

export function isAuthError(err) {
  return err && (err.status === 401 || err.status === 403);
}
