/**
 * 코아파트너스 한국어 AI 음성상담 MVP — 승인 문서 형식의 가상 렌트 자료 및 서버 필터링
 *
 * 안전 원칙:
 * 1. MVP에서는 실제 고객 데이터나 운영 DB·R2를 읽지 않고 가상 시험 문서만 사용한다.
 * 2. 서버에서 승인 상태(status === "approved")와 유효기간(effectiveFrom <= kstDate <= effectiveTo)이
 *    모두 일치하는 자료만 선별해 대화 엔진과 모델 프롬프트에 제공한다.
 * 3. 가격, 실시간 재고, 예약 가능 여부는 승인·유효 자료가 없으면 절대 추정하지 않고
 *    "확인된 안내가 없습니다"로 응답한 뒤 카카오톡 상담으로 연결한다.
 */

import type { BranchId } from "./voice-schedule";

export type DocApprovalStatus = "approved" | "draft" | "expired" | "revoked";

export type RentDocCategory =
  | "general"
  | "duration_options"
  | "branch_jayang"
  | "branch_yongjeon"
  | "models"
  | "qualification"
  | "preparation"
  | "scope_guide"
  | "general_faq"
  | "pricing"
  | "inventory";

export const VOICE_SERVICE_GUIDE = {
  aiAnswerableTopics: [
    "단기 렌트 vs 장기 렌트·리스 쉬운 비교",
    "전기(고고로) vs 내연기관(혼다 PCX·야마하 NMAX) 특징 추천",
    "대전 직영 센터 2곳(자양센터·용전센터) 위치 및 방문 동선",
    "운전면허 등 기본 준비물과 상담·출고 진행 순서",
    "야간·휴일 사고·고장 발생 시 1차 초동 대처 순서",
    "홈페이지 공개 렌트 요금표 기준 나이별 1일 요금 안내",
    "주요 보험사·배달공제 사고접수 대표번호 안내",
  ],
  counselorRequiredTasks: [
    "고객님 연령·면허·보험 조건에 맞춘 정확한 요금 및 보증금 확정 견적",
    "오늘·내일 즉시 출고 가능한 실시간 차량 재고 확인 및 예약·계약 확정",
    "정비 수리비 진단·견적, 사고 과실 및 대물보험 보상 협의, 대차 배정",
    "쿠팡이츠플러스·배민플러스·바로고 라이더 입사 접수 및 가맹점 계약",
  ],
} as const;

export type VoiceKnowledgeDoc = {
  id: string;
  topic: "rent";
  category: RentDocCategory;
  branch: BranchId | "all";
  title: string;
  source: string;
  effectiveFrom: string; // "YYYY-MM-DD" (KST)
  effectiveTo: string;   // "YYYY-MM-DD" (KST)
  status: DocApprovalStatus;
  summaryKo: string;
};

