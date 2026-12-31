// PRESTIGE SPA bootstrap: router, header/footer, 5-click admin reveal, ambient particles.
import { state, loadStore, loadSession } from './store.js';
import { icon, toast, esc } from './ui.js';
import { renderHome, renderLoja, renderProduct } from './views/home.js';
import { renderLogin, renderRegister, renderForgot, renderReset } from './views/auth.js';
import { renderAccount, renderOrder } from './views/account.js';
import { renderAdmin } from './views/admin.js';

const app = document.getElementById('app');
const pageNav = ['/', '/loja', '/conta', '/admin'];

let currentPath = '/';

function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || '/';
  return { path, query: new URLSearchParams(queryPart || '') };
}

export function navigate(hash) {
  const target = hash.startsWith('#') ? hash : `#${hash}`;
  if (window.location.hash === target) {
    renderRoute();
  } else {
    window.location.hash = target;
  }
}

function syncHeader(path) {
  document.querySelectorAll('.nav-link').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const navPath = href.replace(/^#/, '').split('?')[0] || '/';
    const active = navPath === path || (navPath === '/loja' && path.startsWith('/produto'));
    a.classList.toggle('active', active);
  });

  const accountBtn = document.getElementById('header-account-btn');
  if (accountBtn) {
    if (state.customer) {
      const name = state.customer.display_name || state.customer.email.split('@')[0];
      accountBtn.textContent = name;
      accountBtn.setAttribute('href', '#/conta');
    } else {
      accountBtn.textContent = 'Entrar';
      accountBtn.setAttribute('href', '#/entrar');
    }
  }

  const status = document.getElementById('header-server-status');
  const open = !state.settings || state.settings.store_open !== false;
  if (status) {
    status.classList.toggle('closed', !open);
    const label = status.querySelector('.status-label');
    if (label) label.textContent = open ? 'LOJA ABERTA' : 'LOJA FECHADA';
  }

  document.body.classList.toggle('admin-mode', path.startsWith('/admin'));
  const header = document.getElementById('site-header');
  const footer = document.getElementById('site-footer');
  if (header) header.style.display = path.startsWith('/admin') ? 'none' : '';
  if (footer) footer.style.display = path.startsWith('/admin') ? 'none' : '';
}

function syncFooter() {
  const s = state.settings || {};
  const year = document.getElementById('footer-year');
  if (year) year.textContent = String(new Date().getFullYear());

  const javaBtn = document.getElementById('footer-java-addr');
  if (javaBtn) {
    javaBtn.textContent = s.java_address || '—';
    javaBtn.setAttribute('data-copy', s.java_address || '');
  }

  const mail = document.getElementById('footer-support-email');
  if (mail) {
    if (s.support_email) {
      mail.textContent = s.support_email;
      mail.setAttribute('href', `mailto:${s.support_email}`);
    } else {
      mail.textContent = 'Suporte em breve';
      mail.setAttribute('href', '#/?sec=faq');
    }
  }
  const discord = document.getElementById('footer-support-discord');
  if (discord) {
    if (s.support_discord) {
      discord.textContent = s.support_discord;
      discord.setAttribute('href', '#/?sec=faq');
    } else {
      discord.textContent = 'Comunidade do servidor';
      discord.setAttribute('href', '#/?sec=faq');
    }
  }
}

function notFound() {
  app.innerHTML = `
    <section class="page-head">
      <div class="container" style="text-align:center">
        <span class="eyebrow">Erro 404</span>
        <h1>Página <span class="gold-text">não encontrada</span></h1>
        <p>O endereço acessado não existe ou foi movido.</p>
        <div style="margin-top:18px"><a class="btn btn-gold" href="#/">Voltar ao início</a></div>
      </div>
    </section>`;
}

