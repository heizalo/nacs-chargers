# AFDC nearest audit -> /prices. usage: audit.py  (reads NREL_API_KEY from .env)
import json,urllib.request,urllib.parse,re,collections,sys
key=re.search(r'NREL_API_KEY=(\S+)',open('.env').read()).group(1).strip('"\'')
W='https://tesla-send.heizalo.workers.dev/prices'
CITIES={'Minneapolis':(44.98,-93.27),'Orlando':(28.5383,-81.3792),'Atlanta':(33.749,-84.388)}
out={}
for city,(la,lo) in CITIES.items():
  for tesla in (False,True):
    p={'api_key':key,'latitude':la,'longitude':lo,'radius':50,'fuel_type':'ELEC','ev_charging_level':'dc_fast','status':'E','limit':200}
    if tesla: p['ev_connector_type']='TESLA'
    u='https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json?'+urllib.parse.urlencode(p)
    r=json.load(urllib.request.urlopen(u,timeout=60))
    sts=[s for s in r['fuel_stations'] if not re.match(r'tesla',s.get('ev_network') or '',re.I)]
    rows=[{'network':s.get('ev_network'),'id':(s.get('ev_network_ids') or {}).get('station',[s['id']])[0] if (s.get('ev_network_ids') or {}).get('station') else s['id'],'lat':s['latitude'],'lon':s['longitude'],'state':s['state'],'name':s['station_name'],'afdc':s.get('ev_pricing') or '','afdc_status':s.get('status_code'),'afdc_confirmed':s.get('date_last_confirmed'),'afdc_open':s.get('open_date'),'dc_count':s.get('ev_dc_fast_num')} for s in sts]
    res=[]
    for i in range(0,len(rows),60):
      req=urllib.request.Request(W,json.dumps(rows[i:i+60]).encode(),{'Content-Type':'application/json','Origin':'https://heizalo.github.io','User-Agent':'Mozilla/5.0'})
      res+=json.load(urllib.request.urlopen(req,timeout=120))
    agg=collections.defaultdict(lambda:collections.Counter())
    for row,x in zip(rows,res): agg[row['network']][(x['source'],x['price_kwh'])]+=1
    print(f'## {city} tesla_conn={tesla} total={len(r["fuel_stations"])} nonTesla={len(rows)}')
    for n,c in sorted(agg.items()): print('  ',n,dict((f'{a}:{b}',k) for (a,b),k in c.items()))
    out[f'{city}-{tesla}']=list(zip(rows,res))
json.dump(out,open('/tmp/audit.json','w'))
