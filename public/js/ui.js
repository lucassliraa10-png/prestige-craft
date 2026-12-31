// Shared UI helpers: escaping, money, dates, icons, toasts, modals, status pills.

export const esc = (value) =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const money = (cents) => {
  const value = Number(cents || 0) / 100;
  const fixed = value.toFixed(2);
  return `R$ ${fixed.replace('.', ',')}`;
};

export function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDate(value) {
  const d = parseDate(value);
  if (!d) return '—';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtDateShort(value) {
  const d = parseDate(value);
  if (!d) return '—';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/* ---------------------------------------------------------------- icons (inline SVG) */
const PATHS = {
  // product icons
  diamond: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3l-3 6 6 12 6-12-3-6"/>',
  sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19.5 20.5l1.5-1.5M14.5 6.5l3 3"/>',
  crown: '<path d="M3 18h18M3 18l-1.5-9.5 6.2 4L12 5l4.3 7.5 6.2-4L21 18"/>',
  emerald: '<path d="M12 2l7 5v10l-7 5-7-5V7z"/><path d="M12 2v18M5 7l7 5 7-5"/>',
  flame: '<path d="M12 22c4 0 7-2.7 7-7 0-3-2-5.6-3.5-7.5C14 5.2 12.6 3.4 12 2c-.6 1.4-2 3.2-3.5 5.5C7 9.4 5 12 5 15c0 4.3 3 7 7 7z"/><path d="M12 22c-1.7 0-3-1.3-3-3 0-1.7 1.5-2.8 3-5 1.5 2.2 3 3.3 3 5 0 1.7-1.3 3-3 3z"/>',
  star: '<path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z"/>',
  shield: '<path d="M12 2l8 3v6c0 5-3.4 8.7-8 11-4.6-2.3-8-6-8-11V5z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  chest: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18M12 11v4"/>',
  // ui icons
  cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.5h10.8L21 7H6"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  truck: '<path d="M3 5h11v11H3zM14 8h4l3 3v5h-7z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3M13 10l2 2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  arrowRight: '<path d="M4 12h16M13 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  logout: '<path d="M9 21H4V3h5M16 17l5-5-5-5M21 12H9"/>',
  chart: '<path d="M3 3v18h18M7 16v-5M12 16V7M17 16v-8"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><path d="M16 4.5a3.5 3.5 0 010 7M17.5 14c2.6.6 4.5 2.6 4.5 5.5"/>',
  box: '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  scroll: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  refresh: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18 9.5l-4.2 1.8L12 16l-1.8-4.7L6 9.5l4.2-1.8z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
  shieldCheck: '<path d="M12 2l8 3v6c0 5-3.4 8.7-8 11-4.6-2.3-8-6-8-11V5z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17h.01"/>',
};

export const ICONS = Object.keys(PATHS);

export function icon(name, cls = '') {
  const paths = PATHS[name] || PATHS.diamond;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

export function productIconHtml(product) {
  const accent = ['gold', 'diamond', 'amethyst', 'redstone'].includes(product.accent) ? product.accent : 'gold';
  if (product.image_url) {
    return `<span class="pc-icon ${accent}"><img src="${esc(product.image_url)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></span>`;
  }
  return `<span class="pc-icon ${accent}">${icon(product.icon_key)}</span>`;
}

/* ---------------------------------------------------------------- toasts */
export function toast(message, type = 'info', timeout = 3800) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ico = type === 'ok' ? '✓' : type === 'error' ? '!' : 'i';
  el.innerHTML = `<span class="t-ico">${ico}</span><span>${esc(message)}</span>`;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 260);
  }, timeout);
}

/* ---------------------------------------------------------------- modal */
let activeModalCleanup = null;

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) {
    root.classList.remove('open');
    root.innerHTML = '';
  }
  if (activeModalCleanup) {
    document.removeEventListener('keydown', activeModalCleanup);
    activeModalCleanup = null;
  }
}

