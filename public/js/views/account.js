// Customer area: profile, orders, purchased kits and the PIX checkout/order page.
import { state } from '../store.js';
import { api, errorMessage, isAuthError } from '../api.js';
import {
  esc, money, icon, fmtDate, toast, emptyState, spinnerBlock, copyText,
  ORDER_STATUS, PAYMENT_STATUS, DELIVERY_STATUS, pill, productIconHtml,
} from '../ui.js';

const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
const RECEIPT_TYPES = ['image/png', 'image/jpeg', 'application/pdf'];

function goLogin(next) {
  window.PrestigeApp.navigate(`#/entrar?next=${encodeURIComponent(next)}`);
}

/* ------------------------------------------------------------------ account */

export async function renderAccount(root, query) {
  if (!state.customer) {
    goLogin('/conta');
    return;
  }
  const tab = query.get('tab') || 'pedidos';
  const customer = state.customer;

  root.innerHTML = `
    <div class="container">
      <div class="page-head">
        <nav class="breadcrumb"><a href="#/">Início</a><span>/</span><span>Minha conta</span></nav>
        <h1>Olá, <span class="gold-text">${esc(customer.display_name || customer.email.split('@')[0])}</span></h1>
        <p>Acompanhe pedidos, kits entregues e os dados do seu perfil.</p>
      </div>
      <div class="account-layout">
        <aside class="side-tabs" aria-label="Seções da conta">
          <a href="#/conta?tab=pedidos" class="side-tab ${tab === 'pedidos' ? 'active' : ''}"><span class="tab-ico">${icon('box')}</span> Pedidos e kits</a>
          <a href="#/conta?tab=perfil" class="side-tab ${tab === 'perfil' ? 'active' : ''}"><span class="tab-ico">${icon('users')}</span> Perfil</a>
          <a href="#/conta?tab=seguranca" class="side-tab ${tab === 'seguranca' ? 'active' : ''}"><span class="tab-ico">${icon('lock')}</span> Segurança</a>
          <button type="button" class="side-tab" id="acc-logout"><span class="tab-ico">${icon('logout')}</span> Sair da conta</button>
        </aside>
        <div id="acc-body">${spinnerBlock('Carregando sua conta…')}</div>
      </div>
    </div>`;

  root.querySelector('#acc-logout').addEventListener('click', async () => {
    try { await api.post('/logout'); } catch (_) { /* ignore */ }
    state.customer = null;
    window.PrestigeApp.refreshHeader();
    toast('Você saiu da sua conta.', 'info');
    window.PrestigeApp.navigate('#/');
  });

  const body = root.querySelector('#acc-body');
  if (tab === 'perfil') return paintProfile(body);
  if (tab === 'seguranca') return paintSecurity(body);
  return paintOrders(body);
}

async function paintOrders(body) {
  let orders;
  try {
    const res = await api.get('/orders');
    orders = res.orders || [];
  } catch (err) {
    if (isAuthError(err)) { state.customer = null; window.PrestigeApp.refreshHeader(); goLogin('/conta'); return; }
    body.innerHTML = emptyState('alert', 'Não foi possível carregar seus pedidos', errorMessage(err));
    return;
  }

  const paidStatuses = ['paid', 'delivered'];
  const paid = orders.filter((o) => paidStatuses.includes(o.status));
  const delivered = orders.filter((o) => o.status === 'delivered');
  const spent = paid.reduce((acc, o) => acc + (o.amount_cents || 0), 0);
  const kits = [];
  for (const o of paid) {
    for (const item of o.items || []) {
      kits.push({ order: o, item });
    }
  }

  body.innerHTML = `
    <div class="stat-grid" style="margin-bottom:18px">
      <div class="stat-card"><span class="stat-label">Pedidos</span><strong>${orders.length}</strong><span class="stat-sub">Total realizados</span></div>
      <div class="stat-card"><span class="stat-label">Pagos</span><strong>${paid.length}</strong><span class="stat-sub">Confirmados</span></div>
      <div class="stat-card"><span class="stat-label">Kits entregues</span><strong>${delivered.length}</strong><span class="stat-sub">No servidor</span></div>
      <div class="stat-card"><span class="stat-label">Total investido</span><strong>${money(spent)}</strong><span class="stat-sub">Somente pagos</span></div>
    </div>

    ${kits.length ? `
      <section class="panel" style="margin-bottom:18px">
        <div class="panel-head"><h3>${icon('chest')} Seus kits</h3><span class="pill gold">${kits.length} ${kits.length === 1 ? 'kit' : 'kits'}</span></div>
        <div class="summary-list">
          ${kits.map(({ order, item }) => `
            <div class="summary-row">
              <span><strong>${esc(item.product_name)}</strong> · <span style="color:var(--muted)">${esc(order.minecraft_username)}</span></span>
              <span style="display:inline-flex;gap:8px;align-items:center">${pill(DELIVERY_STATUS, item.delivery_status || (order.status === 'delivered' ? 'delivered' : 'pending'))}<a class="btn btn-ghost btn-sm" href="#/conta/pedido/${encodeURIComponent(order.id)}">Ver pedido</a></span>
            </div>`).join('')}
        </div>
      </section>` : ''}

    <section class="panel">
      <div class="panel-head"><h3>${icon('scroll')} Histórico de pedidos</h3><span class="pill muted">${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'}</span></div>
      ${orders.length ? `<div class="orders-list">${orders.map(orderCardHtml).join('')}</div>`
        : `${emptyState('box', 'Você ainda não fez pedidos', 'Escolha um kit na loja e o seu histórico aparecerá aqui.')}
           <div style="text-align:center;padding-bottom:22px"><a class="btn btn-gold" href="#/loja">${icon('cart')} Ver kits</a></div>`}
    </section>`;
}

