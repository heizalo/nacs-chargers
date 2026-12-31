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

# CCS toggle: fixture check through the real filterStations(list, true) in app.js.
js = ("const a=require('./app/app.js'),j=require('./spikes/afdc_all.json').fuel_stations;"
      "const off=a.filterStations(j),on=a.filterStations(j,true);"
      "const bad=j.filter(s=>!/^Tesla/.test(s.ev_network)&&!a.plugs(s,'TESLA')&&!a.plugs(s,'J1772COMBO'));"
      "console.log(JSON.stringify({off:off.length,on:on.length,tesla:on.filter(s=>/^Tesla/.test(s.ev_network)).length,"
      "ccsOnly:on.filter(s=>!a.plugs(s,'TESLA')&&a.plugs(s,'J1772COMBO')).length,bad:bad.length,"
      "badIn:on.filter(s=>bad.includes(s)).length,offSubset:off.every(s=>on.includes(s))}))")
c = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
assert c['off'] == 42 and c['on'] >= c['off'] and c['tesla'] == 0 and c['badIn'] == 0 and c['offSubset'], c
# synthetic: CCS-only kept, NACS kept, Tesla network dropped, CHAdeMO-only dropped
js = ("const a=require('./app/app.js');const mk=(n,k)=>({ev_network:n,distance:1,ev_connector_types:[k],ev_charging_units:[{connectors:{[k]:{port_count:2,power_kw:150}}}]});"
      "const l=[mk('EA','J1772COMBO'),mk('IONNA','TESLA'),mk('Tesla','TESLA'),mk('Tesla Destination','J1772COMBO'),mk('X','CHADEMO')];"
      "console.log(JSON.stringify([a.filterStations(l,true).map(s=>s.ev_network),a.filterStations(l).map(s=>s.ev_network)]))")
on, off = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
assert sorted(on) == ['EA', 'IONNA'] and sorted(off) == ['EA', 'IONNA', 'X'], (on, off)
print(f"ccs fixture: {c['off']} NACS-only -> {c['on']} with CCS ({c['ccsOnly']} CCS-only, {c['bad']} no-NACS/CCS dropped), 0 Tesla; synthetic ok")
print('CCS OK')

# Charging-plan math (pure functions in app.js): no charging / one stop / two stops / infeasible.
out = subprocess.check_output(['node', 'app/plan_test.mjs'], cwd=root, stderr=subprocess.DEVNULL).decode()
assert 'PLAN OK' in out, out
print('PLAN OK')
assert 'COST OK' in out, out
print('COST OK')
assert 'PLAN2 OK' in out, out
print('PLAN2 OK')
for k in ('PLAN3 OK', 'PLAN4 OK', 'BACKUP OK', 'ADAPT OK', 'RETARGET OK', 'PACE OK', 'OPT OK', 'COLLAPSE OK', 'NAMEDCHECK OK'):
    assert k in out, out
    print(k)

# Map swap candidates (pure fn): within 10 mi of the stop, nearest first, minus the stop and other planned stops; 'all' returns everything.
js = "const a=require('./app/app.js');const L=[{id:'a',latitude:28.50,longitude:-81.40},{id:'b',latitude:28.60,longitude:-81.40},{id:'c',latitude:28.51,longitude:-81.40},{id:'d',latitude:30,longitude:-81.40},{id:'e',latitude:28.52,longitude:-81.40}];console.log(JSON.stringify([a.swapCandidates(L,[28.5,-81.4],new Set(['a','e'])).map(x=>x.s.id),a.swapCandidates(L,[28.5,-81.4],new Set(['a']),'all').map(x=>x.s.id)]))"
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
assert got == [['c', 'b'], ['c', 'e', 'b', 'd']], got
print('MAPSWAP OK')

# Plan sync merge rule (pure fn): newer remote wins, equal keeps local, missing remote keeps local.
js = "const a=require('./app/app.js');const m=a.planMerge;console.log(JSON.stringify([m({ts:5},{updated:6}),m({ts:5},{updated:5}),m({ts:5},{updated:4}),m({ts:5},null),m(null,{updated:1}),m({ts:5},{})]))"
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
assert got == ['remote', 'local', 'local', 'local', 'remote', 'local'], got
print('PLANSYNC OK')

