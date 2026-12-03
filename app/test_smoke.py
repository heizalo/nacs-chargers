"""Smoke test: live AFDC call + filter check on the saved fixture. Run: python3 app/test_smoke.py"""
import json, os, re, urllib.request, urllib.parse
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

def key():
    try:
        m = re.search(r'^NREL_API_KEY=(.+)$', open(os.path.join(root, '.env')).read(), re.M)
        if m and m.group(1).strip(): return m.group(1).strip()
    except FileNotFoundError: pass
    return 'DEMO_KEY'

def filter_stations(l):  # same logic as filterStations() in app.js
    return sorted((s for s in l if s['ev_network'] not in ('Tesla', 'Tesla Destination')), key=lambda s: s['distance'])

p = urllib.parse.urlencode(dict(api_key=key(), latitude=28.54, longitude=-81.38, radius=50, fuel_type='ELEC',
    ev_charging_level='dc_fast', ev_connector_type='TESLA', status='E', limit=50))
live = json.load(urllib.request.urlopen('https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json?' + p, timeout=30))
f = filter_stations(live['fuel_stations'])
assert f and all('TESLA' in s['ev_connector_types'] for s in f), 'no non-Tesla NACS station live'
print(f'live: {len(live["fuel_stations"])} returned, {len(f)} non-Tesla; nearest {f[0]["ev_network"]} {f[0]["distance"]:.1f} mi')

fx = json.load(open(os.path.join(root, 'spikes/afdc_orlando.json')))['fuel_stations']
g = filter_stations(fx)
assert not any(s['ev_network'].startswith('Tesla') for s in g) and len(g) == 42, len(g)
print(f'fixture: {len(fx)} -> {len(g)} after filter, no Tesla networks')
print('OK')
al = json.load(open(os.path.join(root, 'spikes/afdc_all.json')))['fuel_stations']
assert len(al) == 78 and len(filter_stations(al)) == 42
print('unfiltered fixture: 78 -> 42')
