// Storefront views: home, catalog, product detail.
import { state, findProduct } from '../store.js';
import { api, errorMessage } from '../api.js';
import {
  esc, money, icon, productCardHtml, productIconHtml, toast, emptyState,
} from '../ui.js';

function heroProducts() {
  const list = state.products.slice(0, 3);
  return list
    .map(
      (p) => `
      <div class="hero-card">
        <div class="pc-top" style="margin-bottom:8px">${productIconHtml(p)}${p.badge ? `<span class="pc-badge">${esc(p.badge)}</span>` : ''}</div>
        <div class="hc-name">${esc(p.name)}</div>
        <div class="hc-price">${money(p.price_cents)}</div>
      </div>`,
    )
    .join('');
}

export function renderHome(root) {
  const s = state.settings || {};
  const products = state.products || [];
  const categories = state.categories || [];
  const featured = products.slice(0, 6);
  const kitsCount = categories.reduce((acc, c) => acc + c.count, 0);

  root.innerHTML = `
    <section class="hero">
      <div class="container hero-grid">
        <div class="hero-copy">
          <span class="hero-badge">${icon('sparkles')} ${esc(s.java_address ? 'Servidor Java · ' + s.java_address : 'Servidor Minecraft Java')}</span>
          <h1>Sua experiência no servidor<span class="gold-text">no nível Prestige</span></h1>
          <p class="hero-sub">Kits e vantagens oficiais ${esc(s.store_name || 'PRESTIGE')} com pagamento via PIX, confirmação segura e entrega automática direto no seu nickname. Sem intermediários, sem espera desnecessária.</p>
          <div class="hero-cta">
            <a href="#/loja" class="btn btn-gold btn-lg">${icon('cart')} Explorar kits</a>
            <a href="#/?sec=como-comprar" class="btn btn-ghost btn-lg">Como comprar</a>
          </div>
          <div class="hero-stats">
            <div class="hero-stat"><div class="num">${kitsCount || products.length}</div><div class="lbl">Kits e vantagens ativos</div></div>
            <div class="hero-stat"><div class="num">PIX</div><div class="lbl">Pagamento instantâneo</div></div>
            <div class="hero-stat"><div class="num">Auto</div><div class="lbl">Entrega ${s.delivery_auto ? 'automática' : 'validada'} no servidor</div></div>
          </div>
        </div>
        <div class="hero-showcase" aria-hidden="true">${heroProducts()}</div>
      </div>
    </section>

    ${!s.store_open ? `<div class="container"><div class="note-banner danger"><strong>Loja fechada temporariamente.</strong>&nbsp;Novos pedidos ficarão disponíveis em breve.</div></div>` : ''}

    <section class="section" id="destaques">
      <div class="container">
        <div class="section-head">
          <div>
            <span class="eyebrow">Catálogo oficial</span>
            <h2 class="section-title">Kits em <em>destaque</em></h2>
            <p class="section-lead">Os produtos mais procurados pelos jogadores do ${esc(s.store_name || 'PRESTIGE')}. Escolha o seu, informe seu nickname e pague via PIX.</p>
          </div>
          <a href="#/loja" class="btn btn-ghost">Ver catálogo completo ${icon('arrowRight')}</a>
        </div>
        <div class="product-grid">
          ${featured.map(productCardHtml).join('') || emptyState('box', 'Nenhum produto disponível', 'Novos kits serão publicados em breve.')}
        </div>
      </div>
    </section>

    <section class="section-tight" id="categorias">
      <div class="container">
        <div class="section-head">
          <div>
            <span class="eyebrow">Navegue por categoria</span>
            <h2 class="section-title">Categorias de <em>produtos</em></h2>
          </div>
        </div>
        <div class="cat-grid">
          ${categories
            .map(
              (c) => `
            <a class="cat-card" href="#/loja?cat=${encodeURIComponent(c.key)}">
              <span class="cat-ico">${icon(c.key === 'kits' ? 'chest' : 'star')}</span>
              <span><span class="cat-name">${esc(c.label)}</span><span class="cat-count">${c.count} ${c.count === 1 ? 'produto disponível' : 'produtos disponíveis'}</span></span>
              <span class="cat-arrow">${icon('arrowRight')}</span>
            </a>`,
            )
            .join('')}
          <a class="cat-card" href="#/loja">
            <span class="cat-ico">${icon('box')}</span>
            <span><span class="cat-name">Todos os produtos</span><span class="cat-count">${products.length} itens no catálogo</span></span>
            <span class="cat-arrow">${icon('arrowRight')}</span>
          </a>
        </div>
      </div>
    </section>

    <section class="section" id="vantagens">
      <div class="container">
        <div class="section-head">
          <div>
            <span class="eyebrow">Por que comprar aqui</span>
            <h2 class="section-title">Vantagens de comprar no <em>Prestige</em></h2>
          </div>
        </div>
        <div class="benefit-grid">
          <div class="benefit-card"><div class="benefit-ico">${icon('shieldCheck')}</div><h3>Verificação segura</h3><p>Todo pagamento é conferido pela administração antes da liberação do kit. Nada é entregue sem pagamento confirmado.</p></div>
          <div class="benefit-card"><div class="benefit-ico">${icon('truck')}</div><h3>Entrega automática</h3><p>Após a confirmação, o pedido entra na fila de entrega e o comando é executado no servidor Java, com registro de cada tentativa.</p></div>
          <div class="benefit-card"><div class="benefit-ico">${icon('key')}</div><h3>Pagamento via PIX</h3><p>Copie a chave PIX, pague pelo app do seu banco e envie o comprovante direto na página do pedido.</p></div>
          <div class="benefit-card"><div class="benefit-ico">${icon('users')}</div><h3>Suporte dedicado</h3><p>Dúvidas sobre pedidos, entrega ou nickname? Fale com o suporte ${s.support_email ? `em ${esc(s.support_email)}` : 'da loja'} e receba ajuda em até 24h úteis.</p></div>
        </div>
      </div>
    </section>

    <section class="section" id="como-comprar">
      <div class="container">
        <div class="section-head">
          <div>
            <span class="eyebrow">Passo a passo</span>
            <h2 class="section-title">Como <em>comprar</em></h2>
            <p class="section-lead">Em três passos simples o seu kit chega ao servidor.</p>
          </div>
        </div>
        <div class="steps-grid">
          <div class="step-card"><div class="step-num">01</div><h3>Crie sua conta</h3><p>Cadastre-se com seu e-mail e informe seu nickname do Minecraft Java. Ele é usado para validar a entrega.</p></div>
          <div class="step-card"><div class="step-num">02</div><h3>Escolha e pague</h3><p>Selecione o kit, confirme o pedido, copie a chave PIX e realize o pagamento com o valor exato.</p></div>
          <div class="step-card"><div class="step-num">03</div><h3>Envie o comprovante</h3><p>Anexe o comprovante na página do pedido. Após a confirmação, seu kit entra na fila de entrega automática no servidor.</p></div>
        </div>
      </div>
    </section>

    <section class="section" id="entrega">
      <div class="container">
        <div class="note-banner">
          <span>${icon('server')}</span>
          <div><strong>Entrega validada no servidor.</strong> A execução dos kits acontece exclusivamente pelo backend, com comandos pré-aprovados e registro de cada tentativa. Você acompanha o status real em <a href="#/conta" style="color:var(--gold-bright);text-decoration:underline">Minha conta</a>.</div>
        </div>
      </div>
    </section>

    <section class="section" id="faq">
      <div class="container">
        <div class="section-head">
          <div>
            <span class="eyebrow">Dúvidas frequentes</span>
            <h2 class="section-title">Perguntas <em>frequentes</em></h2>
          </div>
        </div>
        <div class="faq-list">
          ${faqHtml(s)}
        </div>
      </div>
    </section>

    <section class="section-tight">
      <div class="container">
        <div class="panel" style="display:flex;align-items:center;justify-content:space-between;gap:22px;flex-wrap:wrap;background:radial-gradient(500px 220px at 88% 0%, rgba(197,161,91,.18), transparent 70%), linear-gradient(170deg, var(--panel-2), var(--bg-2))">
          <div>
            <h2 class="section-title" style="font-size:clamp(22px,3vw,32px)">Pronto para subir <em>de nível</em>?</h2>
            <p style="color:var(--muted);margin-top:8px;max-width:520px">Escolha o seu kit e garanta as vantagens que só o ${esc(s.store_name || 'PRESTIGE')} oferece.</p>
          </div>
          <a href="#/loja" class="btn btn-gold btn-lg">Comprar agora ${icon('arrowRight')}</a>
        </div>
      </div>
    </section>`;
}

