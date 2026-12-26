# NANDANA STORES ERP — Step 02

## Authentication, database sessions and role-based access control

Step 02 builds directly on Step 01. It implements the security foundation required by the design document before any business-data API is exposed.

Implemented in this step:

- `POST /api/login`
- `POST /api/logout`
- `GET /api/me`
- `GET /api/bootstrap`
- Server-side sessions in the existing SQLite `sessions` table
- Random 256-bit session credentials in an HttpOnly cookie
- Only a SHA-256 session digest stored in the database
- scrypt password verification
- Four roles and 26 database-driven permissions
- Reusable authentication and permission middleware
- Additional price-rights guard for authorized ADMIN accounts
- Separation-of-duties utility for later approval workflows
- Login failure throttling: five failures per username/IP in 15 minutes
- Audit events for successful login, failed login and logout
- Secure response headers and API no-cache policy
- A responsive login screen and signed-in permission viewer
- Automated endpoint and middleware tests

---

## 1. Current source tree

```text
nandana-erp-step-02/
├── database/
│   └── schema.sql
├── lib/
│   ├── http-error.js       # Safe operational API errors
│   └── password.js         # scrypt hash and verify functions
├── middleware/
│   └── auth.js             # Session, RBAC, price and approval guards
├── public/
│   ├── index.html          # Login and signed-in access screen
│   ├── styles.css
│   └── app.js              # Login/session/bootstrap/logout client
├── routes/
│   └── auth.js             # Four Step 02 API endpoints
├── scripts/
│   ├── check-step01.js
│   └── check-step02.js
├── test/
│   ├── auth.test.js
│   └── step01.test.js
├── db.js
├── server.js
├── package.json
├── package-lock.json
├── PATCH_MANIFEST.md
└── README.md
```

---

## 2. Install and run

Requirements: Node.js 20 or later.

```bash
npm install
npm run check
npm test
npm start
```

Open:

```text
http://localhost:3000
```

Use one of the Appendix A accounts:

| Username | Password | Role | Expected permissions |
|---|---|---|---:|
| `superadmin` | `super@123` | SUPER ADMIN | 26 |
| `admin` | `admin@123` | ADMIN, price-authorized | 24 |
| `admin2` | `admin2@123` | ADMIN, no price authorization | 24 |
| `sales` | `sales@123` | SALES USER | 7 |
| `store` | `store@123` | STORE / PROCUREMENT | 9 |

The signed-in screen displays the permissions returned by the server. Try different accounts to see the role matrix change.

---

## 3. Authentication request flow

### Login

The browser sends:

```http
POST /api/login
Content-Type: application/json

{
  "username": "admin",
  "password": "admin@123"
}
```

The route then:

1. Validates the two fields.
2. Checks the in-memory failure limit for that IP/username pair.
3. Loads the user and role from SQLite.
4. Runs an scrypt password check.
5. Confirms the user is active and not soft-deleted.
6. Generates a cryptographically random 256-bit session credential.
7. Stores only its SHA-256 digest in `sessions.token`.
8. Sends the raw credential in an HttpOnly, SameSite=Lax cookie.
9. Updates `users.last_login`.
10. Appends `LOGIN_SUCCESS` to the immutable audit log.

Unknown usernames also perform an scrypt calculation using a dummy hash. This makes username-not-found and wrong-password responses more similar in timing.

### Authenticated request

`requireAuth` performs this flow:

```text
Cookie header
   ↓
Read nandana_session
   ↓
SHA-256 hash raw token
   ↓
Find unexpired sessions.token row
   ↓
Join active user + role
   ↓
Load role permissions
   ↓
Set request.user and request.session
```

The raw cookie value is never stored in SQLite, and JavaScript cannot read it because the cookie is HttpOnly.

### Logout

`POST /api/logout` deletes the matching session row, expires the browser cookie and appends `LOGOUT` to the audit log.

---

## 4. API reference for this step

### `POST /api/login`

Public. Creates a session.

Success: `200 OK`

```json
{
  "ok": true,
  "user": {
    "id": 2,
    "username": "admin",
    "fullName": "Shop Manager",
    "role": { "code": "ADMIN", "name": "Admin" },
    "canEditPrices": true,
    "permissions": ["audit.view", "customers.manage"]
  },
  "session": { "expiresAt": "2026-12-27 18:00:00" }
}
```

Possible errors:

- `400 LOGIN_FIELDS_REQUIRED`
- `401 INVALID_CREDENTIALS`
- `429 LOGIN_RATE_LIMITED`

