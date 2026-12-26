'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { db, databaseStatus, nowColombo } = require('../db');
const { verifyPassword } = require('../lib/password');
const { calculateSellingPrice } = require('../routes/items');
const { createSession, loadSession, deleteSession } = require('../middleware/auth');

const checks = [];
function check(name, condition, details = '') {
  checks.push({ name, passed: Boolean(condition), details });
}

const status = databaseStatus();
check('SQLite uses WAL mode', status.journalMode.toLowerCase() === 'wal', status.journalMode);
check('Foreign keys are enabled', status.foreignKeys, String(status.foreignKeys));
check('All 30 application tables exist', status.tableCount === 30, String(status.tableCount));
check('Schema version is 1', status.userVersion === 1, String(status.userVersion));

const counts = Object.fromEntries(db.prepare(`
  SELECT r.code, COUNT(rp.permission_id) AS permission_count
  FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
  GROUP BY r.id
`).all().map((row) => [row.code, row.permission_count]));
check('SUPER ADMIN has 26 permissions', counts.SUPER_ADMIN === 26, String(counts.SUPER_ADMIN));
check('ADMIN has 24 permissions', counts.ADMIN === 24, String(counts.ADMIN));
check('SALES has 7 permissions', counts.SALES === 7, String(counts.SALES));
check('STORE has 9 permissions', counts.STORE === 9, String(counts.STORE));

const superAdmin = db.prepare(`
  SELECT u.id, u.password_hash FROM users u WHERE u.username = 'superadmin'
`).get();
check('Learning accounts are available', Boolean(superAdmin));
check('scrypt password verification works', verifyPassword('super@123', superAdmin.password_hash));

const session = createSession({ userId: superAdmin.id, ip: 'step03-check' });
check('Session token digest is stored', Boolean(db.prepare('SELECT 1 FROM sessions WHERE token = ?').get(session.tokenHash)));
check('Session restores 26 permissions', loadSession(session.rawToken)?.user.permissions.length === 26);
deleteSession(session.tokenHash);

check('Percentage selling price is calculated in cents', calculateSellingPrice(10000, 'PERCENT', 25) === 12500);
check('Fixed LKR margin converts to cents', calculateSellingPrice(10000, 'FIXED', 25) === 12500);
check(
  'Colombo helper accepts a supplied Date for expirations',
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(nowColombo(new Date())),
);

for (const relativePath of [
  'routes/items.js',
  'routes/parties.js',
  'lib/validation.js',
  'public/items.js',
  'public/parties.js',
  'public/api.js',
]) {
  check(`${relativePath} exists`, fs.existsSync(path.join(__dirname, '..', relativePath)));
}

const browserApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
check('Browser clock updates every second', browserApp.includes('setInterval(updateClock, 1000)'));
check('Browser clock re-syncs with the server', browserApp.includes('setInterval(synchronizeClock, 5 * 60 * 1000)'));
check('Clock is fixed to Asia/Colombo', browserApp.includes("timeZone: 'Asia/Colombo'"));

console.log('\nNANDANA STORES ERP — Step 03 checks\n');
for (const result of checks) {
  const symbol = result.passed ? 'PASS' : 'FAIL';
  const suffix = result.details ? ` (${result.details})` : '';
  console.log(`${symbol.padEnd(5)} ${result.name}${suffix}`);
}
const failed = checks.filter((result) => !result.passed);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.\n`);
if (failed.length > 0) process.exitCode = 1;
