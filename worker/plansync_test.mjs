import assert from 'node:assert/strict';
import {planSync} from './src/plansync.js';
let puts = 0; const kv = new Map(), env = {TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => (puts++, void kv.set(k, v))}};
const put = (plan, updated) => planSync(env, 'PUT', JSON.stringify({plan, updated}));
assert.equal((await planSync(env, 'GET', '')).status, 404);
let r = await put({a: 1}, 100); assert.equal(r.body.stored, true); assert.equal(puts, 1);
r = await planSync(env, 'GET', ''); assert.deepEqual([r.status, r.body.plan, r.body.updated], [200, {a: 1}, 100]);
r = await put({a: 0}, 50); assert.equal(r.body.stored, false); assert.equal(puts, 1); assert.deepEqual((await planSync(env, 'GET', '')).body.plan, {a: 1}); // older ignored
r = await put({a: 1}, 200); assert.equal(r.body.stored, false); assert.equal(puts, 1); // identical plan: no write
r = await put({a: 2}, 300); assert.equal(r.body.stored, true); assert.equal(puts, 2); assert.equal((await planSync(env, 'GET', '')).body.updated, 300);
assert.equal((await planSync(env, 'PUT', 'x'.repeat(70000))).status, 413);
assert.equal((await planSync(env, 'PUT', '{"plan":1}')).status, 400); assert.equal((await planSync(env, 'POST', '')).status, 405); assert.equal(puts, 2);
console.log('PLANSYNC OK');
