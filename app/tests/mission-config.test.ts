// 주간 미션 조건(관리자 입력) 단위 테스트.
// 실행: node --experimental-strip-types --test app/tests/mission-config.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any -- 잘못된 입력을 일부러 만드는 테스트 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_MISSION_CONFIG,
  applyMissionConfig,
  boardRows,
  man,
  manShort,
  missionKnowledgeKo,
  missionMax,
  missionSummaryEn,
  totalMax,
  validateMissionConfig,
  weeklyMax,
} from "../src/lib/mission-config.ts";
import { parseExtractResponse } from "../src/lib/mission-extract.ts";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const coupang = readFileSync(new URL("../src/site/coupang.html", import.meta.url), "utf8");
const home = readFileSync(new URL("../src/site/home.html", import.meta.url), "utf8");

describe("기본값 = 2026.09.23~09.29 배너", () => {
  it("검증을 통과한다", () => {
    assert.equal(validateMissionConfig(DEFAULT_MISSION_CONFIG).ok, true);
  });
  it("배너의 합계와 같다: 런치 4만 · 포스트런치 7만 · 올빼미 5만2천 · 누적 12만 · 합계 28만2천", () => {
    const c = DEFAULT_MISSION_CONFIG;
    assert.equal(missionMax(c.lunch), 40000);
    assert.equal(missionMax(c.postlunch), 70000);
    assert.equal(missionMax(c.owl), 52000);
    assert.equal(weeklyMax(c), 120000);
    assert.equal(totalMax(c), 282000);
  });
});

describe("금액 표기", () => {
  it("만원 단위", () => {
    assert.equal(man(40000), "4만원");
    assert.equal(man(52000), "5만 2천원");
    assert.equal(man(282000), "28만 2천원");
    assert.equal(man(8000), "8,000원");
    assert.equal(man(52500), "5만 2,500원");
    assert.equal(manShort(282000), "28.2만");
    assert.equal(manShort(120000), "12만");
  });
});

describe("validateMissionConfig", () => {
  it("숫자 문자열(콤마·원·건)을 숫자로 바꾼다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG) as unknown as Record<string, any>;
    c.lunch.groups[0].pay = "8,000원";
    c.lunch.groups[0].count = "8건";
    const v = validateMissionConfig(c);
    assert.ok(v.ok);
    assert.equal(v.config.lunch.groups[0].pay, 8000);
    assert.equal(v.config.lunch.groups[0].count, 8);
  });
  it("같은 미션 안 요일 겹침·시간 역전·빈 요일을 막는다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.postlunch.groups[1].days = [5, 6];
    c.postlunch.groups[0].to = "12:00";
    c.lunch.groups[0].days = [];
    const v = validateMissionConfig(c);
    assert.equal(v.ok, false);
    const msg = (v as { errors: string[] }).errors.join("\n");
    assert.match(msg, /금요일이 다른 줄과 겹칩니다/);
    assert.match(msg, /종료 시각이 시작 시각보다 늦어야/);
    assert.match(msg, /요일을 1개 이상/);
  });
  it("주간 누적 단계는 건수·금액 모두 증가해야 한다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.weekly.tiers[2].total = 15000;
    const v = validateMissionConfig(c);
    assert.equal(v.ok, false);
  });
  it("음수·범위 밖 금액을 막는다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.perks.friend = -1;
    c.rules.cancelRateMax = 150;
    assert.equal(validateMissionConfig(c).ok, false);
  });
  it("안내 문구의 태그를 제거하고 40자로 자른다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.owl.note = "<script>x</script>앱 공지 확인" + "가".repeat(60);
    const v = validateMissionConfig(c);
    assert.ok(v.ok);
    assert.ok(!v.config.owl.note.includes("<"));
    assert.equal(v.config.owl.note.length, 40);
  });
  it("비활성 미션은 줄이 없어도 되고 합계에서 빠진다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.owl.enabled = false;
    c.owl.groups = [];
    const v = validateMissionConfig(c);
    assert.ok(v.ok);
    assert.equal(totalMax(v.config), 230000);
  });
});

