const net = require('net');
const dgram = require('dgram');
const crypto = require('crypto');
const diagnostics = require('./plc.diagnostics');
const { AREAS } = require('./plc.config');

function finsRequest(config, tag, sid, sourceNode = config.sourceNode, destinationNode = config.destinationNode) {
  const frame = Buffer.alloc(18);
  frame.set([0x80, 0, 2, config.destinationNetwork, destinationNode, config.destinationUnit, config.sourceNetwork, sourceNode, 0, sid, 1, 1]);
  frame[12] = AREAS[tag.area];
  frame.writeUInt16BE(tag.address, 13);
  frame[15] = 0; // Read whole words. BOOL selects a bit after decoding.
  frame.writeUInt16BE(tag.words, 16);
  return frame;
}
function parseFins(frame, request, words) {
  if (frame.length < 14 || !(frame[0] & 0x40) || frame[9] !== request[9] || frame[10] !== 1 || frame[11] !== 1) throw Error('Invalid FINS response or service ID');
  if (frame[4] !== request[7] || frame[7] !== request[4] || frame[5] !== request[8] || frame[8] !== request[5] || frame[3] !== request[6] || frame[6] !== request[3]) throw Error('FINS response address mismatch');
  const endCode = frame.readUInt16BE(12);
  if (endCode !== 0) throw Error(`PLC FINS error 0x${endCode.toString(16).padStart(4, '0')}`);
  if (frame.length !== 14 + words * 2) throw Error('Unexpected FINS response size');
  return frame.subarray(14);
}
function wrapFins(frame, command = 2) {
  const result = Buffer.alloc(16 + frame.length);
  result.write('FINS', 0);
  result.writeUInt32BE(8 + frame.length, 4);
  result.writeUInt32BE(command, 8);
  frame.copy(result, 16);
  return result;
}
function unwrapFins(frame, command) {
  if (frame.length < 16 || frame.toString('ascii', 0, 4) !== 'FINS' || frame.readUInt32BE(4) !== frame.length - 8 || frame.readUInt32BE(8) !== command) throw Error('Invalid FINS/TCP header');
  if (frame.readUInt32BE(12)) throw Error(`FINS/TCP error ${frame.readUInt32BE(12)}`);
  return frame.subarray(16);
}
// Modbus live reads share a connection; FINS handshakes remain per connection.
const connections = new Map();
function tcpSequence(config, initial, frameLength, receive) {
  return new Promise((resolve, reject) => {
    const reusable = config.protocol === 'MODBUS_TCP' && config.reuseConnection;
    const key = `${config.ip}:${config.port}:${config.unitId}`;
    let entry = reusable ? connections.get(key) : null;
    if (entry?.busy) return reject(Error('PLC connection already has an active request'));
    if (entry && entry.socket.destroyed) { connections.delete(key); entry = null; }
    const existing = Boolean(entry);
    const requestId = crypto.randomBytes(6).toString("hex");
    const started = Date.now();
    const trace = (event, details = {}) => diagnostics.log(event, { requestId, endpoint: key, ...details });
    trace("request.start", { protocol: config.protocol, reused: existing, requestHex: initial.toString("hex") });
    const socket = entry?.socket || new net.Socket();
    if (!entry) entry = { socket, busy: false };
    clearTimeout(entry.idleTimer);
    entry.busy = true;
    let data = Buffer.alloc(0);
    let receivedBytes = 0;
    let responsePreview = Buffer.alloc(0);
    let settled = false;
    let connected = existing;
    let localAddress = socket.localAddress || null;
    let localPort = socket.localPort || null;
    let requestWritten = false;
    let timer;
    const discard = () => {
      clearTimeout(entry.idleTimer);
      if (connections.get(key) === entry) connections.delete(key);
      socket.destroy();
    };
    const onError = cause => {
      const error = Error(`PLC network error at ${config.ip}:${config.port}: ${cause.code || 'CONNECTION_FAILED'}${cause.code === 'ECONNRESET' ? '. TCP connection was reset before a complete PLC reply. Check the PLC Modbus server and other clients; no database is involved.' : ''}`);
      error.code = 'PLC_NETWORK_ERROR';
      error.networkCode = cause.code;
      finish(error);
    };
    const onEnd = () => finish(Object.assign(Error('PLC or relay closed connection before a complete response'), { code: 'PLC_CONNECTION_CLOSED' }));
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('end', onEnd);
      socket.removeListener('close', onEnd);
      entry.busy = false;
      const diagnostic = { requestId, endpoint: key, durationMs: Date.now() - started, connected,
        localAddress: socket.localAddress || localAddress, localPort: socket.localPort || localPort,
        requestWritten, stage: !connected ? 'TCP_CONNECT' : !requestWritten ? 'REQUEST_SEND' : receivedBytes ? 'RESPONSE_VALIDATE' : 'WAITING_FOR_PLC_REPLY', receivedBytes,
        responseHex: responsePreview.toString('hex') };
      if (error) {
        error.code = error.code || 'PLC_INVALID_RESPONSE';
        error.diagnostics = diagnostic;
        trace('request.failed', { ...diagnostic, code: error.code, networkCode: error.networkCode, message: error.message });
      } else trace('request.success', { durationMs: diagnostic.durationMs, payloadHex: value.toString('hex') });
      if (error || !reusable) discard();
      else {
        connections.set(key, entry);
        entry.idleTimer = setTimeout(discard, 60000);
        entry.idleTimer.unref();
        socket.unref();
      }
      if (error) reject(error); else resolve(value);
    };
    const onData = chunk => {
      try {
        trace("response.chunk", { bytes: chunk.length, hex: chunk.subarray(0, 256).toString("hex") });
        receivedBytes += chunk.length;
        if (responsePreview.length < 256) responsePreview = Buffer.concat([responsePreview, chunk.subarray(0, 256 - responsePreview.length)]);
        data = Buffer.concat([data, chunk]);
        if (data.length > 65536) throw Error('PLC response exceeds safety limit');
        while (!settled) {
          const length = frameLength(data);
          if (length === null) return;
          if (length < 8 || length > 65536) throw Error('Invalid PLC frame length');
          if (data.length < length) return;
          const frame = data.subarray(0, length);
          data = data.subarray(length);
          const next = receive(frame);
          if (next.result) { finish(null, next.result); return; }
          send(next.send);
        }
      } catch (error) { finish(error); }
    };
    const send = bytes => {
      socket.write(bytes, error => {
        if (error) return onError(error);
        requestWritten = true;
        trace('request.written', { bytes: bytes.length, hex: bytes.toString('hex') });
      });
    };
    const armTimeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
      const error = Error(connected
        ? `PLC response timed out at ${config.ip}:${config.port}. TCP connected, but no complete reply arrived.`
        : `PLC connection timed out at ${config.ip}:${config.port}. Check the PLC network and relay.`);
      error.code = connected ? 'PLC_RESPONSE_TIMEOUT' : 'PLC_CONNECT_TIMEOUT';
      finish(error);
    }, config.timeout);
    };
    armTimeout();
    socket.on('error', onError);
    socket.on('end', onEnd);
    socket.on('close', onEnd);
    socket.on('data', onData);
    if (existing) { socket.ref(); send(initial); }
    else {
      if (reusable) {
        connections.set(key, entry);
        // Idle errors invalidate the socket and must never become unhandled events.
        socket.on('error', discard);
        socket.on('close', () => {
          clearTimeout(entry.idleTimer);
          if (connections.get(key) === entry) connections.delete(key);
        });
      }
      const onConnect = () => {
        connected = true;
        localAddress = socket.localAddress || null;
        localPort = socket.localPort || null;
        socket.setNoDelay?.(true);
        socket.setKeepAlive?.(true, 10000);
        trace('tcp.connected', { localAddress: socket.localAddress, localPort: socket.localPort });
        armTimeout(); // Give the response its full budget after connection establishment.
        send(initial);
      };
      if (config.localAddress) socket.connect({ port: config.port, host: config.ip, localAddress: config.localAddress }, onConnect);
      else socket.connect(config.port, config.ip, onConnect);
    }
  });
}
async function readFinsTcp(config, tag) {
  const node = Buffer.alloc(4);
  node.writeUInt32BE(config.sourceNode);
  const sid = crypto.randomInt(1, 256);
  let request;
  return tcpSequence(config, wrapFins(node, 0), data => {
    if (data.length < 8) return null;
    if (data.toString('ascii', 0, 4) !== 'FINS') throw Error('Not a FINS/TCP response');
    return data.readUInt32BE(4) + 8;
  }, frame => {
    if (!request) {
      const handshake = unwrapFins(frame, 1);
      if (handshake.length !== 8) throw Error('Invalid FINS node handshake');
      const source = handshake.readUInt32BE(0), destination = handshake.readUInt32BE(4);
      if (source < 1 || source > 254 || destination < 1 || destination > 254) throw Error('PLC returned invalid FINS nodes');
      if ((config.sourceNode && config.sourceNode !== source) || (config.destinationNode && config.destinationNode !== destination)) throw Error('FINS node handshake differs from configured nodes');
      request = finsRequest(config, tag, sid, source, destination);
      return { send: wrapFins(request) };
    }
    return { result: parseFins(unwrapFins(frame, 2), request, tag.words) };
  });
}
function readFinsUdp(config, tag) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const request = finsRequest(config, tag, crypto.randomInt(1, 256));
    let done = false;
    const finish = (error, data) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* Not yet bound. */ }
      if (error) reject(error); else resolve(data);
    };
    const timer = setTimeout(() => finish(Error('PLC UDP request timed out')), config.timeout);
    socket.on('error', error => finish(Error(`PLC UDP error: ${error.code || 'NETWORK_ERROR'}`)));
    socket.on('message', (message, remote) => {
      if (remote.address !== config.ip || remote.port !== config.port) return;
      try { finish(null, parseFins(message, request, tag.words)); } catch (error) { finish(error); }
    });
    socket.send(request, config.port, config.ip, error => { if (error) finish(error); });
  });
}
async function readModbus(config, tag) {
  const transaction = crypto.randomInt(0, 65536);
  const request = Buffer.alloc(12);
  request.writeUInt16BE(transaction, 0);
  request.writeUInt16BE(6, 4);
  request[6] = config.unitId;
  request[7] = tag.functionCode; // Only 03/04 allowed by config validation.
  request.writeUInt16BE(tag.address, 8);
  request.writeUInt16BE(tag.words, 10);
  return tcpSequence(config, request, data => data.length < 6 ? null : data.readUInt16BE(4) + 6, frame => {
    if (frame.length < 9 || frame.readUInt16BE(0) !== transaction || frame.readUInt16BE(2) !== 0 || frame[6] !== config.unitId) throw Error('Invalid Modbus response header');
    if (frame[7] === (tag.functionCode | 0x80)) {
      const description = { 1: 'Illegal function: confirm read function 03 or 04', 2: 'Illegal data address: confirm D-address to Modbus wire-address conversion/offset', 3: 'Illegal data value: confirm word count', 4: 'PLC server failure', 6: 'PLC is busy: increase polling interval', 10: 'Gateway path unavailable', 11: 'Gateway target did not respond: confirm unit ID' }[frame[8]] || 'Consult vendor exception table';
      throw Error(`PLC Modbus exception ${frame[8]} (${description})`);
    }
    if (frame[7] !== tag.functionCode || frame[8] !== tag.words * 2 || frame.length !== 9 + tag.words * 2) throw Error('Modbus function or byte count mismatch');
    return { result: frame.subarray(9) };
  });
}
async function readWords(config, tag) {
  if (config.protocol === 'FINS_TCP') return readFinsTcp(config, tag);
  if (config.protocol === 'FINS_UDP') return readFinsUdp(config, tag);
  if (config.protocol === 'MODBUS_TCP') return readModbus(config, tag);
  throw Error('Unsupported PLC protocol');
}
module.exports = { readWords, finsRequest, parseFins, wrapFins, unwrapFins };

module.exports.closeConnections = () => {
  for (const entry of connections.values()) {
    clearTimeout(entry.idleTimer);
    entry.socket.destroy();
  }
  connections.clear();
};
