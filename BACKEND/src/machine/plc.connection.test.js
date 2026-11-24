const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { testConnection } = require('./plc.connection');

test('connection test opens TCP without sending register commands', async () => {
  let bytes = 0;
  const server = net.createServer(socket => {
    socket.on('data', data => { bytes += data.length; });
    socket.resume();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const result = await testConnection({ ip: '127.0.0.1', port: server.address().port, protocol: 'MODBUS_TCP' });
    assert.equal(result.connected, true);
    assert.equal(result.registersRead, false);
    assert.equal(bytes, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('invalid endpoint and UDP do not report a TCP connection', async () => {
  assert.equal((await testConnection({ ip: 'invalid', port: 502 })).code, 'INVALID_ENDPOINT');
  assert.equal((await testConnection({ ip: '127.0.0.1', port: 9600, protocol: 'FINS_UDP' })).code, 'UDP_NOT_TESTED');
});
