// (1) per-row Send: one POST per tap, payload per row, persistence, next highlight, double tap, in-flight re-render race, failure, multi-leg
import { boot, state, finish } from './h3.mjs';
const t = await boot({ ls: ';localStorage.setItem("x","1")' });
const { ev, sleep, log, S, J } = t;
const expected = key => ev(`(()=>{const [l,id]='${key}'.split(':'); if(id==='dest') return null; const s=cur.find(x=>String(x.id)===id); return s? (s.station_name+', '+s.street_address+', '+s.city+', '+s.state+' '+s.zip):'NOSTATION'})()`);
const nextInfo = async () => (await t.rows()).map(r => (r.send ? (r.send.cls.includes('next') ? 'NEXT' : 'sec') : r.sent ? 'SENT' : '-') + (r.send && r.send.id ? '#plansend' : '')).join(' ');
try {
  S('plan'); await t.route(); let rows = await t.rows(); log('rows', rows.length, 'state:', await nextInfo());
  const n0 = t.sends().length;
  // 1a single tap on first (next) row
  S('1a'); await ev("document.getElementById('plansend').click()"); await sleep(1500);
  log('after 1 tap POSTs:', t.sends().length - n0, 'state:', await nextInfo()); log('payload', t.sendBodyRaw().at(-1));
  log('expected', await expected(rows[0].key));
  rows = await t.rows(); log('row0 sent label:', rows[0].sent);
  // persistence across re-render (tap row -> renderPlan; also 30 s timer)
  S('1b'); await ev("document.querySelector('#plan .tl-row:nth-of-type(3) .tl-body')?.click()"); await ev("document.querySelectorAll('#plan .tl-row')[2].click()"); await sleep(500); log('after re-render via row tap:', await nextInfo());
  await ev("document.getElementById('plan').dispatchEvent(new Event('x'))"); await sleep(31000); log('after 31s interval re-render:', await nextInfo());
  // 1c out-of-order: send the LAST stop (sec) first
  S('1c'); const nb = t.sends().length;
  await ev("document.querySelector('.tl-send[data-key=\"0:460083\"]').click()"); await sleep(1200);
  log('out-of-order tap stop4 POSTs +', t.sends().length - nb, 'payload', t.sendBodyRaw().at(-1)); log('expected', await expected('0:460083')); log('state', await nextInfo());
  // 1d double/triple tap on stop 2 in the same tick and rapid
  S('1d'); const nc = t.sends().length;
  await ev("(()=>{const b=document.querySelector('.tl-send[data-key=\"0:470688\"]'); b.click(); b.click(); b.click();})()"); await sleep(1500);
  log('triple tap same tick stop2 POSTs +', t.sends().length - nc, 'payload', t.sendBodyRaw().at(-1)); log('expected', await expected('0:470688')); log('state', await nextInfo());
  // 1e send remaining in order and the destination
  S('1e'); for (let i = 0; i < 4; i++) { const sel = "document.querySelector('#plansend')"; if (!(await ev(`!!${sel}`))) break; const key = await ev(`${sel}.dataset.key`); const nd = t.sends().length; await ev(`${sel}.click()`); await sleep(1200); log('sent', key, '+', t.sends().length - nd, 'payload:', t.sendBodyRaw().at(-1), '| exp', await expected(key)); }
  log('final state', await nextInfo()); log('all payload texts', J(t.sendBodies())); await t.shot('S1-all-sent');
  // 1f in-flight re-render race: slow send, re-render, tap the NEW button
  S('1f'); await t.route(); state.send = 'slow'; const nf = t.sends().length;
  await ev("document.getElementById('plansend').click()"); await sleep(600);
  await ev("document.querySelectorAll('#plan .tl-row')[2].click()"); await sleep(300); // re-render replaces the button while POST is in flight
  const dis = await ev("document.getElementById('plansend')?.disabled+' '+document.getElementById('plansend')?.textContent");
  await ev("document.getElementById('plansend')?.click()"); await sleep(8000);
  log('in-flight + re-render + tap again: POSTs +', t.sends().length - nf, '| new button state before 2nd tap:', dis); log('state', await nextInfo());
  state.send = 'ok';
  // 1g failure: 401 -> not marked sent, status text, retry works
  S('1g'); await t.route(); state.send = '401'; const ng = t.sends().length; await ev("document.getElementById('plansend').click()"); await sleep(1200);
  log('401: POSTs +', t.sends().length - ng, 'state', await nextInfo(), '| status text:', await ev("document.querySelector('#plan .sendst')?.textContent")); await t.shot('S1g-401');
  state.send = 'ok'; await ev("document.getElementById('plansend').click()"); await sleep(1200); log('retry ok: state', await nextInfo());
  // 1h tapping a sent row's area does nothing; sent rows have no Send button
  log('sent rows have button?', await ev("[...document.querySelectorAll('#plan .tl-row')].filter(r=>r.querySelector('.tl-sent')).map(r=>!!r.querySelector('.tl-send'))"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