describe("applyMissionConfig — 페이지 렌더링", () => {
  const out = applyMissionConfig(coupang, DEFAULT_MISSION_CONFIG);
  it("26개 마커가 모두 채워진다(마커 누락 없음)", () => {
    const names = [...coupang.matchAll(/<!--mc:([a-z0-9-]+)-->/g)].map((m) => m[1]);
    assert.equal(names.length, 26);
    for (const n of new Set(names)) assert.ok(out.includes(`<!--mc:${n}-->`));
  });
  it("배너 조건이 카드·시간표·칩·합계에 반영된다", () => {
    assert.match(out, /매일 <b>8건<\/b> 이상 완료<\/span><span class="amt tnum">8,000원/);
    assert.match(
      out,
      /토 · 일 <small[^>]*>14:00~16:54<\/small><\/div>\s*<div class="row"><span class="cond">각각 <b>12건<\/b>/,
    );
    assert.match(out, /주간 누적 150 → 350건 <b>최대 12만원<\/b>/);
    assert.match(
      out,
      /<span class="cnt tnum">190건~<\/span><span class="bar"><i><\/i><\/span><span class="plus tnum">\+2만원/,
    );
    assert.match(out, /주간 미션 최대 <!--mc:total-->28만 2천원/);
    assert.match(out, /28\.2만\+α/);
    assert.match(out, /<div class="grp-label">앱 공지 확인 후 참여<\/div>/);
    assert.ok(!out.includes("9건 달성부터"));
  });
  it("배포 스모크 테스트가 찾는 문구를 유지한다", () => {
    assert.ok(out.includes("28만 2천원"));
    assert.ok(out.includes("해당 주 금요일에 지급"));
  });
  it("시간표 배열을 JSON 으로 채우고 '<' 를 이스케이프한다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.owl.note = "</script><b>x";
    const v = validateMissionConfig(c);
    assert.ok(v.ok);
    const html = applyMissionConfig(coupang, v.config);
    const tt = /\/\*mc:timetable\*\/([\s\S]*?)\/\*\/mc:timetable\*\//.exec(html)![1];
    const rows = JSON.parse(tt);
    assert.equal(rows.length, 6);
    assert.deepEqual(rows[1], {
      name: "포스트런치",
      days: [1, 2, 3, 4, 5],
      from: 13,
      to: 16.9,
      d: "월~금",
      tm: "13:00~16:54",
      pay: "각각 12건 10,000",
    });
    assert.ok(!html.includes("</script><b>x"), "태그 제거·이스케이프");
  });
  it("비활성 미션은 카드에 hidden 이 붙고 시간표·합계에서 빠진다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.lunch.enabled = false;
    const html = applyMissionConfig(coupang, c);
    assert.match(html, /data-mc-card="lunch" hidden/);
    assert.ok(!boardRows(c).some((r) => r.name === "평일런치"));
    assert.ok(html.includes("24만 2천원"));
    // 다시 켜면 hidden 이 사라진다(렌더링을 반복해도 안정)
    assert.match(applyMissionConfig(html, DEFAULT_MISSION_CONFIG), /data-mc-card="lunch">/);
  });
  it("디너 미션은 기본으로 꺼져 있어 화면·합계에 나오지 않는다", () => {
    assert.equal(DEFAULT_MISSION_CONFIG.dinner.enabled, false);
    assert.equal(missionMax(DEFAULT_MISSION_CONFIG.dinner), 0);
    assert.equal(totalMax(DEFAULT_MISSION_CONFIG), 282000);
    assert.match(out, /data-mc-card="dinner" hidden/);
    assert.ok(!boardRows(DEFAULT_MISSION_CONFIG).some((r) => r.name === "디너"));
    // 꺼져 있어도 올빼미 번호는 3번 — 1·2·4 처럼 비지 않는다
    assert.match(out, /<!--mc:owl-num-->3<!--\/mc:owl-num-->/);
  });

  it("디너 미션을 켜면 카드·시간표·합계에 들어가고 번호가 다시 매겨진다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.dinner.enabled = true;
    c.dinner.groups = [{ days: [1, 2, 3, 4, 5], from: "17:00", to: "20:59", count: 10, pay: 9000 }];
    const v = validateMissionConfig(c);
    assert.ok(v.ok);
    const html = applyMissionConfig(coupang, v.config);
    assert.match(html, /data-mc-card="dinner">/);
    assert.match(html, /<!--mc:dinner-num-->3<!--\/mc:dinner-num-->/);
    assert.match(html, /<!--mc:owl-num-->4<!--\/mc:owl-num-->/);
    assert.equal(missionMax(v.config.dinner), 45000);
    assert.equal(totalMax(v.config), 327000);
    // 시간표에서 포스트런치와 올빼미 사이에 들어간다
    const rows = boardRows(v.config).map((r) => r.name);
    assert.equal(rows.indexOf("디너"), rows.lastIndexOf("포스트런치") + 1);
    assert.ok(rows.indexOf("디너") < rows.indexOf("야간 올빼미"));
  });

  it("디너 키가 없는 옛 저장값도 그대로 통과한다(꺼진 것으로 읽음)", () => {
    const old = clone(DEFAULT_MISSION_CONFIG) as unknown as Record<string, any>;
    delete old.dinner;
    const v = validateMissionConfig(old);
    assert.ok(v.ok);
    assert.equal(v.config.dinner.enabled, false);
    assert.equal(totalMax(v.config), 282000);
  });

  it("홈 요약 문구도 채운다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.weekly.tiers[5].total = 150000;
    assert.ok(
      applyMissionConfig(home, c).includes("주간 최대 <!--mc:total-->31만 2천원<!--/mc:total-->+α"),
    );
  });
});

