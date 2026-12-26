import {
  api,
  debounce,
  formatMoney,
  lkrToCents,
  centsToLkr,
} from './api.js';

export function createPartiesModule({ notify, onChanged }) {
  const elements = {
    supplierSearch: document.querySelector('#supplier-search'),
    supplierCount: document.querySelector('#supplier-result-count'),
    supplierBody: document.querySelector('#suppliers-table-body'),
    supplierEmpty: document.querySelector('#suppliers-empty'),
    addSupplier: document.querySelector('#add-supplier-button'),
    supplierDialog: document.querySelector('#supplier-dialog'),
    supplierForm: document.querySelector('#supplier-form'),
    supplierTitle: document.querySelector('#supplier-dialog-title'),
    supplierError: document.querySelector('#supplier-form-error'),
    customerSearch: document.querySelector('#customer-search'),
    customerCount: document.querySelector('#customer-result-count'),
    customerBody: document.querySelector('#customers-table-body'),
    customerEmpty: document.querySelector('#customers-empty'),
    addCustomer: document.querySelector('#add-customer-button'),
    customerDialog: document.querySelector('#customer-dialog'),
    customerForm: document.querySelector('#customer-form'),
    customerTitle: document.querySelector('#customer-dialog-title'),
    customerError: document.querySelector('#customer-form-error'),
  };

  const state = {
    suppliersBound: false,
    customersBound: false,
    suppliers: [],
    customers: [],
  };

  function showError(element, error) {
    element.textContent = error.message;
    element.hidden = false;
  }

  function primaryCell(name, code) {
    const cell = document.createElement('td');
    cell.className = 'primary-cell';
    const strong = document.createElement('strong');
    strong.textContent = name;
    const small = document.createElement('small');
    small.textContent = code;
    cell.append(strong, small);
    return cell;
  }

  function textCell(value, className = '') {
    const cell = document.createElement('td');
    cell.className = className;
    cell.textContent = value || '—';
    return cell;
  }

  function statusCell(active) {
    const cell = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `status ${active ? 'active' : 'inactive'}`;
    badge.textContent = active ? 'Active' : 'Inactive';
    cell.append(badge);
    return cell;
  }

  function actionCell(kind, id) {
    const cell = document.createElement('td');
    cell.className = 'actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'table-action';
    button.textContent = 'Edit';
    button.dataset[`edit${kind}`] = String(id);
    cell.append(button);
    return cell;
  }

  async function loadSuppliers() {
    const search = elements.supplierSearch.value.trim();
    const params = new URLSearchParams({ limit: '300', active: 'all' });
    if (search) params.set('search', search);
    const result = await api(`/api/suppliers?${params}`);
    state.suppliers = result.rows;
    elements.supplierCount.textContent = `${result.page.total} supplier${result.page.total === 1 ? '' : 's'}`;
    elements.supplierEmpty.hidden = state.suppliers.length > 0;
    elements.supplierBody.replaceChildren();

    for (const supplier of state.suppliers) {
      const row = document.createElement('tr');
      const contact = [supplier.contactPerson, supplier.telephone].filter(Boolean).join(' · ');
      row.append(
        primaryCell(supplier.name, supplier.supplierCode),
        textCell(contact),
        textCell(supplier.paymentTerms),
        textCell(formatMoney(supplier.outstandingBalance), 'number'),
        statusCell(supplier.active),
        actionCell('Supplier', supplier.id),
      );
      elements.supplierBody.append(row);
    }
  }

  function openSupplier(supplier = null) {
    const form = elements.supplierForm;
    form.reset();
    elements.supplierError.hidden = true;
    elements.supplierTitle.textContent = supplier ? 'Edit supplier' : 'New supplier';
    form.elements.id.value = supplier?.id || '';
    form.elements.active.checked = supplier ? supplier.active : true;

    if (supplier) {
      for (const name of [
        'supplierCode', 'name', 'contactPerson', 'telephone', 'whatsapp',
        'email', 'address', 'regNumber', 'paymentTerms', 'notes',
      ]) form.elements[name].value = supplier[name] ?? '';
      form.elements.creditLimitLkr.value = centsToLkr(supplier.creditLimit);
      form.elements.openingBalanceLkr.value = centsToLkr(supplier.openingBalance);
    }
    elements.supplierDialog.showModal();
  }

  function supplierPayload() {
    const form = elements.supplierForm.elements;
    return {
      supplierCode: form.supplierCode.value,
      name: form.name.value,
      contactPerson: form.contactPerson.value,
      telephone: form.telephone.value,
      whatsapp: form.whatsapp.value,
      email: form.email.value,
      address: form.address.value,
      regNumber: form.regNumber.value,
      paymentTerms: form.paymentTerms.value,
      creditLimit: lkrToCents(form.creditLimitLkr.value, 'Credit limit'),
      openingBalance: lkrToCents(form.openingBalanceLkr.value, 'Opening balance'),
      notes: form.notes.value,
      active: form.active.checked,
    };
  }

  async function saveSupplier(event) {
    event.preventDefault();
    elements.supplierError.hidden = true;
    const submit = elements.supplierForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const supplierId = elements.supplierForm.elements.id.value;
      await api(supplierId ? `/api/suppliers/${supplierId}` : '/api/suppliers', {
        method: supplierId ? 'PUT' : 'POST',
        body: JSON.stringify(supplierPayload()),
      });
      elements.supplierDialog.close();
      notify(supplierId ? 'Supplier updated.' : 'Supplier created.');
      await Promise.all([loadSuppliers(), onChanged()]);
    } catch (error) {
      showError(elements.supplierError, error);
    } finally {
      submit.disabled = false;
    }
  }

  async function loadCustomers() {
    const search = elements.customerSearch.value.trim();
    const params = new URLSearchParams({ limit: '300', active: 'all' });
    if (search) params.set('search', search);
    const result = await api(`/api/customers?${params}`);
    state.customers = result.rows;
    elements.customerCount.textContent = `${result.page.total} customer${result.page.total === 1 ? '' : 's'}`;
    elements.customerEmpty.hidden = state.customers.length > 0;
    elements.customerBody.replaceChildren();

    for (const customer of state.customers) {
      const row = document.createElement('tr');
      const contact = [customer.telephone, customer.whatsapp].filter(Boolean).join(' · ');
      row.append(
        primaryCell(customer.name, customer.customerCode),
        textCell(contact),
        textCell(formatMoney(customer.creditLimit), 'number'),
        textCell(formatMoney(customer.outstandingBalance), 'number'),
        statusCell(customer.active),
        actionCell('Customer', customer.id),
      );
      elements.customerBody.append(row);
    }
  }

  function openCustomer(customer = null) {
    const form = elements.customerForm;
    form.reset();
    elements.customerError.hidden = true;
    elements.customerTitle.textContent = customer ? 'Edit customer' : 'New customer';
    form.elements.id.value = customer?.id || '';
    form.elements.active.checked = customer ? customer.active : true;
    form.elements.isBulk.checked = customer ? customer.isBulk : true;

    if (customer) {
      for (const name of ['customerCode', 'name', 'telephone', 'whatsapp', 'email', 'address', 'notes']) {
        form.elements[name].value = customer[name] ?? '';
      }
      form.elements.creditLimitLkr.value = centsToLkr(customer.creditLimit);
      form.elements.openingBalanceLkr.value = centsToLkr(customer.openingBalance);
    }
    elements.customerDialog.showModal();
  }

  function customerPayload() {
    const form = elements.customerForm.elements;
    return {
      customerCode: form.customerCode.value,
      name: form.name.value,
      telephone: form.telephone.value,
      whatsapp: form.whatsapp.value,
      email: form.email.value,
      address: form.address.value,
      creditLimit: lkrToCents(form.creditLimitLkr.value, 'Credit limit'),
      openingBalance: lkrToCents(form.openingBalanceLkr.value, 'Opening balance'),
      isBulk: form.isBulk.checked,
      notes: form.notes.value,
      active: form.active.checked,
    };
  }

  async function saveCustomer(event) {
    event.preventDefault();
    elements.customerError.hidden = true;
    const submit = elements.customerForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const customerId = elements.customerForm.elements.id.value;
      await api(customerId ? `/api/customers/${customerId}` : '/api/customers', {
        method: customerId ? 'PUT' : 'POST',
        body: JSON.stringify(customerPayload()),
      });
      elements.customerDialog.close();
      notify(customerId ? 'Customer updated.' : 'Customer created.');
      await Promise.all([loadCustomers(), onChanged()]);
    } catch (error) {
      showError(elements.customerError, error);
    } finally {
      submit.disabled = false;
    }
  }

  function bindSuppliers() {
    if (state.suppliersBound) return;
    state.suppliersBound = true;
    elements.addSupplier.addEventListener('click', () => openSupplier());
    elements.supplierForm.addEventListener('submit', saveSupplier);
    elements.supplierSearch.addEventListener('input', debounce(() => {
      loadSuppliers().catch((error) => notify(error.message, true));
    }));
    elements.supplierBody.addEventListener('click', (event) => {
      const id = Number(event.target.closest('[data-edit-supplier]')?.dataset.editSupplier || 0);
      if (id) openSupplier(state.suppliers.find((supplier) => supplier.id === id));
    });
  }

  function bindCustomers() {
    if (state.customersBound) return;
    state.customersBound = true;
    elements.addCustomer.addEventListener('click', () => openCustomer());
    elements.customerForm.addEventListener('submit', saveCustomer);
    elements.customerSearch.addEventListener('input', debounce(() => {
      loadCustomers().catch((error) => notify(error.message, true));
    }));
    elements.customerBody.addEventListener('click', (event) => {
      const id = Number(event.target.closest('[data-edit-customer]')?.dataset.editCustomer || 0);
      if (id) openCustomer(state.customers.find((customer) => customer.id === id));
    });
  }

  async function activateSuppliers() {
    bindSuppliers();
    await loadSuppliers();
  }

  async function activateCustomers() {
    bindCustomers();
    await loadCustomers();
  }

  return { activateSuppliers, activateCustomers, reloadSuppliers: loadSuppliers, reloadCustomers: loadCustomers };
}