function faqHtml(s) {
  const items = [
    ['Como recebo o kit depois de pagar?', 'Assim que a administração confirma o pagamento, o pedido entra na fila de entrega e o comando do kit é executado no servidor Java no seu nickname. O status real fica visível na página do pedido e em Minha conta.'],
    ['Quanto tempo leva para o pagamento ser aprovado?', 'O pagamento é aprovado depois que você envia o comprovante e a administração confere os dados. Enquanto isso, o pedido fica com o status "Comprovante em análise".'],
    ['Errei o nickname do Minecraft. E agora?', 'Entre em contato com o suporte antes da entrega. Se o pedido ainda não foi entregue, a administração pode orientar sobre a correção. O nickname precisa ter de 3 a 16 caracteres entre letras, números e _ (conta Java original).'],
    ['Quais são as formas de pagamento?', 'Pagamento manual via PIX. Você copia a chave exibida no pedido, paga no app do banco e envia o comprovante (PNG, JPG ou PDF, até 4 MB) na página do pedido. Nenhum valor é confirmado automaticamente sem verificação.'],
    ['Posso pedir reembolso ou cancelar?', 'Pedidos com pagamento ainda não confirmado podem ser cancelados pela administração. Após a entrega do kit não há reembolso. Consumidores têm direitos garantidos pelo Código de Defesa do Consumidor.'],
    ['O pedido cobra renovação automática?', 'Não. Cada compra é um pagamento único referente ao kit escolhido. A duração das vantagens depende das regras do servidor.'],
    ['Meus dados estão seguros?', 'Sim. Nunca pedimos a senha da sua conta Minecraft. O pagamento é verificado pela administração e a entrega acontece via backend com conexão protegida e comandos pré-aprovados.'],
  ];
  if (s.support_email) items.push(['Como falo com o suporte?', `Envie um e-mail para ${s.support_email} informando o número do pedido e o nickname usado na compra.`]);
  else if (s.support_discord) items.push(['Como falo com o suporte?', `Fale com a equipe pelo Discord: ${s.support_discord}.`]);
  return items
    .map(([q, a], i) => `<details class="faq-item"${i === 0 ? ' open' : ''}><summary>${esc(q)}</summary><div class="faq-body">${esc(a)}</div></details>`)
    .join('');
}