describe("챗봇 · llms.txt 텍스트", () => {
  it("챗봇 지식에 현재 조건이 들어간다", () => {
    const t = missionKnowledgeKo(DEFAULT_MISSION_CONFIG);
    assert.match(t, /주간 최대 28만 2천원/);
    assert.match(t, /평일런치\(월~금 10:55~12:59, 월~금 10:55~12:59 매일 8건 8,000원/);
    assert.match(t, /야간 올빼미\(21:00~23:59, 월·화 합산 20건 14,000원/);
    assert.match(t, /150건 1만원 → 180건 2만원 → 190건 4만원/);
    assert.ok(!t.includes("31만"));
  });
  it("llms.txt 요약", () => {
    const t = missionSummaryEn(DEFAULT_MISSION_CONFIG);
    assert.match(t, /Mon\/Tue\/Wed\/Thu\/Fri 10:55-12:59, 8 completed deliveries, KRW 8,000/);
    assert.match(t, /KRW 282,000/);
  });
});

describe("parseExtractResponse — AI 응답 해석", () => {
  const good = {
    period: { start: "2026-09-23", end: "2026-09-29" },
    config: DEFAULT_MISSION_CONFIG,
    uncertain: ["포스트런치 주말 시작 시각"],
  };
  it("앞뒤 설명이 붙어도 JSON 을 꺼내 검증한다", () => {
    const r = parseExtractResponse("여기 결과입니다\n" + JSON.stringify(good) + "\n끝");
    assert.ok(r.ok);
    assert.deepEqual(r.period, { start: "2026-09-23", end: "2026-09-29" });
    assert.equal(totalMax(r.config), 282000);
    assert.deepEqual(r.uncertain, ["포스트런치 주말 시작 시각"]);
  });
  it("검증 실패면 저장 가능한 값으로 넘기지 않는다", () => {
    const bad = clone(good) as Record<string, any>;
    bad.config.lunch.groups[0].pay = null;
    const r = parseExtractResponse(JSON.stringify(bad));
    assert.equal(r.ok, false);
  });
  it("JSON 이 아니면 실패", () => {
    assert.equal(parseExtractResponse("죄송합니다").ok, false);
    assert.equal(parseExtractResponse("{ 깨진").ok, false);
  });
});

describe("자정 넘김 올빼미 미션", () => {
  it("20:00~익일 05:59 및 12월 2주차 조건이 검증·렌더·집계·AI 추출을 통과한다", () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.lunch.enabled = false;
    c.postlunch.groups = [{days:[1,2,3,4,5],from:"13:00",to:"16:55",count:9,pay:4000},{days:[0,6],from:"14:00",to:"16:55",count:9,pay:6000}];
    c.dinner = {enabled:true,basis:"daily",groups:[{days:[0,5,6],from:"16:55",to:"19:59",count:8,pay:3000}],note:""};
    c.owl = {enabled:true,basis:"daily",groups:[{days:[1,2,3,4],from:"20:00",to:"05:59",count:10,pay:6000},{days:[0,5,6],from:"20:00",to:"05:59",count:12,pay:8000}],note:""};
    c.weekly.tiers = [{count:175,total:25000},{count:200,total:30000},{count:250,total:55000},{count:300,total:65000},{count:350,total:115000},{count:400,total:150000}];
    const v=validateMissionConfig(c);
    assert.ok(v.ok);
    assert.equal(missionMax(v.config.owl),48000);
    assert.equal(totalMax(v.config),239000);
    assert.match(missionKnowledgeKo(v.config),/20:00~익일 05:59/);
    assert.match(missionSummaryEn(v.config),/20:00-05:59 \(next day\)/);
    const rows=boardRows(v.config).filter(r=>r.name==="야간 올빼미");
    assert.equal(rows.length,2);
    assert.equal(rows[0].from,20);
    assert.equal(rows[0].to,24+5+59/60);
    assert.match(applyMissionConfig(coupang,v.config),/20:00~익일 05:59/);
    assert.ok(parseExtractResponse(JSON.stringify({config:c,period:{start:"2026-12-09",end:"2026-12-15"}})).ok);
  });
  it("같은 시작·종료 시각과 다른 시간대의 역전은 막는다", () => {
    const c=clone(DEFAULT_MISSION_CONFIG);
    c.owl.groups[0].to=c.owl.groups[0].from;
    assert.equal(validateMissionConfig(c).ok,false);
    c.owl.groups[0].to="05:59";
    c.postlunch.groups[0].to="05:59";
    assert.equal(validateMissionConfig(c).ok,false);
  });
});

describe("행별 데일리·기간합산 혼용", () => {
  const mixed = () => {
    const c = clone(DEFAULT_MISSION_CONFIG);
    c.lunch.enabled = false;
    c.dinner.enabled = false;
    c.postlunch.groups = [
      { days: [1,2,3,4,5], from: "13:00", to: "16:55", count: 9, pay: 4000, basis: "daily" },
      { days: [0,6], from: "14:00", to: "16:55", count: 9, pay: 6000, basis: "daily" },
    ];
    c.owl = { enabled: true, basis: "daily", note: "", groups: [
      { days: [3,4], from: "20:00", to: "05:59", count: 20, pay: 12000, basis: "sum" },
      { days: [1,2], from: "20:00", to: "05:59", count: 20, pay: 12000, basis: "sum" },
      { days: [5,6,0], from: "20:00", to: "05:59", count: 12, pay: 8000, basis: "daily" },
    ] };
    c.weekly = { enabled:false, tiers:[] };
    return c;
  };
  it("12월 3주차 설정: 올빼미 48,000원, 포스트런치 32,000원, 총 80,000원", () => {
    const v = validateMissionConfig(mixed());
    assert.ok(v.ok);
    const c = v.config;
    assert.equal(missionMax(c.owl), 48000);
    assert.equal(missionMax(c.postlunch), 32000);
    assert.equal(totalMax(c), 80000);
    const rows = boardRows(c).filter(r => r.name === "야간 올빼미");
    assert.deepEqual(rows.map(r=>r.pay), ["합산 20건 12,000", "합산 20건 12,000", "각각 12건 8,000"]);
    assert.ok(rows.every(r => r.to > 24 && r.tm.includes("익일")));
    const html = applyMissionConfig(coupang,c);
    assert.match(html,/수 · 목 합산 · <b>20건/);
    assert.match(html,/월 · 화 합산 · <b>20건/);
    assert.match(html,/금 · 토 · 일 <small[^>]*>20:00~익일 05:59<\/small><\/div>\s*<div class="row"><span class="cond">각각 <b>12건/);
    assert.match(html,/행별 데일리 · 기간합산 지급/);
    assert.match(html,/<section id="weekly" data-mc-weekly hidden>/);
    assert.ok(!html.includes("주간 누적 150 → 350건"));
    assert.match(applyMissionConfig(home,c), /href="\/coupang-plus#weekly" data-mc-weekly hidden/);
    assert.match(applyMissionConfig(html, DEFAULT_MISSION_CONFIG), /<section id="weekly" data-mc-weekly>/);
    const ko = missionKnowledgeKo(c);
    assert.match(ko,/수·목 합산 20건 12,000원/);
    assert.match(ko,/금·토·일 20:00~익일 05:59 각각 12건 8,000원/);
    assert.match(ko,/주간 누적 미션 미운영/);
    assert.match(missionSummaryEn(c),/KRW 12,000 \(combined once per group\)/);
    assert.match(missionSummaryEn(c),/KRW 8,000 \(per day\)/);
    assert.ok(!missionSummaryEn(c).includes("Weekly cumulative mission"));
    assert.ok(parseExtractResponse(JSON.stringify({config:mixed(),period:{start:"2026-12-16",end:"2026-12-22"}})).ok);
  });
  it("모든 구간 미션에서 행별 방식과 이전 형식 상속이 동작한다", () => {
    for (const k of ["lunch","postlunch","dinner","owl"] as const) {
      const c = clone(DEFAULT_MISSION_CONFIG);
      c[k] = { enabled:true, basis:"sum", note:"", groups: [
        {days:[1,2],from:"13:00",to:"15:00",count:5,pay:4000},
        {days:[3,4,5],from:"13:00",to:"15:00",count:5,pay:6000,basis:"daily"},
      ]};
      const v = validateMissionConfig(c);
      assert.ok(v.ok);
      assert.equal(missionMax(v.config[k]),22000);
      assert.deepEqual(v.config[k].groups.map(g=>g.basis),["sum","daily"]);
      const roundTrip = validateMissionConfig(JSON.parse(JSON.stringify(v.config)));
      assert.ok(roundTrip.ok);
      assert.equal(missionMax(roundTrip.config[k]),22000);
    }
  });
  it("기존 미션 최대 금액을 보존하며 잘못된 행별 지급 방식은 거절한다", () => {
    const old=validateMissionConfig(DEFAULT_MISSION_CONFIG);
    assert.ok(old.ok);
    assert.equal(totalMax(old.config),282000);
    assert.equal(old.config.owl.groups[0].basis,"sum");
    const bad = mixed() as any;
    bad.owl.groups[0].basis = "invalid";
    assert.equal(validateMissionConfig(bad).ok,false);
  });
  it("주간 누적 끄기는 기존 단계 보존·합계 제외, 켜면 기존 단계 검증", () => {
    const c=clone(DEFAULT_MISSION_CONFIG);
    c.weekly.enabled=false;
    const v=validateMissionConfig(c);
    assert.ok(v.ok);
    assert.equal(v.config.weekly.tiers.length,6);
    assert.equal(totalMax(v.config),162000);
    c.weekly.enabled=true;
    c.weekly.tiers=[];
    assert.equal(validateMissionConfig(c).ok,false);
  });
});
