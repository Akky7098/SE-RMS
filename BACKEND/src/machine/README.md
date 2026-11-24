# PLC commissioning test bench

Development restart fix: BACKEND/nodemon.json watches only src JS/JSON and ignores
runtime data. Collector queue JSON under data/ must not restart the ERP server.
Run only one npm run dev instance. Periodic GET request logs from dashboard polling
are normal and are not server restarts. Actual machine state uses a verified BOOL
tag named machine_running with mappingConfirmed=true; missing/bad/stale data is
grey Unknown, never a fabricated red Stopped. Green means verified Running and
red means verified Stopped. Alarm addresses/definitions remain required.

HMI-photo comparison (29 October): actual pieces 652, blade speed 22 m/min,
feed 6.6 mm/min, and cut time 00:10:02 match the observed PLC words. Management
presentation now shows pieces/blade as provisional low-word-first unsigned
integers and feed to one decimal place. Original FLOAT32 decoded values and raw
words remain unchanged in stored samples; integer width cannot be distinguished
from this one screenshot. Obtain HMI tag types before changing the canonical
mapping. Set length/diameter units are mm on the HMI; verify nonzero values next.
Actual length 88.6, actual height 272.6, material shape/width/bundles, run/stop and
alarm tags are visible on the HMI but have no supplied PLC addresses. Alarm-screen
entries may be historical and must not be treated as current active alarms.

Management page: `/api/machine/overview`. It provides a readable summary and local
sample history, with unconfirmed business metrics explicitly labelled. See
[DEPLOYMENT.md](DEPLOYMENT.md) for history limits, the permanent factory collector
design and the Hostinger/database rollout steps.

## Live LAN verification — 29 October 2026

The factory CP2E returned valid FINS/TCP memory-read responses at
192.168.250.1:9600 for all nine documented D-register signals. Both monitor APIs
(ports 5000 and 5001) returned GOOD with 9/9 successful reads after switching
BACKEND/.env to PLC_PROTOCOL=FINS_TCP, PLC_FINS_PORT=9600 and automatic FINS
source/destination nodes (both 0). Modbus port 502 had returned one successful
sample earlier, but later connections reset before returning register bytes;
the cause of those resets is not established. Current reads use FINS, not Modbus.

Mac wired interface en5 required the temporary additional address
192.168.250.250/24. Disconnecting the USB adapter removed that address; restore it
after reconnecting when necessary. Keep internet on a separately working route.

Read success confirms access to PLC memory only. The HMI was unavailable and the
machine stopped, so retained values, units and business meanings are unverified.
In particular D5510 raw words [652, 0] and D5520 [22, 0] do not decode as useful
FLOAT32 values under the vendor sheet's types. Preserve the raw words and do not
change mapping types merely to produce plausible integers. Mapping remains
unconfirmed. The Modbus-specific instructions below describe the earlier setup.

## Factory Mac quick start (standalone monitor)

Connect the Mac to the PLC Ethernet network using a vendor-approved unused client
IP and subnet. Keep the PLC's own address assigned to the PLC only.

```sh
cd "/Users/bharat/Documents/SE Codes/SE-RMS/BACKEND"
npm run plc:monitor
```

Open http://127.0.0.1:5001/api/machine/monitor and enter the existing
PLC_MONITOR_TOKEN from BACKEND/.env. This local-only server loads the backend
environment directly and needs no MongoDB, ERP login or WhatsApp connection.
Port 5001 avoids the ERP port; override with PLC_MONITOR_PORT if needed.
It does not contact the PLC at startup.

Click Check configuration, then Test connection. For the current vendor mapping,
the expected endpoint is MODBUS_TCP at 192.168.250.1:502 with nine tags. Test
connection proves only TCP reachability. Use the raw register test at wire address
5500, count 2, function 03 for the initial data check, then Start live reads.
Compare values with the HMI; unit ID, address conversion and float order remain
pending vendor confirmation. Pause and stop other PLC reader processes before
switching to the terminal diagnostic, especially on single-client PLCs.

For one terminal-only attempt after connecting the machine:

```sh
npm run plc:diagnose
```

Stop the monitor with Ctrl+C when finished. Run local simulator checks with
`npm run plc:test`; these tests do not contact the configured PLC.

This is a separate read-only backend test module. It does not write PLC memory,
change PLC mode, reset counters, update ERP production records, or create database records.
It supports FINS/TCP, FINS/UDP and Modbus TCP register reads. Exact machine model,
protocol availability and values must be confirmed with the Indotech/Omron engineer.
The code has simulated-protocol tests; it has not been validated on your live PLC.

