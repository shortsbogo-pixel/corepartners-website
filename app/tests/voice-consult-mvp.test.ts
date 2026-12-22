import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildChatSystemBlocks,
  dispatchGeminiChatWithFallback,
  parseGeminiSseLine,
} from "../src/lib/chatbot.server";
import { applySecurityHeaders } from "../src/lib/security-headers.server";
import {
  DEFAULT_GEMINI_LIVE_MODEL,
  getAnonymousVoiceMetrics,
  handleVoiceConsultGet,
  handleVoiceConsultPost,
  resetVoiceTrialStoreForTests,
  VOICE_MAX_DURATION_MS,
  type VoiceEnv,
} from "../src/lib/voice-consult.server";
import {
  buildGeminiRentSystemInstruction,
  MOCK_RENT_KNOWLEDGE_DOCS,
  normalizeVoiceTranscriptNumbersKo,
  selectApprovedRentDocs,
} from "../src/lib/voice-knowledge";
import {
  evaluateVoiceSchedule,
  PRODUCTION_VOICE_SCHEDULE,
  TRIAL_VOICE_SCHEDULE,
} from "../src/lib/voice-schedule";

const APP_DIR = path.resolve(import.meta.dir, "..");
const SITE_DIR = path.join(APP_DIR, "src", "site");

function makeTrialEnv(overrides: Partial<VoiceEnv> = {}): VoiceEnv {
  return {
    HF_ENV: "local-trial",
    VOICE_CONSULT_ENABLED: "1",
    VOICE_PROVIDER_MODE: "mock",
    VOICE_LIVE_EGRESS_APPROVED: "0",
    VOICE_GEMINI_MODEL: "models/gemini-live-1",
    VOICE_GEMINI_API_VERSION: "v1alpha",
    VOICE_LOCAL_TRIAL_OPEN: "1",
    VOICE_ALLOW_TEST_CLOCK: "1",
    VOICE_TRIAL_MAX_SESSIONS: "30",
    ...overrides,
  };
}

