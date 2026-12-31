'use strict';

/**
 * PRESTIGE — provisionamento seguro de administrador (sem registro público).
 *
 * Uso (na raiz do projeto, com o banco já acessível):
 *   node scripts/create-admin.js <email> <senha> [nome] [roleId]
 *
 * O ID da função padrão é 'role-owner'. Outras funções criadas no painel podem
 * ser informadas como quarto argumento. A senha deve atender à política mínima
 * (10+ caracteres, letras, números e símbolos).
 */

const { initDb, get, run, persistNow, all } = require('../src/db');
const { hashPassword } = require('../src/auth');
const { audit } = require('../src/services/audit');
const { nowIso, uuid, normalizeEmail, isValidEmail, validatePassword } = require('../src/util');

async function main() {
  const [rawEmail, password, name, roleArg] = process.argv.slice(2);
  if (!rawEmail || !password) {
    console.error('Uso: node scripts/create-admin.js <email> <senha> [nome] [roleId]');
    process.exit(1);
  }
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) {
    console.error('E-mail inválido.');
    process.exit(1);
  }
  const pwError = validatePassword(password, { min: 10 });
  if (pwError) {
    console.error(`Senha inválida: ${pwError}`);
    process.exit(1);
  }

  await initDb();

  const existing = get('SELECT id FROM admin_users WHERE email = ?', [email]);
  if (existing) {
    console.error('Já existe um administrador com este e-mail.');
    process.exit(1);
  }

  let roleId = roleArg || 'role-owner';
  const roleRow = get('SELECT id FROM admin_roles WHERE id = ?', [roleId]);
  if (!roleRow) {
    const fallback = get("SELECT id FROM admin_roles WHERE is_system = 1 ORDER BY id LIMIT 1");
    if (!roleArg && fallback) {
      roleId = fallback.id;
    } else {
      console.error(`Função não encontrada: ${roleId}`);
      console.error(`Funções disponíveis: ${all('SELECT id, name FROM admin_roles').map((r) => r.id).join(', ')}`);
      process.exit(1);
    }
  }

  const id = uuid();
  const now = nowIso();
  run(
    'INSERT INTO admin_users (id, email, name, password_hash, role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [id, email, name || 'Administrador', hashPassword(password), roleId, now, now],
  );
  audit({
    actorType: 'system',
    action: 'admin.cli_created',
    entityType: 'admin_user',
    entityId: id,
    details: { email, role_id: roleId },
  });
  persistNow();
  console.log(`Administrador criado: ${email} (função ${roleId})`);
}

main().catch((err) => {
  console.error('Falha ao criar administrador:', err.message);
  process.exit(1);
});
