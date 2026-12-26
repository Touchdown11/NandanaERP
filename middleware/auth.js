'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { db, getSetting, nowColombo } = require('../db');
const { httpError } = require('../lib/http-error');

const SESSION_COOKIE = 'nandana_session';
const DEFAULT_SESSION_HOURS = 12;

function parseCookies(cookieHeader = '') {
  const cookies = {};

  for (const part of cookieHeader.split(';')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex < 0) continue;

    const name = part.slice(0, separatorIndex).trim();
    const value = part.slice(separatorIndex + 1).trim();
    if (!name) continue;

    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // Ignore malformed cookies instead of failing the whole request.
    }
  }

  return cookies;
}

function hashSessionToken(rawToken) {
  return createHash('sha256').update(rawToken).digest('hex');
}

function sessionHours() {
  const configured = Number(getSetting('session_hours', String(DEFAULT_SESSION_HOURS)));
  return Number.isFinite(configured) && configured >= 1 && configured <= 168
    ? configured
    : DEFAULT_SESSION_HOURS;
}

function cookieOptions(maxAge = undefined) {
  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === '1',
    path: '/',
  };
  if (maxAge !== undefined) options.maxAge = maxAge;
  return options;
}

function setSessionCookie(response, rawToken, maxAgeSeconds) {
  response.cookie(
    SESSION_COOKIE,
    rawToken,
    cookieOptions(maxAgeSeconds * 1000),
  );
}

function clearSessionCookie(response) {
  response.clearCookie(SESSION_COOKIE, cookieOptions());
}

function getRawSessionToken(request) {
  return parseCookies(request.headers.cookie)[SESSION_COOKIE] || null;
}

function getPermissionsForUser(userId) {
  return db.prepare(`
    SELECT p.code
    FROM users u
    JOIN role_permissions rp ON rp.role_id = u.role_id
    JOIN permissions p ON p.id = rp.permission_id
    WHERE u.id = ?
    ORDER BY p.code
  `).all(userId).map((row) => row.code);
}

function serializeUser(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    phone: row.phone,
    role: {
      code: row.role_code,
      name: row.role_name,
    },
    canEditPrices: row.can_edit_prices === 1,
    permissions: getPermissionsForUser(row.id),
  };
}

function loadSession(rawToken) {
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const row = db.prepare(`
    SELECT
      s.token AS session_token,
      s.created_at AS session_created_at,
      s.expires_at AS session_expires_at,
      u.id,
      u.username,
      u.full_name,
      u.phone,
      u.can_edit_prices,
      r.code AS role_code,
      r.name AS role_name
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE s.token = ?
      AND s.expires_at > ?
      AND u.active = 1
      AND u.deleted_at IS NULL
  `).get(tokenHash, nowColombo());

  if (!row) return null;

  return {
    tokenHash,
    createdAt: row.session_created_at,
    expiresAt: row.session_expires_at,
    user: serializeUser(row),
  };
}

/**
 * Store only a SHA-256 digest in SQLite. The random raw token exists only in
 * the browser's HttpOnly cookie, so a copied database does not contain usable
 * live session credentials.
 */
function createSession({ userId, ip = null }) {
  const hours = sessionHours();
  const maxAgeSeconds = Math.round(hours * 60 * 60);
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const createdAt = nowColombo();
  const expiresAt = nowColombo(new Date(Date.now() + maxAgeSeconds * 1000));

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(createdAt);
  db.prepare(`
    INSERT INTO sessions (token, user_id, created_at, expires_at, ip)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, createdAt, expiresAt, ip);

  return { rawToken, tokenHash, createdAt, expiresAt, maxAgeSeconds };
}

function deleteSession(tokenHash) {
  if (!tokenHash) return 0;
  return db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash).changes;
}

function requireAuth(request, _response, next) {
  try {
    const rawToken = getRawSessionToken(request);
    const session = loadSession(rawToken);

    if (!session) {
      throw httpError(
        401,
        'AUTH_REQUIRED',
        'Please sign in to continue.',
      );
    }

    request.user = session.user;
    request.session = {
      tokenHash: session.tokenHash,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    };
    next();
  } catch (error) {
    next(error);
  }
}

function requirePermission(permissionCode) {
  return function permissionMiddleware(request, _response, next) {
    if (!request.user) {
      return next(httpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.'));
    }

    if (!request.user.permissions.includes(permissionCode)) {
      return next(httpError(
        403,
        'PERMISSION_DENIED',
        'Your account does not have permission to perform this action.',
      ));
    }

    return next();
  };
}

function requireAnyPermission(...permissionCodes) {
  return function anyPermissionMiddleware(request, _response, next) {
    if (!request.user) {
      return next(httpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.'));
    }

    const allowed = permissionCodes.some((code) => request.user.permissions.includes(code));
    if (!allowed) {
      return next(httpError(
        403,
        'PERMISSION_DENIED',
        'Your account does not have permission to perform this action.',
      ));
    }

    return next();
  };
}

function hasPriceRights(user) {
  if (!user) return false;
  const isSuperAdmin = user.role.code === 'SUPER_ADMIN';
  const isAuthorizedAdmin = user.role.code === 'ADMIN'
    && user.canEditPrices
    && user.permissions.includes('items.prices');
  return isSuperAdmin || isAuthorizedAdmin;
}

/** Additional account-level guard required by BR-05. */
function requirePriceRights(request, _response, next) {
  if (!request.user) {
    return next(httpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.'));
  }

  if (!hasPriceRights(request.user)) {
    return next(httpError(
      403,
      'PRICE_RIGHTS_REQUIRED',
      'Only the owner or a price-authorized administrator can change prices.',
    ));
  }

  return next();
}

/** Utility for PR/PO/GRN/return/adjustment approval routes in later steps. */
function assertSeparationOfDuties(creatorId, approverId) {
  if (Number(creatorId) === Number(approverId)) {
    throw httpError(
      403,
      'SEPARATION_OF_DUTIES',
      'You cannot approve a document that you created.',
    );
  }
}

function clientIp(request) {
  return request.ip || request.socket?.remoteAddress || null;
}

module.exports = {
  SESSION_COOKIE,
  parseCookies,
  hashSessionToken,
  setSessionCookie,
  clearSessionCookie,
  getRawSessionToken,
  getPermissionsForUser,
  serializeUser,
  loadSession,
  createSession,
  deleteSession,
  requireAuth,
  requirePermission,
  requireAnyPermission,
  hasPriceRights,
  requirePriceRights,
  assertSeparationOfDuties,
  clientIp,
};
