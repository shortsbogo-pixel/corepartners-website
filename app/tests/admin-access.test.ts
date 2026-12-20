import assert from "node:assert/strict";
import { test } from "node:test";
import { adminIdentity } from "../src/lib/admin-access.ts";

const now = Date.parse("2026-12-20T08:30:00Z");
const expires = Math.floor(now / 1000) + 120;
const home = "https://preview.example.com";
const env = {
  ADMIN_ACCESS_TEAM: "https://test-team.cloudflareaccess.com",
  ADMIN_ACCESS_AUD: "test-preview-admin",
  ADMIN_ACCESS_EMAILS: "owner@example.com",
  ADMIN_ALLOWED_HOSTS: "preview.example.com",
};
const k = await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:"SHA-256"},true,["sign","verify"]);
const jwk = {...await crypto.subtle.exportKey("jwk", k.publicKey), kid:"test-key", alg:"RS256"};
const fetcher:typeof fetch = async input => {
  assert.equal(String(input),env.ADMIN_ACCESS_TEAM + "/cdn-cgi/access/certs");
  return Response.json({keys:[jwk]});
};
const enc = (s:unknown) => Buffer.from(JSON.stringify(s)).toString("base64url");
async function token(overrides:Record<string,unknown>={}) {
  const h = enc({alg:"RS256",kid:"test-key"});
  const p = enc({type:"app",iss:env.ADMIN_ACCESS_TEAM,aud:[env.ADMIN_ACCESS_AUD],sub:"test-user",email:"owner@example.com",exp:expires,...overrides});
  const data = h + "." + p;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k.privateKey, new TextEncoder().encode(data));
  return data + "." + Buffer.from(sig).toString("base64url");
}
const request = (t: string, url = home + "/admin", opts:RequestInit={}) => new Request(url, {...opts,headers:{"cf-access-jwt-assertion":t,...opts.headers as Record<string, string>}});

test("approved account, valid signature and application audience", async () => {
  assert.equal(await adminIdentity(request(await token()),env,fetcher,now),"owner@example.com");
});
test("incorrect account, application audience or expired identity is denied", async () => {
  for (const override of [{email:"staff@example.com"},{aud:["other-app"]},{exp:expires-120},{nbf:expires}]) {
    assert.equal(await adminIdentity(request(await token(override)),env,fetcher,now),null);
  }
});
test("missing access assertion and missing configuration fail closed", async () => {
  assert.equal(await adminIdentity(new Request(home + "/admin"),env,fetcher,now),null);
  assert.equal(await adminIdentity(request(await token()),{},fetcher,now),null);
});
test("authenticated posts are limited to the intended host and same origin", async () => {
  const signed = await token();
  assert.equal(await adminIdentity(request(signed,"https://another.example.com/admin"),env,fetcher,now),null);
  assert.equal(await adminIdentity(request(signed,home + "/api/promo-upload",{method:"POST"}),env,fetcher,now),null);
  assert.equal(await adminIdentity(request(signed,home + "/api/promo-upload",{method:"POST",headers:{origin:home}}),env,fetcher,now),"owner@example.com");
});
test("workerd-compatible manual redirect mode rejects redirected certs endpoint", async () => {
  const altEnv = { ...env, ADMIN_ACCESS_TEAM: "https://workerd-team.cloudflareaccess.com" };
  const signed = await token({ iss: altEnv.ADMIN_ACCESS_TEAM });
  const redirectFetcher: typeof fetch = async (_input, init) => {
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://evil.example.com" } });
  };
  assert.equal(await adminIdentity(request(signed), altEnv, redirectFetcher, now), null);
});
test("trusted production proxy forwards public host and enforces matching browser origin", async () => {
  const prodEnv = { ...env, ADMIN_ALLOWED_HOSTS: "corepartners.kr,www.corepartners.kr" };
  const signed = await token();
  const proxyOrigin = "https://abcd1234-corepartners.shortsbogo.workers.dev/api/promo-upload";
  assert.equal(
    await adminIdentity(
      request(signed, proxyOrigin, {
        method: "POST",
        headers: { "x-forwarded-host": "corepartners.kr", origin: "https://corepartners.kr" },
      }),
      prodEnv,
      fetcher,
      now,
    ),
    "owner@example.com",
  );
  assert.equal(
    await adminIdentity(
      request(signed, proxyOrigin, {
        method: "POST",
        headers: { "x-forwarded-host": "corepartners.kr", origin: "https://evil.example.com" },
      }),
      prodEnv,
      fetcher,
      now,
    ),
    null,
  );
});
