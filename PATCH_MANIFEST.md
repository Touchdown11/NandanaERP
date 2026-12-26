# Step 03 patch manifest

Apply this changed-files bundle over a working Step 02 project.

## Add

```text
lib/validation.js
routes/items.js
routes/parties.js
public/api.js
public/items.js
public/parties.js
scripts/check-step03.js
test/masters.test.js
```

## Replace

```text
middleware/auth.js
public/app.js
public/index.html
public/styles.css
server.js
package.json
package-lock.json
README.md
PATCH_MANIFEST.md
```

## Keep unchanged

```text
.gitignore
database/schema.sql
db.js
lib/http-error.js
lib/password.js
routes/auth.js
scripts/check-step01.js
scripts/check-step02.js
test/step01.test.js
test/auth.test.js
```

## Database

No migration is required. Back up and keep your existing `data/nandana.db`.

## Verify

```bash
npm install
npm run check
npm test
npm start
```

Expected: 24/24 checks and 22/22 tests pass.
