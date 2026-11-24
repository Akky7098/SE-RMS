#!/usr/bin/env bash
# No PLC commands are issued; inspect VPN, route and collector health only.
set -euo pipefail
machine="${1:-machine-01}"
[[ "$machine" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 2
sudo wg show wg-plc latest-handshakes
/usr/sbin/ip route get 192.168.250.1
sudo systemctl --no-pager status "se-plc-collector@${machine}.service"
sudo cat "/var/lib/se-plc/${machine}/health.json"
printf '\n'
sudo journalctl -u "se-plc-collector@${machine}" -n 30 --no-pager
