import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep, send } = t;
const S = n => { state.step = n; };
const nT = () => state.tesla.filter(x => x.method !== 'OPTIONS' && x.url.includes('/send')).length;
try {
  await view(390, 844, true); await geo(28.5421, -81.3790); state.car = 'offline';
  S('H0'); await goto('', 5000); await ev("localStorage.tesla_pin='000000';localStorage.car_batt='30'"); await goto('', 6000);
  await ev("document.getElementById('segr').click();document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value='Miami, FL';document.getElementById('rf').requestSubmit()");
  await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(1500);
  S('H1 triple tap skips planned stops?'); state.send = 'slow';
  log('before', await ev("document.getElementById('plansend').textContent"), 'planned', await ev("document.querySelectorAll('#plan .pname').length"));
  await ev("(()=>{const b=document.getElementById('plansend');b.click();b.click()})()"); await sleep(9500);
  log('after 2 quick taps: label=', await ev("document.getElementById('plansend').textContent"), 'send reqs', nT(), 'sent texts', JSON.stringify(state.tesla.filter(x=>x.method==='POST').map(x=>x.body.slice(0,60))));
  state.send = 'ok';
  S('H2 nearby segment after route'); await ev("document.getElementById('segn').click()"); await sleep(800);
  log('after Nearby tap: msg=', (await snap()).msg, 'rows', (await snap()).rows, 'forms: f hidden?', await ev("document.getElementById('f').classList.contains('hide')"), 'plan shown', await ev("document.getElementById('plan').style.display")); await shot('H2-nearby-tab-after-route');
  S('H3 a11y');
  const a11y = await ev(`(()=>{const vis=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
    const btns=[...document.querySelectorAll('button')].filter(vis); const small=btns.filter(b=>b.getBoundingClientRect().height<44||b.getBoundingClientRect().width<44).map(b=>b.textContent+':'+Math.round(b.getBoundingClientRect().width)+'x'+Math.round(b.getBoundingClientRect().height));
    const inputs=[...document.querySelectorAll('input')].filter(vis).map(i=>({id:i.id,ph:i.placeholder,aria:i.getAttribute('aria-label'),label:!!(i.closest('label')||document.querySelector('label[for="'+i.id+'"]')),h:Math.round(i.getBoundingClientRect().height)}));
    return {btnCount:btns.length,small:[...new Set(small)],inputs,msgLive:document.getElementById('msg').getAttribute('aria-live'),segPressed:document.getElementById('segn').getAttribute('aria-pressed'),mapRole:document.getElementById('map').getAttribute('role'),lang:document.documentElement.lang,h1:!!document.querySelector('h1'),links:[...document.querySelectorAll('footer a')].map(a=>a.getAttribute('href')+' '+Math.round(a.getBoundingClientRect().height)),ccsH:Math.round(document.querySelector('#ccsl input').getBoundingClientRect().height),zoom:[...document.querySelectorAll('.leaflet-control-zoom a')].map(a=>Math.round(a.getBoundingClientRect().width))}})()`);
  log(JSON.stringify(a11y));
  // contrast
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const cr = (a, b) => { const x = lum(a), y = lum(b); return ((Math.max(x, y) + .05) / (Math.min(x, y) + .05)).toFixed(2); };
  log('contrast #98989d on #1c1c1e', cr([0x98, 0x98, 0x9d], [0x1c, 0x1c, 0x1e]), '| on #000', cr([0x98, 0x98, 0x9d], [0, 0, 0]), '| on fill (#1c1c1e + 10% white ~ #343436)', cr([0x98, 0x98, 0x9d], [0x34, 0x34, 0x36]), '| white on #ff3b30 badge', cr([255, 255, 255], [0xff, 0x3b, 0x30]), '| #2997ff on #1c1c1e', cr([0x29, 0x97, 0xff], [0x1c, 0x1c, 0x1e]), '| #2997ff on fill-over-card #343436', cr([0x29, 0x97, 0xff], [0x34, 0x34, 0x36]), '| #000 on #2997ff', cr([0, 0, 0], [0x29, 0x97, 0xff]), '| err #ff453a on card', cr([0xff, 0x45, 0x3a], [0x1c, 0x1c, 0x1e]), '| ::placeholder #98989d on card', cr([0x98, 0x98, 0x9d], [0x1c, 0x1c, 0x1e]));
  // focus visible: tab through and sample computed outline for first 8 stops
  await ev("document.activeElement.blur(); window.scrollTo(0,0)");
  const focus = []; for (let i = 0; i < 14; i++) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    focus.push(await ev("(()=>{const e=document.activeElement,c=getComputedStyle(e);return (e.id||e.textContent.slice(0,14)||e.tagName)+' outline='+c.outlineStyle+'/'+c.outlineWidth+' shadow='+(c.boxShadow!=='none'?'y':'n')+' vis='+(e.matches(':focus-visible'))})()")); }
  log('tab focus:', JSON.stringify(focus)); await shot('H3-focus');
  log('pinlink focusable (href=#)?', await ev("document.getElementById('pinlink').tabIndex"), 'row has tabindex/role?', await ev("document.querySelector('.row').getAttribute('tabindex')+'/'+document.querySelector('.row').getAttribute('role')"));
  S('H4 zip 00000 geocode target'); await goto('?nogeo', 2000);
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console.filter(c => !/favicon/.test(c.text)).map(c => c.text.slice(0, 110)), nonOptions: state.tesla.filter(x => x.method !== 'OPTIONS').length, total: state.tesla.length }, null, 1)); t.close(); }
