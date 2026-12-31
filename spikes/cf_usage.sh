#!/bin/bash
# Print Cloudflare KV writes + Worker requests for yesterday and today (UTC). Read-only.
CFG="$HOME/Library/Preferences/.wrangler/config/default.toml"
TOK=$(grep oauth_token "$CFG" | head -1 | cut -d'"' -f2)
ACC=$(cd "$HOME/nacs-chargers/worker" && npx -y wrangler@latest whoami 2>/dev/null | grep -oE '[0-9a-f]{32}' | head -1)
[ -z "$TOK" ] || [ -z "$ACC" ] && { echo "no token/account"; exit 1; }
for D in $(date -u -v-1d +%F) $(date -u +%F); do
  curl -s -m 30 https://api.cloudflare.com/client/v4/graphql -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
    --data "{\"query\":\"{viewer{accounts(filter:{accountTag:\\\"$ACC\\\"}){kvOperationsAdaptiveGroups(limit:10,filter:{date:\\\"$D\\\",actionType:\\\"write\\\"}){sum{requests}} workersInvocationsAdaptive(limit:10,filter:{date:\\\"$D\\\"}){sum{requests}}}}}\"}" \
    | D="$D" python3 -c '
import json,sys,os
j=json.load(sys.stdin)
try:
    a=j["data"]["viewer"]["accounts"][0]
    print(os.environ["D"], "KV writes", sum(x["sum"]["requests"] for x in a["kvOperationsAdaptiveGroups"]), "| requests", sum(x["sum"]["requests"] for x in a["workersInvocationsAdaptive"]))
except Exception as e:
    print(os.environ["D"], "error", j.get("errors", j))'
done
