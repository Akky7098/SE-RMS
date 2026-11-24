const os = require('os');
const events = [];
function log(event, details = {}) {
  const record = { timestamp: new Date().toISOString(), event, ...details };
  events.push(record);
  if (events.length > 200) events.shift();
  if (process.env.PLC_TRACE_PROTOCOL === 'true' || event === 'request.failed') console.log('[PLC]', JSON.stringify(record));
  return record;
}
function snapshot() {
  return {
    interfaces: Object.entries(os.networkInterfaces()).flatMap(([name, entries]) =>
      entries.filter(i => i.family === 'IPv4' && !i.internal)
        .map(i => ({ name, address: i.address, netmask: i.netmask }))),
    events: events.slice()
  };
}
module.exports = { log, snapshot };
