// (4b) stepper on stop 1 (up/down) and car-mode tap targets (1200x800, ?car)
import { boot, state, finish } from './h3.mjs';
const t = await boot({ desktop: true, w: 1200, h: 800, car_mode: true });
const { ev, sleep, log, S, J } = t;
const snap = () => ev(`(()=>{const o=setting('car_whmi'),k=setting('car_kwh'),cons=m=>m*o/1000/k*100; return JSON.stringify({stops:planNow.map((c,i,a)=>({n:i+1,arr:+c.arrive.toFixed(1),to:+c.chargeTo.toFixed(1),min:Math.round(c.minutes),ed:!!c.edited,ok:i?Math.abs(a[i-1].chargeTo-cons(c.mile-a[i-1].mile+(c.off>0?c.off:0))-c.arrive)<1:true})),gap:document.querySelector('#plan .gap')?.textContent,dest:[...document.querySelectorAll('#plan .tl-dest .tl-sub')].map(e=>e.textContent)})})()`);
const stepv = () => ev("document.querySelector('#plan .tl-stepv')?.textContent");
const btnSizes = () => ev(`JSON.stringify([...document.querySelectorAll('#plan button, #tripsum button, #carcard button, #plan input')].map(b=>{const r=b.getBoundingClientRect();return {k:b.className.split(' ')[0]+'/'+(b.textContent||b.getAttribute('aria-label')||'').slice(0,12),w:Math.round(r.width),h:Math.round(r.height),vis:r.width>0}}).filter(x=>x.vis).filter((v,i,a)=>a.findIndex(y=>y.k===v.k&&y.w===v.w&&y.h===v.h)===i))`);
try {
  S('plan'); await t.route(); log('body class', await ev("document.body.className"), 'CAR_MODE', await ev("CAR_MODE"));
  await t.shot('C0-car-plan');
  S('stop1'); await ev("document.querySelectorAll('#plan .tl-chip')[0].click()"); await sleep(200); log('open', await stepv());
  for (let i = 0; i < 9; i++) { await ev("document.querySelectorAll('#plan .tl-step button')[1].click()"); await sleep(100); } log('stop1 after 9 +', await stepv(), await snap()); await t.shot('C1-stop1-100');
  for (let i = 0; i < 20; i++) { await ev("document.querySelectorAll('#plan .tl-step button')[0].click()"); await sleep(80); } log('stop1 after 20 -', await stepv(), await snap()); await t.shot('C2-stop1-min');
  S('mid'); for (let i = 0; i < 3; i++) { await ev("document.querySelectorAll('#plan .tl-step button')[1].click()"); await sleep(80); } log('stop1 +3 from min', await stepv(), await snap());
  S('sizes'); await ev("document.querySelectorAll('#plan .tl-alt')[0].click()"); await sleep(300);
  const arr = JSON.parse(await btnSizes()); log('car-mode button sizes (<56 in height flagged)'); arr.forEach(x => console.log('   ', x.k, x.w + 'x' + x.h, x.h < 56 ? '<56 !!' : ''));
  await t.shot('C3-car-alts');
  const inputs = await ev("JSON.stringify([...document.querySelectorAll('#plan .tl-row, #plan .tl-alts button')].slice(0,3).map(e=>Math.round(e.getBoundingClientRect().height)))"); log('row heights', inputs);
  log('sent-row (after Send) size'); await ev("document.getElementById('plansend').click()"); await sleep(1000); log('sent label height', await ev("Math.round(document.querySelector('.tl-sent').getBoundingClientRect().height)"), 'next send btn', await ev("(()=>{const r=document.getElementById('plansend').getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height)})()"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
