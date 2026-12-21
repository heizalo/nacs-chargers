// (3) trust-loss / offline banners, Replan, recovery, auto re-check, status params; (8) offline sticky regression
import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot({ ls: ';localStorage.__rc_ms="0"' });
const { ev, sleep, log, S, J, waitFor } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => ({ ok: true, price_kwh: 0.30 + (h(q.id) % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const st = { map: {}, q2c: {} }; // st.map keyed by charger id; q2c: status-query id -> charger id // id -> 'offline' | 'untrusted' | 'online'
state.statusFn = async sp => { const m = st.map[st.q2c[sp.id] ?? sp.id] || 'online'; if (m === 'offline') return okStatus({ state: 'offline', trusted: false, reason: 'live-offline' }); if (m === 'untrusted') return okStatus({ state: 'unknown', trusted: false, source: null, reason: 'no live source; no afdc fields' }); return okStatus(); };
const names = () => ev("planNow.map(c=>c.id+':'+c.name.slice(0,14)).join(' | ')");
const ban = () => ev("(()=>{const b=document.getElementById('offban');return b?b.innerText.replace(/\\n/g,' ')+' role='+b.getAttribute('role'):null})()");
const rck = async i => { state.statusReqs = []; await ev(`document.querySelectorAll('#plan .rck')[${i}].click()`); await sleep(1200); };
try {
  const learn = async () => { const r = JSON.parse(await ev('JSON.stringify(cur.map(c=>[priceQuery(c).id,String(c.id)]))')); r.forEach(([q, c]) => st.q2c[q] = c); };
  S('plan'); await t.route(); await learn(); const ids = await ev("planNow.map(c=>String(c.id))"); log('plan', await names());
  // a) trust loss on stop 2
  S('a-trustloss'); st.map[ids[1]] = 'untrusted'; await rck(1);
  log('status req params', J(state.statusReqs.slice(0, 2)), 'n', state.statusReqs.length);
  log('banner', await ban()); log('plan unchanged?', await names()); log('row2 pill', await ev("document.querySelectorAll('#plan .tl-row')[1].querySelector('.spill').textContent")); await t.shot('T1-trustloss-banner');
  log('banner focus/position', await ev("(()=>{const b=document.getElementById('offban');const r=b.getBoundingClientRect();return JSON.stringify({top:r.top,h:r.height,parentFirst:b.parentElement.firstElementChild===b, replanH:document.getElementById('replan').getBoundingClientRect().height})})()"));
  await ev("document.getElementById('replan').click()"); await sleep(800); log('after Replan', await names(), '| banner', await ban()); await t.shot('T2-after-replan');
  log('excluded', await ev("JSON.stringify([...excluded])"), 'statMap for excluded', await ev(`JSON.stringify(statMap.get(${ids[1]}))`));
  // b) offline on stop 1 + trust loss on stop 3 at once
  S('b-two'); const ids2 = await ev("planNow.map(c=>String(c.id))"); st.map[ids2[0]] = 'offline'; st.map[ids2[2]] = 'untrusted';
  await rck(0); log('after offline s1 banner', await ban()); await rck(2); log('after + trustloss s3 banner', await ban()); await t.shot('T3-two-mixed');
  // flapping back before replan
  S('c-flap'); st.map[ids2[0]] = 'online'; st.map[ids2[2]] = 'online'; await ev("rcUntil.clear()"); await rck(0); log('s1 recovered online -> banner', await ban()); await ev("rcUntil.clear()"); await rck(2); log('s3 recovered -> banner', await ban());
  // d) offline -> Replan -> status returns online: does the stop ever come back?
  S('d-sticky'); st.map[ids2[0]] = 'offline'; await ev("rcUntil.clear()"); await rck(0); await ev("document.getElementById('replan').click()"); await sleep(600); log('after replan s1 excluded', await names());
  st.map = {}; // everything online again
  log('re-submit route (status all online now)'); await t.route(); await learn(); log('plan after resubmit', await names(), '| excluded', await ev("JSON.stringify([...excluded])"), '| statMap offline entries', await ev("JSON.stringify([...statMap].filter(([k,v])=>v.state==='offline'||v.trusted!==true).map(([k,v])=>k+':'+v.state))"));
  await t.shot('T4-after-resubmit');
  // e) auto re-check (planned stops every RC_MS): reload with rc_ms=4000, make stop 2 untrusted server-side silently
  S('e-auto'); await ev("localStorage.__rc_ms='4000'"); await t.route(); await learn(); const ids3 = await ev("planNow.map(c=>String(c.id))"); st.map[ids3[1]] = 'offline'; await sleep(1500);
  state.statusReqs = []; await ev("localStorage.__rc_ms='4000'"); await t.send('Page.reload'); await sleep(3500); await t.route(); await learn(); st.map[ids3[1]] = 'offline'; await sleep(12000);
  log('auto re-check requests seen:', state.statusReqs.length, '| banner', await ban()); await t.shot('T5-auto');
  // f) offline stop on a SENT row
  S('f-sent'); st.map = {}; await ev("localStorage.__rc_ms='0'"); await t.send('Page.reload'); await sleep(3500); await t.route(); await learn();
  const ids4 = await ev("planNow.map(c=>String(c.id))"); await ev("document.getElementById('plansend').click()"); await sleep(1000); st.map[ids4[0]] = 'offline'; await ev("rcUntil.clear()"); await rck(0);
  log('sent stop1 now offline: banner', await ban(), '| row1 sent text', await ev("document.querySelector('#plan .tl-row .tl-sent')?.textContent")); await ev("document.getElementById('replan').click()"); await sleep(600);
  log('after replan', await names(), '| rows', J((await t.rows()).map(r => r.dot + ':' + (r.sent || 'unsent'))), '| next', await ev("document.getElementById('plansend')?.dataset.key"));
  // g) whole /status fails (500 / hang) -> no banner / no change
  S('g-fail'); st.map = {}; state.statusFn = async () => ({ __http: 500, body: {} }); await ev("rcUntil.clear()"); await rck(0); log('500: banner', await ban(), 'plan', await names());
  state.statusFn = async () => 'hang'; await ev("rcUntil.clear()"); await ev("document.querySelectorAll('#plan .rck')[0].click()"); await sleep(9500); log('hang 8s: banner', await ban(), 'rck disabled?', await ev("document.querySelectorAll('#plan .rck')[0].disabled"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t, () => 'statusReqs total ' + (state.statusReqs || []).length);