## 1. Connection settings

Configure BACKEND/.env, then restart your backend. The following is a generic template; the applied vendor settings and nine-signal map are listed in the final section:

```dotenv
PLC_ENABLED=false
PLC_PROTOCOL=FINS_TCP
PLC_IP=VENDOR_CONFIRMED_IPV4
PLC_FINS_PORT=9600
PLC_MODBUS_PORT=502
PLC_CONNECTION_TIMEOUT=2000
PLC_POLL_INTERVAL_MS=5000
PLC_MAX_READ_MS=10000
PLC_MODBUS_UNIT_ID=1
PLC_FINS_SOURCE_NODE=0
PLC_FINS_DESTINATION_NODE=0
PLC_FINS_SOURCE_NETWORK=0
PLC_FINS_DESTINATION_NETWORK=0
PLC_FINS_DESTINATION_UNIT=0
PLC_MONITOR_TOKEN=YOUR_RANDOM_ACCESS_KEY_AT_LEAST_24_CHARACTERS
```

The existing .env now includes a random PLC_MONITOR_TOKEN. Copy it into the test
page only; do not put it in a URL, frontend source, screenshot or public repository.
The key grants only access to this read-only module, not normal ERP APIs.
Generate a replacement with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

- Set PLC_PROTOCOL to FINS_TCP, FINS_UDP or MODBUS_TCP only after the vendor confirms it.
- Ports above are defaults, not proof the protocol is enabled.
- FINS_TCP can negotiate source/destination nodes when both are 0. If specific
  nodes are supplied, the handshake must match. Networks/unit still come from vendor.
- FINS_UDP requires explicit nonzero source and destination node addresses, matching
  PLC IP conversion/routing settings. Confirm any client IP restrictions.
- Modbus: get the unit ID, function (03 holding / 04 input), and zero-based wire
  address. A vendor's '40001' notation commonly corresponds to wire address 0;
  do not enter 40001 without verifying their addressing convention.
- No coils, string/BCD/64-bit values, serial Host Link, OPC UA or machine commands
  are implemented. Confirm needed data formats before commissioning.
- Source FINS unit is 0; routing supports the configured network/node/unit fields.
- UDP uses an ephemeral local socket port. If the site's firewall/PLC requires a
  fixed client UDP port or more complex routing, this adapter needs adjustment.

## 2. Mapping file

Edit `plc.mapping.json`. It now contains the nine references supplied in the vendor photo, with pending connection-format assumptions explicitly flagged.
`plc.mapping.example.json` remains a generic disabled template with null addresses.
For other machines, copy only vendor-confirmed entries, fill address/bit, and set enabled:true.
Mappings reload each request; environment edits require a backend restart.
Maximum 40 enabled signals and a bounded sample time protect against excessive polling.

Supported types: BOOL, UINT16, INT16, UINT32, INT32, FLOAT32.
FINS word areas: D, CIO, W, H, A (confirm support/address limits on the actual CPU).
BOOL reads a full word and extracts bit 0–15 locally. It never writes a bit.
32-bit types read two adjacent words. Confirm MSW_FIRST vs LSW_FIRST and BE vs LE
byte order. Numeric value = decoded value × scale + offset. Default scale=1, offset=0.
Raw words in the table remain the original received big-endian 16-bit words.

Example structure (NOT a real machine address):

```json
{
  "machineName": "Your Indotech machine",
  "tags": [{
    "id": "production_count",
    "label": "Production counter",
    "enabled": false,
    "area": "D",
    "address": null,
    "type": "UINT32",
    "wordOrder": "MSW_FIRST",
    "byteOrder": "BE",
    "functionCode": 3,
    "scale": 1,
    "offset": 0,
    "unit": "pieces"
  }]
}
```

For FINS, functionCode is ignored. For Modbus, area is ignored.
Do not change PLC addresses or create signals based on these examples.

## 3. Open the test webpage

Run the backend on a computer that can reach the factory PLC network, or use an
approved VPN/gateway. A public cloud backend cannot automatically reach a factory
private IP. Do not expose PLC ports directly to the internet.

Open `http://localhost:5000/api/machine/monitor` on that computer (replace 5000
with your configured PORT), or use the backend's reachable HTTPS origin.

1. Enter PLC_MONITOR_TOKEN from BACKEND/.env.
2. Click Check configuration. This does not contact the PLC.
3. Confirm mapping/protocol with the vendor; set PLC_ENABLED=true and restart.
4. Click Start live reads. Compare raw and decoded values with the HMI while
   running/stopping the machine and changing known measurements.
