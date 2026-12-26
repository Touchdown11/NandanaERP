'use strict';

const express = require('express');
const { db, audit, nowColombo } = require('../db');
const { httpError } = require('../lib/http-error');
const {
  objectBody,
  text,
  id,
  money,
  booleanFlag,
  pagination,
  sqliteConflict,
} = require('../lib/validation');
const { requireAuth, requirePermission } = require('../middleware/auth');

const router = express.Router();

function owns(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function auditIdentity(user) {
  return { id: user.id, username: user.username, role_code: user.role.code };
}

function serializeSupplier(row) {
  return {
    id: row.id,
    supplierCode: row.supplier_code,
    name: row.name,
    contactPerson: row.contact_person,
    telephone: row.telephone,
    whatsapp: row.whatsapp,
    email: row.email,
    address: row.address,
    regNumber: row.reg_number,
    paymentTerms: row.payment_terms,
    creditLimit: row.credit_limit,
    openingBalance: row.opening_balance,
    outstandingBalance: row.outstanding_balance ?? row.opening_balance,
    notes: row.notes,
    active: row.active === 1,
    isDemo: row.is_demo === 1,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
  };
}

function supplierSelect() {
  return `
    SELECT
      s.*,
      s.opening_balance
        + COALESCE((
            SELECT SUM(po.grand_total)
            FROM purchase_orders po
            WHERE po.supplier_id = s.id
              AND po.status IN ('APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED')
          ), 0)
        - COALESCE((
            SELECT SUM(p.amount)
            FROM payments p
            WHERE p.party_type = 'SUPPLIER' AND p.party_id = s.id
          ), 0) AS outstanding_balance
    FROM suppliers s
  `;
}

function parseSupplier(body, existing = null) {
  const value = (key, parser, current) => owns(body, key) ? parser(body[key]) : current;
  return {
    supplierCode: value(
      'supplierCode',
      (v) => text(v, 'supplierCode', { required: true, max: 50 }),
      existing?.supplier_code,
    ),
    name: value('name', (v) => text(v, 'name', { required: true, max: 200 }), existing?.name),
    contactPerson: value('contactPerson', (v) => text(v, 'contactPerson', { max: 150 }), existing?.contact_person ?? null),
    telephone: value('telephone', (v) => text(v, 'telephone', { max: 50 }), existing?.telephone ?? null),
    whatsapp: value('whatsapp', (v) => text(v, 'whatsapp', { max: 50 }), existing?.whatsapp ?? null),
    email: value('email', (v) => text(v, 'email', { max: 200 }), existing?.email ?? null),
    address: value('address', (v) => text(v, 'address', { max: 500 }), existing?.address ?? null),
    regNumber: value('regNumber', (v) => text(v, 'regNumber', { max: 100 }), existing?.reg_number ?? null),
    paymentTerms: value('paymentTerms', (v) => text(v, 'paymentTerms', { max: 200 }), existing?.payment_terms ?? null),
    creditLimit: value('creditLimit', (v) => money(v, 'creditLimit', { defaultValue: 0 }), existing?.credit_limit ?? 0),
    openingBalance: value('openingBalance', (v) => money(v, 'openingBalance', { defaultValue: 0 }), existing?.opening_balance ?? 0),
    notes: value('notes', (v) => text(v, 'notes', { max: 2000 }), existing?.notes ?? null),
    active: value('active', (v) => booleanFlag(v, 'active', { defaultValue: 1 }), existing?.active ?? 1),
  };
}

function serializeCustomer(row) {
  return {
    id: row.id,
    customerCode: row.customer_code,
    name: row.name,
    telephone: row.telephone,
    whatsapp: row.whatsapp,
    address: row.address,
    email: row.email,
    creditLimit: row.credit_limit,
    openingBalance: row.opening_balance,
    outstandingBalance: row.outstanding_balance ?? row.opening_balance,
    totalPurchases: row.total_purchases ?? 0,
    isBulk: row.is_bulk === 1,
    notes: row.notes,
    active: row.active === 1,
    isDemo: row.is_demo === 1,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
  };
}

function customerSelect() {
  return `
    SELECT
      c.*,
      COALESCE((
        SELECT SUM(s.grand_total)
        FROM sales s
        WHERE s.customer_id = c.id AND s.status = 'COMPLETED'
      ), 0) AS total_purchases,
      c.opening_balance
        + COALESCE((
            SELECT SUM(CASE WHEN s.balance > 0 THEN s.balance ELSE 0 END)
            FROM sales s
            WHERE s.customer_id = c.id AND s.status = 'COMPLETED'
          ), 0)
        - COALESCE((
            SELECT SUM(p.amount)
            FROM payments p
            WHERE p.party_type = 'CUSTOMER' AND p.party_id = c.id
          ), 0) AS outstanding_balance
    FROM customers c
  `;
}

function parseCustomer(body, existing = null) {
  const value = (key, parser, current) => owns(body, key) ? parser(body[key]) : current;
  return {
    customerCode: value(
      'customerCode',
      (v) => text(v, 'customerCode', { required: true, max: 50 }),
      existing?.customer_code,
    ),
    name: value('name', (v) => text(v, 'name', { required: true, max: 200 }), existing?.name),
    telephone: value('telephone', (v) => text(v, 'telephone', { max: 50 }), existing?.telephone ?? null),
    whatsapp: value('whatsapp', (v) => text(v, 'whatsapp', { max: 50 }), existing?.whatsapp ?? null),
    address: value('address', (v) => text(v, 'address', { max: 500 }), existing?.address ?? null),
    email: value('email', (v) => text(v, 'email', { max: 200 }), existing?.email ?? null),
    creditLimit: value('creditLimit', (v) => money(v, 'creditLimit', { defaultValue: 0 }), existing?.credit_limit ?? 0),
    openingBalance: value('openingBalance', (v) => money(v, 'openingBalance', { defaultValue: 0 }), existing?.opening_balance ?? 0),
    isBulk: value('isBulk', (v) => booleanFlag(v, 'isBulk', { defaultValue: 1 }), existing?.is_bulk ?? 1),
    notes: value('notes', (v) => text(v, 'notes', { max: 2000 }), existing?.notes ?? null),
    active: value('active', (v) => booleanFlag(v, 'active', { defaultValue: 1 }), existing?.active ?? 1),
  };
}

function listWhere(tableAlias, request) {
  const search = text(request.query.search, 'search', { max: 100 });
  const active = request.query.active === 'all'
    ? null
    : booleanFlag(request.query.active, 'active', { defaultValue: 1 });
  const where = [`${tableAlias}.deleted_at IS NULL`];
  const params = [];
  if (search) {
    const pattern = `%${search}%`;
    const codeColumn = tableAlias === 's' ? 'supplier_code' : 'customer_code';
    where.push(`(
      ${tableAlias}.name LIKE ?
      OR ${tableAlias}.${codeColumn} LIKE ?
      OR ${tableAlias}.telephone LIKE ?
      OR ${tableAlias}.whatsapp LIKE ?
    )`);
    params.push(pattern, pattern, pattern, pattern);
  }
  if (active !== null) {
    where.push(`${tableAlias}.active = ?`);
    params.push(active);
  }
  return { whereSql: where.join(' AND '), params };
}

router.get('/suppliers', requireAuth, requirePermission('suppliers.manage'), (request, response, next) => {
  try {
    const { limit, offset } = pagination(request.query);
    const { whereSql, params } = listWhere('s', request);
    const total = db.prepare(`SELECT COUNT(*) AS count FROM suppliers s WHERE ${whereSql}`)
      .get(...params).count;
    const rows = db.prepare(`
      ${supplierSelect()}
      WHERE ${whereSql}
      ORDER BY s.name
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset).map(serializeSupplier);
    response.json({ ok: true, rows, page: { total, limit, offset } });
  } catch (error) {
    next(error);
  }
});

router.post('/suppliers', requireAuth, requirePermission('suppliers.manage'), (request, response, next) => {
  try {
    const supplier = parseSupplier(objectBody(request.body));
    const created = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO suppliers (
          supplier_code, name, contact_person, telephone, whatsapp, email,
          address, reg_number, payment_terms, credit_limit, opening_balance,
          notes, active, is_demo, created_at, created_by
        ) VALUES (
          @supplierCode, @name, @contactPerson, @telephone, @whatsapp, @email,
          @address, @regNumber, @paymentTerms, @creditLimit, @openingBalance,
          @notes, @active, 0, @createdAt, @createdBy
        )
      `).run({ ...supplier, createdAt: nowColombo(), createdBy: request.user.id });
      audit({
        user: auditIdentity(request.user),
        action: 'SUPPLIER_CREATED',
        module: 'SUPPLIERS',
        recordRef: supplier.supplierCode,
        newValue: supplier,
        ip: request.ip,
      });
      return db.prepare(`${supplierSelect()} WHERE s.id = ?`).get(result.lastInsertRowid);
    })();
    response.status(201).json({ ok: true, supplier: serializeSupplier(created) });
  } catch (error) {
    next(sqliteConflict(error, 'The supplier code is already in use.'));
  }
});

