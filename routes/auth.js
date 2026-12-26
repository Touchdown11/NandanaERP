'use strict';

const express = require('express');
const { db, audit, nowColombo } = require('../db');
const { hashPassword, verifyPassword } = require('../lib/password');
const { httpError } = require('../lib/http-error');
const {
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  serializeUser,
  clientIp,
} = require('../middleware/auth');

const router = express.Router();

// Used when a username does not exist so invalid usernames and invalid
// passwords still perform one scrypt check and have similar response timing.
const DUMMY_PASSWORD_HASH = hashPassword('not-a-real-password');
const MAX_LOGIN_FAILURES = 5;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const loginFailures = new Map();

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function failureKey(request, username) {
  return `${clientIp(request) || 'unknown'}|${username}`;
}

function activeFailureRecord(key) {
  const record = loginFailures.get(key);
  if (!record) return null;
  if (Date.now() - record.firstFailureAt >= LOCK_WINDOW_MS) {
    loginFailures.delete(key);
    return null;
  }
  return record;
}

function throwIfRateLimited(key) {
  const record = activeFailureRecord(key);
  if (record && record.count >= MAX_LOGIN_FAILURES) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((LOCK_WINDOW_MS - (Date.now() - record.firstFailureAt)) / 1000),
    );
    throw httpError(
      429,
      'LOGIN_RATE_LIMITED',
      `Too many failed sign-in attempts. Try again in ${retryAfterSeconds} seconds.`,
      { retryAfterSeconds },
    );
  }
}

function recordFailure(key) {
  const current = activeFailureRecord(key);
  loginFailures.set(key, current
    ? { ...current, count: current.count + 1 }
    : { count: 1, firstFailureAt: Date.now() });
}

function findLoginUser(username) {
  return db.prepare(`
    SELECT
      u.id,
      u.username,
      u.password_hash,
      u.full_name,
      u.phone,
      u.can_edit_prices,
      u.active,
      u.deleted_at,
      r.code AS role_code,
      r.name AS role_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    WHERE u.username = ? COLLATE NOCASE
  `).get(username);
}

router.post('/login', (request, response, next) => {
  try {
    const username = normalizeUsername(request.body?.username);
    const password = typeof request.body?.password === 'string'
      ? request.body.password
      : '';

    if (!username || !password || username.length > 64 || password.length > 256) {
      throw httpError(
        400,
        'LOGIN_FIELDS_REQUIRED',
        'Enter both username and password.',
      );
    }

    const key = failureKey(request, username);
    throwIfRateLimited(key);

    const userRow = findLoginUser(username);
    const passwordMatches = verifyPassword(
      password,
      userRow?.password_hash || DUMMY_PASSWORD_HASH,
    );
    const accountAvailable = userRow
      && userRow.active === 1
      && userRow.deleted_at === null;

    if (!passwordMatches || !accountAvailable) {
      recordFailure(key);
      audit({
        user: userRow
          ? { id: userRow.id, username: userRow.username, role_code: userRow.role_code }
          : { username, role_code: null },
        action: 'LOGIN_FAILED',
        module: 'AUTH',
        recordRef: username,
        reason: 'Invalid credentials or unavailable account',
        ip: clientIp(request),
      });
      throw httpError(
        401,
        'INVALID_CREDENTIALS',
        'The username or password is incorrect.',
      );
    }

    loginFailures.delete(key);

    const result = db.transaction(() => {
      const session = createSession({
        userId: userRow.id,
        ip: clientIp(request),
      });
      db.prepare('UPDATE users SET last_login = ? WHERE id = ?')
        .run(nowColombo(), userRow.id);
      audit({
        user: { id: userRow.id, username: userRow.username, role_code: userRow.role_code },
        action: 'LOGIN_SUCCESS',
        module: 'AUTH',
        recordRef: userRow.username,
        ip: clientIp(request),
      });
      return session;
    })();

    setSessionCookie(response, result.rawToken, result.maxAgeSeconds);
    response.json({
      ok: true,
      user: serializeUser(userRow),
      session: { expiresAt: result.expiresAt },
    });
  } catch (error) {
    if (error.status === 429 && error.details?.retryAfterSeconds) {
      response.set('Retry-After', String(error.details.retryAfterSeconds));
    }
    next(error);
  }
});

router.post('/logout', requireAuth, (request, response, next) => {
  try {
    db.transaction(() => {
      deleteSession(request.session.tokenHash);
      audit({
        user: {
          id: request.user.id,
          username: request.user.username,
          role_code: request.user.role.code,
        },
        action: 'LOGOUT',
        module: 'AUTH',
        recordRef: request.user.username,
        ip: clientIp(request),
      });
    })();

    clearSessionCookie(response);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get('/me', requireAuth, (request, response) => {
  response.json({
    ok: true,
    user: request.user,
    session: {
      createdAt: request.session.createdAt,
      expiresAt: request.session.expiresAt,
    },
  });
});

const BOOTSTRAP_SETTING_KEYS = Object.freeze([
  'business_name',
  'business_address',
  'business_phone',
  'business_whatsapp',
  'currency',
  'timezone',
  'discount_limit_pct',
  'tax_enabled',
  'tax_rate',
  'receipt_footer',
]);

router.get('/bootstrap', requireAuth, (request, response) => {
  const placeholders = BOOTSTRAP_SETTING_KEYS.map(() => '?').join(', ');
  const settings = Object.fromEntries(
    db.prepare(`
      SELECT key, value
      FROM system_settings
      WHERE key IN (${placeholders})
    `).all(...BOOTSTRAP_SETTING_KEYS).map((row) => [row.key, row.value]),
  );

  const categories = db.prepare(`
    SELECT id, name, parent_id AS parentId
    FROM categories
    WHERE deleted_at IS NULL
    ORDER BY name
  `).all();

  const unreadNotifications = db.prepare(`
    SELECT COUNT(*) AS count
    FROM notifications
    WHERE read = 0
  `).get().count;

  response.json({
    ok: true,
    user: request.user,
    settings,
    lookups: {
      categories,
      units: ['pcs', 'pack', 'bottle', 'tin', 'box', 'kg', 'g', 'l', 'ml'],
    },
    unreadNotifications,
  });
});

module.exports = {
  authRouter: router,
  _loginFailures: loginFailures,
};
