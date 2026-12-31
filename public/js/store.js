// Shared app state + session loading.
import { api } from './api.js';

export const state = {
  settings: null,
  products: [],
  categories: [],
  customer: null,
  admin: null,
  storeLoaded: false,
};

export async function loadStore(force = false) {
  if (state.storeLoaded && !force) return state;
  const data = await api.get('/store');
  state.settings = data.settings;
  state.products = data.products || [];
  state.categories = data.categories || [];
  state.storeLoaded = true;
  return state;
}

export async function loadSession() {
  const [customerRes, adminRes] = await Promise.allSettled([api.get('/me'), api.get('/admin/auth/me')]);
  state.customer = customerRes.status === 'fulfilled' ? customerRes.value.customer : null;
  state.admin = adminRes.status === 'fulfilled' ? adminRes.value.admin : null;
  return { customer: state.customer, admin: state.admin };
}

export function adminCan(permission) {
  return Boolean(state.admin && Array.isArray(state.admin.permissions) && state.admin.permissions.includes(permission));
}

export function findProduct(slug) {
  return state.products.find((p) => p.slug === slug || p.id === slug) || null;
}
