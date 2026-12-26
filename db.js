'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { hashPassword } = require('./lib/password');

const DEFAULT_DB_PATH = path.join(__dirname, 'data', 'nandana.db');
const configuredPath = process.env.DB_PATH || DEFAULT_DB_PATH;
const dbPath = configuredPath === ':memory:' ? configuredPath : path.resolve(configuredPath);

if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

const db = new Database(dbPath);

// SQLite configuration required by the system design document.
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');

const schemaSql = fs.readFileSync(path.join(__dirname, 'database', 'schema.sql'), 'utf8');
db.exec(schemaSql);

const ROLE_DEFINITIONS = Object.freeze([
  ['SUPER_ADMIN', 'Super Admin'],
  ['ADMIN', 'Admin'],
  ['SALES', 'Sales User'],
  ['STORE', 'Store / Procurement User'],
]);

const PERMISSION_DEFINITIONS = Object.freeze([
  ['dashboard.view', 'View the dashboard'],
  ['items.view', 'View and search items'],
  ['items.manage', 'Create and edit non-price item fields'],
  ['items.prices', 'Change cost, margin and selling prices'],
  ['inventory.view', 'View inventory and stock movements'],
  ['stock.adjust.request', 'Request a stock adjustment'],
  ['stock.adjust.approve', 'Approve a stock adjustment'],
  ['suppliers.manage', 'Manage suppliers and supplier payments'],
  ['customers.manage', 'Manage bulk and credit customers'],
  ['purchase_requests.create', 'Create and submit purchase requests'],
  ['purchase_requests.approve', 'Approve or reject purchase requests'],
  ['purchase_orders.create', 'Create and send purchase orders'],
  ['purchase_orders.approve', 'Approve or reject purchase orders'],
  ['grns.create', 'Create goods received notes'],
  ['grns.approve', 'Re-check and decide goods received notes'],
  ['sales.create', 'Complete point-of-sale transactions'],
  ['sales.discount', 'Apply discounts within the configured limit'],
  ['sales.void', 'Void a completed sale'],
  ['sales_returns.create', 'Create a sales return request'],
  ['sales_returns.approve', 'Approve or reject sales returns'],
  ['purchase_returns.manage', 'Create and manage purchase returns'],
  ['expenses.manage', 'Create and view expenses'],
  ['reports.view', 'View reports'],
  ['audit.view', 'View the audit log'],
  ['users.manage', 'Manage users and role permissions'],
  ['settings.manage', 'Manage system settings and backup'],
]);

const ROLE_PERMISSION_CODES = Object.freeze({
  SUPER_ADMIN: PERMISSION_DEFINITIONS.map(([code]) => code),
  ADMIN: PERMISSION_DEFINITIONS
    .map(([code]) => code)
    .filter((code) => !['users.manage', 'settings.manage'].includes(code)),
  SALES: [
    'dashboard.view',
    'items.view',
    'customers.manage',
    'sales.create',
    'sales.discount',
    'sales_returns.create',
    'reports.view',
  ],
  STORE: [
    'dashboard.view',
    'items.view',
    'inventory.view',
    'stock.adjust.request',
    'suppliers.manage',
    'purchase_requests.create',
    'purchase_orders.create',
    'grns.create',
    'purchase_returns.manage',
  ],
});

const INITIAL_USERS = Object.freeze([
  {
    username: 'superadmin',
    password: 'super@123',
    fullName: 'System Owner',
    roleCode: 'SUPER_ADMIN',
    canEditPrices: 1,
  },
  {
    username: 'admin',
    password: 'admin@123',
    fullName: 'Shop Manager',
    roleCode: 'ADMIN',
    canEditPrices: 1,
  },
  {
    username: 'admin2',
    password: 'admin2@123',
    fullName: 'Second Approver',
    roleCode: 'ADMIN',
    canEditPrices: 0,
  },
  {
    username: 'sales',
    password: 'sales@123',
    fullName: 'Cashier',
    roleCode: 'SALES',
    canEditPrices: 0,
  },
  {
    username: 'store',
    password: 'store@123',
    fullName: 'Store Keeper',
    roleCode: 'STORE',
    canEditPrices: 0,
  },
]);

const INITIAL_SETTINGS = Object.freeze({
  business_name: 'NANDANA STORES',
  business_address: 'No. 128, Main Street, Negombo, Sri Lanka',
  business_phone: '+94 31 223 4567',
  business_whatsapp: '+94 31 223 4567',
  currency: 'LKR',
  timezone: 'Asia/Colombo',
  discount_limit_pct: '10',
  low_stock_default_threshold: '10',
  tax_enabled: '0',
  tax_rate: '0',
  receipt_footer: 'Thank you, come again!',
  allow_negative_stock: '0',
  session_hours: '12',
});

function nowColombo(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );

  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function todayColombo() {
  return nowColombo().slice(0, 10);
}

