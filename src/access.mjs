// Cloudflare Access identity. With ACCESS_TEAM_DOMAIN and ACCESS_AUD set, the judge comes only from a verified
// Cf-Access-Jwt-Assertion (RS256, checked against the team's published certs, audience, issuer and expiry), so a
// forged Cf-Access-Authenticated-User-Email header is worthless even if a request somehow skips Access.
// Without them, the Access email header is trusted as-is (Access must then front every route; see README).

const CERT_TTL_MS = 60 * 60 * 1000;
const certCache = new Map();

const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function teamKeys(team, fetchImpl) {
  const hit = certCache.get(team);
  if (hit && hit.until > Date.now()) return hit.keys;
  const res = await fetchImpl(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  const { keys = [] } = await res.json();
  certCache.set(team, { keys, until: Date.now() + CERT_TTL_MS });
  return keys;
}

/** The verified email from an Access JWT, or null if the token is missing, malformed, expired or not for us. */
export async function verifyAccessJwt(token, { team, aud, now = Date.now(), fetchImpl = fetch }) {
  if (!token || !team || !aud) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = b64urlJson(parts[0]);
    const payload = b64urlJson(parts[1]);
    if (header.alg !== "RS256") return null;
    const jwk = (await teamKeys(team, fetchImpl)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(aud)) return null;
    if (payload.iss !== `https://${team}`) return null;
    const t = Math.floor(now / 1000);
    if (typeof payload.exp !== "number" || payload.exp < t) return null;
    if (typeof payload.nbf === "number" && payload.nbf > t + 60) return null;
    return typeof payload.email === "string" && payload.email ? payload.email : null;
  } catch {
    return null;
  }
}

export function clearAccessCache() {
  certCache.clear();
}
