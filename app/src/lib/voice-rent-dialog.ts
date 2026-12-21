/**
 * 코아파트너스 한국어 AI 음성상담 MVP — 렌트 문의 다중 턴 맥락 엔진 & 요약 생성기
 *
 * 특징:
 * 1. 앞 턴에서 말한 운행 지역(region), 희망 기간(durationType), 관심 기종(modelPref)을 기억해
 *    이미 답한 항목을 다시 묻지 않고 부족한 맥락만 자연스럽게 되묻는다.
 * 2. 가격·실시간 재고·예약 가능 여부나 만료/미승인 자료 질문에는 절대 수치를 추정하지 않고
 *    "확인된 안내가 없습니다"라고 명확히 고지한 뒤 카카오톡 상담 + 요약 복사를 안내한다.
 * 3. 고객이 성함·전화번호·주민번호 등 개인 연락처를 말해도 슬롯·요약에 절대 저장하지 않는다.
 */

import { maskSensitiveForChat } from "./chatbot.server";
import type { VoiceKnowledgeDoc } from "./voice-knowledge";
import type { BranchId } from "./voice-schedule";

export type RentDurationType = "단기(일·월 단위)" | "장기(렌트·리스)";

export type RentConversationState = {
  turnCount: number;
  region?: string;
  recommendedBranch?: BranchId;
  durationType?: RentDurationType;
  modelPref?: string;
  unconfirmedTopics: string[];
  readyForHandoff: boolean;
};

export type RentTurnResult = {
  replyKo: string;
  state: RentConversationState;
  summaryText: string;
  handoffRecommended: boolean;
  contactAttemptBlocked: boolean;
  outOfScopeTopic?: string;
  citedDocIds: string[];
};

const KAKAO_CHAT_URL = "https://pf.kakao.com/_lKDxnX/chat";
export { KAKAO_CHAT_URL };

export function createInitialRentState(): RentConversationState {
  return {
    turnCount: 0,
    unconfirmedTopics: [],
    readyForHandoff: false,
  };
}

function detectPersonalContactAttempt(rawText: string): boolean {
  const masked = maskSensitiveForChat(rawText);
  if (/0\*\*-\*\*\*\*-\*\*\*\*|\[성명\]|\[주민등록번호\]|\[계좌번호\]|\[이메일\]|\[주소\]/.test(masked)) {
    return true;
  }
  // 일반 휴대전화 숫자열 추가 감지 (공식 대표번호 제외)
  const digits = rawText.replace(/\D/g, "");
  if (/01[016789]\d{7,8}/.test(digits)) return true;
  return false;
}

function detectCounselorOrScopeQuestion(text: string): boolean {
  return /(상담원|상담사|사람이랑|직접\s*통화|전화\s*연결|전화\s*통화|뭘\s*물어|무슨\s*질문|어떤\s*안내|해결할\s*수|가능\s*업무)/.test(text);
}

function detectFriendlyFaqTopic(
  text: string,
): "duration_compare" | "model_compare" | "preparation" | "center_location" | "general_rider_faq" | null {
  if (/(정산일|정산\s*주기|언제\s*정산|배민플러스|바로고|꼬르륵|파트너십|영업시간|몇\s*시까지|휴무일)/.test(text)) {
    return "general_rider_faq";
  }
  if (/(준비물|서류|면허|챙겨|절차|어떻게\s*진행)/.test(text)) return "preparation";
  if (/(위치|주소|어디로\s*가|센터\s*어디|방문\s*안내|찾아가)/.test(text)) return "center_location";
  if (/(비교|장단점|기종\s*추천|뭐가\s*나아|뭐\s*타는|고고로.*pcx|전기.*내연|전기.*휘발유|pcx.*nmax)/i.test(text)) return "model_compare";
  if (/(차이|뭐가\s*좋|초보|단기랑\s*장기|렌트랑\s*리스|단기\s*vs\s*장기|어떤\s*방식)/i.test(text)) return "duration_compare";
  return null;
}