function orderCardHtml(order) {
  const p = order.product || {};
  const date = fmtDate(order.created_at);
  return `
    <a class="order-card" href="#/conta/pedido/${encodeURIComponent(order.id)}">
      <span class="oc-icon">${productIconHtml(p)}</span>
      <span class="oc-meta">
        <span class="oc-title">${esc(p.name || 'Pedido')}</span>
        <span style="color:var(--muted);font-size:12.5px">Pedido #${esc(order.order_number)} · ${esc(date)} · Nick: ${esc(order.minecraft_username)}</span>
      </span>
      <span class="oc-side">
        <span class="oc-price">${money(order.amount_cents)}</span>
        ${pill(ORDER_STATUS, order.status, true)}
      </span>
    </a>`;
}

async function paintProfile(body) {
  const c = state.customer;
  body.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h3>${icon('users')} Dados do perfil</h3></div>
      <form id="profile-form" class="form-card" style="border:0;background:transparent;padding:0" novalidate>
        <div class="field">
          <label for="pf-email">E-mail</label>
          <input class="input" id="pf-email" value="${esc(c.email)}" disabled>
          <span class="hint">O e-mail de acesso não pode ser alterado por aqui.</span>
        </div>
        <div class="field">
          <label for="pf-name">Nome de exibição</label>
          <input class="input" id="pf-name" maxlength="60" autocomplete="name" placeholder="Como quer ser chamado" value="${esc(c.display_name || '')}">
        </div>
        <div class="field">
          <label for="pf-mc">Nickname do Minecraft Java</label>
          <input class="input" id="pf-mc" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ex.: Steve_2024" value="${esc(c.minecraft_username || '')}">
          <span class="hint">3 a 16 caracteres entre letras, números e _. Usado para entregar os kits no servidor.</span>
        </div>
        <div class="form-error" data-error hidden></div>
        <div class="form-actions">
          <button class="btn btn-gold" type="submit">${icon('check')} Salvar alterações</button>
        </div>
      </form>
      <div class="kv" style="margin-top:6px">
        <div class="kv-row"><span>Conta criada em</span><strong>${esc(fmtDate(c.created_at))}</strong></div>
      </div>
    </section>`;

  const form = body.querySelector('#profile-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('[data-error]');
    err.hidden = true;
    const btn = form.querySelector('button[type="submit"]');
    const display_name = form.querySelector('#pf-name').value.trim();
    const minecraft_username = form.querySelector('#pf-mc').value.trim();
    if (minecraft_username && !/^[A-Za-z0-9_]{3,16}$/.test(minecraft_username)) {
      err.hidden = false;
      err.textContent = 'Nickname inválido. Use de 3 a 16 caracteres entre letras, números e _.';
      return;
    }
    const old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Salvando…`;
    try {
      const res = await api.patch('/me', { display_name, minecraft_username });
      state.customer = res.customer;
      window.PrestigeApp.refreshHeader();
      toast('Perfil atualizado com sucesso.', 'ok');
      paintProfile(body);
    } catch (ex) {
      btn.disabled = false;
      btn.innerHTML = old;
      err.hidden = false;
      err.textContent = errorMessage(ex);
    }
  });
}

