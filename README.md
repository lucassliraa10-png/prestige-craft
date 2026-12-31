# PRESTIGE — Loja oficial para servidor Minecraft Java

Loja completa com storefront premium (preto/dourado), contas de cliente, checkout com PIX manual + envio de comprovante, painel administrativo protegido por login discreto (5 cliques no logo) com funções e permissões, auditoria e integração de entrega RCON apenas no backend.

## Stack

- Node.js 20+ (testado em 24) · Express 5
- SQLite embarcado via `sql.js` (WebAssembly, sem compilação nativa), persistido em `DATA_DIR` (padrão `./data`)
- SPA em JavaScript puro (sem build step) servida de `public/`
- Nenhum segredo no frontend: `RCON_*`, `PAYMENT_WEBHOOK_SECRET`, `RESEND_API_KEY` e credenciais administrativas vivem só no servidor

## Rodar localmente

```bash
npm install
BOOTSTRAP_ADMIN_EMAIL="dono@seudominio.com" \
BOOTSTRAP_ADMIN_PASSWORD="UmaSenhaForte#2026" \
npm start
```

Acesse `http://localhost:3000`.

## Variáveis de ambiente (servidor)

| Variável | Para que serve |
| --- | --- |
| `PORT` | Porta HTTP (padrão 3000) |
| `DATA_DIR` | Diretório do banco SQLite e comprovantes (padrão `./data`) |
| `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` | Provisiona o primeiro administrador proprietário (somente quando não existe nenhum admin). Senha: 10+ caracteres com letras, números e símbolos |
| `PUBLIC_URL` | URL pública usada em links de e-mail (recuperação de senha) |
| `RCON_HOST` / `RCON_PORT` / `RCON_PASSWORD` / `RCON_TIMEOUT_MS` | Servidor Minecraft Java. Sem eles a fila registra "não configurado" e não marca entrega como concluída |
| `PAYMENT_WEBHOOK_SECRET` | Habilita o webhook seguro `POST /api/payments/webhook` que confirma pagamentos automaticamente |
| `RESEND_API_KEY` / `RESEND_FROM` | Envio de e-mails de recuperação de senha |

Todos são opcionais para o servidor iniciar; a loja vende com PIX manual e confirmação administrativa mesmo sem RCON configurado, e nunca afirma entrega sem resultado real do RCON.

## Administrador

- O acesso administrativo aparece ao clicar 5 vezes no logo dourado do cabeçalho (rota `#/admin`).
- Ocultar o login não é segurança: todas as rotas `/api/admin/*` exigem sessão administrativa e a permissão específica da função (ex.: suporte não confirma pagamentos).
- Não existe registro público de administrador.
- Provisionamento alternativo por CLI:

```bash
node scripts/create-admin.js <email> <senha> [nome] [roleId]
```

## Entregas (RCON)

- Apenas backend abre conexão RCON; credenciais nunca vão para o navegador.
- Nicknames Minecraft são validados no formato Java (3–16 chars, `A-Z a-z 0-9 _`).
- Cada produto mapeia comandos de uma allowlist fixa (`src/services/commands.js`); nenhum texto livre é enviado ao servidor.
- Fila `delivery_queue` com índice único por pedido/item (evita duplicidade), tentativas limitadas, retry seguro e histórico em `delivery_logs`.
- Só processa pedidos com pagamento confirmado.

## Testes

```bash
npm test
```

Cobre loja, cadastro/login, checkout PIX, comprovante, autorização do cliente, login/roles administrativas (suporte bloqueado de verificações), confirmação/rejeição manual, fila de entrega sem falsa confirmação, CRUD de produtos, configurações, auditoria e sessões.

## Docker

O `Dockerfile` usa `node:24-alpine` com pacotes atualizados, executa como usuário `node` (não-root), expõe a porta 3000 e grava dados em `/app/data`. Em plano sem disco persistente o banco reinicia junto com o container; use um disco persistente montado em `/app/data` para manter pedidos e contas entre deploys.
