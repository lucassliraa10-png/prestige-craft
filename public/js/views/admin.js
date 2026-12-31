// Admin dashboard: discreet login, overview, orders/payments, products,
// customers, RCON delivery queue, admins & roles, audit logs, settings.
import { state, adminCan, loadSession } from '../store.js';
import { api, errorMessage, isAuthError } from '../api.js';
import {
  esc, money, icon, fmtDate, toast, openModal, closeModal, confirmModal,
  emptyState, spinnerBlock, pill, ORDER_STATUS, PAYMENT_STATUS,
  copyText,
} from '../ui.js';

const TABS = [
  { key: 'visao', label: 'Visão geral', desc: 'Vendas, pagamentos e status da operação.', iconName: 'chart', perms: ['overview.view'] },
  { key: 'pedidos', label: 'Pedidos', desc: 'Pedidos, comprovantes e verificação de pagamentos.', iconName: 'scroll', perms: ['orders.manage', 'payments.verify'] },
  { key: 'produtos', label: 'Produtos', desc: 'Kits, preços, disponibilidade e comandos de entrega.', iconName: 'chest', perms: ['products.manage'] },
  { key: 'clientes', label: 'Clientes', desc: 'Contas, histórico de compras e bloqueio.', iconName: 'users', perms: ['customers.manage'] },
  { key: 'entregas', label: 'Entregas', desc: 'Fila de entrega via RCON, tentativas e registros.', iconName: 'server', perms: ['delivery.manage'] },
  { key: 'cargos', label: 'Admins e permissões', desc: 'Administradores, cargos e permissões.', iconName: 'shieldCheck', perms: ['roles.manage'] },
  { key: 'auditoria', label: 'Auditoria', desc: 'Registro de ações administrativas e do sistema.', iconName: 'layers', perms: ['audit.view'] },
  { key: 'config', label: 'Configurações', desc: 'Dados da loja, PIX e integrações.', iconName: 'settings', perms: ['settings.manage'] },
];

const vis = (t) => t.perms.some((p) => adminCan(p));

function tabFromPath(path) {
  const parts = String(path || '').replace(/\/+$/, '').split('/').filter(Boolean);
  return parts[1] || '';
}

function fail(el, err) {
  if (isAuthError(err)) {
    state.admin = null;
    const root = document.getElementById('app');
    if (root) renderAdminLogin(root);
    return;
  }
  if (el) el.innerHTML = `<div class="note-banner danger">${esc(errorMessage(err))}</div>`;
  toast(errorMessage(err), 'error');
}

/* ------------------------------------------------------------------ entry */

export async function renderAdmin(root, path) {
  if (!state.admin) {
    try { await loadSession(); } catch (_) { /* ignore */ }
  }
  if (!state.admin) {
    renderAdminLogin(root);
    return;
  }
  const tabs = TABS.filter(vis);
  if (!tabs.length) {
    root.innerHTML = `<section class="section"><div class="container">${emptyState('lock', 'Sem permissões', 'Sua conta administrativa não possui permissões ativas. Peça a um administrador para ajustar seu cargo.')}<div class="form-actions"><button class="btn btn-dark" id="admin-logout-2" type="button">${icon('logout')} Sair</button></div></div></section>`;
    root.querySelector('#admin-logout-2')?.addEventListener('click', () => adminLogout());
    return;
  }
  const wanted = tabFromPath(path);
  const tab = tabs.find((t) => t.key === wanted) || tabs[0];
  renderShell(root, tab, tabs);
}

function adminLogout() {
  api.post('/admin/auth/logout', {}).catch(() => {});
  state.admin = null;
  toast('Sessão administrativa encerrada.', 'info');
  if (window.PrestigeApp?.navigate) window.PrestigeApp.navigate('#/');
  else window.location.hash = '#/';
}

/* ------------------------------------------------------------------ login */

function renderAdminLogin(root) {
  root.innerHTML = `
    <section class="auth-wrap admin-login">
      <div class="auth-card">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:6px">
          <span class="brand-mark sm">${icon('shieldCheck')}</span>
          <div>
            <div class="admin-brand" style="padding:0;border:none;margin:0"><div class="ab-name">PRESTIGE · ADMIN</div><div class="ab-sub">Acesso restrito à administração</div></div>
          </div>
        </div>
        <p class="form-note">Área protegida. Entre com suas credenciais administrativas.</p>
        <form id="admin-login-form" novalidate>
          <div class="field">
            <label for="al-email">E-mail</label>
            <input class="input" id="al-email" name="email" type="email" autocomplete="username" required placeholder="voce@email.com">
          </div>
          <div class="field">
            <label for="al-pass">Senha</label>
            <input class="input" id="al-pass" name="password" type="password" autocomplete="current-password" required placeholder="••••••••">
          </div>
          <div class="form-error" id="al-err" hidden></div>
          <div class="form-actions">
            <button class="btn btn-gold btn-block" type="submit" id="al-submit">Entrar no painel</button>
          </div>
        </form>
        <div class="auth-alt"><a href="#/">Voltar para a loja</a></div>
      </div>
    </section>`;

  const form = root.querySelector('#admin-login-form');
  const err = root.querySelector('#al-err');
  const btn = root.querySelector('#al-submit');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Verificando…';
    try {
      const data = await api.post('/admin/auth/login', {
        email: form.email.value.trim(),
        password: form.password.value,
      });
      state.admin = data.admin;
      toast('Bem-vindo ao painel PRESTIGE.', 'ok');
      renderAdmin(root, '/admin');
    } catch (e) {
      err.textContent = errorMessage(e);
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Entrar no painel';
    }
  });
}

/* ------------------------------------------------------------------ shell */

function renderShell(root, tab, tabs) {
  root.innerHTML = `
    <div class="admin-shell">
      <aside class="admin-side">
        <div class="admin-brand">
          <div class="ab-name">PRESTIGE · ADMIN</div>
          <div class="ab-sub">Painel de gestão da loja</div>
        </div>
        <nav class="admin-nav" aria-label="Navegação administrativa">
          ${tabs.map((t) => `
            <a class="admin-nav-btn${t.key === tab.key ? ' active' : ''}" href="#/admin/${t.key}" data-tab="${t.key}">
              ${icon(t.iconName)}<span>${esc(t.label)}</span>
            </a>`).join('')}
        </nav>
        <div style="margin-top:18px;padding:12px 6px 0;border-top:1px solid var(--line);display:grid;gap:8px">
          <a class="btn btn-dark btn-sm btn-block" href="#/">Ver loja</a>
          <button class="btn btn-dark btn-sm btn-block" id="admin-logout" type="button">${icon('logout')} Sair</button>
        </div>
      </aside>
      <main class="admin-main">
        <div class="admin-topbar">
          <div>
            <h1>${esc(tab.label)}</h1>
            <span style="color:var(--muted);font-size:12.5px">${esc(tab.desc)}</span>
          </div>
          <div class="admin-user">
            <span><strong style="color:var(--text-2)">${esc(state.admin.name || state.admin.email)}</strong> · ${esc(state.admin.role?.name || 'Administrador')}</span>
            <button class="btn btn-dark btn-sm" id="admin-refresh" type="button">${icon('refresh')} Atualizar</button>
          </div>
        </div>
        <div id="admin-content">${spinnerBlock('Carregando painel…')}</div>
      </main>
    </div>`;

  root.querySelector('#admin-logout').addEventListener('click', adminLogout);
  const content = root.querySelector('#admin-content');
  const painters = {
    visao: overviewTab,
    pedidos: ordersTab,
    produtos: productsTab,
    clientes: customersTab,
    entregas: deliveryTab,
    cargos: rolesTab,
    auditoria: auditTab,
    config: settingsTab,
  };
  const paint = () => {
    content.innerHTML = spinnerBlock('Carregando…');
    Promise.resolve(painters[tab.key](content)).catch((err) => fail(content, err));
  };
  root.querySelector('#admin-refresh').addEventListener('click', paint);
  root.querySelectorAll('.admin-nav-btn').forEach((a) => {
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (window.PrestigeApp?.navigate) window.PrestigeApp.navigate(`#/admin/${a.dataset.tab}`);
      else window.location.hash = `#/admin/${a.dataset.tab}`;
    });
  });
  paint();
}

/* ------------------------------------------------------------------ helpers */

