// (9) a11y: contrast, aria, focus after Send/Swap/stepper; (8) Advanced invalid inputs; GC-forced leak check
import { boot, state, okStatus, finish } from './h3.mjs';
const t = await boot();
const { ev, sleep, log, S, J } = t;
state.priceFn = q => ({ ok: true, price_kwh: 0.4, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const foc = () => ev("(()=>{const a=document.activeElement;return a?(a.tagName+'#'+a.id+'.'+a.className+' '+(a.getAttribute('aria-label')||a.textContent||'').slice(0,30)):null})()");
const contrast = sel => ev(`(()=>{const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
 const parse=s=>{const m=s.match(/[\\d.]+/g).map(Number);return m};
 const bgOf=e=>{let x=e;while(x){const c=getComputedStyle(x).backgroundColor;const m=parse(c);if(m.length<4||m[3]>0.5)return m.slice(0,3);x=x.parentElement}return [255,255,255]};
 return JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].slice(0,2).map(e=>{const cs=getComputedStyle(e);const f=parse(cs.color).slice(0,3),b=bgOf(e);const L1=lum(f),L2=lum(b);const r=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05);return {sel:${JSON.stringify(sel)},fg:cs.color,bg:'rgb('+b+')',fs:cs.fontSize,ratio:+r.toFixed(2)}}))})()`);
try {
  S('plan'); await t.route();
  S('contrast'); for (const sel of ['.tl-send.next', '.tl-send.sec', '.tl-sent', '.tl-chip', '.tl-alt', '.tl-sub', '.tl-meta', '.tl-name', '.sendst', '.spill', '.rck', '.tl-adjust', '.tl-num', '.tl-dot']) console.log('  ', await contrast(sel));
  S('aria'); log('rows html', await ev("document.querySelector('#plan .tl-row').outerHTML.slice(0,900)"));
  log('row role/tabindex/keyboard', await ev("JSON.stringify([...document.querySelectorAll('#plan .tl-row')].slice(0,2).map(r=>({role:r.getAttribute('role'),tab:r.getAttribute('tabindex'),tag:r.tagName})))"));
  log('stepper html', await (async () => { await ev("document.querySelectorAll('#plan .tl-chip')[0].click()"); await sleep(200); return ev("document.querySelector('.tl-step').outerHTML.slice(0,500)+' || chip aria: '+document.querySelectorAll('#plan .tl-chip')[0].getAttribute('aria-expanded')+' '+document.querySelectorAll('#plan .tl-chip')[0].getAttribute('aria-label')"); })());
  log('focus after chip open', await foc()); await ev("document.querySelectorAll('#plan .tl-step button')[1].click()"); await sleep(250); log('focus after + click (re-render)', await foc());
  S('focus'); await ev("document.getElementById('plansend').click()"); await sleep(1000); log('focus after Send', await foc());
  await ev("document.querySelectorAll('#plan .tl-alt')[1].click()"); await sleep(300); log('focus after open alts', await foc()); await ev("document.querySelectorAll('#plan .tl-opt')[0].click()"); await sleep(700); log('focus after Swap', await foc());
  log('send status live region', await ev("(()=>{const s=document.querySelector('#plan .sendst');return s?s.outerHTML:null})()"), '| any aria-live in plan', await ev("[...document.querySelectorAll('#plan [aria-live],#plan [role=status],#plan [role=alert]')].map(e=>e.className||e.id)"));
  log('Send button aria-label?', await ev("JSON.stringify([...document.querySelectorAll('.tl-send')].map(b=>b.getAttribute('aria-label')))"), '| sent state text', await ev("document.querySelector('.tl-sent')?.outerHTML"));
  log('keyboard: tab order first 12 stops inside plan', await (async () => { const out = []; await ev("document.querySelector('#plan').scrollIntoView(); document.querySelector('#plan .tl-row').focus?.()"); for (let i = 0; i < 12; i++) { await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await t.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); out.push(await foc()); } return J(out); })());
  log('row tap by keyboard: row focusable?', await ev("document.querySelector('#plan .tl-row').tabIndex"));
  await t.shot('A1-a11y');
  // (8) Advanced invalid inputs
  S('adv'); const inv = async (id, val) => { await ev(`(()=>{const i=document.getElementById('${id}');i.value=${JSON.stringify(val)};i.dispatchEvent(new Event('change',{bubbles:true}))})()`); await sleep(500); return ev(`JSON.stringify({id:'${id}',typed:${JSON.stringify(val)},shown:document.getElementById('${id}').value,stored:localStorage.plan_adv_v1,hint:(document.querySelector('#planadv .err, #planadv [role=alert], #planadv .hint')||{}).textContent||null,invalid:document.getElementById('${id}').getAttribute('aria-invalid'),msg:document.getElementById('${id}').validationMessage})`); };
  for (const [id, v] of [['adv_maxDetour', '-5'], ['adv_maxDetour', '9999'], ['adv_maxDetour', 'abc'], ['adv_minStalls', '2.5'], ['adv_minKw', '5000'], ['adv_buffer', '99']]) log('adv', await inv(id, v));
  await t.shot('A2-adv-invalid');
  // GC-forced leak check across 10 swaps + 10 plans
  S('gc'); const gc = async () => { await t.send('HeapProfiler.collectGarbage'); await sleep(300); const m = (await t.send('Performance.getMetrics')).metrics; const g = n => m.find(x => x.name === n).value; return { heapMB: Math.round(g('JSHeapUsedSize') / 1e5) / 10, nodes: g('Nodes'), listeners: g('JSEventListeners'), docs: g('Documents') }; };
  const g0 = await gc(); for (let i = 0; i < 40; i++) await ev("renderPlan()"); const g1 = await gc(); log('GC-forced after 40 renderPlan()', J(g0), '->', J(g1));
  for (let i = 0; i < 6; i++) { await ev("document.getElementById('rf').requestSubmit()"); await t.waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(2500); } const g2 = await gc(); log('GC-forced after 6 more plans', J(g2), 'map layers', await ev("Object.keys(map._layers).length"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
