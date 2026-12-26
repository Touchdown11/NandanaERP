'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const test = require('node:test');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'nandana-auth-test-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'auth.db');
process.env.COOKIE_SECURE = '0';

const { app } = require('../server');
const { db, closeDatabase } = require('../db');
const {
  hashSessionToken,
  requirePermission,
  requirePriceRights,
} = require('../middleware/auth');

let server;
let baseUrl;
let ownerCookie;
let ownerUser;

async function request(url, options = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

async function login(username, password) {
  return request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

function runMiddleware(middleware, requestObject) {
  return new Promise((resolve) => {
    middleware(requestObject, {}, (error) => resolve(error || null));
  });
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test('protected routes reject requests without a session', async () => {
  const { response, body } = await request('/api/me');
  assert.equal(response.status, 401);
  assert.equal(body.error, 'AUTH_REQUIRED');
});

test('login rejects incorrect credentials and audits the failure', async () => {
  const { response, body } = await login('superadmin', 'incorrect-password');
  assert.equal(response.status, 401);
  assert.equal(body.error, 'INVALID_CREDENTIALS');

  const event = db.prepare(`
    SELECT action, module, record_ref
    FROM audit_logs
    WHERE action = 'LOGIN_FAILED'
    ORDER BY id DESC LIMIT 1
  `).get();
  assert.deepEqual(event, {
    action: 'LOGIN_FAILED',
    module: 'AUTH',
    record_ref: 'superadmin',
  });
});

test('valid login creates a secure cookie and returns safe user data', async () => {
  const { response, body } = await login('superadmin', 'super@123');
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.user.role.code, 'SUPER_ADMIN');
  assert.equal(body.user.permissions.length, 26);
  assert.equal(JSON.stringify(body).includes('password_hash'), false);
  assert.equal(JSON.stringify(body).includes('super@123'), false);

  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /^nandana_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  ownerCookie = setCookie.split(';')[0];
  ownerUser = body.user;

  const rawToken = ownerCookie.slice(ownerCookie.indexOf('=') + 1);
  const stored = db.prepare('SELECT token FROM sessions WHERE user_id = ?').get(ownerUser.id);
  assert.equal(stored.token, hashSessionToken(rawToken));
  assert.notEqual(stored.token, rawToken);
});

test('/api/me restores the current user from the database session', async () => {
  const { response, body } = await request('/api/me', {
    headers: { Cookie: ownerCookie },
  });
  assert.equal(response.status, 200);
  assert.equal(body.user.username, 'superadmin');
  assert.equal(body.user.permissions.includes('users.manage'), true);
  assert.match(body.session.expiresAt, /^\d{4}-\d{2}-\d{2} /);
});

test('/api/bootstrap returns safe settings, lookups and session identity', async () => {
  const { response, body } = await request('/api/bootstrap', {
    headers: { Cookie: ownerCookie },
  });
  assert.equal(response.status, 200);
  assert.equal(body.settings.business_name, 'NANDANA STORES');
  assert.equal(body.settings.session_hours, undefined);
  assert.equal(body.user.username, 'superadmin');
  assert.ok(Array.isArray(body.lookups.units));
  assert.equal(typeof body.unreadNotifications, 'number');
});

test('permission middleware rejects a role without the required permission', async () => {
  const { body } = await login('sales', 'sales@123');
  const denied = await runMiddleware(
    requirePermission('users.manage'),
    { user: body.user },
  );
  const allowed = await runMiddleware(
    requirePermission('sales.create'),
    { user: body.user },
  );

  assert.equal(denied.status, 403);
  assert.equal(denied.code, 'PERMISSION_DENIED');
  assert.equal(allowed, null);
});

test('price guard accepts authorized admin but rejects restricted admin', async () => {
  const authorized = (await login('admin', 'admin@123')).body.user;
  const restricted = (await login('admin2', 'admin2@123')).body.user;

  const authorizedResult = await runMiddleware(requirePriceRights, { user: authorized });
  const restrictedResult = await runMiddleware(requirePriceRights, { user: restricted });

  assert.equal(authorizedResult, null);
  assert.equal(restrictedResult.status, 403);
  assert.equal(restrictedResult.code, 'PRICE_RIGHTS_REQUIRED');
});

test('five failures activate the in-memory login rate limit', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await login('rate-limit-test', 'wrong-password');
    assert.equal(result.response.status, 401);
  }
  const blocked = await login('rate-limit-test', 'wrong-password');
  assert.equal(blocked.response.status, 429);
  assert.equal(blocked.body.error, 'LOGIN_RATE_LIMITED');
  assert.ok(Number(blocked.response.headers.get('retry-after')) > 0);
});

test('logout deletes the server session and invalidates the cookie', async () => {
  const logout = await request('/api/logout', {
    method: 'POST',
    headers: { Cookie: ownerCookie },
  });
  assert.equal(logout.response.status, 204);
  assert.match(logout.response.headers.get('set-cookie'), /nandana_session=;/);

  const afterLogout = await request('/api/me', {
    headers: { Cookie: ownerCookie },
  });
  assert.equal(afterLogout.response.status, 401);

  const event = db.prepare(`
    SELECT action FROM audit_logs
    WHERE action = 'LOGOUT' AND user_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(ownerUser.id);
  assert.equal(event.action, 'LOGOUT');
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  closeDatabase();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});
