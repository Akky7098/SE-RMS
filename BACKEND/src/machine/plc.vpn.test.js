const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertVpnRoute } = require('./plc.vpn');

test('cloud reader requires the exact VPN interface and never changes routes', async () => {
  const execute = async (command, args) => {
    assert.equal(command, '/usr/sbin/ip');
    assert.deepEqual(args, ['-j', 'route', 'get', '192.168.250.1']);
    return { stdout: JSON.stringify([{ dev: 'wg-plc', prefsrc: '10.66.66.1' }]) };
  };
  assert.deepEqual(await assertVpnRoute({ ip: '192.168.250.1' }, { PLC_REQUIRE_VPN_INTERFACE: 'wg-plc' }, execute), { interface: 'wg-plc', source: '10.66.66.1' });
  await assert.rejects(assertVpnRoute({ ip: '192.168.250.1' }, { PLC_REQUIRE_VPN_INTERFACE: 'wg-plc' }, async () => ({ stdout: '[{"dev":"eth0"}]' })), /must use wg-plc/);
});
test('missing VPN route, invalid interface and command failures stop sampling', async () => {
  await assert.rejects(assertVpnRoute({ ip: '192.168.250.1' }, { PLC_REQUIRE_VPN_INTERFACE: 'wg-plc' }, async () => ({ stdout: '[]' })), /actual interface: none/);
  await assert.rejects(assertVpnRoute({}, { PLC_REQUIRE_VPN_INTERFACE: 'wg;bad' }), /Invalid/);
  await assert.rejects(assertVpnRoute({}, { PLC_REQUIRE_VPN_INTERFACE: 'wg-plc' }, async () => { throw Error('No route'); }), /No route/);
  assert.equal(await assertVpnRoute({}, {}), undefined);
});
