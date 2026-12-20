import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_MISSION_CONFIG } from "../src/lib/mission-config.ts";
import { imageKey, PUBLICATION_KEY, publishPromo, type PromoPublication } from "../src/lib/promo-publication.ts";
import { renderPublicMission, resolvePublicMission } from "../src/lib/public-missions.ts";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const savedAt = "2026-12-20T08:00:00Z";
const now = new Date("2026-12-20T08:10:00Z");
const bytes = (n: number) => Uint8Array.of(n).buffer;
function payload(v: string): PromoPublication {
  const config = structuredClone(DEFAULT_MISSION_CONFIG);
  config.weekly = {enabled:false, tiers:[]};
  config.lunch.enabled = false;
  config.postlunch.enabled = false;
  config.owl.groups = [
    {days:[3,4], from:"20:00",to:"05:59",count:20,pay:12000,basis:"sum"},
    {days:[1,2], from:"20:00",to:"05:59",count:20,pay:12000,basis:"sum"},
    {days:[0,5,6], from:"20:00",to:"05:59",count:12,pay:8000,basis:"daily"},
  ];
  return { config, meta:{v, savedAt, label:"2026년 12월 3주차",start:"2026-12-16",end:"2026-12-22T23:59:59+09:00",period:"2026.12.16 ~ 2026.12.22",updated:"2026.12.20"} };
}

test("publication changes only at final write; older URL keeps original bytes", async () => {
  const objects = new Map<string,string|ArrayBuffer>();
  const p1 = payload(first);
  await publishPromo(async(k,b) => objects.set(k,b),bytes(1),"image/webp",p1);
  const before = objects.get(PUBLICATION_KEY);
  const p2 = payload(second);
  p2.config.owl.groups[2].pay = 9000;
  const visited:string[] = [];
  await publishPromo(async(k,b) => {
    visited.push(k);
    assert.equal(objects.get(PUBLICATION_KEY), before);
    objects.set(k,b);
  },bytes(2),"image/webp",p2);
  assert.equal(visited.at(-1),PUBLICATION_KEY);
  assert.deepEqual(JSON.parse(String(objects.get(PUBLICATION_KEY))),p2);
  assert.deepEqual(objects.get(imageKey(first)),bytes(1));
  assert.deepEqual(objects.get(imageKey(second)),bytes(2));
});

test("failure during image, history or final write leaves previous version published", async () => {
  for(const failed of [imageKey(second),`promo-publication/history/${second}`,PUBLICATION_KEY]) {
    const previous = JSON.stringify(payload(first));
    const objects = new Map<string,string|ArrayBuffer>([[PUBLICATION_KEY,previous]]);
    await assert.rejects(publishPromo(async (k,b) => {
      if(k===failed) throw new Error("synthetic write failure");
      objects.set(k,b);
    },bytes(2),"image/webp",payload(second)),/synthetic write failure/);
    assert.equal(objects.get(PUBLICATION_KEY),previous);
  }
});

test("approved dates, exact image version and pay are rendered from the same publication on both pages", () => {
  const p = payload(first);
  const state = resolvePublicMission({config:p.config,source:"saved",savedAt:p.meta.savedAt},p.meta,now);
  assert.equal(state.kind,"verified");
  const actual = (name: string) => renderPublicMission(readFileSync(new URL(`../src/site/${name}.html`,import.meta.url),"utf8"),state);
  assert.match(actual("home"),/2026\.12\.16 ~ 2026\.12\.22/);
  assert.match(actual("home"),/4만 8천원/);
  assert.match(actual("coupang"),new RegExp(`promo-banner\\?v=${first}`));
  assert.match(actual("coupang"),/12,000원/);
  assert.match(actual("coupang"),/8,000원/);
  assert.doesNotMatch(actual("coupang"),/28만 2천원|350건|9월 운영 기준/);
});

test("metadata-only upload from a different time cannot pair with an old ruleset", () => {
  const p = payload(first);
  const mismatch = resolvePublicMission({config:p.config,source:"saved",savedAt:"2026-12-19T08:00:00Z"},p.meta,now);
  assert.notEqual(mismatch.kind,"verified");
});