describe("코아파트너스 한국어 AI 음성상담 MVP — 안전선 · 근무시간 · 다중 턴 · 예외 복귀 검증", () => {
  beforeEach(() => {
    resetVoiceTrialStoreForTests();
  });

  test("1. 기본 기능 스위치 OFF 검증 — 미설정 또는 0일 때 상태 조회는 비활성화되고 모든 세션·토큰 요청은 403 차단된다", async () => {
    const defaultOffEnv: VoiceEnv = {};
    const getRes = await handleVoiceConsultGet(
      new Request("http://127.0.0.1:4395/api/voice-consult"),
      defaultOffEnv,
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { featureEnabled: boolean; voiceOpen: boolean };
    expect(getJson.featureEnabled).toBe(false);
    expect(getJson.voiceOpen).toBe(false);

    const postRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      { VOICE_CONSULT_ENABLED: "0", VOICE_LOCAL_TRIAL_OPEN: "1" },
    );
    expect(postRes.status).toBe(403);
    const postJson = (await postRes.json()) as { ok: boolean; code: string };
    expect(postJson.ok).toBe(false);
    expect(postJson.code).toBe("feature_disabled");
  });

  test("2. Asia/Seoul 기준 근무시간·출근 직전·퇴근 직후·공휴일·임시 변경·지점별 스케줄에서 상태(GET)와 서버 차단(POST)이 100% 일치한다", async () => {
    const env = makeTrialEnv();

    const cases: Array<{
      label: string;
      isoKst: string;
      branch?: string;
      expectedOpen: boolean;
      expectedState: string;
    }> = [
      {
        label: "평일 근무시간 중 (월 14:00)",
        isoKst: "2026-12-21T14:00:00+09:00",
        branch: "hq",
        expectedOpen: false,
        expectedState: "working_hours",
      },
      {
        label: "출근 직전 (월 10:29)",
        isoKst: "2026-12-21T10:29:00+09:00",
        branch: "hq",
        expectedOpen: true,
        expectedState: "before_work",
      },
      {
        label: "출근 정각 (월 10:30)",
        isoKst: "2026-12-21T10:30:00+09:00",
        branch: "hq",
        expectedOpen: false,
        expectedState: "working_hours",
      },
      {
        label: "퇴근 직전 (월 17:59)",
        isoKst: "2026-12-21T17:59:00+09:00",
        branch: "hq",
        expectedOpen: false,
        expectedState: "working_hours",
      },
      {
        label: "퇴근 직후 (월 18:00)",
        isoKst: "2026-12-21T18:00:00+09:00",
        branch: "hq",
        expectedOpen: true,
        expectedState: "after_work",
      },
      {
        label: "설정된 공휴일 (성탄절 13:00)",
        isoKst: "2026-12-25T13:00:00+09:00",
        branch: "hq",
        expectedOpen: true,
        expectedState: "public_holiday",
      },
      {
        label: "임시 휴무일 (12/23 13:00)",
        isoKst: "2026-12-23T13:00:00+09:00",
        branch: "jayang",
        expectedOpen: true,
        expectedState: "temporary_closed",
      },
      {
        label: "임시 단축근무 종료 직전 (12/24 14:59)",
        isoKst: "2026-12-24T14:59:00+09:00",
        branch: "hq",
        expectedOpen: false,
        expectedState: "working_hours_override",
      },
      {
        label: "임시 단축근무 종료 직후 (12/24 15:00)",
        isoKst: "2026-12-24T15:00:00+09:00",
        branch: "hq",
        expectedOpen: true,
        expectedState: "after_work",
      },
      {
        label: "지점별 차등 — 자양센터 토요일 14:00 근무 중",
        isoKst: "2026-12-26T14:00:00+09:00",
        branch: "jayang",
        expectedOpen: false,
        expectedState: "working_hours",
      },
      {
        label: "지점별 차등 — 대표상담 토요일 14:00 정기 휴무",
        isoKst: "2026-12-26T14:00:00+09:00",
        branch: "hq",
        expectedOpen: true,
        expectedState: "weekend_closed",
      },
    ];

    for (const c of cases) {
      const getUrl = `http://127.0.0.1:4395/api/voice-consult?branch=${c.branch ?? "hq"}&testNow=${encodeURIComponent(c.isoKst)}`;
      const getRes = await handleVoiceConsultGet(new Request(getUrl), env);
      const getBody = (await getRes.json()) as {
        schedule: { voiceOpen: boolean; windowState: string; scheduleSource: string };
      };
      expect(getBody.schedule.voiceOpen).toBe(c.expectedOpen);
      expect(getBody.schedule.windowState).toBe(c.expectedState);
      expect(getBody.schedule.scheduleSource).toBe("trial_schedule_only");

      const postRes = await handleVoiceConsultPost(
        new Request("http://127.0.0.1:4395/api/voice-consult", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-voice-test-now": c.isoKst,
          },
          body: JSON.stringify({ action: "start", branch: c.branch ?? "hq" }),
        }),
        env,
      );
      expect(postRes.status).toBe(c.expectedOpen ? 200 : 403);
    }

    // 운영 환경(HF_ENV="production")에서는 테스트 시계 헤더가 무시되는지 확인
    const prodRealDuringWork = Date.parse("2026-12-21T14:00:00+09:00");
    const prodAttempt = await handleVoiceConsultPost(
      new Request("https://corepartners.kr/api/voice-consult", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-voice-test-now": "2026-12-21T22:00:00+09:00",
          "x-voice-trial-key": "prod-secret-token",
        },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      makeTrialEnv({
        HF_ENV: "production",
        VOICE_TRIAL_TOKEN: "prod-secret-token",
        VOICE_ALLOW_TEST_CLOCK: "1",
      }),
      fetch,
      prodRealDuringWork,
    );
    expect(prodAttempt.status).toBe(403);

    // 정비 패스트트랙 시간표가 음성상담 정책에 섞이지 않았는지 확인
    expect(JSON.stringify(TRIAL_VOICE_SCHEDULE)).not.toContain("패스트트랙");
    expect(evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-21T03:00:00Z") }).kst.timeStr).toBe("12:00");
  });

  test("3. 한국어 렌트 문의 4턴 연속 대화 — 지역·기간·기종 맥락을 기억하고 가격·재고·예약 추정을 거부하며 복사용 요약과 카카오톡 연결을 제공한다", async () => {
    const env = makeTrialEnv();
    const afterWorkIso = "2026-12-21T19:30:00+09:00";

    const startRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as {
      ok: boolean;
      sessionId: string;
      greetingKo: string;
      aiDisclosureKo: string;
    };
    expect(startBody.ok).toBe(true);
    expect(startBody.greetingKo).toContain("AI");
    expect(startBody.greetingKo).toContain("궁금하신점을 말씀해주세요!");
    expect(startBody.greetingKo).not.toContain("어느 지역에서");
    expect(startBody.aiDisclosureKo).toContain("AI 응대 고지");

    const askTurn = async (utterance: string) => {
      const r = await handleVoiceConsultPost(
        new Request("http://127.0.0.1:4395/api/voice-consult", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
          body: JSON.stringify({
            action: "turn",
            branch: "hq",
            sessionId: startBody.sessionId,
            utterance,
          }),
        }),
        env,
      );
      expect(r.status).toBe(200);
      return (await r.json()) as {
        ok: boolean;
        replyKo: string;
        summaryText: string;
        handoffRecommended: boolean;
        contactAttemptBlocked: boolean;
        turnCount: number;
        rememberedContext: { region: string | null; durationType: string | null; modelPref: string | null };
        kakaoUrl: string;
      };
    };

    // 1턴: 렌트 희망 발화 -> 지역 & 단기/장기 되묻기
    const t1 = await askTurn("배달용 오토바이 빌리고 싶어요");
    expect(t1.turnCount).toBe(1);
    expect(t1.replyKo).toContain("어느 지역");
    expect(t1.replyKo).toContain("단기");
    expect(t1.replyKo).toContain("장기");

    // 2턴: 지역 + 장기 답변 -> 두 슬롯 기억 & 승인된 자양센터·기종 안내 후 기종 질문
    const t2 = await askTurn("대전 동구 자양동에서 탈 거고 장기로 알아보고 있어요");
    expect(t2.turnCount).toBe(2);
    expect(t2.rememberedContext.region).toBe("대전 동구 자양동");
    expect(t2.rememberedContext.durationType).toBe("장기(렌트·리스)");
    expect(t2.replyKo).toContain("코아바이크 자양센터");
    expect(t2.replyKo).toContain("선호하시는 기종");

    // 3턴: 기종 답변 -> 앞선 지역·기간을 다시 묻지 않고 3개 맥락 통합 정리
    const t3 = await askTurn("혼다 PCX 내연기관으로 생각 중이에요");
    expect(t3.turnCount).toBe(3);
    expect(t3.rememberedContext).toEqual({
      region: "대전 동구 자양동",
      durationType: "장기(렌트·리스)",
      modelPref: "내연기관(혼다 PCX)",
    });
    expect(t3.handoffRecommended).toBe(true);
    expect(t3.replyKo).toContain("대전 동구 자양동");
    expect(t3.replyKo).toContain("장기(렌트·리스)");
    expect(t3.replyKo).toContain("내연기관(혼다 PCX)");
    expect(t3.replyKo).toContain("카카오톡");

    // 4턴: 가격·실시간 재고·당일 예약 확정 요구 -> 맥락 유지 + 추정 거부 + 만료/초안 수치 미노출
    const t4 = await askTurn("그럼 한 달 정확한 가격이 얼마고 지금 재고 몇 대 남았어요? 바로 예약 확정해 주세요");
    expect(t4.turnCount).toBe(4);
    expect(t4.rememberedContext.region).toBe("대전 동구 자양동");
    expect(t4.rememberedContext.durationType).toBe("장기(렌트·리스)");
    expect(t4.rememberedContext.modelPref).toBe("내연기관(혼다 PCX)");
    expect(t4.replyKo).toContain("확인된 안내가 없어");
    expect(t4.replyKo).not.toContain("9,999원"); // 만료 문서 수치 노출 금지
    expect(t4.replyKo).not.toContain("15대");    // 미승인 초안 문서 수치 노출 금지
    expect(t4.summaryText).toContain("대전 동구 자양동");
    expect(t4.summaryText).toContain("코아바이크 자양센터");
    expect(t4.summaryText).toContain("장기(렌트·리스)");
    expect(t4.summaryText).toContain("내연기관(혼다 PCX)");
    expect(t4.summaryText).toContain("예약·계약이 확정되지 않습니다");
    expect(t4.kakaoUrl).toBe("https://pf.kakao.com/_lKDxnX/chat");
  });

  test("4. 개인 연락처 수집 금지, 범위 밖 주제(정비·사고·미션·가맹) 안내, 만료·미승인 자료 차단이 모두 정상 작동한다", async () => {
    const env = makeTrialEnv();
    const holidayIso = "2026-12-25T11:00:00+09:00";

    // 승인 문서 필터링 단위 검증 (만료·초안 문서 자동 제외: 총 13건 중 승인·유효 11건 — 공개 요금표 2건·보험사 번호 1건 포함)
    expect(MOCK_RENT_KNOWLEDGE_DOCS.length).toBe(13);
    const filteredAll = selectApprovedRentDocs({ kstDate: "2026-12-25", branch: "all" });
    expect(filteredAll.length).toBe(11);
    expect(filteredAll.some((d) => d.id === "RENT-PRICE-EV-20260701")).toBe(true);
    expect(filteredAll.some((d) => d.id === "INS-CONTACTS-20261222")).toBe(true);
    expect(filteredAll.some((d) => d.id === "TRIAL-RENT-PRICE-EXPIRED")).toBe(false);
    expect(filteredAll.some((d) => d.id === "TRIAL-RENT-STOCK-DRAFT")).toBe(false);

    // 개인 연락처 발화 시 미저장 & 경고 확인 + 범위 밖 주제 확인
    const startRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": holidayIso },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    const { sessionId } = (await startRes.json()) as { sessionId: string };

    const piiTurn = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": holidayIso },
        body: JSON.stringify({
          action: "turn",
          sessionId,
          utterance: "제 이름은 김민수이고 전화번호는 010-1234-5678이에요. 대전 서구 단기 렌트요.",
        }),
      }),
      env,
    );
    const piiBody = (await piiTurn.json()) as {
      replyKo: string;
      summaryText: string;
      contactAttemptBlocked: boolean;
    };
    expect(piiBody.contactAttemptBlocked).toBe(true);
    expect(piiBody.replyKo).toContain("개인 연락처를 수집·저장하지 않습니다");
    expect(piiBody.summaryText).not.toContain("김민수");
    expect(piiBody.summaryText).not.toContain("010-1234-5678");
    expect(piiBody.summaryText).toContain("대전 서구");

    const accidentTurn = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": holidayIso },
        body: JSON.stringify({
          action: "turn",
          sessionId,
          utterance: "사고 났는데 과실 비율이랑 보험 보상은 어떻게 되나요?",
        }),
      }),
      env,
    );
    const accidentBody = (await accidentTurn.json()) as { replyKo: string; handoffRecommended: boolean };
    expect(accidentBody.handoffRecommended).toBe(true);
    expect(accidentBody.replyKo).toContain("담당자가 직접 판단");

    // 만료(all_expired) 및 미승인(all_unapproved) 자료 시나리오 검증
    for (const fixture of ["all_expired", "all_unapproved"] as const) {
      const expStart = await handleVoiceConsultPost(
        new Request("http://127.0.0.1:4395/api/voice-consult", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-voice-test-now": holidayIso },
          body: JSON.stringify({ action: "start", branch: "hq", docFixture: fixture }),
        }),
        env,
      );
      const expStartJson = (await expStart.json()) as {
        sessionId: string;
        hasApprovedDocs: boolean;
        handoffRecommended: boolean;
        greetingKo: string;
      };
      expect(expStartJson.hasApprovedDocs).toBe(false);
      expect(expStartJson.handoffRecommended).toBe(true);
      expect(expStartJson.greetingKo).toContain("확인된 안내가 없습니다");

      const expTurn = await handleVoiceConsultPost(
        new Request("http://127.0.0.1:4395/api/voice-consult", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-voice-test-now": holidayIso },
          body: JSON.stringify({
            action: "turn",
            sessionId: expStartJson.sessionId,
            utterance: "배달용 오토바이 빌리고 싶어요",
          }),
        }),
        env,
      );
      const expTurnJson = (await expTurn.json()) as { replyKo: string; hasApprovedDocs: boolean };
      expect(expTurnJson.hasApprovedDocs).toBe(false);
      expect(expTurnJson.replyKo).toContain("확인된 안내가 없습니다");
    }
  });

  test("5. 인증 실패(401), 3분 시간 제한(408), 시험 건수 한도(429·청구상한 아님 명시), 원음·대화 무저장 익명 지표, Gemini Live 1 단기 제한 토큰을 검증한다", async () => {
    const offHoursMs = Date.parse("2026-12-21T20:00:00+09:00");
    const env = makeTrialEnv({ VOICE_TRIAL_MAX_SESSIONS: "2" });

    // (A) 인증 실패 검증 — 잘못된 키 및 비루프백 무인증 차단
    const badKeyRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-voice-test-now": "2026-12-21T20:00:00+09:00",
          "x-voice-trial-key": "__invalid__",
        },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    expect(badKeyRes.status).toBe(401);

    const remoteUnauthRes = await handleVoiceConsultPost(
      new Request("https://preview.example.com/api/voice-consult", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-voice-test-now": "2026-12-21T20:00:00+09:00",
        },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    expect(remoteUnauthRes.status).toBe(401);

    // (B) 1번째 세션 시작 후 3분(180,000ms) 경과 시 408 종료 검증
    const s1Res = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      makeTrialEnv({ VOICE_ALLOW_TEST_CLOCK: "0", VOICE_TRIAL_MAX_SESSIONS: "2" }),
      fetch,
      offHoursMs,
    );
    expect(s1Res.status).toBe(200);
    const s1Body = (await s1Res.json()) as { sessionId: string; maxDurationSec: number };
    expect(s1Body.maxDurationSec).toBe(180);

    const expiredTurnRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "turn",
          sessionId: s1Body.sessionId,
          utterance: "3분 지난 뒤 질문",
        }),
      }),
      makeTrialEnv({ VOICE_ALLOW_TEST_CLOCK: "0", VOICE_TRIAL_MAX_SESSIONS: "2" }),
      fetch,
      offHoursMs + VOICE_MAX_DURATION_MS + 1,
    );
    expect(expiredTurnRes.status).toBe(408);

    // (C) 2번째 세션 시작 및 Gemini Live 1 (v1alpha/auth_tokens) 단기 토큰 모의 검증
    const liveApprovedEnv = makeTrialEnv({
      VOICE_ALLOW_TEST_CLOCK: "0",
      VOICE_TRIAL_MAX_SESSIONS: "2",
      VOICE_PROVIDER_MODE: "gemini-live",
      VOICE_LIVE_EGRESS_APPROVED: "1",
      GEMINI_API_KEY: "SYNTHETIC_SERVER_ONLY_LONG_KEY_NEVER_LEAK",
    });

    const s2Res = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      liveApprovedEnv,
      fetch,
      offHoursMs,
    );
    expect(s2Res.status).toBe(200);
    const s2Body = (await s2Res.json()) as { sessionId: string; configuredModel: string };
    expect(s2Body.configuredModel).toBe(DEFAULT_GEMINI_LIVE_MODEL);

    let capturedAuthUrl = "";
    let capturedAuthBody = "";
    let capturedApiKeyHeader = "";
    const tokenRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "token",
          sessionId: s2Body.sessionId,
          modelName: "models/gemini-4-live",
          voiceName: "Zephyr",
        }),
      }),
      liveApprovedEnv,
      (async (url: RequestInfo | URL, init?: RequestInit) => {
        capturedAuthUrl = String(url);
        capturedAuthBody = String(init?.body ?? "");
        const h = new Headers(init?.headers);
        capturedApiKeyHeader = h.get("x-goog-api-key") ?? "";
        return Response.json({ name: "auth_tokens/ephemeral-test-token-001" }, { status: 200 });
      }) as typeof fetch,
      offHoursMs,
    );
    expect(tokenRes.status).toBe(200);
    const tokenJsonText = await tokenRes.text();
    expect(capturedAuthUrl).toBe("https://generativelanguage.googleapis.com/v1alpha/auth_tokens");
    expect(capturedApiKeyHeader).toBe("SYNTHETIC_SERVER_ONLY_LONG_KEY_NEVER_LEAK");
    expect(capturedAuthBody).toContain('"uses":1');
    expect(capturedAuthBody).toContain('"bidiGenerateContentSetup"');
    expect(capturedAuthBody).toContain('"model":"models/gemini-4-live"');
    expect(capturedAuthBody).toContain('"languageCode":"ko-KR"');
    expect(capturedAuthBody).toContain('"voiceName":"Zephyr"');
    expect(tokenJsonText).toContain("auth_tokens/ephemeral-test-token-001");
    expect(tokenJsonText).toContain('"model":"models/gemini-4-live"');
    expect(tokenJsonText).toContain('"voiceName":"Zephyr"');
    expect(tokenJsonText).toContain("BidiGenerateContentConstrained");
    // 장기 서버 API 키는 클라이언트 응답에 절대 노출되지 않는다
    expect(tokenJsonText).not.toContain("SYNTHETIC_SERVER_ONLY_LONG_KEY_NEVER_LEAK");

    // 승인 스위치 미허용(VOICE_LIVE_EGRESS_APPROVED="0") 시 외부 토큰 발급 차단 확인
    const unapprovedTokenRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "token", sessionId: s2Body.sessionId }),
      }),
      makeTrialEnv({
        VOICE_ALLOW_TEST_CLOCK: "0",
        VOICE_PROVIDER_MODE: "gemini-live",
        VOICE_LIVE_EGRESS_APPROVED: "0",
        GEMINI_API_KEY: "SYNTHETIC_SERVER_ONLY_LONG_KEY_NEVER_LEAK",
      }),
      fetch,
      offHoursMs,
    );
    expect(unapprovedTokenRes.status).toBe(403);

    // (D) 시험 건수 한도(2건) 초과 시 3번째 세션 429 차단 & 청구 상한 아님 명시 확인
    const s3Res = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      liveApprovedEnv,
      fetch,
      offHoursMs,
    );
    expect(s3Res.status).toBe(429);

    const statusRes = await handleVoiceConsultGet(
      new Request("http://127.0.0.1:4395/api/voice-consult"),
      liveApprovedEnv,
      offHoursMs,
    );
    const statusJson = (await statusRes.json()) as { trialQuota: { isHardBillingCap: boolean } };
    expect(statusJson.trialQuota.isHardBillingCap).toBe(false);

    // (E) 종료 기록 후 익명 통계에 원음·대화 전문이 단 한 글자도 남지 않는지 확인
    await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "end",
          sessionId: s2Body.sessionId,
          durationMs: 42_500,
          outcome: "kakao_handoff",
        }),
      }),
      liveApprovedEnv,
      fetch,
      offHoursMs + 42_500,
    );
    const metrics = getAnonymousVoiceMetrics();
    expect(metrics.startedCount).toBe(2);
    expect(metrics.kakaoHandoffCount).toBe(1);
    expect(metrics.quotaRejectedCount).toBe(1);
    expect(metrics.totalDurationMs).toBe(42_500);
    expect(Object.keys(metrics).sort()).toEqual([
      "completedCount",
      "fallbackCount",
      "kakaoHandoffCount",
      "note",
      "quotaRejectedCount",
      "startedCount",
      "timeLimitEndedCount",
      "totalDurationMs",
    ]);

    const sysPromptEmpty = buildGeminiRentSystemInstruction([], "2026-12-25");
    expect(sysPromptEmpty).toContain("확인된 안내가 없습니다");
  });

  test("6. 프론트엔드 위젯 5개 페이지·음성 스크립트·CSP 헤더가 기존 전화·카카오톡·챗봇을 훼손하지 않고 클릭 후 마이크 원칙을 지킨다", () => {
    const pagesWithWidget = ["home.html", "about.html", "center.html", "coupang.html", "rent.html"];
    for (const file of pagesWithWidget) {
      const html = fs.readFileSync(path.join(SITE_DIR, file), "utf8");
      expect(html).toContain('id="cwFab"');
      expect(html).toContain('id="cwPanel"');
      expect(html).toContain('fetch(\'/api/chat\'');
      expect(html).toContain('href="tel:0426720901"');
      expect(html).toContain("https://pf.kakao.com/_lKDxnX/chat");
      expect(html).toContain('/assets/site-widget.css?v=20261222v3');
      expect(html).toContain('<script src="/assets/voice-consult.js?v=20261222v3" defer></script>');
    }

    const voiceJs = fs.readFileSync(path.join(APP_DIR, "public", "assets", "voice-consult.js"), "utf8");
    const widgetCss = fs.readFileSync(path.join(APP_DIR, "public", "assets", "site-widget.css"), "utf8");
    expect(voiceJs).toContain("말로 물어보기");
    expect(voiceJs).toContain("AI 음성 응대 안내");
    expect(voiceJs).toContain("상담 요약 복사");
    expect(voiceJs).toContain("음성 중지");
    expect(voiceJs).toContain("cwVoiceSettingsDrawer");
    expect(voiceJs).toContain("cwVoiceSettingsToggle");
    expect(voiceJs).toContain("normalizeVoiceBotTranscriptKo");
    expect(voiceJs).toContain("궁금하신점을 말씀해주세요!");
    expect(voiceJs).not.toContain("어느 지역에서 단기와 장기 중 어떤 렌트를 찾으시는지");
    expect(widgetCss).toContain("width:min(94vw,440px)");
    expect(widgetCss).toContain("height:min(84vh,680px)");
    // getUserMedia는 오직 startVoiceConsultation 클릭 핸들러 내부에 1회만 존재해야 함
    expect((voiceJs.match(/\.getUserMedia\s*\(/g) ?? []).length).toBe(1);

    const defaultRes = applySecurityHeaders(new Response("ok"));
    expect(defaultRes.headers.get("Content-Security-Policy") ?? "").toContain("wss://generativelanguage.googleapis.com");
    expect(defaultRes.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");

    const voiceRes = applySecurityHeaders(new Response("ok"), { VOICE_CONSULT_ENABLED: "1" });
    expect(voiceRes.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(self), geolocation=()");
  });

  test("7. 근무시간 외 후속 조치 안내 — 다음 영업 시작 시각 계산, 긴급 상황(사고·고장) 119·보험사 우선 안내, 익일 상담 및 요약 후속 조치를 검증한다", async () => {
    // (A) 다음 영업 시작 시각(nextOpenLabelKo) 정확도 검증
    const beforeWork = evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-21T09:00:00+09:00"), branch: "hq" });
    expect(beforeWork.nextOpenLabelKo).toBe("오늘(월) 10:30");

    const afterWorkMon = evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-21T19:30:00+09:00"), branch: "hq" });
    expect(afterWorkMon.nextOpenLabelKo).toBe("내일(화) 10:30");

    // 12/23은 시험용 전 지점 임시 휴무이므로 12/22 퇴근 후에는 12/24(목)으로 건너뛰어야 함
    const beforeTempClosed = evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-22T19:00:00+09:00"), branch: "hq" });
    expect(beforeTempClosed.nextOpenLabelKo).toBe("다음 영업일(12/24 목) 10:30");

    // 성탄절(12/25 금) 기준: hq는 토·일 휴무라 12/28(월) 10:30, 자양센터는 토요일 근무라 내일(토) 10:00
    const xmasHq = evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-25T13:00:00+09:00"), branch: "hq" });
    expect(xmasHq.nextOpenLabelKo).toBe("다음 영업일(12/28 월) 10:30");
    const xmasJayang = evaluateVoiceSchedule({ nowMs: Date.parse("2026-12-25T13:00:00+09:00"), branch: "jayang" });
    expect(xmasJayang.nextOpenLabelKo).toBe("내일(토) 10:00");

    // (B) 긴급 사고·고장 발화 시 119·112·보험사 긴급출동 + 익일 대표전화 최우선 연계 안내 확인
    const env = makeTrialEnv();
    const afterWorkIso = "2026-12-21T19:30:00+09:00";
    const startRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    const startBody = (await startRes.json()) as {
      sessionId: string;
      nextOpenLabelKo: string;
      greetingKo: string;
    };
    expect(startBody.nextOpenLabelKo).toBe("내일(화) 10:30");
    expect(startBody.greetingKo).toContain("내일(화) 10:30");
    expect(startBody.greetingKo).toContain("궁금하신점을 말씀해주세요!");
    expect(startBody.greetingKo).not.toContain("어느 지역에서");

    const urgentRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({
          action: "turn",
          sessionId: startBody.sessionId,
          utterance: "지금 운행 중에 사고 났고 오토바이 시동이 안 걸려요 너무 급해요",
        }),
      }),
      env,
    );
    const urgentBody = (await urgentRes.json()) as { replyKo: string; summaryText: string; handoffRecommended: boolean };
    expect(urgentBody.handoffRecommended).toBe(true);
    expect(urgentBody.replyKo).toContain("119·112");
    expect(urgentBody.replyKo).toContain("보험사 긴급출동");
    expect(urgentBody.replyKo).toContain("내일(화) 10:30");
    expect(urgentBody.replyKo).toContain("042-672-0901");
    expect(urgentBody.summaryText).toContain("다음 담당자 상담 시작: 내일(화) 10:30");
    expect(urgentBody.summaryText).toContain("권장 후속 조치");

    // (C) Gemini Live 시스템 지침에 근무시간 외 익일·긴급 후속 조치 규칙이 반영되는지 확인
    const approved = selectApprovedRentDocs({ kstDate: "2026-12-21", branch: "all" });
    const sysPrompt = buildGeminiRentSystemInstruction(approved, "2026-12-21", {
      nextOpenLabelKo: "내일(화) 10:30",
      windowReasonKo: "퇴근 후 시간(18:00 이후) — AI 음성상담 이용 가능",
    });
    expect(sysPrompt).toContain("근무시간 외 필수 후속 조치 안내 규칙");
    expect(sysPrompt).toContain("내일(화) 10:30");
    expect(sysPrompt).toContain("119·112");
    expect(sysPrompt).toContain("보험사 긴급출동");
    expect(sysPrompt).toContain("상담 요약 복사");
  });

  test("8. AI 음성 즉시 답변 vs 상담원 통화 해결 업무 구분 및 쉬운 친절 안내(단기·장기, 고고로·PCX·NMAX, 준비물)를 검증한다", async () => {
    const env = makeTrialEnv();
    const afterWorkIso = "2026-12-21T19:30:00+09:00";

    // (A) GET 상태 응답에 AI 즉시 안내 vs 상담원 통화 해결 가이드 포함 확인
    const getRes = await handleVoiceConsultGet(
      new Request(`http://127.0.0.1:4395/api/voice-consult?testNow=${encodeURIComponent(afterWorkIso)}`),
      env,
    );
    const getJson = (await getRes.json()) as {
      serviceGuide: { aiAnswerableTopics: string[]; counselorRequiredTasks: string[] };
    };
    expect(getJson.serviceGuide.aiAnswerableTopics.length).toBeGreaterThanOrEqual(4);
    expect(getJson.serviceGuide.counselorRequiredTasks.length).toBeGreaterThanOrEqual(3);

    // (B) 상담원 통화 연결 요청 시 구분 안내 + 다음 통화 시각(042-672-0901) 확인
    const startRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    const { sessionId } = (await startRes.json()) as { sessionId: string };

    const ask = async (utterance: string) => {
      const r = await handleVoiceConsultPost(
        new Request("http://127.0.0.1:4395/api/voice-consult", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
          body: JSON.stringify({ action: "turn", sessionId, utterance }),
        }),
        env,
      );
      return (await r.json()) as { replyKo: string };
    };

    const scopeReply = await ask("상담원이랑 직접 통화해서 해결하는 일이랑 AI 안내가 어떻게 달라요?");
    expect(scopeReply.replyKo).toContain("내일(화) 10:30");
    expect(scopeReply.replyKo).toContain("042-672-0901");
    expect(scopeReply.replyKo).toContain("AI 음성에서는");
    expect(scopeReply.replyKo).toContain("담당 상담원 통화");

    const durReply = await ask("단기 렌트랑 장기 리스 차이가 뭐예요? 초보한테 뭐가 좋아요?");
    expect(durReply.replyKo).toContain("쉽게 비교해 드릴게요");
    expect(durReply.replyKo).toContain("단기 렌트");
    expect(durReply.replyKo).toContain("장기 렌트·리스");

    const modelReply = await ask("고고로 전기 오토바이랑 혼다 PCX, 야마하 NMAX 비교해 주세요");
    expect(modelReply.replyKo).toContain("고고로");
    expect(modelReply.replyKo).toContain("PCX");
    expect(modelReply.replyKo).toContain("NMAX");

    const prepReply = await ask("방문할 때 준비물이나 면허는 뭐 챙겨가면 돼요?");
    expect(prepReply.replyKo).toContain("운전면허증");

    const voiceJs = fs.readFileSync(path.join(APP_DIR, "public", "assets", "voice-consult.js"), "utf8");
    expect(voiceJs).toContain("cwVoiceGuideCard");
    expect(voiceJs).toContain("AI 음성으로 지금 바로 쉽게 답변해 드려요");
    expect(voiceJs).toContain("상담원 통화(042-672-0901)");
  });

  test("9. 24시간 상시 AI 질문답변 — 업무시간 외에도 Gemini 텍스트 챗봇(PII 마스킹·SSE)과 일반 공개 FAQ가 정상 답변한다", async () => {
    // (A) Gemini SSE 라인 파서 검증
    expect(
      parseGeminiSseLine(
        'data: {"candidates":[{"content":{"parts":[{"text":"수~화 수행분은 금요일 정산입니다."}],"role":"model"}}]}',
      ),
    ).toEqual({ textDelta: "수~화 수행분은 금요일 정산입니다." });
    expect(parseGeminiSseLine('data: {"candidates":[{"finishReason":"STOP"}]}')).toEqual({ stop: true });
    expect(parseGeminiSseLine("data: [DONE]")).toBeNull();

    // (B) dispatchGeminiChatWithFallback이 8대 민감 개인정보를 마스킹하고 24시간 질문답변 지침을 포함하는지 검증
    let capturedBody = "";
    const res = await dispatchGeminiChatWithFallback({
      apiKey: "SYNTHETIC_GEMINI_CHAT_KEY",
      models: ["gemini-2.5-flash"],
      system: buildChatSystemBlocks({
        missionKnowledge: "테스트 미션",
        promoMeta: null,
        pagePath: "/",
      }),
      messages: [
        { role: "user", content: "저는 김민수입니다. 010-1234-5678로 연락 주세요. 밤에도 정산일 물어볼 수 있나요?" },
      ],
      stream: false,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedBody = String(init?.body ?? "");
        return Response.json({
          candidates: [{ content: { parts: [{ text: "수~화 수행분은 금요일 정산입니다." }] } }],
        });
      }) as typeof fetch,
    });
    expect(res).not.toBeNull();
    if (res) clearTimeout(res.handshakeTimer);
    expect(capturedBody).not.toContain("김민수");
    expect(capturedBody).not.toContain("010-1234-5678");
    expect(capturedBody).toContain("24시간 상시 질문답변 원칙");

    // (C) 업무시간 외 음성 대화에서도 정산일·4대 플랫폼·영업시간 같은 일반 공개 FAQ가 정상 답변되는지 확인
    const env = makeTrialEnv();
    const afterWorkIso = "2026-12-21T19:30:00+09:00";
    const startRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      env,
    );
    const { sessionId } = (await startRes.json()) as { sessionId: string };
    const faqRes = await handleVoiceConsultPost(
      new Request("http://127.0.0.1:4395/api/voice-consult", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-voice-test-now": afterWorkIso },
        body: JSON.stringify({
          action: "turn",
          sessionId,
          utterance: "쿠팡이츠플러스 정산일이 언제고 배민플러스랑 센터 영업시간도 알려주세요",
        }),
      }),
      env,
    );
    const faqJson = (await faqRes.json()) as { replyKo: string };
    expect(faqJson.replyKo).toContain("금요일");
    expect(faqJson.replyKo).toContain("배민플러스");
    expect(faqJson.replyKo).toContain("10:00~18:00");
  });

  test("10. 정식 배포 준비 검수 — 119·112 음성 자막 숫자 정규화, 운영 시간표 분리, 공개 Same-Origin·IP 속도 제한, 지식 유효기간 연장을 검증한다", async () => {
    // (A) 119·112 음성 전사 숫자 정규화 및 한국어 부사 '일일이' 보존 검증
    expect(
      normalizeVoiceTranscriptNumbersKo("긴급 사고나 고장 시엔 일일구·일일이나 보험사로 먼저 안전을 확보해 주세요."),
    ).toBe("긴급 사고나 고장 시엔 119·112나 보험사로 먼저 안전을 확보해 주세요.");
    expect(
      normalizeVoiceTranscriptNumbersKo("혹시 긴급 사고나 고장 상황이라면 일일구, 일일이 또는 보험사로 먼저 연락해 주세요."),
    ).toBe("혹시 긴급 사고나 고장 상황이라면 119, 112 또는 보험사로 먼저 연락해 주세요.");
    expect(normalizeVoiceTranscriptNumbersKo("일일구나 일일이로 신고해 주세요.")).toBe("119나 112로 신고해 주세요.");
    expect(normalizeVoiceTranscriptNumbersKo("실시간 재고를 일일이 확인해 드리기 어렵습니다.")).toBe(
      "실시간 재고를 일일이 확인해 드리기 어렵습니다.",
    );

    // (B) 정식 운영 시간표(PRODUCTION_VOICE_SCHEDULE): 시험용 12/23 휴무 미적용 + 센터 토요일 10:00~18:00 일치
    const prodDec23Day = evaluateVoiceSchedule({
      nowMs: Date.parse("2026-12-23T14:00:00+09:00"),
      branch: "hq",
      policy: PRODUCTION_VOICE_SCHEDULE,
    });
    expect(prodDec23Day.scheduleSource).toBe("production_confirmed");
    expect(prodDec23Day.voiceOpen).toBe(false);
    expect(prodDec23Day.windowState).toBe("working_hours");
    expect(prodDec23Day.configuredHoursLabelKo).toBe("10:30~18:00");

    const prodSatOpen = evaluateVoiceSchedule({
      nowMs: Date.parse("2026-12-26T17:30:00+09:00"),
      branch: "jayang",
      policy: PRODUCTION_VOICE_SCHEDULE,
    });
    expect(prodSatOpen.voiceOpen).toBe(false);
    expect(prodSatOpen.configuredHoursLabelKo).toBe("10:00~18:00");

    const prodSatClosed = evaluateVoiceSchedule({
      nowMs: Date.parse("2026-12-26T18:01:00+09:00"),
      branch: "jayang",
      policy: PRODUCTION_VOICE_SCHEDULE,
    });
    expect(prodSatClosed.voiceOpen).toBe(true);
    expect(prodSatClosed.windowState).toBe("after_work");

    // (C) 승인 지식 문서 유효기간 연장 확인 (2028년에도 정상 조회, 만료/초안 문서는 계속 차단)
    const futureDocs = selectApprovedRentDocs({ kstDate: "2028-06-15", branch: "all" });
    expect(futureDocs.length).toBeGreaterThanOrEqual(8);
    expect(futureDocs.some((d) => d.id === "TRIAL-RENT-PRICE-EXPIRED")).toBe(false);
    expect(futureDocs.some((d) => d.id === "TRIAL-RENT-STOCK-DRAFT")).toBe(false);

    // (D) 운영 공개 개방 모드(VOICE_PUBLIC_OPEN="1"): 신뢰 프록시 Same-Origin 통과, 외부 Origin 차단, IP 속도 제한(429)
    const prodPublicEnv: VoiceEnv = {
      HF_ENV: "production",
      VOICE_CONSULT_ENABLED: "1",
      VOICE_PUBLIC_OPEN: "1",
      VOICE_SCHEDULE_MODE: "production",
      VOICE_PROVIDER_MODE: "mock",
      VOICE_LIVE_EGRESS_APPROVED: "0",
      VOICE_DAILY_MAX_SESSIONS: "120",
      ADMIN_ALLOWED_HOSTS: "corepartners.kr,www.corepartners.kr",
    };
    const offHoursProdMs = Date.parse("2026-12-21T20:00:00+09:00");

    const prodGet = await handleVoiceConsultGet(
      new Request("https://0076dc8f-corepartners.shortsbogo.workers.dev/api/voice-consult", {
        headers: { "x-forwarded-host": "corepartners.kr" },
      }),
      prodPublicEnv,
      offHoursProdMs,
    );
    const prodGetJson = (await prodGet.json()) as {
      publicMode: boolean;
      schedule: { scheduleSource: string; voiceOpen: boolean };
    };
    expect(prodGetJson.publicMode).toBe(true);
    expect(prodGetJson.schedule.scheduleSource).toBe("production_confirmed");
    expect(prodGetJson.schedule.voiceOpen).toBe(true);

    // 타사 Origin 요청 차단(401)
    const evilRes = await handleVoiceConsultPost(
      new Request("https://0076dc8f-corepartners.shortsbogo.workers.dev/api/voice-consult", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-host": "corepartners.kr",
          origin: "https://attacker.example",
          "cf-connecting-ip": "203.0.113.10",
        },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      prodPublicEnv,
      fetch,
      offHoursProdMs,
    );
    expect(evilRes.status).toBe(401);

    // 신뢰 프록시 + Same-Origin 요청 6회 허용, 7회째 IP Rate Limit(429) 차단
    for (let i = 0; i < 6; i++) {
      const okRes = await handleVoiceConsultPost(
        new Request("https://0076dc8f-corepartners.shortsbogo.workers.dev/api/voice-consult", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-host": "corepartners.kr",
            origin: "https://corepartners.kr",
            "cf-connecting-ip": "203.0.113.55",
          },
          body: JSON.stringify({ action: "start", branch: "hq" }),
        }),
        prodPublicEnv,
        fetch,
        offHoursProdMs + i * 1000,
      );
      expect(okRes.status).toBe(200);
    }

    const rateLimitedRes = await handleVoiceConsultPost(
      new Request("https://0076dc8f-corepartners.shortsbogo.workers.dev/api/voice-consult", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-host": "corepartners.kr",
          origin: "https://corepartners.kr",
          "cf-connecting-ip": "203.0.113.55",
        },
        body: JSON.stringify({ action: "start", branch: "hq" }),
      }),
      prodPublicEnv,
      fetch,
      offHoursProdMs + 7000,
    );
    expect(rateLimitedRes.status).toBe(429);
    const rlBody = (await rateLimitedRes.json()) as { code: string };
    expect(rlBody.code).toBe("ip_rate_limited");
  });
});