# Display-name cleaning (pure fn): raw AFDC names -> short readable names.
cases = [('Orlando, FL Rechargery @ Wawa - Futures Dr', 'Rechargery', 'Rechargery at Wawa · Futures Dr'), ('7Charge - Stuart 41164', '7CHARGE', '7Charge · Stuart'),
         ('Tampa, FL Electrify America - Walmart #1234', 'Electrify America', 'Electrify America · Walmart'), ('Wawa 5002', 'EVgo', 'Wawa'),
         ('Publix @ 5th Ave', None, 'Publix at 5th Ave'), ('Walmart Supercenter - 1200 S Main St Suite 4', None, 'Walmart Supercenter · 1200 S Main St Suite 4')]
js = "const a=require('./app/app.js');console.log(JSON.stringify(%s.map(c=>a.displayName(c[0],c[1]))))" % json.dumps(cases)
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root))
assert got == [c[2] for c in cases], got
print('NAME OK')

# Network brand labels (pure fn).
nets = {'RIVIAN_ADVENTURE': 'Rivian', 'EVGO NETWORK': 'EVgo', 'IONNA': 'IONNA', 'Electrify America': 'Electrify America', 'ChargePoint Network': 'ChargePoint', 'BP_PULSE': 'bp pulse', 'SHELL_RECHARGE': 'Shell Recharge', 'FRANCIS': 'Francis', '7CHARGE': '7Charge', 'BLINK': 'Blink', 'MERCEDES': 'Mercedes-Benz', 'FOO_BAR_CHARGE': 'Foo Bar Charge', None: 'Unknown network'}
js = "const a=require('./app/app.js');console.log(JSON.stringify(%s.map(k=>a.networkLabel(k))))" % json.dumps(list(nets))
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root))
assert got == list(nets.values()), got
print('NET OK')

# Learned Wh/mi selection (pure fn): manual beats learned; learned only with n >= 10 and the toggle on; minDepart floor keeps the plan feasible.
js = ("const a=require('./app/app.js');const f=a.pickWhMi;console.log(JSON.stringify([f({manual:300,learned:262,n:38}),f({manual:null,learned:262,n:38}),f({manual:null,learned:262,n:9}),f({manual:null,learned:262,n:38,useLearned:false}),f({manual:null,learned:null,n:null}),f({manual:null,learned:5000,n:40})]))")
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
want = [{'v': 300, 'src': 'manual'}, {'v': 262, 'src': 'learned'}, {'v': 280, 'src': 'default'}, {'v': 280, 'src': 'default'}, {'v': 280, 'src': 'default'}, {'v': 280, 'src': 'default'}]
assert got == want, got
print('LEARN OK')

# Leg split (pure fn): route cut at stop miles -> contiguous pieces that sum to the whole route.
js = ("const a=require('./app/app.js');const L=[[0,0],[0,1],[0,2],[0,3]];const P=a.splitLegs(L,[1.5*69.09,2.5*69.09]);"
      "const m=P.map(p=>a.cumMiles(p).pop());console.log(JSON.stringify({n:P.length,join:P.slice(1).every((p,i)=>p[0][1]===P[i][P[i].length-1][1]),ends:[P[0][0][1],P[2][P[2].length-1][1]],sum:m.reduce((x,y)=>x+y),tot:a.cumMiles(L).pop(),one:a.splitLegs(L,[]).length}))")
g = json.loads(subprocess.check_output(['node', '-e', js], cwd=root))
assert g['n'] == 3 and g['join'] and g['ends'] == [0, 3] and abs(g['sum'] - g['tot']) < 0.01 and g['one'] == 1, g
print('LEGLINES OK')

# Destination-first auto-send rule (pure fn): only a NEW plan in car mode with a PIN that is not yet sent/tried and not switched off.
js = ("const a=require('./app/app.js');const f=a.shouldAutoDest,b={pin:true,car:true,frozen:null,sent:false,tried:false,off:false};"
      "console.log(JSON.stringify([f(b),f({...b,frozen:{}}),f({...b,sent:true}),f({...b,tried:true}),f({...b,pin:false}),f({...b,car:false}),f({...b,off:true}),f(null)]))")
got = json.loads(subprocess.check_output(['node', '-e', js], cwd=root, stderr=subprocess.DEVNULL))
assert got == [True, False, False, False, False, False, False, False], got
print('DESTFIRST OK')
