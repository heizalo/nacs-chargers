# Builds worker/src/state_typical.json from the AFDC nationwide DC dump (public, ~16k sites).
# usage: unset PYTHONPATH; python3 spikes/pricing/build_state_typical.py   (reads NREL_API_KEY from .env)
# Output: {NETWORK: {STATE: {median, n}, "*": {median, n}}} ; cells with n<3 dropped. NETWORK = AFDC ev_network string
# exactly as the app sends it (case-sensitive). "*" = national median over all that network's priced sites.
# Re-run when you want fresher medians (monthly is plenty); commit the JSON and redeploy.
import json, re, statistics, urllib.request, pathlib, collections
root = pathlib.Path(__file__).resolve().parents[2]
key = re.search(r'NREL_API_KEY=(\S+)', (root / '.env').read_text()).group(1).strip('\'"')
url = ('https://developer.nlr.gov/api/alt-fuel-stations/v1.json?fuel_type=ELEC&ev_charging_level=dc_fast&status=E'
       '&access=public&limit=all&api_key=' + key)
data = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'nacs-chargers'}), timeout=300))
RE = re.compile(r'\$\s*(\d*\.\d+|\d+)\s*(?:/|per\s*)\s*kwh', re.I)   # same parse as afdcParse() in price.js
cells = collections.defaultdict(list)
total = 0
for s in data['fuel_stations']:
    net = s.get('ev_network')
    if not net or net.lower().startswith('tesla'):
        continue
    total += 1
    m = RE.search(s.get('ev_pricing') or '')
    if not m:
        continue
    p = float(m.group(1))
    if not 0.05 <= p <= 2.0:   # drop typos / cents
        continue
    cells[(net, '*')].append(p)
    if s.get('state'):
        cells[(net, s['state'])].append(p)
out = {}
for (net, st), v in sorted(cells.items()):
    if len(v) >= 3:
        out.setdefault(net, {})[st] = {'median': round(statistics.median(v), 3), 'n': len(v)}
dest = root / 'worker/src/state_typical.json'
dest.write_text(json.dumps(out, separators=(',', ':'), sort_keys=True))
print(f'{total} non-Tesla DC sites, {sum(len(c) for c in out.values())} cells, {len(out)} networks, {dest.stat().st_size} bytes')