function paintSecurity(body) {
  body.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h3>${icon('lock')} Alterar senha</h3></div>
      <form id="pw-form" class="form-card" style="border:0;background:transparent;padding:0" novalidate>
        <div class="field">
          <label for="pw-current">Senha atual</label>
          <input class="input" id="pw-current" type="password" autocomplete="current-password" required>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="pw-new">Nova senha</label>
            <input class="input" id="pw-new" type="password" autocomplete="new-password" placeholder="Mín. 8 caracteres" required>
          </div>
          <div class="field">
            <label for="pw-new2">Confirmar nova senha</label>
            <input class="input" id="pw-new2" type="password" autocomplete="new-password" required>
          </div>
        </div>
        <span class="hint" style="display:block;margin:-4px 0 10px">Use pelo menos 8 caracteres, com letras e números.</span>
        <div class="form-error" data-error hidden></div>
        <div class="form-actions">
          <button class="btn btn-gold" type="submit">${icon('shieldCheck')} Atualizar senha</button>
        </div>
      </form>
    </section>
    <section class="panel" style="margin-top:18px">
      <div class="panel-head"><h3>${icon('info')} Dicas de segurança</h3></div>
      <p style="color:var(--muted);font-size:14px;line-height:1.7">Nunca compartilhe sua senha com terceiros. A equipe do servidor jamais solicita a senha da sua conta do Minecraft ou desta loja. Ao alterar a senha, outras sessões abertas podem ser encerradas por segurança.</p>
    </section>`;

  const form = body.querySelector('#pw-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('[data-error]');
    err.hidden = true;
    const current_password = form.querySelector('#pw-current').value;
    const new_password = form.querySelector('#pw-new').value;
    const confirm = form.querySelector('#pw-new2').value;
    if (!current_password) { err.hidden = false; err.textContent = 'Informe sua senha atual.'; return; }
    if (new_password.length < 8 || !/[A-Za-z]/.test(new_password) || !/[0-9]/.test(new_password)) {
      err.hidden = false; err.textContent = 'A nova senha deve ter pelo menos 8 caracteres, com letras e números.'; return;
    }
    if (new_password !== confirm) { err.hidden = false; err.textContent = 'As senhas não coincidem.'; return; }
    const btn = form.querySelector('button[type="submit"]');
    const old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Atualizando…`;
    try {
      await api.post('/me/password', { current_password, new_password });
      toast('Senha atualizada com sucesso.', 'ok');
      form.reset();
    } catch (ex) {
      err.hidden = false;
      err.textContent = errorMessage(ex);
    } finally {
      btn.disabled = false;
      btn.innerHTML = old;
    }
  });
}

/* ------------------------------------------------------------------ order / checkout */

