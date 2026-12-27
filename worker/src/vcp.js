// Tesla Vehicle Command Protocol (VCP) signer, minimal: only what navigation_waypoints_request needs.
// Ported from teslamotors/vehicle-command v0.4.1 (Go, read-only reference) + PR #443 (tag 90). See spikes/vcp_signer_vetting.md.
// Fleet API transport = HMAC-SHA256 authenticated commands (AES-GCM is BLE-only), payload is NOT encrypted.
// No npm dependency: hand-rolled protobuf, Web Crypto only. Nothing here logs or returns key/VIN/tokens.

const enc = new TextEncoder();
import {geohash} from './coverage.js';
export const SESSION_KEY = 'vcp:session', PAIRED_KEY = 'vcp:paired';
export const DOMAIN_INFOTAINMENT = 3;
const LIFETIME_S = 5;                       // Go defaultExpiration
const TAG = {SIG_TYPE: 0, DOMAIN: 1, PERSONALIZATION: 2, EPOCH: 3, EXPIRES_AT: 4, COUNTER: 5, CHALLENGE: 6, FLAGS: 7, END: 255};
const SIG_HMAC = 6, SIG_HMAC_PERSONALIZED = 8;

// ---------- bytes helpers
export const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
export const unhex = s => Uint8Array.from(s.match(/../g) || [], h => parseInt(h, 16));
export const b64 = u => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const be32 = n => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const rand = n => crypto.getRandomValues(new Uint8Array(n));

// ---------- protobuf (proto3): varint / length-delimited / fixed32 only
function varint(n) { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return Uint8Array.from(o); }
const key = (f, w) => varint(f * 8 + w);
export const pbVar = (f, n) => n ? cat(key(f, 0), varint(n)) : new Uint8Array(0);          // proto3: zero = omitted
export const pbBytes = (f, b) => { b = typeof b === 'string' ? enc.encode(b) : b; return b.length ? cat(key(f, 2), varint(b.length), b) : new Uint8Array(0); };
export const pbMsg = (f, b) => cat(key(f, 2), varint(b.length), b);                          // sub-message: always present
export const pbFixed32 = (f, n) => n ? cat(key(f, 5), Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255)) : new Uint8Array(0);

// decode -> {field: [values]}; varint/fixed32 -> number, length-delimited -> Uint8Array
export function pbParse(buf) {
  const out = {}; let p = 0;
  const rv = () => { let r = 0, m = 1; for (;;) { if (p >= buf.length) throw new Error('truncated protobuf'); const b = buf[p++]; r += (b & 127) * m; if (!(b & 128)) return r; m *= 128; } };
  while (p < buf.length) {
    const k = rv(), f = Math.floor(k / 8), w = k % 8; let v;
    if (w === 0) v = rv();
    else if (w === 2) { const n = rv(); if (p + n > buf.length) throw new Error('truncated protobuf'); v = buf.slice(p, p + n); p += n; }
    else if (w === 5) { if (p + 4 > buf.length) throw new Error('truncated protobuf'); v = (buf[p] | buf[p + 1] << 8 | buf[p + 2] << 16 | buf[p + 3] << 24) >>> 0; p += 4; }
    else throw new Error('unsupported wire type ' + w);
    (out[f] = out[f] || []).push(v);
  }
  return out;
}
const first = (m, f) => (m[f] || [])[0];

// ---------- messages (field numbers from universal_message.proto, signatures.proto, car_server.proto + PR #443)
export const waypointsAction = (waypoints, startSoe = 0, arrivalSoe = 0) => {
  const opts = (startSoe || arrivalSoe) ? pbMsg(2, cat(pbVar(1, startSoe), pbVar(2, arrivalSoe))) : new Uint8Array(0);
  const nav = cat(pbBytes(1, waypoints), opts);                       // NavigationWaypointsRequest
  return pbMsg(2, pbMsg(90, nav));                                    // Action{vehicleAction=2{navigationWaypointsRequest=90}}
};
const dest = (domain, addr) => pbMsg(domain != null ? 6 : 7, domain != null ? pbVar(1, domain) : pbBytes(2, addr));
export const sessionInfoRequest = (pub, addr, uuid) =>
  cat(dest(DOMAIN_INFOTAINMENT), dest(null, addr), pbMsg(14, pbBytes(1, pub)), pbBytes(51, uuid));
