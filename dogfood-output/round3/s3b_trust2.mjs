// (3b) flap-back recovery before Replan; auto re-check path produces banner; reload clears sticky statMap
import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot({ ls: ';localStorage.__rc_ms="0"' });
const { ev, sleep, log, S, J } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => ({ ok: true, price_kwh: 0.30 + (h(q.id) % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const st = { map: {}, q2c: {} };
state.statusFn = async sp => { const m = st.map[st.q2c[sp.id] ?? sp.id] || 'online'; if (m === 'offline') return okStatus({ state: 'offline', trusted: false, reason: 'live-offline' }); if (m === 'untrusted') return okStatus({ state: 'unknown', trusted: false, source: null, reason: 'no live source; no afdc fields' }); return okStatus(); };
const learn = async () => { const r = JSON.parse(await ev('JSON.stringify(cur.map(c=>[priceQuery(c).id,String(c.id)]))')); r.forEach(([q, c]) => st.q2c[q] = c); };
const names = () => ev("planNow.map(c=>c.id+':'+c.name.slice(0,14)).join(' | ')");
const ban = () => ev("(()=>{const b=document.getElementById('offban');return b?b.innerText.replace(/\\n/g,' '):null})()");
const rck = async i => { await ev("rcUntil.clear(); renderPlan()"); await sleep(200); await ev(`document.querySelectorAll('#plan .rck')[${i}].click()`); await sleep(1200); };
try {
  S('plan'); await t.route(); await learn(); const ids = await ev("planNow.map(c=>String(c.id))");
  S('flap'); st.map[ids[0]] = 'offline'; st.map[ids[2]] = 'untrusted'; await rck(0); await rck(2); log('both pending:', await ban());
  st.map[ids[0]] = 'online'; await rck(0); log('s1 back online:', await ban()); st.map[ids[2]] = 'online'; await rck(2); log('s3 back online:', await ban());
  log('plan', await names(), 'pendingOff', await ev("pendingOff.size"));
  await t.shot('T6-flap');
  // offline -> Replan -> reload page (statMap in memory): does the stop return?
  S('sticky-reload'); st.map[ids[0]] = 'offline'; await rck(0); await ev("document.getElementById('replan').click()"); await sleep(500); log('after replan', await names());
  st.map = {}; await t.send('Page.reload'); await sleep(3500); await t.route(); log('after reload+route (all online)', await names());
  // auto re-check path
  S('auto'); await ev("localStorage.__rc_ms='3000'"); await t.send('Page.reload'); await sleep(3500); await t.route(); await learn(); const ids2 = await ev("planNow.map(c=>String(c.id))"); log('plan', await names());
  st.map[ids2[1]] = 'untrusted'; state.statusReqs = []; await sleep(9000); log('auto re-check: reqs', state.statusReqs.length, 'banner:', await ban()); await t.shot('T7-auto-banner');
  // replan from auto banner, no manual recheck was pressed
  await ev("document.getElementById('replan')?.click()"); await sleep(600); log('after replan', await names());
  // timers: how many /status per 10 min with N planned stops (rc_ms back to default)? measure per-tick
  log('status reqs/tick with', ids2.length, 'planned stops ~', ids2.length, 'GET /status every', 3, 's (test hook); default 600 s => ', ids2.length, 'per 10 min');
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
