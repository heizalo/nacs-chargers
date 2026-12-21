import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep, send, on } = t;
const S = n => { state.step = n; };
const nT = () => state.tesla.filter(x => x.method !== 'OPTIONS').length;
const setIn = (id, v) => ev(`(()=>{const i=document.getElementById('${id}');if(!i)return 'NOINPUT';i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('change'));return i.value})()`);
const plan = async () => ev("document.getElementById('plan').innerText.replace(/\\n/g,' | ')");
const bad = async () => ev("/NaN|Infinity|undefined|null/.test(document.getElementById('plan').innerText+document.getElementById('carcard').innerText)");
try {
  await view(390, 844, true); await geo(28.5421, -81.3790); state.car = 'offline';
  S('F0'); await goto('', 6000); await ev("localStorage.tesla_pin='000000'; localStorage.car_open='1'"); await goto('', 6000);
  await ev("document.getElementById('segr').click();document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value='Miami, FL';document.getElementById('rf').requestSubmit()");
  await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(1500);
  log('plan(stale offline car 42, no manual):', await plan());
  const rows = [];
  const tryv = async (id, v) => { await setIn(id, v); await sleep(250); const p = await plan(); const c = await ev("document.getElementById('carcard').innerText.replace(/\\n/g,' | ')"); const bd = await bad(); const stored = await ev(`localStorage.getItem('${id}')`); const shown = await ev(`document.getElementById('${id}').value`); log(`${id}=${JSON.stringify(v)} stored=${stored} shown=${shown} NaN/undef=${bd}\n    card: ${c.slice(0, 90)}\n    plan: ${p.slice(0, 330)}`); };
  S('F1 battery'); for (const v of ['5', '10', '30', '100', '0', '-5', 'abc', '150', '', '42.7']) await tryv('car_batt', v);
  await setIn('car_batt', '30');
  S('F2 whmi'); for (const v of ['0', '1000', '', '-50', '280']) await tryv('car_whmi', v);
  S('F3 reserve'); for (const v of ['0', '50', '95', '100', '']) await tryv('car_reserve', v);
  S('F4 kwh'); for (const v of ['', '0', '1', '75']) await tryv('car_kwh', v);
  await setIn('car_batt', '5'); await sleep(300); await shot('F-plan-batt5-phone');
  await setIn('car_batt', '100'); await sleep(300); await shot('F-plan-batt100-phone');
  await setIn('car_batt', '30'); await sleep(300); await shot('F-plan-batt30-phone');
  S('F5 send next stop'); 
  const btn = () => ev("(()=>{const b=document.getElementById('plansend');return b?b.textContent+' / disabled='+b.disabled+' / status='+(b.parentElement.querySelector('.sendst')?.textContent||''):'none'})()");
  const bar = async () => await ev("document.getElementById('plan').querySelectorAll('.pname').length");
  log('planned stops', await bar(), await btn());
  for (const m of ['401', '500', 'neterr', 'malformed', 'ok']) { state.send = m; const n0 = nT(); await ev("document.getElementById('plansend').click()"); await sleep(1500); log('send', m, 'reqs+', nT() - n0, '|', await btn()); if (m !== 'ok') await shot('F5-send-' + m); }
  state.send = 'ok'; 
  for (let i = 0; i < 4; i++) { await ev("document.getElementById('plansend')?.click()"); await sleep(1200); log('send #', i + 2, await btn()); }
  await shot('F5-send-after-all');
  S('F6 slow send double-tap'); state.send = 'slow'; await setIn('car_batt', '30'); const n1 = nT();
  await ev("(()=>{const b=document.getElementById('plansend');b.click();b.click();b.click()})()"); await sleep(1000); log('triple tap reqs+', nT() - n1, await btn()); await sleep(8500); log('after', await btn(), 'reqs+', nT() - n1);
  state.send = 'ok';
  S('F7 row send'); const n2 = nT(); await ev("document.querySelector('.row .send button').click()"); await sleep(1000);
  log('row send reqs+', nT() - n2, JSON.stringify(state.tesla.slice(-1)[0].body), await ev("document.querySelector('.row .sendst').textContent"));
  state.send = '500'; await ev("document.querySelector('.row .send button').click()"); await sleep(1000); log('row 500:', await ev("document.querySelector('.row .sendst').textContent"));
  state.send = '401'; await ev("document.querySelector('.row .send button').click()"); await sleep(1000); log('row 401:', await ev("document.querySelector('.row .sendst').textContent"));
  state.send = 'neterr'; await ev("document.querySelector('.row .send button').click()"); await sleep(1000); log('row neterr:', await ev("document.querySelector('.row .sendst').textContent"), 'btn enabled', await ev("!document.querySelector('.row .send button').disabled"));
  state.send = 'ok';
  S('F8 trip stops x10'); 
  for (let i = 0; i < 10; i++) { await ev("[...document.querySelectorAll('#list .row button')].find(b=>b.textContent==='Add stop').click()"); await sleep(200); }
  await sleep(3000);
  log('trip header', await ev("document.querySelector('#trip .name').textContent"), 'trip display', await ev("document.getElementById('trip').style.display"));
  log('google', await ev("document.querySelectorAll('#trip a')[0].href"));
  log('apple', await ev("document.querySelectorAll('#trip a')[1].href"));
  log('rows w/ Remove stop', await ev("[...document.querySelectorAll('#list .row button')].filter(b=>b.textContent==='Remove stop').length"));
  await ev("document.getElementById('trip').scrollIntoView()"); await sleep(500); await shot('F8-trip-10-stops');
  log('trip panel text len', await ev("document.getElementById('trip').innerText.length"));
  await ev("[...document.querySelectorAll('#trip button')].find(b=>b.textContent==='Share trip').click()"); await sleep(800);
  log('share fallback:', JSON.stringify(await ev("document.getElementById('fallback').innerText")), await ev("[...document.querySelectorAll('#fallback a')].map(a=>a.href).join(' ')"));
  await shot('F8-share-fallback');
  for (let i = 0; i < 10; i++) { await ev("[...document.querySelectorAll('#list .row button')].find(b=>b.textContent==='Remove stop')?.click()"); await sleep(150); }
  await sleep(1500); log('after remove all: trip display', await ev("document.getElementById('trip').style.display"), 'errors', state.errors.length);
  log('plan stop add via plan btn', await ev("(()=>{const b=[...document.querySelectorAll('#plan .pstop button')][0];if(!b)return 'none';b.click();return document.getElementById('trip').style.display})()"));
  // url encoding of a station name with special chars via sendBtn: body JSON
  log('google link has raw | ?', await ev("/\\|/.test(document.querySelectorAll('#trip a')[0]?.getAttribute('href')||'')"));
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console.filter(c => !/favicon/.test(c.text)).map(c=>c.text.slice(0,110)), tesla: state.tesla.length, nonOptions: nT() }, null, 1)); console.log('loads', state.loads); t.close(); }
