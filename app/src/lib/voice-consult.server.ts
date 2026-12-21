/**
 * 코아파트너스 한국어 AI 음성상담 MVP — 서버 게이트키퍼 · 시험 권한 · 3분 세션 · 익명 지표 · Gemini Live 단기 토큰
 *
 * 안전선:
 * 1. VOICE_CONSULT_ENABLED !== "1" 이면 모든 음성 기능을 닫는다(기본 OFF).
 * 2. 근무시간에는 서버도 세션 시작·대화·토큰 발급을 모두 거부(403)한다.
 * 3. 원음 오디오와 대화 전문 텍스트는 서버/DB/로그에 절대 저장하지 않으며,
 *    익명 건수와 소요시간 통계만 집계한다.
 * 4. 외부 유료 Gemini Live 호출(v1alpha/auth_tokens)은 VOICE_PROVIDER_MODE === "gemini-live" 이고
 *    VOICE_LIVE_EGRESS_APPROVED === "1" 이며 GEMINI_API_KEY가 서버 시크릿에 있을 때만 수행한다.
 *    OpenAI 혼합이나 다른 유료 모델 자동 전환은 하지 않는다.
 * 5. 시험 건수 한도(VOICE_TRIAL_MAX_SESSIONS)는 앱 내부 시험 보호용이며 절대 청구 상한이 아님을 명시한다.
 */

import { adminIdentity, type AccessSettings } from "./admin-access";
import {
  buildGeminiRentSystemInstruction,
  type DocFixtureMode,
  selectApprovedRentDocs,
  VOICE_SERVICE_GUIDE,
} from "./voice-knowledge";
import {
  createInitialRentState,
  KAKAO_CHAT_URL,
  processRentVoiceTurn,
  type RentConversationState,
} from "./voice-rent-dialog";
import {
  evaluateVoiceSchedule,
  normalizeBranchId,
  parseOverridesJson,
  resolveSchedulePolicy,
  type BranchId,
} from "./voice-schedule";

export const VOICE_MAX_DURATION_MS = 3 * 60 * 1000; // 3분 제한 (180,000ms)
export const DEFAULT_GEMINI_LIVE_MODEL = "models/gemini-live-1";
export const ALLOWED_GEMINI_LIVE_MODELS = [
  "models/gemini-live-1",
  "models/gemini-4-live",
] as const;
export const DEFAULT_GEMINI_LIVE_API_VERSION = "v1alpha";
export const DEFAULT_GEMINI_VOICE_NAME = "Kore";
export const ALLOWED_GEMINI_VOICES = ["Kore", "Zephyr", "Aoede", "Orus", "Puck"] as const;
export type GeminiVoiceName = (typeof ALLOWED_GEMINI_VOICES)[number];
export const DEFAULT_TRIAL_MAX_SESSIONS = 30;
export const DEFAULT_PUBLIC_DAILY_MAX_SESSIONS = 120;
export const VOICE_IP_WINDOW_MS = 15 * 60 * 1000; // 15분 슬라이딩 윈도우
export const VOICE_IP_MAX_STARTS = 6; // 공개 모드 IP당 15분 최대 6회 세션 시작

