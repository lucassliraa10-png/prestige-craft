// Authentication views: login, register, password recovery, password reset.
import { state } from '../store.js';
import { api, errorMessage } from '../api.js';
import { esc, icon, toast } from '../ui.js';

function nextTarget(query, fallback = '/conta') {
  const next = query.get('next') || '';
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  return fallback;
}

function errBox() {
  return `<div class="form-error" data-error hidden></div>`;
}

function showError(form, message) {
  const box = form.querySelector('[data-error]');
  if (!box) return;
  box.hidden = false;
  box.textContent = message;
}

function busy(btn, on, label) {
  if (on) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> ${esc(label || 'Aguarde…')}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}

export function renderLogin(root, query) {
  if (state.customer) {
    window.PrestigeApp.navigate(`#${nextTarget(query)}`);
    return;
  }
  const next = nextTarget(query, '');
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-head">
          <span class="eyebrow">Bem-vindo de volta</span>
          <h1>Entrar na <span class="gold-text">conta</span></h1>
          <p>Acesse seus pedidos, kits e o histórico de compras.</p>
        </div>
        <form id="login-form" novalidate>
          <div class="field">
            <label for="login-email">E-mail</label>
            <input class="input" id="login-email" name="email" type="email" autocomplete="email" placeholder="voce@email.com" required>
          </div>
          <div class="field">
            <label for="login-password">Senha</label>
            <input class="input" id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Sua senha" required>
          </div>
          ${errBox()}
          <button class="btn btn-gold btn-block btn-lg" type="submit" style="margin-top:8px">${icon('lock')} Entrar</button>
        </form>
        <div class="auth-alt">
          <a href="#/recuperar-senha">Esqueci minha senha</a>
          <span>Não tem conta? <a href="#/cadastrar${next ? `?next=${encodeURIComponent(next)}` : ''}">Cadastre-se</a></span>
        </div>
      </div>
    </div>`;

  const form = root.querySelector('#login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) return showError(form, 'Informe e-mail e senha.');
    busy(btn, true, 'Entrando…');
    try {
      const res = await api.post('/login', { email, password });
      state.customer = res.customer;
      window.PrestigeApp.refreshHeader();
      toast(`Bem-vindo(a), ${res.customer.display_name || res.customer.email}!`, 'ok');
      window.PrestigeApp.navigate(next ? `#${next}` : '#/conta');
    } catch (err) {
      busy(btn, false);
      showError(form, errorMessage(err));
    }
  });
}

export function renderRegister(root, query) {
  if (state.customer) {
    window.PrestigeApp.navigate(`#${nextTarget(query)}`);
    return;
  }
  const next = nextTarget(query, '');
  const preMc = query.get('mc') || '';
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-head">
          <span class="eyebrow">Crie sua conta</span>
          <h1>Cadastro de <span class="gold-text">jogador</span></h1>
          <p>Leva menos de um minuto. O nickname é usado para entregar seus kits.</p>
        </div>
        <form id="register-form" novalidate>
          <div class="field">
            <label for="reg-name">Nome (opcional)</label>
            <input class="input" id="reg-name" name="display_name" autocomplete="name" maxlength="60" placeholder="Como quer ser chamado">
          </div>
          <div class="field">
            <label for="reg-email">E-mail</label>
            <input class="input" id="reg-email" name="email" type="email" autocomplete="email" placeholder="voce@email.com" required>
          </div>
          <div class="field">
            <label for="reg-mc">Nickname do Minecraft Java</label>
            <input class="input" id="reg-mc" name="minecraft_username" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ex.: Steve_2024" value="${esc(preMc)}">
            <span class="hint">3 a 16 caracteres entre letras, números e _. Obrigatório para receber o kit (pode preencher depois).</span>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="reg-pass">Senha</label>
              <input class="input" id="reg-pass" name="password" type="password" autocomplete="new-password" placeholder="Mín. 8 caracteres" required>
            </div>
            <div class="field">
              <label for="reg-pass2">Confirmar senha</label>
              <input class="input" id="reg-pass2" name="password2" type="password" autocomplete="new-password" placeholder="Repita a senha" required>
            </div>
          </div>
          <span class="hint" style="display:block;margin:-4px 0 10px">Use pelo menos 8 caracteres, com letras e números.</span>
          ${errBox()}
          <button class="btn btn-gold btn-block btn-lg" type="submit">${icon('sparkles')} Criar minha conta</button>
        </form>
        <div class="auth-alt">
          <span>Já tem conta? <a href="#/entrar${next ? `?next=${encodeURIComponent(next)}` : ''}">Entrar</a></span>
        </div>
      </div>
    </div>`;

  const form = root.querySelector('#register-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    const email = form.email.value.trim();
    const display_name = form.display_name.value.trim();
    const minecraft_username = form.minecraft_username.value.trim();
    const password = form.password.value;
    const password2 = form.password2.value;

    if (!email) return showError(form, 'Informe um e-mail válido.');
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      return showError(form, 'A senha deve ter pelo menos 8 caracteres, com letras e números.');
    }
    if (password !== password2) return showError(form, 'As senhas não coincidem.');
    if (minecraft_username && !/^[A-Za-z0-9_]{3,16}$/.test(minecraft_username)) {
      return showError(form, 'Nickname inválido. Use de 3 a 16 caracteres entre letras, números e _.');
    }

    busy(btn, true, 'Criando conta…');
    try {
      const payload = { email, password };
      if (display_name) payload.display_name = display_name;
      if (minecraft_username) payload.minecraft_username = minecraft_username;
      const res = await api.post('/register', payload);
      state.customer = res.customer;
      window.PrestigeApp.refreshHeader();
      toast('Conta criada com sucesso!', 'ok');
      window.PrestigeApp.navigate(next ? `#${next}` : '#/conta');
    } catch (err) {
      busy(btn, false);
      showError(form, errorMessage(err));
    }
  });
}

