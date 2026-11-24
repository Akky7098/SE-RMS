const fs = require('fs');
const path = require('path');
const net = require('net');
const AREAS = { D: 0x82, CIO: 0xb0, W: 0xb1, H: 0xb2, A: 0xb3 };
const TYPES = { BOOL: 1, UINT16: 1, INT16: 1, UINT32: 2, INT32: 2, FLOAT32: 2 };
function integer(value, fallback, min, max, name) {
  if (value === null) throw Error(`${name} cannot be null`);
  const result = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(result) || result < min || result > max) throw Error(`${name} must be ${min}–${max}`);
  return result;
}
function loadConfig(env = process.env) {
  const protocol = String(env.PLC_PROTOCOL || 'UNCONFIGURED').trim().toUpperCase();
  const enabled = env.PLC_ENABLED === 'true';
  const ip = String(env.PLC_IP || '').trim();
  const errors = [];
  if (enabled && !net.isIPv4(ip)) errors.push('Set PLC_IP to the vendor-confirmed IPv4 address');
  if (enabled && !['FINS_TCP', 'FINS_UDP', 'MODBUS_TCP'].includes(protocol)) errors.push('Set PLC_PROTOCOL to FINS_TCP, FINS_UDP or MODBUS_TCP');
  const config = { enabled, protocol, ip, errors, tags: [] };
  config.localAddress = String(env.PLC_LOCAL_ADDRESS || '').trim() || null;
  if (config.localAddress && !net.isIPv4(config.localAddress)) errors.push('PLC_LOCAL_ADDRESS must be a local IPv4 address');
  try {
    config.port = integer(protocol === 'MODBUS_TCP' ? env.PLC_MODBUS_PORT : env.PLC_FINS_PORT, protocol === 'MODBUS_TCP' ? 502 : 9600, 1, 65535, 'PLC port');
    config.timeout = integer(env.PLC_CONNECTION_TIMEOUT, 2000, 100, 15000, 'PLC_CONNECTION_TIMEOUT');
    config.pollMs = integer(env.PLC_POLL_INTERVAL_MS, 5000, 1000, 60000, 'PLC_POLL_INTERVAL_MS');
    config.maxReadMs = integer(env.PLC_MAX_READ_MS, 10000, 1000, 30000, 'PLC_MAX_READ_MS');
    config.unitId = integer(env.PLC_MODBUS_UNIT_ID, 1, 0, 255, 'PLC_MODBUS_UNIT_ID');
    config.addressOffset = integer(env.PLC_MODBUS_ADDRESS_OFFSET, 0, -65535, 65535, 'PLC_MODBUS_ADDRESS_OFFSET');
    config.readFunction = env.PLC_MODBUS_READ_FUNCTION ? integer(env.PLC_MODBUS_READ_FUNCTION, 3, 3, 4, 'PLC_MODBUS_READ_FUNCTION') : null;
    config.wordOrder = env.PLC_WORD_ORDER || null;
    config.byteOrder = env.PLC_BYTE_ORDER || null;
    if (config.wordOrder && !['MSW_FIRST', 'LSW_FIRST'].includes(config.wordOrder)) throw Error('PLC_WORD_ORDER must be MSW_FIRST or LSW_FIRST');
    if (config.byteOrder && !['BE', 'LE'].includes(config.byteOrder)) throw Error('PLC_BYTE_ORDER must be BE or LE');
    config.sourceNode = integer(env.PLC_FINS_SOURCE_NODE, 0, 0, 254, 'PLC_FINS_SOURCE_NODE');
    config.destinationNode = integer(env.PLC_FINS_DESTINATION_NODE, 0, 0, 254, 'PLC_FINS_DESTINATION_NODE');
    config.sourceNetwork = integer(env.PLC_FINS_SOURCE_NETWORK, 0, 0, 127, 'PLC_FINS_SOURCE_NETWORK');
    config.destinationNetwork = integer(env.PLC_FINS_DESTINATION_NETWORK, 0, 0, 127, 'PLC_FINS_DESTINATION_NETWORK');
    config.destinationUnit = integer(env.PLC_FINS_DESTINATION_UNIT, 0, 0, 255, 'PLC_FINS_DESTINATION_UNIT');
    if (enabled && protocol === 'FINS_UDP' && (!config.sourceNode || !config.destinationNode)) errors.push('FINS/UDP requires vendor-assigned nonzero source and destination nodes');
    const file = env.PLC_MAPPING_FILE ? path.resolve(env.PLC_MAPPING_FILE) : path.join(__dirname, 'plc.mapping.json');
    if (fs.statSync(file).size > 65536) throw Error('Mapping file exceeds 64 KB');
    const mapping = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(mapping.tags) || mapping.tags.length > 40) throw Error('Mapping requires a tags array with at most 40 entries');
    config.machineName = String(mapping.machineName || 'PLC commissioning').slice(0, 120);
    config.mappingConfirmed = mapping.mappingConfirmed === true;
    config.mappingNotes = Array.isArray(mapping.notes) ? mapping.notes.slice(0, 12).map(note => String(note).slice(0, 800)) : [];
    const ids = new Set();
    for (const originalTag of mapping.tags) {
      const tag = { ...originalTag };
      if (config.wordOrder) tag.wordOrder = config.wordOrder;
      if (config.byteOrder) tag.byteOrder = config.byteOrder;
      if (protocol === 'MODBUS_TCP' && config.readFunction) tag.functionCode = config.readFunction;
      if (tag.enabled === false) continue;
      if (!/^[a-zA-Z0-9_-]{1,50}$/.test(tag.id || '') || ids.has(tag.id)) throw Error('Each enabled tag requires a unique id');
      ids.add(tag.id);
      if (!TYPES[tag.type]) throw Error(`${tag.id}: unsupported type`);
      const sourceAddress = integer(tag.address, -1, 0, 65535, `${tag.id} address`);
      const address = sourceAddress + (protocol === 'MODBUS_TCP' ? config.addressOffset : 0);
      integer(address, -1, 0, 65535, `${tag.id} effective wire address`);
      if (address + TYPES[tag.type] > 65536) throw Error(`${tag.id}: address range exceeds 65535`);
      if (protocol.startsWith('FINS') && !Object.hasOwn(AREAS, tag.area)) throw Error(`${tag.id}: area must be D, CIO, W, H or A`);
      if (protocol === 'MODBUS_TCP' && ![3, 4].includes(tag.functionCode)) throw Error(`${tag.id}: only Modbus read functions 3 and 4 are supported`);
      if (tag.type === 'BOOL') integer(tag.bit, -1, 0, 15, `${tag.id} bit`);
      if (tag.wordOrder && !['MSW_FIRST', 'LSW_FIRST'].includes(tag.wordOrder)) throw Error(`${tag.id}: invalid wordOrder`);
      if (tag.byteOrder && !['BE', 'LE'].includes(tag.byteOrder)) throw Error(`${tag.id}: invalid byteOrder`);
      if (!Number.isFinite(Number(tag.scale ?? 1)) || !Number.isFinite(Number(tag.offset ?? 0))) throw Error(`${tag.id}: invalid scale/offset`);
      if (tag.type === 'BOOL' && (Number(tag.scale ?? 1) !== 1 || Number(tag.offset ?? 0) !== 0)) throw Error(`${tag.id}: BOOL cannot be scaled`);
      config.tags.push({ ...tag, sourceAddress, address, words: TYPES[tag.type], label: String(tag.label || tag.id).slice(0, 100), unit: String(tag.unit || '').slice(0, 30) });
    }
  } catch (error) { errors.push(error.message); }
  return config;
}
function decodeWords(buffer, tag) {
  if (buffer.length !== TYPES[tag.type] * 2) throw Error('Register byte count does not match mapping');
  const words = [];
  for (let offset = 0; offset < buffer.length; offset += 2) words.push(tag.byteOrder === 'LE' ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset));
  const rawWords = [];
  for (let offset = 0; offset < buffer.length; offset += 2) rawWords.push(buffer.readUInt16BE(offset));
  if (tag.type === 'BOOL') return { value: Boolean((words[0] >>> tag.bit) & 1), rawWords };
  if (tag.wordOrder === 'LSW_FIRST') words.reverse();
  const normalized = Buffer.alloc(buffer.length);
  words.forEach((word, index) => normalized.writeUInt16BE(word, index * 2));
  const method = { UINT16: 'readUInt16BE', INT16: 'readInt16BE', UINT32: 'readUInt32BE', INT32: 'readInt32BE', FLOAT32: 'readFloatBE' }[tag.type];
  const rawValue = normalized[method](0);
  const value = rawValue * Number(tag.scale ?? 1) + Number(tag.offset ?? 0);
  if (!Number.isFinite(value)) throw Error('PLC value is not finite; check type and word order');
  return { value, rawValue, rawWords };
}
module.exports = { loadConfig, decodeWords, AREAS, TYPES };
