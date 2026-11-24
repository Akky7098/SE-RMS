# One machine: factory router to Hostinger

Prepared configuration, not a live connection. No PLC or router settings are
changed by deploying the backend. No factory computer is required when the
router itself supplies the WireGuard gateway functions below.

## Selected design

PLC 192.168.250.1:9600 -> dedicated gateway PLC LAN -> WireGuard ->
Hostinger 200.97.172.148 -> existing FINS_TCP collector -> MongoDB.

Preserve the proven protocol and mapping. Use the routed PLC address already in
machine-01.env.example; do not replace PLC_IP with the internet router's address.
The factory performs narrowly scoped SNAT, avoiding a PLC default-gateway change.
A TCP proxy is unnecessary for this design. No PLC ports are exposed publicly.

## Hardware prerequisite

A gateway must support WireGuard, VPN-to-LAN forwarding, static PLC-side IPv4 and
SNAT/masquerade. Its WAN connects to factory internet; its isolated PLC-side LAN
connects to machine 1. The MR30G access point is not a confirmed VPN endpoint.
Software on Hostinger cannot replace the factory endpoint. Do not install an
unverified third-party firmware image on the MR30G.

Leave machine 2 disconnected from this PLC LAN while it shares 192.168.250.1.
Keep the existing PLC/HMI connection intact using an appropriate network port or
switch, with installation checked by the responsible machine technician.

## Values still needed

- Gateway model and firmware (determines import and firewall syntax).
- PLC subnet mask, checked from its working configuration.
- An unused gateway PLC-side address in that subnet; never use the PLC address.
- Gateway WAN internet connection and interface names.
- WireGuard public keys exchanged between gateway and VPS; private keys stay local.

## Configuration files

1. wg-plc.vps.conf.example: VPS tunnel 10.66.66.1; peer routes only
   10.66.66.2 and PLC 192.168.250.1.
2. wg-plc.factory.conf.example: factory tunnel 10.66.66.2, outbound endpoint
   200.97.172.148:51820 and keepalive. No default internet route through the VPN.
3. factory-forwarding.nft.example: Linux reference for exact SNAT and forwarding
   permissions. Router appliances need equivalent settings via their own manager.
4. machine-01.env.example and se-plc-collector@.service: VPS collection.

Enable persistent IPv4 forwarding on the factory gateway only. Add the exact
forwarding permissions to its existing firewall, not a blanket accept policy.
Keep SSH and ERP services unchanged. Full installation steps are in README.md.

## Commission in this order

1. Factory gateway can reach the PLC TCP port locally.
2. WireGuard shows a fresh handshake at both ends.
3. On VPS: ip route get 192.168.250.1 must show wg-plc.
4. On VPS: nc -vz -w 5 192.168.250.1 9600 confirms TCP reachability only.
5. Start one collector; confirm a new GOOD decoded sample matches the HMI.
6. Disconnect the Mac; verify new database timestamps continue.
7. Test gateway restart and internet recovery before accepting the installation.

Do not run repeated engineering pollers alongside the production collector.
Cloud sampling cannot recover cuts during an internet outage without a retained
PLC event log. Existing piece tracking reports gaps honestly; it does not invent
one row per missed cut. See README.md for the retained-event requirements.