router.get('/suppliers/:id', requireAuth, requirePermission('suppliers.manage'), (request, response, next) => {
  try {
    const supplierId = id(request.params.id, 'supplierId', { required: true });
    const row = db.prepare(`${supplierSelect()} WHERE s.id = ? AND s.deleted_at IS NULL`).get(supplierId);
    if (!row) throw httpError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    response.json({ ok: true, supplier: serializeSupplier(row) });
  } catch (error) {
    next(error);
  }
});

router.put('/suppliers/:id', requireAuth, requirePermission('suppliers.manage'), (request, response, next) => {
  try {
    const supplierId = id(request.params.id, 'supplierId', { required: true });
    const existing = db.prepare('SELECT * FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(supplierId);
    if (!existing) throw httpError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    const supplier = parseSupplier(objectBody(request.body), existing);

    const updated = db.transaction(() => {
      db.prepare(`
        UPDATE suppliers SET
          supplier_code = @supplierCode, name = @name, contact_person = @contactPerson,
          telephone = @telephone, whatsapp = @whatsapp, email = @email,
          address = @address, reg_number = @regNumber, payment_terms = @paymentTerms,
          credit_limit = @creditLimit, opening_balance = @openingBalance,
          notes = @notes, active = @active, modified_at = @modifiedAt,
          modified_by = @modifiedBy
        WHERE id = @id
      `).run({
        ...supplier,
        id: supplierId,
        modifiedAt: nowColombo(),
        modifiedBy: request.user.id,
      });
      audit({
        user: auditIdentity(request.user),
        action: 'SUPPLIER_UPDATED',
        module: 'SUPPLIERS',
        recordRef: supplier.supplierCode,
        previousValue: serializeSupplier(existing),
        newValue: supplier,
        ip: request.ip,
      });
      return db.prepare(`${supplierSelect()} WHERE s.id = ?`).get(supplierId);
    })();
    response.json({ ok: true, supplier: serializeSupplier(updated) });
  } catch (error) {
    next(sqliteConflict(error, 'The supplier code is already in use.'));
  }
});

router.get('/customers', requireAuth, requirePermission('customers.manage'), (request, response, next) => {
  try {
    const { limit, offset } = pagination(request.query);
    const { whereSql, params } = listWhere('c', request);
    const total = db.prepare(`SELECT COUNT(*) AS count FROM customers c WHERE ${whereSql}`)
      .get(...params).count;
    const rows = db.prepare(`
      ${customerSelect()}
      WHERE ${whereSql}
      ORDER BY c.name
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset).map(serializeCustomer);
    response.json({ ok: true, rows, page: { total, limit, offset } });
  } catch (error) {
    next(error);
  }
});

router.post('/customers', requireAuth, requirePermission('customers.manage'), (request, response, next) => {
  try {
    const customer = parseCustomer(objectBody(request.body));
    const created = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO customers (
          customer_code, name, telephone, whatsapp, address, email,
          credit_limit, opening_balance, is_bulk, notes, active, is_demo,
          created_at, created_by
        ) VALUES (
          @customerCode, @name, @telephone, @whatsapp, @address, @email,
          @creditLimit, @openingBalance, @isBulk, @notes, @active, 0,
          @createdAt, @createdBy
        )
      `).run({ ...customer, createdAt: nowColombo(), createdBy: request.user.id });
      audit({
        user: auditIdentity(request.user),
        action: 'CUSTOMER_CREATED',
        module: 'CUSTOMERS',
        recordRef: customer.customerCode,
        newValue: customer,
        ip: request.ip,
      });
      return db.prepare(`${customerSelect()} WHERE c.id = ?`).get(result.lastInsertRowid);
    })();
    response.status(201).json({ ok: true, customer: serializeCustomer(created) });
  } catch (error) {
    next(sqliteConflict(error, 'The customer code is already in use.'));
  }
});