export async function renderOrder(root, id) {
  if (!state.customer) {
    goLogin(`/conta/pedido/${id}`);
    return;
  }
  root.innerHTML = `<div class="container"><div style="padding-top:40px">${spinnerBlock('Carregando pedido…')}</div></div>`;

  let order;
  try {
    const res = await api.get(`/orders/${encodeURIComponent(id)}`);
    order = res.order;
  } catch (err) {
    if (isAuthError(err)) { state.customer = null; window.PrestigeApp.refreshHeader(); goLogin(`/conta/pedido/${id}`); return; }
    root.innerHTML = `<div class="container"><div style="padding-top:40px">${emptyState('alert', 'Pedido não encontrado', errorMessage(err))}
      <div style="text-align:center;margin-top:16px"><a class="btn btn-gold" href="#/conta">Voltar à minha conta</a></div></div></div>`;
    return;
  }

  let pollTimer = null;
  let lastStamp = '';
  let uploading = false;

  const stopPolling = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };

  const paint = () => {
    const stamp = JSON.stringify([order.status, order.updated_at, order.payment && order.payment.status, order.payment && order.payment.has_receipt]);
    if (stamp === lastStamp && root.querySelector('#order-root')) return;
    lastStamp = stamp;
    root.innerHTML = `<div id="order-root">${orderHtml(order)}</div>`;
    bindOrder();
  };

  const refresh = async (silent = true) => {
    if (uploading) return;
    try {
      const res = await api.get(`/orders/${encodeURIComponent(id)}`);
      const prevStatus = order.status;
      order = res.order;
      paint();
      if (!silent && prevStatus !== order.status) toast('Status do pedido atualizado.', 'info');
      if (!['pending', 'awaiting_verification', 'paid'].includes(order.status)) stopPolling();
    } catch (_) { /* keep current view */ }
  };

  const bindOrder = () => {
    const copyBtn = root.querySelector('[data-copy-pix]');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(order.pix.key);
        toast(ok ? 'Chave PIX copiada!' : 'Não foi possível copiar. Selecione a chave manualmente.', ok ? 'ok' : 'error');
      });
    }

    const fileInput = root.querySelector('#receipt-file');
    const uploadBtn = root.querySelector('#receipt-upload-btn');
    const fileName = root.querySelector('#receipt-file-name');
    const errBox = root.querySelector('#receipt-error');
    if (fileInput) {
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (errBox) errBox.hidden = true;
        if (!file) { if (fileName) fileName.textContent = ''; uploadBtn.disabled = true; uploadBtn.hidden = true; return; }
        if (!RECEIPT_TYPES.includes(file.type)) {
          if (errBox) { errBox.hidden = false; errBox.textContent = 'Formato inválido. Envie PNG, JPG ou PDF.'; }
          fileInput.value = '';
          uploadBtn.hidden = true;
          return;
        }
        if (file.size > MAX_RECEIPT_BYTES) {
          if (errBox) { errBox.hidden = false; errBox.textContent = 'Arquivo muito grande. O limite é 4 MB.'; }
          fileInput.value = '';
          uploadBtn.hidden = true;
          return;
        }
        if (fileName) fileName.textContent = `${file.name} · ${(file.size / 1024).toFixed(0)} KB`;
        uploadBtn.hidden = false;
        uploadBtn.disabled = false;
      });
      uploadBtn.addEventListener('click', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        uploading = true;
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = `<span class="spinner"></span> Enviando comprovante…`;
        if (errBox) errBox.hidden = true;
        try {
          const buffer = await file.arrayBuffer();
          await api.upload(`/orders/${encodeURIComponent(id)}/receipt`, buffer, file.type);
          uploading = false;
          toast('Comprovante enviado! Aguarde a análise da administração.', 'ok');
          lastStamp = '';
          await refresh(false);
        } catch (ex) {
          uploading = false;
          uploadBtn.disabled = false;
          uploadBtn.innerHTML = `${icon('upload')} Enviar comprovante`;
          if (errBox) { errBox.hidden = false; errBox.textContent = errorMessage(ex); }
        }
      });
    }
  };

  paint();
  if (['pending', 'awaiting_verification', 'paid'].includes(order.status)) {
    pollTimer = setInterval(() => refresh(true), 12000);
  }
  // cleanup when user navigates away from this view
  window.PrestigeApp.onLeave = () => { stopPolling(); window.PrestigeApp.onLeave = null; };
}

function timelineHtml(order) {
  const pay = order.payment || null;
  const status = order.status;
  const cancelled = status === 'cancelled';
  const payConfirmed = status === 'paid' || status === 'delivered';
  const delivered = status === 'delivered';

  let payState = 'now';
  let payDesc = 'Copie a chave PIX, pague o valor exato e envie o comprovante.';
  if (payConfirmed) { payState = 'done'; payDesc = `Pagamento confirmado${pay && pay.verified_at ? ` em ${fmtDate(pay.verified_at)}` : ''}.`; }
  else if (pay && pay.status === 'awaiting_review') { payState = 'now'; payDesc = `Comprovante enviado${pay.receipt_uploaded_at ? ` em ${fmtDate(pay.receipt_uploaded_at)}` : ''} — em análise pela administração.`; }
  else if (pay && pay.status === 'rejected') { payState = 'now'; payDesc = `Comprovante recusado: ${pay.rejection_reason || 'não reconhecido. Envie um novo comprovante.'}`; }
  else if (cancelled) { payState = ''; payDesc = 'Pedido cancelado. Nenhum pagamento deve ser realizado.'; }

  const steps = [
    { state: 'done', title: 'Pedido criado', desc: `Realizado em ${fmtDate(order.created_at)} para o nickname ${order.minecraft_username}.` },
    { state: cancelled ? '' : payState, title: 'Pagamento via PIX', desc: payDesc },
    { state: payConfirmed ? 'done' : '', title: 'Pagamento confirmado', desc: payConfirmed ? 'A administração confirmou o pagamento.' : 'Aguardando confirmação da administração.' },
    {
      state: delivered ? 'done' : (status === 'paid' ? 'now' : ''),
      title: 'Entrega no servidor',
      desc: delivered
        ? `Kit aplicado no nickname ${order.minecraft_username}.`
        : status === 'paid'
          ? 'Pagamento confirmado — o kit está na fila de entrega do servidor Java.'
          : 'A entrega acontece somente após o pagamento confirmado.',
    },
  ];

  return `<div class="timeline">${steps.map((s) => `
    <div class="tl-step ${s.state}">
      <span class="tl-dot">${s.state === 'done' ? icon('check') : ''}</span>
      <div><div class="tl-title">${esc(s.title)}</div><div class="tl-desc">${esc(s.desc)}</div></div>
    </div>`).join('')}</div>`;
}

