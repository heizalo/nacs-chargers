// Cross-device plan sync: one KV key `plan` = {plan, updated}. Newest `updated` wins; an unchanged plan costs no write.
import {putIfChanged} from './robust.js';
export const PLAN_KEY = 'plan', PLAN_MAX = 65536;
export async function planSync(env, method, text) {
  const cur = JSON.parse((await env.TOKENS.get(PLAN_KEY)) || 'null');
  if (method === 'GET') return cur ? {status: 200, body: {ok: true, plan: cur.plan, updated: cur.updated}} : {status: 404, body: {ok: false, error: 'no plan'}};
  if (method !== 'PUT') return {status: 405, body: {ok: false, error: 'GET or PUT'}};
  if (text.length > PLAN_MAX) return {status: 413, body: {ok: false, error: 'plan too large'}};
  let b; try { b = JSON.parse(text); } catch (e) { b = null; }
  if (!b || typeof b.plan !== 'object' || b.plan === null || !Number.isFinite(b.updated)) return {status: 400, body: {ok: false, error: 'need {plan, updated}'}};
  if (cur && (cur.updated > b.updated || JSON.stringify(cur.plan) === JSON.stringify(b.plan))) return {status: 200, body: {ok: true, stored: false, updated: cur.updated}};
  await putIfChanged(env, PLAN_KEY, JSON.stringify({plan: b.plan, updated: b.updated}));
  return {status: 200, body: {ok: true, stored: true, updated: b.updated}};
}
