const path = require('path');
const express = require('express');
const helmet = require('helmet');

function createMonitorApp() {
  const app = express();
  app.disable('x-powered-by');
  // Safari can upgrade localhost assets to HTTPS with Helmet's default directive.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  app.use('/api/machine', require('./machine.route'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  });
  return app;
}

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
  const port = Number(process.env.PLC_MONITOR_PORT || 5001);
  const host = process.env.PLC_MONITOR_HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PLC_MONITOR_PORT must be an integer from 1 to 65535.');
    process.exitCode = 1;
  } else {
    if (require('net').isIP(host) !== 4) throw Error('PLC_MONITOR_HOST must be an IPv4 bind address');
    const databaseMode = process.env.PLC_DATA_SOURCE === 'database';
    if (databaseMode) {
      if (!process.env.MONGO_URI) throw Error('MONGO_URI is required for database view');
      require('mongoose').connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
        .then(() => console.log('[PLC-MONITOR] database.connected'))
        .catch(() => console.error('[PLC-MONITOR] database connection failed; check database access'));
    }
    const server = createMonitorApp().listen(port, host, () => {
      console.log(`PLC monitor: http://${host}:${port}/api/machine/overview${databaseMode ? '?source=database' : ''}`);
      console.log(databaseMode ? 'Database view: management reads do not contact the PLC.' : 'No ERP database required. No PLC reads until requested in the monitor.');
    });
    server.on('error', error => {
      console.error(`PLC monitor could not start: ${error.code || error.message}`);
      process.exitCode = 1;
    });
    const shutdown = () => {
      require('./plc.protocol').closeConnections();
      server.close();
      server.closeAllConnections();
      if (databaseMode) void require('mongoose').disconnect();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
}

module.exports = { createMonitorApp };
