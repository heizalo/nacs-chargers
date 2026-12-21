// Round-2 (6)(7): round-1 regression spot-checks, statMap persistence, accessibility quick pass. Tesla Worker fully mocked.
import { launch, state, okStatus, carBody } from './lib2.mjs';
const t = await launch(); const { ev, shot, view, geo, goto, waitFor, log, sleep, close, report } = t;
const S = n => { state.step = n; }; const J = x => JSON.stringify(x);
state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus() });
const route = async (to = 'Columbia, MD', wait = 3500) => { await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value=${J(to)};document.getElementById('rf').requestSubmit()})()`); await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(wait); };
const stops = () => ev(`(()=>[...document.querySelectorAll('#plan .pstop')].filter(e=>e.querySelector('.pname')).map(e=>(e.querySelector('.pname').textContent.slice(0,30)+' ['+e.querySelector('.spill')?.textContent+']')))()`);
try {
  await view(390, 1000, true); await geo(33.75, -84.39);
  // R1 car hang
  S('reg1-carhang'); state.car = 'hang'; await goto('', 2000); await ev("localStorage.tesla_pin='000000';localStorage.car_mode='1';localStorage.car_batt='90'"); const t0 = Date.now(); await goto('?car=1', 500);
  const ok = await waitFor("document.querySelectorAll('.row').length>0", 15000); log('REG#1 /car hangs: rows appear after (s)', ((Date.now() - t0) / 1000).toFixed(1), ok, '| card:', await ev("document.getElementById('carcard').innerText.replace(/\\n/g,' | ').slice(0,200)"));
  // R8 no ts
  S('reg8-nots'); state.car = 'x'; state.carFn = () => { const b = carBody({ battery_level: 55 }); delete b.ts; delete b.gps_ts; return b; }; await goto('?car=1', 4000); log('REG#8 /car w/o ts:', await ev("document.getElementById('carcard').innerText.replace(/\\n/g,' | ').slice(0,260)"));
  state.carFn = null; state.car = 'offline'; await ev("localStorage.car_mode='0'"); await goto('', 3000);
  // R4 triple tap send
  S('reg4-send'); await route(); state.send = 'slow'; state.tesla.length = 0; await ev("(()=>{const b=document.getElementById('plansend');b.click();b.click();b.click()})()"); await sleep(7500); log('REG#4 triple tap -> POST /send count', state.tesla.filter(x => x.path === '/send' && x.method === 'POST').length, '| button text', await ev("document.getElementById('plansend').textContent")); state.send = 'ok';
  // R2 overlapping submits
  S('reg2-overlap'); await ev(`(()=>{document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('rf').requestSubmit();setTimeout(()=>{document.getElementById('dest').value='Augusta, GA';document.getElementById('rf').requestSubmit()},400)})()`); await sleep(15000); log('REG#2 overlapping submits -> final msg:', await ev("document.getElementById('msg').textContent"));
  // statMap persistence after Replan across re-plan
  S('statmap'); await route('Columbia, MD'); const q = await ev("planNow.map(c=>priceQuery(c.s).id)"); const OFF = okStatus({ state: 'offline', trusted: false, ports_available: 0, reason: 'live-offline' });
  log('plan', J(await stops())); state.statusFn = async sp => (sp.id == q[1] ? OFF : okStatus()); await ev("document.querySelectorAll('#plan .rck')[1].click()"); await sleep(1500); await ev("document.getElementById('replan').click()"); await sleep(1000); log('after replan', J(await stops()));
  const sid = await ev("planNow[1].id"); await route('Columbia, MD'); log('re-plan same route (excluded cleared):', J(await stops()), '| excluded', J(await ev("[...excluded]")), '| statMap has offline entries:', J(await ev("[...statMap].map(([k,v])=>k+':'+v.state)")));
  state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ reason: 'fresh from /prices' }) });
  await ev("priceAt.forEach((v,k)=>priceAt.set(k,0))"); await route('Columbia, MD', 4000); log('after price cache expiry (/prices says online again):', J(await stops()), '| statMap still overrides?', J(await ev("[...statMap].map(([k,v])=>k+':'+v.state)")));
  await shot('R12-statmap-sticky');
  // ---- a11y ----
  S('a11y'); state.statusFn = null;
  const A = await ev(`(()=>{
    const lum=c=>{const m=c.match(/[\\d.]+/g).map(Number);const [r,g,b]=m.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*r+.7152*g+.0722*b};
    const bgOf=e=>{while(e){const c=getComputedStyle(e).backgroundColor;const m=c.match(/[\\d.]+/g).map(Number);if(m.length<4||m[3]>0.5)return c;e=e.parentElement}return 'rgb(255,255,255)'};
    const cr=e=>{const f=getComputedStyle(e).color,b=bgOf(e),L1=lum(f),L2=lum(b);return +(((Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05)).toFixed(2))};
    const out={};
    const pick=(sel)=>{const e=document.querySelector(sel);return e?{sel,txt:e.textContent.slice(0,30),ratio:cr(e),fs:getComputedStyle(e).fontSize,color:getComputedStyle(e).color,bg:bgOf(e)}:{sel,missing:true}};
    out.contrast=['#plan .spill.on','#plan .spill.afdc','#plan .spill.unv','#plan .spill.off','#plan .rck','#plan .pre','#plan .pcost','#plan .gap','#plan .verif','#tripsum .meta','#plan .dep','#plan .pdet','#carcard .meta','#adv_reset'].map(pick);
    out.rckLabels=[...document.querySelectorAll('#plan .rck')].map(b=>({text:b.textContent,aria:b.getAttribute('aria-label'),title:b.title})).slice(0,3);
    out.unlabeled=[...document.querySelectorAll('input,button,select,summary')].filter(e=>!(e.getAttribute('aria-label')||e.textContent.trim()||e.labels?.length||e.title)).map(e=>e.id||e.className||e.tagName).slice(0,15);
    out.dupIds=(()=>{const m={};document.querySelectorAll('[id]').forEach(e=>m[e.id]=(m[e.id]||0)+1);return Object.entries(m).filter(([k,v])=>v>1)})();
    out.priority={role:document.getElementById('adv_priority')?.getAttribute('role'),pressed:[...document.querySelectorAll('#adv_priority button')].map(b=>b.getAttribute('aria-pressed'))};
    out.pillState=[...document.querySelectorAll('#plan .spill')].slice(0,2).map(e=>({role:e.getAttribute('role'),aria:e.getAttribute('aria-label'),title:e.title}));
    out.hint={aria:document.querySelector('.hint')?.getAttribute('role')};
    out.tapTargets=[...document.querySelectorAll('#plan .rck,#plan button,#adv_reset')].map(b=>{const r=b.getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height)}).slice(0,6);
    out.stopCards=[...document.querySelectorAll('#plan .pstop')].slice(0,1).map(e=>e.getAttribute('role')||e.tagName);
    return out})()`);
  log('A11Y', J(A));
  await ev("document.getElementById('plansend')?.scrollIntoView()"); await shot('R13-a11y-plan');
  // focus retention after Re-check / Replan
  S('focus'); state.statusFn = async () => okStatus(); await ev("document.querySelectorAll('#plan .rck')[0].focus()"); const f0 = await ev("document.activeElement.className"); await ev("document.querySelectorAll('#plan .rck')[0].click()"); await sleep(1500); log('focus on Re-check before:', f0, '| after click+re-render:', await ev("document.activeElement.tagName + '.' + document.activeElement.className"));
} catch (e) { console.log('SCRIPT ERROR', e.stack); } finally { console.log(J(report())); console.log('live third-party fetches:', state.thirdparty.length, J(state.thirdparty.map(x => x.url.slice(0, 80)))); close(); process.exit(0); }
