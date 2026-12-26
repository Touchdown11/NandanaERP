'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const test = require('node:test');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'nandana-masters-test-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'masters.db');
process.env.COOKIE_SECURE = '0';

const { app } = require('../server');
const { db, closeDatabase } = require('../db');

let server;
let baseUrl;
const cookies = {};
const ids = {};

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
  const result = await request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  assert.equal(result.response.status, 200);
  cookies[username] = result.response.headers.get('set-cookie').split(';')[0];
}

function as(username, method, url, body = undefined) {
  return request(url, {
    method,
    headers: { Cookie: cookies[username] },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  await login('admin', 'admin@123');
  await login('admin2', 'admin2@123');
  await login('sales', 'sales@123');
  await login('store', 'store@123');
});

test('category API creates parent and child records with permission checks', async () => {
  const parent = await as('admin', 'POST', '/api/categories', { name: 'Beverages' });
  assert.equal(parent.response.status, 201);
  ids.category = parent.body.category.id;

  const child = await as('admin', 'POST', '/api/categories', {
    name: 'Tea',
    parentId: ids.category,
  });
  assert.equal(child.response.status, 201);
  ids.subcategory = child.body.category.id;
  assert.equal(child.body.category.parentName, 'Beverages');

  const visibleToSales = await as('sales', 'GET', '/api/categories');
  assert.equal(visibleToSales.response.status, 200);
  assert.equal(visibleToSales.body.rows.length, 2);

  const forbidden = await as('sales', 'POST', '/api/categories', { name: 'Not allowed' });
  assert.equal(forbidden.response.status, 403);
  assert.equal(forbidden.body.error, 'PERMISSION_DENIED');
});

test('supplier API supports STORE creation, search and ADMIN update', async () => {
  const created = await as('store', 'POST', '/api/suppliers', {
    supplierCode: 'SUP-001',
    name: 'Negombo Grocery Distributors',
    contactPerson: 'Kamal',
    telephone: '0312220000',
    paymentTerms: '30 days',
    creditLimit: 5000000,
    openingBalance: 125000,
  });
  assert.equal(created.response.status, 201);
  ids.supplier = created.body.supplier.id;
  assert.equal(created.body.supplier.outstandingBalance, 125000);

  const searched = await as('store', 'GET', '/api/suppliers?search=Negombo');
  assert.equal(searched.response.status, 200);
  assert.equal(searched.body.page.total, 1);

  const updated = await as('admin', 'PUT', `/api/suppliers/${ids.supplier}`, {
    whatsapp: '+94770000000',
    paymentTerms: '14 days',
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.supplier.paymentTerms, '14 days');
  assert.equal(updated.body.supplier.name, 'Negombo Grocery Distributors');

  const forbidden = await as('sales', 'GET', '/api/suppliers');
  assert.equal(forbidden.response.status, 403);
});

test('customer API permits SALES users and blocks STORE users', async () => {
  const created = await as('sales', 'POST', '/api/customers', {
    customerCode: 'CUS-001',
    name: 'Negombo Cafe',
    telephone: '0771234567',
    creditLimit: 2500000,
    openingBalance: 50000,
    isBulk: true,
  });
  assert.equal(created.response.status, 201);
  ids.customer = created.body.customer.id;
  assert.equal(created.body.customer.outstandingBalance, 50000);

  const updated = await as('sales', 'PUT', `/api/customers/${ids.customer}`, {
    whatsapp: '+94771234567',
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.customer.whatsapp, '+94771234567');

  const forbidden = await as('store', 'GET', '/api/customers');
  assert.equal(forbidden.response.status, 403);
});

test('authorized ADMIN creates an item with server-calculated price', async () => {
  const created = await as('admin', 'POST', '/api/items', {
    sku: 'TEA-001',
    name: 'Ceylon Tea 100g',
    categoryId: ids.category,
    subCategoryId: ids.subcategory,
    supplierId: ids.supplier,
    brand: 'Nandana Choice',
    barcode: '479000000001',
    unit: 'pack',
    reorderLevel: 10,
    maxStockLevel: 100,
    costPrice: 10000,
    marginType: 'PERCENT',
    marginValue: 25,
    minSellingPrice: 11000,
    changeReason: 'Initial item setup',
  });

  assert.equal(created.response.status, 201);
  ids.item = created.body.item.id;
  assert.equal(created.body.item.sellingPrice, 12500);
  assert.equal(created.body.item.costPrice, 10000);
  assert.equal(created.body.item.currentStock, 0);

  const priceAudit = db.prepare(`
    SELECT action, reason FROM audit_logs
    WHERE action = 'PRICE_INITIALIZED' AND record_ref = 'TEA-001'
  `).get();
  assert.deepEqual(priceAudit, {
    action: 'PRICE_INITIALIZED',
    reason: 'Initial item setup',
  });
});

test('item lookup works while SALES responses hide cost and margin', async () => {
  const lookup = await as('sales', 'GET', '/api/items/lookup/479000000001');
  assert.equal(lookup.response.status, 200);
  assert.equal(lookup.body.item.sku, 'TEA-001');
  assert.equal(lookup.body.item.sellingPrice, 12500);
  assert.equal(lookup.body.item.costPrice, undefined);
  assert.equal(lookup.body.item.marginValue, undefined);
  assert.equal(lookup.body.item.minSellingPrice, undefined);

  const storeView = await as('store', 'GET', '/api/items?search=Ceylon');
  assert.equal(storeView.response.status, 200);
  assert.equal(storeView.body.rows[0].costPrice, 10000);
});

test('restricted ADMIN can edit non-price fields but cannot initialize prices', async () => {
  const updated = await as('admin2', 'PUT', `/api/items/${ids.item}`, {
    name: 'Ceylon Tea Premium 100g',
    reorderLevel: 12,
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.item.name, 'Ceylon Tea Premium 100g');
  assert.equal(updated.body.item.sellingPrice, 12500);

  const priceEdit = await as('admin2', 'PUT', `/api/items/${ids.item}`, {
    costPrice: 12000,
  });
  assert.equal(priceEdit.response.status, 400);
  assert.equal(priceEdit.body.error, 'PRICE_ENDPOINT_REQUIRED');

  const pricedCreation = await as('admin2', 'POST', '/api/items', {
    sku: 'NO-PRICE-RIGHT',
    name: 'Restricted Price Item',
    costPrice: 1000,
    marginType: 'PERCENT',
    marginValue: 10,
    changeReason: 'Should fail',
  });
  assert.equal(pricedCreation.response.status, 403);
  assert.equal(pricedCreation.body.error, 'PRICE_RIGHTS_REQUIRED');
});

test('item validation protects stock and unique identifiers', async () => {
  const stockEdit = await as('admin', 'POST', '/api/items', {
    sku: 'STOCK-BYPASS',
    name: 'Stock Bypass',
    currentStock: 100,
  });
  assert.equal(stockEdit.response.status, 400);
  assert.equal(stockEdit.body.error, 'STOCK_LEDGER_REQUIRED');

  const duplicate = await as('admin', 'POST', '/api/items', {
    sku: 'TEA-001',
    name: 'Duplicate Tea',
  });
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.body.error, 'DUPLICATE_OR_CONFLICT');
});

test('item deletion is a soft deactivation with an audit record', async () => {
  const removed = await as('admin', 'DELETE', `/api/items/${ids.item}`, {
    reason: 'Product discontinued',
  });
  assert.equal(removed.response.status, 204);

  const lookup = await as('admin', 'GET', '/api/items/lookup/TEA-001');
  assert.equal(lookup.response.status, 404);

  const databaseRow = db.prepare('SELECT active, deleted_at FROM items WHERE id = ?').get(ids.item);
  assert.equal(databaseRow.active, 0);
  assert.ok(databaseRow.deleted_at);

  const event = db.prepare(`
    SELECT action, reason FROM audit_logs
    WHERE action = 'ITEM_DEACTIVATED' AND record_ref = 'TEA-001'
  `).get();
  assert.deepEqual(event, {
    action: 'ITEM_DEACTIVATED',
    reason: 'Product discontinued',
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  closeDatabase();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});
