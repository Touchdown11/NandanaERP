import { api } from './api.js';
import { createItemsModule } from './items.js';
import { createPartiesModule } from './parties.js';

const elements = {
  loading: document.querySelector('#loading-view'),
  login: document.querySelector('#login-view'),
  app: document.querySelector('#app-view'),
  loginForm: document.querySelector('#login-form'),
  loginError: document.querySelector('#login-error'),
  loginButton: document.querySelector('#login-button'),
  username: document.querySelector('#username'),
  password: document.querySelector('#password'),
  togglePassword: document.querySelector('#toggle-password'),
  logout: document.querySelector('#logout-button'),
  userAvatar: document.querySelector('#user-avatar'),
  userName: document.querySelector('#user-name'),
  userRole: document.querySelector('#user-role'),
  welcome: document.querySelector('#welcome-heading'),
  overviewRole: document.querySelector('#overview-role'),
  overviewPermissions: document.querySelector('#overview-permissions'),
  permissionChips: document.querySelector('#permission-chips'),
  businessDate: document.querySelector('#business-date'),
  liveDate: document.querySelector('#live-date'),
  liveTime: document.querySelector('#live-time'),
  connection: document.querySelector('#connection-status'),
  itemsCount: document.querySelector('#items-count'),
  suppliersCount: document.querySelector('#suppliers-count'),
  customersCount: document.querySelector('#customers-count'),
  navigation: document.querySelector('#main-navigation'),
  toast: document.querySelector('#toast'),
};

const state = {
  user: null,
  bootstrap: null,
  itemsModule: null,
  partiesModule: null,
  serverClockOffset: 0,
  toastTimer: null,
};

