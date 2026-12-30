// Apple MapKit JS token: ES256 JWT minted with WebCrypto, cached in KV so a busy day costs <= ~58 KV writes (1 per 25 min).
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
export const TTL = 1800, MIN_LEFT = 300;

export async function mint(env, origin, nowMs = Date.now()) {
  const pem = String(env.MAPKIT_PRIVATE_KEY || '').replace(/\\n/g, '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign']);
  const iat = Math.floor(nowMs / 1000), exp = iat + TTL;
  const head = enc({alg: 'ES256', kid: String(env.MAPKIT_KEY_ID).trim(), typ: 'JWT'});
  const body = enc({iss: String(env.MAPKIT_TEAM_ID).trim(), iat, exp, origin});
  const sig = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, new TextEncoder().encode(head + '.' + body)); // WebCrypto returns raw r||s (64 bytes) = JOSE format
  return {token: `${head}.${body}.${b64u(sig)}`, expires_at: exp * 1000};
}

export async function mapkitToken(env, origin, nowMs = Date.now()) {
  const key = 'mapkit_token:' + origin; // one cached token per page origin (token carries the origin claim)
  const c = JSON.parse((await env.TOKENS.get(key)) || 'null');
  if (c && c.token && c.expires_at - nowMs > MIN_LEFT * 1000) return c;
  const t = await mint(env, origin, nowMs);
  await env.TOKENS.put(key, JSON.stringify(t));
  return t;
}