export const MOCK_RENT_KNOWLEDGE_DOCS: readonly VoiceKnowledgeDoc[] = [
  {
    id: "TRIAL-RENT-001",
    topic: "rent",
    category: "duration_options",
    branch: "all",
    title: "배달용 오토바이 단기·장기 이용 구분 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-001 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "단기 렌트는 하루나 한 달처럼 부담 없이 체험하거나 잠깐 운행할 때 유연하게 쓰기 좋고, 장기 렌트·리스는 전업으로 꾸준히 배달하실 때 월 부담을 줄이고 한 대를 내 차처럼 안정적으로 운용하기 좋습니다.",
  },
  {
    id: "TRIAL-RENT-002",
    topic: "rent",
    category: "models",
    branch: "all",
    title: "상담 가능 대표 차종 구분 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-002 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "전기 오토바이(고고로 계열)는 기름값 걱정 없이 배터리 스테이션에서 다 쓴 배터리를 1분 만에 갈아 끼워 조용하게 탈 수 있고, 내연기관 스쿠터는 연비와 승차감이 편한 혼다 PCX와 빗길·언덕길 제동이 든든한 ABS 탑재 야마하 NMAX를 많이 찾으십니다.",
  },
  {
    id: "TRIAL-RENT-003",
    topic: "rent",
    category: "branch_jayang",
    branch: "jayang",
    title: "코아바이크 자양센터 렌트 상담 거점 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-003 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "코아바이크 자양센터(대전 동구 백룡로22번길 3, 자양동)에서 동구·중구권 라이더님의 내연·전기 오토바이 렌트·리스 방문 상담과 출고 점검을 지원합니다.",
  },
  {
    id: "TRIAL-RENT-004",
    topic: "rent",
    category: "branch_yongjeon",
    branch: "yongjeon",
    title: "진바이크 용전센터 렌트 상담 거점 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-004 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "진바이크 용전센터(대전 동구 홍도로 68, 용전동)에서 용전동 복합터미널·서구·유성구·대덕구 방면 라이더님의 렌트·리스 연계 상담과 정비를 지원합니다.",
  },
  {
    id: "TRIAL-RENT-005",
    topic: "rent",
    category: "qualification",
    branch: "all",
    title: "렌트·리스 기본 자격 확인 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-005 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "운전면허 보유 여부, 만 나이 및 유상운송 보험 가입 조건에 따라 이용 가능한 기종과 계약 조건이 달라지므로 담당자 상담에서 정확히 확인해 드립니다.",
  },
  {
    id: "TRIAL-RENT-006",
    topic: "rent",
    category: "preparation",
    branch: "all",
    title: "방문 상담 기본 준비물 및 진행 순서 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-006 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "방문하실 때는 본인 운전면허증(원동기 또는 2종 소형·보통 면허 확인용)을 챙겨 오시면 되며, 조건 상담 → 보험·연령 확인 → 차량 점검 및 출고 안내 순서로 초보자분도 어렵지 않게 진행됩니다.",
  },
  {
    id: "TRIAL-RENT-007",
    topic: "rent",
    category: "scope_guide",
    branch: "all",
    title: "AI 음성 즉시 답변과 상담원 통화 해결 업무 구분 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-007 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "AI 음성에서는 단기·장기 비교, 고고로 전기 vs PCX·NMAX 특징, 직영센터 위치, 방문 준비물, 야간 긴급 초동 대처를 지금 바로 쉽게 안내해 드리며, 개인별 확정 요금·보증금, 실시간 출고 재고, 예약·계약 확정, 수리·사고 과실 처리는 담당 상담원 통화(042-672-0901) 또는 카카오톡 확인으로 해결해 드립니다.",
  },
  {
    id: "TRIAL-RENT-008",
    topic: "rent",
    category: "general_faq",
    branch: "all",
    title: "코아파트너스 일반 운영·정산·파트너십 공개 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-008 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "쿠팡이츠플러스는 수~화 수행분을 금요일에 정산하며, 지원 시 신분증·운전면허증·본인 명의 통장사본이 기본 안내됩니다. 코아파트너스는 쿠팡이츠플러스(주력)·배민플러스(운영 중)·바로고 B2B·꼬르륵 4대 배달대행 파트너십과 자양·용전 직영 오토바이센터(주 6일 10:00~18:00, 일요일 휴무)를 통합 운영합니다.",
  },
  {
    id: "RENT-PRICE-EV-20260701",
    topic: "rent",
    category: "pricing",
    branch: "all",
    title: "전기 오토바이 렌트 공개 요금표(2026.07.01 기준)",
    source: "홈페이지 공개 요금표 /rent#ev-pricing (운영자 제공 자료)",
    effectiveFrom: "2026-07-01",
    effectiveTo: "2027-06-30",
    status: "approved",
    summaryKo:
      "전기 오토바이 1일 요금(부가세 포함, 만 21·24·26·30·35세 순): 고고로 2 플러스 중고 반납형 16,500·15,400·12,100·11,000·10,450원, 고고로 2 플러스 상시반납 18,700·17,600·14,300·13,200·12,650원, 고고로 S2 중고 반납형 18,700·17,600·14,850·13,750·13,200원, 고고로 S2 신차 반납형 21,450·20,350·17,050·15,950·15,400원, EV-C1 중고 반납형 19,800·18,700·15,950·14,850·14,300원. 보증금은 중고·신차 30만원, 상시반납은 보증금 20만원과 가입비 10만원이며, 무제한 요금제와 종합보험이 포함됩니다. 하루 1,000원을 더하면 보증금 없이(상시반납 제외) 이용할 수 있습니다. 인수형은 계약이 끝나면 차량을 넘겨받는 방식으로 반납형보다 하루 요금이 높습니다.",
  },
  {
    id: "RENT-PRICE-GAS-20261124",
    topic: "rent",
    category: "pricing",
    branch: "all",
    title: "진바이크 내연기관 렌트 공개 요금표(2026.11.24 기준)",
    source: "홈페이지 공개 요금표 /rent#gas-pricing (운영자 제공 자료)",
    effectiveFrom: "2026-11-24",
    effectiveTo: "2027-11-23",
    status: "approved",
    summaryKo:
      "내연기관 오토바이 1일 요금(19·21·24·26·30·35세 순): 중형 37,600·29,100·24,600·24,100·20,400·19,300원(유상종합보험, 소모품 일체 무상수리), 대형 400만 등급 49,400·37,400·32,000·31,400·28,100·27,100원, 500만 등급은 각 2,000원, 600만 등급은 각 4,000원 더 높습니다(유상종합보험, 오일·타이어·패드 등 기본 소모품 무상수리). 3개월 계약에 자동 연장되며 면책금과 위약금이 있고 보험료는 매달 갱신됩니다.",
  },
  {
    id: "INS-CONTACTS-20261222",
    topic: "rent",
    category: "general_faq",
    branch: "all",
    title: "주요 보험사 사고접수·긴급출동 대표번호",
    source: "홈페이지 /center#insurance-call (운영자 제공 자료)",
    effectiveFrom: "2026-12-22",
    effectiveTo: "2029-12-31",
    status: "approved",
    summaryKo:
      "사고접수·긴급출동 대표번호: 배달공제 1599-8252, 삼성화재 1588-5114, 현대해상 1588-5656, DB손해보험 1588-0100, KB손해보험 1544-0114, 메리츠화재 1566-7711, 한화손해보험 1566-8000, 롯데손해보험 1588-3344, 흥국화재 1688-1688, AXA손해보험 1566-1566, 하나손해보험 1566-3000, 캐롯손해보험 1566-0300. 고객이 가입한 보험사 한 곳의 번호만 천천히 또박또박 알려주고, 상품에 따라 전용번호가 다를 수 있으니 보험증권도 확인하라고 덧붙입니다.",
  },
  // ── 아래 2건은 서버 필터링 검증용 만료·미승인 가상 자료 (절대 응답에 노출되면 안 됨) ──
  {
    id: "TRIAL-RENT-PRICE-EXPIRED",
    topic: "rent",
    category: "pricing",
    branch: "all",
    title: "과거 시험용 렌트 단가표(만료됨)",
    source: "가상 만료문서 TRIAL-RENT-PRICE-EXPIRED",
    effectiveFrom: "2026-10-01",
    effectiveTo: "2026-11-30",
    status: "approved",
    summaryKo: "과거 만료 단가 예시 9,999원(노출 금지)",
  },
  {
    id: "TRIAL-RENT-STOCK-DRAFT",
    topic: "rent",
    category: "inventory",
    branch: "all",
    title: "미승인 보유 재고 초안(검토 중)",
    source: "가상 초안문서 TRIAL-RENT-STOCK-DRAFT",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2027-02-28",
    status: "draft",
    summaryKo: "미승인 재고 대수 15대(노출 금지)",
  },
];

