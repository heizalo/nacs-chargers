// Round-3 shared helpers: setup + plan + row inspection on top of lib3.mjs
import { launch, state, okStatus, carBody } from './lib3.mjs';
export { state, okStatus, carBody };
export async function boot(opts = {}) {
  const t = await launch();
  const { ev, view, geo, goto, waitFor, sleep } = t;
  t.S = n => { state.step = n; };
  t.J = x => JSON.stringify(x);
  state.car = opts.car || 'offline';
  await view(opts.w || 390, opts.h || 1000, !opts.desktop); await geo(33.75, -84.39);
  state.step = 'setup'; await goto('', 2500);
  await ev(`localStorage.tesla_pin='000000';localStorage.car_batt='${opts.batt || 90}';localStorage.adv_open='1';localStorage.car_open='1'` + (opts.car_mode ? `;localStorage.car_mode='1'` : '') + (opts.ls || ''));
  await goto('', 3000);
  t.route = async (from = 'Atlanta, GA', dest = 'Columbia, MD', wait = 3500) => {
    await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value=${JSON.stringify(from)};document.getElementById('dest').value=${JSON.stringify(dest)};document.getElementById('rf').requestSubmit()})()`);
    await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(wait);
  };
  // one row = a .tl-row (stop or dest)
  t.rows = () => ev(`(()=>[...document.querySelectorAll('#plan .tl-row')].map(e=>({key:e.id.slice(3),dest:e.classList.contains('tl-dest'),dot:e.querySelector('.tl-dot')?.textContent,name:e.querySelector('.tl-name')?.textContent,sub:e.querySelector('.tl-sub')?.textContent,chip:e.querySelector('.tl-chip')?.textContent,cost:e.querySelector('.tl-cost')?.textContent,send:(()=>{const b=e.querySelector('.tl-send');return b?{txt:b.textContent,cls:b.className,id:b.id,dis:b.disabled,key:b.dataset.key}:null})(),sent:e.querySelector('.tl-sent')?.textContent||null,pill:e.querySelector('.spill')?.textContent})))()`);
  t.sends = () => state.tesla.filter(x => x.path === '/send' && x.method === 'POST');
  t.sendBodies = () => t.sends().map(x => { try { return JSON.parse(x.body).text; } catch (e) { return x.body; } });
  t.sendBodyRaw = () => t.sends().map(x => x.body);
  return t;
}
export const pct = s => { const m = /· (\d+)%/.exec(s || ''); return m ? +m[1] : null; };
export const chargeTo = s => { const m = /→ (\d+)%/.exec(s || ''); return m ? +m[1] : null; };
export const chargeMin = s => { const m = /charge (\d+) min/.exec(s || ''); return m ? +m[1] : null; };
export const finish = async (t, extra) => {
  console.log(JSON.stringify(t.report(), null, 1)); if (extra) console.log(extra());
  console.log('TESLA LOG (method path):', JSON.stringify(state.tesla.map(x => x.method + ' ' + x.path)));
  console.log('net-level tesla requests seen:', JSON.stringify(state.netTesla || []));
  console.log('live third-party fetches:', state.thirdparty.length, 'page loads:', state.loads);
  t.close(); process.exit(0);
};