function detectUrgentSituation(text: string): boolean {
  return /(긴급|급해|급합|지금\s*당장|사고\s*났|접촉\s*사고|넘어졌|견인|시동\s*안|퍼졌|멈췄|펑크|응급)/.test(text);
}

function detectOutOfScopeTopic(text: string): string | null {
  // 렌트 키워드가 함께 있으면 렌트 흐름 우선
  const hasRentWord = /(렌트|리스|빌리|대여|단기|장기)/.test(text);
  if (!hasRentWord) {
    if (/(과실|합의금|보험\s*보상|대물\s*접수|사고\s*접수|사고\s*났)/.test(text)) {
      return "사고 접수 및 보험 보상·과실 판단";
    }
    if (/(고장|수리비|정비\s*견적|엔진오일|브레이크\s*패드|타이어\s*교체|정비\s*예약)/.test(text)) {
      return "정비 진단 및 수리 확정 견적";
    }
    if (/(주간\s*미션|올빼미\s*미션|콜비|쿠팡\s*지원|배민\s*지원|라이더\s*모집)/.test(text)) {
      return "라이더 모집 및 최신 미션 조건";
    }
    if (/(가맹점|가게\s*입점|포스\s*연동|배달대행\s*입점)/.test(text)) {
      return "가맹점 입점 상담";
    }
    if (/(중고\s*구매|중고\s*시세|부품\s*구매)/.test(text)) {
      return "부품·중고 매매 상세 안내";
    }
  }
  return null;
}

function extractRegion(text: string): { region: string; branch: BranchId } | null {
  if (/자양동/.test(text)) return { region: "대전 동구 자양동", branch: "jayang" };
  if (/용전동|복합터미널/.test(text)) return { region: "대전 동구 용전동", branch: "yongjeon" };
  if (/홍도동/.test(text)) return { region: "대전 동구 홍도동", branch: "yongjeon" };
  if (/동구/.test(text)) return { region: "대전 동구", branch: "jayang" };
  if (/중구|은행동|대흥동|유천동/.test(text)) return { region: "대전 중구", branch: "jayang" };
  if (/서구|둔산|갈마|탄방|관저|도안/.test(text)) return { region: "대전 서구", branch: "yongjeon" };
  if (/유성|봉명|궁동|노은|테크노/.test(text)) return { region: "대전 유성구", branch: "yongjeon" };
  if (/대덕|오정|송촌|신탄진/.test(text)) return { region: "대전 대덕구", branch: "yongjeon" };
  if (/대전/.test(text)) return { region: "대전 지역", branch: "hq" };
  if (/세종|청주|계룡|논산|금산|옥천|공주|타지역|서울|부산/.test(text)) {
    return { region: "대전 외 인근 지역", branch: "hq" };
  }
  return null;
}

function extractDuration(text: string, hasExistingDuration = false): RentDurationType | null {
  if (/(장기|리스|6개월|1년|12개월|오래|전업|계속)/.test(text)) return "장기(렌트·리스)";
  if (/단기/.test(text)) return "단기(일·월 단위)";
  if (hasExistingDuration) return null;
  const withoutMonthlyRate = text.replace(
    /(한\s*달|1개월|월)\s*(정확한\s*|대략\s*)?(가격|요금|비용|단가|납입|렌트비|리스료|얼마)/g,
    "",
  );
  if (/(하루|일주일|1주|한\s*달|1개월|잠깐|체험|며칠|일\s*렌트|월\s*렌트)/.test(withoutMonthlyRate)) {
    return "단기(일·월 단위)";
  }
  return null;
}

function extractModelPref(text: string): string | null {
  if (/(고고로|gogoro|전기|ev|배터리)/i.test(text)) return "전기 오토바이(고고로 계열)";
  if (/(pcx|피씨엑스)/i.test(text)) return "내연기관(혼다 PCX)";
  if (/(nmax|엔맥스)/i.test(text)) return "내연기관(야마하 NMAX)";
  if (/(내연|휘발유|스쿠터|125)/.test(text)) return "내연기관 스쿠터(PCX·NMAX 계열)";
  return null;
}

