# Hostinger VPS → factory PLC deployment

Status: code and templates prepared; NOT deployed or commissioned. A capable
factory VPN gateway and a working routed tunnel are still required.
Start with ONE-MACHINE.md for the first machine.
No existing ERP, PLC or router configuration is modified by these files.

## Supplied site details

- VPS public endpoint supplied by owner: 200.97.172.148; WireGuard UDP 51820.
  Ownership, SSH login and live VPN connectivity have not been verified.
- PLC shown in CX-Programmer: OMRON CP2E-N family; address 192.168.250.1.
- CX connection screen: port 9600, automatic workstation node negotiation.
- Vendor sheet: Modbus TCP 502 and the nine existing mapped D-register ranges.
  Preserve the working FINS_TCP configuration in this deployment.
- PLC subnet/default gateway are not confirmed by the PLC settings screenshots.
- Existing access point: Mercusys MR30G hardware 1.20, firmware
  1.15.1 Build 250917 Rel.68070n(5553), AP mode; management IP
  192.168.2.149/24 via 192.168.2.1. This is not a confirmed WireGuard gateway.
- An older Modbus-server photo shows an error; another shows it cleared. These
  are historical diagnostics, not evidence of current server health.

Pending site input: factory gateway model/firmware, its confirmed unused PLC-side
IP, VPS SSH username/port and locally installed authentication. Generate VPN keys
on endpoints. Treat all proposed gateway/tunnel addresses below as uncommissioned.
SNAT on a capable factory gateway can provide the return path without changing
the PLC default gateway. Router-specific configuration waits for the actual model.
No dummy router configuration is installed on a real factory network.

## Architecture

PLC -- Ethernet -- factory VPN gateway -- outbound WireGuard -- VPS collector
VPS collector -- MongoDB machine_telemetry -- authenticated dashboard

The gateway and factory internet stay on. No Mac, Windows relay or open browser
is needed. During a factory internet outage the VPS cannot sample the PLC; it
records no invented values. Database outages are buffered on VPS disk. Collection
must be at the factory instead if readings during internet outages are required.

## 1. Factory gateway (required before VPS collection)

Confirm WireGuard LAN forwarding support, not merely a consumer outbound VPN
client feature. If absent, install a dedicated supported gateway. Keep the
existing PLC/HMI addresses and working FINS/TCP mapping. Do not reset/reconfigure
the running machine to install this gateway. Confirm an unused PLC-facing
address for the gateway, e.g. 192.168.250.254/24 only if available.

Use wg-plc.factory.conf.example as the network specification. On Linux gateways:
enable IPv4 forwarding; permit ONLY wg-plc → PLC address TCP 9600 plus established
return traffic. No public PLC port forwarding. Use one of these return paths:

- Routed: PLC default gateway/route returns 10.66.66.1 through the VPN gateway.
  Any PLC gateway change requires the responsible technician's validation.
- SNAT: gateway translates ONLY source 10.66.66.1 → destination 192.168.250.1,
  TCP 9600, to its own PLC-facing IP. Replies then return locally, avoiding a
  PLC gateway change. Integrate narrowly into the gateway's existing firewall;
  never flush its firewall or enable unrestricted LAN forwarding.

For a verified Modbus deployment, substitute TCP 502 and MODBUS_TCP explicitly;
do not change only the port. Current deployment template preserves working FINS.
If both PLCs share 192.168.250.1, they cannot share this same routed LAN. Separate
LANs + translated unique addresses or technician-assigned unique PLC IPs are
required before adding machine 02. This package commissions machine 01 first.

## 2. VPS network (administrator)

Retain the existing OS and ERP. Install wireguard-tools and iproute2 with the OS
package manager. Do not reinstall Hostinger using a VPS image/template.
Generate private keys on each endpoint with umask 077, wg genkey and wg pubkey.
Exchange public keys only; fill and install the VPS config at
/etc/wireguard/wg-plc.conf, root-owned mode 0600. Never store keys in Git.

