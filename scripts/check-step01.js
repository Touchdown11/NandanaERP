'use strict';

const { db, databaseStatus } = require('../db');
const { verifyPassword } = require('../lib/password');

const checks = [];

function check(name, condition, details = '') {
  checks.push({ name, passed: Boolean(condition), details });
}

const status = databaseStatus();
check('SQLite uses WAL mode', status.journalMode.toLowerCase() === 'wal', status.journalMode);
check('Foreign keys are enabled', status.foreignKeys, String(status.foreignKeys));
check('Schema version is 1', status.userVersion === 1, String(status.userVersion));
check('All 30 application tables exist', status.tableCount === 30, String(status.tableCount));

const roleCount = db.prepare('SELECT COUNT(*) AS count FROM roles').get().count;
const permissionCount = db.prepare('SELECT COUNT(*) AS count FROM permissions').get().count;
const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
const settingCount = db.prepare('SELECT COUNT(*) AS count FROM system_settings').get().count;
check('Four roles are seeded', roleCount === 4, String(roleCount));
check('Twenty-six permissions are seeded', permissionCount === 26, String(permissionCount));
check('Five learning/demo accounts are seeded', userCount >= 5, String(userCount));
check('Base settings are seeded', settingCount >= 13, String(settingCount));

const superAdmin = db.prepare(`
  SELECT u.password_hash, r.code AS role_code
  FROM users u
  JOIN roles r ON r.id = u.role_id
  WHERE u.username = 'superadmin'
`).get();
check('Super admin role is correct', superAdmin?.role_code === 'SUPER_ADMIN', superAdmin?.role_code);
check(
  'scrypt password verification works',
  superAdmin && verifyPassword('super@123', superAdmin.password_hash),
);

const triggerNames = db.prepare(`
  SELECT name FROM sqlite_master
  WHERE type = 'trigger' AND name IN ('audit_no_update', 'audit_no_delete')
`).all().map((row) => row.name);
check('Both audit-protection triggers exist', triggerNames.length === 2, triggerNames.join(', '));

console.log('\nNANDANA STORES ERP — Step 01 checks\n');
for (const result of checks) {
  const symbol = result.passed ? 'PASS' : 'FAIL';
  const suffix = result.details ? ` (${result.details})` : '';
  console.log(`${symbol.padEnd(5)} ${result.name}${suffix}`);
}

const failed = checks.filter((result) => !result.passed);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.\n`);

if (failed.length > 0) process.exitCode = 1;
