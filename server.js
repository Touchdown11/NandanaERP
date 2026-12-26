'use strict';

const path = require('node:path');
const express = require('express');
const { databaseStatus, nowColombo, closeDatabase } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

app.get('/api/health', (_request, response) => {
  response.json({
    ok: true,
    service: 'NANDANA STORES ERP API',
    version: '0.1.0',
    time: nowColombo(),
    timezone: 'Asia/Colombo',
    database: databaseStatus(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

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
  console.error(`[${nowColombo()}]`, error);
  response.status(error.status || 500).json({
    error: error.code || 'INTERNAL_ERROR',
    message: error.status && error.status < 500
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
    console.log('NANDANA STORES ERP — Step 01');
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
