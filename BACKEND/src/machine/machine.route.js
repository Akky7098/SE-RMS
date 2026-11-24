const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { getConnection, getStatus, getData, getCsv, getProbe, getMonitor } = require('./machine.controller');
const router = express.Router();
function monitorAccess(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const key = process.env.PLC_MONITOR_TOKEN || '';
  if (key.length < 24) return res.status(503).json({ success: false, message: 'Configure PLC_MONITOR_TOKEN with at least 24 characters in the backend environment.' });
  const provided = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const expectedHash = crypto.createHash('sha256').update(key).digest();
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  if (!crypto.timingSafeEqual(expectedHash, providedHash)) return res.status(401).json({ success: false, message: 'Enter the correct PLC monitor access key.' });
  next();
}
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/monitor', getMonitor);
router.get('/monitor.js', (req, res) => res.sendFile(path.join(__dirname, 'machine.monitor.js')));
router.get('/monitor.css', (req, res) => res.sendFile(path.join(__dirname, 'machine.monitor.css')));
router.get('/overview', (req, res) => {
  if (req.path.endsWith('/')) return res.redirect(302, `${req.baseUrl}/overview`);
  const html = require('fs').readFileSync(path.join(__dirname, 'machine.overview.html'), 'utf8');
  res.type('html').send(html.replaceAll('__MACHINE_BASE__', req.baseUrl));
});
router.get('/overview.js', (req, res) => res.sendFile(path.join(__dirname, 'machine.overview.browser.js')));
router.get('/presentation.js', (req, res) => res.sendFile(path.join(__dirname, 'machine.presentation.js')));
router.get('/overview.css', (req, res) => res.sendFile(path.join(__dirname, 'machine.overview.css')));
// ERP login is separate from the engineering monitor token.
router.get('/erp-data', require('../middleware/auth.middleware').authenticate, async (req, res, next) => {
  try {
    const roles = [req.user.role, req.user.systemRole];
    if (!roles.includes('SUPER_ADMIN')) {
      return res.status(403).json({ success: false, message: 'Management access required.' });
    }
    const recorded = process.env.PLC_DATA_SOURCE === 'database';
    const overview = await (recorded
      ? require('./machine.telemetry').overview()
      : require('./machine.overview').sample({ record: false }));
    // Do not disclose network settings, diagnostic payloads or credentials.
    const clean = sample => ({
      timestamp: sample.timestamp,
      quality: sample.quality,
      mappingConfirmed: sample.mappingConfirmed,
      rows: (sample.rows || []).map(row => ({
        id: row.id, value: row.quality === 'GOOD' ? row.value : null,
        rawWords: row.rawWords, quality: row.quality, sampledAt: row.sampledAt
      }))
    });
    res.json({ success: true, data: {
      live: clean(overview.live), history: overview.history.filter(sample => ['GOOD', 'PARTIAL'].includes(sample.quality)).map(clean),
      message: overview.live.message || null,
      recordingError: overview.recording?.error || null
    } });
  } catch (error) { next(error); }
});
router.get('/overview-data', monitorAccess, async (req, res, next) => {
  try {
    const recorded = process.env.PLC_DATA_SOURCE === 'database' || req.query.source === 'database';
    res.json({ success: true, data: await (recorded ? require('./machine.telemetry').overview() : require('./machine.overview').sample()) });
  }
  catch (error) { next(error); }
});
router.get('/collector-status', monitorAccess, async (req, res, next) => {
  try {
    const overview = await require('./machine.telemetry').overview();
    res.json({ success: true, data: { source: 'database', sampleAt: overview.live.timestamp, ...overview.recording } });
  } catch (error) { next(error); }
});
router.get('/history.csv', monitorAccess, async (req, res, next) => {
  try {
    const history = await require('./machine.overview').history();
    const { csvCell } = require('./machine.controller');
    const rows = [['Sample time', 'Signal', 'Decoded value (unverified unless mapping confirmed)', 'Raw words', 'Quality', 'Mapping confirmed', 'Error']];
    for (const sample of history) for (const row of sample.rows) rows.push([row.sampledAt || sample.timestamp, row.id, row.value, row.rawWords.join(' '), row.quality, sample.mappingConfirmed, row.error]);
    res.set('Content-Disposition', 'attachment; filename="machine-recorded-history.csv"');
    res.type('text/csv').send(rows.map(row => row.map(csvCell).join(',')).join('\r\n'));
  } catch (error) { next(error); }
});
router.post('/disconnect', monitorAccess, (req, res) => {
  require('./plc.protocol').closeConnections();
  res.json({ success: true });
});
router.get('/connection', monitorAccess, getConnection);
router.get('/diagnostics', monitorAccess, (req, res) => res.json({ success: true, data: require('./plc.diagnostics').snapshot() }));
router.get('/status', monitorAccess, getStatus);
router.get('/probe', monitorAccess, getProbe);
router.get('/data', monitorAccess, getData);
router.get('/data.csv', monitorAccess, getCsv);
module.exports = router;
module.exports.monitorAccess = monitorAccess;
