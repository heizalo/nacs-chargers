// (1b multi-leg send) + (5) map markers/pan/clear/leaks + (6) reload behaviour
import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot();
const { ev, sleep, log, S, J, waitFor } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => ({ ok: true, price_kwh: 0.30 + (h(q.id) % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const heap = async () => { const m = (await t.send('Performance.getMetrics')).metrics; return { heapMB: Math.round(m.find(x => x.name === 'JSHeapUsedSize').value / 1e5) / 10, nodes: m.find(x => x.name === 'Nodes').value, listeners: m.find(x => x.name === 'JSEventListeners').value }; };
const mapStats = () => ev(`JSON.stringify({layers:Object.keys(map._layers).length, planLayer:planLayer?planLayer.getLayers().length:null, stopMarkers:document.querySelectorAll('.stop-marker').length, destPins:document.querySelectorAll('.dest-pin').length, icons:document.querySelectorAll('.leaflet-marker-icon').length, tiles:document.querySelectorAll('.leaflet-tile').length, planNow:planNow.length, items:planItems.length, hasOldLayerOnMap:Object.values(map._layers).filter(l=>l instanceof L.LayerGroup).length})`);
const trip2 = async () => { await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('addleg').click();const l=document.querySelectorAll('#legs input');l[0].value='Augusta, GA';document.getElementById('rf').requestSubmit()})()`); await waitFor("/-leg trip ·/.test(document.getElementById('msg').textContent) && !/pricing…/.test(document.getElementById('tripsum').innerText)", 90000); await sleep(2500); };
try {
  // ---- single route map checks
  S('single'); await t.route(); log('stats', await mapStats());
  const centre0 = await ev("JSON.stringify(map.getCenter())"); const z0 = await ev("map.getZoom()");
  // tap row 3 -> pan
  await ev("document.querySelectorAll('#plan .tl-row')[2].click()"); await sleep(900);
  const c1 = JSON.parse(await ev("JSON.stringify(map.getCenter())")); const s3 = JSON.parse(await ev("JSON.stringify(planItems[2].ll)"));
  log('tap row 3: centre now', J(c1), 'stop3 ll', J(s3), 'dist(deg)', Math.hypot(c1.lat - s3[0], c1.lng - s3[1]).toFixed(4), 'zoom', z0, '->', await ev("map.getZoom()"), '| sel class rows', await ev("document.querySelectorAll('#plan .tl-row.sel').length"), '| marker .on', await ev("[...document.querySelectorAll('.stop-marker.on')].map(e=>e.textContent)")); await t.shot('M1-row-tap-pan');
  // tap marker -> row sel + scroll
  await ev("document.querySelectorAll('.stop-marker')[0].dispatchEvent(new MouseEvent('click',{bubbles:true}))"); await sleep(600); log('tap marker 1: sel rows', await ev("[...document.querySelectorAll('#plan .tl-row.sel')].map(r=>r.id)"), '| on', await ev("[...document.querySelectorAll('.stop-marker.on')].map(e=>e.textContent)"));
  // tap dest row
  await ev("document.querySelector('#plan .tl-dest').click()"); await sleep(600); const cd = JSON.parse(await ev("JSON.stringify(map.getCenter())")); log('tap dest row: centre', J(cd), 'dest ll', await ev("JSON.stringify(planItems.at(-1).ll)"), 'dest pin .on', await ev("document.querySelectorAll('.dest-pin.on').length"));
  // tap row when swiped far: zoom behaviour & start row tap (no handler)
  // switch to nearby / other states
  S('leaks'); const base = await heap(); log('heap/nodes/listeners after 1 plan', J(base), 'map', await mapStats());
  const rows = []; for (let i = 0; i < 10; i++) { await ev("document.getElementById('rf').requestSubmit()"); await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(2600); const hp = await heap(); const ms = JSON.parse(await mapStats()); rows.push({ i: i + 1, ...hp, layers: ms.layers, stopMarkers: ms.stopMarkers, icons: ms.icons, planLayer: ms.planLayer, groups: ms.hasOldLayerOnMap }); }
  rows.forEach(r => console.log('   plan#' + r.i, J(r)));
  // alternate: 10 swaps + 10 stepper changes + 10 re-render cycles
  S('rerender'); const before = JSON.parse(await mapStats()), hb = await heap(); for (let i = 0; i < 30; i++) { await ev("renderPlan()"); } const after = JSON.parse(await mapStats()), ha = await heap(); log('30 renderPlan(): layers', before.layers, '->', after.layers, 'heap', hb.heapMB, '->', ha.heapMB, 'nodes', hb.nodes, '->', ha.nodes, 'listeners', hb.listeners, '->', ha.listeners);
  // ---- trip (2 legs)
  S('trip'); await trip2(); log('trip stats', await mapStats()); await t.shot('M2-trip2');
  log('tripsum:', await ev("document.getElementById('tripsum').innerText.replace(/\\n/g,' | ')").then(x => x.slice(0, 400)));
  log('rows', J((await t.rows()).map(r => r.dot + ':' + (r.name || '').slice(0, 22))));
  log('marker numbers', await ev("[...document.querySelectorAll('.stop-marker')].map(e=>e.textContent)"), 'tooltips', await ev("planLayer.getLayers().map(l=>l.getTooltip&&l.getTooltip()?l.getTooltip().getContent().slice(0,18):null).filter(Boolean)"));
  // multi-leg send walk: tap each row's Send in order, check payload + #tripsend label consistency
  S('trip-send'); const keys = await ev("planItems.filter(x=>x.kind==='stop'||x.kind==='dest').map(x=>x.key)"); log('keys', J(keys));
  for (const k of keys.slice(0, 3)) { const n0 = t.sends().length; await ev(`document.querySelector('.tl-send[data-key="${k}"]').click()`); await sleep(1100); log('row send', k, '+', t.sends().length - n0, t.sendBodyRaw().at(-1), '| #tripsend label:', await ev("document.getElementById('tripsend').textContent"), '| Next:', await ev("[...document.querySelectorAll('#tripsum .meta')].map(e=>e.textContent).find(x=>/^Next:/.test(x))"), '| plansend', await ev("document.getElementById('plansend')?.dataset.key")); }
  // now use the trip-summary button and see which it sends vs row highlight
  const n1 = t.sends().length; await ev("document.getElementById('tripsend').click()"); await sleep(1100); log('tripsend sends', t.sendBodyRaw().at(-1), '+', t.sends().length - n1, '| plansend now', await ev("document.getElementById('plansend')?.dataset.key"), '| sent rows', J((await t.rows()).map(r => r.dot + ':' + (r.sent ? 'S' : '-'))));
  // out-of-order: send leg 2's first stop (row after dest0) then check tripSent
  const k2 = keys.find(k => k.startsWith('1:')); const n2 = t.sends().length; await ev(`document.querySelector('.tl-send[data-key="${k2}"]')?.click()`); await sleep(1100); log('out of order leg2 send', k2, '+', t.sends().length - n2, '| tripSent', await ev("tripSent"), '| tripsend label', await ev("document.getElementById('tripsend').textContent"), '| plansend', await ev("document.getElementById('plansend')?.dataset.key"));
  log('trip_v1 ls', await ev("localStorage.trip_v1")); await t.shot('M3-trip-sent');
  // select leg 2 -> map markers
  S('leg2'); await ev("document.getElementById('leg1').click()"); await sleep(1500); log('after select leg 2: stats', await mapStats(), 'plan rows', (await t.rows()).length); await t.shot('M4-leg2');
  // ---- reload behaviour (6)
  S('reload'); await t.send('Page.reload'); await sleep(4000);
  log('RELOAD: plan display', await ev("document.getElementById('plan').style.display"), '| plan text', await ev("document.getElementById('plan').innerText.slice(0,120)"), '| tripsum', await ev("document.getElementById('tripsum').style.display+' '+document.getElementById('tripsum').innerText.slice(0,100)"), '| inputs', await ev("JSON.stringify([from.value,dest.value,[...document.querySelectorAll('#legs input')].map(i=>i.value)])"), '| clear btn hidden', await ev("document.getElementById('cleartrip').hidden"), '| mode', await ev("mode"), '| msg', await ev("document.getElementById('msg').textContent"), '| markers', await ev("document.querySelectorAll('.stop-marker').length"));
  await t.shot('M5-after-reload');
  await t.route0; 
  // resubmit same trip: sent rows?
  await trip2(); log('RESUBMIT after reload: rows sent state', J((await t.rows()).map(r => r.dot + ':' + (r.sent || '-'))), '| tripSent', await ev("tripSent"), '| sentAt', await ev("sentAt.size")); await t.shot('M6-resubmit-sent-ghost');
  // Clear trip
  S('clear'); await ev("document.getElementById('cleartrip').click()"); await sleep(1000); log('after Clear: stats', await mapStats(), '| plan display', await ev("document.getElementById('plan').style.display"), '| trip_v1', await ev("localStorage.trip_v1"), '| planIds', await ev("planIds.size"), '| tripsum', await ev("document.getElementById('tripsum').style.display")); await t.shot('M7-after-clear');
  // single route then switch to nearby tab
  S('tabs'); await t.route(); await ev("document.getElementById('segn')?.click()"); await sleep(1500); log('after switching to Nearby: stats', await mapStats(), '| plan display', await ev("document.getElementById('plan').style.display"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
