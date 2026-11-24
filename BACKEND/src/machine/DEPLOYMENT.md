# Machine dashboard: management pilot and remote rollout

## Background database collector added — 29 October 2026

`npm run plc:collect` now starts a single background collector. It reads the mapped
PLC fields without a browser, saves a durable local queue, and upserts samples to
the existing `MONGO_URI` database in collection `machine_telemetry`. Unique sample
IDs make replay idempotent. Do not run a second collector or leave engineering
read loops running during the demo. Ctrl+C stops the collector. A local PID lock
prevents two collector instances in the same checkout.

The collector was verified over wired LAN and then over Wi-Fi with the USB LAN
adapter absent. At 08:20:25 UTC on 29 October 2026, route/ARP checks showed the PLC
at its OMRON MAC 00:00:0a:f5:48:7f on Wi-Fi en0, and the database view returned a
fresh GOOD sample with all nine fields. The working wireless client address was
192.168.250.250/24 on en0; the normal Wi-Fi/internet address remained 192.168.2.226.
Do not interpret the database view's availability alone as proof of a current PLC
link: always check sample quality and age. Running/stopped remains unverified.

Logs distinguish `sample.saved_locally`, `database.connected`, `database.saved`
and `database.pending`. Queue files are removed only after the database confirms
the upsert. Failed PLC reads are stored with BAD quality and null values. The
local queue is `BACKEND/data/plc-outbox/`, ignored by Git. Restart collection after
an outage to replay pending files. This demonstration requires the Mac awake and
the collector process running; automatic OS startup is not configured.

### Same-Wi-Fi demonstration

1. HMI → PLC 1A; Mercusys Ethernet bridge → PLC 1B. Mac stays on that Wi-Fi.
2. Remove the Mac's USB LAN cable. Run from BACKEND:
   `bash scripts/plc-wifi-test.sh`. Enter the Mac administrator password locally.
   This moves the known temporary address 192.168.250.250/24 from en5 to Wi-Fi en0
   and removes a stale PLC host route so the alias's subnet route can use ARP.
   Do not add a macOS host/interface route to this target: it can pin the target
   to the Mac's own MAC address. The addresses/interface names are
   specific to this Mac and this test. Wi-Fi must be a bridge to the PLC network;
   NAT or client isolation can prevent this test from working.
3. Confirm `route -n get 192.168.250.1` shows en0. Verify new PLC samples and
   database timestamps; old stored data does not prove current connectivity.
4. For the dashboard on other devices on the same Wi-Fi, start:
   `PLC_MONITOR_HOST=192.168.2.226 PLC_DATA_SOURCE=database npm run plc:monitor`.
   Open `http://192.168.2.226:5001/api/machine/overview?source=database` and enter the
   existing monitor token in the form. No token is placed in URLs. The bind
   address must match the Mac's current Wi-Fi DHCP address. In database mode this
   page never needs a direct browser-to-PLC connection. Closing it does not stop
   the separate collector. Its sample-age indicator exposes stale readings.
5. If the wireless path fails, reconnect Mac Ethernet to the PLC and run
   `bash scripts/plc-wifi-test.sh restore` to restore the known wired test setup.

### Internet / hosted access

The configured database can already receive collector samples outbound from the
factory. The production API at https://api.nuvanata.io responded to `/api/health`,
but `/api/machine/overview` returned 404 during this session. The new page and
telemetry reader therefore still need deployment to the VPS. This change has not
been pushed or deployed. The repository deploy workflow invokes
`/var/www/SE-RMS/deploy-backend.sh` on its configured VPS after a main-branch push.
Server access is held in GitHub secrets, not in this checkout.

After deploying the machine files, set the hosted backend to
`PLC_DATA_SOURCE=database`, `PLC_ENABLED=false`, the same `PLC_MACHINE_ID` (default
`indotech-lmga-01`) and the intended database. Keep the hosted monitor token
configured and use HTTPS. Then `/api/machine/overview?source=database` reads the
database; the cloud server must not attempt FINS over the public internet.
For production, replace broad factory database credentials with a scoped ingestion
service as described below, and use ERP login for management access.

Running/stopped is still unknown: no verified signal address was supplied. PLC
connection quality must never be presented as the machine's operating state.

The sections below describe the earlier browser-only pilot and the full
production rollout; background database collection supersedes the browser-only
recording limitation when `plc:collect` is running.

## What works now

