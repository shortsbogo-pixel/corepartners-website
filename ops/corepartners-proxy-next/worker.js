const ORIGIN = "f136a8de-corepartners.shortsbogo.workers.dev";

// Cloudflare version URLs carry an automatic noindex header. Only remove
// that exact directive for canonical public routes on our public domains.
const PUBLIC_HOSTS = new Set(["corepartners.kr", "www.corepartners.kr"]);
const PUBLIC_PATHS = new Set([
  "/", "/coupang-plus", "/center", "/rent", "/docs", "/store", "/about",
  "/robots.txt", "/sitemap.xml",
]);

export function applySearchHeaders(headers, url, method, status) {
  if (!PUBLIC_HOSTS.has(url.hostname)) return;
  const publicRoute = PUBLIC_PATHS.has(url.pathname);
  if (publicRoute && (method === "GET" || method === "HEAD") && status >= 200 && status < 300) {
    headers.set("X-Corepartners-Search-Policy", "public-v1");
    if (headers.get("X-Robots-Tag")?.trim().toLowerCase() === "noindex") {
      headers.delete("X-Robots-Tag");
    }
  } else if (!publicRoute) {
    // Admin, APIs, unknown paths and privacy policy remain unindexed.
    headers.set("X-Robots-Tag", "noindex");
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const host = url.hostname;

    const originUrl = new URL(url);
    originUrl.protocol = "https:";
    originUrl.hostname = ORIGIN;
    originUrl.port = "";

    const originReq = new Request(originUrl.toString(), request);
    originReq.headers.set("X-Forwarded-Host", host);
    originReq.headers.set("X-Forwarded-Proto", "https");

    const res = await fetch(originReq, { redirect: "manual" });
    const headers = new Headers(res.headers);
    applySearchHeaders(headers, url, request.method, res.status);

    for (const key of ["Location", "Content-Security-Policy", "Link"]) {
      const v = headers.get(key);
      if (v) headers.set(key, v.split(ORIGIN).join(host));
    }

    if (res.status === 204 || res.status === 304 || res.status === 101) {
      return new Response(null, { status: res.status, headers });
    }

    const type = headers.get("Content-Type") || "";
    if (!/text\/html|text\/css|javascript|json|xml/i.test(type)) {
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }

    const body = (await res.text()).split(ORIGIN).join(host);
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");

    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  },
};