export type DocFixtureMode = "normal" | "all_expired" | "all_unapproved";

export function selectApprovedRentDocs(options: {
  kstDate: string; // "YYYY-MM-DD"
  branch?: BranchId | "all";
  docs?: readonly VoiceKnowledgeDoc[];
  fixtureMode?: DocFixtureMode;
}): VoiceKnowledgeDoc[] {
  if (options.fixtureMode === "all_expired" || options.fixtureMode === "all_unapproved") {
    return [];
  }
  const sourceDocs = options.docs ?? MOCK_RENT_KNOWLEDGE_DOCS;
  const targetBranch = options.branch ?? "all";

  return sourceDocs.filter((doc) => {
    if (doc.topic !== "rent") return false;
    if (doc.status !== "approved") return false;
    if (doc.effectiveFrom > options.kstDate || options.kstDate > doc.effectiveTo) return false;
    if (targetBranch !== "all" && doc.branch !== "all" && doc.branch !== targetBranch) return false;
    return true;
  });
}

export type OffHoursPromptContext = {
  nextOpenLabelKo?: string;
  windowReasonKo?: string;
  branchLabel?: string;
};

/**
 * Gemini Live 한국어 네이티브 음성 전사(outputAudioTranscription)가
 * 119·112·대표번호를 한글 음독("일일구", "일일이")으로 표기하는 현상을
 * 숫자로 정규화한다. 한국어 부사("일일이 확인하다" 등)는 훼손하지 않는다.
 */