function tableHtml(headers, rowsHtml, empty) {
  if (!rowsHtml) return empty || emptyState('box', 'Nada por aqui', 'Nenhum registro encontrado.');
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function kvRow(label, value) {
  return `<div class="kv-row"><span style="color:var(--muted)">${esc(label)}</span><span style="text-align:right">${value}</span></div>`;
}

function jsonBlock(obj) {
  if (obj == null) return '';
  try {
    const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
    return `<div class="log-block">${esc(text)}</div>`;
  } catch (_) {
    return '';
  }
}

function reasonModal({ title, label, placeholder = '', confirmLabel = 'Confirmar', initial = '' }) {
  return new Promise((resolve) => {
    openModal({
      title,
      html: `
        <div class="field">
          <label for="reason-input">${esc(label)}</label>
          <textarea class="input" id="reason-input" rows="3" placeholder="${esc(placeholder)}">${esc(initial)}</textarea>
        </div>
        <div class="form-actions" style="justify-content:flex-end">
          <button class="btn btn-dark" type="button" data-r-cancel>Cancelar</button>
          <button class="btn btn-danger" type="button" data-r-ok>${esc(confirmLabel)}</button>
        </div>`,
      onMount(card) {
        const ta = card.querySelector('#reason-input');
        card.querySelector('[data-r-cancel]').addEventListener('click', () => { closeModal(); resolve(null); });
        card.querySelector('[data-r-ok]').addEventListener('click', () => {
          const value = ta.value.trim();
          closeModal();
          resolve(value);
        });
      },
    });
  });
}

/* ------------------------------------------------------------------ overview */

async function overviewTab(el) {
  const data = await api.get('/admin/overview');
  const s = data.stats || {};
  const integ = data.integrations || {};
  const rcon = integ.rcon || {};
  const rconOk = Boolean(rcon.configured);
  const top = data.top_products || [];
  const recent = data.recent_orders || [];
  const logs = data.recent_audit || [];

  const banners = [];
  if (!rconOk) {
    banners.push(`<div class="note-banner warn">${icon('alert')} <strong>RCON não configurado.</strong> As entregas ficam na fila até que as variáveis RCON_HOST, RCON_PORT e RCON_PASSWORD sejam definidas no servidor.</div>`);
  }
  if (!integ.webhook_configured) {
    banners.push(`<div class="note-banner">${icon('info')} <strong>Pagamentos em modo manual.</strong> Pedidos ficam pendentes até a análise do comprovante por um administrador. Nenhuma confirmação automática é simulada.</div>`);
  }
  if (!integ.delivery_auto) {
    banners.push(`<div class="note-banner warn">${icon('alert')} <strong>Entrega automática desativada.</strong> Ative em Configurações para processar a fila automaticamente após a confirmação do pagamento.</div>`);
  }

  const stat = (label, value, cls, hint, ico) => `
    <div class="stat-card">
      <div class="sc-label">${icon(ico || 'chart')} ${esc(label)}</div>
      <div class="sc-value ${cls || ''}">${value}</div>
      ${hint ? `<div class="sc-hint">${esc(hint)}</div>` : ''}
    </div>`;

  el.innerHTML = `
    ${banners.join('')}
    <div class="stat-grid">
      ${stat('Receita confirmada', money(s.revenue_total_cents), 'gold', 'Total de pagamentos confirmados', 'chart')}
      ${stat('Receita hoje', money(s.revenue_today_cents), '', '', 'clock')}
      ${stat('Receita 30 dias', money(s.revenue_30d_cents), '', '', 'chart')}
      ${stat('Clientes', String(s.total_customers ?? 0), '', 'Contas cadastradas', 'users')}
      ${stat('Pedidos', String(s.total_orders ?? 0), '', '', 'scroll')}
      ${stat('Pagamentos confirmados', String(s.confirmed_payments ?? 0), 'ok', '', 'check')}
      ${stat('Pendentes', String(s.pending_payments ?? 0), 'warn', 'Aguardando pagamento', 'clock')}
      ${stat('Aguardando análise', String(s.awaiting_review ?? 0), 'warn', 'Comprovantes enviados', 'eye')}
      ${stat('Comprovantes recusados', String(s.rejected_payments ?? 0), 'danger', '', 'x')}
    </div>

    <div class="detail-grid" style="margin-top:18px">
      <section class="panel">
        <h3 style="margin-bottom:10px">Kits mais vendidos</h3>
        ${tableHtml(
          ['Produto', 'Vendas'],
          top.map((p) => `<tr><td>${esc(p.product_name || p.name || '—')}</td><td>${esc(String(p.units ?? 0))}${p.revenue_cents ? ` · ${money(p.revenue_cents)}` : ''}</td></tr>`).join(''),
          emptyState('box', 'Sem vendas ainda', 'Os kits mais vendidos aparecerão aqui após as primeiras compras.'),
        )}
      </section>
      <section class="panel">
        <h3 style="margin-bottom:10px">Pedidos recentes</h3>
        ${tableHtml(
          ['Pedido', 'Cliente', 'Valor', 'Status'],
          recent.map((o) => `
            <tr>
              <td><button class="btn btn-ghost btn-sm" type="button" data-open-order="${esc(o.id)}">#${esc(String(o.order_number ?? ''))}</button></td>
              <td>${esc(o.customer_email || o.customer_name || '—')}</td>
              <td>${money(o.amount_cents)}</td>
              <td>${pill(ORDER_STATUS, o.status)}</td>
            </tr>`).join(''),
          emptyState('scroll', 'Nenhum pedido ainda', 'Os pedidos aparecerão aqui em tempo real.'),
        )}
        <div style="margin-top:10px"><a class="btn btn-dark btn-sm" href="#/admin/pedidos">Ver todos os pedidos</a></div>
      </section>
    </div>

    <section class="panel" style="margin-top:18px">
      <h3 style="margin-bottom:10px">Auditoria recente</h3>
      ${logs.length ? `<div class="kv">${logs.map((l) => kvRow(`${l.action || '—'} · ${l.actor_email || l.actor_type || 'sistema'}`, `<span style="color:var(--muted);font-size:12px">${esc(fmtDate(l.created_at))}</span>`)).join('')}</div>` : emptyState('layers', 'Sem registros', 'As ações administrativas serão registradas aqui.')}
    </section>`;

  el.querySelectorAll('[data-open-order]').forEach((b) => {
    b.addEventListener('click', () => openOrderModal(b.dataset.openOrder, { onChanged: () => paintCurrent(el, overviewTab) }));
  });
}

function paintCurrent(el, painter) {
  Promise.resolve(painter(el)).catch((err) => fail(el, err));
}

/* ------------------------------------------------------------------ orders */

const ORDER_FILTERS = [
  ['', 'Todos os status'],
  ['pending', 'Aguardando pagamento'],
  ['awaiting_verification', 'Comprovante em análise'],
  ['paid', 'Pago'],
  ['delivered', 'Entregue'],
  ['cancelled', 'Cancelado'],
];

async function ordersTab(el) {
  el.innerHTML = `
    <div class="toolbar">
      <input class="input" type="search" id="oq-search" placeholder="Buscar por nº, e-mail ou nick…" autocomplete="off">
      <select class="input" id="oq-status" aria-label="Filtrar por status">
        ${ORDER_FILTERS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}
      </select>
      <button class="btn btn-dark btn-sm" id="oq-refresh" type="button">${icon('refresh')} Atualizar</button>
    </div>
    <div id="oq-list">${spinnerBlock('Carregando pedidos…')}</div>`;

  const list = el.querySelector('#oq-list');
  const search = el.querySelector('#oq-search');
  const statusSel = el.querySelector('#oq-status');

  const load = async () => {
    const params = new URLSearchParams();
    if (statusSel.value) params.set('status', statusSel.value);
    if (search.value.trim()) params.set('q', search.value.trim());
    const data = await api.get(`/admin/orders${params.toString() ? `?${params}` : ''}`);
    const orders = data.orders || [];
    list.innerHTML = tableHtml(
      ['Pedido', 'Cliente', 'Nick', 'Produto', 'Valor', 'Pagamento', 'Status', 'Entrega', 'Data', ''],
      orders.map((o) => {
        const deliveryText = o.delivery_delivered || o.delivery_pending || o.delivery_failed
          ? `<span style="color:var(--muted);font-size:12px">✓ ${o.delivery_delivered || 0} · … ${o.delivery_pending || 0}${o.delivery_failed ? ` · ✕ ${o.delivery_failed}` : ''}</span>`
          : '<span style="color:var(--muted)">—</span>';
        return `
        <tr>
          <td><strong>#${esc(String(o.order_number))}</strong></td>
          <td>${esc(o.customer_email || '—')}</td>
          <td>${esc(o.minecraft_username || '—')}</td>
          <td>${esc(o.product_name || '—')}</td>
          <td>${money(o.amount_cents)}</td>
          <td>${pill(PAYMENT_STATUS, o.payment_status || 'pending')}</td>
          <td>${pill(ORDER_STATUS, o.status)}</td>
          <td>${deliveryText}</td>
          <td style="white-space:nowrap">${esc(fmtDate(o.created_at))}</td>
          <td><button class="btn btn-gold btn-sm" type="button" data-open-order="${esc(o.id)}">Detalhes</button></td>
        </tr>`;
      }).join(''),
      emptyState('scroll', 'Nenhum pedido encontrado', 'Ajuste os filtros ou aguarde novas compras.'),
    );
    list.querySelectorAll('[data-open-order]').forEach((b) => {
      b.addEventListener('click', () => openOrderModal(b.dataset.openOrder, { onChanged: load }));
    });
  };

  search.addEventListener('input', () => { clearTimeout(search._t); search._t = setTimeout(() => load().catch((e) => fail(list, e)), 300); });
  statusSel.addEventListener('change', () => load().catch((e) => fail(list, e)));
  el.querySelector('#oq-refresh').addEventListener('click', () => { list.innerHTML = spinnerBlock(); load().catch((e) => fail(list, e)); });
  await load();
}

async function openOrderModal(orderId, opts = {}) {
  try {
    const data = await api.get(`/admin/orders/${orderId}`);
    paintOrderModal(data.order, opts);
  } catch (err) {
    if (isAuthError(err)) { state.admin = null; const r = document.getElementById('app'); if (r) renderAdminLogin(r); return; }
    toast(errorMessage(err), 'error');
  }
}

function deliveryStatusLabel(item) {
  return item.status || 'pending';
}

function paintOrderModal(order, opts) {
  const p = order.payment;
  const canOrders = adminCan('orders.manage');
  const canPay = adminCan('payments.verify');
  const canDeliver = adminCan('delivery.manage');
  const pendingPay = ['pending', 'awaiting_verification'].includes(order.status);
  const hasFailed = (order.delivery || []).some((d) => d.status === 'failed');

  const deliveryRows = (order.delivery || []).map((d) => `
    <div class="panel" style="margin-top:10px;background:var(--bg-3)">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
        <div>
          <strong>${esc(d.minecraft_username)}</strong> · <span style="color:var(--muted);font-size:12px">ação ${esc(d.delivery_action)}</span>
          <div style="color:var(--muted);font-size:12px">Tentativas: ${esc(String(d.attempts ?? 0))}/${esc(String(d.max_attempts ?? 0))}${d.last_error ? ` · Último erro: ${esc(d.last_error)}` : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          ${pill(DELIVERY_PILL, d.status)}
          ${canDeliver && d.status !== 'delivered' && d.status !== 'processing' ? `<button class="btn btn-dark btn-sm" type="button" data-retry-item="${esc(d.id)}">${icon('refresh')} Repetir</button>` : ''}
        </div>
      </div>
      ${(d.logs || []).length ? `<div class="log-block" style="margin-top:8px">${esc(d.logs.map((l) => `[${fmtDate(l.created_at)}] tentativa ${l.attempt ?? '?'} · ${l.status || ''}${l.error ? ` — erro: ${l.error}` : ''}${l.response ? ` — resposta: ${l.response}` : ''}`).join('\n'))}</div>` : ''}
    </div>`).join('');

  const html = `
    <div class="kv">
      ${kvRow('Pedido', `#${esc(String(order.order_number))} · ${esc(fmtDate(order.created_at))}`)}
      ${kvRow('Status do pedido', pill(ORDER_STATUS, order.status))}
      ${kvRow('Cliente', `${esc(order.customer.email)}${order.customer.display_name ? ` (${esc(order.customer.display_name)})` : ''}`)}
      ${kvRow('Nick Minecraft (entrega)', `<strong style="color:var(--gold-bright)">${esc(order.minecraft_username)}</strong>`)}
      ${kvRow('Nick no perfil', esc(order.customer.minecraft_username || '—'))}
    </div>

    <h3 style="margin:18px 0 8px">Itens</h3>
    ${tableHtml(
      ['Produto', 'Ação', 'Qtd', 'Unitário', 'Subtotal', 'Entrega'],
      (order.items || []).map((i) => `<tr>
        <td>${esc(i.product_name)}</td>
        <td>${esc(i.delivery_action || '—')}</td>
        <td>${esc(String(i.quantity ?? 1))}</td>
        <td>${money(i.unit_price_cents)}</td>
        <td>${money((i.unit_price_cents || 0) * (i.quantity || 1))}</td>
        <td>${pill(DELIVERY_PILL, i.delivery_status || 'pending')}</td>
      </tr>`).join(''),
    )}

    <h3 style="margin:18px 0 8px">Pagamento</h3>
    ${p ? `
      <div class="kv">
        ${kvRow('Status do pagamento', pill(PAYMENT_STATUS, p.status))}
        ${kvRow('Método / provedor', esc(`${p.method || 'Pix'}${p.provider ? ` · ${p.provider}` : ''}`))}
        ${kvRow('Valor', money(p.amount_cents ?? order.amount_cents))}
        ${p.created_at ? kvRow('Criado em', esc(fmtDate(p.created_at))) : ''}
        ${p.receipt_uploaded_at || p.uploaded_at ? kvRow('Comprovante enviado', esc(fmtDate(p.receipt_uploaded_at || p.uploaded_at))) : ''}
        ${p.verified_at ? kvRow('Confirmado em', esc(fmtDate(p.verified_at))) : ''}
        ${p.verified_by_email ? kvRow('Confirmado por', esc(p.verified_by_email)) : ''}
        ${p.rejection_reason ? kvRow('Motivo da recusa', esc(p.rejection_reason)) : ''}
        ${kvRow('Comprovante', p.has_receipt ? `<a class="btn btn-dark btn-sm" href="/api/receipts/${esc(order.id)}" target="_blank" rel="noopener">${icon('eye')} Ver comprovante</a>` : '<span style="color:var(--muted)">Sem comprovante enviado</span>')}
      </div>
      <div class="form-actions" style="margin-top:12px">
        ${canPay && pendingPay ? `
          <button class="btn btn-gold" type="button" data-order-act="confirm">${icon('check')} Confirmar pagamento</button>
          <button class="btn btn-danger" type="button" data-order-act="reject">${icon('x')} Recusar comprovante</button>` : ''}
        ${canOrders && pendingPay ? `<button class="btn btn-dark" type="button" data-order-act="cancel">Cancelar pedido</button>` : ''}
      </div>
      <p class="form-note">A confirmação manual libera a entrega na fila RCON. Nada é entregue antes do pagamento confirmado.</p>
    ` : `<div class="note-banner">Nenhum registro de pagamento vinculado a este pedido.</div>`}

    <h3 style="margin:18px 0 8px">Fila de entrega (RCON)</h3>
    ${(order.delivery || []).length ? deliveryRows : emptyState('server', 'Sem entregas na fila', 'Assim que o pagamento for confirmado, a entrega entra na fila.')}
    ${canDeliver && hasFailed ? `<div class="form-actions"><button class="btn btn-gold btn-sm" type="button" data-order-act="retry-delivery">${icon('refresh')} Reenviar entregas falhas</button></div>` : ''}`;

  openModal({
    title: `Pedido #${order.order_number}`,
    wide: true,
    html,
    onMount(card) {
      const refresh = async () => {
        await openOrderModal(order.id, opts);
        if (opts.onChanged) await Promise.resolve(opts.onChanged());
      };

      card.querySelector('[data-order-act="confirm"]')?.addEventListener('click', async () => {
        const ok = await confirmModal({
          title: 'Confirmar pagamento',
          message: `Confirmar o recebimento de ${money(order.amount_cents)} do pedido #${order.order_number} e liberar a entrega?`,
          confirmLabel: 'Confirmar pagamento',
        });
        if (!ok) { paintOrderModal(order, opts); return; }
        try {
          await api.post(`/admin/orders/${order.id}/confirm-payment`, {});
          toast('Pagamento confirmado e entrega enfileirada.', 'ok');
          await refresh();
        } catch (err) { toast(errorMessage(err), 'error'); paintOrderModal(order, opts); }
      });

      card.querySelector('[data-order-act="reject"]')?.addEventListener('click', async () => {
        const reason = await reasonModal({
          title: 'Recusar comprovante',
          label: 'Motivo da recusa (opcional, visível ao cliente)',
          placeholder: 'Ex.: comprovante ilegível, valor divergente…',
          confirmLabel: 'Recusar comprovante',
        });
        if (reason === null) { paintOrderModal(order, opts); return; }
        try {
          await api.post(`/admin/orders/${order.id}/reject-payment`, { reason });
          toast('Comprovante recusado. O pedido voltou para aguardando pagamento.', 'ok');
          await refresh();
        } catch (err) { toast(errorMessage(err), 'error'); paintOrderModal(order, opts); }
      });

      card.querySelector('[data-order-act="cancel"]')?.addEventListener('click', async () => {
        const reason = await reasonModal({
          title: 'Cancelar pedido',
          label: 'Motivo do cancelamento (opcional)',
          placeholder: 'Ex.: cliente desistiu da compra…',
          confirmLabel: 'Cancelar pedido',
        });
        if (reason === null) { paintOrderModal(order, opts); return; }
        try {
          await api.post(`/admin/orders/${order.id}/cancel`, { reason });
          toast('Pedido cancelado.', 'ok');
          await refresh();
        } catch (err) { toast(errorMessage(err), 'error'); paintOrderModal(order, opts); }
      });

      card.querySelector('[data-order-act="retry-delivery"]')?.addEventListener('click', async () => {
        try {
          await api.post(`/admin/orders/${order.id}/retry-delivery`, {});
          toast('Entregas falhas reenfileiradas.', 'ok');
          await refresh();
        } catch (err) { toast(errorMessage(err), 'error'); paintOrderModal(order, opts); }
      });

      card.querySelectorAll('[data-retry-item]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await api.post(`/admin/delivery/${b.dataset.retryItem}/retry`, {});
            toast('Tentativa de entrega reenfileirada.', 'ok');
            await refresh();
          } catch (err) { toast(errorMessage(err), 'error'); paintOrderModal(order, opts); }
        });
      });
    },
  });
}

