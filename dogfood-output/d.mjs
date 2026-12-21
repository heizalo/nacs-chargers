import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, log, sleep } = t;
try {
  await view(390, 844, true); await geo(28.5421, -81.3790); state.step='D0'; await goto('', 8000);
  await ev("document.getElementById('segr').click()");
  // prime caches
  for (const d of ['Key West, FL','Tampa, FL']) { await ev(`document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value=${JSON.stringify(d)};document.getElementById('rf').requestSubmit()`); await sleep(14000); }
  state.step='D1 race';
  const t0 = Date.now(); state.delay = u => { if (u.includes('osrm')) console.log('OSRM', u.slice(55,120)); const d = u.includes('osrm') && /;-81\.[78]/.test(u) ? 8000 : 0; if (d) console.log('DELAY applied', u.slice(0,80)); return d; };
  await ev("document.getElementById('dest').value='Key West, FL';document.getElementById('rf').requestSubmit()"); await sleep(2500);
  await ev("document.getElementById('dest').value='Tampa, FL';document.getElementById('rf').requestSubmit()");
  for (let i = 0; i < 14; i++) { await sleep(1000); log(i + 3, (await snap()).msg, '| dest field', await ev("document.getElementById('dest').value")); }
  await shot('D1-route-race');
} finally { t.close(); }