- `/api/machine/overview` is the management page. Use the existing monitor token;
  it remains only in page memory. Click **Connect & record**.
- The factory backend reads the nine documented D-register ranges over FINS/TCP.
  It never sends machine commands. PLC communication is separate from run/stop
  state; no run-state register is currently mapped.
- Pieces and blade speed remain **Needs validation**, because the vendor's FLOAT32
  descriptions do not match a useful interpretation of the observed raw words.
  Feed and time are labelled reported values. No shift output, downtime or OEE is
  inferred from them. Compare against the HMI before approving the mapping.
- Fresh samples requested by this page are appended to
  `BACKEND/data/plc-history/YYYY-MM-DD.jsonl` (UTC filenames). These files are
  private local data, ignored by Git, and survive backend restarts. An unsuccessful
  PLC sample is recorded as BAD/null, never as zero or a retained GOOD value.
- The chart and CSV show at most 300 recent recorded samples, reading recent file
  tails from the last seven stored days. Older records remain in the files. No
  full-history database query or automatic retention policy is implemented.
- Collection currently happens **only while the management page refreshes**.
  Hiding, pausing or closing it stops that page's requests. The engineering page
  alone does not write this history. This is not an unattended production collector.
- Nothing has been uploaded to Hostinger by this change.

## Can we recover earlier production?

The supplied register list contains current values and time components, not a
documented historical log. Retained memory can preserve an older counter or
setpoint, but cannot reconstruct when each piece was made, downtime, shift totals
or job history. Historical retrieval is possible only if a PLC ring buffer, HMI
data logger, memory card or existing SCADA/database already recorded it. Obtain
that logger's documented format and export it; do not scan arbitrary PLC memory.
The history added here begins with newly collected observations.

## Permanent design

```text
Factory PLC --private Ethernet/FINS--> always-on factory collector
Factory collector --outbound authenticated HTTPS--> Hostinger API
Hostinger API --> time-series records in database --> management web dashboard
```

1. **Validate the signals.** Confirm types, units, counter reset/rollover behavior,
   time semantics, and a dedicated running/stopped signal. Record a mapping version.
   Add job/shift definitions before computing business KPIs.
2. **Replace the Mac's collection role.** Use an always-on factory computer or a
   protocol-capable industrial gateway. Give its PLC-facing adapter a fixed,
   unused address in the PLC subnet. Keep its internet route separate. Run one
   collector instance, with automatic startup and a vendor-approved poll interval.
   Today's code provides a reader but not this deployed collector service.
3. **Add durable local buffering.** Store each sample before uploading. Include a
   stable machine ID, mapping version, unique sample ID, UTC source time, receive
   time, quality, original words and decoded values. Retry uploads with backoff;
   delete acknowledged queue entries according to a defined retention policy.
4. **Add an ingestion API to the hosted backend.** For example,
   `POST /api/machine/telemetry`, separate from the local commissioning routes.
   Authenticate each collector with a separate scoped credential. Validate machine
   ownership, schema, bounds and timestamps; apply rate limits and deduplicate by
   machine ID + sample ID. Keep the commissioning token out of browser bundles.
   This ingestion endpoint is a proposed next step, not implemented here.
5. **Persist hosted history.** Reuse the ERP MongoDB connection if appropriate.
   Store machine metadata separately from timestamped samples; index by machine
   and sample time, enforce unique sample IDs, and define retention/backups. Track
   collector heartbeat and last successful PLC sample independently.
6. **Serve management from hosted data.** The remote dashboard reads the latest
   saved sample and history through normal ERP authentication and role checks.
   Use polling or server events to refresh it. Display stale/offline separately
   from stopped/running, and show missing data as gaps. Browsers must never poll
   the PLC directly.
7. **Deploy and commission.** Confirm the Hostinger plan supports the required
   Node backend/process and database connectivity. Add HTTPS, collector secrets,
   process supervision, logging and alerts. Test internet loss, gateway restart,
   duplicate upload, out-of-order samples and PLC outages before management rollout.

The Mercusys adapter may carry Ethernet over Wi-Fi, depending on its mode. It does
not by itself replace the software that polls FINS, buffers readings and uploads
them. A device must remain at the factory unless a separately engineered secure
private connection is used. Do not forward PLC ports 502/9600 to the internet or
point a public Hostinger process directly at a private `192.168.*` address.

Hostinger plan reference:
https://www.hostinger.com/support/node-js-hosting-options-at-hostinger/
