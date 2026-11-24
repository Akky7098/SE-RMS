// Run from BACKEND: node src/machine/plc.diagnose.js
// No ERP server/database required. One attempt only; never writes PLC memory.
require('dotenv').config({ path: require('path').join(__dirname, '../../.env'), quiet: true });
process.env.PLC_TRACE_PROTOCOL = 'true';
const { loadConfig, decodeWords } = require('./plc.config');
const { readWords, closeConnections } = require('./plc.protocol');
const { snapshot, log } = require('./plc.diagnostics');
(async () => {
  const config = loadConfig();
  log('network.interfaces', { interfaces: snapshot().interfaces });
  if (!config.enabled || config.errors.length || !config.tags.length) {
    log('configuration.invalid', { enabled: config.enabled, errors: config.errors });
    process.exitCode = 1;
    return;
  }
  log('configuration.ready', { ip: config.ip, port: config.port, protocol: config.protocol,
    unitId: config.unitId, tags: config.tags.length });
  try {
    for (const tag of config.tags) {
      const bytes = await readWords({ ...config, reuseConnection: true, timeout: Math.max(config.timeout, 5000) }, tag);
      log('register.decoded', { id: tag.id, address: tag.address, ...decodeWords(bytes, tag) });
    }
    log('complete', { message: 'All mapped registers read successfully. Verify meanings against the machine.' });
  } catch (error) {
    log('stopped', { code: error.code, message: error.message, diagnostics: error.diagnostics });
    process.exitCode = 1;
  } finally { closeConnections(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
