// Local protocol simulators only. No connection to any configured machine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const dgram = require('dgram');
const { readWords, wrapFins } = require('./plc.protocol');
const base = { ip: '127.0.0.1', timeout: 1000, sourceNode: 20, destinationNode: 10, sourceNetwork: 0, destinationNetwork: 0, destinationUnit: 0, unitId: 1 };
const tag = { area: 'D', address: 100, words: 2, functionCode: 3 };
function finsReply(request) {
  const result = Buffer.alloc(18);
  request.copy(result, 0, 0, 12); result[0] = 0xc0;
  result.set(request.subarray(6, 9), 3); result.set(request.subarray(3, 6), 6);
  result.writeUInt32BE(42, 14);
  return result;
}
test('actual loopback Modbus transport reads a fragmented register reply', async t => {
  const server = net.createServer(socket => {
    let bytes = Buffer.alloc(0);
    socket.on('data', chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length < 12) return;
      assert.equal(bytes[7], 3);
      const result = Buffer.alloc(13); bytes.copy(result, 0, 0, 8);
      result.writeUInt16BE(7, 4); result[8] = 4; result.writeUInt32BE(42, 9);
      socket.write(result.subarray(0, 5)); setImmediate(() => socket.end(result.subarray(5)));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const value = await readWords({ ...base, protocol: 'MODBUS_TCP', port: server.address().port }, tag);
  assert.equal(value.readUInt32BE(), 42);
});
test('actual loopback FINS/TCP transport negotiates nodes and reads memory', async t => {
  const server = net.createServer(socket => {
    let bytes = Buffer.alloc(0);
    socket.on('data', chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      while (bytes.length >= 8 && bytes.length >= bytes.readUInt32BE(4) + 8) {
        const size = bytes.readUInt32BE(4) + 8, request = bytes.subarray(0, size);
        bytes = bytes.subarray(size);
        if (request.readUInt32BE(8) === 0) {
          const nodes = Buffer.alloc(8); nodes.writeUInt32BE(20); nodes.writeUInt32BE(10, 4);
          socket.write(wrapFins(nodes, 1));
        } else {
          assert.equal(request.subarray(26, 28).toString('hex'), '0101');
          socket.end(wrapFins(finsReply(request.subarray(16))));
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const value = await readWords({ ...base, protocol: 'FINS_TCP', port: server.address().port }, tag);
  assert.equal(value.readUInt32BE(), 42);
});
test('actual loopback FINS/UDP transport reads a matching datagram', async t => {
  const server = dgram.createSocket('udp4');
  server.on('message', (message, remote) => server.send(finsReply(message), remote.port, remote.address));
  await new Promise(resolve => server.bind(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const value = await readWords({ ...base, protocol: 'FINS_UDP', port: server.address().port }, tag);
  assert.equal(value.readUInt32BE(), 42);
});
