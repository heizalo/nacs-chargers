import { boot, state, okStatus, carBody, finish } from './h3.mjs';
const t = await boot(); const { ev, sleep, log, J } = t;
state.priceFn = q => ({ ok: true, price_kwh: 0.4, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
try {
  await t.route();
  log('stops', await ev("JSON.stringify(planNow.map((c,i)=>[i+1,typeof c.id,c.id,c.name.slice(0,16),c.s.latitude.toFixed(2),c.s.longitude.toFixed(2)]))"));
  log('send btn sids', await ev("JSON.stringify([...document.querySelectorAll('.tl-send')].map(b=>[b.dataset.sid,b.dataset.key,b.id]))"));
  const ll = JSON.parse(await ev("JSON.stringify([planNow[2].s.latitude,planNow[2].s.longitude])"));
  state.carFn = () => carBody({ lat: ll[0] - 8 / 69, lon: ll[1], gps_ts: Date.now() }); await ev("document.querySelector('#carcard button')?.click()"); await sleep(1500); await ev("renderPlan()");
  log('etas', await ev("JSON.stringify(planNow.map((c,i)=>[i+1,Math.round(etaToStop(c))]))"), 'banner', await ev("document.getElementById('precond')?.innerText.replace(/\\n/g,' ')"));
  log('dbg', await ev("JSON.stringify({car:[carData.lat,carData.lon], s3:[planNow[2].s.latitude,planNow[2].s.longitude], types:[typeof planNow[2].s.latitude], hav:hav([carData.lon,carData.lat],[planNow[2].s.longitude,planNow[2].s.latitude]), hav2:hav([carData.lat,carData.lon],[planNow[2].s.latitude,planNow[2].s.longitude]), mph:trip.miles/(trip.secs/3600)})"));
  log('map', await ev("JSON.stringify(planNow.map((c,i)=>[i+1,c.id,c.name.slice(0,14),(c.s.station_name||'').slice(0,14),c.s.id,+c.s.latitude.toFixed(2),'mile',+c.mile.toFixed(0)]))"), await ev("JSON.stringify(planItems.map(x=>[x.key,x.c&&x.c.s&&x.c.s.id,x.ll]))"));
  const n0 = t.sends().length; await ev("document.getElementById('precondsend').click()"); await sleep(1200); log('POSTs +', t.sends().length - n0);
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
