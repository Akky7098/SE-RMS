const net = require('net');
const os = require('os');
const { loadConfig } = require('./plc.config');

// Connection only: no PLC commands or register requests are sent.
async function testConnection(config = loadConfig()) {
  const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, entries]) =>
    entries.filter(entry => entry.family === 'IPv4' && !entry.internal)
      .map(entry => ({ name, address: entry.address, netmask: entry.netmask }))
  );
  const base = { ip: config.ip, port: config.port, interfaces, checkedAt: new Date().toISOString(), registersRead: false };
  if (!net.isIPv4(config.ip || '') || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    return { ...base, connected: false, code: 'INVALID_ENDPOINT', message: 'Configure a valid PLC IPv4 address and port first.' };
  }
  if (config.protocol === 'FINS_UDP') {
    return { ...base, connected: false, code: 'UDP_NOT_TESTED', message: 'UDP has no connection handshake. This connection-only test supports TCP protocols.' };
  }
  return new Promise(resolve => {
    const socket = new net.Socket();
    const started = Date.now();
    let done = false;
    let timer;
    const finish = (connected, code, message) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({ ...base, connected, code, message, durationMs: Date.now() - started });
    };
    timer = setTimeout(() => finish(false, 'CONNECT_TIMEOUT', 'No TCP connection within 5 seconds. Check the route from the backend computer to the PLC. An HMI with two Ethernet ports may not bridge its Wi-Fi and PLC networks.'), 5000);
    socket.once('error', error => finish(false, error.code || 'NETWORK_ERROR', `TCP connection failed: ${error.code || 'NETWORK_ERROR'}. Check the PLC network, port and router settings.`));
    socket.connect(config.port, config.ip, () => finish(true, 'TCP_CONNECTED', 'TCP port is reachable. No registers were read. Start live reads to verify Modbus communication.'));
  });
}

module.exports = { testConnection };