function orderHtml(order) {
  const p = order.product || {};
  const pay = order.payment || null;
  const status = order.status;
  const awaiting = status === 'pending' || status === 'awaiting_verification';
  const canUpload = awaiting && state.settings && state.settings.pix_key ? awaiting : awaiting;

  return `
    <div class="container">
      <div class="page-head">
        <nav class="breadcrumb"><a href="#/">Início</a><span>/</span><a href="#/conta">Minha conta</a><span>/</span><span>Pedido #${esc(order.order_number)}</span></nav>
        <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
          <div>
            <h1>Pedido <span class="gold-text">#${esc(order.order_number)}</span></h1>
            <p>${esc(p.name || 'Produto')} para <strong>${esc(order.minecraft_username)}</strong></p>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            ${pill(ORDER_STATUS, status, true)}
            <a class="btn btn-dark btn-sm" href="#/conta">${icon('arrowRight')} Meus pedidos</a>
          </div>
        </div>
      </div>

      <div class="confirm-grid">
        <div>
          ${status === 'cancelled' ? `<div class="note-banner danger"><strong>Pedido cancelado.</strong>&nbsp;${pay && pay.rejection_reason ? 'Motivo: ' + esc(pay.rejection_reason) : 'Se você já pagou, entre em contato com o suporte informando o número do pedido.'}</div>` : ''}
          ${pay && pay.status === 'rejected' && status !== 'cancelled' ? `<div class="note-banner warn"><strong>Comprovante recusado.</strong>&nbsp;${esc(pay.rejection_reason || 'Não reconhecido pela administração.')} Envie um novo comprovante abaixo ou fale com o suporte.</div>` : ''}

          <section class="panel">
            <div class="panel-head"><h3>${icon('clock')} Acompanhamento</h3></div>
            ${timelineHtml(order)}
          </section>

          ${order.pix ? `
            <section class="panel pix-box" style="margin-top:18px">
              <div class="panel-head"><h3>${icon('key')} Pagamento via PIX</h3><span class="pill info">Aguardando pagamento</span></div>
              <p style="color:var(--muted);font-size:14px;line-height:1.7">Pague exatamente <strong class="pix-amount" style="display:inline">${money(order.pix.amount_cents)}</strong> para a chave abaixo. O pedido só é liberado após a administração confirmar o pagamento.</p>
              <div class="pix-key-row">
                <code class="pix-key-code" id="pix-key-value">${esc(order.pix.key)}</code>
                <button type="button" class="btn btn-gold btn-sm" data-copy-pix>${icon('copy')} Copiar chave</button>
              </div>
              <div class="kv" style="margin-top:14px">
                <div class="kv-row"><span>Favorecido</span><strong>${esc(order.pix.receiver || '—')}</strong></div>
                <div class="kv-row"><span>Valor exato</span><strong>${money(order.pix.amount_cents)}</strong></div>
                <div class="kv-row"><span>Tipo</span><strong>Chave aleatória (PIX)</strong></div>
              </div>
              <ol class="pix-steps">
                <li>Abra o app do seu banco e escolha <strong>Pagar com PIX</strong>.</li>
                <li>Copie a chave acima, cole e confira o favorecido <strong>${esc(order.pix.receiver || '')}</strong>.</li>
                <li>Pague o valor exato e envie o comprovante nesta página.</li>
              </ol>
            </section>` : ''}

          <section class="panel" style="margin-top:18px" id="receipt-panel">
            <div class="panel-head"><h3>${icon('upload')} Comprovante de pagamento</h3>
              ${pay && pay.has_receipt ? `<span class="pill ok">${icon('check')} Comprovante enviado</span>` : `<span class="pill muted">Não enviado</span>`}
            </div>
            ${pay && pay.has_receipt ? `
              <div class="kv">
                <div class="kv-row"><span>Enviado em</span><strong>${pay.receipt_uploaded_at ? esc(fmtDate(pay.receipt_uploaded_at)) : '—'}</strong></div>
                <div class="kv-row"><span>Situação</span><strong>${esc(PAYMENT_STATUS[pay.status] ? PAYMENT_STATUS[pay.status].label : pay.status)}</strong></div>
              </div>
              <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">
                <a class="btn btn-dark btn-sm" href="/api/receipts/${encodeURIComponent(order.id)}" target="_blank" rel="noopener">${icon('eye')} Ver comprovante</a>
              </div>` : ''}
            ${canUpload ? `
              <p style="color:var(--muted);font-size:14px;line-height:1.7;margin:${pay && pay.has_receipt ? '14px 0 0' : '0 0 14px'}">Envie a imagem ou o PDF do comprovante (PNG, JPG ou PDF, até 4 MB). A administração confere os dados e libera a entrega.</p>
              <label class="receipt-drop" for="receipt-file" tabindex="0">
                <span class="rd-ico">${icon('upload')}</span>
                <span><strong>Selecionar comprovante</strong><br><span style="color:var(--muted);font-size:12.5px">PNG, JPG ou PDF · máx. 4 MB</span></span>
                <input type="file" id="receipt-file" accept="image/png,image/jpeg,application/pdf" hidden>
              </label>
              <div id="receipt-file-name" style="font-size:13px;color:var(--gold-bright);margin-top:10px;word-break:break-all"></div>
              <div class="form-error" id="receipt-error" hidden></div>
              <button type="button" class="btn btn-gold" id="receipt-upload-btn" style="margin-top:14px" hidden>${icon('upload')} Enviar comprovante</button>` : ''}
            ${!canUpload && !(pay && pay.has_receipt) ? `<p style="color:var(--muted);font-size:14px">Este pedido não está mais aguardando comprovante.</p>` : ''}
            ${canUpload && pay && pay.has_receipt && pay.status !== 'rejected' ? `<p style="color:var(--muted);font-size:13px;margin-top:14px">Precisa corrigir? Você pode enviar um novo comprovante acima.</p>` : ''}
          </section>
        </div>

        <aside>
          <section class="panel">
            <div class="panel-head"><h3>${icon('scroll')} Resumo do pedido</h3></div>
            <div class="summary-list">
              <div class="summary-row"><span><strong>${esc(p.name || 'Produto')}</strong>${p.subtitle ? `<br><span style="color:var(--muted);font-size:12.5px">${esc(p.subtitle)}</span>` : ''}</span><span>${money(order.amount_cents)}</span></div>
              <div class="summary-row"><span>Nickname</span><span><strong>${esc(order.minecraft_username)}</strong></span></div>
              <div class="summary-row"><span>Pedido</span><span>#${esc(order.order_number)}</span></div>
              <div class="summary-row"><span>Criado em</span><span>${esc(fmtDate(order.created_at))}</span></div>
              <div class="summary-row"><span>Última atualização</span><span>${esc(fmtDate(order.updated_at))}</span></div>
              <div class="summary-row total"><span>Total</span><span>${money(order.amount_cents)}</span></div>
            </div>
            ${(order.items || []).length > 1 ? `<div class="summary-list" style="margin-top:10px">
              ${order.items.map((it) => `<div class="summary-row"><span>${esc(it.product_name)} × ${it.quantity}</span><span>${pill(DELIVERY_STATUS, it.delivery_status || 'pending')}</span></div>`).join('')}
            </div>` : ''}
          </section>

          <section class="panel" style="margin-top:18px">
            <div class="panel-head"><h3>${icon('info')} Precisa de ajuda?</h3></div>
            <p style="color:var(--muted);font-size:13.5px;line-height:1.7">Informe o número do pedido <strong style="color:var(--gold-bright)">#${esc(order.order_number)}</strong> ao suporte${state.settings && state.settings.support_email ? ` em <a href="mailto:${esc(state.settings.support_email)}" style="color:var(--gold-bright);text-decoration:underline">${esc(state.settings.support_email)}</a>` : ''}. Nunca compartilhe suas senhas.</p>
            ${state.settings && state.settings.java_address ? `<div class="kv" style="margin-top:12px"><div class="kv-row"><span>Servidor Java</span><button type="button" class="copy-chip" data-copy-addr="${esc(state.settings.java_address)}">${esc(state.settings.java_address)}</button></div></div>` : ''}
          </section>
        </aside>
      </div>
    </div>`;
}
