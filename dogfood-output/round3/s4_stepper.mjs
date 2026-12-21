// (4) depart-% stepper: bounds, downstream effect, persistence, car-mode tap targets
import { boot, state, okStatus, finish, chargeTo } from './h3.mjs';
const t = await boot();
const { ev, sleep, log, S, J } = t;
const snap = () => ev(`(()=>{const o=setting('car_whmi'),k=setting('car_kwh'),cons=m=>m*o/1000/k*100; return JSON.stringify({feas:undefined,stops:planNow.map((c,i,a)=>({n:i+1,arr:+c.arrive.toFixed(1),to:+c.chargeTo.toFixed(1),min:Math.round(c.minutes),ed:!!c.edited,ok:i?Math.abs(a[i-1].chargeTo-cons(c.mile-a[i-1].mile+(c.off>0?c.off:0))-c.arrive)<1:true})),totals:document.getElementById('plantotals')?.textContent,gap:document.querySelector('#plan .gap')?.textContent,dest:[...document.querySelectorAll('#plan .tl-dest .tl-sub')].map(e=>e.textContent)})})()`);
const open = i => ev(`document.querySelectorAll('#plan .tl-chip')[${i}].click()`);
const step = async (i, dir, n = 1) => { for (let k = 0; k < n; k++) { if (!(await ev(`!!document.querySelectorAll('#plan .tl-step')[0]`))) await open(i); await ev(`document.querySelectorAll('#plan .tl-step button')[${dir > 0 ? 1 : 0}].click()`); await sleep(120); } };
const stepv = () => ev("document.querySelector('#plan .tl-stepv')?.textContent");
try {
  S('plan'); await t.route(); log('base', await snap());
  // lower stop 2 repeatedly to the floor
  S('down'); await open(1); log('stepper open', await stepv(), '| aria', await ev("document.querySelector('.tl-step').innerHTML.slice(0,300)"));
  for (let i = 0; i < 12; i++) { await ev("document.querySelectorAll('#plan .tl-step button')[0].click()"); await sleep(100); const v = await stepv(); if (i < 3 || i > 5) log('  − press', i + 1, v, '| chip', await ev("document.querySelectorAll('#plan .tl-chip')[1].textContent")); }
  log('after lowering stop 2 to min', await snap()); await t.shot('P1-stop2-min'); 
  log('chip text when edited:', await ev("document.querySelectorAll('#plan .tl-chip')[1].textContent + ' | class ' + document.querySelectorAll('#plan .tl-chip')[1].className"));
  log('next rows', J((await t.rows()).map(r => r.dot + ':' + r.sub + ' | ' + r.chip)));
  // Auto restores
  S('auto'); await ev("[...document.querySelectorAll('#plan .tl-step button')].find(b=>b.textContent==='Auto').click()"); await sleep(300); log('after Auto', await snap());
  // raise stop 1 to 100
  S('up'); await ev("document.querySelectorAll('#plan .tl-step').length && 0"); await step(0, +1, 9); log('stop1 value after 9 +', await stepv()); await step(0, +1, 3); log('3 more +', await stepv(), '| upDisabled?', await ev("document.querySelectorAll('#plan .tl-step button')[1].disabled")); log('snap', await snap()); await t.shot('P2-stop1-100');
  // lower stop 1 to min -> effect on stop 2
  S('down1'); await step(0, -1, 20); log('stop1 min:', await stepv(), await snap()); await t.shot('P3-stop1-min');
  // persistence: re-render, select leg, tap rows, swap alternate, reload
  S('persist'); await ev("renderPlan()"); log('after renderPlan', (JSON.parse(await snap())).stops.map(x => x.ed + ':' + x.to).join(','));
  await sleep(31000); log('after 31 s timer', (JSON.parse(await snap())).stops.map(x => x.ed + ':' + x.to).join(','));
  await t.send('Page.reload'); await sleep(3500); log('after reload: plan visible?', await ev("document.getElementById('plan').style.display"), 'departEd', await ev("departEd.size"), 'ls keys', await ev("Object.keys(localStorage).join(',')"));
  // swap stop after edit: edited depart for swapped-out stop id ignored; stale entry kept
  S('swap'); await t.route(); await step(0, +1, 2); log('stop1 edited to', await stepv()); await ev("document.querySelectorAll('#plan .tl-alt')[0].click()"); await sleep(300); await ev("document.querySelectorAll('#plan .tl-opt')[0].click()"); await sleep(600); log('after swapping edited stop 1', await snap(), 'departEd', await ev("JSON.stringify([...departEd])"));
  // re-submit route clears?
  S('resubmit'); await t.route(); log('after resubmit departEd', await ev("departEd.size"), 'swaps', await ev("swaps.size"));
  // tap target sizes: phone
  S('targets-phone'); await step(1, -1, 1); const sz = () => ev(`JSON.stringify([...document.querySelectorAll('#plan button, #plan .tl-row')].filter(e=>e.tagName==='BUTTON').map(b=>{const r=b.getBoundingClientRect();return b.className.split(' ')[0]+'/'+(b.textContent||'').slice(0,10)+' '+Math.round(r.width)+'x'+Math.round(r.height)}).filter((v,i,a)=>a.indexOf(v)===i).slice(0,24))`);
  log('phone sizes', await sz());
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