router.get('/customers/:id', requireAuth, requirePermission('customers.manage'), (request, response, next) => {
  try {
    const customerId = id(request.params.id, 'customerId', { required: true });
    const row = db.prepare(`${customerSelect()} WHERE c.id = ? AND c.deleted_at IS NULL`).get(customerId);
    if (!row) throw httpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    response.json({ ok: true, customer: serializeCustomer(row) });
  } catch (error) {
    next(error);
  }
});

router.put('/customers/:id', requireAuth, requirePermission('customers.manage'), (request, response, next) => {
  try {
    const customerId = id(request.params.id, 'customerId', { required: true });
    const existing = db.prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL').get(customerId);
    if (!existing) throw httpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    const customer = parseCustomer(objectBody(request.body), existing);

    const updated = db.transaction(() => {
      db.prepare(`
        UPDATE customers SET
          customer_code = @customerCode, name = @name, telephone = @telephone,
          whatsapp = @whatsapp, address = @address, email = @email,
          credit_limit = @creditLimit, opening_balance = @openingBalance,
          is_bulk = @isBulk, notes = @notes, active = @active,
          modified_at = @modifiedAt, modified_by = @modifiedBy
        WHERE id = @id
      `).run({
        ...customer,
        id: customerId,
        modifiedAt: nowColombo(),
        modifiedBy: request.user.id,
      });
      audit({
        user: auditIdentity(request.user),
        action: 'CUSTOMER_UPDATED',
        module: 'CUSTOMERS',
        recordRef: customer.customerCode,
        previousValue: serializeCustomer(existing),
        newValue: customer,
        ip: request.ip,
      });
      return db.prepare(`${customerSelect()} WHERE c.id = ?`).get(customerId);
    })();
    response.json({ ok: true, customer: serializeCustomer(updated) });
  } catch (error) {
    next(sqliteConflict(error, 'The customer code is already in use.'));
  }
});

module.exports = {
  partiesRouter: router,
  serializeSupplier,
  serializeCustomer,
};
