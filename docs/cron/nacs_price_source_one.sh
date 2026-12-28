#!/bin/bash
# Run ONE long price source -> Worker (posted). Usage: nacs_price_source_one.sh <source_name>
# Long sources (flo_map ~66 min, lynkwell ~20 min, dcfc_tracker ~9 min) each get their own cron slot because the Hermes cron
# script timeout is 3600 s and `--source all` with all of them exceeded it (2026-12-28). Prints ONLY when changed>0 or on failure. Always exits 0.
# Runbook: docs/RUNBOOK.md "Price sources".
src="$1"; [ -z "$src" ] && { echo "usage: $0 <source>"; exit 0; }
unset PYTHONPATH
log="$HOME/.hermes/logs/price_sources.log"; mkdir -p "$(dirname "$log")"
o=$(cd "$HOME/nacs-chargers" && python3 tesla/price_sources.py --source "$src" --post 2>&1); rc=$?
{ date; printf '%s\n' "$o"; echo "exit=$rc"; } >> "$log"
sum=$(printf '%s' "$o" | grep -E '^[a-z0-9_]+: sites=')
if [ "$rc" != 0 ] || printf '%s' "$o" | grep -qE 'ERROR|Traceback|HTTP [^2]'; then
  printf 'NACS price source %s — problem (exit %s):\n%s\n' "$src" "$rc" "$(printf '%s' "$o" | grep -E 'ERROR|Traceback|HTTP|request error' | tail -8)"
elif printf '%s' "$sum" | grep -qE 'changed=[1-9]'; then
  printf 'NACS price source %s — posted prices changed:\n%s\n' "$src" "$(printf '%s' "$sum" | sed -E 's/ secs=[0-9]+.*stored=/ stored=/')"
fi
exit 0