export function openModal({ title, html, wide = false, onMount = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-backdrop" data-modal-close></div>
    <div class="modal-card ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title || 'Janela')}">
      <div class="modal-head">
        <h3>${esc(title || '')}</h3>
        <button class="modal-close" type="button" data-modal-close aria-label="Fechar">✕</button>
      </div>
      <div class="modal-body">${html || ''}</div>
    </div>`;
  root.classList.add('open');
  root.querySelectorAll('[data-modal-close]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target === el) closeModal();
    });
  });
  const onKey = (e) => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onKey);
  activeModalCleanup = onKey;
  if (typeof onMount === 'function') onMount(root.querySelector('.modal-card'));
}

export function confirmModal({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    openModal({
      title,
      html: `
        <p style="color:var(--text-2);font-size:14px">${esc(message)}</p>
        <div class="form-actions" style="justify-content:flex-end">
          <button type="button" class="btn btn-dark" data-confirm-cancel>${esc(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-gold'}" data-confirm-ok>${esc(confirmLabel)}</button>
        </div>`,
      onMount(card) {
        card.querySelector('[data-confirm-cancel]').addEventListener('click', () => { closeModal(); resolve(false); });
        card.querySelector('[data-confirm-ok]').addEventListener('click', () => { closeModal(); resolve(true); });
      },
    });
  });
}

/* ---------------------------------------------------------------- clipboard */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

/* ---------------------------------------------------------------- status pills */
export const ORDER_STATUS = {
  pending: { label: 'Aguardando pagamento', cls: 'warn', icon: 'clock' },
  awaiting_verification: { label: 'Comprovante em análise', cls: 'info', icon: 'eye' },
  paid: { label: 'Pagamento confirmado', cls: 'gold', icon: 'check' },
  delivered: { label: 'Entregue no servidor', cls: 'ok', icon: 'shieldCheck' },
  cancelled: { label: 'Cancelado', cls: 'danger', icon: 'x' },
};

export const PAYMENT_STATUS = {
  pending: { label: 'PIX pendente', cls: 'warn' },
  awaiting_review: { label: 'Em análise', cls: 'info' },
  confirmed: { label: 'Confirmado', cls: 'ok' },
  rejected: { label: 'Recusado', cls: 'danger' },
};

export const DELIVERY_STATUS = {
  pending: { label: 'Na fila', cls: 'warn' },
  processing: { label: 'Processando', cls: 'info' },
  delivered: { label: 'Entregue', cls: 'ok' },
  failed: { label: 'Falhou', cls: 'danger' },
};

export function pill(map, status, withIcon = false) {
  const meta = map[status] || { label: status || '—', cls: 'muted', icon: 'info' };
  return `<span class="pill ${meta.cls}">${withIcon && meta.icon ? icon(meta.icon) : '<span class="dot"></span>'}${esc(meta.label)}</span>`;
}

export function spinnerBlock(label = 'Carregando…') {
  return `<div class="loading-block"><div class="spinner lg"></div><span>${esc(label)}</span></div>`;
}

export function emptyState(iconName, title, text = '') {
  return `<div class="empty-state"><div class="ico">${icon(iconName)}</div><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}</div>`;
}

export function debounce(fn, wait = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

/* ---------------------------------------------------------------- product card (storefront) */
export function productCardHtml(product) {
  const sections = Array.isArray(product.description) ? product.description.length : 0;
  const avail = product.is_available;
  return `
    <article class="product-card ${avail ? '' : 'unavailable'}" data-product="${esc(product.slug)}">
      <div class="pc-top">
        ${productIconHtml(product)}
        ${product.badge ? `<span class="pc-badge">${esc(product.badge)}</span>` : ''}
      </div>
      <h3 class="pc-name">${esc(product.name)}</h3>
      ${product.subtitle ? `<p class="pc-sub">${esc(product.subtitle)}</p>` : ''}
      <p class="pc-desc">${esc(firstSectionText(product, sections))}</p>
      <span class="pc-avail ${avail ? '' : 'off'}"><span class="dot"></span>${avail ? 'Disponível' : 'Esgotado'}</span>
      <div class="pc-bottom">
        <div class="pc-price"><span class="curr">PAGAMENTO VIA PIX</span><span class="val">${money(product.price_cents)}</span></div>
        <div class="pc-actions">
          <a class="btn btn-ghost btn-sm" href="#/produto/${encodeURIComponent(product.slug)}">Detalhes</a>
          <a class="btn btn-gold btn-sm ${avail ? '' : 'disabled'}" ${avail ? `href="#/produto/${encodeURIComponent(product.slug)}?buy=1"` : 'aria-disabled="true" style="pointer-events:none;opacity:.5"'}>Comprar</a>
        </div>
      </div>
    </article>`;
}

function firstSectionText(product, count) {
  if (Array.isArray(product.description) && count) {
    const sec = product.description.find((s) => s.text) || product.description[0];
    if (sec && sec.text) return sec.text;
  }
  return 'Kit oficial do servidor PRESTIGE com entrega automática após confirmação do pagamento.';
}
