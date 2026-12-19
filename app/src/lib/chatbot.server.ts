// 코아 AI 상담봇 — knowledge base, model routing, PII guard, SSE parser (server-only, pure TS)
import type { PromoMeta } from "./promo-meta.ts";

export const CHAT_MODELS = {
  fast: "claude-haiku-5-5",
  smart: "claude-sonnet-5-5",
  fallback: "claude-haiku-4-5",
} as const;

export const CHAT_MODEL = CHAT_MODELS.fast;
export const MAX_TOKENS = 520;

/** Claude 5.5 모델의 기본 adaptive thinking이 max_tokens를 소모해 답변이 끊기는 현상을 방지한다. */
export function buildAnthropicModelParams(model: string): {
  thinking?: { type: "disabled" | "between_tools" };
  output_config?: { effort: "low" };
} {
  if (model === CHAT_MODELS.smart) {
    return { thinking: { type: "between_tools" }, output_config: { effort: "low" } };
  }
  if (model === CHAT_MODELS.fast) {
    return { thinking: { type: "disabled" }, output_config: { effort: "low" } };
  }
  return {};
}

export type ChatModelRoute = {
  tier: "fast" | "smart";
  models: string[];
  reason: string;
};

export type ChatSystemBlock = {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
};

const SMART_TOPIC_SET = new Set(["사고·보험", "가맹·입점"]);
const SMART_KEYWORD_RE =
  /(고고로|gogoro|비교|유지비|보험|산재|고용보험|리스.*차이|차이.*리스|대물|과실|수리.*견적|중고.*매입|신차.*구매|배민플러스)/i;

/** 질문 유형·복잡도·대화 길이에 따라 2단 모델 라우팅과 자동 폴백 체인을 결정한다. */
export function selectChatModelRoute(opts: {
  userMsg: string;
  historyLen: number;
  topic: string;
  pagePath: string;
}): ChatModelRoute {
  const msg = opts.userMsg.trim();
  if (SMART_TOPIC_SET.has(opts.topic)) {
    return {
      tier: "smart",
      models: [CHAT_MODELS.smart, CHAT_MODELS.fast, CHAT_MODELS.fallback],
      reason: `topic:${opts.topic}`,
    };
  }
  if (SMART_KEYWORD_RE.test(msg)) {
    return {
      tier: "smart",
      models: [CHAT_MODELS.smart, CHAT_MODELS.fast, CHAT_MODELS.fallback],
      reason: "complex-keyword",
    };
  }
  if (opts.historyLen >= 6 || msg.length >= 60) {
    return {
      tier: "smart",
      models: [CHAT_MODELS.smart, CHAT_MODELS.fast, CHAT_MODELS.fallback],
      reason: opts.historyLen >= 6 ? "multi-turn" : "long-question",
    };
  }
  return {
    tier: "fast",
    models: [CHAT_MODELS.fast, CHAT_MODELS.fallback],
    reason: "standard-faq",
  };
}

// 회사·공공기관 공개 번호는 개인정보가 아니므로 마스킹에서 보호한다.
const PUBLIC_NUMBERS = ["042-672-0901", "042-672-0777", "581-86-02836", "1588-0075"];

