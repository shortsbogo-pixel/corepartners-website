#!/usr/bin/env bash
set -euo pipefail
headers=()
if [[ -n "${OVERRIDE:-}" ]]; then headers=(-H "Cloudflare-Workers-Version-Overrides: corepartners-proxy=\"$OVERRIDE\""); fi
for path in / /coupang-plus /center /rent /docs /store /about /robots.txt /sitemap.xml; do
  curl -fsS -H 'User-Agent: Googlebot' -H 'Cache-Control: no-cache' "${headers[@]}" -D /tmp/seo-headers -o /tmp/seo-body "https://corepartners.kr$path?seo-check=$(date +%s%N)"
  if ! grep -iq '^x-corepartners-search-policy:.*public-v1' /tmp/seo-headers; then echo "SEO candidate not confirmed: $path"; return 1 2>/dev/null || exit 1; fi
  if [[ -z "${OVERRIDE:-}" ]] && grep -iq '^x-robots-tag:.*noindex' /tmp/seo-headers; then echo "Unexpected noindex: $path"; exit 1; fi
  echo "Index allowed: $path"
  if [[ "$path" == "/" ]]; then grep -Fq '<link rel="canonical" href="https://corepartners.kr/">' /tmp/seo-body; fi
  if [[ "$path" == "/coupang-plus" ]]; then grep -Fq 'function active(m)' /tmp/seo-body; fi
done
for path in /admin /api/chat /privacy; do
  curl -sS "${headers[@]}" -D /tmp/seo-headers -o /tmp/seo-body "https://corepartners.kr$path?seo-check=$(date +%s%N)"
  grep -iq '^x-robots-tag:.*noindex' /tmp/seo-headers
  echo "Index blocked: $path"
done
curl -fsS "${headers[@]}" https://corepartners.kr/promo-meta -o /tmp/promo-meta-seo
python3 -c 'import json; d=json.load(open("/tmp/promo-meta-seo")); assert d["start"] and d["end"]; print("Current mission:",d["period"])'
curl -fsS "${headers[@]}" 'https://corepartners.kr/assets/admin-mission.js?v=4' | grep -F 'release: verified-current-mission-chat' >/dev/null
