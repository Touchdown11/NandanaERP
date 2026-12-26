import {
  api,
  debounce,
  formatMoney,
  formatQuantity,
  lkrToCents,
  centsToLkr,
  setSelectOptions,
} from './api.js';

export function createItemsModule({ user, notify, onChanged }) {
  const elements = {
    search: document.querySelector('#item-search'),
    categoryFilter: document.querySelector('#item-category-filter'),
    resultCount: document.querySelector('#item-result-count'),
    tableBody: document.querySelector('#items-table-body'),
    empty: document.querySelector('#items-empty'),
    addItem: document.querySelector('#add-item-button'),
    addCategory: document.querySelector('#add-category-button'),
    itemDialog: document.querySelector('#item-dialog'),
    itemForm: document.querySelector('#item-form'),
    itemTitle: document.querySelector('#item-dialog-title'),
    itemError: document.querySelector('#item-form-error'),
    priceFields: document.querySelector('#initial-price-fields'),
    calculatedPrice: document.querySelector('#calculated-price'),
    categoryDialog: document.querySelector('#category-dialog'),
    categoryForm: document.querySelector('#category-form'),
    categoryError: document.querySelector('#category-form-error'),
  };

  const state = {
    initialized: false,
    referencesLoaded: false,
    rows: [],
    categories: [],
    suppliers: [],
  };

  const canManage = user.permissions.includes('items.manage');
  const canSetPrices = user.role.code === 'SUPER_ADMIN'
    || (user.role.code === 'ADMIN'
      && user.canEditPrices
      && user.permissions.includes('items.prices'));

  function showFormError(element, error) {
    element.textContent = error.message;
    element.hidden = false;
  }

  async function loadCategories() {
    const result = await api('/api/categories');
    state.categories = result.rows;
    const allCategories = state.categories;
    setSelectOptions(elements.categoryFilter, allCategories, {
      placeholder: 'All categories',
      label: (row) => row.parentName ? `${row.parentName} › ${row.name}` : row.name,
    });

    const topCategories = allCategories.filter((row) => row.parentId === null);
    setSelectOptions(elements.itemForm.elements.categoryId, topCategories, {
      placeholder: 'No category',
    });
    setSelectOptions(elements.categoryForm.elements.parentId, topCategories, {
      placeholder: 'Top-level category',
    });
    updateSubcategories();
  }

  async function loadSuppliers() {
    if (!canManage) return;
    const result = await api('/api/suppliers?limit=300&active=1');
    state.suppliers = result.rows;
    setSelectOptions(elements.itemForm.elements.supplierId, state.suppliers, {
      placeholder: 'No preferred supplier',
      label: (row) => `${row.supplierCode} · ${row.name}`,
    });
  }

  function updateSubcategories() {
    const categoryId = Number(elements.itemForm.elements.categoryId.value || 0);
    const subcategories = state.categories.filter((row) => row.parentId === categoryId);
    setSelectOptions(elements.itemForm.elements.subCategoryId, subcategories, {
      placeholder: 'No sub-category',
    });
  }

  async function loadItems() {
    const params = new URLSearchParams({ limit: '300' });
    const search = elements.search.value.trim();
    const categoryId = elements.categoryFilter.value;
    if (search) params.set('search', search);
    if (categoryId) params.set('categoryId', categoryId);

    const result = await api(`/api/items?${params}`);
    state.rows = result.rows;
    elements.resultCount.textContent = `${result.page.total} item${result.page.total === 1 ? '' : 's'}`;
    renderItems();
  }

  function itemCell(item) {
    const cell = document.createElement('td');
    cell.className = 'primary-cell';
    const name = document.createElement('strong');
    name.textContent = item.name;
    const brand = document.createElement('small');
    brand.textContent = item.brand || 'No brand';
    cell.append(name, brand);
    return cell;
  }

  function textCell(value, className = '') {
    const cell = document.createElement('td');
    cell.className = className;
    cell.textContent = value ?? '—';
    return cell;
  }

  function renderItems() {
    elements.tableBody.replaceChildren();
    elements.empty.hidden = state.rows.length > 0;

    for (const item of state.rows) {
      const row = document.createElement('tr');
      row.append(
        itemCell(item),
        textCell(item.barcode ? `${item.sku} · ${item.barcode}` : item.sku),
        textCell(item.subCategoryName || item.categoryName || 'Uncategorized'),
        textCell(`${formatQuantity(item.currentStock)} ${item.unit}`, 'number'),
        textCell(formatMoney(item.sellingPrice), 'number'),
      );

      const statusCell = document.createElement('td');
      const status = document.createElement('span');
      status.className = `status ${item.active ? 'active' : 'inactive'}`;
      status.textContent = item.active ? 'Active' : 'Inactive';
      statusCell.append(status);
      row.append(statusCell);

      const actions = document.createElement('td');
      actions.className = 'actions';
      if (canManage) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'table-action';
        edit.textContent = 'Edit';
        edit.dataset.editItem = String(item.id);
        actions.append(edit);

        if (item.active) {
          const deactivate = document.createElement('button');
          deactivate.type = 'button';
          deactivate.className = 'table-action';
          deactivate.textContent = 'Deactivate';
          deactivate.dataset.deactivateItem = String(item.id);
          actions.append(' ', deactivate);
        }
      } else {
        actions.textContent = 'View only';
      }
      row.append(actions);
      elements.tableBody.append(row);
    }
  }

  function openItem(item = null) {
    elements.itemForm.reset();
    elements.itemError.hidden = true;
    elements.itemForm.elements.id.value = item?.id || '';
    elements.itemTitle.textContent = item ? 'Edit item' : 'New item';
    elements.itemForm.elements.active.checked = item ? item.active : true;

    if (item) {
      for (const name of ['sku', 'name', 'brand', 'barcode', 'altBarcode', 'unit', 'description']) {
        elements.itemForm.elements[name].value = item[name] ?? '';
      }
      elements.itemForm.elements.categoryId.value = item.categoryId ?? '';
      updateSubcategories();
      elements.itemForm.elements.subCategoryId.value = item.subCategoryId ?? '';
      elements.itemForm.elements.supplierId.value = item.supplierId ?? '';
      elements.itemForm.elements.reorderLevel.value = item.reorderLevel ?? 0;
      elements.itemForm.elements.maxStockLevel.value = item.maxStockLevel ?? '';
      elements.itemForm.elements.taxRate.value = item.taxRate ?? 0;
    } else {
      updateSubcategories();
    }

    elements.priceFields.hidden = Boolean(item) || !canSetPrices;
    updatePricePreview();
    elements.itemDialog.showModal();
  }

  function updatePricePreview() {
    const form = elements.itemForm.elements;
    const costCents = Math.max(0, Number(form.costPriceLkr.value || 0) * 100);
    const margin = Math.max(0, Number(form.marginValue.value || 0));
    const selling = form.marginType.value === 'FIXED'
      ? Math.round(costCents + margin * 100)
      : Math.round(costCents * (1 + margin / 100));
    elements.calculatedPrice.textContent = formatMoney(selling);
  }

  function itemPayload() {
    const form = elements.itemForm.elements;
    const payload = {
      sku: form.sku.value,
      name: form.name.value,
      categoryId: form.categoryId.value || null,
      subCategoryId: form.subCategoryId.value || null,
      brand: form.brand.value,
      barcode: form.barcode.value,
      altBarcode: form.altBarcode.value,
      unit: form.unit.value,
      supplierId: form.supplierId.value || null,
      reorderLevel: form.reorderLevel.value || 0,
      maxStockLevel: form.maxStockLevel.value || null,
      taxRate: form.taxRate.value || 0,
      description: form.description.value,
      active: form.active.checked,
    };

    const creating = !form.id.value;
    const priceEntered = creating && canSetPrices && [
      form.costPriceLkr.value,
      form.marginValue.value,
      form.minSellingPriceLkr.value,
    ].some((value) => value !== '');

    if (priceEntered) {
      Object.assign(payload, {
        costPrice: lkrToCents(form.costPriceLkr.value, 'Cost price'),
        marginType: form.marginType.value,
        marginValue: Number(form.marginValue.value || 0),
        minSellingPrice: form.minSellingPriceLkr.value === ''
          ? undefined
          : lkrToCents(form.minSellingPriceLkr.value, 'Minimum selling price'),
        changeReason: form.changeReason.value,
      });
    }
    return payload;
  }

  async function saveItem(event) {
    event.preventDefault();
    elements.itemError.hidden = true;
    const submit = elements.itemForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const itemId = elements.itemForm.elements.id.value;
      await api(itemId ? `/api/items/${itemId}` : '/api/items', {
        method: itemId ? 'PUT' : 'POST',
        body: JSON.stringify(itemPayload()),
      });
      elements.itemDialog.close();
      notify(itemId ? 'Item updated.' : 'Item created.');
      await Promise.all([loadItems(), onChanged()]);
    } catch (error) {
      showFormError(elements.itemError, error);
    } finally {
      submit.disabled = false;
    }
  }

  async function saveCategory(event) {
    event.preventDefault();
    elements.categoryError.hidden = true;
    const submit = elements.categoryForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: elements.categoryForm.elements.name.value,
          parentId: elements.categoryForm.elements.parentId.value || null,
        }),
      });
      elements.categoryDialog.close();
      elements.categoryForm.reset();
      notify('Category created.');
      await loadCategories();
    } catch (error) {
      showFormError(elements.categoryError, error);
    } finally {
      submit.disabled = false;
    }
  }

  async function deactivateItem(itemId) {
    const item = state.rows.find((row) => row.id === itemId);
    if (!item || !window.confirm(`Deactivate ${item.name}? Existing transactions will remain unchanged.`)) return;
    try {
      await api(`/api/items/${itemId}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'Deactivated from the item list' }),
      });
      notify('Item deactivated.');
      await Promise.all([loadItems(), onChanged()]);
    } catch (error) {
      notify(error.message, true);
    }
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;
    document.querySelectorAll('[data-manage-items]').forEach((element) => {
      element.hidden = !canManage;
    });
    elements.addItem.addEventListener('click', () => openItem());
    elements.addCategory.addEventListener('click', () => {
      elements.categoryForm.reset();
      elements.categoryError.hidden = true;
      elements.categoryDialog.showModal();
    });
    elements.itemForm.elements.categoryId.addEventListener('change', updateSubcategories);
    for (const field of ['costPriceLkr', 'marginType', 'marginValue']) {
      elements.itemForm.elements[field].addEventListener('input', updatePricePreview);
      elements.itemForm.elements[field].addEventListener('change', updatePricePreview);
    }
    elements.itemForm.addEventListener('submit', saveItem);
    elements.categoryForm.addEventListener('submit', saveCategory);
    elements.search.addEventListener('input', debounce(() => loadItems().catch((error) => notify(error.message, true))));
    elements.categoryFilter.addEventListener('change', () => loadItems().catch((error) => notify(error.message, true)));
    elements.tableBody.addEventListener('click', (event) => {
      const editId = Number(event.target.closest('[data-edit-item]')?.dataset.editItem || 0);
      const deactivateId = Number(event.target.closest('[data-deactivate-item]')?.dataset.deactivateItem || 0);
      if (editId) openItem(state.rows.find((item) => item.id === editId));
      if (deactivateId) deactivateItem(deactivateId);
    });
  }

  async function activate() {
    bindEvents();
    if (!state.referencesLoaded) {
      await Promise.all([loadCategories(), loadSuppliers()]);
      state.referencesLoaded = true;
    }
    await loadItems();
  }

  return { activate, reload: loadItems };
}
