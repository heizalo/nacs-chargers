import { launch, state } from './lib2.mjs';
const t = await launch(); const p = (...a) => console.log(Date.now() % 100000, ...a);
try { p('view'); await t.view(390, 900, true); p('geo'); await t.geo(33.75, -84.39); p('goto'); await t.goto('', 2500); p('ev'); await t.ev("localStorage.tesla_pin='000000'"); p('done'); } finally { t.close(); process.exit(0); }