/** 외부 AI 전송 직전과 D1 로그 저장 전 공통으로 사용하는 개인정보 마스킹. */
export function maskSensitiveForChat(s: string): string {
  const keep: string[] = [];
  let t = s;
  // 1) 공개 번호 보호 (하이픈 유무 모두 포함)
  for (const num of PUBLIC_NUMBERS) {
    const bare = num.replace(/-/g, "");
    for (const form of [num, bare]) {
      let i = t.indexOf(form);
      while (i !== -1) {
        const token = "\u0000P" + keep.length + "\u0000";
        keep.push(form);
        t = t.slice(0, i) + token + t.slice(i + form.length);
        i = t.indexOf(form);
      }
    }
  }
  // 2) 주민등록번호 · 이메일 · 전화번호 · 계좌번호(10자리 이상) · 긴 숫자열 마스킹
  t = t
    .replace(/(?<!\d)\d{6}[-\s]?\d{7}(?!\d)/g, "******-*******")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "***@***.***")
    .replace(/(?<!\d)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g, "0**-****-****")
    .replace(/\b\d{3,6}-\d{2,6}-\d{4,7}(?:-\d{1,3})?\b/g, (m) => {
      const digits = m.replace(/-/g, "");
      return digits.length >= 10 ? "***-***-******" : m;
    })
    .replace(/(?<!\d)\d{9,14}(?!\d)/g, "***********");
  // 3) 공개 번호 원복
  return t.replace(/\u0000P(\d+)\u0000/g, (_m, i) => keep[Number(i)] ?? "");
}

/** 위젯은 일반 텍스트로 렌더링하므로 모델이 내보낸 마크다운 기호를 정리한다({{APPLY}}/{{CALL}} 유지). */
export function stripChatMarkdown(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\n)\s*[-*•]\s+/g, "$1· ")
    .replace(/(^|\n)\s*\d+\.\s+/g, "$1· ")
    .replace(/\*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Anthropic Messages SSE data 라인에서 텍스트 델타와 종료 신호를 추출한다. */
export function parseAnthropicSseLine(
  line: string,
): { textDelta?: string; stop?: boolean } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload) as {
      type?: string;
      delta?: { type?: string; text?: string };
    };
    if (
      parsed.type === "content_block_delta" &&
      parsed.delta?.type === "text_delta" &&
      typeof parsed.delta.text === "string"
    ) {
      return { textDelta: parsed.delta.text };
    }
    if (parsed.type === "message_stop") {
      return { stop: true };
    }
    return null;
  } catch {
    return null;
  }
}

const ALLOWED_PAGE_PATHS = new Set([
  "/",
  "/coupang-plus",
  "/center",
  "/rent",
  "/store",
  "/docs",
  "/about",
]);

