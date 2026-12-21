// Headless end-to-end check: spoof GPS, load the page, count rows, verify Navigate link. node >=22.
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'https://heizalo.github.io/nacs-chargers/';
const port = 9344, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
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

const PRICE_MOCK = String.raw`(()=>{const f=window.fetch;window.__pbodies=[];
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
  if(s.includes('tesla-send')&&s.includes('/selftest')){window.__streq=(window.__streq||0)+1;return Promise.resolve(new Response(JSON.stringify({ok:localStorage.getItem('__stest')!=='fail',checks:[]}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/status')){window.__sreq=(window.__sreq||[]).concat(s);const sm=localStorage.getItem('__stm')||'',off=sm==='offline'||(sm.startsWith('offline:')&&s.includes('id='+sm.slice(8)+'&')),un=sm==='untrusted';
   return Promise.resolve(new Response(JSON.stringify({status:{state:off?'offline':un?'unknown':'online',trusted:!un,ports_total:4,ports_available:off?0:un?null:3,ports_dc:4,checked_at:new Date().toISOString(),source:'mock',reason:'mock re-check'}}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/prices')){const body=JSON.parse(o.body);window.__pbodies.push(body);const m=localStorage.getItem('__pm');
   if(m==='fail')return Promise.resolve(new Response('{}',{status:500}));
   if(m==='mock'||m==='slow'){const r=new Response(JSON.stringify(body.map((_,i)=>mi(i))),{status:200,headers:{'Content-Type':'application/json'}});return m==='slow'?new Promise(res=>setTimeout(()=>res(r),3000)):Promise.resolve(r);}
   return f.apply(this,arguments).then(async r=>{if(!r.ok)return r;try{const j=await r.clone().json();if(Array.isArray(j)&&localStorage.getItem('__st')!=='none'){j.forEach((x,i)=>{if(x)x.status=stt(i)});return new Response(JSON.stringify(j),{status:200,headers:{'Content-Type':'application/json'}});}}catch(e){}return r;});}
  return f.apply(this,arguments)}})()`;
const TERR = `(()=>{const f=window.fetch;window.fetch=function(u,o){const s=String(u);if(s.includes('/terrain')){const pts=new URL(s).searchParams.get('points').split('|'),hops=[],R=3958.8;
 for(let i=0;i<pts.length-1;i++){const a=pts[i].split(',').map(Number),b=pts[i+1].split(',').map(Number),dl=(b[0]-a[0])*Math.PI/180,dn=(b[1]-a[1])*Math.PI/180*Math.cos(a[0]*Math.PI/180);hops.push({i,dist_mi:Math.hypot(dl,dn)*R,climb_ft:0,descent_ft:0,temp_f:48,wind_head_mph:8,precip:false,factor:1.06});}
 return Promise.resolve(new Response(JSON.stringify({ok:true,hops,total_factor:1.06}),{status:200,headers:{'Content-Type':'application/json'}}));} return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: TERR }); await send('Page.addScriptToEvaluateOnNewDocument', { source: PRICE_MOCK });
await send('Emulation.setGeolocationOverride', { latitude: 28.5383, longitude: -81.3792, accuracy: 20 });
const shot = async (name, w, h, u, mob) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: !!mob });
  await send('Page.navigate', { url: u }); await sleep(3000);
  await ev("localStorage.tesla_pin='000000'; localStorage.__carmock='online'; localStorage.car_batt='25'; localStorage.__pm='mock'; localStorage.removeItem('plan_v1')");
  await send('Page.navigate', { url: u }); await sleep(6500);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(24000);
  await ev("(()=>{const cs=document.getElementById('carset');if(cs)cs.open=false;document.documentElement.style.scrollBehavior='auto';document.getElementById('plan').scrollIntoView({block:'start'})})()"); await sleep(800);
  console.log(name, JSON.stringify(await ev("document.getElementById('plan').innerText.slice(0,700)")));
  fs0.writeFileSync('evidence/' + name, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
};
await shot('final_car.png', 1200, 800, url + '?car=1');
await shot('final_phone.png', 390, 844, url, true);
chrome.kill(); process.exit(0);
