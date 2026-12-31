// Card header layout check + screenshots (evidence/cards_car.png, cards_phone.png). Tesla UA -> auto car mode; /prices,/status,/terrain mocked. node >=22.
import { spawn } from 'node:child_process';
// Usage: serve app/ (python3 -m http.server 8766 in app/), then  node app/cards_test.mjs [http://localhost:8766/index.html]   (env NACS_URL, NACS_CDP)
const url = process.argv[2] || process.env.NACS_URL || 'http://localhost:8766/index.html';
if (/^(-h|--help)$/.test(process.argv[2] || '')) { console.log('Usage: node app/cards_test.mjs [page-url]   default http://localhost:8766/index.html (or env NACS_URL); serve app/ first'); process.exit(0); }
try { await fetch(url, {method: 'HEAD'}); } catch (e) { console.error('CARDS FAIL: cannot reach ' + url + '\nUsage: serve app/ first (cd app && python3 -m http.server 8766), then node app/cards_test.mjs [page-url]   (env NACS_URL)'); process.exit(1); }
const port = +process.env.NACS_CDP || 9355, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fs0 = await import('node:fs');
// POST /prices mock (innermost fetch wrapper). localStorage.__pm: unset = pass through, 'mock' | 'slow' (3 s) | 'fail' (500).
// Deterministic by position i in the request: i%5 -> 0 live ChargePoint 0.49 + stalls (1/1 free if i%10==0 else 0/2), 1 posted 0.39,
// 2 tiered 0.30 08:00-22:00 / 0.25 22:00-08:00, 3 EA per-minute 0.37/min (price_kwh null), 4 unknown. localStorage.__fixdate='H:MM' pins Date.now to 21 Dec 2026 at that time.
const PRICE_MOCK = String.raw`(()=>{if(${process.env.MAPKIT==='0'})localStorage.setItem('use_mapkit','0');const f=window.fetch;window.__pbodies=[];
 const fd=localStorage.getItem('__fixdate');
 if(fd){const p=fd.split(':'),real=Date.now.bind(Date),off=new Date(2026,11,21,+p[0],+p[1]).getTime()-real();Date.now=()=>real()+off;}
 const mi0=i=>{const t=i%5,b={ok:true,price_kwh:null,currency:'USD',idle_fee:null,session_fee:null,tiers:null,members_price_kwh:null,source:'unknown',source_url:null,fetched_at:new Date(Date.now()-2*60000).toISOString(),live:null,notes:'',cached:false};
  if(t===0)return Object.assign(b,{price_kwh:0.49,source:'live',idle_fee:'$0.40/min after 10 min',session_fee:0.5,live:i%10===0?{ports_available:1,ports_total:1}:{ports_available:0,ports_total:2}});
  if(t===1)return Object.assign(b,{price_kwh:0.39,source:'posted'});
  if(t===2)return Object.assign(b,{source:'posted',tiers:[{days:[0,1,2,3,4,5,6],start:'08:00',end:'22:00',price_kwh:0.30},{days:[0,1,2,3,4,5,6],start:'22:00',end:'08:00',price_kwh:0.25}]});
  if(t===3)return Object.assign(b,{source:'posted',tiers:[{days:[0,1,2,3,4,5,6],start:'00:00',end:'24:00',price_min:0.37,label:'1-90 kW'}]});
  return b;};
 const stt=i=>localStorage.getItem('__st')==='none'?undefined:(i%7===3?{state:'unknown',trusted:false,ports_total:null,ports_available:null,ports_dc:null,checked_at:null,source:'afdc',reason:'AFDC only, never confirmed'}:{state:'online',trusted:true,ports_total:4,ports_available:2,ports_dc:4,checked_at:new Date().toISOString(),source:'mock',reason:'mock'});
 const mi=i=>{const b=mi0(i),st=stt(i);if(st)b.status=st;return b;};
 window.fetch=function(u,o){const s=String(u);
  if(s.includes('tesla-send')&&s.includes('/mapkit_token'))return Promise.resolve(new Response('{}',{status:503})); // localhost is not an allowed MapKit origin: exercise the Leaflet fallback, never hit the Worker
  if(s.includes('tesla-send')&&s.includes('/terrain'))return Promise.resolve(new Response('{}',{status:500}));
  if(s.includes('tesla-send')&&s.includes('/selftest')){window.__streq=(window.__streq||0)+1;return Promise.resolve(new Response(JSON.stringify({ok:localStorage.getItem('__stest')!=='fail',checks:[]}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/status')){window.__sreq=(window.__sreq||[]).concat(s);const sm=localStorage.getItem('__stm')||'',off=sm==='offline'||(sm.startsWith('offline:')&&s.includes('id='+sm.slice(8)+'&')),un=sm==='untrusted';
   return Promise.resolve(new Response(JSON.stringify({status:{state:off?'offline':un?'unknown':'online',trusted:!un,ports_total:4,ports_available:off?0:un?null:3,ports_dc:4,checked_at:new Date().toISOString(),source:'mock',reason:'mock re-check'}}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/prices')){const body=JSON.parse(o.body);window.__pbodies.push(body);const m=localStorage.getItem('__pm')||'mock';
   if(m==='fail')return Promise.resolve(new Response('{}',{status:500}));
   if(m==='mock'||m==='slow'){const r=new Response(JSON.stringify(body.map((_,i)=>mi(i))),{status:200,headers:{'Content-Type':'application/json'}});return m==='slow'?new Promise(res=>setTimeout(()=>res(r),3000)):Promise.resolve(r);}
   return f.apply(this,arguments).then(async r=>{if(!r.ok)return r;try{const j=await r.clone().json();if(Array.isArray(j)&&localStorage.getItem('__st')!=='none'){j.forEach((x,i)=>{if(x)x.status=stt(i)});return new Response(JSON.stringify(j),{status:200,headers:{'Content-Type':'application/json'}});}}catch(e){}return r;});}
  return f.apply(this,arguments)}})()`;

