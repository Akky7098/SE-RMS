const path = require('path');
require('dotenv').config({ path: process.env.PLC_ENV_FILE || path.join(__dirname, '../../.env'), quiet: true });
const { assertVpnRoute } = require('./plc.vpn');
const config = require('./plc.config').loadConfig();
(async () => {
  if (config.errors.length) throw Error(config.errors.join('; '));
  if (!process.env.PLC_REQUIRE_VPN_INTERFACE) throw Error('Set PLC_REQUIRE_VPN_INTERFACE=wg-plc for VPN validation');
  const route = await assertVpnRoute(config);
  console.log(JSON.stringify({ stage: 'VPN_ROUTE_OK', endpoint: `${config.ip}:${config.port}`, ...route,
    note: 'Route verified only; no PLC reads were made. Verify a real GOOD sample next.' }));
})().catch(error => { console.error('[PLC-VPN]', error.message); process.exitCode = 1; });
