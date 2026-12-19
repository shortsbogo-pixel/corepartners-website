import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  buildAnthropicModelParams,
  buildChatSystemBlocks,
  CHAT_MODELS,
  dispatchAnthropicChatWithFallback,
  formatPromoMetaKnowledge,
  maskSensitiveForChat,
  parseAnthropicSseLine,
  prepareSafeChatMessages,
  sanitizePagePath,
  selectChatModelRoute,
  STATIC_KNOWLEDGE_PROMPT,
  stripChatMarkdown,
  SYSTEM_PROMPT,
} from "../src/lib/chatbot.server";

const SITE_DIR = path.resolve(import.meta.dir, "..", "src", "site");
const WIDGET_PAGES = ["home.html", "center.html", "coupang.html", "about.html"] as const;

describe("코아 AI 챗봇 옵션 2 — 2단 모델 라우팅 · 캐싱 · PII 보호 · SSE 검증", () => {
  test("1. selectChatModelRoute — 일반 질문은 fast, 복합·다회차·장문 질문은 smart로 라우팅한다", () => {
    const simple = selectChatModelRoute({
      userMsg: "준비 서류가 뭐예요?",
      historyLen: 1,
      topic: "지원 절차",
      pagePath: "/docs",
    });
    expect(simple.tier).toBe("fast");
    expect(simple.models).toEqual([CHAT_MODELS.fast, CHAT_MODELS.fallback]);

    const accident = selectChatModelRoute({
      userMsg: "배달 중 사고 났어요",
      historyLen: 1,
      topic: "사고·보험",
      pagePath: "/center",
    });
    expect(accident.tier).toBe("smart");
    expect(accident.models).toEqual([CHAT_MODELS.smart, CHAT_MODELS.fast, CHAT_MODELS.fallback]);

    const store = selectChatModelRoute({
      userMsg: "식당 배달대행 입점 문의요",
      historyLen: 1,
      topic: "가맹·입점",
      pagePath: "/store",
    });
    expect(store.tier).toBe("smart");

    const keyword = selectChatModelRoute({
      userMsg: "고고로랑 내연 비교해 주세요",
      historyLen: 1,
      topic: "렌트·리스",
      pagePath: "/rent",
    });
    expect(keyword.tier).toBe("smart");

    const baemin = selectChatModelRoute({
      userMsg: "배민플러스도 운영하나요?",
      historyLen: 1,
      topic: "기타",
      pagePath: "/",
    });
    expect(baemin.tier).toBe("smart");

    const multiTurn = selectChatModelRoute({
      userMsg: "정산일은요?",
      historyLen: 6,
      topic: "수익·미션",
      pagePath: "/coupang-plus",
    });
    expect(multiTurn.tier).toBe("smart");

    const longMsg = selectChatModelRoute({
      userMsg: "가".repeat(60),
      historyLen: 1,
      topic: "기타",
      pagePath: "/",
    });
    expect(longMsg.tier).toBe("smart");
  });

  test("2. maskSensitiveForChat (H-10 강화) — 8대 민감 개인정보(성명·상세주소·이륜차번호판·VIN·전화·주민번호·이메일·계좌)는 모두 가리고 공개 주소·번호·일반 문장은 보존한다", () => {
    const input = [
      "주민 900101-1234567 / 9001011234567",
      "폰 010-1234-5678 / 집 042-123-4567",
      "계좌 110-123-456789 / 무하이픈 110123456789",
      "메일 rider@example.com",
      "성명: 김민수 / 이름 박영희 / 저는 홍길동입니다 / 이서준, 010-9876-5432 / 최지훈님",
      "도로명 대전광역시 서구 둔산로 123 102동 1504호 / 지번 대전 중구 은행동 45-12번지 301호",
      "번호판 대전 동구 가 1234 / 대전동구자5678 / 서울 강남구 바 5678 / 123가 4567",
      "VIN MLHJC8400N5012345 / 차대번호: KMHXX00XXXX000001",
      "공개 042-672-0901 / 0426720901 / 042-672-0777 / 581-86-02836 / 1588-0075",
      "공식주소 대전광역시 동구 동서대로 1623 (홍도동) 4층 401호 / 홍도로 68 / 용전동 80-19 / 백룡로22번길 3",
      "일반문장 저는 초보입니다 / 고고로 렌트 문의 / 날짜 2026-12-19 금액 11,500원",
    ].join(" | ");
    const masked = maskSensitiveForChat(input);

    // 기존 4종 마스킹 검증
    expect(masked).not.toContain("900101-1234567");
    expect(masked).not.toContain("9001011234567");
    expect(masked).not.toContain("010-1234-5678");
    expect(masked).not.toContain("042-123-4567");
    expect(masked).not.toContain("110-123-456789");
    expect(masked).not.toContain("110123456789");
    expect(masked).not.toContain("rider@example.com");

    // H-10 신규 4종(성명·상세주소·이륜차번호판·VIN) 마스킹 검증
    expect(masked).not.toContain("김민수");
    expect(masked).not.toContain("박영희");
    expect(masked).not.toContain("홍길동");
    expect(masked).not.toContain("이서준");
    expect(masked).not.toContain("최지훈");
    expect(masked).not.toContain("둔산로 123");
    expect(masked).not.toContain("102동 1504호");
    expect(masked).not.toContain("은행동 45-12");
    expect(masked).not.toContain("대전 동구 가 1234");
    expect(masked).not.toContain("대전동구자5678");
    expect(masked).not.toContain("서울 강남구 바 5678");
    expect(maskSensitiveForChat("김민수")).toBe("[성명]");
    expect(maskSensitiveForChat("010-1234-5678 박지훈")).toBe("0**-****-**** [성명]");
    expect(masked).not.toContain("123가 4567");
    expect(masked).not.toContain("MLHJC8400N5012345");
    expect(masked).not.toContain("KMHXX00XXXX000001");

    expect(masked).toContain("[성명]");
    expect(masked).toContain("[주소]");
    expect(masked).toContain("[번호판]");
    expect(masked).toContain("[차대번호]");

    // 공식 공개 정보 및 일반 질문 오탐 방지 검증
    expect(masked).toContain("042-672-0901");
    expect(masked).toContain("0426720901");
    expect(masked).toContain("042-672-0777");
    expect(masked).toContain("581-86-02836");
    expect(masked).toContain("1588-0075");
    expect(masked).toContain("대전광역시 동구 동서대로 1623 (홍도동) 4층 401호");
    expect(masked).toContain("홍도로 68");
    expect(masked).toContain("용전동 80-19");
    expect(masked).toContain("백룡로22번길 3");
    expect(masked).toContain("저는 초보입니다");
    expect(masked).toContain("고고로 렌트 문의");
    expect(masked).toContain("2026-12-19");
    expect(masked).toContain("11,500원");
  });

  test("3. buildChatSystemBlocks — Prompt Caching·지식 현행화·promo-meta·페이지 컨텍스트를 반영한다", () => {
    const nowMs = Date.parse("2026-12-19T12:00:00+09:00");
    const blocks = buildChatSystemBlocks({
      missionKnowledge: "주간 최대 28만 2천원",
      promoMeta: {
        label: "2026년 12월 3주차",
        period: "2026.12.16 ~ 2026.12.22",
        end: "2026-12-22T23:59:59+09:00",
        updated: "2026.12.16",
      },
      pagePath: "/center",
      nowMs,
    });

    expect(blocks.length).toBe(2);
    expect(blocks[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect(blocks[0]!.text).toBe(STATIC_KNOWLEDGE_PROMPT);
    expect(blocks[0]!.text).toContain("배민플러스 운영 중");
    expect(blocks[0]!.text).not.toContain("배민플러스 협력사(준비중)");
    expect(blocks[0]!.text).toContain("쿠팡이츠플러스 공식 협력사 (주력 모집)");
    expect(blocks[0]!.text).toContain("진바이크(대전 동구 홍도로 68, 용전동 80-19)");
    expect(blocks[0]!.text).toContain("코아바이크(대전 동구 백룡로22번길 3, 자양동)");
    expect(blocks[0]!.text).toContain("10:00~18:00");
    expect(SYSTEM_PROMPT).toContain("{{MISSIONS}}");

    expect(blocks[1]!.cache_control).toBeUndefined();
    expect(blocks[1]!.text).toContain("2026-12-19");
    expect(blocks[1]!.text).toContain("2026년 12월 3주차");
    expect(blocks[1]!.text).toContain("2026.12.16 ~ 2026.12.22");
    expect(blocks[1]!.text).toContain("주간 최대 28만 2천원");
    expect(blocks[1]!.text).toContain("/center");

    const expiredText = formatPromoMetaKnowledge(
      {
        label: "2026년 12월 1주차",
        period: "2026.12.02 ~ 2026.12.08",
        end: "2026-12-08T23:59:59+09:00",
      },
      nowMs,
    );
    expect(expiredText).toContain("기간이 지났음");
    expect(expiredText).toContain("{{CALL}}");

    expect(formatPromoMetaKnowledge(null, nowMs)).toContain("042-672-0901");

    for (const p of ["/rent", "/center", "/store", "/docs", "/coupang-plus", "/about", "/"]) {
      const b = buildChatSystemBlocks({
        missionKnowledge: "테스트",
        promoMeta: null,
        pagePath: p,
        nowMs,
      });
      expect(b[1]!.text).toContain(`현재 방문 페이지: ${p}`);
    }
    expect(sanitizePagePath("/center/?tab=rent#top")).toBe("/center");
    expect(sanitizePagePath("/unknown-path")).toBe("/");
    expect(sanitizePagePath(null)).toBe("/");
  });

  test("4. parseAnthropicSseLine 및 stripChatMarkdown — SSE 청크를 파싱하고 토큰을 보존한다", () => {
    expect(
      parseAnthropicSseLine(
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"안녕"}}',
      ),
    ).toEqual({ textDelta: "안녕" });
    expect(parseAnthropicSseLine('data: {"type":"message_stop"}')).toEqual({ stop: true });
    expect(parseAnthropicSseLine('data: {"type":"ping"}')).toBeNull();
    expect(parseAnthropicSseLine("data: {broken json")).toBeNull();
    expect(parseAnthropicSseLine("event: message_start")).toBeNull();
    expect(parseAnthropicSseLine("data: [DONE]")).toBeNull();

    const cleaned = stripChatMarkdown(
      "## 제목\n**굵은 안내**\n- 항목 하나\n1. 항목 둘\n```js\nconst x = 1;\n```\n{{APPLY}} {{CALL}}",
    );
    expect(cleaned).not.toContain("##");
    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("```");
    expect(cleaned).toContain("· 항목 하나");
    expect(cleaned).toContain("· 항목 둘");
    expect(cleaned).toContain("{{APPLY}}");
    expect(cleaned).toContain("{{CALL}}");
  });

  test("5. 프론트엔드 4개 위젯 HTML이 SSE 스트리밍과 page 경로 전달을 모두 포함한다", () => {
    for (const file of WIDGET_PAGES) {
      const html = fs.readFileSync(path.join(SITE_DIR, file), "utf8");
      expect(html).toContain("page:location.pathname");
      expect(html).toContain("stream:canStream");
      expect(html).toContain("text/event-stream");
      expect(html).toContain("function cleanStream(");
      expect(html).toContain("function renderBot(");
    }
  });

  test("6. buildAnthropicModelParams — Claude 5.5 추론 토큰 고갈을 막고 구형 폴백은 비운다", () => {
    expect(buildAnthropicModelParams(CHAT_MODELS.fast)).toEqual({
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
    });
    expect(buildAnthropicModelParams(CHAT_MODELS.smart)).toEqual({
      thinking: { type: "between_tools" },
      output_config: { effort: "low" },
    });
    expect(buildAnthropicModelParams(CHAT_MODELS.fallback)).toEqual({});
  });

  test("7. R3-08 경계조건 및 외부 전송 객체 검증 — 복성·조사 결합 성명·동/호수 주소를 다회차 전송 페이로드에서 완전히 제거한다", async () => {
    expect(maskSensitiveForChat("대전 동구 가상길 123 101동 1504호")).toBe("[주소]");
    expect(maskSensitiveForChat("대전 서구 가상로 22번길 15 B동 지하1층 203호")).toBe("[주소]");
    expect(maskSensitiveForChat("저는 남궁민수입니다")).toBe("저는 [성명]입니다");
    expect(maskSensitiveForChat("저는 황보현입니다")).toBe("저는 [성명]입니다");
    expect(maskSensitiveForChat("제갈민준님 문의드립니다")).toBe("[성명]님 문의드립니다");
    expect(maskSensitiveForChat("김철수로 예약했어요")).toBe("[성명]로 예약했어요");
    expect(maskSensitiveForChat("남궁민수로 접수했습니다")).toBe("[성명]로 접수했습니다");
    expect(maskSensitiveForChat("박지훈으로 신청했어요")).toBe("[성명]으로 신청했어요");
    expect(maskSensitiveForChat("이준으로 예약했어요")).toBe("[성명]으로 예약했어요");

    // 일반 상담 표현 오탐 방지 확인
    expect(maskSensitiveForChat("전화로 문의했어요")).toBe("전화로 문의했어요");
    expect(maskSensitiveForChat("현금으로 결제했어요")).toBe("현금으로 결제했어요");
    expect(maskSensitiveForChat("고고로로 예약했어요")).toBe("고고로로 예약했어요");

    let capturedPayload: {
      model: string;
      messages: Array<{ role: string; content: string }>;
    } | null = null;

    const rawTurns = [
      { role: "user", content: "안녕하세요 저는 남궁민수입니다. 대전 동구 가상길 123 101동 1504호 거주 중이에요." },
      { role: "assistant", content: "네, 어떤 상담 도와드릴까요?" },
      { role: "user", content: "김철수로 예약했어요. 황보지훈님과 010-2222-3333으로 연락 부탁드립니다." },
    ];

    const safeTurns = prepareSafeChatMessages(rawTurns);
    const upstream = await dispatchAnthropicChatWithFallback({
      apiKey: "sk-ant-synthetic-test-only",
      models: [CHAT_MODELS.fast],
      system: buildChatSystemBlocks({
        missionKnowledge: "테스트 미션",
        promoMeta: null,
        pagePath: "/rent",
      }),
      messages: safeTurns,
      stream: false,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedPayload = JSON.parse(String(init?.body ?? "{}")) as {
          model: string;
          messages: Array<{ role: string; content: string }>;
        };
        return new Response(
          JSON.stringify({ content: [{ type: "text", text: "예약 확인 도와드릴게요." }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });

    expect(upstream).not.toBeNull();
    if (upstream) clearTimeout(upstream.handshakeTimer);
    expect(capturedPayload).not.toBeNull();
    const serialized = JSON.stringify(capturedPayload!.messages);
    expect(serialized).not.toContain("남궁민수");
    expect(serialized).not.toContain("가상길 123");
    expect(serialized).not.toContain("101동");
    expect(serialized).not.toContain("1504호");
    expect(serialized).not.toContain("김철수");
    expect(serialized).not.toContain("황보지훈");
    expect(serialized).not.toContain("010-2222-3333");
  });
});
