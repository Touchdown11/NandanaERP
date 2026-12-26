export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  let result = null;
  if (response.status !== 204) {
    const contentType = response.headers.get('content-type') || '';
    result = contentType.includes('application/json')
      ? await response.json()
      : { message: await response.text() };
  }

  if (!response.ok) {
    const error = new ApiError(
      result?.message || 'The request could not be completed.',
      response.status,
      result?.error || 'REQUEST_FAILED',
    );
    if (response.status === 401 && url !== '/api/login') {
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    throw error;
  }

  return result;
}

export function formatMoney(cents) {
  const amount = Number(cents || 0) / 100;
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: 2,
  }).format(amount);
}

export function lkrToCents(value, fieldName = 'Amount') {
  if (value === '' || value === null || value === undefined) return 0;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`${fieldName} must be zero or a positive amount.`);
  }
  return Math.round((amount + Number.EPSILON) * 100);
}

export function centsToLkr(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

export function formatQuantity(quantity) {
  return new Intl.NumberFormat('en-LK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(Number(quantity || 0));
}

export function debounce(callback, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), wait);
  };
}

export function setSelectOptions(select, rows, {
  valueKey = 'id',
  label = (row) => row.name,
  placeholder = 'None',
} = {}) {
  const selected = select.value;
  select.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = placeholder;
  select.append(empty);
  for (const row of rows) {
    const option = document.createElement('option');
    option.value = String(row[valueKey]);
    option.textContent = label(row);
    select.append(option);
  }
  if ([...select.options].some((option) => option.value === selected)) {
    select.value = selected;
  }
}