async function renderRoute() {
  const { path, query } = parseHash();
  currentPath = path;
  if (typeof window.PrestigeApp.onRouteLeave === 'function') {
    try { window.PrestigeApp.onRouteLeave(); } catch (_) { /* ignore */ }
    window.PrestigeApp.onRouteLeave = null;
  }
  syncHeader(path);
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

  try {
    if (path === '/' || path === '') {
      renderHome(app);
      const sec = query.get('sec');
      if (sec) {
        setTimeout(() => {
          const el = document.getElementById(sec);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
      return;
    }
    if (path === '/loja') return renderLoja(app, query);
    if (path.startsWith('/produto/')) {
      const slug = decodeURIComponent(path.slice('/produto/'.length));
      return renderProduct(app, slug, query);
    }
    if (path === '/entrar') return renderLogin(app, query);
    if (path === '/cadastrar') return renderRegister(app, query);
    if (path === '/recuperar-senha') return renderForgot(app, query);
    if (path === '/redefinir-senha') return renderReset(app, query);
    if (path === '/conta') return renderAccount(app, query);
    if (path.startsWith('/conta/pedido/')) {
      const id = decodeURIComponent(path.slice('/conta/pedido/'.length));
      return renderOrder(app, id);
    }
    if (path === '/admin' || path.startsWith('/admin/')) return renderAdmin(app, path, query);
    return notFound();
  } catch (err) {
    console.error('[prestige] route error', err);
    app.innerHTML = `<section class="page-head"><div class="container" style="text-align:center">
      <h1>Algo inesperado <span class="gold-text">aconteceu</span></h1>
      <p>Não foi possível carregar esta página agora. Tente novamente.</p>
      <div style="margin-top:18px"><a class="btn btn-gold" href="#/">Voltar ao início</a></div></div></section>`;
  }
}

/* ------------------------------------------------------------------ logo 5 clicks (discreet admin entry) */

function bindLogoReveal() {
  const logo = document.getElementById('brand-logo');
  const reveal = document.getElementById('admin-reveal');
  if (!logo || !reveal) return;

  if (sessionStorage.getItem('prestige_admin_reveal') === '1') reveal.hidden = false;

  let clicks = 0;
  let timer = null;
  logo.addEventListener('click', (e) => {
    clicks += 1;
    clearTimeout(timer);
    timer = setTimeout(() => { clicks = 0; }, 2200);

    if (clicks >= 5) {
      clicks = 0;
      clearTimeout(timer);
      e.preventDefault();
      sessionStorage.setItem('prestige_admin_reveal', '1');
      reveal.hidden = false;
      reveal.classList.add('flash');
      setTimeout(() => reveal.classList.remove('flash'), 900);
      if (!window.location.hash.startsWith('#/admin')) navigate('#/admin');
    }
  });
}

/* ------------------------------------------------------------------ mobile menu + copy chips */

function bindChrome() {
  const toggle = document.getElementById('menu-toggle');
  const nav = document.getElementById('main-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) {
        nav.classList.remove('open');
        toggle.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-copy], [data-copy-addr]');
    if (!el) return;
    const value = el.getAttribute('data-copy') || el.getAttribute('data-copy-addr') || '';
    if (!value || value === '—') return;
    const { copyText } = await import('./ui.js');
    const ok = await copyText(value);
    toast(ok ? 'Copiado para a área de transferência.' : 'Não foi possível copiar.', ok ? 'ok' : 'error', 2400);
  });
}

/* ------------------------------------------------------------------ ambient particles */

function startAmbient() {
  const canvas = document.getElementById('ambient-particles');
  if (!canvas) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let width = 0;
  let height = 0;
  let particles = [];
  let last = 0;

  const resize = () => {
    width = canvas.width = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2);
    height = canvas.height = window.innerHeight * Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    const count = Math.min(48, Math.max(18, Math.round(window.innerWidth / 34)));
    particles = Array.from({ length: count }, () => spawn(true));
  };

  const spawn = (anywhere) => ({
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : height + 12,
    r: (Math.random() * 1.6 + 0.5) * (window.devicePixelRatio || 1),
    speed: (Math.random() * 0.22 + 0.06) * (window.devicePixelRatio || 1),
    drift: (Math.random() - 0.5) * 0.18 * (window.devicePixelRatio || 1),
    alpha: Math.random() * 0.4 + 0.12,
    phase: Math.random() * Math.PI * 2,
    hue: Math.random() > 0.75 ? '232,203,142' : '197,161,91',
  });

  const frame = (ts) => {
    if (ts - last < 33) {
      requestAnimationFrame(frame);
      return;
    }
    last = ts;
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      p.y -= p.speed;
      p.x += p.drift + Math.sin(p.phase + p.y * 0.002) * 0.35;
      p.phase += 0.012;
      if (p.y < -14 || p.x < -20 || p.x > width + 20) particles[i] = spawn(false);
      const twinkle = 0.65 + Math.sin(p.phase * 1.7) * 0.35;
      ctx.beginPath();
      ctx.fillStyle = `rgba(${p.hue},${(p.alpha * twinkle).toFixed(3)})`;
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  };

  resize();
  window.addEventListener('resize', resize, { passive: true });
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ boot */

window.PrestigeApp = {
  navigate,
  refreshHeader: () => syncHeader(currentPath),
  refreshStore: async () => {
    await loadStore(true);
    syncFooter();
    syncHeader(currentPath);
    return state;
  },
  onLeave: null,
  onRouteLeave: null,
};

async function boot() {
  bindLogoReveal();
  bindChrome();
  startAmbient();

  try {
    await loadStore(true);
  } catch (err) {
    console.error('[prestige] store load failed', err);
  }

  try {
    await loadSession();
  } catch (err) {
    console.error('[prestige] session load failed', err);
  }

  syncFooter();
  syncHeader(parseHash().path);

  window.addEventListener('hashchange', renderRoute);

  const loader = app.querySelector('.page-loader');
  if (loader) loader.remove();
  renderRoute();
}

boot();
