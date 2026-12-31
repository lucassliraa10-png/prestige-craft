'use strict';

/**
 * Lightweight SQLite layer built on sql.js (pure WebAssembly, no native build).
 * The database file is persisted atomically to DATA_DIR (default ./data).
 */

const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { nowIso } = require('./util');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  minecraft_username TEXT,
  is_blocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_permissions (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  group_label TEXT NOT NULL DEFAULT '',
  description TEXT
);

CREATE TABLE IF NOT EXISTS admin_role_permissions (
  role_id TEXT NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES admin_permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT,
  role_id TEXT NOT NULL REFERENCES admin_roles(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  subtitle TEXT,
  category TEXT NOT NULL DEFAULT 'kits' CHECK (category IN ('kits','vantagens','extras')),
  description TEXT NOT NULL DEFAULT '[]',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 50 AND price_cents <= 500000),
  icon_key TEXT NOT NULL DEFAULT 'diamond',
  accent TEXT NOT NULL DEFAULT 'gold' CHECK (accent IN ('gold','diamond','amethyst','redstone')),
  image_url TEXT,
  badge TEXT,
  delivery_action TEXT NOT NULL DEFAULT 'none',
  is_available INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  minecraft_username TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','awaiting_verification','paid','delivered','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  delivery_action TEXT NOT NULL DEFAULT 'none',
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending','queued','processing','delivered','failed','skipped')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  method TEXT NOT NULL DEFAULT 'pix_manual' CHECK (method IN ('pix_manual','pix_provider')),
  provider TEXT,
  provider_tx_id TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','awaiting_review','confirmed','rejected')),
  receipt_file TEXT,
  receipt_mime TEXT,
  receipt_uploaded_at TEXT,
  verified_by TEXT REFERENCES admin_users(id),
  verified_at TEXT,
  rejection_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_queue (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  minecraft_username TEXT NOT NULL,
  delivery_action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  next_attempt_at TEXT,
  processing_started_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_logs (
  id TEXT PRIMARY KEY,
  queue_id TEXT NOT NULL REFERENCES delivery_queue(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL DEFAULT 1,
  command TEXT NOT NULL,
  response TEXT,
  status TEXT NOT NULL CHECK (status IN ('success','error','blocked')),
  error TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer','admin')),
  actor_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_delivery_queue_status ON delivery_queue(status);
CREATE INDEX IF NOT EXISTS idx_delivery_logs_queue ON delivery_logs(queue_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_actor ON sessions(actor_type, actor_id);
`;

const DEFAULT_SETTINGS = {
  store_name: 'PRESTIGE CRAFT',
  store_open: '1',
  pix_key: 'e7fc0da2-761d-484e-bd14-b776ae7fc2c8',
  pix_receiver_name: 'PRESTIGE CRAFT',
  java_address: '178.132.198.136:31024',
  bedrock_address: 'belovedchipmunk.wdn.gg',
  bedrock_port: '443',
  support_email: '',
  support_discord: '',
  delivery_auto: '1',
};

const PERMISSIONS = [
  ['overview.view', 'Ver visão geral', 'Dashboard'],
  ['products.manage', 'Gerenciar produtos', 'Catálogo'],
  ['customers.manage', 'Gerenciar clientes', 'Clientes'],
  ['orders.manage', 'Gerenciar pedidos', 'Vendas'],
  ['payments.verify', 'Verificar pagamentos', 'Vendas'],
  ['delivery.manage', 'Gerenciar entregas', 'Entregas'],
  ['roles.manage', 'Gerenciar administradores e funções', 'Administração'],
  ['audit.view', 'Ver registros de auditoria', 'Administração'],
  ['settings.manage', 'Alterar configurações da loja', 'Administração'],
];

const ROLE_PRESETS = [
  {
    id: 'role-owner',
    name: 'Proprietário',
    description: 'Acesso irrestrito ao painel administrativo.',
    is_system: 1,
    permissions: PERMISSIONS.map((p) => p[0]),
  },
  {
    id: 'role-gerente',
    name: 'Gerente',
    description: 'Operação completa da loja, sem gerenciar administradores.',
    is_system: 1,
    permissions: [
      'overview.view',
      'products.manage',
      'customers.manage',
      'orders.manage',
      'payments.verify',
      'delivery.manage',
      'audit.view',
    ],
  },
  {
    id: 'role-suporte',
    name: 'Suporte',
    description: 'Atendimento ao cliente, pedidos e entregas.',
    is_system: 1,
    permissions: ['overview.view', 'customers.manage', 'orders.manage', 'delivery.manage'],
  },
];

function productDescription(kit) {
  const material = kit === 'Killer' ? 'Redstone' : kit === 'Supremo' ? 'Ouro' : 'Ouro';
  const armor = kit === 'VIP' ? 'DIAMANTE' : 'NETHERITE';
  return [
    {
      title: `ARMADURA DE ${armor}`,
      text: `Material: ${kit === 'VIP' ? 'Diamante' : 'Netherite'} · Molde: Silêncio em todas as peças · Acabamento: ${material} · Encantamentos: Proteção IV, Remendo e Inquebrável III.`,
    },
    {
      title: `ESPADA ${kit.toUpperCase()}`,
      items: [
        'Afiação V',
        'Inquebrável III e Remendo',
        'Alcance III e Repulsão I',
        'Golpe Flamejante II',
      ],
    },
    {
      title: 'PICARETA',
      items: ['Eficiência V e Fortuna III', 'Inquebrável III e Remendo'],
    },
    {
      title: 'MACHADO',
      items: ['Eficiência V e Afiação V', 'Inquebrável III e Remendo', 'Golpe Flamejante II e Alcance III'],
    },
  ];
}

const DEFAULT_PRODUCTS = [
  {
    id: 'prod-vip',
    slug: 'kit-vip',
    name: 'KIT VIP',
    subtitle: 'Diamante • Ouro • Silêncio',
    category: 'kits',
    price_cents: 250,
    icon_key: 'diamond',
    accent: 'gold',
    badge: 'EDIÇÃO VIP',
    delivery_action: 'grant_vip',
    sort_order: 1,
    description: (() => {
      const sections = productDescription('VIP');
      sections[1].items = ['Afiação V', 'Inquebrável III', 'Remendo', 'Golpe Flamejante II', 'Alcance III'];
      return sections;
    })(),
  },
  {
    id: 'prod-supremo',
    slug: 'kit-supremo',
    name: 'KIT SUPREMO',
    subtitle: 'Netherite • Ouro • Silêncio',
    category: 'kits',
    price_cents: 490,
    icon_key: 'diamond',
    accent: 'amethyst',
    badge: 'EDIÇÃO SUPREMA',
    delivery_action: 'grant_supremo',
    sort_order: 2,
    description: productDescription('Supremo'),
  },
  {
    id: 'prod-killer',
    slug: 'kit-killer',
    name: 'KIT KILLER',
    subtitle: 'Netherite • Redstone • Silêncio',
    category: 'kits',
    price_cents: 790,
    icon_key: 'diamond',
    accent: 'redstone',
    badge: 'EDIÇÃO KILLER',
    delivery_action: 'grant_killer',
    sort_order: 3,
    description: productDescription('Killer'),
  },
];

let SQL = null;
let raw = null;
let dbFile = null;
let receiptsDir = null;
let dataDir = null;
let persistTimer = null;

function normalizeParams(params) {
  return (params || []).map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value !== null && typeof value === 'object') return JSON.stringify(value);
    return value;
  });
}

function all(sql, params = []) {
  if (!raw) throw new Error('Database not initialized');
  const stmt = raw.prepare(sql);
  try {
    if (params && params.length) stmt.bind(normalizeParams(params));
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

function persistNow() {
  if (!raw || !dbFile) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const data = Buffer.from(raw.export());
  const tmp = dbFile + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, dbFile);
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      persistNow();
    } catch (err) {
      console.error('[db] persist failed:', err.message);
    }
  }, 100);
  persistTimer.unref?.();
}

function run(sql, params = []) {
  if (!raw) throw new Error('Database not initialized');
  raw.run(sql, normalizeParams(params));
  const changes = raw.getRowsModified();
  schedulePersist();
  return { changes };
}

function tx(fn) {
  if (!raw) throw new Error('Database not initialized');
  raw.run('BEGIN');
  try {
    const result = fn();
    raw.run('COMMIT');
    schedulePersist();
    return result;
  } catch (err) {
    try {
      raw.run('ROLLBACK');
    } catch (_) {
      /* ignore rollback failure */
    }
    throw err;
  }
}

function getSettings() {
  const rows = all('SELECT key, value FROM store_settings');
  const out = { ...DEFAULT_SETTINGS };
  for (const row of rows) out[row.key] = row.value;
  return out;
}

function setSetting(key, value) {
  const now = nowIso();
  run(
    `INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, String(value), now],
  );
}

function seed() {
  const now = nowIso();

  const permissionStmt = 'INSERT OR IGNORE INTO admin_permissions (key, label, group_label, description) VALUES (?, ?, ?, ?)';
  for (const [key, label, groupLabel] of PERMISSIONS) {
    run(permissionStmt, [key, label, groupLabel, label]);
  }

  for (const role of ROLE_PRESETS) {
    if (!get('SELECT id FROM admin_roles WHERE id = ?', [role.id])) {
      run(
        'INSERT INTO admin_roles (id, name, description, is_system, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [role.id, role.name, role.description, role.is_system, now, now],
      );
    }
    for (const key of role.permissions) {
      run('INSERT OR IGNORE INTO admin_role_permissions (role_id, permission_key) VALUES (?, ?)', [
        role.id,
        key,
      ]);
    }
  }

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!get('SELECT key FROM store_settings WHERE key = ?', [key])) setSetting(key, DEFAULT_SETTINGS[key]);
  }

  if (!get('SELECT id FROM products LIMIT 1')) {
    for (const product of DEFAULT_PRODUCTS) {
      run(
        `INSERT INTO products
          (id, slug, name, subtitle, category, description, price_cents, icon_key, accent, image_url, badge, delivery_action, is_available, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          product.id,
          product.slug,
          product.name,
          product.subtitle,
          product.category,
          JSON.stringify(product.description),
          product.price_cents,
          product.icon_key,
          product.accent,
          null,
          product.badge,
          product.delivery_action,
          1,
          product.sort_order,
          now,
          now,
        ],
      );
    }
  }
}

async function initDb(options = {}) {
  SQL = await initSqlJs({
    locateFile: (file) => path.join(path.dirname(require.resolve('sql.js')), file),
  });
  dataDir = options.dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  receiptsDir = path.join(dataDir, 'receipts');
  fs.mkdirSync(receiptsDir, { recursive: true, mode: 0o700 });
  dbFile = path.join(dataDir, 'db.sqlite');

  if (fs.existsSync(dbFile)) {
    raw = new SQL.Database(fs.readFileSync(dbFile));
  } else {
    raw = new SQL.Database();
  }
  raw.run('PRAGMA foreign_keys = ON');
  raw.run(SCHEMA);
  seed();
  persistNow();
  return module.exports;
}

process.on('exit', () => {
  try {
    if (raw && dbFile) {
      const data = Buffer.from(raw.export());
      fs.writeFileSync(dbFile, data, { mode: 0o600 });
    }
  } catch (_) {
    /* ignore */
  }
});

module.exports = {
  initDb,
  all,
  get,
  run,
  tx,
  persistNow,
  getSettings,
  setSetting,
  DEFAULT_SETTINGS,
  PERMISSIONS,
  getReceiptsDir: () => receiptsDir,
  getDataDir: () => dataDir,
};