const shot = async (file, w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  await sleep(1500); const r = await send('Page.captureScreenshot', { format: 'png' }); fs0.writeFileSync(file, Buffer.from(r.data, 'base64')); };
// header-flow check on every card: no pair of header children overlaps, nothing clipped horizontally, nothing absolutely positioned
const CHECK = `(()=>{const out=[];document.querySelectorAll('.row').forEach((r,k)=>{const rr=r.getBoundingClientRect();
 const els=['.net','.dist','.name','.srow','.prc'].map(s=>r.querySelector(s)).filter(e=>e&&e.getBoundingClientRect().height>0);
 els.forEach((a,i)=>{const A=a.getBoundingClientRect();if(getComputedStyle(a).position==='absolute')out.push(k+' abs '+a.className);
  if(A.right>rr.right+1||A.left<rr.left-1||(a.scrollWidth>a.clientWidth+1&&!a.classList.contains('name')))out.push(k+' clip '+a.className+' '+a.scrollWidth+'>'+a.clientWidth);
  els.slice(i+1).forEach(b=>{const B=b.getBoundingClientRect();if(A.left<B.right-1&&B.left<A.right-1&&A.top<B.bottom-1&&B.top<A.bottom-1)out.push(k+' overlap '+a.className+' x '+b.className);});});});return out;})()`;
const stress = `(()=>{const r=document.querySelectorAll('.row');
 r[0].querySelector('.net').textContent='Rivian';r[0].querySelector('.name').textContent='Rechargery Relay at Hy-Vee Supermarket and Gas Station · Zane Avenue North Brooklyn Park Minnesota';
 const s=r[0].querySelector('.srow');s.textContent='';const p=document.createElement('span');p.className='spill afdc';p.textContent='AFDC confirmed Dec 2026';const b=document.createElement('button');b.className='rck';b.textContent='Re-check';s.append(p,b);
 if(r[1]){const s2=r[1].querySelector('.srow');s2.textContent='';const p2=document.createElement('span');p2.className='spill on';p2.textContent='Online · 12 of 12 free';const b2=document.createElement('button');b2.className='rck';b2.textContent='Re-check';s2.append(p2,b2);r[1].querySelector('.name').textContent='McDonalds Travel Plaza and Family Restaurant Maple Grove Minnesota East Entrance';}})()`;
