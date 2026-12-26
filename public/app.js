'use strict';

const elements = {
  pill: document.querySelector('#status-pill'),
  api: document.querySelector('#api-value'),
  database: document.querySelector('#database-value'),
  schema: document.querySelector('#schema-value'),
  time: document.querySelector('#time-value'),
  error: document.querySelector('#error-message'),
  retry: document.querySelector('#retry-button'),
};

async function checkSystem() {
  elements.pill.className = 'status-pill pending';
  elements.pill.textContent = 'Checking…';
  elements.error.hidden = true;
  elements.retry.disabled = true;

  try {
    const response = await fetch('/api/health', {
      headers: { Accept: 'application/json' },
    });
    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(result.message || 'The health check failed.');
    }

    const databaseReady = result.database.foreignKeys
      && result.database.journalMode.toLowerCase() === 'wal'
      && result.database.tableCount === 30;

    if (!databaseReady) {
      throw new Error('The API responded, but the database checks did not pass.');
    }

    elements.api.textContent = `${result.service} v${result.version}`;
    elements.database.textContent = `SQLite · ${result.database.journalMode.toUpperCase()} mode`;
    elements.schema.textContent = `${result.database.tableCount} tables · schema v${result.database.userVersion}`;
    elements.time.textContent = `${result.time} (${result.timezone})`;
    elements.pill.className = 'status-pill success';
    elements.pill.textContent = 'All checks passed';
  } catch (error) {
    elements.pill.className = 'status-pill error';
    elements.pill.textContent = 'Check failed';
    elements.error.textContent = `${error.message} Make sure “npm start” is still running.`;
    elements.error.hidden = false;
  } finally {
    elements.retry.disabled = false;
  }
}

elements.retry.addEventListener('click', checkSystem);
checkSystem();