export function renderLoja(root, query) {
  const cat = query.get('cat') || '';
  const categories = state.categories || [];
  const activeCat = categories.find((c) => c.key === cat);
  const list = cat ? state.products.filter((p) => p.category === cat) : state.products;
  const counts = new Map(categories.map((c) => [c.key, c.count]));

  root.innerHTML = `
    <section class="page-head">
      <div class="container">
        <nav class="breadcrumb"><a href="#/">Início</a><span>/</span><span>Loja</span></nav>
        <h1>${activeCat ? esc(activeCat.label) : 'Todos os <span class="gold-text">produtos</span>'}</h1>
        <p>${activeCat ? `Produtos da categoria ${esc(activeCat.label)} disponíveis para compra.` : 'Catálogo completo do servidor. Pagamento via PIX e entrega validada no servidor Java.'}</p>
        <div class="toolbar" style="margin-top:20px">
          <a href="#/loja" class="btn btn-sm ${!cat ? 'btn-gold' : 'btn-dark'}">Todos</a>
          ${categories.map((c) => `<a href="#/loja?cat=${encodeURIComponent(c.key)}" class="btn btn-sm ${cat === c.key ? 'btn-gold' : 'btn-dark'}">${esc(c.label)} (${counts.get(c.key) || 0})</a>`).join('')}
        </div>
      </div>
    </section>
    <section class="section-tight">
      <div class="container">
        ${list.length ? `<div class="product-grid">${list.map(productCardHtml).join('')}</div>` : emptyState('box', 'Nada por aqui ainda', 'Nenhum produto disponível nesta categoria no momento.')}
      </div>
    </section>`;
}

