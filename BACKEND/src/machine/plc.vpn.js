const { execFile } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);

// Routing is checked before every cloud sample. No shell interpolation or root required.
async function assertVpnRoute(config, env = process.env, execute = run) {
  const device = env.PLC_REQUIRE_VPN_INTERFACE;
  if (!device) return;
  if (!/^[a-zA-Z0-9_-]{1,15}$/.test(device)) throw Error('Invalid PLC_REQUIRE_VPN_INTERFACE');
  if (process.platform !== 'linux' && execute === run) throw Error('VPN collector mode requires Linux');
  const { stdout } = await execute('/usr/sbin/ip', ['-j', 'route', 'get', config.ip], { timeout: 3000, maxBuffer: 16384 });
  const route = JSON.parse(stdout)[0];
  if (!route || route.dev !== device || ['unreachable', 'blackhole', 'prohibit'].includes(route.type)) {
    throw Object.assign(Error(`PLC route must use ${device}; actual interface: ${route?.dev || 'none'}`), { code: 'PLC_VPN_ROUTE_UNAVAILABLE' });
  }
  return { interface: route.dev, source: route.prefsrc || route.src || null };
}
module.exports = { assertVpnRoute };
