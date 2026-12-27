#!/bin/bash
# First whole-trip send test. Usage: bash spikes/vcp_first_test.sh --status   (one read-only Fleet call: is the virtual key paired?)
#                                    bash spikes/vcp_first_test.sh            (POST spikes/vcp_first_test.json "body" to /trip/send_route: REALLY moves the car's nav)
# The PIN is read from the file and piped to curl as a header; it is never printed. Prints HTTP code + response body only.
set -euo pipefail
W=https://tesla-send.heizalo.workers.dev
PINFILE=${PINFILE:-$HOME/.secrets/tesla/pin.txt}
D=$(cd "$(dirname "$0")" && pwd)
hdr() { printf 'x-pin: %s\n' "$(tr -d '\r\n' < "$PINFILE")"; }
if [ "${1:-}" = "--status" ]; then
  hdr | curl -sS -m 20 -H @- -w '\nHTTP %{http_code}\n' "$W/vcp/status?check=1"
  exit 0
fi
B=$(mktemp); trap 'rm -f "$B"' EXIT
python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))["body"]))' "$D/vcp_first_test.json" > "$B"
hdr | curl -sS -m 30 -H @- -H 'Content-Type: application/json' -X POST --data-binary @"$B" -w '\nHTTP %{http_code}\n' "$W/trip/send_route"
