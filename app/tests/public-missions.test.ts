import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_MISSION_CONFIG } from "../src/lib/mission-config.ts";
import { renderPublicMission, resolvePublicMission } from "../src/lib/public-missions.ts";

const home = readFileSync(new URL("../src/site/home.html", import.meta.url), "utf8");
const coupang = readFileSync(new URL("../src/site/coupang.html", import.meta.url), "utf8");
const start = "2026-12-16";
const end = "2026-12-22T23:59:59+09:00";
const savedAt = "2026-12-16T02:00:00.000Z";
const meta = {start, end, savedAt, label: "2026년 12월 3주차", updated: "2026.12.16", v: "123"};
const fallback = {config: DEFAULT_MISSION_CONFIG, source: "default"} as const;
const now = new Date("2026-12-20T08:10:00Z");
const stale = /28만 2천원|28\.2만|350건|22건 16,000|2026년 9월 운영 기준/;

test("current date with missing config renders confirmed amounts, not September conditions", () => {
  const state = resolvePublicMission(fallback, meta, now);
  for (const html of [home,coupang]) {
    const out = renderPublicMission(html,state);
    assert.doesNotMatch(out, stale);
    assert.match(out,/2026\.12\.16 ~ 2026\.12\.22/);
    assert.doesNotMatch(out,/fetch\('\/promo-meta'/);
  }
  const out = renderPublicMission(coupang,state);
  assert.match(out,/수·목 합산 20건: 12,000원/);
  assert.match(out,/월·화 합산 20건: 12,000원/);
  assert.match(out,/금·토·일 각 12건: 각 8,000원/);
  assert.match(out,/주간 누적·디너 미션을 운영하지 않습니다/);
  assert.doesNotMatch(out,/promo-banner\?v=123/);
  assert.match(out,/id="apply-form"/);
});

test("clean handoff on Korean midnight: no previous-week values or banner", () => {
  const before = new Date("2026-12-22T14:59:59Z");
  const after = new Date("2026-12-22T15:00:00Z");
  assert.equal(resolvePublicMission(fallback, meta, before).kind,"december");
  const state = resolvePublicMission(fallback,meta,after);
  assert.equal(state.kind,"pending");
  const out = renderPublicMission(coupang,state);
  assert.doesNotMatch(out, /350건|28만 2천원|합산 20건|id="promoImg"/);
  assert.match(out,/게시할 미션 조건을 확인 중/);
});

test("dated config verifies only when it belongs to the current notice", () => {
  const config = structuredClone(DEFAULT_MISSION_CONFIG);
  config.weekly = {enabled:false,tiers:[]};
  config.owl.groups = [{days:[3,4],from:"20:00",to:"05:59",count:20,pay:12000,basis:"sum"}];
  const state = resolvePublicMission({config,source:"saved",savedAt},meta,now);
  assert.equal(state.kind,"verified");
  const out = renderPublicMission(coupang,state);
  assert.match(out,/data-mc-weekly hidden/);
  assert.match(out,/promo-banner\?v=123/);
  assert.doesNotMatch(out,stale);
  assert.equal(resolvePublicMission({config,source:"saved",savedAt:"2026-12-15T02:00:00Z"},meta,now).kind,"december");
});

test("failed or missing metadata does not attach a potentially mismatched banner", () => {
  const state = resolvePublicMission(fallback,null,now);
  assert.equal(state.kind,"december");
  assert.doesNotMatch(renderPublicMission(coupang,state),/id="promoImg"/);
});

test("metadata label is escaped and a nonnumeric banner version is not used", () => {
  const state = resolvePublicMission(fallback,{...meta,label:'<img onerror="x">',v:"../x"},now);
  const out = renderPublicMission(coupang,state);
  assert.match(out,/&lt;img onerror=/);
  assert.doesNotMatch(out,/<img onerror=/);
  assert.doesNotMatch(out,/id="promoImg"/);
});
