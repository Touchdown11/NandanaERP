'use strict';

const { db, databaseStatus } = require('../db');
const { verifyPassword } = require('../lib/password');
const {
  createSession,
  loadSession,
  deleteSession,
  assertSeparationOfDuties,
} = require('../middleware/auth');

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
  FROM roles r
  LEFT JOIN role_permissions rp ON rp.role_id = r.id
  GROUP BY r.id
`).all().map((row) => [row.code, row.permission_count]));
check('SUPER ADMIN has all 26 permissions', counts.SUPER_ADMIN === 26, String(counts.SUPER_ADMIN));
check('ADMIN has 24 permissions', counts.ADMIN === 24, String(counts.ADMIN));
check('SALES has 7 permissions', counts.SALES === 7, String(counts.SALES));
check('STORE has 9 permissions', counts.STORE === 9, String(counts.STORE));

const users = db.prepare(`
  SELECT u.id, u.username, u.password_hash, u.can_edit_prices, r.code AS role_code
  FROM users u JOIN roles r ON r.id = u.role_id
`).all();
const superAdmin = users.find((user) => user.username === 'superadmin');
const authorizedAdmin = users.find((user) => user.username === 'admin');
const restrictedAdmin = users.find((user) => user.username === 'admin2');
check('Five learning accounts exist', users.length >= 5, String(users.length));
check('Passwords are scrypt hashes', users.every((user) => user.password_hash.startsWith('scrypt$')));
check('Super admin password verifies', verifyPassword('super@123', superAdmin.password_hash));
check('Wrong password is rejected', !verifyPassword('wrong-password', superAdmin.password_hash));
check('Admin price flags differ as designed', authorizedAdmin.can_edit_prices === 1 && restrictedAdmin.can_edit_prices === 0);

const session = createSession({ userId: superAdmin.id, ip: 'step02-check' });
const storedSession = db.prepare('SELECT token FROM sessions WHERE token = ?').get(session.tokenHash);
check('Database stores the session digest', Boolean(storedSession) && storedSession.token !== session.rawToken);
const loadedSession = loadSession(session.rawToken);
check('Raw cookie token loads its user and permissions', loadedSession?.user.permissions.length === 26);
deleteSession(session.tokenHash);

let separationError;
try {
  assertSeparationOfDuties(superAdmin.id, superAdmin.id);
} catch (error) {
  separationError = error;
}
check('Separation-of-duties guard rejects self-approval', separationError?.code === 'SEPARATION_OF_DUTIES');

console.log('\nNANDANA STORES ERP — Step 02 checks\n');
for (const result of checks) {
  const symbol = result.passed ? 'PASS' : 'FAIL';
  const suffix = result.details ? ` (${result.details})` : '';
  console.log(`${symbol.padEnd(5)} ${result.name}${suffix}`);
}

const failed = checks.filter((result) => !result.passed);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.\n`);
if (failed.length > 0) process.exitCode = 1;
