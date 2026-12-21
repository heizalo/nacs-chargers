import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot(); const { ev, sleep, log } = t;
state.priceFn = q => ({ ok: true, price_kwh: 0.4, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const foc = () => ev("(()=>{const a=document.activeElement;return a.tagName+'#'+a.id+'.'+a.className+' | connected='+a.isConnected})()");
const real = async sel => { await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'})`); await sleep(300); const r = JSON.parse(await ev(`JSON.stringify((()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})())`)); for (const type of ['mousePressed', 'mouseReleased']) await t.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 }); await sleep(900); };
try {
  await t.route();
  await real('#plansend'); log('focus after real tap on Send:', await foc(), '| POSTs', t.sends().length);
  await real('.tl-chip'); log('focus after real tap on chip:', await foc());
  await real('.tl-step button:last-child'); log('focus after real tap on +:', await foc());
  await real('.tl-alt'); log('focus after real tap on ⋯:', await foc());
  await real('.tl-opt'); log('focus after real tap on alt option (swap):', await foc());
  log('scroll position preserved? scrollY', await ev("scrollY"), 'plan top', await ev("Math.round(document.getElementById('plan').getBoundingClientRect().top)"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