export function renderForgot(root) {
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-head">
          <span class="eyebrow">Recuperar acesso</span>
          <h1>Esqueci minha <span class="gold-text">senha</span></h1>
          <p>Informe seu e-mail e enviaremos um link seguro para criar uma nova senha.</p>
        </div>
        <form id="forgot-form" novalidate>
          <div class="field">
            <label for="forgot-email">E-mail da conta</label>
            <input class="input" id="forgot-email" name="email" type="email" autocomplete="email" placeholder="voce@email.com" required>
          </div>
          <div class="form-error" data-error hidden></div>
          <div class="form-success" data-success hidden></div>
          <button class="btn btn-gold btn-block btn-lg" type="submit">${icon('mail')} Enviar link de recuperação</button>
        </form>
        <div class="auth-alt"><a href="#/entrar">Voltar para o login</a></div>
      </div>
    </div>`;

  const form = root.querySelector('#forgot-form');
  const success = form.querySelector('[data-success]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    const email = form.email.value.trim();
    if (!email) return showError(form, 'Informe seu e-mail.');
    busy(btn, true, 'Enviando…');
    try {
      const res = await api.post('/forgot', { email });
      success.hidden = false;
      success.textContent = res.message || 'Se este e-mail estiver cadastrado, você receberá um link de redefinição em instantes.';
      if (res.email_configured === false || res.email_sent === false) {
        success.textContent += ' O envio automático de e-mail não está ativo neste ambiente — solicite o link ao suporte.';
      }
      form.reset();
    } catch (err) {
      showError(form, errorMessage(err));
    } finally {
      busy(btn, false);
    }
  });
}

export function renderReset(root, query) {
  const token = query.get('token') || '';
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-head">
          <span class="eyebrow">Redefinir senha</span>
          <h1>Criar nova <span class="gold-text">senha</span></h1>
          <p>Escolha uma senha forte com pelo menos 8 caracteres, letras e números.</p>
        </div>
        <form id="reset-form" novalidate>
          <div class="field">
            <label for="reset-pass">Nova senha</label>
            <input class="input" id="reset-pass" name="password" type="password" autocomplete="new-password" placeholder="Nova senha" required>
          </div>
          <div class="field">
            <label for="reset-pass2">Confirmar nova senha</label>
            <input class="input" id="reset-pass2" name="password2" type="password" autocomplete="new-password" placeholder="Repita a nova senha" required>
          </div>
          <div class="form-error" data-error hidden></div>
          <div class="form-success" data-success hidden></div>
          <button class="btn btn-gold btn-block btn-lg" type="submit">${icon('lock')} Redefinir senha</button>
        </form>
        <div class="auth-alt"><a href="#/entrar">Ir para o login</a></div>
      </div>
    </div>`;

  const form = root.querySelector('#reset-form');
  const success = form.querySelector('[data-success]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    if (!token) {
      showError(form, 'Link inválido ou incompleto. Solicite uma nova recuperação de senha.');
      return;
    }
    const password = form.password.value;
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      return showError(form, 'A senha deve ter pelo menos 8 caracteres, com letras e números.');
    }
    if (password !== form.password2.value) return showError(form, 'As senhas não coincidem.');
    busy(btn, true, 'Salvando…');
    try {
      const res = await api.post('/reset', { token, password });
      success.hidden = false;
      success.textContent = res.message || 'Senha redefinida com sucesso. Faça login com a nova senha.';
      form.reset();
      toast('Senha redefinida! Faça login.', 'ok');
      setTimeout(() => window.PrestigeApp.navigate('#/entrar'), 1400);
    } catch (err) {
      showError(form, errorMessage(err));
    } finally {
      busy(btn, false);
    }
  });
}
