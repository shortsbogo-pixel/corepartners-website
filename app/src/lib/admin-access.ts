export type AccessSettings = {
  ADMIN_ACCESS_TEAM?: string;
  ADMIN_ACCESS_AUD?: string;
  ADMIN_ACCESS_EMAILS?: string;
  ADMIN_ALLOWED_HOSTS?: string;
};
type AccessKey = JsonWebKey & { kid?: string };
type Claims = Record<string, unknown>;
const jwks = new Map<string, { until: number; keys: AccessKey[] }>();

export function guardedAdminRequest(request: Request, env: AccessSettings): boolean {
  const u = new URL(request.url);
  if (u.protocol !== "https:") return false;
  const hosts = (env.ADMIN_ALLOWED_HOSTS ?? "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
  const forwardedHost = (request.headers.get("x-forwarded-host") ?? "").trim().toLowerCase();
  const isTrustedProxyOrigin = /^[0-9a-f]+-corepartners\.shortsbogo\.workers\.dev$/.test(u.hostname);
  const effectiveHost = hosts.includes(u.hostname)
    ? u.hostname
    : isTrustedProxyOrigin && hosts.includes(forwardedHost)
      ? forwardedHost
      : "";
  if (!effectiveHost) return false;
  const expectedOrigin = `https://${effectiveHost}`;
  return request.method === "GET" || request.method === "HEAD" || request.headers.get("origin") === expectedOrigin;
}

function decode(input: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) throw new Error("Invalid encoding");
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/");
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=");
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function accessKeys(issuer: string, now: number, fetcher: typeof fetch, refresh = false) {
  const cached = jwks.get(issuer);
  if (!refresh && cached && cached.until > now) return cached.keys;
  // Only use the preconfigured Cloudflare team, never an issuer supplied by a request.
  // Use redirect: "manual" + strict 200 check because workerd fetch rejects redirect: "error" with TypeError.
  const res = await fetcher(issuer + "/cdn-cgi/access/certs", { redirect: "manual", signal: AbortSignal.timeout(3_000) });
  if (res.status !== 200) throw new Error("Key service unavailable");
  const value = await res.json() as { keys?: AccessKey[] };
  if (!Array.isArray(value.keys)) throw new Error("No signing keys");
  jwks.set(issuer, { keys: value.keys, until: now + 5 * 60_000 });
  return value.keys;
}

/** Authenticates only signed, application-scoped Cloudflare Access credentials.
 * Upstream Access must independently require the approved Google IdP and policy.
 */
export async function adminIdentity(
  request: Request, env: AccessSettings, fetcher: typeof fetch = fetch, now = Date.now(),
): Promise<string | null> {
  const issuer = (env.ADMIN_ACCESS_TEAM ?? "").trim();
  const aud = (env.ADMIN_ACCESS_AUD ?? "").trim();
  const emails = (env.ADMIN_ACCESS_EMAILS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!guardedAdminRequest(request, env) || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !aud || !emails.length) return null;
  const token = request.headers.get("cf-access-jwt-assertion") ?? "";
  if (token.length > 8192) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [h, p, sig] = parts;
    const dec = new TextDecoder();
    const header = JSON.parse(dec.decode(decode(h))) as Claims;
    const payload = JSON.parse(dec.decode(decode(p))) as Claims;
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    const seconds = Math.floor(now / 1000);
    if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || header.crit !== undefined ||
        !payload || payload.type !== "app" || payload.iss !== issuer ||
        !Array.isArray(payload.aud) || !payload.aud.includes(aud) ||
        typeof payload.sub !== "string" || !payload.sub ||
        typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= seconds ||
        (payload.nbf !== undefined && (typeof payload.nbf !== "number" || payload.nbf > seconds)) ||
        !emails.includes(email)) return null;
    let key = (await accessKeys(issuer, now, fetcher)).find(k => k.kid === header.kid);
    const cached = jwks.get(issuer);
    if (!key && cached && now - (cached.until - 5 * 60_000) > 30_000)
      key = (await accessKeys(issuer, now, fetcher, true)).find(k => k.kid === header.kid);
    if (!key || key.kty !== "RSA" || (key.alg && key.alg !== "RS256")) return null;
    const publicKey = await crypto.subtle.importKey("jwk", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, decode(sig), new TextEncoder().encode(h + "." + p)) ? email : null;
  } catch {
    return null;
  }
}
