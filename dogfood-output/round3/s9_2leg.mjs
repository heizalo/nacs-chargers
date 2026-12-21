// per-row Send across 2 legs (Atlanta -> Augusta -> Orlando)
import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot(); const { ev, sleep, log, J, waitFor } = t;
state.priceFn = q => ({ ok: true, price_kwh: 0.4, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
try {
  await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Augusta, GA';document.getElementById('addleg').click();document.querySelectorAll('#legs input')[0].value='Orlando, FL';document.getElementById('rf').requestSubmit()})()`);
  await waitFor("/-leg trip/.test(document.getElementById('msg').textContent) || /Trip summary/.test(document.getElementById('tripsum').innerText)", 90000); await sleep(3500);
  log('tripsum', (await ev("document.getElementById('tripsum').innerText.replace(/\\n/g,' | ')")).slice(0, 500));
  log('rows leg1', J((await t.rows()).map(r => r.key + ':' + (r.name || '').slice(0, 20))));
  const lk = await ev("document.getElementById('leg1')?.outerHTML.slice(0,120)"); log('leg buttons', lk, await ev("[...document.querySelectorAll('#tripsum button')].map(b=>b.id+':'+b.textContent.slice(0,24))"));
  const send = async lab => { const n = t.sends().length; await ev("document.getElementById('plansend')?.click()"); await sleep(1100); log(lab, 'POSTs +', t.sends().length - n, t.sendBodyRaw().at(-1), '| plansend key', await ev("document.getElementById('plansend')?.dataset.key"), '| tripsend', await ev("document.getElementById('tripsend')?.textContent"), '| tripSent', await ev("tripSent")); };
  for (let i = 0; i < 3; i++) await send('leg1 send ' + (i + 1));
  await ev("document.getElementById('leg1').click()"); await sleep(1500);
  log('LEG 2 rows', J((await t.rows()).map(r => r.key + ':' + (r.name || '').slice(0, 20) + ':' + (r.sent ? 'S' : '-'))), '| plansend', await ev("document.getElementById('plansend')?.dataset.key"), '| tripsend', await ev("document.getElementById('tripsend')?.textContent"));
  await t.shot('L2-leg2');
  for (let i = 0; i < 3; i++) await send('leg2 send ' + (i + 1));
  log('payloads', J(t.sendBodies())); log('final rows leg2', J((await t.rows()).map(r => r.key + ':' + (r.sent ? 'S' : '-'))));
  await ev("document.getElementById('leg0').click()"); await sleep(1200); log('back to leg1 rows', J((await t.rows()).map(r => r.key + ':' + (r.sent ? 'S' : '-'))), 'plansend', await ev("document.getElementById('plansend')?.dataset.key"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
