const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { loadConfig } = require('./plc.config');
const { createMachineService } = require('./machine.service');
const env = { PLC_ENABLED: 'true', PLC_PROTOCOL: 'MODBUS_TCP', PLC_IP: '192.168.250.1', PLC_MODBUS_PORT: '502', PLC_MODBUS_UNIT_ID: '1', PLC_MODBUS_READ_FUNCTION: '3', PLC_MODBUS_ADDRESS_OFFSET: '0', PLC_WORD_ORDER: 'LSW_FIRST', PLC_BYTE_ORDER: 'BE' };

test('vendor photo mapping preserves all nine addresses and documented types', () => {
  const config = loadConfig(env);
  assert.deepEqual(config.errors, []);
  assert.equal(config.tags.length, 9);
  assert.deepEqual(config.tags.map(tag => tag.address), [5500, 5502, 5508, 5510, 5518, 5520, 5522, 5524, 5526]);
  assert.deepEqual(config.tags.map(tag => tag.type), ['FLOAT32','FLOAT32','FLOAT32','FLOAT32','FLOAT32','FLOAT32','INT16','INT16','INT16']);
  assert(config.tags.every(tag => tag.functionCode === 3));
  assert.equal(config.mappingConfirmed, false);
  assert(config.mappingNotes.some(note => note.includes('does not confirm')));
});
test('address conversion and alternate vendor settings are configurable without losing source reference', () => {
  const config = loadConfig({ ...env, PLC_MODBUS_ADDRESS_OFFSET: '-1', PLC_MODBUS_READ_FUNCTION: '4', PLC_WORD_ORDER: 'MSW_FIRST' });
  assert.deepEqual(config.errors, []);
  assert.equal(config.tags[0].sourceReference, 'D5500');
  assert.equal(config.tags[0].sourceAddress, 5500);
  assert.equal(config.tags[0].address, 5499);
  assert(config.tags.every(tag => tag.functionCode === 4));
  assert.equal(config.tags[0].wordOrder, 'MSW_FIRST');
});
test('all nine vendor signals read and decode over local TCP using known simulator values', async t => {
  const expected = [250, 80, 12, 7, 18.5, 60, 25, 3, 1]; // Test fixtures, not live machine readings.
  const config = loadConfig(env);
  const words = new Map();
  config.tags.forEach((tag, index) => {
    const bytes = Buffer.alloc(tag.words * 2);
    if (tag.type === 'FLOAT32') {
      bytes.writeFloatBE(expected[index]);
      words.set(tag.address, bytes.readUInt16BE(2));
      words.set(tag.address + 1, bytes.readUInt16BE(0));
    } else { bytes.writeInt16BE(expected[index]); words.set(tag.address, bytes.readUInt16BE(0)); }
  });
  let reads = 0;
  let connections = 0;
  const sockets = new Set();
  const simulator = net.createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on('data', bytes => {
      pending = Buffer.concat([pending, bytes]);
      if (pending.length < 12) return;
      assert.equal(pending[7], 3, 'No write command is permitted');
      assert.equal(pending[6], 1);
      const address = pending.readUInt16BE(8), count = pending.readUInt16BE(10);
      assert(words.has(address));
      const reply = Buffer.alloc(9 + count * 2);
      pending.copy(reply, 0, 0, 8);
      reply.writeUInt16BE(3 + count * 2, 4); reply[8] = count * 2;
      for (let i = 0; i < count; i++) reply.writeUInt16BE(words.get(address + i), 9 + i * 2);
      reads++;
      pending = pending.subarray(12);
      socket.write(reply);
    });
  });
  await new Promise(resolve => simulator.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    for (const socket of sockets) socket.destroy();
    simulator.close(resolve);
  }));
  const simulatedConfig = { ...config, ip: '127.0.0.1', port: simulator.address().port };
  const service = createMachineService(() => simulatedConfig);
  const result = await service.getMachineData();
  assert.equal(result.quality, 'GOOD');
  assert.equal(reads, 9);
  assert.equal(connections, 1, "All nine reads must share one connection");
  assert.deepEqual(result.rows.map(row => row.value), expected);
  assert.equal(result.rows[0].sourceReference, 'D5500');
  assert.equal(result.rows[0].wordOrder, 'LSW_FIRST');
  assert.notEqual(result.rows[0].alternateValue, 250);
});