function seedBaseData() {
  const insertRole = db.prepare('INSERT OR IGNORE INTO roles (code, name) VALUES (?, ?)');
  const insertPermission = db.prepare(
    'INSERT OR IGNORE INTO permissions (code, description) VALUES (?, ?)',
  );
  const insertRolePermission = db.prepare(`
    INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM roles r, permissions p
    WHERE r.code = ? AND p.code = ?
  `);
  const findUser = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE');
  const insertUser = db.prepare(`
    INSERT INTO users
      (username, password_hash, full_name, role_id, can_edit_prices, active, created_at)
    VALUES
      (@username, @passwordHash, @fullName,
       (SELECT id FROM roles WHERE code = @roleCode), @canEditPrices, 1, @createdAt)
  `);
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO system_settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);

  db.transaction(() => {
    for (const role of ROLE_DEFINITIONS) insertRole.run(...role);
    for (const permission of PERMISSION_DEFINITIONS) insertPermission.run(...permission);

    for (const [roleCode, permissionCodes] of Object.entries(ROLE_PERMISSION_CODES)) {
      for (const permissionCode of permissionCodes) {
        insertRolePermission.run(roleCode, permissionCode);
      }
    }

    for (const user of INITIAL_USERS) {
      if (!findUser.get(user.username)) {
        insertUser.run({
          ...user,
          passwordHash: hashPassword(user.password),
          createdAt: nowColombo(),
        });
      }
    }

    const timestamp = nowColombo();
    for (const [key, value] of Object.entries(INITIAL_SETTINGS)) {
      insertSetting.run(key, value, timestamp);
    }
  })();
}

seedBaseData();

const DOCUMENT_PREFIXES = Object.freeze({
  INV: 'INV',
  PO: 'PO',
  GRN: 'GRN',
  PR: 'PR',
  SR: 'SR',
  PRTN: 'PRTN',
  EXP: 'EXP',
  PAY: 'PAY',
  RCPT: 'RCPT',
  REF: 'REF',
  ADJ: 'ADJ',
});

/**
 * Allocate a gap-free document number inside the caller's transaction.
 * If the caller's transaction rolls back, this sequence change also rolls back.
 */
function nextDocumentNumber(docType) {
  const normalizedType = String(docType || '').trim().toUpperCase();
  const prefix = DOCUMENT_PREFIXES[normalizedType];
  if (!prefix) {
    throw new Error(`Unsupported document type: ${docType}`);
  }

  const year = Number(nowColombo().slice(0, 4));
  const row = db.prepare(`
    INSERT INTO document_sequences (doc_type, year, last_no)
    VALUES (?, ?, 1)
    ON CONFLICT (doc_type, year)
    DO UPDATE SET last_no = last_no + 1
    RETURNING last_no
  `).get(normalizedType, year);

  return `${prefix}-${year}-${String(row.last_no).padStart(6, '0')}`;
}

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function jsonValue(value) {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function audit({
  user = null,
  action,
  module,
  recordRef = null,
  previousValue = null,
  newValue = null,
  reason = null,
  ip = null,
}) {
  if (!action || !module) {
    throw new TypeError('audit() requires action and module.');
  }

  return db.prepare(`
    INSERT INTO audit_logs
      (datetime, user_id, username, user_role, action, module, record_ref,
       prev_value, new_value, reason, ip)
    VALUES
      (@datetime, @userId, @username, @userRole, @action, @module, @recordRef,
       @previousValue, @newValue, @reason, @ip)
  `).run({
    datetime: nowColombo(),
    userId: user?.id ?? null,
    username: user?.username ?? null,
    userRole: user?.role_code ?? null,
    action,
    module,
    recordRef,
    previousValue: jsonValue(previousValue),
    newValue: jsonValue(newValue),
    reason,
    ip,
  });
}

function normalizeQuantity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError('Quantity must be a finite number.');
  return Math.round(number * 1000) / 1000;
}

/**
 * The one allowed stock-writing function (BR-01).
 * Call it from a surrounding document transaction so the item update and the
 * business document either commit together or roll back together.
 */
function applyStock({ itemId, qtyChange, type, reference, userId, reason = null }) {
  const change = normalizeQuantity(qtyChange);
  if (change === 0) throw new TypeError('Stock change cannot be zero.');
  if (!type || !reference || !userId) {
    throw new TypeError('applyStock() requires type, reference and userId.');
  }

  const item = db.prepare(`
    SELECT id, sku, name, current_stock
    FROM items
    WHERE id = ? AND deleted_at IS NULL
  `).get(itemId);

  if (!item) {
    const error = new Error('Item not found.');
    error.code = 'ITEM_NOT_FOUND';
    throw error;
  }

  const previousStock = normalizeQuantity(item.current_stock);
  const newStock = normalizeQuantity(previousStock + change);
  const allowNegative = getSetting('allow_negative_stock', '0') === '1';

  if (!allowNegative && newStock < 0) {
    const error = new Error(`Insufficient stock for ${item.name}.`);
    error.code = 'NEGATIVE_STOCK_BLOCKED';
    throw error;
  }

  db.prepare('UPDATE items SET current_stock = ?, modified_at = ? WHERE id = ?')
    .run(newStock, nowColombo(), item.id);

  db.prepare(`
    INSERT INTO stock_movements
      (item_id, datetime, type, qty_change, prev_stock, new_stock, reference, user_id, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    item.id,
    nowColombo(),
    type,
    change,
    previousStock,
    newStock,
    reference,
    userId,
    reason,
  );

  return { itemId: item.id, previousStock, newStock, qtyChange: change };
}

function databaseStatus() {
  const tableCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
  `).get().count;

  return {
    path: dbPath,
    journalMode: db.pragma('journal_mode', { simple: true }),
    foreignKeys: db.pragma('foreign_keys', { simple: true }) === 1,
    userVersion: db.pragma('user_version', { simple: true }),
    tableCount,
  };
}

module.exports = {
  db,
  dbPath,
  nowColombo,
  todayColombo,
  nextDocumentNumber,
  getSetting,
  audit,
  applyStock,
  databaseStatus,
  seedBaseData,
  closeDatabase: () => db.close(),
};
