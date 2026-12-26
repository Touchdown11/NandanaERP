# Step 02 patch manifest

Use this manifest only when applying the Step 02 changed-files bundle over a working Step 01 project.

## Add these files

```text
lib/http-error.js
middleware/auth.js
routes/auth.js
scripts/check-step02.js
test/auth.test.js
```

## Replace these files

```text
README.md
db.js
package.json
package-lock.json
server.js
public/app.js
public/index.html
public/styles.css
```

## Keep these files unchanged

```text
.gitignore
database/schema.sql
lib/password.js
scripts/check-step01.js
test/step01.test.js
```

## Database

No schema migration is required. Keep your existing `data/nandana.db` and make a backup before applying the patch.

## After copying

```bash
npm install
npm run check
npm test
npm start
```

Expected result: 16/16 Step 02 checks and 14/14 automated tests pass.