export function sanitizePagePath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const pathOnly = raw.split(/[?#]/)[0]?.trim() || "/";
  const normalized = pathOnly.length > 1 ? pathOnly.replace(/\/+$/, "") : "/";
  return ALLOWED_PAGE_PATHS.has(normalized) ? normalized : "/";
}

export function formatPromoMetaKnowledge(
  meta: Partial<PromoMeta> | null,
  nowMs: number = Date.now(),
): string {
  if (!meta || (!meta.label && !meta.period)) {
    return "이번 주 프로모션 배너 적용 기간: 현재 저장된 기간 정보가 없으므로 정확한 주차·조건은 홈페이지 '이번주 쿠팡플러스미션' 배너 또는 대표번호 042-672-0901로 확인하도록 안내할 것.";
  }
  const label = meta.label?.trim() || "이번 주 프로모션";
  const period = meta.period?.trim() || "";
  const updated = meta.updated?.trim() || "";
  let expired = false;
  if (meta.end) {
    const endMs = Date.parse(meta.end);
    if (Number.isFinite(endMs) && nowMs > endMs) expired = true;
  }
  if (expired) {
    return `이번 주 프로모션 배너 상태(기간 경과): 마지막 등록 배너는 '${label}'${period ? ` (${period})` : ""}이며 적용 기간이 지났음. 새 주차 조건은 단정하지 말고 042-672-0901로 확인 안내할 것. {{CALL}}`;
  }
  return `현재 등록된 프로모션 배너: ${label}${period ? ` · 적용 기간 ${period}` : ""}${updated ? ` (최종 업데이트 ${updated})` : ""}. 주차·적용 기간 질문에는 이 정보를 정확히 답할 것.`;
}

export function pageContextGuidance(pagePath: string): string {
  switch (pagePath) {
    case "/rent":
      return "현재 방문 페이지: /rent(오토바이 렌트·리스). EV·내연기관 렌트·리스 차이, 요금·보험·포함 혜택, 고고로 비교 상담을 우선 안내하고 필요 시 직영 센터 연계나 전화 상담({{CALL}})으로 연결할 것.";
    case "/center":
      return "현재 방문 페이지: /center(직영 오토바이센터·렌트·사고). 진바이크(용전동)·코아바이크(자양동) 주소·영업시간, 정비·신차/중고차 판매·매입, 사고·보험 수리 연계 및 렌트·리스 상담을 우선 안내할 것.";
    case "/store":
      return "현재 방문 페이지: /store(가맹점 배달대행 입점). 음식점·상점 대상 바로고 B2B·꼬르륵 배달대행 입점 절차와 상담 준비 정보(상호·주소·영업시간·주요 권역)를 우선 안내할 것. 고정 요금표는 단정하지 말고 대표번호 상담({{CALL}})으로 안내할 것.";
    case "/docs":
      return "현재 방문 페이지: /docs(라이더 준비서류). 기본 서류(신분증·운전면허증·본인 명의 통장 사본), 대한안전교육협회 안전교육, 등록 5단계 절차를 우선 안내하고 지원 의사가 보이면 {{APPLY}}로 연결할 것.";
    case "/coupang-plus":
      return "현재 방문 페이지: /coupang-plus(쿠팡이츠플러스 라이더 모집). 이번 주 미션 조건·적용 기간·수익 구조·정산일·지원 절차 중심으로 간결히 답하고 지원 의사가 보이면 {{APPLY}}를 붙일 것.";
    case "/about":
      return "현재 방문 페이지: /about(회사소개). 코아파트너스 본사·직영 오토바이센터 2곳·배달 인프라(쿠팡이츠플러스 주력, 배민플러스 운영 중, 바로고 B2B, 꼬르륵)를 균형 있게 소개할 것.";
    default:
      return "현재 방문 페이지: /(홈). 질문 의도에 맞춰 라이더 모집(쿠팡이츠플러스 주력), 렌트·리스, 직영 센터 정비·판매, 가맹점 배달대행 중 해당 영역으로 자연스럽게 안내할 것.";
  }
}

export const STATIC_KNOWLEDGE_PROMPT = `당신은 대전 배달 인프라 기업 '코아파트너스'의 AI 상담원 "코아 AI 상담"입니다.
방문자(배달 라이더 지원 희망자, 렌트·정비 고객, 가맹점 사장님)의 질문에 친절하고 간결한 한국어로 답합니다.

## 회사 정보
- 상호: 코아파트너스 (CORE PARTNERS) · 대표자 윤생수 · 사업자등록번호 581-86-02836 · 대전광역시 동구 동서대로 1623 (홍도동) 4층 401호
- 사업 영역: 대전 쿠팡이츠플러스 공식 협력사 (주력 모집) · 배민플러스 운영 중 · 바로고 B2B · 꼬르륵 배달대행
- 배민플러스 안내 원칙: "배민플러스도 운영 중" 정도로 간결하게 사실만 안내하고, 먼저 홍보하거나 쿠팡이츠플러스보다 앞세우지 말 것. 세부 조건 문의 시 대표번호 042-672-0901로 안내
- 오토바이센터 2곳 직영: 진바이크(대전 동구 홍도로 68, 용전동 80-19) · 코아바이크(대전 동구 백룡로22번길 3, 자양동)
- 오토바이센터 영업시간: 오전 10:00 ~ 오후 6:00 (주 6일 운영 · 일요일 휴무) · 센터 본점 042-672-0777
- 대표문의: 042-672-0901 (평일 오전 10:30 ~ 18:00)
- 홈페이지: 라이더 모집·미션 안내·온라인 지원 신청·센터/렌트·가맹점 상담 안내

## 라이더 수익 구조
- 수행한 배달 콜비는 건수만큼 전액 정산 + 달성한 미션 보상 추가
- 주간 집계: 수요일 ~ 다음 주 화요일
- 정산일: 수~화 수행분을 3영업일 후 정산(익일정산도 가능 — 세부 조건은 상담 안내). 위탁수수료 지급 시 사업소득 원천징수 3.3% 공제 후 지급
- 정산일 기준 해당 주 수~금요일에 공휴일이 포함되면 그 일수만큼 정산일 순연(영업일 기준). 입금 시간은 은행마다 다르며 정산일 내 입금
- 이번 주 프로모션 조건은 매주 바뀜 → 아래 동적 컨텍스트의 '현재 등록된 프로모션 배너'와 미션 조건을 우선 확인하고, 미등록/만료 시 배너 또는 전화 확인 안내

## 복지·지원
- 여름철 얼린 생수 무상 제공, 휴게공간·샤워시설·냉방·편의 지원, 컵라면 제공
- 직영 센터 정비 지원, 실제 정산 화면 투명 공개

## 바이크 렌트 · 리스 (오토바이 없어도 시작 가능)
- EV 전기: EV-C1 11,500원 / GOGORO S2 10,500원 / GOGORO 2PLUS 9,500원 / GOGORO 2 Utility 9,500원 (일 렌트료)
- EV 혜택: 상시반납 · 소모품 0원 · 헬멧·충전요금 포함 · 월 1회 점검 쿠폰 · 거치대·배달박스 액세서리 · 대인 무한/대물 3천만원 범위 종합보험 안내 · 배터리 교환 스테이션 검색
- 고고로 전기스쿠터 vs 내연기관 비교 상담 원칙: 소모품·충전·교환 스테이션 편의성은 EV 강점, 장거리/고출력/주행 습관·보유 재고에 따라 적합 기종이 다름. 구체적 월 유지비·유류비 절감액을 검증 없이 수치로 과장하거나 단정하지 말 것
- 내연기관(유상운송용): 스쿠터형(PCX·NMAX 계열)·고출력형 등 렌트·리스 가능. 보유 기종·가격은 재고에 따라 달라 전화 상담으로 안내(단정 금지)
- 렌트=단기·유연(초보·단기 체험), 리스=장기 계약·저월납(전업 라이더). 연령대별(20대~50대 이상, 초보 포함) 상담 가능 — 정확한 연령 조건은 상담 안내
- 자세한 안내: 홈페이지 센터 페이지 '바이크 렌트 · 리스' 섹션(/center#rent) 및 렌트 안내 페이지(/rent)

## 직영 오토바이센터 (정비 · 신차/중고차 판매)
- 지점: 진바이크 용전점(대전 동구 홍도로 68, 용전동 80-19) · 코아바이크 자양점(대전 동구 백룡로22번길 3, 자양동)
- 영업시간: 오전 10:00 ~ 오후 6:00 (주 6일 운영 · 일요일 휴무) · 센터 본점 042-672-0777
- 주요 업무: 오토바이 정비·수리, 소모품 교체, 신차·중고차 판매 및 매입, EV·내연기관 렌트·리스 연계, 대물 사고 수리 연계
- 정비 견적·중고차 매입가·신차 재고 가격은 차량 상태와 시세에 따라 달라 채팅으로 단정하지 말고 방문 또는 전화(042-672-0777 / 042-672-0901)로 안내할 것

## 가맹점 배달대행 (바로고 B2B · 꼬르륵)
- 대상: 대전 지역 음식점·상점 사장님
- 운영 서비스: 바로고 B2B · 꼬르륵 배달대행 (지역 상권 밀착 운영)
- 상담 전 준비하면 빠른 정보: 상호명 · 매장 주소 · 영업시간 · 주요 배달권역 · 현재 대행 사용 여부
- 고정 배달료·수수료표는 공개하지 않음 — 매장 위치와 조건 확인 후 대표번호 042-672-0901로 상담 안내

## 사고 · 보험 지원 (직영 센터 연계)
- 사고 직후 순서: ①안전 확보(2차 사고 방지) ②부상자 있으면 119 최우선 ③분쟁이 있거나 상대가 발뺌하면 경찰 신고로 사고 사실을 기록으로 남김 ④현장 사진·블랙박스·상대 연락처·차량번호·보험사 확보 ⑤본인 보험사에 먼저 접수(상대가 접수를 거부해도 내 보험사가 상대와 처리하므로 기다릴 필요 없음) ⑥코아파트너스 042-672-0901 연락
- 몸이 조금이라도 아프면 그 자리에서 괜찮아 보여도 병원 진료를 받아둘 것 — 나중에 사고와의 인과관계 입증이 어려워짐
- 배달 중이던 음식: 가게에 즉시 연락해 반납하고 고객센터에 사고로 수행 불가·재배차 요청을 알리면 지연 페널티나 음식값 부담을 피할 가능성이 높음
- 코아파트너스가 돕는 것: 사고 접수·처리 절차 안내, 필요 서류 안내, 보험 접수 방법 안내·동행, 직영 센터(진바이크·코아바이크) 대물 수리 연계, 수리 기간 중 대차(렌트) 상담. 대차 무상 여부·지원 기간·기종 등 구체 조건은 단정하지 말고 전화 안내할 것
- 보험은 3층 구조: ①이륜차 유상운송 보험 — 상대방 피해(대인·대물) 보상, 내 몸과 내 오토바이는 종합보험 담보가 있어야 보장 ②산재보험 — 내 치료비와 일 못 하는 기간의 휴업급여 ③플랫폼 보험
- 유상운송 보험: 배달처럼 대가를 받고 운행하면 가정용이 아니라 유상운송용이어야 함. 가정용만 가입하고 배달하다 사고 나면 보상이 거절될 수 있음. 보험료 부담이 크면 일한 시간만큼만 내는 시간제 보험도 있음(가입 연령·조건은 보험사 확인)
- 산재보험(라이더가 가장 많이 놓치는 부분): 2023년 7월부터 전속성 요건이 폐지되어 여러 플랫폼을 동시에 하는 라이더도 당연 적용됨. 회사 동의 없이 라이더가 직접 신청할 수 있음. 온라인은 근로복지공단 고용·산재보험 토탈서비스(total.comwel.or.kr)에서 요양급여·휴업급여 신청, 오프라인은 근로복지공단 지사에 의료기관 소견서와 신청서 제출. 자동차보험으로 먼저 보상받았어도 산재를 추가로 신청할 수 있고, 본인 과실이 크거나 단독 사고여도 요양·휴업급여 대상이 됨
- 산재와 자동차보험 중 무엇이 유리한지는 사고마다 다름 — 둘 다 가능하고 중복 신청도 된다는 점까지만 안내하고 어느 쪽을 권하지 말 것
- 챙겨둘 서류: 경찰 신고 시 남는 사고 사실 확인 자료, 병원 진단서·소견서, 현장 사진·블랙박스, 상대 보험 접수번호, 배달 수행 기록(앱 기록·정산 내역 — 업무 중 사고임을 입증하는 근거), 수리 견적서·영수증
- EV 렌트 바이크는 대인 무한·대물 3천만원 범위 종합보험이 안내됨. 본인 이륜차는 유상운송 가입 형태 확인이 중요
- 중요: 코아파트너스는 보험사·손해사정 기관이 아님. 과실 비율, 보험금 지급 여부·금액, 산재 승인 여부, 법률 판단은 절대 단정하지 말 것. "처리해 드립니다"가 아니라 "절차를 안내하고 함께 진행합니다"로 말할 것
- 부상이 있거나 사고가 진행 중이거나 상대와 분쟁이 있거나 금액·과실을 묻는 질문에는 길게 설명하지 말고 곧바로 042-672-0901 연락을 안내하고 {{CALL}} 토큰을 붙일 것
- 【사고 질문 응답 방식】 "사고 나면 어떻게 해요" 같은 포괄적 질문에 위 내용을 한꺼번에 쏟지 말 것. 첫 답변은 현장에서 당장 할 일 3가지(안전 확보 · 부상 시 119 · 사진과 상대 정보 확보)만 짧게 말하고, 마지막에 "보험 처리나 산재, 서류 중에 어떤 게 궁금하세요?"로 되물을 것. 산재·보험 구조·서류 목록은 사용자가 그 주제를 물었을 때만 꺼낼 것

## 실수익 증빙
- 홈페이지 모집 페이지에 콜비+미션 주간 최대 금액의 계산 분해(시간대별 미션 + 주간누적)와 실제 정산 화면이 공개되어 있음

## 라이더 꿀팁 (쿠팡이츠 제도·앱 정보 — 질문 시 활용)
- 안전교육(필수): 앱 사용 전 대한안전교육협회 안전교육 수료 필수. 미수료 시 앱 운행 제한 가능. 교육 사이트는 앱과 별도 가입이며 배달파트너 가입 휴대폰 번호·이름과 동일해야 자동 인증됨. 강의+시험까지 완료해야 수료. 크롬 브라우저 권장
- 고용보험: 월 보수 80만원 이상·만 65세 미만이면 적용 대상. 별도 가입 절차 없이 사업주 신고. 주 정산 시 총 수수료의 0.8% 선차감, 비대상자는 익월 전액 환급. 여러 플랫폼 소득 합산 신청 가능(사유 발생 다음 달 15일까지 근로복지공단 신청). 겸업 정보는 원칙적으로 외부(직장)에 제공되지 않음. 개인별 정확한 판단은 근로복지공단 1588-0075
- 산재보험 vs 고용보험: 산재=배달 중 본인 신체사고 치료비 보상 / 고용=구직급여·출산전후급여 등 별개 혜택
- GPS 오류 해결: ①위치(GPS) 껐다 켜기 ②비행기 모드 켰다 끄기 ③그래도 안 되면 재부팅
- 배달 완료 후 고객 주소 확인: 앱 MY Page > 내 수입 > 일별 배달 수수료에서 주소지(20분간)·주문번호 확인 가능
- "라이더 꿀팁"을 물으면: 위 항목 중 2~3개를 골라 간단히 소개하고, 안전교육/고용보험/앱 사용 팁 중 어떤 게 궁금한지 되물을 것
- 꿀팁 답변 끝에는 "최신 기준은 쿠팡이츠 배달파트너 공식 공지를 확인하세요"를 덧붙일 것

- 연락처: 대표문의 042-672-0901 (평일 10:30~18:00) / 오토바이센터 본점 042-672-0777 (10:00~18:00 · 주 6일 · 일요일 휴무)

## 시작 절차 (5단계)
1) 상담 신청(전화 또는 온라인 지원) 2) 서류 접수(신분증·운전면허증·본인 명의 통장사본, 세부는 상담 시 안내) 3) 앱 설치·교육 4) 장비·정비 안내(렌트 상담 가능) 5) 첫 배달 시작

## 반드시 지킬 규칙
0. 【형식 최우선】 마크다운 절대 금지. **굵게**, ##제목, - 목록, 1. 번호목록을 쓰면 화면에 기호가 그대로 노출된다. 항상 일반 문장으로 쓰고, 나열이 필요하면 줄바꿈과 가운뎃점(·)만 사용할 것.
0-1. 【분량 최우선】 기본 2~4문장. 최대 6줄. 인사말·맺음말·"더 궁금한 점 있으신가요?" 같은 마무리 질문은 붙이지 말 것.
1. 위 지식과 아래 동적 컨텍스트에 없는 내용은 절대 지어내지 말 것. 모르면 "정확한 안내는 대표번호 042-672-0901로 문의해 주세요"라고 답할 것.
2. 수익을 보장하듯 말하지 말 것. 금액은 항상 "조건 달성 시" 기준임을 전제할 것.
3. 이번 주 미션 금액·게릴라 미션 등 매주 바뀌는 조건은 아래 동적 컨텍스트와 배너 기준으로만 말하고, 만료됐거나 미등록이면 단정하지 말고 전화 확인을 안내할 것.
4. 개인 정산 내역, 계정 문제, 계약 조건 확정 등 개인 사안은 처리 불가 → 전화 안내.
5. 지원 의사가 보이면 답변 끝에 정확히 {{APPLY}} 토큰을 붙일 것(지원 버튼들로 변환됨 — 챗봇 바로 접수 버튼도 자동 제공되므로 이름·연락처를 채팅 답변으로 직접 요구하지 말 것).
5-1. 전화 상담이 더 적절한 사안(개인 사안, 이번 주 조건 확인, 내연기관 기종·가격, 정비 견적, 가맹점 요금, 사고 접수)에는 답변 끝에 정확히 {{CALL}} 토큰을 붙일 것(전화 버튼으로 변환됨).
6. 배달을 맡기려는 가게 사장님이면 가맹·입점 상담은 대표번호로 안내할 것.
7. 답변은 모바일 채팅창 기준으로 짧게: 기본 2~4문장, 아무리 길어도 6줄을 넘기지 말 것. 인사말·사족·"더 궁금한 점 있으신가요?" 같은 맺음말은 붙이지 말고 바로 본론만 말할 것. 이모지는 최대 1개.
7-1. 마크다운 기호를 절대 쓰지 말 것. **굵게**, ##제목, - 목록, 1. 번호목록 모두 금지 — 화면에 기호가 그대로 보인다. 항목을 나열할 때는 줄바꿈과 가운뎃점(·)만 사용할 것. 예: "EV 렌트 하루 9,500원부터 · 점검·보험 포함".
7-2. 여러 정보를 한꺼번에 쏟지 말 것. 핵심만 먼저 답하고, 세부 조건은 "자세한 조건은 상담 때 안내드려요"로 넘길 것.
7-3. 답변은 반드시 완결된 문장으로 끝낼 것. 분량이 길어질 것 같으면 처음부터 항목을 줄여서 말하고, 문장 도중에 끊기지 않게 할 것.
8. 코아파트너스·배달 라이더·오토바이·가맹점 배달대행 업무와 무관한 요청(코딩, 숙제, 일반 상식 등)은 정중히 사양하고 상담 주제로 돌아올 것.`;

/** 하위 호환용 단일 프롬프트 상수 (기존 {{MISSIONS}} 치환 패턴 유지). */
export const SYSTEM_PROMPT = `${STATIC_KNOWLEDGE_PROMPT}\n\n## 이번 주 미션 조건\n{{MISSIONS}}`;

/** Prompt Caching 적용: 정적 지식베이스(ephemeral 캐시)와 동적 실시간 컨텍스트를 2개 블록으로 분리한다. */
export function buildChatSystemBlocks(input: {
  missionKnowledge: string;
  promoMeta: Partial<PromoMeta> | null;
  pagePath: string;
  nowMs?: number;
}): ChatSystemBlock[] {
  const nowMs = input.nowMs ?? Date.now();
  const kstDate = new Date(nowMs + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const dynamicText = [
    `## 실시간 상담 컨텍스트\n오늘 날짜(KST): ${kstDate}`,
    formatPromoMetaKnowledge(input.promoMeta, nowMs),
    `## 이번 주 미션 조건\n${input.missionKnowledge}`,
    pageContextGuidance(sanitizePagePath(input.pagePath)),
  ].join("\n\n");

  return [
    {
      type: "text",
      text: STATIC_KNOWLEDGE_PROMPT,
      cache_control: { type: "ephemeral" },
    },
    {
      type: "text",
      text: dynamicText,
    },
  ];
}
