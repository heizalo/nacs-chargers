import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot(); const { ev, sleep, log, J } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => { const k = h(q.id), un = k % 5 === 2; return { ok: true, price_kwh: 0.30 + (k % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: un ? okStatus({ state: 'unknown', trusted: false, source: null, checked_at: null, ports_available: null, ports_total: null, reason: 'no live source' }) : okStatus({ ports_available: k % 7, ports_total: 8 }) }; };
try {
  await t.route();
  const names = () => ev("planNow.map(c=>c.id+':'+c.name.slice(0,16)+'@'+c.mile.toFixed(0)).join(' | ')");
  log('base', await names());
  const open=async i=>{await ev(`document.querySelectorAll('#plan .tl-alt')[${i}].click()`);await sleep(300);return ev("[...document.querySelectorAll('#plan .tl-opt')].map(o=>o.dataset.id+' '+o.querySelector('.tl-optn').textContent.slice(0,22)+' | '+o.querySelector('.tl-optm').textContent)");};
  await ev("document.getElementById('plansend').click()"); await sleep(1100); await ev("document.getElementById('plansend').click()"); await sleep(1100);
  await ev("document.getElementById('plansend').click()"); await sleep(1100); await ev("document.getElementById('plansend').click()"); await sleep(1100);
  log('stop1 opts', J(await open(0)));
  await ev("document.querySelectorAll('#plan .tl-opt')[0].click()"); await sleep(800);
  log('after swap1', await names(), 'swaps', await ev("JSON.stringify([...swaps])"));
  const o2 = await open(1); log('stop2 opts', J(o2));
  log('before click: planAlt', await ev('planAlt'), 'planNow alts s2', await ev("JSON.stringify(planNow[1].alts.map(a=>a.id))"));
  await ev("document.querySelectorAll('#plan .tl-opt')[2].click()"); await sleep(800);
  log('after swap2', await names(), 'swaps', await ev("JSON.stringify([...swaps])"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