5. Download CSV if needed. Check counter reset/rollover behaviour with the vendor.
6. Pause when finished. Reads also pause when the tab becomes hidden.

No polling occurs until Start. Each sample reads signals sequentially; TCP uses
one connection per signal (FINS node handshake and read use the same connection).
Ask the vendor to approve the polling/connection rate; these adapters are an
initial commissioning reader, not a tuned continuous production collector.

API endpoints, all requiring `Authorization: Bearer <PLC_MONITOR_TOKEN>`:

- GET /api/machine/status — passive configuration/mapping view.
- GET /api/machine/data — one read-only sample, shared across simultaneous requests.
- GET /api/machine/data.csv — sample as CSV (uses the same rate-limited cache).

The old unprotected /status endpoint is now protected. Public page/CSS/JS contain
no key, configured PLC address or machine values. No data response is browser-cached.
GOOD means decoded data was read, not that its business mapping is correct; compare
against the HMI. PARTIAL/BAD show failures with null values, not invented zeros.
A TCP-open test alone is not proof of PLC memory access. Configuration checks do
not scan ports. UDP success is proven only by a matched protocol response.

## Tests

`node --test src/machine/plc.test.js src/machine/plc.integration.test.js` from BACKEND.
Unit tests use simulated sockets. Integration tests bind localhost TCP/UDP servers and exercise all three transports. Neither contacts the live machine.

Protocol references:
- https://files.omron.eu/downloads/latest/manual/en/w614_cp2e_software_users_manual_en.pdf
- https://files.omron.eu/downloads/latest/manual/en/w421_cj1w-etn21_cs1w-etn21_ethernet_units_-_construction_of_applications_operation_manual_en.pdf
- https://modbus.org/docs/Modbus_Application_Protocol_V1_1b3.pdf


## First pull before full mapping

You can now use the protected Raw register test on the monitor page before adding
named signals to plc.mapping.json. Configure the connection and PLC_ENABLED=true,
restart, then enter a vendor-approved area/start address and 1–16 words. Choose
03 or 04 for Modbus. Click Read this range once. Decimal and hex words appear in
the table as Unmapped register; no business meaning or scaling is assumed.
After the vendor confirms them, add named typed signals to the mapping file.
Probe requests and mapped samples share one in-flight lock and polling limit.
This is not an automatic address scanner. IP/protocol alone cannot identify
production counters, RUN state or temperatures without a known memory range.

GET /api/machine/probe?area=D&address=VENDOR_ADDRESS&count=1&functionCode=3
requires the same Bearer monitor token. The server never accepts a PLC IP or
protocol override from browser parameters, and never exposes write functions.

## If the webpage has no CSS or buttons do nothing

Both /api/machine/monitor.css?v=2 and /api/machine/monitor.js?v=2 must return 200.
If they return 404 while the HTML returns 200, restart the running backend to load
the new routes. The monitor HTML is read from disk per request, while Node's route
module remains cached until restart. This can show new HTML with old routes.
Use Ctrl+C in the existing backend terminal, then npm run dev from BACKEND.
A current response includes X-PLC-Monitor-Version: 2. Open the monitor URL again
and reload. /monitor/ redirects to /monitor so asset/API paths remain correct.

Local Mac: connect Ethernet/Wi-Fi to the PLC network, get a unique Mac IPv4 and
subnet mask approved by the vendor, and ensure the PLC subnet routes through that
interface. A VPN can override routing. The backend running on your Mac—not the
browser or the cloud server—opens the TCP/UDP connection to the PLC.

Run the HTTP/asset regression check with:
node --test src/machine/monitor.http.test.js


## Vendor sheet applied — 22 October 2026

The received LMGA_300&1050 Modbus TCP/IP sheet is now entered in plc.mapping.json.
The backend environment is configured for manual commissioning reads:

```dotenv
PLC_ENABLED=true
PLC_PROTOCOL=MODBUS_TCP
PLC_IP=192.168.250.1
PLC_MODBUS_PORT=502
PLC_MODBUS_UNIT_ID=1
PLC_MODBUS_READ_FUNCTION=3
PLC_MODBUS_ADDRESS_OFFSET=0
PLC_WORD_ORDER=LSW_FIRST
PLC_BYTE_ORDER=BE
```

