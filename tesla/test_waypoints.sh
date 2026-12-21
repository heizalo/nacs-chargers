#!/bin/bash
# Usage: tesla/test_waypoints.sh gps|waypoints [PLACE_ID ...]
# Calls the Worker's PIN-gated /send_waypoints (real car command, billable ~$0.02 each). PIN read from file, never echoed.
set -eu
W=https://tesla-send.heizalo.workers.dev
PIN_FILE=~/.secrets/tesla/pin.txt
mode=${1:-gps}; shift || true
if [ "$mode" = gps ]; then
  # Orlando: Lake Eola -> Orlando Science Center area -> Kia Center (order 1..3)
  body='{"gps":[{"lat":28.5440,"lon":-81.3704,"order":1},{"lat":28.5718,"lon":-81.3670,"order":2},{"lat":28.5392,"lon":-81.3839,"order":3}]}'
else
  ids=$(printf '"%s",' "$@"); body="{\"waypoints\":[${ids%,}]}"
fi
curl -sS -m 90 -w '\nHTTP %{http_code}\n' -X POST "$W/send_waypoints" -H "x-pin: $(tr -d '\n' < $PIN_FILE)" -H 'Content-Type: application/json' -d "$body"
