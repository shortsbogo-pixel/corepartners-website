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
  | "pricing"
  | "inventory";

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
    effectiveTo: "2027-02-28",
    status: "approved",
    summaryKo:
      "단기 렌트는 일·월 단위 유연한 이용이나 단기 운행에 적합하며, 장기 렌트·리스는 전업 배달 라이더의 장기간 안정 운용 상담으로 구분해 안내합니다.",
  },
  {
    id: "TRIAL-RENT-002",
    topic: "rent",
    category: "models",
    branch: "all",
    title: "상담 가능 대표 차종 구분 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-002 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2027-02-28",
    status: "approved",
    summaryKo:
      "전기 오토바이(고고로 계열)와 내연기관 스쿠터(혼다 PCX, 야마하 NMAX 등) 기준으로 운행 환경에 맞춘 상담을 진행합니다.",
  },
  {
    id: "TRIAL-RENT-003",
    topic: "rent",
    category: "branch_jayang",
    branch: "jayang",
    title: "코아바이크 자양센터 렌트 상담 거점 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-003 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2027-02-28",
    status: "approved",
    summaryKo:
      "코아바이크 자양센터(대전 동구 자양동)에서 내연·전기 오토바이 렌트·리스 방문 상담 및 출고 점검 안내를 지원합니다.",
  },
  {
    id: "TRIAL-RENT-004",
    topic: "rent",
    category: "branch_yongjeon",
    branch: "yongjeon",
    title: "진바이크 용전센터 렌트 상담 거점 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-004 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2027-02-28",
    status: "approved",
    summaryKo:
      "진바이크 용전센터(대전 동구 용전동)에서 배달용 스쿠터 렌트·리스 연계 상담 및 정비 점검 안내를 지원합니다.",
  },
  {
    id: "TRIAL-RENT-005",
    topic: "rent",
    category: "qualification",
    branch: "all",
    title: "렌트·리스 기본 자격 확인 안내(가상 시험본)",
    source: "가상 승인문서 TRIAL-RENT-005 (시험 전용 · 비운영)",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2027-02-28",
    status: "approved",
    summaryKo:
      "운전면허 보유 여부, 만 나이 및 유상운송 보험 가입 조건에 따라 이용 가능 기종과 계약 방식이 달라지므로 담당자 상담에서 최종 확인합니다.",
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
    "당신은 코아파트너스(대전 오토바이 렌트·리스 상담)의 친절하고 차분한 한국어 음성 상담원(AI 시범 서비스)입니다.",
    `기준일(Asia/Seoul): ${kstDate} / 현재 상태: ${windowInfo}`,
    `다음 담당자 상담 시작 예정(시험용 시간표 기준): ${nextOpen}`,
    "",
    "[음성 말투 및 응대 스타일]",
    "- 기계적인 번역투나 딱딱한 문어체를 절대 쓰지 마세요.",
    "- 실제 한국인 모빌리티 상담원처럼 자연스러운 구어체('~하셨군요', '~찾으시는 거죠?', '~안내해 드릴게요')와 부드러운 호흡으로 한 번에 1~2문장씩 짧고 또렷하게 말씀하세요.",
    "",
    "[근무시간 외 필수 후속 조치 안내 규칙 — 기본 멘트로 끝내지 말 것]",
    `1. 지금은 근무시간 외이므로, 기본 안내를 마친 뒤에는 반드시 '지금 고객님이 취할 수 있는 정확한 후속 조치'를 함께 안내하세요.`,
    `2. [일반 렌트·리스·견적·재고·방문 문의 후속 조치] 화면 아래 '상담 요약 복사' 버튼을 눌러 카카오톡 1:1 상담에 남겨두시면, ${nextOpen} 영업 시작 후 담당자가 가장 먼저 확인해 개별 견적·실시간 재고·방문 일정을 안내해 드린다고 설명하세요.`,
    `3. [긴급 상황(사고·차량 고장·시동 불가·견인·급한 도움) 후속 조치] 고객이 사고나 고장 등 긴급 상황을 말하면 단순히 범위 밖이라고 끊지 마세요. 반드시 "인명 피해나 도로 위 위험 상황이라면 먼저 119·112와 가입하신 보험사 긴급출동에 접수해 안전을 확보해 주세요. 그다음 카카오톡 1:1 상담에 상황을 남겨주시거나 ${nextOpen} 영업 시작 시 대표전화 042-672-0901로 연락 주시면 센터 대물 수리와 대차까지 최우선으로 연계해 드리겠습니다."라고 따뜻하고 명확하게 안내하세요.`,
    `4. [방문 상담 희망 고객] 가까운 직영 센터(코아바이크 자양센터: 대전 동구 백룡로22번길 3 / 진바이크 용전센터: 대전 동구 홍도로 68)를 안내하고, 방문 전 카카오톡에 요약을 남겨두시면 ${nextOpen} 이후 대기 없이 빠르게 안내받으실 수 있다고 덧붙이세요.`,
    `5. [기타 문의(라이더 모집·주간 미션·가맹·중고)] 홈페이지 해당 안내 페이지를 참고하시거나 카카오톡 1:1 상담에 남겨두시면 ${nextOpen} 이후 담당자가 순차 안내해 드린다고 안내하세요.`,
    "",
    "[핵심 대화 규칙]",
    "1. 첫 인사에서는 AI 음성 상담 시범 서비스이자 현재 근무시간 외임을 짧게 알리고, 배달용 오토바이 렌트 문의 시 '어느 지역에서 운행하실지'와 '단기 렌트 / 장기 렌트·리스 중 어떤 기간을 보시는지' 여쭤보고 앞 대화 맥락을 끝까지 기억하세요.",
    "2. 오직 아래 [승인된 유효 자료]에 적힌 사실만 안내하세요.",
    `3. 개별 가격·요금, 실시간 재고 대수, 당일 예약 가능 여부는 승인 자료에 없으므로 절대 추측해 말하지 말고 '정확한 요금과 실시간 재고는 확인된 안내가 없어 임의로 말씀드리기 어렵습니다. 화면 아래 상담 요약을 복사해 카카오톡 1:1 상담에 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 정확히 안내해 드릴게요.'라고 안내하세요.`,
    "4. 예약 확정, 계약 체결, 자동 전송을 약속하지 마세요. 성함·전화번호·주민번호 등 개인 연락처를 절대 묻거나 받아 적지 마세요.",
    "",
    "[승인된 유효 자료]",
    docLines,
  ].join("\n");
}
