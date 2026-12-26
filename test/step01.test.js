'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'nandana-erp-test-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'step01.db');

const {
  db,
  databaseStatus,
  nextDocumentNumber,
  applyStock,
  closeDatabase,
} = require('../db');
const { verifyPassword } = require('../lib/password');

test('creates the complete schema with required SQLite configuration', () => {
  const status = databaseStatus();
  assert.equal(status.tableCount, 30);
  assert.equal(status.userVersion, 1);
  assert.equal(status.journalMode.toLowerCase(), 'wal');
  assert.equal(status.foreignKeys, true);
});

test('seeds roles, permissions and Appendix A learning accounts', () => {
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM roles').get().count, 4);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM permissions').get().count, 26);

  const user = db.prepare(`
    SELECT u.password_hash, u.can_edit_prices, r.code AS role_code
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.username = 'admin'
  `).get();

  assert.equal(user.role_code, 'ADMIN');
  assert.equal(user.can_edit_prices, 1);
  assert.equal(verifyPassword('admin@123', user.password_hash), true);
  assert.equal(verifyPassword('wrong-password', user.password_hash), false);
});

test('allocates document numbers in a rollback-safe transaction', () => {
  const allocateThenFail = db.transaction(() => {
    assert.match(nextDocumentNumber('INV'), /^INV-\d{4}-000001$/);
    throw new Error('roll back this transaction');
  });

  assert.throws(allocateThenFail, /roll back/);
  assert.match(nextDocumentNumber('INV'), /^INV-\d{4}-000001$/);
});

test('applyStock writes the cached quantity and movement ledger together', () => {
  const userId = db.prepare("SELECT id FROM users WHERE username = 'store'").get().id;
  const itemId = db.prepare(`
    INSERT INTO items (sku, name, unit, current_stock)
    VALUES ('TEST-001', 'Step 01 Test Item', 'pcs', 0)
  `).run().lastInsertRowid;

  const result = db.transaction(() => applyStock({
    itemId,
    qtyChange: 5.25,
    type: 'OPENING_STOCK',
    reference: 'TEST-STEP-01',
    userId,
    reason: 'Automated test',
  }))();

  assert.equal(result.previousStock, 0);
  assert.equal(result.newStock, 5.25);
  assert.equal(
    db.prepare('SELECT current_stock FROM items WHERE id = ?').get(itemId).current_stock,
    5.25,
  );
  assert.equal(
    db.prepare('SELECT COUNT(*) AS count FROM stock_movements WHERE item_id = ?').get(itemId).count,
    1,
  );
});

test('audit rows cannot be updated or deleted', () => {
  const auditId = db.prepare(`
    INSERT INTO audit_logs (action, module, record_ref)
    VALUES ('TEST_EVENT', 'TEST', 'STEP-01')
  `).run().lastInsertRowid;

  assert.throws(
    () => db.prepare('UPDATE audit_logs SET reason = ? WHERE id = ?').run('tamper', auditId),
    /Audit logs are immutable/,
  );
  assert.throws(
    () => db.prepare('DELETE FROM audit_logs WHERE id = ?').run(auditId),
    /Audit logs cannot be deleted/,
  );
});

test.after(() => {
  closeDatabase();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});
