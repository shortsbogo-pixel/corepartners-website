"""Set only the MotoWorks beta host's response noindex header.
The Cloudflare token comes from CI secrets and is never printed.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://api.cloudflare.com/client/v4"
TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
ZONE = "corepartners.kr"
PHASE = "http_response_headers_transform"
REF = "motoworks_beta_noindex"

def api(method, path, data=None, missing=False):
    request = urllib.request.Request(BASE + path, method=method,
        headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"},
        data=json.dumps(data).encode() if data is not None else None)
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            result = json.load(response)
    except urllib.error.HTTPError as e:
        if missing and e.code == 404:
            return None
        payload = json.loads(e.read())
        raise RuntimeError(f"Cloudflare operation {method} returned {e.code}: {payload.get('errors', [])}") from None
    if not result.get("success"):
        raise RuntimeError(str(result.get("errors", [])))
    return result["result"]

zones = api("GET", "/zones?" + urllib.parse.urlencode({"name": ZONE, "status":"active"}))
assert len(zones) == 1 and zones[0]["name"] == ZONE
base = "/zones/" + zones[0]["id"] + "/rulesets"
rule = {
    "ref": REF,
    "description": "MotoWorks AI beta: no search indexing; access unchanged",
    "expression": '(http.host eq "motoworks.corepartners.kr")',
    "action": "rewrite",
    "action_parameters": {"headers": {"x-robots-tag": {"operation": "set", "value": "noindex"}}},
    "enabled": True,
}
entry = api("GET", base + "/phases/" + PHASE + "/entrypoint", missing=True)
if entry is None:
    result = api("POST", base, {"name": "SEO response headers", "kind": "zone", "phase": PHASE, "rules": [rule]})
else:
    existing = next((r for r in entry.get("rules", []) if r.get("ref") == REF), None)
    if existing:
        assert existing.get("expression") == rule["expression"], "Existing rule has unexpected scope"
        if all(existing.get(k) == v for k,v in rule.items()):
            print("Beta noindex rule already set.")
            raise SystemExit(0)
        result = api("PATCH", base + "/" + entry["id"] + "/rules/" + existing["id"], rule)
    else:
        # Add only one rule; do not replace unrelated existing rules.
        result = api("POST", base + "/" + entry["id"] + "/rules", rule)
assert any(r.get("ref") == REF and r.get("enabled") for r in result.get("rules", []))
print("MotoWorks beta response-header rule installed.")
