'use strict';

const express = require('express');
const { db, audit, nowColombo } = require('../db');
const { httpError } = require('../lib/http-error');
const {
  objectBody,
  text,
  id,
  nonNegativeNumber,
  money,
  booleanFlag,
  oneOf,
  pagination,
  sqliteConflict,
} = require('../lib/validation');
const {
  requireAuth,
  requirePermission,
  hasPriceRights,
} = require('../middleware/auth');

const router = express.Router();
const PRICE_FIELDS = Object.freeze([
  'costPrice',
  'marginType',
  'marginValue',
  'sellingPrice',
  'minSellingPrice',
]);

function owns(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function auditIdentity(user) {
  return { id: user.id, username: user.username, role_code: user.role.code };
}

function mayViewCost(user) {
  return user.role.code !== 'SALES';
}

function calculateSellingPrice(costPrice, marginType, marginValue) {
  if (marginType === 'PERCENT') {
    return Math.round(costPrice * (1 + marginValue / 100));
  }
  // A fixed margin value is entered in LKR and converted to integer cents.
  return Math.round(costPrice + marginValue * 100);
}

function itemSelect() {
  return `
    SELECT
      i.*,
      c.name AS category_name,
      sc.name AS sub_category_name,
      s.name AS supplier_name
    FROM items i
    LEFT JOIN categories c ON c.id = i.category_id
    LEFT JOIN categories sc ON sc.id = i.sub_category_id
    LEFT JOIN suppliers s ON s.id = i.supplier_id
  `;
}

function serializeItem(row, includeCost) {
  const result = {
    id: row.id,
    sku: row.sku,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    subCategoryId: row.sub_category_id,
    subCategoryName: row.sub_category_name,
    brand: row.brand,
    barcode: row.barcode,
    altBarcode: row.alt_barcode,
    unit: row.unit,
    sellingPrice: row.selling_price,
    reorderLevel: row.reorder_level,
    maxStockLevel: row.max_stock_level,
    currentStock: row.current_stock,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    photo: row.photo,
    description: row.description,
    taxRate: row.tax_rate,
    active: row.active === 1,
    isDemo: row.is_demo === 1,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
  };

  if (includeCost) {
    Object.assign(result, {
      costPrice: row.cost_price,
      marginType: row.margin_type,
      marginValue: row.margin_value,
      minSellingPrice: row.min_selling_price,
    });
  }

  return result;
}

function requireExistingCategory(categoryId, fieldName = 'categoryId') {
  if (categoryId === null) return null;
  const row = db.prepare(`
    SELECT id, parent_id FROM categories
    WHERE id = ? AND deleted_at IS NULL
  `).get(categoryId);
  if (!row) throw httpError(400, 'INVALID_REFERENCE', `${fieldName} does not exist.`);
  return row;
}

function requireExistingSupplier(supplierId) {
  if (supplierId === null) return;
  const exists = db.prepare(`
    SELECT 1 FROM suppliers
    WHERE id = ? AND deleted_at IS NULL
  `).get(supplierId);
  if (!exists) throw httpError(400, 'INVALID_REFERENCE', 'supplierId does not exist.');
}

function validateItemReferences(categoryId, subCategoryId, supplierId) {
  const category = requireExistingCategory(categoryId);
  const subCategory = requireExistingCategory(subCategoryId, 'subCategoryId');
  if (subCategory && (!category || subCategory.parent_id !== category.id)) {
    throw httpError(
      400,
      'INVALID_SUBCATEGORY',
      'The selected sub-category does not belong to the selected category.',
    );
  }
  requireExistingSupplier(supplierId);
}

function parseItemFields(body, existing = null) {
  const creating = existing === null;
  const value = (key, parser, current) => owns(body, key) ? parser(body[key]) : current;

  const item = {
    sku: value('sku', (v) => text(v, 'sku', { required: true, max: 50 }), existing?.sku),
    name: value('name', (v) => text(v, 'name', { required: true, max: 200 }), existing?.name),
    categoryId: value('categoryId', (v) => id(v, 'categoryId'), existing?.category_id ?? null),
    subCategoryId: value('subCategoryId', (v) => id(v, 'subCategoryId'), existing?.sub_category_id ?? null),
    brand: value('brand', (v) => text(v, 'brand', { max: 100 }), existing?.brand ?? null),
    barcode: value('barcode', (v) => text(v, 'barcode', { max: 100 }), existing?.barcode ?? null),
    altBarcode: value('altBarcode', (v) => text(v, 'altBarcode', { max: 100 }), existing?.alt_barcode ?? null),
    unit: value('unit', (v) => text(v, 'unit', { required: true, max: 20 }), existing?.unit ?? 'pcs'),
    reorderLevel: value(
      'reorderLevel',
      (v) => nonNegativeNumber(v, 'reorderLevel', { defaultValue: 0 }),
      existing?.reorder_level ?? 0,
    ),
    maxStockLevel: value(
      'maxStockLevel',
      (v) => nonNegativeNumber(v, 'maxStockLevel'),
      existing?.max_stock_level ?? null,
    ),
    supplierId: value('supplierId', (v) => id(v, 'supplierId'), existing?.supplier_id ?? null),
    photo: value('photo', (v) => text(v, 'photo', { max: 500 }), existing?.photo ?? null),
    description: value('description', (v) => text(v, 'description', { max: 2000 }), existing?.description ?? null),
    taxRate: value(
      'taxRate',
      (v) => nonNegativeNumber(v, 'taxRate', { defaultValue: 0 }),
      existing?.tax_rate ?? 0,
    ),
    active: value(
      'active',
      (v) => booleanFlag(v, 'active', { defaultValue: 1 }),
      existing?.active ?? 1,
    ),
  };

  if (creating && (!item.sku || !item.name)) {
    throw httpError(400, 'VALIDATION_ERROR', 'sku and name are required.');
  }
  if (item.maxStockLevel !== null && item.maxStockLevel < item.reorderLevel) {
    throw httpError(
      400,
      'VALIDATION_ERROR',
      'maxStockLevel must be greater than or equal to reorderLevel.',
    );
  }

  validateItemReferences(item.categoryId, item.subCategoryId, item.supplierId);
  return item;
}

router.get('/categories', requireAuth, requirePermission('items.view'), (request, response) => {
  const rows = db.prepare(`
    SELECT
      c.id,
      c.name,
      c.parent_id AS parentId,
      p.name AS parentName,
      COUNT(i.id) AS itemCount
    FROM categories c
    LEFT JOIN categories p ON p.id = c.parent_id
    LEFT JOIN items i
      ON (i.category_id = c.id OR i.sub_category_id = c.id)
      AND i.deleted_at IS NULL
    WHERE c.deleted_at IS NULL
    GROUP BY c.id
    ORDER BY COALESCE(p.name, c.name), c.parent_id IS NOT NULL, c.name
  `).all();
  response.json({ ok: true, rows });
});

router.post('/categories', requireAuth, requirePermission('items.manage'), (request, response, next) => {
  try {
    const body = objectBody(request.body);
    const name = text(body.name, 'name', { required: true, max: 100 });
    const parentId = id(body.parentId, 'parentId');
    if (parentId !== null) requireExistingCategory(parentId, 'parentId');

    const category = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO categories (name, parent_id)
        VALUES (?, ?)
      `).run(name, parentId);
      const row = db.prepare(`
        SELECT c.id, c.name, c.parent_id AS parentId, p.name AS parentName
        FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
        WHERE c.id = ?
      `).get(result.lastInsertRowid);
      audit({
        user: auditIdentity(request.user),
        action: 'CATEGORY_CREATED',
        module: 'ITEMS',
        recordRef: String(row.id),
        newValue: row,
        ip: request.ip,
      });
      return row;
    })();

    response.status(201).json({ ok: true, category });
  } catch (error) {
    next(sqliteConflict(error, 'A category with this name already exists under the selected parent.'));
  }
});

router.get('/items', requireAuth, requirePermission('items.view'), (request, response, next) => {
  try {
    const { limit, offset } = pagination(request.query);
    const search = text(request.query.search, 'search', { max: 100 });
    const categoryId = id(request.query.categoryId, 'categoryId');
    const active = request.query.active === 'all'
      ? null
      : booleanFlag(request.query.active, 'active', { defaultValue: 1 });

    const where = ['i.deleted_at IS NULL'];
    const params = [];
    if (search) {
      const pattern = `%${search}%`;
      where.push(`(
        i.name LIKE ?
        OR i.sku LIKE ?
        OR i.barcode LIKE ?
        OR i.alt_barcode LIKE ?
      )`);
      params.push(pattern, pattern, pattern, pattern);
    }
    if (categoryId !== null) {
      where.push('(i.category_id = ? OR i.sub_category_id = ?)');
      params.push(categoryId, categoryId);
    }
    if (active !== null) {
      where.push('i.active = ?');
      params.push(active);
    }

    const whereSql = where.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS count FROM items i WHERE ${whereSql}`)
      .get(...params).count;
    const rows = db.prepare(`
      ${itemSelect()}
      WHERE ${whereSql}
      ORDER BY i.name
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset)
      .map((row) => serializeItem(row, mayViewCost(request.user)));

    response.json({ ok: true, rows, page: { total, limit, offset } });
  } catch (error) {
    next(error);
  }
});

router.get('/items/lookup/:code', requireAuth, requirePermission('items.view'), (request, response, next) => {
  try {
    const code = text(request.params.code, 'code', { required: true, max: 100 });
    const row = db.prepare(`
      ${itemSelect()}
      WHERE i.deleted_at IS NULL
        AND i.active = 1
        AND (i.sku = ? COLLATE NOCASE OR i.barcode = ? OR i.alt_barcode = ?)
      LIMIT 1
    `).get(code, code, code);
    if (!row) throw httpError(404, 'ITEM_NOT_FOUND', 'No active item matches that code.');
    response.json({ ok: true, item: serializeItem(row, mayViewCost(request.user)) });
  } catch (error) {
    next(error);
  }
});

router.get('/items/:id', requireAuth, requirePermission('items.view'), (request, response, next) => {
  try {
    const itemId = id(request.params.id, 'itemId', { required: true });
    const row = db.prepare(`
      ${itemSelect()}
      WHERE i.id = ? AND i.deleted_at IS NULL
    `).get(itemId);
    if (!row) throw httpError(404, 'ITEM_NOT_FOUND', 'Item not found.');
    response.json({ ok: true, item: serializeItem(row, mayViewCost(request.user)) });
  } catch (error) {
    next(error);
  }
});

router.post('/items', requireAuth, requirePermission('items.manage'), (request, response, next) => {
  try {
    const body = objectBody(request.body);
    if (owns(body, 'currentStock')) {
      throw httpError(
        400,
        'STOCK_LEDGER_REQUIRED',
        'Opening stock must be entered through the stock-adjustment workflow.',
      );
    }

    const item = parseItemFields(body);
    const priceSupplied = PRICE_FIELDS.some((field) => owns(body, field));
    if (priceSupplied && !hasPriceRights(request.user)) {
      throw httpError(
        403,
        'PRICE_RIGHTS_REQUIRED',
        'Your account may create the item, but it cannot set prices.',
      );
    }

    const costPrice = priceSupplied
      ? money(body.costPrice, 'costPrice', { required: true })
      : 0;
    const marginType = priceSupplied
      ? oneOf(body.marginType, 'marginType', ['PERCENT', 'FIXED'], { required: true })
      : 'PERCENT';
    const marginValue = priceSupplied
      ? nonNegativeNumber(body.marginValue, 'marginValue', { required: true })
      : 0;
    const sellingPrice = calculateSellingPrice(costPrice, marginType, marginValue);
    const minSellingPrice = priceSupplied
      ? money(body.minSellingPrice, 'minSellingPrice', { defaultValue: sellingPrice })
      : 0;
    const changeReason = priceSupplied
      ? text(body.changeReason, 'changeReason', { required: true, max: 500 })
      : null;

    if (minSellingPrice > sellingPrice) {
      throw httpError(
        400,
        'VALIDATION_ERROR',
        'minSellingPrice cannot be greater than the calculated selling price.',
      );
    }

    const created = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO items (
          sku, name, category_id, sub_category_id, brand, barcode, alt_barcode,
          unit, cost_price, margin_type, margin_value, selling_price,
          min_selling_price, reorder_level, max_stock_level, current_stock,
          supplier_id, photo, description, tax_rate, active, is_demo,
          created_at, created_by
        ) VALUES (
          @sku, @name, @categoryId, @subCategoryId, @brand, @barcode, @altBarcode,
          @unit, @costPrice, @marginType, @marginValue, @sellingPrice,
          @minSellingPrice, @reorderLevel, @maxStockLevel, 0,
          @supplierId, @photo, @description, @taxRate, @active, 0,
          @createdAt, @createdBy
        )
      `).run({
        ...item,
        costPrice,
        marginType,
        marginValue,
        sellingPrice,
        minSellingPrice,
        createdAt: nowColombo(),
        createdBy: request.user.id,
      });

      audit({
        user: auditIdentity(request.user),
        action: 'ITEM_CREATED',
        module: 'ITEMS',
        recordRef: item.sku,
        newValue: { id: result.lastInsertRowid, ...item },
        ip: request.ip,
      });
      if (priceSupplied) {
        audit({
          user: auditIdentity(request.user),
          action: 'PRICE_INITIALIZED',
          module: 'ITEMS',
          recordRef: item.sku,
          newValue: { costPrice, marginType, marginValue, sellingPrice, minSellingPrice },
          reason: changeReason,
          ip: request.ip,
        });
      }

      return db.prepare(`${itemSelect()} WHERE i.id = ?`).get(result.lastInsertRowid);
    })();

    response.status(201).json({
      ok: true,
      item: serializeItem(created, mayViewCost(request.user)),
    });
  } catch (error) {
    next(sqliteConflict(error, 'The SKU or barcode is already used by another item.'));
  }
});