const DELIVERY_PILL = {
  pending: { label: 'Na fila', cls: 'warn', icon: 'clock' },
  processing: { label: 'Processando', cls: 'info', icon: 'refresh' },
  delivered: { label: 'Entregue', cls: 'ok', icon: 'check' },
  failed: { label: 'Falhou', cls: 'danger', icon: 'alert' },
};

/* ------------------------------------------------------------------ products */

async function productsTab(el) {
  const data = await api.get('/admin/products');
  const products = data.products || [];
  const meta = { presets: data.presets || [], icons: data.icons || [], accents: data.accents || [], categories: data.categories || [] };

  const load = async () => {
    const fresh = await api.get('/admin/products');
    meta.presets = fresh.presets || [];
    meta.icons = fresh.icons || [];
    meta.accents = fresh.accents || [];
    meta.categories = fresh.categories || [];
    paintProducts(el, fresh.products || [], meta);
  };

  const draw = () => paintProducts(el, products, meta);
  draw();
  el._reloadProducts = load;
}

function paintProducts(el, products, meta) {
  const rows = products.map((p) => `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px">
          <span style="width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:9px;color:var(--gold-bright)">${icon(p.icon_key || 'diamond')}</span>
          <div>
            <strong>${esc(p.name)}</strong>
            <div style="color:var(--muted);font-size:11.5px">/${esc(p.slug)}</div>
          </div>
        </div>
      </td>
      <td>${esc(p.category_label || p.category)}</td>
      <td>${money(p.price_cents)}</td>
      <td style="font-family:ui-monospace,monospace;font-size:11.5px">${esc(p.delivery_action || '—')}</td>
      <td>${p.is_available ? '<span class="pill ok">Disponível</span>' : '<span class="pill danger">Indisponível</span>'}</td>
      <td>${esc(String(p.sort_order ?? 0))}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-dark btn-sm" type="button" data-edit-product="${esc(p.id)}">${icon('edit')} Editar</button>
        <button class="btn btn-dark btn-sm" type="button" data-del-product="${esc(p.id)}">${icon('trash')} Excluir</button>
      </td>
    </tr>`).join('');

  el.innerHTML = `
    <div class="toolbar">
      <button class="btn btn-gold btn-sm" type="button" id="prod-new">${icon('plus')} Novo produto</button>
      <span style="color:var(--muted);font-size:12.5px">${esc(String(products.length))} produto(s) cadastrado(s)</span>
    </div>
    ${tableHtml(['Produto', 'Categoria', 'Preço', 'Ação de entrega', 'Status', 'Ordem', ''], rows, emptyState('chest', 'Nenhum produto', 'Cadastre o primeiro kit da loja.'))}`;

  el.querySelector('#prod-new').addEventListener('click', () => openProductModal(null, meta, el));
  el.querySelectorAll('[data-edit-product]').forEach((b) => {
    b.addEventListener('click', () => {
      const p = products.find((x) => x.id === b.dataset.editProduct);
      if (p) openProductModal(p, meta, el);
    });
  });
  el.querySelectorAll('[data-del-product]').forEach((b) => {
    b.addEventListener('click', async () => {
      const p = products.find((x) => x.id === b.dataset.delProduct);
      if (!p) return;
      const ok = await confirmModal({
        title: 'Excluir produto',
        message: `Excluir "${p.name}"? Se houver pedidos no histórico, o produto será arquivado (oculto da loja) para preservar os registros.`,
        confirmLabel: 'Excluir',
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await api.del(`/admin/products/${p.id}`);
        toast(res?.message || 'Produto excluído.', 'ok');
        await reloadProductsTab(el);
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
  });
}

async function reloadProductsTab(el) {
  if (typeof el._reloadProducts === 'function') await el._reloadProducts();
  else await productsTab(el);
  window.PrestigeApp?.refreshStore?.();
}

function sectionEditorHtml(sections) {
  const list = sections.length ? sections : [];
  return list.map((s, i) => `
    <div class="panel" data-section style="background:var(--bg-3);padding:12px;margin-top:8px">
      <div class="form-row">
        <div class="field">
          <label>Título da seção</label>
          <input class="input" data-s-title placeholder="Ex.: O que você recebe" value="${esc(s.title || '')}">
        </div>
        <div class="field">
          <label>Texto (opcional)</label>
          <input class="input" data-s-text placeholder="Descrição curta" value="${esc(s.text || '')}">
        </div>
      </div>
      <div class="field" style="margin-top:8px">
        <label>Itens (um por linha)</label>
        <textarea class="input" data-s-items rows="3" placeholder="Item 1&#10;Item 2">${esc((s.items || []).join('\n'))}</textarea>
      </div>
      <button class="btn btn-dark btn-sm" type="button" data-s-remove>${icon('x')} Remover seção</button>
    </div>`).join('');
}

function collectSections(card) {
  return Array.from(card.querySelectorAll('[data-section]')).map((sec) => ({
    title: sec.querySelector('[data-s-title]').value.trim(),
    text: sec.querySelector('[data-s-text]').value.trim(),
    items: sec.querySelector('[data-s-items]').value.split('\n').map((x) => x.trim()).filter(Boolean),
  })).filter((s) => s.title || s.text || s.items.length);
}

function openProductModal(product, meta, el) {
  const isEdit = Boolean(product);
  const presets = meta.presets || [];
  const iconsList = meta.icons && meta.icons.length ? meta.icons : ['diamond', 'sword', 'crown', 'emerald', 'flame', 'star', 'shield', 'chest'];
  const accents = meta.accents && meta.accents.length ? meta.accents : ['gold', 'diamond', 'amethyst', 'redstone'];
  const catLabels = { kits: 'Kits', vantagens: 'Vantagens', extras: 'Extras' };
  const cats = meta.categories && meta.categories.length ? meta.categories : ['kits', 'vantagens', 'extras'];
  const catOptions = cats.map((c) => {
    const key = c.key || c.value || c;
    const label = c.label || c.name || catLabels[key] || key;
    return `<option value="${esc(key)}" ${(product?.category || 'kits') === key ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');

  const html = `
    <form id="product-form" novalidate>
      <div class="form-row">
        <div class="field">
          <label for="pf-name">Nome *</label>
          <input class="input" id="pf-name" required value="${esc(product?.name || '')}" placeholder="VIP">
        </div>
        <div class="field">
          <label for="pf-sub">Subtítulo</label>
          <input class="input" id="pf-sub" value="${esc(product?.subtitle || '')}" placeholder="Vantagens para começar com força">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="pf-cat">Categoria *</label>
          <select class="input" id="pf-cat">${catOptions}</select>
        </div>
        <div class="field">
          <label for="pf-price">Preço (R$) *</label>
          <input class="input" id="pf-price" inputmode="decimal" required value="${product ? (product.price_cents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="2,50">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="pf-icon">Ícone</label>
          <select class="input" id="pf-icon">${iconsList.map((k) => `<option value="${esc(k)}" ${(product?.icon_key || 'diamond') === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label for="pf-accent">Cor de destaque</label>
          <select class="input" id="pf-accent">${accents.map((k) => `<option value="${esc(k)}" ${(product?.accent || 'gold') === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="pf-action">Ação de entrega (allowlist RCON) *</label>
          <select class="input" id="pf-action">${presets.map((p) => `<option value="${esc(p.key)}" ${(product?.delivery_action || 'kit_vip') === p.key ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label for="pf-slug">Slug (opcional)</label>
          <input class="input" id="pf-slug" value="${esc(product?.slug || '')}" placeholder="gerado pelo nome">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="pf-badge">Selo (opcional)</label>
          <input class="input" id="pf-badge" value="${esc(product?.badge || '')}" placeholder="Mais vendido">
        </div>
        <div class="field">
          <label for="pf-img">URL de imagem (opcional)</label>
          <input class="input" id="pf-img" type="url" value="${esc(product?.image_url || '')}" placeholder="https://…">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="pf-order">Ordem de exibição</label>
          <input class="input" id="pf-order" type="number" min="0" max="999" value="${esc(String(product?.sort_order ?? 0))}">
        </div>
        <div class="field">
          <label>Disponibilidade</label>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;padding-top:9px">
            <input type="checkbox" id="pf-avail" ${product ? (product.is_available ? 'checked' : '') : 'checked'} style="accent-color:var(--gold);width:16px;height:16px"> Disponível para compra
          </label>
        </div>
      </div>
      <div class="field" style="margin-top:6px">
        <label>Descrição em seções</label>
        <div id="pf-sections">${sectionEditorHtml(product?.description || [])}</div>
        <div style="margin-top:8px"><button class="btn btn-dark btn-sm" type="button" id="pf-add-section">${icon('plus')} Adicionar seção</button></div>
      </div>
      <div class="form-error" id="pf-err" hidden></div>
      <div class="form-actions" style="justify-content:flex-end">
        <button class="btn btn-dark" type="button" data-modal-close>Cancelar</button>
        <button class="btn btn-gold" type="submit" id="pf-submit">${isEdit ? 'Salvar alterações' : 'Criar produto'}</button>
      </div>
    </form>`;

  openModal({
    title: isEdit ? `Editar produto · ${product.name}` : 'Novo produto',
    wide: true,
    html,
    onMount(card) {
      const secWrap = card.querySelector('#pf-sections');
      card.querySelector('#pf-add-section').addEventListener('click', () => {
        const div = document.createElement('div');
        div.innerHTML = sectionEditorHtml([{ title: '', text: '', items: [] }]);
        secWrap.appendChild(div.firstElementChild);
        bindSectionRemove(secWrap, card);
      });
      bindSectionRemove(secWrap, card);

      const err = card.querySelector('#pf-err');
      const submit = card.querySelector('#pf-submit');
      card.querySelector('#product-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.hidden = true;
        const priceRaw = String(card.querySelector('#pf-price').value).trim().replace(/\.,/g, ',').replace(',', '.');
        const priceCents = Math.round(parseFloat(priceRaw) * 100);
        if (!card.querySelector('#pf-name').value.trim()) { err.textContent = 'Informe o nome do produto.'; err.hidden = false; return; }
        if (!Number.isFinite(priceCents) || priceCents <= 0) { err.textContent = 'Informe um preço válido em reais (ex.: 2,50).'; err.hidden = false; return; }
        const orderVal = parseInt(card.querySelector('#pf-order').value, 10);
        const body = {
          name: card.querySelector('#pf-name').value.trim(),
          subtitle: card.querySelector('#pf-sub').value.trim(),
          category: card.querySelector('#pf-cat').value,
          price_cents: priceCents,
          icon_key: card.querySelector('#pf-icon').value,
          accent: card.querySelector('#pf-accent').value,
          badge: card.querySelector('#pf-badge').value.trim() || null,
          image_url: card.querySelector('#pf-img').value.trim() || null,
          delivery_action: card.querySelector('#pf-action').value,
          is_available: card.querySelector('#pf-avail').checked,
          sort_order: Number.isFinite(orderVal) ? Math.max(0, Math.min(999, orderVal)) : 0,
          description: collectSections(card),
        };
        const slug = card.querySelector('#pf-slug').value.trim();
        if (slug) body.slug = slug;
        submit.disabled = true;
        submit.textContent = 'Salvando…';
        try {
          if (isEdit) await api.patch(`/admin/products/${product.id}`, body);
          else await api.post('/admin/products', body);
          closeModal();
          toast(isEdit ? 'Produto atualizado.' : 'Produto criado.', 'ok');
          await reloadProductsTab(el);
        } catch (e2) {
          err.textContent = errorMessage(e2);
          err.hidden = false;
          submit.disabled = false;
          submit.textContent = isEdit ? 'Salvar alterações' : 'Criar produto';
        }
      });
    },
  });
}

function bindSectionRemove(secWrap, card) {
  secWrap.querySelectorAll('[data-s-remove]').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => btn.closest('[data-section]')?.remove());
  });
}

/* ------------------------------------------------------------------ customers */

async function customersTab(el) {
  el.innerHTML = `
    <div class="toolbar">
      <input class="input" type="search" id="cq-search" placeholder="Buscar por e-mail ou nome…" autocomplete="off">
      <button class="btn btn-dark btn-sm" id="cq-refresh" type="button">${icon('refresh')} Atualizar</button>
    </div>
    <div id="cq-list">${spinnerBlock('Carregando clientes…')}</div>`;

  const list = el.querySelector('#cq-list');
  const search = el.querySelector('#cq-search');

  const load = async () => {
    const q = search.value.trim();
    const data = await api.get(`/admin/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    const rows = (data.customers || []).map((c) => `
      <tr>
        <td>
          <strong>${esc(c.display_name || '—')}</strong>
          <div style="color:var(--muted);font-size:12px">${esc(c.email)}</div>
        </td>
        <td>${esc(c.minecraft_username || '—')}</td>
        <td>${esc(String(c.orders_count ?? 0))}</td>
        <td>${money(c.total_spent_cents || 0)}</td>
        <td>${c.is_blocked ? '<span class="pill danger">Bloqueado</span>' : '<span class="pill ok">Ativo</span>'}</td>
        <td style="white-space:nowrap">${esc(fmtDate(c.created_at))}</td>
        <td><button class="btn btn-gold btn-sm" type="button" data-open-customer="${esc(c.id)}">Detalhes</button></td>
      </tr>`).join('');
    list.innerHTML = tableHtml(['Cliente', 'Nick Minecraft', 'Pedidos', 'Total gasto', 'Status', 'Registro', ''], rows, emptyState('users', 'Nenhum cliente encontrado', 'Ajuste a busca ou aguarde novos cadastros.'));
    list.querySelectorAll('[data-open-customer]').forEach((b) => {
      b.addEventListener('click', () => openCustomerModal(b.dataset.openCustomer, load));
    });
  };

  search.addEventListener('input', () => { clearTimeout(search._t); search._t = setTimeout(() => load().catch((e) => fail(list, e)), 300); });
  el.querySelector('#cq-refresh').addEventListener('click', () => { list.innerHTML = spinnerBlock(); load().catch((e) => fail(list, e)); });
  await load();
}

async function openCustomerModal(customerId, onChange) {
  try {
    const data = await api.get(`/admin/customers/${customerId}`);
    paintCustomerModal(data.customer, data.orders || [], onChange);
  } catch (err) {
    if (isAuthError(err)) { state.admin = null; const r = document.getElementById('app'); if (r) renderAdminLogin(r); return; }
    toast(errorMessage(err), 'error');
  }
}

function paintCustomerModal(c, orders, onChange) {
  const html = `
    <div class="kv">
      ${kvRow('Cliente', esc(c.display_name || '—'))}
      ${kvRow('E-mail', esc(c.email))}
      ${kvRow('Nick Minecraft', esc(c.minecraft_username || '—'))}
      ${kvRow('Status', c.is_blocked ? '<span class="pill danger">Bloqueado</span>' : '<span class="pill ok">Ativo</span>')}
      ${kvRow('Registrado em', esc(fmtDate(c.created_at)))}
    </div>
    <h3 style="margin:16px 0 8px">Histórico de pedidos</h3>
    ${tableHtml(
      ['Pedido', 'Status', 'Valor', 'Nick', 'Data'],
      orders.map((o) => `<tr>
        <td>#${esc(String(o.order_number))}</td>
        <td>${pill(ORDER_STATUS, o.status)}</td>
        <td>${money(o.amount_cents)}</td>
        <td>${esc(o.minecraft_username || '—')}</td>
        <td style="white-space:nowrap">${esc(fmtDate(o.created_at))}</td>
      </tr>`).join(''),
      emptyState('scroll', 'Sem compras', 'Este cliente ainda não fez pedidos.'),
    )}
    <div class="form-actions" style="margin-top:14px">
      <button class="btn ${c.is_blocked ? 'btn-gold' : 'btn-danger'}" type="button" data-cust-act="block">${c.is_blocked ? 'Desbloquear cliente' : 'Bloquear cliente'}</button>
      <button class="btn btn-dark" type="button" data-cust-act="reset">${icon('key')} Gerar link de redefinição</button>
    </div>
    <div id="cust-reset-box" style="margin-top:10px"></div>`;

  openModal({
    title: `Cliente · ${c.email}`,
    wide: true,
    html,
    onMount(card) {
      card.querySelector('[data-cust-act="block"]').addEventListener('click', async () => {
        const next = !c.is_blocked;
        const ok = await confirmModal({
          title: next ? 'Bloquear cliente' : 'Desbloquear cliente',
          message: next
            ? 'O cliente perde o acesso à conta e não poderá comprar até ser desbloqueado.'
            : 'O cliente volta a acessar a conta e comprar normalmente.',
          confirmLabel: next ? 'Bloquear' : 'Desbloquear',
          danger: next,
        });
        if (!ok) { paintCustomerModal(c, orders, onChange); return; }
        try {
          await api.patch(`/admin/customers/${c.id}`, { is_blocked: next });
          toast(next ? 'Cliente bloqueado.' : 'Cliente desbloqueado.', 'ok');
          await openCustomerModal(c.id, onChange);
          if (onChange) await Promise.resolve(onChange());
        } catch (err) { toast(errorMessage(err), 'error'); paintCustomerModal(c, orders, onChange); }
      });

      card.querySelector('[data-cust-act="reset"]').addEventListener('click', async () => {
        const box = card.querySelector('#cust-reset-box');
        box.innerHTML = spinnerBlock('Gerando link…');
        try {
          const res = await api.post(`/admin/customers/${c.id}/reset-link`, {});
          box.innerHTML = `
            <div class="form-success" style="padding:10px;border:1px solid var(--line);border-radius:10px">
              <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Link válido por ${esc(String(res.expires_in_minutes || 30))} minutos. Envie ao cliente por um canal seguro.</div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <input class="input" readonly value="${esc(res.url)}" style="flex:1;min-width:200px;font-size:11.5px">
                <button class="btn btn-dark btn-sm" type="button" data-copy-reset>${icon('copy')} Copiar</button>
              </div>
            </div>`;
          box.querySelector('[data-copy-reset]').addEventListener('click', async () => {
            const ok = await copyText(res.url);
            toast(ok ? 'Link copiado.' : 'Não foi possível copiar.', ok ? 'ok' : 'error');
          });
        } catch (err) {
          box.innerHTML = `<div class="form-error">${esc(errorMessage(err))}</div>`;
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ delivery */

async function deliveryTab(el) {
  el.innerHTML = `
    <div class="toolbar">
      <select class="input" id="dq-status" aria-label="Filtrar por status">
        <option value="">Todas as entregas</option>
        <option value="pending">Na fila</option>
        <option value="processing">Processando</option>
        <option value="delivered">Entregues</option>
        <option value="failed">Falhas</option>
      </select>
      <button class="btn btn-gold btn-sm" id="dq-process" type="button">${icon('refresh')} Processar fila agora</button>
      <button class="btn btn-dark btn-sm" id="dq-refresh" type="button">Atualizar</button>
    </div>
    <div id="dq-note"></div>
    <div id="dq-list">${spinnerBlock('Carregando fila de entrega…')}</div>`;

  const list = el.querySelector('#dq-list');
  const note = el.querySelector('#dq-note');
  const statusSel = el.querySelector('#dq-status');

  const load = async () => {
    const data = await api.get(`/admin/delivery${statusSel.value ? `?status=${statusSel.value}` : ''}`);
    const rows = data.queue || [];
    const integ = data.integrations || {};
    const rcon = integ.rcon || {};
    note.innerHTML = rcon.configured
      ? `<div class="note-banner ok" style="margin-bottom:12px">${icon('server')} <strong>RCON conectado:</strong> ${esc(rcon.host)}:${esc(String(rcon.port))}${integ.delivery_auto ? ' · entrega automática ativa' : ' · entrega automática desativada (processamento manual)'}</div>`
      : `<div class="note-banner warn" style="margin-bottom:12px">${icon('alert')} <strong>RCON não configurado.</strong> Nenhuma entrega pode ser confirmada até definir RCON_HOST, RCON_PORT e RCON_PASSWORD no ambiente do servidor.</div>`;

    list.innerHTML = tableHtml(
      ['Pedido', 'Cliente', 'Nick', 'Ação', 'Status', 'Tentativas', 'Último erro', 'Atualizado', ''],
      rows.map((q) => `
        <tr>
          <td><strong>#${esc(String(q.order_number))}</strong></td>
          <td>${esc(q.customer_email || '—')}</td>
          <td>${esc(q.minecraft_username || '—')}</td>
          <td style="font-family:ui-monospace,monospace;font-size:11.5px">${esc(q.delivery_action || '—')}</td>
          <td>${pill(DELIVERY_PILL, q.status)}</td>
          <td>${esc(String(q.attempts ?? 0))}/${esc(String(q.max_attempts ?? 0))}</td>
          <td style="max-width:220px;color:var(--muted);font-size:12px">${esc(q.last_error || '—')}</td>
          <td style="white-space:nowrap">${esc(fmtDate(q.updated_at || q.created_at))}</td>
          <td style="white-space:nowrap">
            ${q.status !== 'delivered' && q.status !== 'processing' ? `<button class="btn btn-gold btn-sm" type="button" data-retry-queue="${esc(q.id)}">${icon('refresh')} Repetir</button>` : ''}
            <button class="btn btn-dark btn-sm" type="button" data-view-order="${esc(q.order_id)}">Pedido</button>
          </td>
        </tr>
        ${q.last_error ? `<tr><td colspan="9" style="font-size:11.5px;color:var(--muted)">Pedido #${esc(String(q.order_number))} → ${esc(q.last_error)}</td></tr>` : ''}`).join(''),
      emptyState('server', 'Fila vazia', 'As entregas aparecem aqui quando o pagamento de um pedido é confirmado.'),
    );

    list.querySelectorAll('[data-retry-queue]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api.post(`/admin/delivery/${b.dataset.retryQueue}/retry`, {});
          toast('Tentativa de entrega reenfileirada.', 'ok');
          await load();
        } catch (err) { toast(errorMessage(err), 'error'); }
      });
    });
    list.querySelectorAll('[data-view-order]').forEach((b) => {
      b.addEventListener('click', () => openOrderModal(b.dataset.viewOrder, { onChanged: load }));
    });
  };

  statusSel.addEventListener('change', () => { list.innerHTML = spinnerBlock(); load().catch((e) => fail(list, e)); });
  el.querySelector('#dq-refresh').addEventListener('click', () => { list.innerHTML = spinnerBlock(); load().catch((e) => fail(list, e)); });
  el.querySelector('#dq-process').addEventListener('click', async () => {
    const btn = el.querySelector('#dq-process');
    btn.disabled = true;
    try {
      const res = await api.post('/admin/delivery/process', {});
      if (res.skipped) toast('Fila não processada: já está em execução ou a entrega automática está desativada.', 'info');
      else toast(`Fila processada: ${res.processed ?? 0} item(ns) tentado(s).`, 'ok');
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
    btn.disabled = false;
  });

  await load();
}

/* ------------------------------------------------------------------ roles & admins */

async function rolesTab(el) {
  const [permsRes, rolesRes, adminsRes] = await Promise.all([
    api.get('/admin/permissions'),
    api.get('/admin/roles'),
    api.get('/admin/admins'),
  ]);
  const permissions = permsRes.permissions || [];
  const permLabel = Object.fromEntries(permissions.map((p) => [p.key, p.label]));
  const roles = rolesRes.roles || [];
  const admins = adminsRes.admins || [];

  const load = async () => {
    const [r, a] = await Promise.all([api.get('/admin/roles'), api.get('/admin/admins')]);
    state._adminRoles = r.roles || [];
    state._adminAdmins = a.admins || [];
    rolesTab(el);
  };
  state._adminRoles = roles;
  state._adminAdmins = admins;

  el.innerHTML = `
    <section class="panel">
      <div class="toolbar" style="justify-content:space-between">
        <h3>Administradores</h3>
        <button class="btn btn-gold btn-sm" type="button" id="adm-new">${icon('plus')} Novo administrador</button>
      </div>
      ${tableHtml(
        ['Nome', 'E-mail', 'Cargo', 'Status', 'Último acesso', ''],
        admins.map((a) => `
          <tr>
            <td>${esc(a.name || '—')}</td>
            <td>${esc(a.email)}</td>
            <td>${esc(a.role_name || '—')}</td>
            <td>${a.is_active ? '<span class="pill ok">Ativo</span>' : '<span class="pill danger">Desativado</span>'}</td>
            <td style="white-space:nowrap">${a.last_login_at ? esc(fmtDate(a.last_login_at)) : '—'}</td>
            <td><button class="btn btn-dark btn-sm" type="button" data-edit-admin="${esc(a.id)}">${icon('edit')} Editar</button></td>
          </tr>`).join(''),
        emptyState('shieldCheck', 'Nenhum administrador', 'Crie administradores com cargos e permissões.'),
      )}
    </section>

    <section class="panel" style="margin-top:18px">
      <div class="toolbar" style="justify-content:space-between">
        <h3>Cargos e permissões</h3>
        <button class="btn btn-gold btn-sm" type="button" id="role-new">${icon('plus')} Novo cargo</button>
      </div>
      <div class="detail-grid">
        ${roles.map((r) => `
          <div class="panel" style="background:var(--bg-3)">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center">
              <strong style="color:var(--gold-bright)">${esc(r.label)}</strong>
              <span class="pill ${r.is_system ? 'gold' : ''}">${r.is_system ? 'Sistema' : 'Personalizado'}</span>
            </div>
            ${r.description ? `<p style="color:var(--muted);font-size:12.5px;margin:6px 0">${esc(r.description)}</p>` : ''}
            <div style="font-size:12px;color:var(--muted);margin:6px 0">${esc(String(r.admins_count ?? 0))} administrador(es)</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0">
              ${(r.permissions || []).map((k) => `<span class="pill">${esc(permLabel[k] || k)}</span>`).join('')}
            </div>
            <div class="form-actions" style="margin-top:10px">
              <button class="btn btn-dark btn-sm" type="button" data-edit-role="${esc(String(r.id ?? r.key))}">${icon('edit')} Editar</button>
              ${r.is_system ? '' : `<button class="btn btn-danger btn-sm" type="button" data-del-role="${esc(String(r.id ?? r.key))}">${icon('trash')} Excluir</button>`}
            </div>
          </div>`).join('')}
      </div>
    </section>`;

  el.querySelector('#adm-new').addEventListener('click', () => openAdminModal(null, roles, el));
  el.querySelector('#role-new').addEventListener('click', () => openRoleModal(null, permissions, el));
  el.querySelectorAll('[data-edit-admin]').forEach((b) => {
    b.addEventListener('click', () => {
      const a = admins.find((x) => x.id === b.dataset.editAdmin);
      if (a) openAdminModal(a, roles, el);
    });
  });
  el.querySelectorAll('[data-edit-role]').forEach((b) => {
    b.addEventListener('click', () => {
      const r = roles.find((x) => String(x.id ?? x.key) === b.dataset.editRole);
      if (r) openRoleModal(r, permissions, el);
    });
  });
  el.querySelectorAll('[data-del-role]').forEach((b) => {
    b.addEventListener('click', async () => {
      const ok = await confirmModal({
        title: 'Excluir cargo',
        message: 'Excluir este cargo? Administradores vinculados a ele precisarão ser movidos para outro cargo.',
        confirmLabel: 'Excluir cargo',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/admin/roles/${b.dataset.delRole}`);
        toast('Cargo excluído.', 'ok');
        await rolesTab(el);
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
  });
}

function openAdminModal(adminRow, roles, el) {
  const isEdit = Boolean(adminRow);
  const roleOptions = roles.map((r) => {
    const id = r.id ?? r.key;
    return `<option value="${esc(String(id))}" ${String(adminRow?.role_id ?? adminRow?.role?.id ?? '') === String(id) ? 'selected' : ''}>${esc(r.label)}</option>`;
  }).join('');
  const html = `
    <form id="admin-form" novalidate>
      <div class="form-row">
        <div class="field">
          <label for="af-name">Nome</label>
          <input class="input" id="af-name" value="${esc(adminRow?.name || '')}" placeholder="Nome do administrador">
        </div>
        <div class="field">
          <label for="af-email">E-mail *</label>
          <input class="input" id="af-email" type="email" value="${esc(adminRow?.email || '')}" ${isEdit ? 'disabled' : 'required'} placeholder="admin@email.com">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="af-role">Cargo *</label>
          <select class="input" id="af-role">${roleOptions}</select>
        </div>
        <div class="field">
          <label for="af-pass">${isEdit ? 'Nova senha (opcional)' : 'Senha * (mín. 10 caracteres)'}</label>
          <input class="input" id="af-pass" type="password" autocomplete="new-password" ${isEdit ? '' : 'required'} placeholder="••••••••••">
        </div>
      </div>
      ${isEdit ? `<label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:8px 0"><input type="checkbox" id="af-active" ${adminRow.is_active ? 'checked' : ''} style="accent-color:var(--gold);width:16px;height:16px"> Administrador ativo</label>` : ''}
      <div class="form-error" id="af-err" hidden></div>
      <div class="form-actions" style="justify-content:flex-end">
        <button class="btn btn-dark" type="button" data-modal-close>Cancelar</button>
        <button class="btn btn-gold" type="submit" id="af-submit">${isEdit ? 'Salvar' : 'Criar administrador'}</button>
      </div>
    </form>`;
  openModal({
    title: isEdit ? `Editar administrador · ${adminRow.email}` : 'Novo administrador',
    html,
    onMount(card) {
      const err = card.querySelector('#af-err');
      card.querySelector('#admin-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.hidden = true;
        const password = card.querySelector('#af-pass').value;
        if (!isEdit) {
          if (!card.querySelector('#af-email').value.trim()) { err.textContent = 'Informe o e-mail.'; err.hidden = false; return; }
          if (password.length < 10) { err.textContent = 'A senha administrativa deve ter pelo menos 10 caracteres.'; err.hidden = false; return; }
        } else if (password && password.length < 10) {
          err.textContent = 'A nova senha deve ter pelo menos 10 caracteres.'; err.hidden = false; return;
        }
        const body = {
          name: card.querySelector('#af-name').value.trim(),
          role_id: card.querySelector('#af-role').value,
        };
        if (isEdit && card.querySelector('#af-active')) body.is_active = card.querySelector('#af-active').checked;
        if (password) body.password = password;
        if (!isEdit) body.email = card.querySelector('#af-email').value.trim();
        if (isEdit && adminRow && String(adminRow.role_id) === String(body.role_id)) delete body.role_id;
        try {
          if (isEdit) await api.patch(`/admin/admins/${adminRow.id}`, body);
          else await api.post('/admin/admins', body);
          closeModal();
          toast(isEdit ? 'Administrador atualizado.' : 'Administrador criado.', 'ok');
          await rolesTab(el);
        } catch (e2) {
          err.textContent = errorMessage(e2);
          err.hidden = false;
        }
      });
    },
  });
}

function openRoleModal(role, permissions, el) {
  const isEdit = Boolean(role);
  const selected = new Set(role?.permissions || []);
  const groups = {};
  permissions.forEach((p) => { (groups[p.group || 'Geral'] = groups[p.group || 'Geral'] || []).push(p); });
  const permHtml = Object.entries(groups).map(([group, list]) => `
    <div style="margin-top:8px"><div class="pg" style="font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--gold)">${esc(group)}</div>
    <div class="perm-grid">
      ${list.map((p) => `
        <label class="perm-check">
          <input type="checkbox" value="${esc(p.key)}" ${selected.has(p.key) ? 'checked' : ''}>
          <span><strong>${esc(p.label)}</strong><span class="pp" style="display:block;color:var(--muted);font-size:11.5px">${esc(p.key)}</span></span>
        </label>`).join('')}
    </div></div>`).join('');

  const html = `
    <form id="role-form" novalidate>
      <div class="form-row">
        <div class="field">
          <label for="rf-name">Nome do cargo *</label>
          <input class="input" id="rf-name" required value="${esc(role?.label || '')}" placeholder="Ex.: Suporte">
        </div>
        <div class="field">
          <label for="rf-desc">Descrição</label>
          <input class="input" id="rf-desc" value="${esc(role?.description || '')}" placeholder="O que este cargo pode fazer">
        </div>
      </div>
      <div class="field">
        <label>Permissões *</label>
        ${permHtml}
      </div>
      <div class="form-error" id="rf-err" hidden></div>
      <div class="form-actions" style="justify-content:flex-end">
        <button class="btn btn-dark" type="button" data-modal-close>Cancelar</button>
        <button class="btn btn-gold" type="submit" id="rf-submit">${isEdit ? 'Salvar cargo' : 'Criar cargo'}</button>
      </div>
    </form>`;
  openModal({
    title: isEdit ? `Editar cargo · ${role.label}` : 'Novo cargo',
    wide: true,
    html,
    onMount(card) {
      const err = card.querySelector('#rf-err');
      card.querySelector('#role-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.hidden = true;
        const name = card.querySelector('#rf-name').value.trim();
        const perms = Array.from(card.querySelectorAll('.perm-check input:checked')).map((i) => i.value);
        if (!name) { err.textContent = 'Informe o nome do cargo.'; err.hidden = false; return; }
        if (!perms.length) { err.textContent = 'Selecione pelo menos uma permissão.'; err.hidden = false; return; }
        const body = { name, description: card.querySelector('#rf-desc').value.trim(), permissions: perms };
        try {
          const id = role?.id ?? role?.key;
          if (isEdit) await api.patch(`/admin/roles/${id}`, body);
          else await api.post('/admin/roles', body);
          closeModal();
          toast(isEdit ? 'Cargo atualizado.' : 'Cargo criado.', 'ok');
          await rolesTab(el);
        } catch (e2) {
          err.textContent = errorMessage(e2);
          err.hidden = false;
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ audit */

async function auditTab(el) {
  el.innerHTML = `
    <div class="toolbar">
      <select class="input" id="au-actor" aria-label="Filtrar por origem">
        <option value="">Todos</option>
        <option value="admin">Administradores</option>
        <option value="customer">Clientes</option>
        <option value="system">Sistema</option>
      </select>
      <input class="input" type="search" id="au-action" placeholder="Filtrar por ação (ex.: order.)" autocomplete="off">
      <button class="btn btn-dark btn-sm" id="au-refresh" type="button">${icon('refresh')} Atualizar</button>
    </div>
    <div id="au-list">${spinnerBlock('Carregando auditoria…')}</div>`;

  const list = el.querySelector('#au-list');
  const actor = el.querySelector('#au-actor');
  const action = el.querySelector('#au-action');

  const load = async () => {
    const params = new URLSearchParams();
    if (actor.value) params.set('actor_type', actor.value);
    if (action.value.trim()) params.set('action', action.value.trim());
    params.set('limit', '150');
    const data = await api.get(`/admin/audit?${params}`);
    const logs = data.logs || [];
    list.innerHTML = logs.length
      ? logs.map((l) => `
        <div class="panel" style="background:var(--bg-3);margin-bottom:8px;padding:12px 14px">
          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div>
              <strong style="color:var(--gold-bright);font-family:ui-monospace,monospace;font-size:12px">${esc(l.action)}</strong>
              <span class="pill" style="margin-left:8px">${esc(l.actor_type || '—')}</span>
              <span style="color:var(--muted);font-size:12px;margin-left:8px">${esc(l.actor_email || '—')}${l.ip ? ` · IP ${esc(l.ip)}` : ''}</span>
            </div>
            <span style="color:var(--muted);font-size:12px">${esc(fmtDate(l.created_at))}</span>
          </div>
          <div style="color:var(--muted);font-size:12px;margin-top:4px">${l.entity_type ? `${esc(l.entity_type)}${l.entity_id ? ` · ${esc(l.entity_id)}` : ''}` : ''}</div>
          ${l.details ? jsonBlock(l.details) : ''}
        </div>`).join('')
      : emptyState('layers', 'Nenhum registro', 'Nenhuma ação de auditoria corresponde aos filtros.');
  };

  actor.addEventListener('change', () => load().catch((e) => fail(list, e)));
  action.addEventListener('input', () => { clearTimeout(action._t); action._t = setTimeout(() => load().catch((e) => fail(list, e)), 300); });
  el.querySelector('#au-refresh').addEventListener('click', () => { list.innerHTML = spinnerBlock(); load().catch((e) => fail(list, e)); });
  await load();
}

/* ------------------------------------------------------------------ settings */

async function settingsTab(el) {
  const data = await api.get('/admin/settings');
  const s = data.settings || {};
  const integ = data.integrations || {};
  const rcon = integ.rcon || {};
  const bool = (v) => v === '1' || v === true || v === 'true';

  el.innerHTML = `
    <div class="detail-grid">
      <section class="panel">
        <h3 style="margin-bottom:12px">Dados da loja</h3>
        <form id="settings-form" novalidate>
          <div class="form-row">
            <div class="field">
              <label for="st-name">Nome da loja</label>
              <input class="input" id="st-name" value="${esc(s.store_name || '')}" required>
            </div>
            <div class="field">
              <label>Loja aberta para vendas</label>
              <label style="display:flex;align-items:center;gap:8px;font-size:13px;padding-top:9px">
                <input type="checkbox" id="st-open" ${bool(s.store_open) ? 'checked' : ''} style="accent-color:var(--gold);width:16px;height:16px"> Permitir novas compras
              </label>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="st-pixkey">Chave PIX (recebimento manual)</label>
              <input class="input" id="st-pixkey" value="${esc(s.pix_key || '')}" required>
            </div>
            <div class="field">
              <label for="st-pixname">Favorecido PIX</label>
              <input class="input" id="st-pixname" value="${esc(s.pix_receiver_name || '')}">
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="st-java">Endereço Java (servidor)</label>
              <input class="input" id="st-java" value="${esc(s.java_address || '')}" placeholder="ip:porta">
            </div>
            <div class="field">
              <label for="st-bedportal">Porta Bedrock</label>
              <input class="input" id="st-bedport" value="${esc(s.bedrock_port || '')}" inputmode="numeric">
            </div>
          </div>
          <div class="field">
            <label for="st-bedrock">Endereço Bedrock</label>
            <input class="input" id="st-bedrock" value="${esc(s.bedrock_address || '')}" placeholder="host">
          </div>
          <div class="form-row">
            <div class="field">
              <label for="st-mail">E-mail de suporte</label>
              <input class="input" id="st-mail" type="email" value="${esc(s.support_email || '')}">
            </div>
            <div class="field">
              <label for="st-discord">Discord / link de suporte</label>
              <input class="input" id="st-discord" value="${esc(s.support_discord || '')}" placeholder="https://discord.gg/…">
            </div>
          </div>
          <div class="field">
            <label>Entrega automática</label>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;padding-top:4px">
              <input type="checkbox" id="st-auto" ${bool(s.delivery_auto) ? 'checked' : ''} style="accent-color:var(--gold);width:16px;height:16px"> Processar a fila RCON automaticamente após confirmar o pagamento
            </label>
          </div>
          <div class="form-error" id="st-err" hidden></div>
          <div class="form-actions">
            <button class="btn btn-gold" type="submit" id="st-submit">Salvar configurações</button>
          </div>
        </form>
      </section>

      <section class="panel">
        <h3 style="margin-bottom:12px">Integrações (definidas no ambiente do servidor)</h3>
        <div class="kv">
          ${kvRow('RCON (entrega)', rcon.configured ? `<span class="pill ok">Configurado</span><div style="color:var(--muted);font-size:11.5px;margin-top:4px">${esc(rcon.host)}:${esc(String(rcon.port))}</div>` : '<span class="pill danger">Não configurado</span>')}
          ${kvRow('Webhook de pagamento', integ.webhook_configured ? '<span class="pill ok">Configurado</span>' : '<span class="pill warn">Modo manual (PIX)</span>')}
          ${kvRow('E-mail (recuperação de senha)', integ.email_configured ? '<span class="pill ok">Configurado</span>' : '<span class="pill warn">Não configurado</span>')}
        </div>
        <p class="form-note">Credenciais nunca são exibidas no painel nem no site. Configure RCON_HOST, RCON_PORT, RCON_PASSWORD, PAYMENT_WEBHOOK_SECRET e SMTP_* nas variáveis de ambiente do servidor.</p>
      </section>
    </div>`;

  const form = el.querySelector('#settings-form');
  const err = el.querySelector('#st-err');
  const btn = el.querySelector('#st-submit');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Salvando…';
    try {
      await api.put('/admin/settings', {
        store_name: el.querySelector('#st-name').value.trim(),
        store_open: el.querySelector('#st-open').checked,
        pix_key: el.querySelector('#st-pixkey').value.trim(),
        pix_receiver_name: el.querySelector('#st-pixname').value.trim(),
        java_address: el.querySelector('#st-java').value.trim(),
        bedrock_address: el.querySelector('#st-bedrock').value.trim(),
        bedrock_port: el.querySelector('#st-bedport').value.trim(),
        support_email: el.querySelector('#st-mail').value.trim(),
        support_discord: el.querySelector('#st-discord').value.trim(),
        delivery_auto: el.querySelector('#st-auto').checked,
      });
      toast('Configurações salvas.', 'ok');
      window.PrestigeApp?.refreshStore?.();
      window.PrestigeApp?.refreshHeader?.();
    } catch (e2) {
      err.textContent = errorMessage(e2);
      err.hidden = false;
    }
    btn.disabled = false;
    btn.textContent = 'Salvar configurações';
  });
}

/* exported for app router */
export { renderAdmin as renderAdminView };