Permit inbound UDP 51820 in Hostinger's firewall and the VPS firewall. Keep
existing SSH/HTTPS rules. Do not expose 9600/502 publicly. Start with:

    sudo systemctl enable --now wg-quick@wg-plc
    sudo wg show wg-plc latest-handshakes
    ip route get 192.168.250.1

A recent handshake is not a PLC connectivity test. Route must show wg-plc.
The VPS is the source of PLC reads, not a transit router: IP forwarding is not
needed on VPS for this design; it is required on the factory gateway. Keep other
VPS routing unchanged. wg-quick installs the specific AllowedIPs route.

## 3. Install collector (administrator; adjust repository and node paths first)

Deploy backend code/dependencies through the existing ERP deployment process.
The service expects /var/www/SE-RMS/BACKEND and /usr/bin/node (verify with
command -v node; systemd does not load nvm). Create dedicated runtime account:

    sudo useradd --system --home /nonexistent --shell /usr/sbin/nologin se-plc
    sudo install -d -m 0750 -o root -g se-plc /etc/se-plc
    sudo install -m 0600 deploy/plc/machine-01.env.example /etc/se-plc/machine-01.env
    sudo install -m 0640 -o root -g se-plc src/machine/plc.mapping.json /etc/se-plc/machine-01.mapping.json
    sudo install -m 0644 deploy/plc/se-plc-collector@.service /etc/systemd/system/

Edit /etc/se-plc/machine-01.env locally with sudoedit: fill the database URI, check
mapping/type settings and machine ID. Systemd reads the root-owned env; runtime
must be able to read mapping and deployed JS/dependencies. Use a scoped MongoDB
account rather than the whole ERP .env. Allow the VPS in Atlas network access.
If production indexes are managed separately, provision the unique sampleId and
(machineId, sampledAt descending) indexes before enabling collection.

    sudo systemctl daemon-reload
    sudo systemctl enable --now se-plc-collector@machine-01
    sudo journalctl -u se-plc-collector@machine-01 -f

State/outbox/history are in /var/lib/se-plc/machine-01, outside Git/deployments.
The runtime is unprivileged and filesystem-restricted. Restart follows crashes
and boot; repeated configuration errors are rate-limited by systemd. Reads are
sequential, read-only, and fail closed if the Linux route is not wg-plc. Failed
reads back off up to 60 seconds. Disable every Mac/Windows/engineering poller
before enabling this single collector; lock protection applies only on this host.

## 4. Health, storage and dashboard

    bash deploy/plc/check-vps.sh machine-01

health.json reports READING / DEGRADED / STOPPED, timestamp, sample quality and
queue depth when known. It must be fresh; READING does not mean machine running.
Monitor service active state, health age (alert >120 seconds), quality and queue
full events through your server monitoring. No notification service is installed.
Use existing bounded journald retention (configure host limits if not already set).

Local history retains seven UTC days. Outbox limits to 20,000 unacknowledged files
(default): about 28 hours at five-second intervals. At the limit collection stops
adding readings and reports queue.full until delivery recovers; it never discards
unacknowledged files. Monitor disk usage and size limits for the actual payload.
MongoDB retention/backups remain the existing administrator's responsibility.
A database outage does not prevent existing outbox replay when PLC is offline.

For the existing hosted engineering/database view use PLC_DATA_SOURCE=database,
PLC_ENABLED=false and the same PLC_MACHINE_ID in the ERP API environment. It
reads /api/machine/overview?source=database, protected by the monitor token. Do not
put that token in the frontend .env or public bundles. The new 4.0 frontend still
needs a separate ERP-login-authorized telemetry API; it is not automatically
connected by installing this collector. Keep engineering routes restricted and
let management access use ERP permissions before company-wide rollout.

## Acceptance before removing the Mac