The supplied IP was written 192.168.250.01; it is normalized to 192.168.250.1.
The sheet confirms Modbus TCP, port, D references and types, but DOES NOT confirm
unit ID, read function, D-to-wire-address conversion or FLOAT word/byte order.
Values above are explicit commissioning defaults, not verified vendor settings.
The monitor displays this warning and lets you compare the other FLOAT word order.

| Signal | Vendor reference | Type | Configured wire address |
|---|---|---|---|
| Set cut length | D5500 | FLOAT32 | 5500 |
| Set job height | D5502 | FLOAT32 | 5502 |
| Set number of pieces | D5508 | FLOAT32 | 5508 |
| Actual pieces count | D5510 | FLOAT32 | 5510 |
| Actual cutting feed | D5518 | FLOAT32 | 5518 |
| Set blade speed (m/min) | D5520 | FLOAT32 | 5520 |
| Cutting time seconds | D5522 | INT16 | 5522 |
| Cutting time minutes | D5524 | INT16 | 5524 |
| Cutting time hours | D5526 | INT16 | 5526 |

FLOAT32 reads two words; INT16 reads one. SET fields are readback values only.
No scaling or physical units are assumed for cut length, job height or feed.
The three time components remain separate; their reset/accumulation semantics
must be confirmed before calculating total cutting time.

### Start on the factory Mac

1. Connect the Mac to the PLC network; get an unused client IP/subnet from the vendor.
   Do not assign the PLC's 192.168.250.1 to the Mac. Subnet/gateway were not in the photo.
2. Stop the existing backend terminal process with Ctrl+C. From BACKEND run npm run dev.
3. Open http://localhost:5000/api/machine/monitor (use your configured backend port).
4. Enter the existing PLC_MONITOR_TOKEN from BACKEND/.env. Check configuration:
   it should show MODBUS_TCP, 192.168.250.1:502 and all nine mapped signals.
5. Prefer one initial raw read of start address 5500, count 2, read function 03.
   Confirm unit ID/function/wire conversion with the vendor if it times out or
   returns an exception. Do not scan arbitrary addresses or try write commands.
6. Start live reads. Compare cut length or job height with the HMI. If the other
   displayed FLOAT interpretation matches, change PLC_WORD_ORDER to MSW_FIRST,
   restart, and repeat. Do not choose by plausible numbers alone—compare HMI.
7. If the vendor confirms one-based addressing, PLC_MODBUS_ADDRESS_OFFSET=-1
   changes all mapped wire addresses while retaining their D source references.
   If they confirm input registers, PLC_MODBUS_READ_FUNCTION=4 changes all tags.
   Set the actual confirmed unit ID in PLC_MODBUS_UNIT_ID. Restart after env changes.
8. After validating every value, update mappingConfirmed:true in plc.mapping.json
   and replace the pending notes with the settings actually verified.

The raw probe always takes an explicit zero-based WIRE address; it does NOT apply
PLC_MODBUS_ADDRESS_OFFSET. That offset applies only to mapped D source addresses.
CSV exports include source reference, wire address and alternative float order.
The monitor key is preserved; it was not replaced by this configuration change.

Tests now include all nine vendor addresses over a local TCP simulator with known
fixture values. No real PLC has been contacted or verified by those tests.

### Direct Ethernet diagnostic (no ERP database required)

From BACKEND, pause all monitor tabs, then run:

```sh
node src/machine/plc.diagnose.js 2>&1 | tee /tmp/plc-diagnostic.log
```

This reads only the configured mapped registers, sequentially on one Modbus TCP
connection. It stops at the first error without retrying or scanning addresses.
Logs include local IPv4 interfaces, endpoint, request ID, transmitted/received hex,
connection state, elapsed time, OS network error, and decoded values. Monitor keys
and unrelated environment settings are not logged. Treat logs as machine data.
`PLC_CONNECT_TIMEOUT` means TCP was not established; `PLC_RESPONSE_TIMEOUT` means
TCP connected but the complete response did not arrive. `PLC_CONNECTION_CLOSED`
means the peer/relay closed the socket. Invalid replies retain received bytes for
inspection. A Modbus exception is reported instead of being displayed as a value.

The protected GET `/api/machine/diagnostics` returns the latest 200 events from
this backend process. It requires the same monitor Bearer token; never put the
token in a URL. A standalone diagnostic has its own process-local event buffer.
Keep Wi-Fi on DHCP for internet; use a confirmed unused PLC-subnet IP on USB
Ethernet with no default router. Do not change PLC addresses or assume an unused
address. The source address in `tcp.connected` confirms the chosen interface.
