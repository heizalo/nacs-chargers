// (2) Swap alternatives + PLAN3 end-to-end + markers + sent flags
import { boot, state, okStatus, finish, chargeTo } from './h3.mjs';
const t = await boot();
const { ev, sleep, log, S, J } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => { const k = h(q.id), un = k % 5 === 2; return { ok: true, price_kwh: 0.30 + (k % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: un ? okStatus({ state: 'unknown', trusted: false, source: null, checked_at: null, ports_available: null, ports_total: null, reason: 'no live source' }) : okStatus({ ports_available: k % 7, ports_total: 8 }) }; };
const snap = () => ev(`(()=>{const o=setting('car_whmi'),k=setting('car_kwh'),cons=m=>m*o/1000/k*100;
  return JSON.stringify(planNow.map((c,i,a)=>({n:i+1,id:c.id,name:c.name.slice(0,28),mile:+c.mile.toFixed(1),off:+(c.off||0).toFixed(2),arrive:+c.arrive.toFixed(2),chargeTo:+c.chargeTo.toFixed(2),min:Math.round(c.minutes),
   expArrive: i? +(a[i-1].chargeTo-cons(c.mile-a[i-1].mile+(c.off>0?c.off:0))).toFixed(2):null, nalts:(c.alts||[]).length})))})()`);
const chk = async lab => { const a = JSON.parse(await snap()); log(lab, 'stops:', a.map(x => `${x.n}:${x.name}@${x.mile} arr ${x.arrive} exp ${x.expArrive} to ${x.chargeTo}`).join(' | ')); const bad = a.filter(x => x.expArrive != null && Math.abs(x.expArrive - x.arrive) > 1); log(lab, bad.length ? 'PLAN3 MISMATCH ' + J(bad) : 'PLAN3 ok (arrive==prev chargeTo - cons, all within 1%)'); return a; };
const altInfo = idx => ev(`(()=>{const c=planNow[${idx}], pos=${idx}?planNow[${idx - 1}].mile:0, o=setting('car_whmi'),k=setting('car_kwh'),fl=setting('car_floor');
  const prevTo = ${idx}?planNow[${idx - 1}].chargeTo:startSoc().soc; const reach=reachableMiles(prevTo,fl,k,o);
  return JSON.stringify({pick:{id:c.id,mile:+c.mile.toFixed(1),score:c.score}, reach:+reach.toFixed(1), pos:+pos.toFixed(1), alts:(c.alts||[]).map(a=>({id:a.id,name:a.name.slice(0,30),mile:+a.mile.toFixed(1),trusted:a.trusted,off:a.off,score:a.score,ports:a.ports,inRange: (a.mile-pos+(a.off>0?a.off:0))<=reach+1e-9, ahead:a.mile>pos}))})})()`);
const markers = () => ev(`JSON.stringify({stop:[...document.querySelectorAll('.stop-marker')].map(e=>e.textContent),dest:document.querySelectorAll('.dest-pin').length, layers:planLayer.getLayers().length, tips:planLayer.getLayers().map(l=>l.getTooltip&&l.getTooltip()?l.getTooltip().getContent():null).filter(Boolean)})`);
try {
  S('plan'); await t.route(); await t.shot('W0-plan');
  let base = await chk('base'); log('markers', await markers());
  for (let i = 0; i < base.length; i++) { log('alts for stop', i + 1, await altInfo(i)); }
  // open the alternatives UI on stop 1
  S('open'); await ev("document.querySelectorAll('#plan .tl-alt')[0].click()"); await sleep(400);
  log('alts UI:', await ev("[...document.querySelectorAll('#plan .tl-opt')].map(o=>o.innerText.replace(/\\n/g,' / '))")); await t.shot('W1-alts-open');
  log('alt btn aria', await ev("document.querySelectorAll('#plan .tl-alt')[0].outerHTML.slice(0,260)"), 'focus after open:', await ev("document.activeElement.tagName+'.'+document.activeElement.className"));
  // send stops 1 and 2 first, then swap stop 1
  S('send12'); await ev("document.getElementById('plansend').click()"); await sleep(1100); await ev("document.getElementById('plansend').click()"); await sleep(1100);
  log('before swap rows:', J((await t.rows()).map(r => r.dot + ':' + (r.sent || 'unsent'))));
  // swap stop 1 -> first alt
  S('swap1'); const before = await snap();
  await ev("document.querySelectorAll('#plan .tl-alt')[0].click()").catch(() => 0); // toggles closed when open; reopen
  await ev("(()=>{if(!document.querySelector('#plan .tl-opt')) document.querySelectorAll('#plan .tl-alt')[0].click()})()"); await sleep(300);
  const pick = await ev("document.querySelector('#plan .tl-opt').dataset.id"); await ev("document.querySelector('#plan .tl-opt').click()"); await sleep(700);
  const after = await chk('after swap1'); log('swapped to', pick, 'stop1 now', after[0].id, 'markers', await markers()); log('rows after swap:', J((await t.rows()).map(r => r.dot + ':' + (r.sent || 'unsent') + ':' + r.name?.slice(0, 20)))); await t.shot('W2-after-swap1');
  log('focus after swap:', await ev("document.activeElement.tagName+'#'+document.activeElement.id+'.'+document.activeElement.className"));
  log('next highlight:', await ev("document.getElementById('plansend')?.dataset.key"), 'POSTs total', t.sends().length);
  // swap stop 2 then stop 3
  S('swap2'); await ev("document.querySelectorAll('#plan .tl-alt')[1].click()"); await sleep(300); const opts = await ev("document.querySelectorAll('#plan .tl-opt').length"); log('stop2 alt count', opts);
  log('DBG planAlt', await ev('planAlt'), 'opts', await ev("[...document.querySelectorAll('#plan .tl-opt')].map(o=>o.dataset.id)"), 'swaps', await ev('JSON.stringify([...swaps])'));
  if (opts) { await ev("document.querySelectorAll('#plan .tl-opt')[opts-1].click()"); await sleep(700); log('DBG after click swaps', await ev('JSON.stringify([...swaps])')); await chk('after swap2(last alt)'); log('markers', await markers()); }
  S('swap3'); await ev("document.querySelectorAll('#plan .tl-alt')[2].click()"); await sleep(300); const o3 = await ev("document.querySelectorAll('#plan .tl-opt').length"); if (o3) { await ev("document.querySelectorAll('#plan .tl-opt')[0].click()"); await sleep(700); await chk('after swap3'); }
  // swap stop 1 again -> later pins dropped?
  S('reswap1'); await ev("document.querySelectorAll('#plan .tl-alt')[0].click()"); await sleep(300); const o1 = await ev("document.querySelectorAll('#plan .tl-opt').length"); if (o1) { await ev("document.querySelectorAll('#plan .tl-opt')[Math.min(1,"+(0)+")].click()"); await sleep(700); await chk('after re-swap1'); log('swaps', await ev("JSON.stringify([...swaps])")); log('markers', await markers()); }
  // swap to an alt then change dest-side numbers; sent flags after swap all
  log('rows final:', J((await t.rows()).map(r => r.dot + ':' + (r.sent || 'unsent'))));
  await t.shot('W3-final');
  // swap + tap same ⋯ twice toggles; Esc closes?
  S('esc'); await ev("document.querySelectorAll('#plan .tl-alt')[0].click()"); await sleep(300); await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300); log('Esc closes alts?', await ev("document.querySelectorAll('#plan .tl-opt').length===0"));
  log('alt panel role/aria', await ev("document.querySelector('.tl-alts')?.outerHTML.slice(0,200)"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
