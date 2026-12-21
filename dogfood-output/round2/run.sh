#!/bin/bash
# usage: run.sh script.mjs ; own chrome profile prefix qa2r- on port 9666 (other workers use nacs-chrome/9444)
for p in $(pgrep -f "qa2r-"); do [ "$p" != "$$" ] && kill $p 2>/dev/null; done
sleep 1
cd "$(dirname "$0")"; NACS_URL=${NACS_URL:-http://localhost:8767/} node "$1" > "${1%.mjs}_output.txt" 2>&1
