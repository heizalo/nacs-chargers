#!/bin/bash
# Own cron slot for the flo_map price source (see nacs_price_source_one.sh).
exec bash "$HOME/.hermes/scripts/nacs_price_source_one.sh" flo_map
