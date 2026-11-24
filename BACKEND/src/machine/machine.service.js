const { loadConfig, decodeWords } = require('./plc.config');
const { readWords } = require('./plc.protocol');
function createMachineService(configLoader = loadConfig, reader = readWords) {
  let cache = null;
  let flight = null;
  let flightKey = null;
  let lastReadAt = 0;
  async function limitedRead(key, config, operation) {
    if (flight) {
      if (flightKey === key) return flight;
      const error = Error('Another PLC read is in progress. Wait for it to finish.');
      error.statusCode = 409;
      throw error;
    }
    if (cache?.key === key && Date.now() - cache.created < config.pollMs) return { ...cache.data, cached: true };
    if (Date.now() - lastReadAt < config.pollMs) {
      const error = Error('PLC polling interval has not elapsed. Wait before reading another range.');
      error.statusCode = 429;
      throw error;
    }
    flightKey = key;
    lastReadAt = Date.now();
    flight = Promise.resolve().then(operation);
    try {
      const data = await flight;
      cache = { key, data, created: Date.now() };
      return data;
    } finally { flight = null; flightKey = null; }
  }
  const publicConfig = config => ({
    machineName: config.machineName || 'PLC commissioning',
    enabled: config.enabled, configured: config.enabled && !config.errors.length,
    plc: { manufacturer: 'OMRON', family: 'CP2E (confirm model)', ip: config.ip, protocol: config.protocol, port: config.port },
    connectionSettings: { unitId: config.unitId, addressOffset: config.addressOffset || 0, readFunction: config.readFunction, wordOrder: config.wordOrder, byteOrder: config.byteOrder },
    mappingConfirmed: Boolean(config.mappingConfirmed), mappingNotes: config.mappingNotes || [],
    mode: 'READ_ONLY', pollIntervalMs: config.pollMs || 5000,
    configurationErrors: config.errors,
    mappingCount: config.tags.length,
    mapping: config.tags.map(tag => ({ id: tag.id, label: tag.label, sourceReference: tag.sourceReference || null, sourceAddress: tag.sourceAddress, area: tag.area || null, address: tag.address, bit: tag.bit ?? null, type: tag.type, functionCode: tag.functionCode || null, unit: tag.unit, scale: tag.scale ?? 1, offset: tag.offset ?? 0, wordOrder: tag.wordOrder || 'MSW_FIRST', byteOrder: tag.byteOrder || 'BE' })),
    timestamp: new Date().toISOString()
  });
  async function getMachineStatus() {
    const config = configLoader();
    return { ...publicConfig(config), dataReadable: false, message: 'Configuration only. Press Start live reads to test actual memory reads.' };
  }
  async function getMachineData() {
    const config = configLoader();
    const key = JSON.stringify(config);
    if (!config.enabled || config.errors.length || !config.tags.length) return {
      ...publicConfig(config), dataReadable: false, quality: 'NOT_READY', rows: [],
      message: !config.enabled ? 'PLC reads are disabled. Confirm the vendor settings, then set PLC_ENABLED=true and restart the backend.' : config.errors.length ? 'Correct configuration errors before reading.' : 'Add the vendor-confirmed tags to plc.mapping.json. No sample addresses are enabled.'
    };
    return limitedRead(key, config, async () => {
      const rows = [];
      const started = Date.now();
      let transportFailure = null;
      for (const tag of config.tags) {
        const remaining = config.maxReadMs - (Date.now() - started);
        const row = { id: tag.id, label: tag.label, sourceReference: tag.sourceReference || null, address: config.protocol === 'MODBUS_TCP' ? `FC${tag.functionCode}:${tag.address}` : `${tag.area}${tag.address}${tag.type === 'BOOL' ? `.${tag.bit}` : ''}`, type: tag.type, unit: tag.unit, value: null, rawWords: [], quality: 'BAD', sampledAt: null, error: null };
        try {
          if (transportFailure) {
            row.quality = 'SKIPPED';
            throw transportFailure;
          }
          if (remaining < 100) throw Error('Sample time budget exhausted. Reduce mapping size or increase PLC_MAX_READ_MS.');
          const buffer = await reader({ ...config, reuseConnection: true, timeout: Math.min(remaining, config.timeout) }, tag);
          Object.assign(row, decodeWords(buffer, tag), { quality: 'GOOD', sampledAt: new Date().toISOString() });
          require('./plc.diagnostics').log('register.decoded', { id: tag.id, address: tag.address, value: row.value, rawWords: row.rawWords });
          if (tag.type === 'FLOAT32') {
            row.wordOrder = tag.wordOrder || 'MSW_FIRST';
            row.alternateWordOrder = row.wordOrder === 'LSW_FIRST' ? 'MSW_FIRST' : 'LSW_FIRST';
            try { row.alternateValue = decodeWords(buffer, { ...tag, wordOrder: row.alternateWordOrder }).value; }
            catch { row.alternateValue = null; }
          }
        } catch (error) {
          row.error = error.message;
          row.errorCode = error.code || null;
          row.networkCode = error.networkCode || null;
          row.diagnostics = error.diagnostics || null;
          if (['PLC_CONNECT_TIMEOUT', 'PLC_NETWORK_ERROR', 'PLC_RESPONSE_TIMEOUT', 'PLC_CONNECTION_CLOSED'].includes(error.code)) transportFailure = error;
        }
        rows.push(row);
      }
      const good = rows.filter(row => row.quality === 'GOOD').length;
      const data = { ...publicConfig(config), rows, cached: false, dataReadable: good === rows.length, quality: good === rows.length ? 'GOOD' : good ? 'PARTIAL' : 'BAD', successCount: good, durationMs: Date.now() - started, message: transportFailure ? transportFailure.message : `${good}/${rows.length} mapped values read successfully` };
      return data;
    });
  }
  async function getRegisterProbe(query) {
    const config = configLoader();
    if (!config.enabled || config.errors.length) {
      const error = Error('Enable and validate the PLC connection settings before probing. ' + config.errors.join('; '));
      error.statusCode = 422;
      throw error;
    }
    const decimal = (value, min, max, name) => {
      if (typeof value !== 'string' || !/^\d+$/.test(value)) throw Error(`${name} must be an explicit decimal integer`);
      const result = Number(value);
      if (!Number.isInteger(result) || result < min || result > max) throw Error(`${name} must be ${min}–${max}`);
      return result;
    };
    let tag;
    try {
      const address = decimal(query.address, 0, 65535, 'Start address');
      const words = decimal(query.count, 1, 16, 'Word count');
      if (address + words > 65536) throw Error('Read range exceeds address 65535');
      const area = String(query.area || '');
      if (config.protocol.startsWith('FINS') && !['D', 'CIO', 'W', 'H', 'A'].includes(area)) throw Error('Choose a supported FINS word area');
      const functionCode = config.protocol === 'MODBUS_TCP' ? decimal(query.functionCode, 3, 4, 'Read function') : 3;
      tag = { address, words, area, functionCode };
    } catch (error) { error.statusCode = 400; throw error; }
    const key = 'probe:' + JSON.stringify({ config, tag });
    return limitedRead(key, config, async () => {
      const buffer = await reader({ ...config, reuseConnection: true, timeout: Math.min(config.timeout, config.maxReadMs) }, tag);
      if (buffer.length !== tag.words * 2) throw Error('PLC returned a different word count');
      const sampledAt = new Date().toISOString();
      return { ...publicConfig(config), cached: false, quality: 'GOOD', dataReadable: true,
        message: `Read ${tag.words} raw words. These have no business meaning until the vendor confirms the mapping.`,
        rows: Array.from({ length: tag.words }, (_, index) => {
          const value = buffer.readUInt16BE(index * 2);
          return { id: `raw_${tag.address + index}`, label: 'Unmapped register', address: config.protocol === 'MODBUS_TCP' ? `FC${tag.functionCode}:${tag.address + index}` : `${tag.area}${tag.address + index}`, type: 'UINT16 (raw)', value, unit: '', rawWords: [value], rawHex: value.toString(16).padStart(4, '0').toUpperCase(), quality: 'GOOD', sampledAt, error: null };
        })
      };
    });
  }
  return { getMachineStatus, getMachineData, getRegisterProbe };
}
module.exports = { ...createMachineService(), createMachineService };
