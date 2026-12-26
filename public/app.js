'use strict';

const elements = {
  loadingView: document.querySelector('#loading-view'),
  loginView: document.querySelector('#login-view'),
  appView: document.querySelector('#app-view'),
  loginForm: document.querySelector('#login-form'),
  username: document.querySelector('#username'),
  password: document.querySelector('#password'),
  loginButton: document.querySelector('#login-button'),
  loginError: document.querySelector('#login-error'),
  togglePassword: document.querySelector('#toggle-password'),
  logoutButton: document.querySelector('#logout-button'),
  appError: document.querySelector('#app-error'),
  businessName: document.querySelector('#business-name'),
  userInitials: document.querySelector('#user-initials'),
  userFullName: document.querySelector('#user-full-name'),
  userIdentity: document.querySelector('#user-identity'),
  roleBadge: document.querySelector('#role-badge'),
  sessionExpiry: document.querySelector('#session-expiry'),
  priceRights: document.querySelector('#price-rights'),
  notificationCount: document.querySelector('#notification-count'),
  permissionCount: document.querySelector('#permission-count'),
  permissionList: document.querySelector('#permission-list'),
};

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new Error(result?.message || 'The request could not be completed.');
    error.status = response.status;
    error.code = result?.error;
    throw error;
  }
  return result;
}

function showOnly(view) {
  elements.loadingView.hidden = view !== elements.loadingView;
  elements.loginView.hidden = view !== elements.loginView;
  elements.appView.hidden = view !== elements.appView;
}

function showLogin(message = '') {
  showOnly(elements.loginView);
  elements.loginError.textContent = message;
  elements.loginError.hidden = !message;
  document.title = 'NANDANA STORES ERP · Sign in';
  requestAnimationFrame(() => elements.username.focus());
}

function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('');
}

function renderApplication(bootstrap, session = null) {
  const { user, settings, unreadNotifications } = bootstrap;
  const expiry = session?.expiresAt || 'See current session';

  elements.businessName.textContent = settings.business_name || 'NANDANA STORES';
  elements.userInitials.textContent = initials(user.fullName);
  elements.userFullName.textContent = user.fullName;
  elements.userIdentity.textContent = `@${user.username} · ${user.role.name}`;
  elements.roleBadge.textContent = user.role.code.replaceAll('_', ' ');
  elements.sessionExpiry.textContent = `${expiry} Asia/Colombo`;
  elements.priceRights.textContent = user.canEditPrices ? 'Authorized' : 'Not authorized';
  elements.notificationCount.textContent = String(unreadNotifications || 0);
  elements.permissionCount.textContent = String(user.permissions.length);
  elements.permissionList.replaceChildren(
    ...user.permissions.map((permission) => {
      const item = document.createElement('li');
      item.textContent = permission;
      return item;
    }),
  );
  elements.appError.hidden = true;
  document.title = `${settings.business_name || 'NANDANA STORES'} · ${user.fullName}`;
  showOnly(elements.appView);
}

async function loadApplication(session = null) {
  const bootstrap = await apiRequest('/api/bootstrap');
  renderApplication(bootstrap, session);
}

async function restoreSession() {
  showOnly(elements.loadingView);
  try {
    const current = await apiRequest('/api/me');
    await loadApplication(current.session);
  } catch (error) {
    if (error.status === 401) {
      showLogin();
    } else {
      showLogin(`The server is unavailable: ${error.message}`);
    }
  }
}

elements.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  elements.loginError.hidden = true;
  elements.loginButton.disabled = true;
  elements.loginButton.querySelector('span').textContent = 'Signing in…';

  try {
    const result = await apiRequest('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: elements.username.value,
        password: elements.password.value,
      }),
    });
    elements.password.value = '';
    await loadApplication(result.session);
  } catch (error) {
    elements.loginError.textContent = error.message;
    elements.loginError.hidden = false;
    elements.password.select();
  } finally {
    elements.loginButton.disabled = false;
    elements.loginButton.querySelector('span').textContent = 'Sign in securely';
  }
});

elements.togglePassword.addEventListener('click', () => {
  const currentlyHidden = elements.password.type === 'password';
  elements.password.type = currentlyHidden ? 'text' : 'password';
  elements.togglePassword.textContent = currentlyHidden ? 'Hide' : 'Show';
  elements.togglePassword.setAttribute(
    'aria-label',
    currentlyHidden ? 'Hide password' : 'Show password',
  );
});

document.querySelectorAll('.account-option').forEach((button) => {
  button.addEventListener('click', () => {
    elements.username.value = button.dataset.username;
    elements.password.value = button.dataset.password;
    elements.password.type = 'password';
    elements.togglePassword.textContent = 'Show';
    elements.loginError.hidden = true;
    elements.loginButton.focus();
  });
});

elements.logoutButton.addEventListener('click', async () => {
  elements.logoutButton.disabled = true;
  elements.appError.hidden = true;
  try {
    await apiRequest('/api/logout', { method: 'POST' });
    elements.loginForm.reset();
    showLogin();
  } catch (error) {
    if (error.status === 401) {
      showLogin('Your session ended. Please sign in again.');
    } else {
      elements.appError.textContent = error.message;
      elements.appError.hidden = false;
    }
  } finally {
    elements.logoutButton.disabled = false;
  }
});

restoreSession();