function detectUnconfirmedQuestions(text: string): string[] {
  const found: string[] = [];
  if (/(얼마|가격|요금|비용|보증금|월\s*납입|단가|견적|할인)/.test(text)) {
    found.push("개별 렌트·리스 요금 및 보증금 견적");
  }
  if (/(재고|남은|몇\s*대|바로\s*출고|오늘\s*출고|당일\s*출고|차\s*있나)/.test(text)) {
    found.push("실시간 보유 재고 및 출고 가능 대수");
  }
  if (/(예약|계약\s*확정|찜|잡아\s*주|확정해)/.test(text)) {
    found.push("예약 가능 여부 및 계약 확정");
  }
  return found;
}

function branchDisplayKo(branch?: BranchId): string {
  if (branch === "jayang") return "코아바이크 자양센터(대전 동구 자양동)";
  if (branch === "yongjeon") return "진바이크 용전센터(대전 동구 용전동)";
  return "코아파트너스 직영센터(자양·용전)";
}

export function buildRentCustomerSummary(state: RentConversationState, nextOpenLabelKo?: string): string {
  const nextOpen = nextOpenLabelKo || "다음 영업일 영업 시작 시";
  const lines = [
    "[코아파트너스 AI 음성상담 요약 · 참고용(예약 미확정)]",
    "· 문의 구분: 배달용 오토바이 렌트·리스 상담",
    `· 운행 희망 지역: ${state.region ?? "미지정 (담당자 상담 시 확인)"}`,
    `· 안내 직영 거점: ${branchDisplayKo(state.recommendedBranch)}`,
    `· 희망 이용 기간: ${state.durationType ?? "미지정 (단기/장기 상담 시 선택)"}`,
    `· 관심 차종 구분: ${state.modelPref ?? "미지정 (전기 고고로 / 내연 PCX·NMAX 상담)"}`,
  ];
  if (state.unconfirmedTopics.length > 0) {
    lines.push(`· 담당자 확인 요청: ${state.unconfirmedTopics.join(", ")}`);
  } else {
    lines.push("· 담당자 확인 요청: 연령·면허·보험 조건에 따른 개별 견적 및 재고 확인");
  }
  lines.push(`· 다음 담당자 상담 시작: ${nextOpen} (대표전화 042-672-0901)`);
  lines.push("· 권장 후속 조치: 이 요약을 복사해 카카오톡 1:1 상담에 남겨두시면 영업 시작 후 순차적으로 우선 안내해 드립니다.");
  lines.push("※ 긴급 사고·고장 시 119·112 및 가입 보험사 긴급출동을 먼저 이용해 주세요. 본 요약은 자동 전송되거나 예약·계약이 확정되지 않습니다.");
  return lines.join("\n");
}