export const commandMessage = ({payload, pub, epoch, counter, expiresAt, tag, addr, uuid, flags = 0}) =>
  cat(dest(DOMAIN_INFOTAINMENT), dest(null, addr), pbBytes(10, payload),
    pbMsg(13, cat(pbMsg(1, pbBytes(1, pub)), pbMsg(8, cat(pbBytes(1, epoch), pbVar(2, counter), pbFixed32(3, expiresAt), pbBytes(4, tag))))),
    pbBytes(51, uuid), pbVar(52, flags));

// ---------- metadata + HMAC (Go: metadata.go, peer.go hmacTag, native.go SessionInfoHMAC)
export class Meta {
  constructor() { this.parts = []; this.last = -1; }
  add(tag, value) {
    if (tag < this.last) throw new Error('metadata out of order');
    if (value == null) return this;
    if (value.length > 255) throw new Error('metadata field too long');
    this.last = tag; this.parts.push(Uint8Array.of(tag, value.length), value); return this;
  }
  addU32(tag, n) { return this.add(tag, be32(n)); }
  data(message = new Uint8Array(0)) { return cat(...this.parts, Uint8Array.of(TAG.END), message); }   // fed to HMAC-SHA256
}
const hmac = async (k, data) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', k, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), data));
export const subkey = (sessionKey, label) => hmac(sessionKey, enc.encode(label));

export async function commandTag(sessionKey, {vin, epoch, expiresAt, counter, flags = 0, domain = DOMAIN_INFOTAINMENT}, payload) {
  const m = new Meta().add(TAG.SIG_TYPE, Uint8Array.of(SIG_HMAC_PERSONALIZED)).add(TAG.DOMAIN, Uint8Array.of(domain))
    .add(TAG.PERSONALIZATION, enc.encode(vin)).add(TAG.EPOCH, epoch).addU32(TAG.EXPIRES_AT, expiresAt).addU32(TAG.COUNTER, counter);
  if (flags > 0) m.addU32(TAG.FLAGS, flags);
  return hmac(await subkey(sessionKey, 'authenticated command'), m.data(payload));
}
export async function sessionInfoTag(sessionKey, vin, challenge, encodedInfo) {
  const m = new Meta().add(TAG.SIG_TYPE, Uint8Array.of(SIG_HMAC)).add(TAG.PERSONALIZATION, enc.encode(vin)).add(TAG.CHALLENGE, challenge);
  return hmac(await subkey(sessionKey, 'session info'), m.data(encodedInfo));
}

