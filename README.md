# NANDANA STORES ERP — Step 03

## Authenticated application shell and master data

Step 03 builds on the Step 02 session and permission layer. It adds the first working ERP data modules:

- responsive authenticated navigation shell
- automatically updating Asia/Colombo date and time
- category and sub-category creation
- item master, search and barcode/SKU lookup
- suppliers
- registered bulk/credit customers
- server-side validation, permissions and audit events
- mobile bottom navigation and desktop sidebar

The project remains framework-free in the browser. `app.js`, `items.js` and `parties.js` are native JavaScript modules loaded directly by the browser.

---

## 1. Install and run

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

Expected verification:

```text
24/24 Step 03 checks passed
22/22 automated tests passed
```

Use the Appendix A accounts:

| Account | Password | Useful Step 03 test |
|---|---|---|
| `superadmin` | `super@123` | Every navigation area; initial prices |
| `admin` | `admin@123` | All master data; initial prices |
| `admin2` | `admin2@123` | Item fields, but no price initialization |
| `sales` | `sales@123` | Item search and customers; item costs hidden |
| `store` | `store@123` | Item search and suppliers; customer area hidden |

---

## 2. Automatically updating time

The top bar now contains a live Sri Lankan clock.

The clock:

1. Calls `/api/health` when the page opens.
2. Calculates the difference between the browser clock and server clock.
3. Updates the displayed time every second.
4. Formats the result using `Asia/Colombo`.
5. Re-synchronizes with the server every five minutes.
6. Continues using the browser clock if a temporary synchronization request fails.

Relevant code in `public/app.js`:

```js
setInterval(updateClock, 1000);
setInterval(synchronizeClock, 5 * 60 * 1000);
```

This live display does not replace server timestamps. Database records continue to use `nowColombo()` on the server, so changing a terminal's displayed time cannot change audit or transaction times.

---

## 3. API endpoints added

### Categories

```text
GET  /api/categories
POST /api/categories
```

- All roles with `items.view` can read categories.
- `items.manage` is required to create a category.
- A category may reference a parent category.
- An item sub-category must belong to its selected parent category.

### Items

```text
GET    /api/items
POST   /api/items
GET    /api/items/:id
PUT    /api/items/:id
DELETE /api/items/:id
GET    /api/items/lookup/:code
```

List query parameters:

```text
search=tea
categoryId=3
active=1|0|all
limit=1..300
offset=0..
```

`lookup/:code` searches exact SKU, barcode or alternate barcode.

### Suppliers

```text
GET  /api/suppliers
POST /api/suppliers
GET  /api/suppliers/:id
PUT  /api/suppliers/:id
```

Requires `suppliers.manage`. The STORE role therefore sees suppliers, while SALES does not.

Outstanding balance is currently calculated as:

```text
opening balance + approved/active purchase orders − supplier payments
```

The later purchasing steps will populate those document/payment values.

### Customers

```text
GET  /api/customers
POST /api/customers
GET  /api/customers/:id
PUT  /api/customers/:id
```

Requires `customers.manage`. SALES can register and update bulk customers; STORE cannot access customer records.

Walk-in customers remain intentionally absent from this table.

---

## 4. Item security rules implemented

### Price initialization

An authorized account may supply the initial item price:

```json
{
  "sku": "TEA-001",
  "name": "Ceylon Tea 100g",
  "costPrice": 10000,
  "marginType": "PERCENT",
  "marginValue": 25,
  "minSellingPrice": 11000,
  "changeReason": "Initial item setup"
}
```

Amounts are integer cents. The API calculates:

```text
cost:          LKR 100.00
margin:        25%
selling price: LKR 125.00
```

The client never decides the stored selling price. The server recomputes it and writes `PRICE_INITIALIZED` to the audit log with the reason.

`SUPER_ADMIN` and the price-authorized `admin` account can initialize prices. `admin2` may create an unpriced item but cannot submit price fields.

### Existing price changes

`PUT /api/items/:id` accepts non-price fields only. If it receives cost, margin, selling price or minimum price, it returns:

```text
400 PRICE_ENDPOINT_REQUIRED
```

The complete audited price-change endpoint is intentionally reserved for Step 04.

### Stock protection

The item API never accepts `currentStock`. Attempts return:

```text
400 STOCK_LEDGER_REQUIRED
```

Opening stock and corrections must go through the stock ledger/adjustment workflow added in Step 04.

### Cost visibility

SALES responses omit:

- `costPrice`
- `marginType`
- `marginValue`
- `minSellingPrice`

Selling price remains visible. STORE, ADMIN and SUPER ADMIN can see purchasing costs.

### Soft deletion

`DELETE /api/items/:id` does not physically delete the item. It:

- sets `active = 0`;
- writes `deleted_at`;
- preserves the row for historical documents;
- appends `ITEM_DEACTIVATED` to the immutable audit log.

---

## 5. Browser source structure

```text
public/api.js
```

Contains the shared API request function, LKR conversion, money/quantity formatting and debounce helper.

```text
public/app.js
```

Controls session restoration, the live clock, permission-filtered navigation, overview counts, login and logout.

```text
public/items.js
```

Controls item/category forms, reference lookups, item search, rendering, initial price preview and item deactivation.

```text
public/parties.js
```

Controls supplier and bulk-customer lists, search, create and edit forms.

No bundler or build command is required. The browser loads these files as native ES modules.

---

## 6. Server validation

`lib/validation.js` provides reusable functions for:

- required and optional text
- positive record IDs
- non-negative numbers
- integer-cent money
- boolean flags
- allowed enum values
- maximum 300-row pagination
- SQLite constraint-to-HTTP-409 conversion

Browser validation improves usability, but the API repeats every important check. A user cannot bypass a rule by editing browser JavaScript or sending a manual HTTP request.

---

## 7. Audit actions added

Step 03 appends these events:

```text
CATEGORY_CREATED
ITEM_CREATED
PRICE_INITIALIZED
ITEM_UPDATED
ITEM_DEACTIVATED
SUPPLIER_CREATED
SUPPLIER_UPDATED
CUSTOMER_CREATED
CUSTOMER_UPDATED
```

Each includes the signed-in user, role, module, record reference and Sri Lanka timestamp. Price initialization additionally requires and stores a reason.

---

## 8. Step 03 acceptance checklist

- [ ] Back up `data/nandana.db`.
- [ ] Add and replace the files listed in section 1.
- [ ] Run `npm install`.
- [ ] `npm run check` reports 24/24.
- [ ] `npm test` reports 22/22.
- [ ] Sign in as `admin`.
- [ ] Confirm the top-bar clock changes every second.
- [ ] Create a parent category and sub-category.
- [ ] Create a supplier.
- [ ] Create an item with initial cost and margin.
- [ ] Confirm selling price is calculated automatically.
- [ ] Search the item by name, SKU and barcode.
- [ ] Create and edit a bulk customer.
- [ ] Sign in as `sales` and confirm suppliers are hidden and costs are absent.
- [ ] Sign in as `store` and confirm customers are hidden.
- [ ] Refresh the browser and confirm the session and selected data persist.

---
