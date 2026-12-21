import { boot, state, finish } from './h3.mjs';
const t = await boot();
try {
  t.S('plan'); await t.route(); 
  console.log('msg', await t.ev("document.getElementById('msg').textContent"));
  for (const r of await t.rows()) console.log(JSON.stringify(r));
  console.log(await t.ev("document.getElementById('plantotals')?.textContent"));
  await t.shot('E0-plan');
  console.log('markers', await t.ev("document.querySelectorAll('.stop-marker').length+' dest '+document.querySelectorAll('.dest-pin').length"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