### `GET /api/me`

Requires a valid session. Returns safe user data and session dates. It never returns `password_hash` or the session token.

### `GET /api/bootstrap`

Requires a valid session. Returns:

- current user and permissions
- browser-safe business settings
- category/unit lookups
- unread notification count

Sensitive settings such as `session_hours` are intentionally not returned.

### `POST /api/logout`

Requires a valid session. Returns `204 No Content` after removing the server session.

---

## 5. How later routes use the middleware

### Any signed-in user

```js
const { requireAuth } = require('./middleware/auth');

router.get('/dashboard', requireAuth, dashboardHandler);
```

### Specific permission

```js
const { requireAuth, requirePermission } = require('./middleware/auth');

router.post(
  '/items',
  requireAuth,
  requirePermission('items.manage'),
  createItemHandler,
);
```

Authentication and authorization are separate checks:

- `requireAuth` establishes who the request belongs to.
- `requirePermission('items.manage')` establishes whether that identity may perform the action.

### Price changes

```js
const { requireAuth, requirePriceRights } = require('./middleware/auth');

router.put(
  '/items/:id/price',
  requireAuth,
  requirePriceRights,
  updatePriceHandler,
);
```

`requirePriceRights` accepts:

- `SUPER_ADMIN`; or
- an `ADMIN` with both `items.prices` and `can_edit_prices = 1`.

Therefore `admin` passes and `admin2` is refused, even though both have the same ADMIN role.

### Separation of duties

Later approval routes will call:

```js
assertSeparationOfDuties(document.created_by, request.user.id);
```

If the IDs match, it throws HTTP 403 with `SEPARATION_OF_DUTIES`. This will protect PR, PO, GRN, return and stock-adjustment approvals.

---

## 6. Security decisions

### Cookie options

The session cookie uses:

- `HttpOnly` — browser JavaScript cannot read it
- `SameSite=Lax` — reduces cross-site request risk
- `Path=/` — available to all API routes
- fixed expiration based on `session_hours`, default 12 hours

For the normal shop LAN, leave `COOKIE_SECURE` unset because the documented deployment uses local HTTP. If the system is later placed behind correctly configured HTTPS, start it with:

```bash
COOKIE_SECURE=1 npm start
```

Do not enable this on plain HTTP; a browser will not return a Secure cookie over HTTP.

### Response headers

`server.js` sends:

- Content Security Policy
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cache-Control: no-store` for API responses

### Login failure limit

Five failed attempts for the same IP/username pair block further attempts for 15 minutes. This limit is intentionally in memory:

- it needs no additional database table;
- it resets if the Node process restarts;
- it is suitable for the small offline LAN deployment.

A future internet-facing deployment should use persistent/distributed rate limiting and HTTPS.

---

## 7. Test coverage

Run:

```bash
npm run check
npm test
```

Step 02 tests verify:

- unauthenticated requests receive HTTP 401;
- invalid credentials are refused and audited;
- valid login creates HttpOnly/SameSite cookie attributes;
- only a token digest is stored in SQLite;
- password hashes and passwords are never returned;
- `/api/me` restores the user;
- `/api/bootstrap` returns only safe settings;
- SALES cannot use `users.manage`;
- price-authorized ADMIN passes the price guard;
- restricted ADMIN fails the price guard;
- repeated failures produce HTTP 429;
- logout deletes the session and writes an audit event;
- all Step 01 schema, stock, document-number and audit tests still pass.

---

## 8. Step 02 acceptance checklist

- [ ] Keep a backup of your Step 01 `data/nandana.db`.
- [ ] Add/replace the files listed in section 1.
- [ ] `npm install` completes.
- [ ] `npm run check` reports all checks passed.
- [ ] `npm test` reports all tests passed.
- [ ] Opening the app displays the sign-in screen.
- [ ] `superadmin` signs in and displays 26 permissions.
- [ ] `sales` signs in and displays only 7 permissions.
- [ ] Refreshing the browser preserves the session.
- [ ] Signing out returns to the login screen.
- [ ] `/api/me` returns HTTP 401 after logout.

Do not proceed if any automated test fails. Save the full terminal output so the exact error can be diagnosed.

---

## 9. Next development step

**Step 03 — Application shell and master data**

Planned modules:

- authenticated navigation shell
- categories
- suppliers
- bulk/credit customers
- items and item search
- role-filtered navigation
- reusable validation and list controls

Restricted price changes and inventory movement logic will remain separate and be completed in Step 04.