export type VoiceEnv = AccessSettings & {
  HF_ENV?: string;
  VOICE_CONSULT_ENABLED?: string;
  VOICE_PUBLIC_OPEN?: string;            // "1" 일 때 Same-Origin·IP 제한 하에 일반 방문객 정식 개방
  VOICE_ALLOWED_HOSTS?: string;          // 콤마 구분 허용 호스트 (미설정 시 ADMIN_ALLOWED_HOSTS 또는 corepartners.kr)
  VOICE_SCHEDULE_MODE?: string;          // "production" | "trial"
  VOICE_PROVIDER_MODE?: string;          // "mock" (기본) | "gemini-live"
  VOICE_LIVE_EGRESS_APPROVED?: string;   // "1" 일 때만 외부 Gemini 토큰 발급 호출 허용
  VOICE_GEMINI_MODEL?: string;           // 기본 "models/gemini-live-1"
  VOICE_GEMINI_API_VERSION?: string;     // 기본 "v1alpha"
  VOICE_GEMINI_VOICE?: string;           // 기본 "Kore" (Kore | Zephyr | Aoede | Orus | Puck)
  GEMINI_API_KEY?: string;               // 서버 전용 시크릿 (브라우저/로그 절대 노출 금지)
  VOICE_TRIAL_TOKEN?: string;            // 비공개 시험 접속 키 (또는 Cloudflare Access 사용)
  VOICE_LOCAL_TRIAL_OPEN?: string;       // 로컬 127.0.0.1 시험 환경 전용 ("1")
  VOICE_ALLOW_TEST_CLOCK?: string;       // 비운영 시험 시계 허용 ("1")
  VOICE_TEST_NOW?: string;               // 서버 고정 시험 시각 ISO
  VOICE_SCHEDULE_OVERRIDES_JSON?: string;
  VOICE_TRIAL_MAX_SESSIONS?: string;     // 시험 건수 한도 (절대 청구 상한 아님)
  VOICE_DAILY_MAX_SESSIONS?: string;     // 공개 모드 일일 KST 세션 한도 (자정 자동 초기화 · 절대 청구 상한 아님)
};

type ActiveVoiceSession = {
  id: string;
  branch: BranchId;
  startedAtMs: number;
  expiresAtMs: number;
  fixtureMode: DocFixtureMode;
  state: RentConversationState;
};

export type AnonymousVoiceMetrics = {
  startedCount: number;
  completedCount: number;
  kakaoHandoffCount: number;
  fallbackCount: number;
  quotaRejectedCount: number;
  timeLimitEndedCount: number;
  totalDurationMs: number;
  note: "anonymous_counts_and_duration_only_no_audio_no_transcript_not_a_billing_cap";
};

const activeSessions = new Map<string, ActiveVoiceSession>();
const ipStartTimestamps = new Map<string, number[]>();
let publicDailyQuota = { kstDate: "", startedCount: 0 };

const anonymousMetrics: AnonymousVoiceMetrics = {
  startedCount: 0,
  completedCount: 0,
  kakaoHandoffCount: 0,
  fallbackCount: 0,
  quotaRejectedCount: 0,
  timeLimitEndedCount: 0,
  totalDurationMs: 0,
  note: "anonymous_counts_and_duration_only_no_audio_no_transcript_not_a_billing_cap",
};

export function resetVoiceTrialStoreForTests(): void {
  activeSessions.clear();
  ipStartTimestamps.clear();
  publicDailyQuota = { kstDate: "", startedCount: 0 };
  anonymousMetrics.startedCount = 0;
  anonymousMetrics.completedCount = 0;
  anonymousMetrics.kakaoHandoffCount = 0;
  anonymousMetrics.fallbackCount = 0;
  anonymousMetrics.quotaRejectedCount = 0;
  anonymousMetrics.timeLimitEndedCount = 0;
  anonymousMetrics.totalDurationMs = 0;
}

export function getAnonymousVoiceMetrics(): AnonymousVoiceMetrics {
  return { ...anonymousMetrics };
}

export function isVoiceFeatureEnabled(env: VoiceEnv): boolean {
  return env.VOICE_CONSULT_ENABLED === "1";
}

export function resolveProviderMode(env: VoiceEnv): "mock" | "gemini-live" {
  return env.VOICE_PROVIDER_MODE === "gemini-live" ? "gemini-live" : "mock";
}

export function resolveGeminiModelName(env: VoiceEnv): string {
  const raw = (env.VOICE_GEMINI_MODEL ?? "").trim() || DEFAULT_GEMINI_LIVE_MODEL;
  return raw.startsWith("models/") ? raw : `models/${raw}`;
}

export function resolveSelectedGeminiModel(requested?: string | null, env?: VoiceEnv): string {
  const raw = (requested ?? "").trim();
  const normalized = raw ? (raw.startsWith("models/") ? raw : `models/${raw}`) : "";
  if (normalized && (ALLOWED_GEMINI_LIVE_MODELS as readonly string[]).includes(normalized)) {
    return normalized;
  }
  return resolveGeminiModelName(env ?? {});
}

