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

# Route projection + ordering: run the real app.js functions under node on the saved nearby-route fixture.
import subprocess
js = ("const a=require('./app/app.js'),l=require('./app/fixtures/route_pts.json'),j=require('./app/fixtures/afdc_route_sample.json');"
      "const o=a.orderAlong(j.fuel_stations,l);const w=a.toWkt(a.simplify(l,100));"
      "console.log(JSON.stringify({raw:j.fuel_stations.length,o:o.map(s=>[s.ev_network,+s.along.toFixed(2),+s.off.toFixed(2)]),pts:l.length,"
      "wkt:w.split(',').length,total:a.cumMiles(l).pop(),"
      "url:a.gDir('1,2',[{latitude:3,longitude:4},{latitude:5,longitude:6}],'7,8')}))")
r = json.loads(subprocess.check_output(['node', '-e', js], cwd=root))
o = r['o']
assert o and len(o) < r['raw'], 'Tesla rows should be dropped'
assert not any(n.startswith('Tesla') for n, _, _ in o)
assert [x[1] for x in o] == sorted(x[1] for x in o), 'not in route order'
assert all(0 <= x[2] <= 3.5 and 0 <= x[1] <= r['total'] + 0.1 for x in o), 'bad off/along'
assert r['wkt'] <= 100 and 'waypoints=3,4|5,6' in r['url'] and 'origin=1,2' in r['url'] and 'destination=7,8' in r['url']
print(f"route fixture: {r['raw']} raw -> {len(o)} non-Tesla, ordered by mile {o[0][1]}..{o[-1][1]} of {r['total']:.0f}, max off {max(x[2] for x in o)} mi, WKT pts {r['wkt']}, waypoint URL ok")
print('ROUTE OK')
