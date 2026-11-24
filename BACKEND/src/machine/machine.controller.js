const path = require('path');
const fs = require('fs');
const service = require('./machine.service');
const getStatus = async (req, res, next) => {
  try { res.json({ success: true, data: await service.getMachineStatus() }); } catch (error) { next(error); }
};
const getData = async (req, res, next) => {
  try { res.json({ success: true, data: await service.getMachineData() }); } catch (error) { next(error); }
};
const csvCell = value => {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
const getCsv = async (req, res, next) => {
  try {
    const data = await service.getMachineData();
    const rows = [['ID', 'Signal', 'Vendor reference', 'Wire address', 'Type', 'Value', 'Unit', 'Raw words', 'Word order', 'Alternative word order', 'Alternative value', 'Quality', 'Sampled at', 'Error'], ...data.rows.map(row => [row.id, row.label, row.sourceReference, row.address, row.type, row.value, row.unit, row.rawWords.join(' '), row.wordOrder, row.alternateWordOrder, row.alternateValue, row.quality, row.sampledAt, row.error])];
    res.set('Content-Disposition', 'attachment; filename="plc-readings.csv"');
    res.type('text/csv').send(rows.map(row => row.map(csvCell).join(',')).join('\r\n'));
  } catch (error) { next(error); }
};
const getProbe = async (req, res) => {
  try { res.json({ success: true, data: await service.getRegisterProbe(req.query) }); }
  catch (error) { res.status(error.statusCode || 502).json({ success: false, message: error.message }); }
};
const getMonitor = (req, res) => {
  if (req.path.endsWith('/')) return res.redirect(302, `${req.baseUrl}/monitor`);
  res.set('X-PLC-Monitor-Version', '3');
  const html = fs.readFileSync(path.join(__dirname, 'machine.html'), 'utf8');
  res.type('html').send(html.replaceAll('__MACHINE_BASE__', req.baseUrl));
};
module.exports = { getStatus, getData, getCsv, getProbe, getMonitor, csvCell };

module.exports.getConnection = async (req, res, next) => {
  try { res.json({ success: true, data: await require('./plc.connection').testConnection() }); }
  catch (error) { next(error); }
};