try {
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
  await send('Emulation.setGeolocationOverride', { latitude: 45.07, longitude: -93.45, accuracy: 10 });
  await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: PRICE_MOCK });
  let bad = 0; const fail = m => { bad++; console.log('FAIL', m); };
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) QtCarBrowser Safari/537.36 Tesla/2024.44.25' });
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(9000);
  console.log('auto car mode:', await ev("document.body.classList.contains('car')") ? 'CAR AUTO OK' : 'CAR AUTO FAIL');
  const lab = await ev("[...document.querySelectorAll('.row .net')].map(e=>e.textContent).join('|')"); console.log('network labels:', lab);
  if (/_|NETWORK$/.test(lab)) fail('raw network ids');
  const tiles = await ev("[...document.querySelectorAll('.leaflet-tile')].map(i=>i.src)"); console.log('tiles:', tiles.length, tiles[0]);
  if (!tiles.length || !tiles.every(t => /tile\.openstreetmap\.org/.test(t))) fail('tiles not OSM');
  await ev(stress); await ev("document.querySelectorAll('.row.cx').forEach(e=>e.classList.remove('cx'))"); // rows are one line by default (ellipsis); this layout check is about the expanded card
  
  const c1 = await ev(CHECK); console.log('car stress issues:', JSON.stringify(c1)); if (c1.length) fail('car layout');
  await ev("document.querySelector('main').scrollTop=0;window.scrollTo(0,0)");
  await shot('evidence/cards_car.png', 1200, 800, false);
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
  await ev("localStorage.setItem('car_mode','0')"); await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url }); await sleep(9000);
  console.log('phone car class (expect false):', await ev("document.body.classList.contains('car')"));
  await ev(stress); await ev("document.querySelectorAll('.row.cx').forEach(e=>e.classList.remove('cx'))"); // rows are one line by default (ellipsis); this layout check is about the expanded card
   const c2 = await ev(CHECK); console.log('phone stress issues:', JSON.stringify(c2)); if (c2.length) fail('phone layout');
  await ev("document.querySelector('.row').scrollIntoView({block:'start'})");
  await shot('evidence/cards_phone.png', 390, 844, true);
  { // PRICE LABELS T1: one string per source, same .prc slot (paintRow on synthetic infos; receipt branch dormant until T2 sends it)
    const L = await ev(`(()=>{const mk=info=>{try{const d=document.createElement('div');d.innerHTML='<div class="prc"></div><div class="pmeta"></div>';priceCache.set('zz',info);priceStatus.set('zz','done');paintRow(d,{id:'zz'});return d.querySelector('.prc').textContent}catch(e){return 'ERR:'+e.message}};
      const b={ok:true,currency:'USD',price_kwh:0.52,source:'unknown',notes:'',fetched_at:new Date(Date.now()-120000).toISOString(),live:null};
      return {live:mk({...b,source:'live'}),posted:mk({...b,source:'posted'}),app:mk({...b,source:'typical',price_kwh:0.63,notes:'EVgo: app-only; typical national average.'}),oth:mk({...b,source:'typical',price_kwh:0.5,notes:'typical national average'}),afdc:mk({...b,source:'afdc'}),unk:mk({...b,price_kwh:null}),
        paid:mk({...b,source:'receipt',paid_at:'2026-12-20T15:00:00Z'}),min:mk({...b,price_kwh:null,source:'posted',tiers:[{start:null,price_min:0.37}]}),noPaid:!/You paid/.test(mk({...b,source:'posted'}))}})()`);
    console.log('price labels:', JSON.stringify(L));
    const ok = /^\$0\.52\/kWh/.test(L.live) && /live.*2 min ago/.test(L.live) && /^\$0\.52\/kWh.*posted.*2 min ago/.test(L.posted) && L.app.replace(/checked.*$/,'') === '~$0.63/kWh typical · price in app' && L.oth.replace(/checked.*$/,'') === '~$0.50/kWh typical'
      && /^\$0\.52\/kWh.*AFDC/.test(L.afdc) && L.unk.replace(/checked.*$/,'') === 'Price not posted' && L.paid.replace(/checked.*$/,'') === 'You paid $0.52/kWh · Dec 20' && /\/min/.test(L.min) && L.noPaid;
    if (!ok) fail('price labels');
    { // price-checked dot: 4 states (checked-real green, checked-typical grey, pending ring, failed red) + age text, cards and plan rows
      const D = await ev(`(()=>{const b={ok:true,currency:'USD',price_kwh:0.52,notes:'',live:null,fetched_at:new Date(Date.now()-180000).toISOString()};
        const mk=(id,st,info)=>{const d=document.createElement('div');d.innerHTML='<div class="prc"></div><div class="pmeta"></div>';if(info)priceCache.set(id,info);else priceCache.delete(id);priceStatus.set(id,st);if(st==='done'||st==='fail')priceAt.set(id,Date.now()-180000);else priceAt.delete(id);paintRow(d,{id,ev_network:'Acme'});const p=d.querySelector('.prc'),i=p.querySelector(':scope > .pd');return {cls:i?i.className:'',first:p.firstChild===i,title:i?i.title:'',age:(p.querySelector(':scope > .age')||{}).textContent||'',w:i?getComputedStyle(i).width:''}};
        const out={real:mk('c1','done',{...b,source:'live'}),typ:mk('c2','done',{...b,source:'typical',price_kwh:0.63,notes:'EVgo: app-only'}),ld:mk('c3','loading',null),fail:mk('c4','fail',null),none:mk('c5',undefined,null)};
        const pl=document.createElement('div');priceCache.set('c1',{...b,source:'live'});priceStatus.set('c1','done');priceAt.set('c1',Date.now()-180000);chkMark(pl,'c1','age','Acme');out.plan=pl.firstChild.className+'|'+pl.lastChild.textContent;return out})()`);
      console.log('checked dot states:', JSON.stringify(D));
      const okd = D.real.cls === 'pd ok' && D.real.first && D.real.age === 'checked 3 min ago' && /^Price checked 3 min ago · live rate from Acme/.test(D.real.title)
        && D.typ.cls === 'pd typ' && D.typ.age === 'checked 3 min ago' && /typical rate, real price is in the app$/.test(D.typ.title)
        && D.ld.cls === 'pd ld' && D.ld.age === '' && D.fail.cls === 'pd fail' && D.fail.age === 'check failed' && D.none.cls === '' && D.plan === 'pd ok|checked 3 min ago';
      if (!okd) fail('checked dot states'); else console.log('CHECKED DOT OK');
    }
  }
  console.log(bad ? 'CARDS FAIL' : 'CARDS OK');
} catch (e) { console.log('ERR', e); } finally { try { ws.close(); } catch (e) {} chrome.kill(); process.exit(0); }
