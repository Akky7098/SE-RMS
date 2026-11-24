const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { loadConfig, decodeWords } = require('./plc.config');
const { createMachineService } = require('./machine.service');
const { finsRequest, parseFins, wrapFins } = require('./plc.protocol');
const { monitorAccess } = require('./machine.route');
const { csvCell } = require('./machine.controller');
const tag = { id: 'count', label: 'Count', area: 'D', address: 100, type: 'UINT32', words: 2, functionCode: 3, unit: 'pieces' };
const config = { enabled: true, errors: [], tags: [tag], protocol: 'FINS_TCP', ip: '192.0.2.10', port: 9600, timeout: 500, pollMs: 1000, maxReadMs: 2000, sourceNode: 20, destinationNode: 10, sourceNetwork: 0, destinationNetwork: 0, destinationUnit: 0, unitId: 1 };
function finsReply(request, value = Buffer.from('0000002a', 'hex')) {
  const frame = Buffer.alloc(14 + value.length);
  request.copy(frame, 0, 0, 12);
  frame[0] = 0xc0;
  frame.set(request.subarray(6, 9), 3);
  frame.set(request.subarray(3, 6), 6);
  value.copy(frame, 14);
  return frame;
}
function withMapping(tags, action, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'plc-test-'));
  const file = path.join(directory, 'map.json');
  fs.writeFileSync(file, JSON.stringify({ machineName: 'Test machine', tags }));
  try { return action(loadConfig({ PLC_ENABLED: 'true', PLC_PROTOCOL: 'FINS_TCP', PLC_IP: '192.0.2.10', PLC_MAPPING_FILE: file, ...extra })); }
  finally { fs.rmSync(directory, { recursive: true }); }
}
test('configuration validates mapping and defaults to disabled', () => {
  assert.equal(loadConfig({}).enabled, false);
  withMapping([tag], result => assert.equal(result.errors.length, 0));
});
test('unconfirmed address, invalid bit, write function and missing UDP nodes are rejected', () => {
  withMapping([{ ...tag, address: null }], result => assert.match(result.errors.join(), /cannot be null/));
  withMapping([{ ...tag, type: 'BOOL', bit: 16 }], result => assert(result.errors.length));
  withMapping([{ ...tag, functionCode: 6 }], result => assert.match(result.errors.join(), /only Modbus read/), { PLC_PROTOCOL: 'MODBUS_TCP' });
  withMapping([tag], result => assert.match(result.errors.join(), /nonzero/), { PLC_PROTOCOL: 'FINS_UDP' });
});
test('duplicates and oversized maps are rejected', () => {
  withMapping([tag, tag], result => assert(result.errors.length));
  withMapping(Array(41).fill(tag), result => assert(result.errors.length));
});
test('decodes signed values, word/byte order, float, scaling and bits', () => {
  assert.equal(decodeWords(Buffer.from('ffff','hex'), { type: 'INT16' }).value, -1);
  assert.equal(decodeWords(Buffer.from('002a0000','hex'), { type: 'UINT32', wordOrder: 'LSW_FIRST' }).value, 42);
  assert.equal(decodeWords(Buffer.from('2a00','hex'), { type: 'UINT16', byteOrder: 'LE', scale: 0.1 }).value, 4.2);
  assert.equal(decodeWords(Buffer.from('3fc00000','hex'), { type: 'FLOAT32' }).value, 1.5);
  assert.equal(decodeWords(Buffer.from('0008','hex'), { type: 'BOOL', bit: 3 }).value, true);
  assert.throws(() => decodeWords(Buffer.from('7fc00000','hex'), { type: 'FLOAT32' }), /not finite/);
});
test('FINS emits only memory read 0101 and checks identity, addresses and end code', () => {
  const request = finsRequest(config, tag, 5);
  assert.equal(request.subarray(10, 12).toString('hex'), '0101');
  assert.equal(parseFins(finsReply(request), request, 2).readUInt32BE(), 42);
  const badSid = finsReply(request); badSid[9]++;
  assert.throws(() => parseFins(badSid, request, 2), /service ID/);
  const badNode = finsReply(request); badNode[4]++;
  assert.throws(() => parseFins(badNode, request, 2), /address mismatch/);
  const denied = finsReply(request); denied.writeUInt16BE(0x1103, 12);
  assert.throws(() => parseFins(denied, request, 2), /1103/);
});
test('disabled and invalid configurations perform no reads', async () => {
  const reader = () => assert.fail('PLC must not be contacted');
  assert.equal((await createMachineService(() => ({ ...config, enabled: false }), reader).getMachineData()).quality, 'NOT_READY');
  assert.equal((await createMachineService(() => ({ ...config, errors: ['bad config'] }), reader).getMachineData()).quality, 'NOT_READY');
});
test('status checks are passive, concurrent polling coalesces, and results are rate limited', async () => {
  let count = 0;
  const service = createMachineService(() => config, async () => { count++; return Buffer.from('0000002a','hex'); });
  await service.getMachineStatus(); assert.equal(count, 0);
  const results = await Promise.all([service.getMachineData(), service.getMachineData()]);
  assert.equal(count, 1); assert.equal(results[0].rows[0].value, 42);
  assert.equal((await service.getMachineData()).cached, true); assert.equal(count, 1);
});
test('read errors never become zero or retained GOOD values', async () => {
  const service = createMachineService(() => config, async () => { throw Error('Connection refused'); });
  const data = await service.getMachineData();
  assert.equal(data.dataReadable, false); assert.equal(data.rows[0].value, null);
  assert.equal(data.rows[0].quality, 'BAD'); assert.equal(data.rows[0].sampledAt, null);
});
test('monitor endpoints fail closed without a key or with a wrong key', () => {
  const before = process.env.PLC_MONITOR_TOKEN;
  const res = { set() {}, status(code) { this.code = code; return this; }, json() {} };
  delete process.env.PLC_MONITOR_TOKEN;
  monitorAccess({ headers: {} }, res, () => assert.fail()); assert.equal(res.code, 503);
  process.env.PLC_MONITOR_TOKEN = 'x'.repeat(32);
  monitorAccess({ headers: { authorization: 'Bearer wrong' } }, res, () => assert.fail()); assert.equal(res.code, 401);
  let allowed = false;
  monitorAccess({ headers: { authorization: `Bearer ${'x'.repeat(32)}` } }, res, () => { allowed = true; });
  assert(allowed);
  if (before === undefined) delete process.env.PLC_MONITOR_TOKEN; else process.env.PLC_MONITOR_TOKEN = before;
});
test('CSV escapes formulas and quotes', () => {
  assert.equal(csvCell('=HYPERLINK("bad")'), '"\'=HYPERLINK(""bad"")"');
});
// Test wire parsing with simulated fragmented sockets; no live machine or network.
function simulatedProtocol(onWrite, udp = false) {
  class Socket extends EventEmitter {
    connect(port, host, callback) { queueMicrotask(callback); }
    destroy() {}
    write(bytes) {
      const response = onWrite(bytes);
      queueMicrotask(() => { this.emit('data', response.subarray(0, 5)); this.emit('data', response.subarray(5)); });
    }
  }
  const module = { exports: {} };
  const udpSocket = new EventEmitter();
  udpSocket.close = () => {};
  udpSocket.send = (request, port, host, callback) => { callback(); queueMicrotask(() => udpSocket.emit('message', onWrite(request), { address: host, port })); };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'plc.protocol.js'), 'utf8'), {
    require: name => name === 'net' ? { Socket } : name === 'dgram' ? { createSocket: () => udpSocket } : require(name),
    module, Buffer, setTimeout, clearTimeout
  });
  return module.exports;
}
test('FINS/TCP node negotiation and fragmented memory response decode correctly', async () => {
  const protocol = simulatedProtocol(request => {
    if (request.readUInt32BE(8) === 0) {
      const nodes = Buffer.alloc(8); nodes.writeUInt32BE(20, 0); nodes.writeUInt32BE(10, 4);
      return wrapFins(nodes, 1);
    }
    assert.equal(request.subarray(26, 28).toString('hex'), '0101');
    return wrapFins(finsReply(request.subarray(16)));
  });
  assert.equal((await protocol.readWords(config, tag)).readUInt32BE(), 42);
});
test('Modbus uses read function and verifies transaction and exception replies', async () => {
  const protocol = simulatedProtocol(request => {
    assert.equal(request[7], 3);
    const response = Buffer.alloc(13); request.copy(response, 0, 0, 8);
    response.writeUInt16BE(7, 4); response[8] = 4; response.writeUInt32BE(42, 9);
    return response;
  });
  assert.equal((await protocol.readWords({ ...config, protocol: 'MODBUS_TCP' }, tag)).readUInt32BE(), 42);
  const invalid = simulatedProtocol(request => { const response = Buffer.alloc(9); request.copy(response, 0, 0, 8); response.writeUInt16BE(3, 4); response[7] = 0x83; response[8] = 2; return response; });
  await assert.rejects(invalid.readWords({ ...config, protocol: 'MODBUS_TCP' }, tag), /exception 2/);
});
test('FINS/UDP reads only a matched remote response', async () => {
  const protocol = simulatedProtocol(request => finsReply(request), true);
  assert.equal((await protocol.readWords({ ...config, protocol: 'FINS_UDP' }, tag)).readUInt32BE(), 42);
});

