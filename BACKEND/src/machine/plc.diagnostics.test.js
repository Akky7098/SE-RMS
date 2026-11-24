const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { readWords } = require('./plc.protocol');
const { snapshot } = require('./plc.diagnostics');

test('invalid complete replies retain the rejected frame in diagnostics', async t => {
  let reply;
  const server = net.createServer(socket => socket.once('data', request => {
    reply = Buffer.alloc(11);
    request.copy(reply, 0, 0, 8);
    reply.writeUInt16BE(5, 4);
    reply[6] = 2; // Wrong unit ID: a complete frame must be rejected.
    reply[8] = 2;
    socket.end(reply);
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await assert.rejects(readWords({ protocol: 'MODBUS_TCP', ip: '127.0.0.1', port: server.address().port, unitId: 1, timeout: 500 }, { functionCode: 3, address: 5500, words: 1 }), error => {
    assert.equal(error.code, 'PLC_INVALID_RESPONSE');
    assert.equal(error.diagnostics.receivedBytes, reply.length);
    assert.equal(error.diagnostics.responseHex, reply.toString('hex'));
    return true;
  });
});

test('partial reply followed by close exposes received bytes and request correlation', async () => {
  const server = net.createServer(socket => socket.once('data', () => socket.end(Buffer.from('0001', 'hex'))));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(readWords({ protocol: 'MODBUS_TCP', ip: '127.0.0.1', port: server.address().port, unitId: 1, timeout: 500 }, { functionCode: 3, address: 5500, words: 2 }), error => {
      assert.equal(error.code, 'PLC_CONNECTION_CLOSED');
      assert.equal(error.diagnostics.connected, true);
      assert.equal(error.diagnostics.receivedBytes, 2);
      assert.equal(error.diagnostics.responseHex, '0001');
      assert(error.diagnostics.requestId);
      return true;
    });
    assert(snapshot().events.some(event => event.event === 'request.failed'));
  } finally { await new Promise(resolve => server.close(resolve)); }
});
