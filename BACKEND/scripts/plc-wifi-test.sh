#!/bin/bash
set -euo pipefail
# Moves only the temporary PLC address; leaves DHCP/internet settings untouched.
plc_target=192.168.250.1
client_address=192.168.250.250
wifi_interface=en0
wired_interface=en5
mode="${1:-wifi}"
if [[ "$mode" != wifi && "$mode" != restore ]]; then
  echo 'Usage: bash scripts/plc-wifi-test.sh [wifi|restore]'
  exit 1
fi
sudo -v
if [[ "$mode" == wifi ]]; then
  /sbin/ifconfig "$wifi_interface" >/dev/null
  echo 'Moving temporary PLC address to Wi-Fi. Keep Mac Wi-Fi connected to Mercusys.'
  if /sbin/ifconfig "$wired_interface" 2>/dev/null | /usr/bin/grep -q "inet $client_address "; then
    sudo /sbin/ifconfig "$wired_interface" inet "$client_address" -alias
  fi
  if ! /sbin/ifconfig "$wifi_interface" | /usr/bin/grep -q "inet $client_address "; then
    sudo /sbin/ifconfig "$wifi_interface" inet "$client_address" netmask 255.255.255.0 alias
  fi
  # The alias installs a directly connected subnet route. A host/interface route
  # on macOS can pin the target to this Mac's own link-layer address; do not add it.
  sudo /sbin/route -n delete -host "$plc_target" >/dev/null 2>&1 || true
  sudo /usr/sbin/arp -d "$plc_target" >/dev/null 2>&1 || true
else
  echo 'Restoring temporary PLC address to USB Ethernet.'
  sudo /sbin/route -n delete -host "$plc_target" >/dev/null 2>&1 || true
  if /sbin/ifconfig "$wifi_interface" | /usr/bin/grep -q "inet $client_address "; then
    sudo /sbin/ifconfig "$wifi_interface" inet "$client_address" -alias
  fi
  if ! /sbin/ifconfig "$wired_interface" | /usr/bin/grep -q "inet $client_address "; then
    sudo /sbin/ifconfig "$wired_interface" inet "$client_address" netmask 255.255.255.0 alias
  fi
fi
/sbin/route -n get "$plc_target"
echo 'Now run: npm run plc:diagnose'