export function renderProduct(root, slug, query) {
  const product = findProduct(slug);
  if (!product) {
    root.innerHTML = `<section class="page-head"><div class="container">${emptyState('alert', 'Produto não encontrado', 'Ele pode ter sido removido ou estar indisponível.')}
      <div style="text-align:center;margin-top:18px"><a class="btn btn-gold" href="#/loja">Voltar à loja</a></div></div></section>`;
    return;
  }
  const customer = state.customer;
  const s = state.settings || {};
  const storeOpen = s.store_open !== false;
  const sections = Array.isArray(product.description) ? product.description : [];
  const canBuy = product.is_available && storeOpen;

  root.innerHTML = `
    <section>
      <div class="container">
        <div class="page-head">
          <nav class="breadcrumb"><a href="#/">Início</a><span>/</span><a href="#/loja">Loja</a><span>/</span><span>${esc(product.name)}</span></nav>
        </div>
        <div class="product-detail">
          <aside class="pd-media">
            ${productIconHtml(product)}
            <h2>${esc(product.name)}</h2>
            ${product.subtitle ? `<p class="pd-sub">${esc(product.subtitle)}</p>` : ''}
            <div style="margin-top:12px"><span class="pill gold">${esc(product.category_label)}</span> ${product.badge ? `<span class="pc-badge">${esc(product.badge)}</span>` : ''}</div>
            <div class="pd-price"><small>PIX</small>${money(product.price_cents)}</div>
            <div style="margin-top:12px"><span class="pc-avail ${product.is_available ? '' : 'off'}"><span class="dot"></span>${product.is_available ? 'Disponível para compra' : 'Esgotado no momento'}</span></div>
            <div style="margin-top:18px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
              <span class="pill info">${icon('shieldCheck')} Verificação segura</span>
              <span class="pill ok">${icon('truck')} Entrega automática</span>
            </div>
          </aside>
          <div>
            <div class="pd-sections">
              ${sections
                .map(
                  (sec) => `
                <div class="pd-section">
                  ${sec.title ? `<h4>${esc(sec.title)}</h4>` : ''}
                  ${sec.text ? `<p>${esc(sec.text)}</p>` : ''}
                  ${Array.isArray(sec.items) && sec.items.length ? `<ul>${sec.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
                </div>`,
                )
                .join('')}
              <div class="pd-section">
                <h4>Entrega</h4>
                <p>Após a confirmação do pagamento, o kit é aplicado no nickname informado no pedido. A entrega é executada pelo servidor através de comandos pré-aprovados, com registro de cada tentativa.</p>
              </div>
              <div class="pd-section">
                <h4>Pagamento</h4>
                <p>Pagamento único via PIX. A chave PIX é exibida na página do pedido, junto com o valor exato. Envie o comprovante para a administração confirmar e liberar a entrega.</p>
              </div>
            </div>

            <div class="pd-buy" id="buy-box">
              <h4>${icon('cart')} Comprar ${esc(product.name)}</h4>
              ${
                !canBuy
                  ? `<p class="pd-buy-note">${storeOpen ? 'Este produto está esgotado no momento. Volte em breve.' : 'A loja está temporariamente fechada para novos pedidos.'}</p>
                     <button class="btn btn-dark btn-block" style="margin-top:14px" disabled>Indisponível</button>`
                  : customer
                    ? `<div class="field">
                         <label for="mc-username">Nickname do Minecraft Java</label>
                         <input class="input" id="mc-username" name="minecraft_username" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ex.: Steve_2024" value="${esc(customer.minecraft_username || '')}">
                         <span class="hint">3 a 16 caracteres entre letras, números e _. É onde o kit será aplicado.</span>
                       </div>
                       <div class="form-error" id="buy-error" hidden></div>
                       <button class="btn btn-gold btn-block btn-lg" id="buy-btn" style="margin-top:16px">Comprar agora — ${money(product.price_cents)}</button>
                       <p class="pd-buy-note">Ao confirmar, criamos o pedido e você segue para o pagamento via PIX na página do pedido.</p>`
                    : `<p class="pd-buy-note" style="margin-top:10px">Entre na sua conta para finalizar a compra com o seu nickname do Minecraft.</p>
                       <div class="field">
                         <label for="mc-username">Nickname do Minecraft Java</label>
                         <input class="input" id="mc-username" name="minecraft_username" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ex.: Steve_2024">
                         <span class="hint">Voce pode informar agora; vamos pedir login/cadastro em seguida.</span>
                       </div>
                       <button class="btn btn-gold btn-block btn-lg" id="buy-btn" style="margin-top:16px">Entrar e comprar — ${money(product.price_cents)}</button>
                       <p class="pd-buy-note">Já tem conta? <a href="#/entrar?next=${encodeURIComponent('/produto/' + product.slug + '?buy=1')}" style="color:var(--gold-bright);text-decoration:underline">Entrar</a> · Novo por aqui? <a href="#/cadastrar?next=${encodeURIComponent('/produto/' + product.slug + '?buy=1')}" style="color:var(--gold-bright);text-decoration:underline">Criar conta</a></p>`
              }
            </div>
          </div>
        </div>
      </div>
    </section>`;

  const buyBtn = root.querySelector('#buy-btn');
  if (buyBtn) {
    buyBtn.addEventListener('click', async () => {
      const input = root.querySelector('#mc-username');
      const errBox = root.querySelector('#buy-error');
      const username = (input.value || '').trim();
      if (!customer) {
        const next = `/produto/${product.slug}?buy=1`;
        const q = username ? `?next=${encodeURIComponent(next)}&mc=${encodeURIComponent(username)}` : `?next=${encodeURIComponent(next)}`;
        window.PrestigeApp.navigate(`#/cadastrar${q}`);
        return;
      }
      if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        if (errBox) { errBox.hidden = false; errBox.textContent = 'Informe o nickname do Minecraft (3 a 16 caracteres entre letras, números e _).'; }
        input.focus();
        return;
      }
      buyBtn.disabled = true;
      buyBtn.innerHTML = `<span class="spinner"></span> Criando pedido…`;
      if (errBox) errBox.hidden = true;
      try {
        const res = await api.post('/orders', { product_slug: product.slug, minecraft_username: username });
        toast('Pedido criado! Siga as instruções do PIX.', 'ok');
        window.PrestigeApp.navigate(`#/conta/pedido/${res.order.id}`);
      } catch (err) {
        buyBtn.disabled = false;
        buyBtn.textContent = `Comprar agora — ${money(product.price_cents)}`;
        if (errBox) { errBox.hidden = false; errBox.textContent = errorMessage(err); }
        else toast(errorMessage(err), 'error');
      }
    });
  }
  if (query.get('buy') === '1') {
    const box = root.querySelector('#buy-box');
    if (box) {
      setTimeout(() => {
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const mc = root.querySelector('#mc-username');
        if (mc && customer && !mc.value) mc.focus();
      }, 60);
    }
  }
}