// ---------- ECDH with the vehicle: K = SHA1(x)[:16] (Go native.go Exchange)
export async function loadKey(pem) {
  if (!pem || !/BEGIN PRIVATE KEY/.test(pem)) throw new Error('VCP_PRIVATE_KEY missing or not a PKCS8 PEM');
  const der = unb64(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const priv = await crypto.subtle.importKey('pkcs8', der, {name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const j = await crypto.subtle.exportKey('jwk', priv);
  const f = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return {priv, pub: cat(Uint8Array.of(4), f(j.x), f(j.y))};
}
export const fingerprint = async pub => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', pub))).slice(0, 8);
export async function sessionKey(priv, vehiclePub) {
  const vp = await crypto.subtle.importKey('raw', vehiclePub, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
  const x = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: vp}, priv, 256));
  return new Uint8Array(await crypto.subtle.digest('SHA-1', x)).slice(0, 16);
}

// ---------- error text
const FAULTS = {1: 'vehicle busy, try again', 2: 'vehicle subsystem timed out, try again', 3: 'key not paired with the car (open https://tesla.com/_ak/heizalo.github.io on the phone)',
  4: 'key disabled in the car', 5: 'bad signature (session out of date)', 6: 'counter reused (session out of date)', 7: 'key lacks privileges for this command',
  8: 'invalid domain (old firmware?)', 9: 'invalid command (firmware does not support navigation waypoints)', 10: 'car could not parse the command', 11: 'car not finished booting, try again',
  12: 'command addressed to the wrong VIN', 13: 'bad parameter in command', 14: 'car key list full', 15: 'session epoch mismatch (session out of date)', 17: 'command expired (clock drift)',
  20: 'expiry too far in the future', 21: 'owner disabled mobile access', 23: 'command needs account credentials', 26: 'repeated counter (session out of date)', 28: 'car requires an encrypted response'};
const RESYNC = new Set([5, 6, 15, 17, 26]);
export const faultText = n => FAULTS[n] || ('vehicle fault ' + n);

// ---------- Fleet API transport errors -> words
export function httpText(status, body) {
  const t = JSON.stringify(body || '').toLowerCase();
  if (status === 503 || (status === 408 && t.includes('offline'))) return 'vehicle asleep or offline (wake it in the Tesla app, then retry)';
  if (status === 422) return 'Fleet API says this car does not support signed commands';
  if (status === 401) return 'Fleet API token rejected';
  if (status === 429) return 'Fleet API rate limited, retry later';
  return 'Fleet API HTTP ' + status;
}

// ---------- session + send
// deps.signedCommand(b64) -> {status, body}; deps.now() ms; deps.rand(n)
async function handshake(env, k, deps) {
  const addr = deps.rand(16), uuid = deps.rand(16), t0 = deps.now();
  const r = await deps.signedCommand(b64(sessionInfoRequest(k.pub, addr, uuid)));
  if (r.status !== 200) return {err: httpText(r.status, r.body)};
  let msg; try { msg = pbParse(unb64(r.body.response)); } catch { return {err: 'unreadable session reply'}; }
  const st = first(msg, 12) ? pbParse(first(msg, 12)) : {};
  if (first(st, 2)) return {err: faultText(first(st, 2)), fault: first(st, 2)};
  const infoRaw = first(msg, 15); if (!infoRaw) return {err: 'car sent no session info'};
  const info = pbParse(infoRaw);
  if (first(info, 5) === 1) return {err: faultText(3), fault: 3, unpaired: true};        // KEY_NOT_ON_WHITELIST
  const vpub = first(info, 2), epoch = first(info, 3);
  if (!vpub || !epoch) return {err: 'incomplete session info'};
  const sk = await sessionKey(k.priv, vpub);
  const sig = first(msg, 13) ? pbParse(first(msg, 13)) : {}, tagMsg = first(sig, 6) ? pbParse(first(sig, 6)) : {};
  const want = await sessionInfoTag(sk, env.TESLA_VIN, uuid, infoRaw), got = first(tagMsg, 1);
  if (!got || hex(got) !== hex(want)) return {err: 'session info failed authentication (wrong VIN or key?)'};
  return {session: {vpub: hex(vpub), epoch: hex(epoch), counter: first(info, 1) || 0, clock: first(info, 4) || 0, t0}};
}

async function loadSession(env) { try { return JSON.parse(await env.TOKENS.get(SESSION_KEY)); } catch { return null; } }

export async function sendNav(env, nav, deps, flags = 0, retried = false) {
  let k; try { k = await loadKey(env.VCP_PRIVATE_KEY); } catch (e) { return {ok: false, error: String(e.message)}; }
  let s = await loadSession(env);
  if (!s) {
    const h = await handshake(env, k, deps);
    if (h.err) return {ok: false, error: h.err, unpaired: !!h.unpaired};
    s = h.session;
  }
  s.counter += 1;
  await env.TOKENS.put(SESSION_KEY, JSON.stringify(s));                           // persist BEFORE sending: a counter is never reused
  const sk = await sessionKey(k.priv, unhex(s.vpub)), epoch = unhex(s.epoch);
  const expiresAt = s.clock + Math.floor((deps.now() - s.t0) / 1000) + LIFETIME_S;
  const payload = waypointsAction(nav.waypoints, nav.startSoe, nav.arrivalSoe);
  const tag = await commandTag(sk, {vin: env.TESLA_VIN, epoch, expiresAt, counter: s.counter, flags}, payload);
  const wire = commandMessage({payload, pub: k.pub, epoch, counter: s.counter, expiresAt, tag, addr: deps.rand(16), uuid: deps.rand(16), flags});
  const r = await deps.signedCommand(b64(wire));
  if (r.status !== 200) return {ok: false, error: httpText(r.status, r.body), raw_status: r.status};
  let msg; try { msg = pbParse(unb64(r.body.response)); } catch { return {ok: false, error: 'unreadable reply', raw_status: 200}; }
  const st = first(msg, 12) ? pbParse(first(msg, 12)) : {}, fault = first(st, 2) || 0;
  if (fault) {
    if (RESYNC.has(fault) && !retried) { await env.TOKENS.delete(SESSION_KEY); return sendNav(env, nav, deps, flags, true); }
    if (fault === 28 && !flags) return sendNav(env, nav, deps, 2, retried);      // car insists on encrypted replies: send flag, cannot decode the reply
    return {ok: false, error: faultText(fault), raw_status: 200, fault};
  }
  if (flags) return {ok: true, result: 'sent (encrypted reply not decoded)', raw_status: 200};
  const rb = first(msg, 10);
  if (!rb) return {ok: true, result: 'accepted', raw_status: 200};
  const resp = pbParse(rb), as = first(resp, 1) ? pbParse(first(resp, 1)) : {};
  if (first(as, 1) === 1) {                                                      // OPERATIONSTATUS_ERROR
    const rr = first(as, 2) ? pbParse(first(as, 2)) : {}, text = first(rr, 1) ? new TextDecoder().decode(first(rr, 1)) : '';
    return {ok: false, error: 'car refused: ' + (text || 'unspecified'), raw_status: 200};
  }
  return {ok: true, result: 'ok', raw_status: 200};
}

// "refId:<placeId>,refId:<placeId>,...": stops in order, destination last
export function waypointString(stops, destination) {
  const ids = [...(stops || []), destination].map(x => x && typeof x.place_id === 'string' ? x.place_id.trim() : '');
  if (ids.length < 1 || ids.some(i => !/^[A-Za-z0-9_-]{10,200}$/.test(i))) return null;
  return ids.map(i => 'refId:' + i).join(',');
}

export async function status(env, fleetStatus) {   // fleetStatus: parsed POST /vehicles/fleet_status body if the caller made that one call; else paired stays unknown
  let fp = null; try { fp = await fingerprint((await loadKey(env.VCP_PRIVATE_KEY)).pub); } catch {}
  let paired = 'unknown';
  const r = fleetStatus && (fleetStatus.response || fleetStatus);
  if (r && Array.isArray(r.key_paired_vins) && r.key_paired_vins.includes(env.TESLA_VIN)) paired = true;
  else if (r && Array.isArray(r.unpaired_vins) && r.unpaired_vins.includes(env.TESLA_VIN)) paired = false;
  return {paired, key_fingerprint: fp, session_cached: !!(await loadSession(env))};
}

// Google Places API (New) Text Search, IDs-only field mask = "Text Search Essentials (IDs Only)" SKU (unlimited, $0 per Google's pricing page).
export async function placeId(env, name, lat, lon, fetchFn) {
  if (!env.GOOGLE_PLACES_KEY) return {ok: false, not_configured: true, error: 'Places not configured (GOOGLE_PLACES_KEY secret not set)'};
  name = String(name || '').trim().slice(0, 150);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return {ok: false, error: 'name, lat, lon required'};
  const r = await fetchFn('https://places.googleapis.com/v1/places:searchText', {method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_PLACES_KEY, 'X-Goog-FieldMask': 'places.id'},
    body: JSON.stringify({textQuery: name, pageSize: 1, locationBias: {circle: {center: {latitude: lat, longitude: lon}, radius: 500}}})});
  const b = await r.json().catch(() => ({}));
  const id = b.places && b.places[0] && b.places[0].id;
  if (r.status !== 200) return {ok: false, error: 'Places API HTTP ' + r.status};
  return id ? {ok: true, place_id: id} : {ok: false, error: 'no Place found near that point for that name'};
}

// Place ID cache: KV placeid:<network>:<geohash6>, one write per NEW site (cache hit = no Google call, no write; hits also work without the Google key).
// shortcut: no cache without a network name (a landmark's cell could hold two places), and a re-used geohash6 cell (~1 km) of one network is assumed one site.
export const placeKey = (network, lat, lon) => {
  const n = String(network || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return n && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? `placeid:${n}:${geohash(lat, lon, 6)}` : null;
};
export async function placeIdCached(env, name, lat, lon, network, fetchFn) {
  const k = placeKey(network, lat, lon), hit = k && await env.TOKENS.get(k);
  if (hit) return {ok: true, place_id: hit, cached: true};
  const r = await placeId(env, name, lat, lon, fetchFn);
  if (r.ok && k) await env.TOKENS.put(k, r.place_id);
  return r;
}