const dateFormatter = new Intl.DateTimeFormat('en-LK', {
  timeZone: 'Asia/Colombo',
  weekday: 'short',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const timeFormatter = new Intl.DateTimeFormat('en-LK', {
  timeZone: 'Asia/Colombo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const shortDateFormatter = new Intl.DateTimeFormat('en-LK', {
  timeZone: 'Asia/Colombo',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const hourFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Colombo',
  hour: 'numeric',
  hourCycle: 'h23',
});

function currentServerTime() {
  return new Date(Date.now() + state.serverClockOffset);
}

function updateClock() {
  const now = currentServerTime();
  elements.liveDate.textContent = dateFormatter.format(now);
  elements.liveTime.textContent = timeFormatter.format(now);
  elements.businessDate.textContent = shortDateFormatter.format(now);

  if (state.user) {
    const hour = Number(hourFormatter.format(now));
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    elements.welcome.textContent = `${greeting}, ${state.user.fullName.split(' ')[0]}.`;
  }
}

async function synchronizeClock() {
  try {
    const health = await api('/api/health');
    const serverEpoch = new Date(`${health.time.replace(' ', 'T')}+05:30`).getTime();
    if (Number.isFinite(serverEpoch)) state.serverClockOffset = serverEpoch - Date.now();
    if (elements.connection) elements.connection.textContent = 'Online on LAN';
  } catch {
    // Continue with the browser clock; the next five-minute sync retries.
    if (elements.connection) elements.connection.textContent = 'Clock sync pending';
  }
  updateClock();
}

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join('');
}

function showView(view) {
  elements.loading.hidden = view !== 'loading';
  elements.login.hidden = view !== 'login';
  elements.app.hidden = view !== 'app';
}

function showLogin(message = '') {
  showView('login');
  elements.loginError.textContent = message;
  elements.loginError.hidden = !message;
  document.title = 'NANDANA STORES ERP · Sign in';
  requestAnimationFrame(() => elements.username.focus());
}

function notify(message, isError = false) {
  clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast${isError ? ' error' : ''}`;
  elements.toast.hidden = false;
  state.toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 3600);
}

function hasPermission(code) {
  return state.user?.permissions.includes(code);
}

async function refreshSummary() {
  const tasks = [];
  if (hasPermission('items.view')) {
    tasks.push(api('/api/items?limit=1').then((result) => {
      elements.itemsCount.textContent = String(result.page.total);
    }));
  }
  if (hasPermission('suppliers.manage')) {
    tasks.push(api('/api/suppliers?limit=1').then((result) => {
      elements.suppliersCount.textContent = String(result.page.total);
    }));
  }
  if (hasPermission('customers.manage')) {
    tasks.push(api('/api/customers?limit=1').then((result) => {
      elements.customersCount.textContent = String(result.page.total);
    }));
  }
  await Promise.allSettled(tasks);
}

function configurePermissions() {
  document.querySelectorAll('[data-permission]').forEach((element) => {
    element.hidden = !hasPermission(element.dataset.permission);
  });
  document.querySelectorAll('[data-summary-permission]').forEach((element) => {
    element.hidden = !hasPermission(element.dataset.summaryPermission);
  });
}

async function navigate(pageName) {
  const button = elements.navigation.querySelector(`[data-page="${pageName}"]`);
  if (!button || button.hidden) return;

  document.querySelectorAll('.page').forEach((page) => {
    page.hidden = page.id !== `page-${pageName}`;
    page.classList.toggle('active-page', !page.hidden);
  });
  document.querySelectorAll('.nav-button').forEach((navButton) => {
    navButton.classList.toggle('active', navButton === button);
  });

  try {
    if (pageName === 'items') await state.itemsModule.activate();
    if (pageName === 'suppliers') await state.partiesModule.activateSuppliers();
    if (pageName === 'customers') await state.partiesModule.activateCustomers();
    window.location.hash = pageName === 'overview' ? '' : pageName;
  } catch (error) {
    notify(error.message, true);
  }
}

function renderSignedIn(bootstrap) {
  state.bootstrap = bootstrap;
  state.user = bootstrap.user;
  const { user } = bootstrap;

  elements.userAvatar.textContent = initials(user.fullName);
  elements.userName.textContent = user.fullName;
  elements.userRole.textContent = user.role.name;
  elements.overviewRole.textContent = user.role.name;
  elements.overviewPermissions.textContent = `${user.permissions.length} server-granted permissions for @${user.username}.`;
  elements.permissionChips.replaceChildren(
    ...user.permissions.slice(0, 12).map((code) => {
      const chip = document.createElement('span');
      chip.textContent = code;
      return chip;
    }),
  );

  configurePermissions();
  state.itemsModule = createItemsModule({ user, notify, onChanged: refreshSummary });
  state.partiesModule = createPartiesModule({ notify, onChanged: refreshSummary });
  document.title = `${bootstrap.settings.business_name || 'NANDANA STORES'} · ERP`;
  showView('app');
  updateClock();
  refreshSummary();

  const requestedPage = window.location.hash.slice(1);
  navigate(['items', 'suppliers', 'customers'].includes(requestedPage) ? requestedPage : 'overview');
}

async function loadApplication() {
  const bootstrap = await api('/api/bootstrap');
  renderSignedIn(bootstrap);
}

async function restoreSession() {
  showView('loading');
  try {
    await api('/api/me');
    await loadApplication();
  } catch (error) {
    if (error.status === 401) showLogin();
    else showLogin(`Could not reach the ERP server: ${error.message}`);
  }
}

elements.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  elements.loginError.hidden = true;
  elements.loginButton.disabled = true;
  elements.loginButton.textContent = 'Signing in…';
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: elements.username.value,
        password: elements.password.value,
      }),
    });
    elements.password.value = '';
    await loadApplication();
  } catch (error) {
    elements.loginError.textContent = error.message;
    elements.loginError.hidden = false;
    elements.password.select();
  } finally {
    elements.loginButton.disabled = false;
    elements.loginButton.textContent = 'Sign in securely';
  }
});

elements.togglePassword.addEventListener('click', () => {
  const show = elements.password.type === 'password';
  elements.password.type = show ? 'text' : 'password';
  elements.togglePassword.textContent = show ? 'Hide' : 'Show';
});

document.querySelectorAll('[data-login]').forEach((button) => {
  button.addEventListener('click', () => {
    const [username, password] = button.dataset.login.split('|');
    elements.username.value = username;
    elements.password.value = password;
    elements.loginButton.focus();
  });
});

elements.navigation.addEventListener('click', (event) => {
  const button = event.target.closest('[data-page]');
  if (button) navigate(button.dataset.page);
});

elements.logout.addEventListener('click', async () => {
  elements.logout.disabled = true;
  try {
    await api('/api/logout', { method: 'POST' });
  } catch (error) {
    if (error.status !== 401) notify(error.message, true);
  }
  window.location.reload();
});

document.querySelectorAll('[data-close-dialog]').forEach((button) => {
  button.addEventListener('click', () => button.closest('dialog').close());
});

document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
});

window.addEventListener('auth:expired', () => {
  // During initial /api/me restoration a 401 simply means "show login".
  // Reload only when an already-open authenticated workspace loses its session.
  if (elements.app.hidden) return;
  window.location.reload();
});

updateClock();
synchronizeClock();
setInterval(updateClock, 1000);
setInterval(synchronizeClock, 5 * 60 * 1000);
restoreSession();