router.put('/items/:id', requireAuth, requirePermission('items.manage'), (request, response, next) => {
  try {
    const itemId = id(request.params.id, 'itemId', { required: true });
    const body = objectBody(request.body);
    if (PRICE_FIELDS.some((field) => owns(body, field))) {
      throw httpError(
        400,
        'PRICE_ENDPOINT_REQUIRED',
        'Price fields use the audited price-change workflow introduced in Step 04.',
      );
    }
    if (owns(body, 'currentStock')) {
      throw httpError(
        400,
        'STOCK_LEDGER_REQUIRED',
        'Stock cannot be edited from the item master.',
      );
    }

    const existing = db.prepare('SELECT * FROM items WHERE id = ? AND deleted_at IS NULL').get(itemId);
    if (!existing) throw httpError(404, 'ITEM_NOT_FOUND', 'Item not found.');
    const item = parseItemFields(body, existing);

    const updated = db.transaction(() => {
      db.prepare(`
        UPDATE items SET
          sku = @sku,
          name = @name,
          category_id = @categoryId,
          sub_category_id = @subCategoryId,
          brand = @brand,
          barcode = @barcode,
          alt_barcode = @altBarcode,
          unit = @unit,
          reorder_level = @reorderLevel,
          max_stock_level = @maxStockLevel,
          supplier_id = @supplierId,
          photo = @photo,
          description = @description,
          tax_rate = @taxRate,
          active = @active,
          modified_at = @modifiedAt,
          modified_by = @modifiedBy
        WHERE id = @id
      `).run({
        ...item,
        id: itemId,
        modifiedAt: nowColombo(),
        modifiedBy: request.user.id,
      });

      audit({
        user: auditIdentity(request.user),
        action: 'ITEM_UPDATED',
        module: 'ITEMS',
        recordRef: item.sku,
        previousValue: serializeItem({ ...existing }, true),
        newValue: item,
        ip: request.ip,
      });
      return db.prepare(`${itemSelect()} WHERE i.id = ?`).get(itemId);
    })();

    response.json({ ok: true, item: serializeItem(updated, mayViewCost(request.user)) });
  } catch (error) {
    next(sqliteConflict(error, 'The SKU or barcode is already used by another item.'));
  }
});

router.delete('/items/:id', requireAuth, requirePermission('items.manage'), (request, response, next) => {
  try {
    const itemId = id(request.params.id, 'itemId', { required: true });
    const existing = db.prepare('SELECT * FROM items WHERE id = ? AND deleted_at IS NULL').get(itemId);
    if (!existing) throw httpError(404, 'ITEM_NOT_FOUND', 'Item not found.');

    db.transaction(() => {
      db.prepare(`
        UPDATE items
        SET active = 0, deleted_at = ?, modified_at = ?, modified_by = ?
        WHERE id = ?
      `).run(nowColombo(), nowColombo(), request.user.id, itemId);
      audit({
        user: auditIdentity(request.user),
        action: 'ITEM_DEACTIVATED',
        module: 'ITEMS',
        recordRef: existing.sku,
        previousValue: { active: true },
        newValue: { active: false, deleted: true },
        reason: text(request.body?.reason, 'reason', { max: 500 }) || 'Deactivated from item master',
        ip: request.ip,
      });
    })();

    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = { itemsRouter: router, calculateSellingPrice, serializeItem };