test('silent TCP peers time out and release their socket', async () => {
  let destroyed = false;
  class Silent extends EventEmitter {
    connect(port, host, callback) { queueMicrotask(callback); }
    write() {}
    destroy() { destroyed = true; }
  }
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'plc.protocol.js'), 'utf8'), {
    require: name => name === 'net' ? { Socket: Silent } : require(name),
    module, Buffer, setTimeout, clearTimeout
  });
  await assert.rejects(module.exports.readWords({ ...config, timeout: 10, protocol: 'MODBUS_TCP' }, tag), /timed out/);
  assert(destroyed);
});
test('wrong Modbus transaction is not accepted as current machine data', async () => {
  const protocol = simulatedProtocol(request => {
    const frame = Buffer.alloc(13); request.copy(frame, 0, 0, 8);
    frame.writeUInt16BE((request.readUInt16BE(0) + 1) % 65536, 0);
    frame.writeUInt16BE(7, 4); frame[8] = 4;
    return frame;
  });
  await assert.rejects(protocol.readWords({ ...config, protocol: 'MODBUS_TCP' }, tag), /header/);
});
test('exhausted sample budget does not contact additional PLC addresses', async () => {
  const service = createMachineService(() => ({ ...config, maxReadMs: 0 }), () => assert.fail('No budget'));
  const data = await service.getMachineData();
  assert.equal(data.quality, 'BAD');
  assert.match(data.rows[0].error, /budget exhausted/);
});

