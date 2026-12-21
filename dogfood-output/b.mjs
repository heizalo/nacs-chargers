import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep } = t;
const S = n => { state.step = n; };
const route = async (from, dest, wait = 40000) => {
  await ev(`document.getElementById('segr').click();document.getElementById('from').value=${JSON.stringify(from)};document.getElementById('dest').value=${JSON.stringify(dest)};document.getElementById('rf').requestSubmit()`);
  await sleep(500); await waitFor("!/Planning route/.test(document.getElementById('msg').textContent)", wait); await sleep(1500);
  const s = await snap(); const ord = await ev("(()=>{const a=[...document.querySelectorAll('.row .dist')].map(e=>parseFloat((e.textContent.match(/mile ([0-9.]+)/)||[])[1]));return a.every((v,i)=>!i||v>=a[i-1])})()");
  return { ...s, ascending: ord, planTxt: (await ev("document.getElementById('plan').innerText")).slice(0, 400) };
};
try {
  await view(390, 844, true); await geo(28.5421, -81.3790);
  S('B0 load'); await goto('', 8000);
  for (const [n, f, d] of [['B1 Orlando-Tampa', 'Orlando, FL', 'Tampa, FL'], ['B2 Orlando-Miami', 'Orlando, FL', 'Miami, FL'], ['B3 Orlando-KeyWest', 'Orlando, FL', 'Key West, FL'], ['B4 same', 'Orlando, FL', 'Orlando, FL'], ['B5 nonsense', 'Orlando, FL', 'asdkjhqweoiuzxmn qwe'], ['B6 special', 'Orlando, FL', "O'Brien & Sons <b>\"x\"</b> 100% #1 ?a=b 😀"], ['B7 long', 'Orlando, FL', 'Tampa '.repeat(400)], ['B8 blank start (my loc)', '', 'Tampa, FL']]) {
    S(n); const r = await route(f, d); log(JSON.stringify(r)); await shot(n.split(' ')[0] + '-' + n.split(' ').slice(1).join('_'));
  }
  S('B9 rapid double-submit'); // submit Tampa then immediately Miami, then Tampa again x3
  await ev(`(()=>{const go=(d)=>{document.getElementById('dest').value=d;document.getElementById('rf').requestSubmit()};document.getElementById('from').value='Orlando, FL';go('Tampa, FL');go('Miami, FL');go('Tampa, FL');go('Tampa, FL')})()`);
  await sleep(30000); const r9 = await snap(); log('after burst (last submitted: Tampa)', JSON.stringify(r9), 'dest field', await ev("document.getElementById('dest').value"));
  await shot('B9-double-submit');
  S('B10 Tampa then Key West in flight, ends?'); // slower response finishing last wins
  await ev(`(()=>{document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value='Key West, FL';document.getElementById('rf').requestSubmit();setTimeout(()=>{document.getElementById('dest').value='Tampa, FL';document.getElementById('rf').requestSubmit()},1500)})()`);
  await sleep(35000); log('final', JSON.stringify(await snap()));
  S('B11 CCS toggle in flight x6'); 
  await ev(`(()=>{document.getElementById('dest').value='Tampa, FL';document.getElementById('rf').requestSubmit();let n=0;const i=setInterval(()=>{document.getElementById('ccs').click();if(++n>=6)clearInterval(i)},400)})()`);
  await sleep(35000); log('after 6 toggles ccs checked=', await ev("document.getElementById('ccs').checked"), 'stored', await ev("localStorage.show_ccs"), JSON.stringify(await snap()), 'nacsBadges', await ev("document.querySelectorAll('.badge.nacs').length"), 'ccsBadges', await ev("document.querySelectorAll('.badge.ccs').length"));
  await shot('B11-ccs-toggle-spam');
  await ev("document.getElementById('ccs').click()"); await sleep(25000); log('one more toggle', await ev("document.getElementById('ccs').checked"), JSON.stringify(await snap()), 'ccsBadges', await ev("document.querySelectorAll('.badge.ccs').length"));
  S('B12 nearby CCS toggle in flight'); await ev("localStorage.removeItem('show_ccs')"); await goto('', 8000);
  await ev("(()=>{let n=0;const i=setInterval(()=>{document.getElementById('ccs').click();if(++n>=7)clearInterval(i)},150)})()"); await sleep(15000);
  log('checked', await ev("document.getElementById('ccs').checked"), JSON.stringify(await snap()), 'ccsBadges', await ev("document.querySelectorAll('.badge.ccs').length"));
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console, bad: state.badHttp, tesla: state.tesla.length, third: state.thirdparty.map(x => x.step.slice(0,3)+' '+x.status + ' ' + x.url.slice(0, 70)) }, null, 1)); console.log('loads', state.loads); t.close(); }
