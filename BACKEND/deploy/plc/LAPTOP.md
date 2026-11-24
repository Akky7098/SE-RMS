# Factory laptop -> database -> Hostinger

One machine first. Preserve the working FINS_TCP settings and mapping file.
No WireGuard or inbound factory port forwarding is needed for this architecture.
Factory laptop needs Ethernet to PLC and Wi-Fi (or second adapter) to internet.
Its PLC-facing adapter needs a confirmed unused address on the PLC subnet;
leave its default gateway blank so internet stays on the internet adapter.
Do not connect both duplicate-IP PLCs to the same switch.

## Factory laptop (Windows, macOS or Linux)

1. Install a Node.js version compatible with package.json and the dependency lock.
2. Copy BACKEND including src, package.json and package-lock.json. Exclude
   node_modules and the ERP .env. Run npm ci on the destination computer.
3. Copy deploy/plc/laptop.env.example to BACKEND/.env.collector.
4. Fill MONGO_URI using a scoped database account and permit the laptop's outgoing
   public IP in Atlas. Grant machine_telemetry and machine_live access; piece
   collections/transactions are needed only when verified piece tracking is enabled.
5. From BACKEND run: npm run collector
6. Confirm GOOD raw/decoded readings against HMI and database.saved logs.

Do not run the engineering poller or a second collector simultaneously.
This command runs without the ERP server/browser. Keep power connected and
sleep/hibernation disabled. Terminal close stops a foreground collector.
For unattended use, install it as an OS startup service (systemd on Linux,
launchd on macOS, Task Scheduler on Windows) with this BACKEND working directory,
restart on failure and permissions to write BACKEND/data. Exact service setup
must match the destination OS and installation path; foreground execution alone
is not an unattended deployment.

## Hostinger

Deploy backend and frontend through the usual process. Merge the three values
in hostinger-reader.env.example into the server's existing .env. Use the same
MongoDB database, restart the ERP backend, then open 4.0 using a superadmin login.
Hostinger reads saved data only. It does not attempt a private PLC connection.
The existing frontend production API URL must point to the hosted ERP API.

Current readings update ONE machine_live document per machine, including BAD
quality, so a steady counter stays live without adding history records.
History/outbox recording stays change-based with a periodic heartbeat. Database
outages preserve queued history, while machine_live recovers on the next read.
Verify there is one unique machineId index on machine_live before acceptance.
No retained PLC event log means missing cuts during laptop/power outages cannot
be reconstructed. Do not enable unverified piece-counter decoding.

## Acceptance

Turn Mac/browser off; new live timestamps must continue from the factory laptop.
Unplug PLC: display becomes disconnected; no fake zeros. Restore: reads recover.
Interrupt internet: history queues locally, then replays on restoration.
Reboot laptop: verify the installed startup service resumes collection.
Change one PLC IP (with HMI changes checked) before adding the second collector.