test('raw probe reads a bounded range before signal mapping exists', async () => {
  let read;
  const service = createMachineService(() => ({ ...config, tags: [] }), async (cfg, request) => {
    read = request;
    return Buffer.from('002a1234ffff', 'hex');
  });
  const result = await service.getRegisterProbe({ address: '100', count: '3', area: 'D', functionCode: '3' });
  assert.equal(read.words, 3);
  assert.equal(read.address, 100);
  assert.deepEqual(result.rows.map(row => row.value), [42, 4660, 65535]);
  assert.equal(result.rows[1].rawHex, '1234');
  assert.equal(result.rows[0].label, 'Unmapped register');
});
test('probe rejects missing, excessive, overflowing and non-read requests without PLC contact', async () => {
  const service = createMachineService(() => ({ ...config, protocol: 'MODBUS_TCP' }), () => assert.fail('Invalid probe must not read'));
  for (const query of [
    { count: '1', functionCode: '3' },
    { address: '0', count: '17', functionCode: '3' },
    { address: '65535', count: '2', functionCode: '3' },
    { address: '0', count: '1', functionCode: '6' },
    { address: '-1', count: '1', functionCode: '3' },
    { address: '1.5', count: '1', functionCode: '3' }
  ]) await assert.rejects(service.getRegisterProbe(query), error => error.statusCode === 400);
});
test('raw probes fail closed when disabled and share the PLC polling rate limit', async () => {
  const disabled = createMachineService(() => ({ ...config, enabled: false }), () => assert.fail());
  await assert.rejects(disabled.getRegisterProbe({ address: '0', count: '1', area: 'D' }), error => error.statusCode === 422);
  const service = createMachineService(() => config, async () => Buffer.from('0001','hex'));
  const query = { address: '100', count: '1', area: 'D' };
  assert.equal((await service.getRegisterProbe(query)).rows[0].value, 1);
  assert.equal((await service.getRegisterProbe(query)).cached, true);
  await assert.rejects(service.getRegisterProbe({ ...query, address: '101' }), error => error.statusCode === 429);
});

 test('connection failure skips remaining tags without repeated network attempts', async () => {
  let calls = 0;
  const failure = Object.assign(Error('PLC connection timed out'), { code: 'PLC_CONNECT_TIMEOUT' });
  const service = createMachineService(() => ({ ...config, tags: [tag, { ...tag, id: 'second' }] }), async () => {
    calls++;
    throw failure;
  });
  const result = await service.getMachineData();
  assert.equal(calls, 1);
  assert.equal(result.rows[0].quality, 'BAD');
  assert.equal(result.rows[1].quality, 'SKIPPED');
  assert.equal(result.rows[1].value, null);
  assert.match(result.message, /connection timed out/);
});