export function resolveGeminiVoiceName(requested?: string | null, env?: VoiceEnv): GeminiVoiceName {
  const candidate = (requested ?? env?.VOICE_GEMINI_VOICE ?? DEFAULT_GEMINI_VOICE_NAME).trim();
  return (ALLOWED_GEMINI_VOICES as readonly string[]).includes(candidate)
    ? (candidate as GeminiVoiceName)
    : DEFAULT_GEMINI_VOICE_NAME;
}

function cleanGeminiSecretKey(rawKey?: string): string {
  return (rawKey ?? "").replace(/^\uFEFF/, "").trim().replace(/^["']|["']$/g, "").trim();
}

export function resolveTrialMaxSessions(env: VoiceEnv): number {
  const n = Number(env.VOICE_TRIAL_MAX_SESSIONS ?? DEFAULT_TRIAL_MAX_SESSIONS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_TRIAL_MAX_SESSIONS;
}

export function resolvePublicDailyMaxSessions(env: VoiceEnv): number {
  const n = Number(env.VOICE_DAILY_MAX_SESSIONS ?? DEFAULT_PUBLIC_DAILY_MAX_SESSIONS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_PUBLIC_DAILY_MAX_SESSIONS;
}

export function isVoicePublicOpen(env: VoiceEnv): boolean {
  return env.VOICE_PUBLIC_OPEN === "1";
}

function resolveClientIp(request: Request): string {
  const cfIp = (request.headers.get("cf-connecting-ip") ?? "").trim();
  if (cfIp) return cfIp;
  const xff = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim();
  return xff || "unknown";
}

function checkAndRecordIpStartRateLimit(ip: string, nowMs: number): boolean {
  const cutoff = nowMs - VOICE_IP_WINDOW_MS;
  const recent = (ipStartTimestamps.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= VOICE_IP_MAX_STARTS) {
    ipStartTimestamps.set(ip, recent);
    return true;
  }
  recent.push(nowMs);
  ipStartTimestamps.set(ip, recent);
  return false;
}

export function verifyPublicSameOrigin(request: Request, env: VoiceEnv): boolean {
  const u = new URL(request.url);
  const origin = (request.headers.get("origin") ?? "").trim().toLowerCase();

  if (env.HF_ENV !== "production" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
    const localOrigin = `${u.protocol}//${u.host}`.toLowerCase();
    return request.method === "GET" || request.method === "HEAD" || origin === localOrigin;
  }

  if (u.protocol !== "https:") return false;
  const hosts = (env.VOICE_ALLOWED_HOSTS ?? env.ADMIN_ALLOWED_HOSTS ?? "corepartners.kr,www.corepartners.kr")
    .toLowerCase()
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  const forwardedHost = (request.headers.get("x-forwarded-host") ?? "").trim().toLowerCase();
  const isTrustedProxyOrigin = /^[0-9a-f]+-corepartners\.shortsbogo\.workers\.dev$/.test(u.hostname);
  const effectiveHost = hosts.includes(u.hostname)
    ? u.hostname
    : isTrustedProxyOrigin && hosts.includes(forwardedHost)
      ? forwardedHost
      : "";
  if (!effectiveHost) return false;
  const expectedOrigin = `https://${effectiveHost}`;
  return request.method === "GET" || request.method === "HEAD" || origin === expectedOrigin;
}

export function resolveEffectiveNowMs(request: Request, env: VoiceEnv, realNowMs = Date.now()): number {
  // 운영 환경(production)에서는 테스트 시계를 절대 허용하지 않음
  if (env.HF_ENV === "production" || env.VOICE_ALLOW_TEST_CLOCK !== "1") {
    return realNowMs;
  }
  const url = new URL(request.url);
  const candidate =
    request.headers.get("x-voice-test-now") ??
    url.searchParams.get("testNow") ??
    env.VOICE_TEST_NOW ??
    "";
  if (!candidate.trim()) return realNowMs;
  const parsed = Date.parse(candidate.trim());
  return Number.isFinite(parsed) ? parsed : realNowMs;
}

export function resolveDocFixtureMode(request: Request, env: VoiceEnv): DocFixtureMode {
  if (env.HF_ENV === "production" || env.VOICE_ALLOW_TEST_CLOCK !== "1") {
    return "normal";
  }
  const url = new URL(request.url);
  const raw = request.headers.get("x-voice-doc-fixture") ?? url.searchParams.get("docFixture") ?? "";
  if (raw === "all_expired") return "all_expired";
  if (raw === "all_unapproved") return "all_unapproved";
  return "normal";
}

export async function verifyVoiceTrialAuthorization(
  request: Request,
  env: VoiceEnv,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<{
  authorized: boolean;
  mode: "cloudflare_access" | "trial_token" | "local_loopback" | "public_same_origin" | "denied";
}> {
  if (!isVoiceFeatureEnabled(env)) {
    return { authorized: false, mode: "denied" };
  }

  const providedTrialKey = (request.headers.get("x-voice-trial-key") ?? "").trim();
  const configuredTrialKey = (env.VOICE_TRIAL_TOKEN ?? "").trim();

  // 명시적으로 잘못된 시험 키를 보낸 경우 로컬에서도 즉시 거부(인증 실패 시나리오 검증 가능)
  if (providedTrialKey === "__invalid__" || (configuredTrialKey && providedTrialKey && providedTrialKey !== configuredTrialKey)) {
    return { authorized: false, mode: "denied" };
  }

  if (configuredTrialKey && providedTrialKey === configuredTrialKey) {
    return { authorized: true, mode: "trial_token" };
  }

  // 비공개 미리보기 Cloudflare Access Google 인증 확인
  const accessEmail = await adminIdentity(request, env, fetcher, nowMs);
  if (accessEmail) {
    return { authorized: true, mode: "cloudflare_access" };
  }

  // 정식 운영 일반 방문객 개방 모드: 반드시 신뢰 호스트 Same-Origin 검증 통과 시에만 허용
  if (isVoicePublicOpen(env) && verifyPublicSameOrigin(request, env)) {
    return { authorized: true, mode: "public_same_origin" };
  }

  // 로컬 루프백(127.0.0.1 / localhost) 비운영 시험 환경에 한해 명시적 로컬 스위치 허용
  const u = new URL(request.url);
  const isLoopback = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (isLoopback && env.HF_ENV !== "production" && env.VOICE_LOCAL_TRIAL_OPEN === "1" && !configuredTrialKey) {
    return { authorized: true, mode: "local_loopback" };
  }

  return { authorized: false, mode: "denied" };
}

function cleanupExpiredSessions(nowMs: number): void {
  for (const [id, sess] of activeSessions.entries()) {
    if (sess.expiresAtMs <= nowMs) {
      activeSessions.delete(id);
    }
  }
}

export async function handleVoiceConsultGet(
  request: Request,
  env: VoiceEnv,
  realNowMs = Date.now(),
): Promise<Response> {
  const headers = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
  };

  if (!isVoiceFeatureEnabled(env)) {
    return Response.json(
      {
        featureEnabled: false,
        voiceOpen: false,
        reason: "feature_disabled",
      },
      { headers },
    );
  }

  const nowMs = resolveEffectiveNowMs(request, env, realNowMs);
  const url = new URL(request.url);
  const branch = normalizeBranchId(url.searchParams.get("branch"));
  const schedule = evaluateVoiceSchedule({
    nowMs,
    branch,
    policy: resolveSchedulePolicy({ hfEnv: env.HF_ENV, scheduleMode: env.VOICE_SCHEDULE_MODE }),
    extraOverrides: parseOverridesJson(env.VOICE_SCHEDULE_OVERRIDES_JSON),
  });
  const providerMode = resolveProviderMode(env);
  const publicMode = isVoicePublicOpen(env);
  const maxSessions = publicMode ? resolvePublicDailyMaxSessions(env) : resolveTrialMaxSessions(env);
  const startedForQuota = publicMode
    ? publicDailyQuota.kstDate === schedule.kst.dateStr
      ? publicDailyQuota.startedCount
      : 0
    : anonymousMetrics.startedCount;
  const remainingTrialSessions = Math.max(0, maxSessions - startedForQuota);

  return Response.json(
    {
      featureEnabled: true,
      publicMode,
      providerMode,
      configuredModel: resolveGeminiModelName(env),
      availableModels: ALLOWED_GEMINI_LIVE_MODELS,
      defaultVoice: resolveGeminiVoiceName(null, env),
      availableVoices: ALLOWED_GEMINI_VOICES,
      liveEgressApproved: env.VOICE_LIVE_EGRESS_APPROVED === "1" && Boolean(cleanGeminiSecretKey(env.GEMINI_API_KEY)),
      maxDurationSec: VOICE_MAX_DURATION_MS / 1000,
      trialQuota: {
        maxSessions,
        startedSessions: startedForQuota,
        remainingSessions: remainingTrialSessions,
        isHardBillingCap: false,
      },
      schedule,
      channels: {
        phone: "042-672-0901",
        phoneHref: "tel:0426720901",
        kakaoUrl: KAKAO_CHAT_URL,
      },
      scope: {
        connectedFlow: "rent_inquiry_only",
        excludedFlows: ["정비 접수·진단", "라이더 모집·최신 미션", "부품·중고", "가맹 입점", "사고 접수·보험 과실"],
      },
      serviceGuide: VOICE_SERVICE_GUIDE,
    },
    { headers },
  );
}

export async function handleVoiceConsultPost(
  request: Request,
  env: VoiceEnv,
  fetcher: typeof fetch = fetch,
  realNowMs = Date.now(),
): Promise<Response> {
  const headers = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
  };

  if (!isVoiceFeatureEnabled(env)) {
    return Response.json(
      { ok: false, code: "feature_disabled", message: " 현재 음성 상담 기능이 비활성화되어 있습니다." },
      { status: 403, headers },
    );
  }

  const nowMs = resolveEffectiveNowMs(request, env, realNowMs);
  cleanupExpiredSessions(nowMs);

  let body: {
    action?: "start" | "turn" | "sync_summary" | "token" | "end";
    branch?: string;
    sessionId?: string;
    utterance?: string;
    modelName?: string;
    voiceName?: string;
    durationMs?: number;
    outcome?: "completed" | "kakao_handoff" | "user_stopped" | "time_limit" | "error_fallback";
    docFixture?: DocFixtureMode;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { ok: false, code: "bad_request", message: "요청 형식이 올바르지 않습니다." },
      { status: 400, headers },
    );
  }

  const action = body.action;

  // 종료 보고(end)는 마이크 해제·익명 지표 집계를 위해 만료 직후에도 안전하게 수용
  if (action === "end") {
    const sid = String(body.sessionId ?? "");
    const existing = activeSessions.get(sid);
    activeSessions.delete(sid);
    const boundedDuration = Math.max(
      0,
      Math.min(
        VOICE_MAX_DURATION_MS,
        typeof body.durationMs === "number" && Number.isFinite(body.durationMs)
          ? Math.round(body.durationMs)
          : existing
            ? Math.max(0, nowMs - existing.startedAtMs)
            : 0,
      ),
    );
    anonymousMetrics.totalDurationMs += boundedDuration;
    if (body.outcome === "kakao_handoff") anonymousMetrics.kakaoHandoffCount += 1;
    else if (body.outcome === "time_limit") anonymousMetrics.timeLimitEndedCount += 1;
    else if (body.outcome === "error_fallback") anonymousMetrics.fallbackCount += 1;
    else anonymousMetrics.completedCount += 1;

    return Response.json({ ok: true, ended: true }, { headers });
  }

  // 1. 서버 권한(인증) 검사 — 토큰 발급·세션 시작·자료 조회 전 필수
  const auth = await verifyVoiceTrialAuthorization(request, env, fetcher, nowMs);
  if (!auth.authorized) {
    anonymousMetrics.fallbackCount += 1;
    return Response.json(
      {
        ok: false,
        code: "unauthorized",
        message: "비공개 시험 인증이 확인되지 않아 음성 상담을 시작할 수 없습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
        kakaoUrl: KAKAO_CHAT_URL,
      },
      { status: 401, headers },
    );
  }

  // 2. 근무시간 게이트 서버 이중 검사 (출근 전·퇴근 후·휴일·임시휴무에만 허용)
  const branch = normalizeBranchId(body.branch);
  const schedule = evaluateVoiceSchedule({
    nowMs,
    branch,
    policy: resolveSchedulePolicy({ hfEnv: env.HF_ENV, scheduleMode: env.VOICE_SCHEDULE_MODE }),
    extraOverrides: parseOverridesJson(env.VOICE_SCHEDULE_OVERRIDES_JSON),
  });
  if (!schedule.voiceOpen) {
    return Response.json(
      {
        ok: false,
        code: "working_hours_closed",
        message: `${schedule.reasonLabelKo}. 대표전화(042-672-0901) 또는 카카오톡 빠른 상담을 이용해 주세요.`,
        schedule,
        kakaoUrl: KAKAO_CHAT_URL,
      },
      { status: 403, headers },
    );
  }

  // 3. 세션 시작 (start)
  if (action === "start") {
    if (auth.mode === "public_same_origin") {
      const clientIp = resolveClientIp(request);
      if (checkAndRecordIpStartRateLimit(clientIp, nowMs)) {
        anonymousMetrics.quotaRejectedCount += 1;
        return Response.json(
          {
            ok: false,
            code: "ip_rate_limited",
            message: "짧은 시간에 음성 상담 요청이 반복되었습니다. 잠시 후 다시 시도하시거나 카카오톡 1:1 상담을 이용해 주세요.",
            kakaoUrl: KAKAO_CHAT_URL,
          },
          { status: 429, headers },
        );
      }
      if (publicDailyQuota.kstDate !== schedule.kst.dateStr) {
        publicDailyQuota = { kstDate: schedule.kst.dateStr, startedCount: 0 };
      }
      const dailyMax = resolvePublicDailyMaxSessions(env);
      if (publicDailyQuota.startedCount >= dailyMax) {
        anonymousMetrics.quotaRejectedCount += 1;
        return Response.json(
          {
            ok: false,
            code: "daily_quota_exceeded",
            message: "오늘 AI 음성 상담 이용 한도에 도달했습니다. 아래 텍스트 질문답변 또는 카카오톡 1:1 상담을 이용해 주세요.",
            kakaoUrl: KAKAO_CHAT_URL,
          },
          { status: 429, headers },
        );
      }
      publicDailyQuota.startedCount += 1;
    } else {
      const maxSessions = resolveTrialMaxSessions(env);
      if (anonymousMetrics.startedCount >= maxSessions) {
        anonymousMetrics.quotaRejectedCount += 1;
        return Response.json(
          {
            ok: false,
            code: "trial_quota_exceeded",
            message: "시범 운영 음성 상담 이용 한도에 도달했습니다. 텍스트 상담 또는 카카오톡 1:1 상담을 이용해 주세요.",
            kakaoUrl: KAKAO_CHAT_URL,
          },
          { status: 429, headers },
        );
      }
    }

    const fixtureFromHeader = resolveDocFixtureMode(request, env);
    const fixtureMode: DocFixtureMode =
      env.HF_ENV !== "production" &&
      env.VOICE_ALLOW_TEST_CLOCK === "1" &&
      (body.docFixture === "all_expired" || body.docFixture === "all_unapproved")
        ? body.docFixture
        : fixtureFromHeader;

    const approvedDocs = selectApprovedRentDocs({
      kstDate: schedule.kst.dateStr,
      branch: "all",
      fixtureMode,
    });

    const sessionId = crypto.randomUUID();
    const session: ActiveVoiceSession = {
      id: sessionId,
      branch,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + VOICE_MAX_DURATION_MS,
      fixtureMode,
      state: createInitialRentState(),
    };
    activeSessions.set(sessionId, session);
    anonymousMetrics.startedCount += 1;

    const hasDocs = approvedDocs.length > 0;
    const greetingKo = hasDocs
      ? `안녕하세요, 코아파트너스 AI 음성 상담입니다. 지금 남겨주시면 ${schedule.nextOpenLabelKo}에 담당자가 우선 안내해 드리고, 긴급 사고나 고장 시엔 119·112나 보험사로 먼저 안전을 확보해 주세요. 궁금하신점을 말씀해주세요!`
      : `안녕하세요, 코아파트너스 AI 음성 상담 시범 서비스입니다. 현재 승인된 유효 기간 내 확인된 안내가 없습니다. 카카오톡 1:1 상담에 문의 내용을 남겨두시면 ${schedule.nextOpenLabelKo} 영업 시작 후 담당자가 순차적으로 안내해 드립니다.`;

    return Response.json(
      {
        ok: true,
        sessionId,
        providerMode: resolveProviderMode(env),
        configuredModel: resolveGeminiModelName(env),
        maxDurationSec: VOICE_MAX_DURATION_MS / 1000,
        expiresAtMs: session.expiresAtMs,
        nextOpenLabelKo: schedule.nextOpenLabelKo,
        followUpGuideKo: `다음 담당자 상담: ${schedule.nextOpenLabelKo} · 요약 복사 후 카카오톡 접수 시 우선 회신 · 긴급 사고·고장은 119/112·보험사 긴급출동 우선`,
        aiDisclosureKo:
          "AI 응대 고지: 본 상담은 AI가 승인된 기본 기준만 안내하며 가격·재고·예약을 확정하지 않습니다. (원음·대화 전문 무저장 · 최대 3분)",
        greetingKo,
        hasApprovedDocs: hasDocs,
        handoffRecommended: !hasDocs,
        kakaoUrl: KAKAO_CHAT_URL,
      },
      { headers },
    );
  }

  // 4. 다중 턴 대화 처리 (turn) 및 실시간 음성 자막 기반 요약 동기화 (sync_summary)
  if (action === "turn" || action === "sync_summary") {
    const sid = String(body.sessionId ?? "");
    const session = activeSessions.get(sid);
    if (!session) {
      return Response.json(
        {
          ok: false,
          code: "session_not_found",
          message: "음성 상담 세션이 만료되었거나 종료되었습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
          kakaoUrl: KAKAO_CHAT_URL,
        },
        { status: 408, headers },
      );
    }
    if (nowMs >= session.expiresAtMs) {
      activeSessions.delete(sid);
      anonymousMetrics.timeLimitEndedCount += 1;
      return Response.json(
        {
          ok: false,
          code: "session_time_limit",
          message: "음성 상담 최대 시간(3분)이 종료되었습니다. 아래 요약 또는 카카오톡 상담을 이용해 주세요.",
          kakaoUrl: KAKAO_CHAT_URL,
        },
        { status: 408, headers },
      );
    }

    const utterance = String(body.utterance ?? "").trim();
    if (!utterance) {
      return Response.json(
        { ok: false, code: "empty_utterance", message: "말씀하신 내용이 인식되지 않았습니다. 다시 말씀해 주세요." },
        { status: 400, headers },
      );
    }

    const approvedDocs = selectApprovedRentDocs({
      kstDate: schedule.kst.dateStr,
      branch: "all",
      fixtureMode: session.fixtureMode,
    });

    const result = processRentVoiceTurn({
      userUtterance: utterance,
      prevState: session.state,
      approvedDocs,
      nextOpenLabelKo: schedule.nextOpenLabelKo,
    });
    session.state = result.state;

    return Response.json(
      {
        ok: true,
        sessionId: session.id,
        replyKo: action === "sync_summary" ? "" : result.replyKo,
        summaryText: result.summaryText,
        hasApprovedDocs: approvedDocs.length > 0,
        handoffRecommended: result.handoffRecommended,
        contactAttemptBlocked: result.contactAttemptBlocked,
        turnCount: result.state.turnCount,
        rememberedContext: {
          region: result.state.region ?? null,
          durationType: result.state.durationType ?? null,
          modelPref: result.state.modelPref ?? null,
        },
        remainingSec: Math.max(0, Math.ceil((session.expiresAtMs - nowMs) / 1000)),
        kakaoUrl: KAKAO_CHAT_URL,
      },
      { headers },
    );
  }

  // 5. Gemini Live API 단기 제한 접속 토큰(Ephemeral Token) 발급 (token)
  if (action === "token") {
    const sid = String(body.sessionId ?? "");
    const session = activeSessions.get(sid);
    if (!session || nowMs >= session.expiresAtMs) {
      activeSessions.delete(sid);
      return Response.json(
        { ok: false, code: "session_time_limit", message: "유효한 음성 상담 세션이 없습니다." },
        { status: 408, headers },
      );
    }

    const cleanKey = cleanGeminiSecretKey(env.GEMINI_API_KEY);
    if (resolveProviderMode(env) !== "gemini-live" || env.VOICE_LIVE_EGRESS_APPROVED !== "1" || !cleanKey) {
      return Response.json(
        {
          ok: false,
          code: "live_egress_not_approved",
          message:
            "외부 유료 Gemini Live 호출이 승인되지 않았거나 시험 키가 설정되지 않아 로컬 모의 상담 모드로만 동작합니다.",
        },
        { status: 403, headers },
      );
    }

    const approvedDocs = selectApprovedRentDocs({
      kstDate: schedule.kst.dateStr,
      branch: "all",
      fixtureMode: session.fixtureMode,
    });
    const model = resolveSelectedGeminiModel(body.modelName, env);
    const voiceName = resolveGeminiVoiceName(body.voiceName, env);
    const apiVersion = (env.VOICE_GEMINI_API_VERSION ?? DEFAULT_GEMINI_LIVE_API_VERSION).trim();
    const expireTime = new Date(Math.min(session.expiresAtMs, nowMs + VOICE_MAX_DURATION_MS)).toISOString();
    const newSessionExpireTime = new Date(nowMs + 60_000).toISOString();
    const systemInstruction = buildGeminiRentSystemInstruction(approvedDocs, schedule.kst.dateStr, {
      nextOpenLabelKo: schedule.nextOpenLabelKo,
      windowReasonKo: schedule.reasonLabelKo,
      branchLabel: schedule.branchLabel,
    });

    try {
      const tokenRes = await fetcher(
        `https://generativelanguage.googleapis.com/${encodeURIComponent(apiVersion)}/auth_tokens`,
        {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(8_000),
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cleanKey,
          },
          body: JSON.stringify({
            uses: 1,
            expireTime,
            newSessionExpireTime,
            bidiGenerateContentSetup: {
              model,
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  languageCode: "ko-KR",
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName,
                    },
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
            },
          }),
        },
      );

      if (tokenRes.status !== 200) {
        anonymousMetrics.fallbackCount += 1;
        return Response.json(
          {
            ok: false,
            code: "gemini_token_issue_failed",
            message: "음성 모델 단기 토큰 발급에 실패했습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
            kakaoUrl: KAKAO_CHAT_URL,
          },
          { status: 502, headers },
        );
      }

      const tokenJson = (await tokenRes.json()) as { name?: string };
      const tokenName = typeof tokenJson.name === "string" ? tokenJson.name : "";
      if (!tokenName.startsWith("auth_tokens/")) {
        anonymousMetrics.fallbackCount += 1;
        return Response.json(
          {
            ok: false,
            code: "gemini_token_invalid",
            message: "음성 모델 접속 토큰 형식을 확인할 수 없습니다. 카카오톡 상담을 이용해 주세요.",
            kakaoUrl: KAKAO_CHAT_URL,
          },
          { status: 502, headers },
        );
      }

      const wsUrl =
        `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContentConstrained?access_token=` +
        encodeURIComponent(tokenName);

      return Response.json(
        {
          ok: true,
          model,
          voiceName,
          apiVersion,
          ephemeralToken: tokenName,
          wsUrl,
          expireTime,
          uses: 1,
        },
        { headers },
      );
    } catch {
      anonymousMetrics.fallbackCount += 1;
      return Response.json(
        {
          ok: false,
          code: "gemini_network_error",
          message: "음성 모델 연결이 원활하지 않습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
          kakaoUrl: KAKAO_CHAT_URL,
        },
        { status: 502, headers },
      );
    }
  }

  return Response.json(
    { ok: false, code: "unsupported_action", message: "지원하지 않는 요청입니다." },
    { status: 400, headers },
  );
}