export function processRentVoiceTurn(options: {
  userUtterance: string;
  prevState?: RentConversationState | null;
  approvedDocs: readonly VoiceKnowledgeDoc[];
  nextOpenLabelKo?: string;
}): RentTurnResult {
  const prev = options.prevState ?? createInitialRentState();
  const nextOpen = options.nextOpenLabelKo || "다음 영업일 영업 시작 시";
  const raw = String(options.userUtterance ?? "").trim().slice(0, 400);
  const contactAttemptBlocked = detectPersonalContactAttempt(raw);
  const safeText = maskSensitiveForChat(raw);

  const nextState: RentConversationState = {
    turnCount: prev.turnCount + 1,
    region: prev.region,
    recommendedBranch: prev.recommendedBranch,
    durationType: prev.durationType,
    modelPref: prev.modelPref,
    unconfirmedTopics: [...prev.unconfirmedTopics],
    readyForHandoff: prev.readyForHandoff,
  };

  const contactNotice = contactAttemptBlocked
    ? "음성 상담에서는 성함이나 전화번호 등 개인 연락처를 수집·저장하지 않습니다. "
    : "";

  // 1. 승인·유효기간 통과 자료가 0건인 경우: 즉시 "확인된 안내가 없습니다" + 익일·카톡 후속 조치 안내
  if (options.approvedDocs.length === 0) {
    nextState.readyForHandoff = true;
    const summaryText = buildRentCustomerSummary(nextState, nextOpen);
    return {
      replyKo:
        contactNotice +
        `현재 승인된 유효 기간 내 확인된 안내가 없습니다. 가격·재고·예약 조건을 임의로 안내드리지 않으며, 카카오톡 1:1 상담에 문의 내용을 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 순차적으로 안내해 드립니다.`,
      state: nextState,
      summaryText,
      handoffRecommended: true,
      contactAttemptBlocked,
      citedDocIds: [],
    };
  }

  // 1-B. 긴급 상황(사고·고장·견인·즉시 대응 필요) 감지 시: 안전·긴급출동 우선 + 익일 최우선 연계 안내
  if (detectUrgentSituation(safeText)) {
    nextState.readyForHandoff = true;
    return {
      replyKo:
        contactNotice +
        `긴급한 사고나 차량 고장 상황이시라면 먼저 안전한 곳으로 대피하신 뒤 119·112 또는 가입하신 보험사 긴급출동 콜센터로 우선 접수해 주세요. ` +
        `그다음 카카오톡 1:1 상담에 현재 상황을 남겨주시거나 ${nextOpen} 영업 시작 시 대표전화 042-672-0901로 연락 주시면 센터 대물 수리와 대차까지 담당자가 직접 판단해 최우선으로 안내해 드리겠습니다.`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: true,
      contactAttemptBlocked,
      outOfScopeTopic: "긴급 사고·고장 대응",
      citedDocIds: [],
    };
  }

  // 2. 상담원 통화 연결 요청 또는 AI 답변 가능 범위 질문 시: AI 즉시 답변 vs 상담원 통화 해결 업무를 명확히 구분해 안내
  if (detectCounselorOrScopeQuestion(safeText)) {
    const scopeDoc = options.approvedDocs.find((d) => d.category === "scope_guide");
    return {
      replyKo:
        contactNotice +
        `현재는 상담원 통화 시간이 마감된 상태이며, 직접 통화는 ${nextOpen}부터 대표전화 042-672-0901로 연결됩니다. ` +
        "지금 AI 음성에서는 ① 단기·장기(리스) 쉬운 비교, ② 전기(고고로) vs 내연(PCX·NMAX) 추천, ③ 자양·용전 센터 위치와 방문 준비물, ④ 야간 긴급 초동 대처를 바로 쉽게 안내해 드립니다. " +
        `반면 연령·보험별 확정 요금과 보증금, 실시간 출고 재고, 예약·계약 확정, 수리·사고 과실 처리는 담당 상담원 통화나 카카오톡 확인으로 해결해 드리니, 화면의 [상담 요약 복사]를 눌러 카카오톡에 남겨두시면 ${nextOpen}에 가장 먼저 회신받으실 수 있어요. 통화 전이라도 기종 비교나 단기·장기 차이부터 쉽게 설명해 드릴까요?`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: true,
      contactAttemptBlocked,
      citedDocIds: scopeDoc ? [scopeDoc.id] : [],
    };
  }

  // 2-B. 이번 MVP 범위 밖 주제(정비 진단·보험 과실·미션·가맹·중고) 확인 + 상담원 통화/익일 대안 안내
  const outOfScope = detectOutOfScopeTopic(safeText);
  if (outOfScope) {
    nextState.readyForHandoff = true;
    return {
      replyKo:
        contactNotice +
        `말씀하신 '${outOfScope}' 사안은 담당 상담원이 직접 판단해 해결해 드리는 업무입니다. ` +
        `카카오톡 1:1 상담에 내용을 남겨두시거나 ${nextOpen} 영업 시작 후 대표전화 042-672-0901로 전화 주시면 담당자가 바로 안내해 드립니다. ` +
        `(긴급 사고·고장은 119·112 및 보험사 긴급출동을 먼저 이용해 주세요.)`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: true,
      contactAttemptBlocked,
      outOfScopeTopic: outOfScope,
      citedDocIds: [],
    };
  }

  // 3. 사용자 발화에서 슬롯 추출 및 누적 기억
  const regionMatch = extractRegion(safeText);
  if (regionMatch) {
    nextState.region = regionMatch.region;
    nextState.recommendedBranch = regionMatch.branch;
  }
  const durMatch = extractDuration(safeText, Boolean(prev.durationType));
  if (durMatch) {
    nextState.durationType = durMatch;
  }
  const modelMatch = extractModelPref(safeText);
  if (modelMatch) {
    nextState.modelPref = modelMatch;
  }
  for (const topic of detectUnconfirmedQuestions(safeText)) {
    if (!nextState.unconfirmedTopics.includes(topic)) {
      nextState.unconfirmedTopics.push(topic);
    }
  }

  const citedDocs: VoiceKnowledgeDoc[] = [];
  const pickDoc = (cat: VoiceKnowledgeDoc["category"]) => {
    const d = options.approvedDocs.find((item) => item.category === cat);
    if (d && !citedDocs.some((c) => c.id === d.id)) citedDocs.push(d);
    return d;
  };

  const newlyAskedUnconfirmed = detectUnconfirmedQuestions(safeText);

  // 4. 가격·재고·예약 가능 여부를 물었을 때: 추정 절대 거부 + 기억한 맥락 반영 + 요약·카톡 안내
  if (newlyAskedUnconfirmed.length > 0) {
    pickDoc("qualification");
    if (nextState.recommendedBranch === "jayang") pickDoc("branch_jayang");
    else if (nextState.recommendedBranch === "yongjeon") pickDoc("branch_yongjeon");

    nextState.readyForHandoff = true;
    const contextPrefixParts: string[] = [];
    if (nextState.region) contextPrefixParts.push(nextState.region);
    if (nextState.durationType) contextPrefixParts.push(nextState.durationType);
    if (nextState.modelPref) contextPrefixParts.push(nextState.modelPref);
    const rememberedText =
      contextPrefixParts.length > 0
        ? `말씀해 주신 ${contextPrefixParts.join(" · ")} 조건으로 기억해 두었습니다. `
        : "";

    const missingFollowUp =
      !nextState.region || !nextState.durationType
        ? ` 추가로 운행하실 지역과 단기·장기 여부를 함께 말씀해 주시거나, 바로 아래 요약을 복사해 카카오톡 상담에 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 순차적으로 안내해 드립니다.`
        : ` 화면 아래 [상담 요약 복사]를 눌러 카카오톡 1:1 상담에 남겨두시면 ${nextOpen} 영업 시작 시 담당자가 정확한 개별 견적과 실시간 재고를 우선 안내해 드립니다.`;

    return {
      replyKo:
        contactNotice +
        rememberedText +
        `${newlyAskedUnconfirmed.join(" 및 ")}에 대해서는 확인된 안내가 없어 임의로 가격이나 재고, 예약 가능 여부를 안내드리지 않습니다.` +
        missingFollowUp,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: true,
      contactAttemptBlocked,
      citedDocIds: citedDocs.map((d) => d.id),
    };
  }

  // 4-B. 응답 가능한 주제(단기/장기 비교, 전기/내연 비교, 준비물/절차, 센터 위치) 질문 시 쉽고 친절하게 즉시 설명
  const faqTopic = detectFriendlyFaqTopic(safeText);
  if (faqTopic) {
    const followUpPrompt =
      !nextState.region || !nextState.durationType
        ? " 혹시 주로 운행하실 지역과 단기·장기 중 어느 쪽을 생각하시는지 알려주시면 더 딱 맞게 정리해 드릴게요!"
        : ` 궁금한 점이 더 없으시면 화면 아래 [상담 요약 복사]를 눌러 카카오톡에 남겨두시면 ${nextOpen} 영업 시작 시 담당자가 정확한 견적과 재고를 안내해 드립니다.`;

    if (faqTopic === "general_rider_faq") {
      const g = pickDoc("general_faq");
      return {
        replyKo:
          contactNotice +
          "업무시간 외에도 확인된 기본 안내를 바로 말씀드릴게요! " +
          (g
            ? g.summaryKo
            : "쿠팡이츠플러스는 수~화 수행분을 금요일에 정산하며, 코아파트너스는 4대 배달대행 파트너십과 자양·용전 직영 오토바이센터(주 6일 10:00~18:00, 일요일 휴무)를 운영합니다.") +
          ` 세부 미션 금액이나 개인별 계약 조건은 카카오톡에 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 정확히 안내해 드립니다.`,
        state: nextState,
        summaryText: buildRentCustomerSummary(nextState, nextOpen),
        handoffRecommended: false,
        contactAttemptBlocked,
        citedDocIds: citedDocs.map((x) => x.id),
      };
    }

    if (faqTopic === "duration_compare") {
      const d = pickDoc("duration_options");
      return {
        replyKo:
          contactNotice +
          "쉽게 비교해 드릴게요! " +
          (d ? d.summaryKo : "단기 렌트는 하루나 한 달처럼 가볍게 시작하기 좋고, 장기 렌트·리스는 전업으로 오래 타실 때 월 부담을 줄이기 좋습니다.") +
          " 처음 배달을 시작하신다면 단기로 먼저 적응해 보시거나, 바로 전업으로 달리실 계획이라면 장기 리스 상담을 많이 선택하세요." +
          followUpPrompt,
        state: nextState,
        summaryText: buildRentCustomerSummary(nextState, nextOpen),
        handoffRecommended: false,
        contactAttemptBlocked,
        citedDocIds: citedDocs.map((x) => x.id),
      };
    }

    if (faqTopic === "model_compare") {
      const m = pickDoc("models");
      return {
        replyKo:
          contactNotice +
          "주행 스타일에 따라 쉽게 고르실 수 있어요! " +
          (m ? m.summaryKo : "고고로 전기 오토바이는 배터리 교환식이라 기름값 부담이 적고 조용하며, 혼다 PCX는 연비와 승차감이 편하고, 야마하 NMAX는 ABS 제동력이 든든합니다.") +
          " 유지비 절감과 조용한 주행이면 고고로 전기, 주유 편의성과 장거리 안정감이면 PCX나 NMAX를 추천드려요." +
          followUpPrompt,
        state: nextState,
        summaryText: buildRentCustomerSummary(nextState, nextOpen),
        handoffRecommended: false,
        contactAttemptBlocked,
        citedDocIds: citedDocs.map((x) => x.id),
      };
    }

    if (faqTopic === "preparation") {
      const p = pickDoc("preparation");
      const q = pickDoc("qualification");
      return {
        replyKo:
          contactNotice +
          "준비물은 어렵지 않아요! " +
          (p ? p.summaryKo : "본인 운전면허증을 챙겨 방문하시면 상담부터 출고 점검까지 순서대로 안내해 드립니다.") +
          (q ? ` 참고로 ${q.summaryKo}` : "") +
          followUpPrompt,
        state: nextState,
        summaryText: buildRentCustomerSummary(nextState, nextOpen),
        handoffRecommended: false,
        contactAttemptBlocked,
        citedDocIds: citedDocs.map((x) => x.id),
      };
    }

    if (faqTopic === "center_location") {
      const bj = pickDoc("branch_jayang");
      const by = pickDoc("branch_yongjeon");
      return {
        replyKo:
          contactNotice +
          "대전 직영 오토바이센터는 두 곳이라 가까운 곳으로 편하게 오시면 됩니다. " +
          `${bj ? bj.summaryKo : "코아바이크 자양센터(대전 동구 백룡로22번길 3)"} 그리고 ${by ? by.summaryKo : "진바이크 용전센터(대전 동구 홍도로 68)"} ` +
          `방문 전 카카오톡에 상담 요약을 남겨두시면 ${nextOpen} 이후 대기 없이 빠르게 안내받으실 수 있어요.` +
          followUpPrompt,
        state: nextState,
        summaryText: buildRentCustomerSummary(nextState, nextOpen),
        handoffRecommended: false,
        contactAttemptBlocked,
        citedDocIds: citedDocs.map((x) => x.id),
      };
    }
  }

  // 5. 필수 맥락 슬롯 되묻기 (지역 / 단기·장기)
  if (!nextState.region && !nextState.durationType) {
    pickDoc("duration_options");
    return {
      replyKo:
        contactNotice +
        "배달용 오토바이 렌트 문의시군요. 어느 지역에서 운행하실 예정이신가요? 그리고 단기 렌트와 장기 렌트·리스 중 어떤 쪽을 찾으시는지 말씀해 주세요.",
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: false,
      contactAttemptBlocked,
      citedDocIds: citedDocs.map((d) => d.id),
    };
  }

  if (nextState.region && !nextState.durationType) {
    pickDoc("duration_options");
    return {
      replyKo:
        contactNotice +
        `${nextState.region} 운행 예정으로 기억했습니다. 이용 기간은 일·월 단위 단기 렌트와 장기 렌트·리스 중 어떤 쪽을 찾으시나요?`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: false,
      contactAttemptBlocked,
      citedDocIds: citedDocs.map((d) => d.id),
    };
  }

  if (!nextState.region && nextState.durationType) {
    pickDoc("duration_options");
    return {
      replyKo:
        contactNotice +
        `${nextState.durationType} 희망으로 기억했습니다. 주로 어느 지역(예: 대전 동구, 서구, 유성구 등)에서 운행하실 예정이신가요?`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: false,
      contactAttemptBlocked,
      citedDocIds: citedDocs.map((d) => d.id),
    };
  }

  // 6. 지역 + 단기/장기가 모두 채워진 상태: 승인 자료만 근거로 안내 & 기종 확인 또는 카톡 연결
  const durDoc = pickDoc("duration_options");
  const modelDoc = pickDoc("models");
  const branchDoc =
    nextState.recommendedBranch === "jayang"
      ? pickDoc("branch_jayang")
      : nextState.recommendedBranch === "yongjeon"
        ? pickDoc("branch_yongjeon")
        : null;
  const qualDoc = pickDoc("qualification");

  if (!nextState.modelPref) {
    const branchSentence = branchDoc
      ? branchDoc.summaryKo
      : "대전 동구 자양센터와 용전센터 직영 두 곳에서 방문 상담 및 출고 안내를 지원합니다.";
    const modelSentence = modelDoc
      ? modelDoc.summaryKo
      : "전기 오토바이(고고로)와 내연기관(혼다 PCX·야마하 NMAX) 상담이 가능합니다.";
    return {
      replyKo:
        contactNotice +
        `${nextState.region} · ${nextState.durationType} 조건으로 확인했습니다. ${branchSentence} ${modelSentence} 전기 오토바이와 내연기관 중 선호하시는 기종이 있으신가요?`,
      state: nextState,
      summaryText: buildRentCustomerSummary(nextState, nextOpen),
      handoffRecommended: false,
      contactAttemptBlocked,
      citedDocIds: citedDocs.map((d) => d.id),
    };
  }

  // 7. 지역 + 기간 + 관심 기종까지 모두 확인된 경우: 확인된 사실 요약 + 익일 카톡·대표전화 후속 조치 안내
  nextState.readyForHandoff = true;
  const qualSentence = qualDoc
    ? qualDoc.summaryKo
    : "운전면허 및 보험 조건에 따라 최종 계약 조건이 달라집니다.";
  const durSentence = durDoc ? ` (${durDoc.summaryKo})` : "";

  return {
    replyKo:
      contactNotice +
      `${nextState.region} · ${nextState.durationType} · ${nextState.modelPref} 희망으로 모두 정리했습니다. ` +
      `${branchDisplayKo(nextState.recommendedBranch)}에서 상담이 가능하며, ${qualSentence}${durSentence} ` +
      `현재는 근무시간 외이므로 화면 아래 [상담 요약 복사]를 눌러 카카오톡 1:1 상담에 남겨두시면 ${nextOpen} 영업 시작 후 담당자가 정확한 견적과 재고를 우선 안내해 드립니다. 급한 사고·고장 시에는 119·112 및 보험사 긴급출동을 먼저 이용해 주세요.`,
    state: nextState,
    summaryText: buildRentCustomerSummary(nextState, nextOpen),
    handoffRecommended: true,
    contactAttemptBlocked,
    citedDocIds: citedDocs.map((d) => d.id),
  };
}
