'use strict';

const path = require('node:path');
const express = require('express');
const { databaseStatus, nowColombo, closeDatabase } = require('./db');
const { authRouter } = require('./routes/auth');
const { itemsRouter } = require('./routes/items');
const { partiesRouter } = require('./routes/parties');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', false);

app.use((request, response, next) => {
  response.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self'",
      "script-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
  });
  if (request.path.startsWith('/api/')) {
    response.set('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// Operational endpoint: intentionally returns no credentials or filesystem path.
app.get('/api/health', (_request, response) => {
  const database = databaseStatus();
  response.json({
    ok: true,
    service: 'NANDANA STORES ERP API',
    version: '0.3.0',
    time: nowColombo(),
    timezone: 'Asia/Colombo',
    database: {
      journalMode: database.journalMode,
      foreignKeys: database.foreignKeys,
      userVersion: database.userVersion,
      tableCount: database.tableCount,
    },
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

app.use('/api', authRouter);
app.use('/api', itemsRouter);
app.use('/api', partiesRouter);

// The browser application is served by the same process as the API. This keeps
// LAN deployment simple: all shop terminals use one address and one port.
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', (request, response) => {
  response.status(404).json({
    error: 'API_ROUTE_NOT_FOUND',
    message: `No API route exists for ${request.method} ${request.originalUrl}.`,
  });
});

app.use((error, request, response, _next) => {
  const status = Number(error.status) || 500;
  if (status >= 500) {
    console.error(`[${nowColombo()}]`, error);
  }

  response.status(status).json({
    error: error.code || (status === 400 ? 'INVALID_REQUEST' : 'INTERNAL_ERROR'),
    message: status < 500
      ? error.message
      : 'The server could not complete the request.',
    path: request.originalUrl,
  });
});

let server;

function startServer() {
  if (server) return server;

  server = app.listen(PORT, HOST, () => {
    console.log('');
    console.log('NANDANA STORES ERP — Step 03');
    console.log(`Server:   http://localhost:${PORT}`);
    console.log(`LAN bind: http://${HOST}:${PORT}`);
    console.log(`Database: ${databaseStatus().path}`);
    console.log('Press Ctrl+C to stop.');
    console.log('');
  });

  return server;
}

function shutdown(signal) {
  console.log(`\n${signal} received. Closing NANDANA STORES ERP...`);
  if (server) {
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
  } else {
    closeDatabase();
    process.exit(0);
  }
}

if (require.main === module) {
  startServer();
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { app, startServer };