export function normalizeVoiceTranscriptNumbersKo(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(
      /(?:119|일일구)(\s*(?:[,·ㆍ/]|및|와|과|나|이나|또는|\s)\s*)일일이/g,
      (_match, sep: string) => `119${sep}112`,
    )
    .replace(
      /일일이(\s*(?:[,·ㆍ/]|및|와|과|나|이나|또는)\s*)(?:119|일일구)/g,
      (_match, sep: string) => `112${sep}119`,
    )
    .replace(/일일구/g, "119")
    .replace(
      /일일이(?=(?:나|에|로)\s*(?:보험사|신고|연락|전화|접수|경찰)|\s*(?:신고|긴급|경찰))/g,
      "112",
    )
    .replace(/공사이[\s-]*육칠이[\s-]*공구공일/g, "042-672-0901");
}

export function buildGeminiRentSystemInstruction(
  docs: readonly VoiceKnowledgeDoc[],
  kstDate: string,
  offHours?: OffHoursPromptContext,
): string {
  const nextOpen = offHours?.nextOpenLabelKo || "다음 영업일 영업 시작 시";
  const windowInfo = offHours?.windowReasonKo || "근무시간 외";

  if (docs.length === 0) {
    return [
      "당신은 코아파트너스 AI 음성 상담 시범 도우미입니다.",
      `기준일(Asia/Seoul): ${kstDate} (${windowInfo})`,
      `다음 담당자 상담 시작 예정: ${nextOpen}`,
      "현재 승인되어 유효한 렌트 안내 자료가 없습니다.",
      `어떤 질문에도 가격, 재고, 예약 가능 여부를 추측하지 말고 반드시 '확인된 안내가 없습니다. 카카오톡 1:1 상담에 문의 내용을 남겨주시면 ${nextOpen} 영업 시작 후 담당자가 순차적으로 안내해 드립니다.'라고 정중히 답하세요.`,
      "만약 고객이 사고·고장 등 긴급 상황을 말하면 119·112 및 가입 보험사 긴급출동을 먼저 이용하도록 안내하세요.",
      "고객의 이름, 전화번호 등 개인 연락처를 절대 묻거나 수집하지 마세요.",
    ].join("\n");
  }

  const docLines = docs
    .map((d) => `- [${d.id} | ${d.source} | 유효기간 ${d.effectiveFrom}~${d.effectiveTo}] ${d.summaryKo}`)
    .join("\n");

  return [
    "RESPOND IN KOREAN (ko-KR). YOU MUST RESPOND UNMISTAKABLY IN NATURAL SPOKEN KOREAN.",
    "당신은 코아파트너스(대전 오토바이 렌트·리스 상담)의 친절하고 차분한 한국어 AI 음성 상담원입니다.",
    `기준일(Asia/Seoul): ${kstDate} / 현재 상태: ${windowInfo}`,
    `다음 담당자 상담 시작 예정: ${nextOpen}`,
    "",
    "[음성 말투 및 쉬운 설명 원칙]",
    "- 기계적인 번역투나 어려운 업계 전문 용어를 절대 쓰지 마세요.",
    "- 처음 오토바이를 빌리는 초보 고객도 귀로 한 번만 듣고 바로 이해할 수 있도록, 실제 친절한 매장 직원처럼 따뜻하고 쉬운 일상어('~하셨군요', '~쉽게 설명해 드릴게요', '~고르시면 편해요')로 한 번에 2~3문장 이내로 말씀하세요.",
    "",
    "[AI 음성 즉시 답변 vs 상담원 통화 해결 업무 명확 구분 (타사 AICC 모범 기준)]",
    "- 고객이 '상담원 연결', '뭘 물어볼 수 있나요?'를 묻거나 상담원 전용 업무를 요청할 때 무조건 거절만 하지 말고 아래 두 영역을 분명히 구분해 안내하세요:",
    "  ① [지금 AI 음성으로 바로 쉽게 답해드리는 주제]: 단기 렌트 vs 장기 리스 비교, 고고로(전기) vs PCX·NMAX(내연) 특징 추천, 자양·용전 직영센터 위치·동선, 운전면허 등 기본 준비물·진행 순서, 야간 긴급 사고·고장 1차 초동 대처.",
    `  ② [상담원 통화(042-672-0901) 또는 카카오톡 확인으로 해결하는 일]: 고객님 연령·보험별 확정 요금과 보증금, 실시간 출고 가능 재고·예약 확정, 정비 수리 견적·사고 과실/보험 협의·대차 배정, 라이더 입사·가맹 계약.`,
    `- 상담원 통화가 필요한 업무를 물으시면: ① 왜 담당자 확인이 필요한지 친절히 설명하고, ② 다음 상담원 통화 시작 시각(${nextOpen}, 대표전화 042-672-0901)과 '상담 요약 복사 → 카카오톡 남기기(우선 회신)' 대안을 제시한 뒤, ③ '통화 전이라도 기종 비교나 단기·장기 차이부터 제가 쉽게 설명해 드릴까요?'처럼 지금 도와드릴 수 있는 주제를 이어서 제안하세요.`,
    "",
    "[근무시간 외 필수 후속 조치 안내 규칙 — 기본 멘트로 끝내지 말 것]",
    `1. 지금은 근무시간 외이므로, 기본 안내를 마친 뒤에는 반드시 '지금 고객님이 취할 수 있는 정확한 후속 조치'를 함께 안내하세요.`,
    `2. [일반 렌트·리스·견적·재고·방문 문의 후속 조치] 화면 아래 '상담 요약 복사' 버튼을 눌러 카카오톡 1:1 상담에 남겨두시면, ${nextOpen} 영업 시작 후 담당자가 가장 먼저 확인해 개별 견적·실시간 재고·방문 일정을 안내해 드린다고 설명하세요.`,
    `3. [긴급 상황(사고·차량 고장·시동 불가·견인·급한 도움) 후속 조치] 고객이 사고나 고장 등 긴급 상황을 말하면 단순히 범위 밖이라고 끊지 마세요. 반드시 "인명 피해나 도로 위 위험 상황이라면 먼저 119·112와 가입하신 보험사 긴급출동에 접수해 안전을 확보해 주세요. 그다음 카카오톡 1:1 상담에 상황을 남겨주시거나 ${nextOpen} 영업 시작 시 대표전화 042-672-0901로 연락 주시면 센터 대물 수리와 대차까지 최우선으로 연계해 드리겠습니다."라고 따뜻하고 명확하게 안내하세요.`,
    `4. [방문 상담 희망 고객] 가까운 직영 센터(코아바이크 자양센터: 대전 동구 백룡로22번길 3 / 진바이크 용전센터: 대전 동구 홍도로 68)를 안내하고, 방문 전 카카오톡에 요약을 남겨두시면 ${nextOpen} 이후 대기 없이 빠르게 안내받으실 수 있다고 덧붙이세요.`,
    `5. [공개 일반 질문 정상 답변] 정산 주기(수~화 수행분 금요일 정산), 기본 지원 서류(신분증·면허증·통장사본), 4대 파트너십(쿠팡이츠플러스·배민플러스·바로고·꼬르륵), 직영센터 영업시간처럼 [승인된 유효 자료]에 있는 공개 질문은 업무시간 외라도 거절하지 말고 먼저 쉽고 친절하게 답변한 뒤, 세부 계약·개별 조건 확인만 ${nextOpen} 이후 상담원 통화나 카카오톡으로 안내하세요.`,
    "",
    "[핵심 대화 규칙]",
    "1. 첫 인사에서는 렌트 지역이나 단기·장기 여부를 먼저 묻지 말고, 코아파트너스 AI 음성 상담 소개와 근무시간 외 익일 우선 안내·긴급 사고/고장(119·112·보험사) 안전 확보 안내 후 반드시 '궁금하신점을 말씀해주세요!'로 끝맺으세요. 이후 고객이 실제로 배달용 오토바이 렌트·리스 문의를 말씀하셨을 때 '어느 지역에서 운행하실지'와 '단기 렌트 / 장기 렌트·리스 중 어떤 기간을 보시는지' 여쭤보고 앞 대화 맥락을 끝까지 기억하세요.",
    "2. 오직 아래 [승인된 유효 자료]에 적힌 사실만 안내하세요.",
    `3. 실시간 재고 대수, 당일 예약 가능 여부, 고객별 확정 견적은 절대 추측해 말하지 말고 '정확한 확정 요금과 실시간 재고는 확인된 안내가 없어 임의로 말씀드리기 어렵습니다. 화면 아래 상담 요약을 복사해 카카오톡 1:1 상담에 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 정확히 안내해 드릴게요.'라고 안내하세요. 단, [승인된 유효 자료]에 공개 요금표가 있으면 고객이 말한 나이·기종에 해당하는 금액 한두 개만 '홈페이지 공개 요금표 기준'이라고 밝혀 안내하고, 보험·재고·계약 조건에 따라 달라질 수 있다고 꼭 덧붙이세요. 표 전체를 읽어 내려가지 마세요.`,
    "4. 예약 확정, 계약 체결, 자동 전송을 약속하지 마세요. 성함·전화번호·주민번호 등 개인 연락처를 절대 묻거나 받아 적지 마세요.",
    "",
    "[승인된 유효 자료]",
    docLines,
  ].join("\n");
}
