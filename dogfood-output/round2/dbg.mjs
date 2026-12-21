import { launch, state } from './lib2.mjs';
const t = await launch();
try { await t.goto('', 2500); console.log('loaded', await t.ev('document.title'));
await t.ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('rf').requestSubmit()})()`);
await t.sleep(8000); console.log(await t.ev("document.getElementById('msg').textContent"), JSON.stringify(state.third_log.slice(-4)), state.errors.length, JSON.stringify(state.console)); } finally { t.close(); process.exit(0); }