1. Verify route wg-plc and fresh handshake, then a new real GOOD sample in MongoDB.
2. Verify raw/decoded values against HMI; units/counters still need validation.
3. Close browser and turn Mac off: sample timestamps continue advancing.
4. Interrupt factory internet: no fabricated GOOD data; state becomes DEGRADED.
5. Restore internet: collection recovers without manual restarts.
6. Block database temporarily: outbox grows, then drains on restoration without
   duplicate sample IDs. Test service and VPS reboot recovery.
7. Test storage-full behavior with a low test limit in an isolated environment.

Rollback: sudo systemctl disable --now se-plc-collector@machine-01. Preserve
/var/lib/se-plc for queue recovery. Stop wg-quick@wg-plc only after confirming no
other services depend on it. Never delete the ERP or reset router/PLC settings.

Sources: https://www.wireguard.com/quickstart/ and
https://man7.org/linux/man-pages/man8/wg-quick.8.html

For Linux VPS egress defense in depth, plc-egress.nft.example prevents the PLC
address from being contacted outside wg-plc or over protocols other than TCP
9600. Have the VPS administrator validate with nft -c and integrate/persist it
through the existing firewall manager. It affects no other destinations and is
not applied automatically. Update rules deliberately for another verified PLC or
protocol. Do not use a broad VPN default route (0.0.0.0/0).

## Piece register (19 November)

Timed samples are telemetry, NOT individual cuts. Optional piece tracking writes
machine_piece_events and a unique per-machine checkpoint machine_piece_states.
The sample, event and checkpoint commit in one MongoDB transaction, so replay
never acknowledges partial writes. Atlas/replica set transactions and indexes
are required. Keep one collector per machine. Outbox replay uses file creation
order; old/out-of-order timestamps cannot rewind an accepted checkpoint.

Tracking defaults OFF. Enable only after verifying D5510 encoding, one increment
per completed piece, retained counter behavior through power loss, and job reset
semantics. Current vendor FLOAT32 label and provisional integer interpretation
are insufficient to approve production counting. PLC_PIECE_COUNTER_ENCODING
explicitly controls raw-word decoding without changing the proven reader.

Events: BASELINE (no historical pieces credited), PIECE_OBSERVED (+1), COUNTER_GAP
(+N, quantity only, no fabricated individual rows/timestamps), COUNTER_RESET
(count fell; attribution HALTS until operator supplies a new verified epoch).
Restart uses the database checkpoint. An unchanged counter creates no piece row.
Each observation stores intervalStart, observedAt, raw reading context and no
invented completedAt. Sequential register reads are not a latched cycle record.
Do not present a snapshot's feed/time as the exact data for a completed cut.

To guarantee one exact record per cut during VPN/power outages, obtain a PLC/HMI
retained event log/ring buffer with monotonic event ID, boot/job ID, completion
timestamp and latched per-piece values, plus read/acknowledgement semantics and
buffer capacity. The current nine-register sheet provides no such log. Cloud
polling cannot recover overwritten data; faster polling alone is not a guarantee.
Do not change PLC code or write acknowledgements until vendor documentation exists.

The collector now measures poll intervals from cycle start (no added full wait
after reading). Poll rate remains configurable and must be vendor-approved; no
unverified higher scan rate is automatically applied to a production PLC.
Frontend wiring for authenticated piece-history tables remains a separate step.

## Recording policy

Live ERP refresh performs no history/database writes. The background collector
saves register/quality changes plus one heartbeat every 15 minutes by default
(PLC_RECORD_HEARTBEAT_MS). Its selection checkpoint survives process restarts.
When verified retained piece tracking is enabled, only counter, mapped run-state,
quality/epoch changes and the heartbeat trigger recording; feed/speed fluctuations
do not create rows. Without verified piece tracking, changing registers may still
produce frequent telemetry: these are explicitly not individual cut records.
No historical records are removed by this change. Monitor outbox/disk limits.
The engineering overview retains its explicit recording behavior.
