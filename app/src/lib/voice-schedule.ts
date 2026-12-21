/**
 * 코아파트너스 한국어 AI 음성상담 MVP — 지점별 근무시간·휴일·임시 변경 판정기 (Asia/Seoul 기준)
 *
 * 안전 원칙:
 * 1. 실제 전 지점 통합 운영시간이 최종 확정되기 전이므로 운영값을 임의 추정하지 않고
 *    명시적인 '시험용 시간표(TRIAL_VOICE_SCHEDULE)'와 '테스트 시계(testNow)'로 검증한다.
 * 2. 정비 패스트트랙 시간표와는 완전히 분리된 음성상담 전용 스케줄만 사용한다.
 * 3. 근무시간 중에는 전화·카카오톡 상담을 우선 노출하며 음성상담을 열지 않는다(voiceOpen = false).
 *    출근 전·퇴근 후·설정된 휴일·임시 휴무에만 음성상담을 연다(voiceOpen = true).
 */

export type BranchId = "hq" | "jayang" | "yongjeon";

export type DailyHours = {
  open: string;  // "HH:MM"
  close: string; // "HH:MM"
};

export type BranchScheduleConfig = {
  id: BranchId;
  label: string;
  isTrialSchedule: boolean;
  /** 요일별 근무시간 (0=일, 1=월, ..., 6=토). null이면 정기 휴무일 */
  weekdayHours: Record<number, DailyHours | null>;
};

export type ScheduleOverride = {
  date: string; // "YYYY-MM-DD" (Asia/Seoul)
  branch: BranchId | "all";
  mode: "closed" | "custom_hours";
  label: string;
  hours?: DailyHours; // mode === "custom_hours" 일 때 유효
};

export type VoiceScheduleSource = "trial_schedule_only" | "production_confirmed";

export type VoiceSchedulePolicy = {
  timezone: "Asia/Seoul";
  scheduleSource: VoiceScheduleSource;
  branches: Record<BranchId, BranchScheduleConfig>;
  holidays: Record<string, string>; // "YYYY-MM-DD" -> 휴일명
  overrides: ScheduleOverride[];
};

export type KstTimeParts = {
  dateStr: string;      // "YYYY-MM-DD"
  timeStr: string;      // "HH:MM"
  isoKst: string;       // "YYYY-MM-DDTHH:MM:SS+09:00"
  weekday: number;      // 0(일) ~ 6(토)
  minuteOfDay: number;  // 0 ~ 1439
};

export type VoiceWindowState =
  | "working_hours"
  | "working_hours_override"
  | "before_work"
  | "after_work"
  | "weekend_closed"
  | "public_holiday"
  | "temporary_closed";

export type VoiceScheduleDecision = {
  timezone: "Asia/Seoul";
  scheduleSource: VoiceScheduleSource;
  branch: BranchId;
  branchLabel: string;
  kst: KstTimeParts;
  isWorkingHours: boolean;
  voiceOpen: boolean;
  priorityChannel: "phone_kakao_first" | "voice_available";
  windowState: VoiceWindowState;
  reasonLabelKo: string;
  configuredHoursLabelKo: string;
  nextOpenLabelKo: string;
};

export const TRIAL_VOICE_SCHEDULE: VoiceSchedulePolicy = {
  timezone: "Asia/Seoul",
  scheduleSource: "trial_schedule_only",
  branches: {
    hq: {
      id: "hq",
      label: "코아파트너스 대표상담(시험용 시간표)",
      isTrialSchedule: true,
      weekdayHours: {
        0: null,
        1: { open: "10:30", close: "18:00" },
        2: { open: "10:30", close: "18:00" },
        3: { open: "10:30", close: "18:00" },
        4: { open: "10:30", close: "18:00" },
        5: { open: "10:30", close: "18:00" },
        6: null,
      },
    },
    jayang: {
      id: "jayang",
      label: "코아바이크 자양센터(시험용 시간표)",
      isTrialSchedule: true,
      weekdayHours: {
        0: null,
        1: { open: "10:00", close: "19:00" },
        2: { open: "10:00", close: "19:00" },
        3: { open: "10:00", close: "19:00" },
        4: { open: "10:00", close: "19:00" },
        5: { open: "10:00", close: "19:00" },
        6: { open: "10:00", close: "17:00" },
      },
    },
    yongjeon: {
      id: "yongjeon",
      label: "진바이크 용전센터(시험용 시간표)",
      isTrialSchedule: true,
      weekdayHours: {
        0: null,
        1: { open: "10:00", close: "19:00" },
        2: { open: "10:00", close: "19:00" },
        3: { open: "10:00", close: "19:00" },
        4: { open: "10:00", close: "19:00" },
        5: { open: "10:00", close: "19:00" },
        6: { open: "10:00", close: "17:00" },
      },
    },
  },
  holidays: {
    "2026-12-25": "성탄절",
    "2027-01-01": "신정",
    "2027-02-08": "설날 연휴",
  },
  overrides: [
    {
      date: "2026-12-23",
      branch: "all",
      mode: "closed",
      label: "시험용 전 지점 임시 휴무일",
    },
    {
      date: "2026-12-24",
      branch: "hq",
      mode: "custom_hours",
      label: "시험용 단축 근무일(10:30~15:00)",
      hours: { open: "10:30", close: "15:00" },
    },
  ],
};

/**
 * 코아파트너스 공식 홈페이지 확인 기준 운영 시간표 (Asia/Seoul)
 * - 대표상담(042-672-0901): 평일 10:30~18:00 (토·일·공휴일 휴무)
 * - 직영 오토바이센터(자양·용전): 주 6일 월~토 10:00~18:00 (일·공휴일 휴무)
 * - 가짜 시험용 임시 휴무 없음 (실제 임시 휴무는 VOICE_SCHEDULE_OVERRIDES_JSON으로 주입)
 */
export const PRODUCTION_VOICE_SCHEDULE: VoiceSchedulePolicy = {
  timezone: "Asia/Seoul",
  scheduleSource: "production_confirmed",
  branches: {
    hq: {
      id: "hq",
      label: "코아파트너스 대표상담",
      isTrialSchedule: false,
      weekdayHours: {
        0: null,
        1: { open: "10:30", close: "18:00" },
        2: { open: "10:30", close: "18:00" },
        3: { open: "10:30", close: "18:00" },
        4: { open: "10:30", close: "18:00" },
        5: { open: "10:30", close: "18:00" },
        6: null,
      },
    },
    jayang: {
      id: "jayang",
      label: "코아바이크 자양센터",
      isTrialSchedule: false,
      weekdayHours: {
        0: null,
        1: { open: "10:00", close: "18:00" },
        2: { open: "10:00", close: "18:00" },
        3: { open: "10:00", close: "18:00" },
        4: { open: "10:00", close: "18:00" },
        5: { open: "10:00", close: "18:00" },
        6: { open: "10:00", close: "18:00" },
      },
    },
    yongjeon: {
      id: "yongjeon",
      label: "진바이크 용전센터",
      isTrialSchedule: false,
      weekdayHours: {
        0: null,
        1: { open: "10:00", close: "18:00" },
        2: { open: "10:00", close: "18:00" },
        3: { open: "10:00", close: "18:00" },
        4: { open: "10:00", close: "18:00" },
        5: { open: "10:00", close: "18:00" },
        6: { open: "10:00", close: "18:00" },
      },
    },
  },
  holidays: {
    "2026-12-25": "성탄절",
    "2027-01-01": "신정",
    "2027-02-06": "설날 연휴",
    "2027-02-07": "설날",
    "2027-02-08": "설날 연휴",
    "2027-02-09": "설날 대체공휴일",
    "2027-03-01": "삼일절",
    "2027-05-05": "어린이날",
    "2027-05-13": "부처님오신날",
    "2027-06-06": "현충일",
    "2027-08-15": "광복절",
    "2027-08-16": "광복절 대체공휴일",
    "2027-09-14": "추석 연휴",
    "2027-09-15": "추석",
    "2027-09-16": "추석 연휴",
    "2027-10-03": "개천절",
    "2027-10-04": "개천절 대체공휴일",
    "2027-10-09": "한글날",
    "2027-10-11": "한글날 대체공휴일",
    "2027-12-25": "성탄절",
  },
  overrides: [],
};

export function resolveSchedulePolicy(options?: {
  hfEnv?: string;
  scheduleMode?: string;
}): VoiceSchedulePolicy {
  const mode = (options?.scheduleMode ?? "").trim().toLowerCase();
  if (mode === "production") return PRODUCTION_VOICE_SCHEDULE;
  if (mode === "trial") return TRIAL_VOICE_SCHEDULE;
  if (options?.hfEnv === "production") return PRODUCTION_VOICE_SCHEDULE;
  return TRIAL_VOICE_SCHEDULE;
}

export function parseHhMmToMinutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Invalid HH:MM format: ${hhmm}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) {
    throw new Error(`Out-of-range HH:MM value: ${hhmm}`);
  }
  return h * 60 + min;
}

export function toKstParts(nowMs: number): KstTimeParts {
  const kstDate = new Date(nowMs + 9 * 3600 * 1000);
  const iso = kstDate.toISOString(); // UTC fields represent Asia/Seoul local clock
  const dateStr = iso.slice(0, 10);
  const timeStr = iso.slice(11, 16);
  const isoKst = iso.slice(0, 19) + "+09:00";
  const weekday = kstDate.getUTCDay();
  const hour = kstDate.getUTCHours();
  const minute = kstDate.getUTCMinutes();
  return {
    dateStr,
    timeStr,
    isoKst,
    weekday,
    minuteOfDay: hour * 60 + minute,
  };
}

export function normalizeBranchId(raw?: string | null): BranchId {
  const cleaned = String(raw ?? "").trim().toLowerCase();
  if (cleaned === "jayang") return "jayang";
  if (cleaned === "yongjeon") return "yongjeon";
  return "hq";
}

export function parseOverridesJson(rawJson?: string): ScheduleOverride[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ScheduleOverride =>
        item &&
        typeof item === "object" &&
        typeof item.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
        (item.branch === "all" || item.branch === "hq" || item.branch === "jayang" || item.branch === "yongjeon") &&
        (item.mode === "closed" || item.mode === "custom_hours") &&
        typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"] as const;

function resolveDayHoursForDate(options: {
  dateStr: string;
  weekday: number;
  branch: BranchId;
  policy: VoiceSchedulePolicy;
  allOverrides: ScheduleOverride[];
}): DailyHours | null {
  const matchedOverride =
    options.allOverrides.find((o) => o.date === options.dateStr && o.branch === options.branch) ??
    options.allOverrides.find((o) => o.date === options.dateStr && o.branch === "all");

  if (matchedOverride) {
    if (matchedOverride.mode === "closed") return null;
    if (matchedOverride.mode === "custom_hours" && matchedOverride.hours) {
      return matchedOverride.hours;
    }
  }
  if (options.policy.holidays[options.dateStr]) return null;
  return options.policy.branches[options.branch].weekdayHours[options.weekday] ?? null;
}

export function computeNextOpenLabelKo(options: {
  nowMs: number;
  branch: BranchId;
  policy: VoiceSchedulePolicy;
  allOverrides: ScheduleOverride[];
}): string {
  const todayKst = toKstParts(options.nowMs);

  // 오늘 아직 출근 전인지 확인
  const todayHours = resolveDayHoursForDate({
    dateStr: todayKst.dateStr,
    weekday: todayKst.weekday,
    branch: options.branch,
    policy: options.policy,
    allOverrides: options.allOverrides,
  });
  if (todayHours) {
    const openMin = parseHhMmToMinutes(todayHours.open);
    const closeMin = parseHhMmToMinutes(todayHours.close);
    if (todayKst.minuteOfDay < openMin) {
      return `오늘(${WEEKDAY_KO[todayKst.weekday]}) ${todayHours.open}`;
    }
    if (todayKst.minuteOfDay < closeMin) {
      return "현재 상담 운영 중";
    }
  }

  // 익일 ~ 최대 14일 앞까지 다음 영업일 탐색
  const baseMidnightKstMs = Date.parse(`${todayKst.dateStr}T00:00:00+09:00`);
  for (let offsetDays = 1; offsetDays <= 14; offsetDays++) {
    const nextKst = toKstParts(baseMidnightKstMs + offsetDays * 86_400_000);
    const hrs = resolveDayHoursForDate({
      dateStr: nextKst.dateStr,
      weekday: nextKst.weekday,
      branch: options.branch,
      policy: options.policy,
      allOverrides: options.allOverrides,
    });
    if (hrs) {
      const wd = WEEKDAY_KO[nextKst.weekday];
      if (offsetDays === 1) {
        return `내일(${wd}) ${hrs.open}`;
      }
      const mm = Number(nextKst.dateStr.slice(5, 7));
      const dd = Number(nextKst.dateStr.slice(8, 10));
      return `다음 영업일(${mm}/${dd} ${wd}) ${hrs.open}`;
    }
  }
  return "다음 영업일 영업 시작 시";
}

export function evaluateVoiceSchedule(options: {
  nowMs: number;
  branch?: string | null;
  policy?: VoiceSchedulePolicy;
  extraOverrides?: ScheduleOverride[];
}): VoiceScheduleDecision {
  const policy = options.policy ?? TRIAL_VOICE_SCHEDULE;
  const branch = normalizeBranchId(options.branch);
  const branchCfg = policy.branches[branch];
  const kst = toKstParts(options.nowMs);
  const allOverrides = [...(options.extraOverrides ?? []), ...policy.overrides];
  const nextOpenLabelKo = computeNextOpenLabelKo({
    nowMs: options.nowMs,
    branch,
    policy,
    allOverrides,
  });

  // 1. 지점별 또는 전체 임시 변경(Override) 우선 확인
  const matchedOverride =
    allOverrides.find((o) => o.date === kst.dateStr && o.branch === branch) ??
    allOverrides.find((o) => o.date === kst.dateStr && o.branch === "all");

  if (matchedOverride) {
    if (matchedOverride.mode === "closed") {
      return {
        timezone: "Asia/Seoul",
        scheduleSource: policy.scheduleSource,
        branch,
        branchLabel: branchCfg.label,
        kst,
        isWorkingHours: false,
        voiceOpen: true,
        priorityChannel: "voice_available",
        windowState: "temporary_closed",
        reasonLabelKo: `${matchedOverride.label} — AI 음성상담 이용 가능`,
        configuredHoursLabelKo: `임시 휴무 (${matchedOverride.label})`,
        nextOpenLabelKo,
      };
    }
    if (matchedOverride.mode === "custom_hours" && matchedOverride.hours) {
      const openMin = parseHhMmToMinutes(matchedOverride.hours.open);
      const closeMin = parseHhMmToMinutes(matchedOverride.hours.close);
      const hrsText = `${matchedOverride.hours.open}~${matchedOverride.hours.close} (${matchedOverride.label})`;
      if (kst.minuteOfDay < openMin) {
        return {
          timezone: "Asia/Seoul",
          scheduleSource: policy.scheduleSource,
          branch,
          branchLabel: branchCfg.label,
          kst,
          isWorkingHours: false,
          voiceOpen: true,
          priorityChannel: "voice_available",
          windowState: "before_work",
          reasonLabelKo: `출근 전 시간(${matchedOverride.hours.open} 이전) — AI 음성상담 이용 가능`,
          configuredHoursLabelKo: hrsText,
          nextOpenLabelKo,
        };
      }
      if (kst.minuteOfDay >= closeMin) {
        return {
          timezone: "Asia/Seoul",
          scheduleSource: policy.scheduleSource,
          branch,
          branchLabel: branchCfg.label,
          kst,
          isWorkingHours: false,
          voiceOpen: true,
          priorityChannel: "voice_available",
          windowState: "after_work",
          reasonLabelKo: `퇴근 후 시간(${matchedOverride.hours.close} 이후) — AI 음성상담 이용 가능`,
          configuredHoursLabelKo: hrsText,
          nextOpenLabelKo,
        };
      }
      return {
        timezone: "Asia/Seoul",
        scheduleSource: policy.scheduleSource,
        branch,
        branchLabel: branchCfg.label,
        kst,
        isWorkingHours: true,
        voiceOpen: false,
        priorityChannel: "phone_kakao_first",
        windowState: "working_hours_override",
        reasonLabelKo: `현재 근무시간(${hrsText})에는 전화·카카오톡 상담을 우선 운영합니다`,
        configuredHoursLabelKo: hrsText,
        nextOpenLabelKo,
      };
    }
  }

  // 2. 지정 공휴일 확인
  const holidayName = policy.holidays[kst.dateStr];
  if (holidayName) {
    return {
      timezone: "Asia/Seoul",
      scheduleSource: policy.scheduleSource,
      branch,
      branchLabel: branchCfg.label,
      kst,
      isWorkingHours: false,
      voiceOpen: true,
      priorityChannel: "voice_available",
      windowState: "public_holiday",
      reasonLabelKo: `휴일(${holidayName}) — AI 음성상담 이용 가능`,
      configuredHoursLabelKo: `공휴일 휴무 (${holidayName})`,
      nextOpenLabelKo,
    };
  }

  // 3. 정기 요일별 근무시간 확인
  const dayHours = branchCfg.weekdayHours[kst.weekday] ?? null;
  if (!dayHours) {
    return {
      timezone: "Asia/Seoul",
      scheduleSource: policy.scheduleSource,
      branch,
      branchLabel: branchCfg.label,
      kst,
      isWorkingHours: false,
      voiceOpen: true,
      priorityChannel: "voice_available",
      windowState: "weekend_closed",
      reasonLabelKo: "정기 휴무일 — AI 음성상담 이용 가능",
      configuredHoursLabelKo: "정기 휴무일",
      nextOpenLabelKo,
    };
  }

  const openMin = parseHhMmToMinutes(dayHours.open);
  const closeMin = parseHhMmToMinutes(dayHours.close);
  const hrsText =
    policy.scheduleSource === "production_confirmed"
      ? `${dayHours.open}~${dayHours.close}`
      : `${dayHours.open}~${dayHours.close} (시험용 기준)`;

  if (kst.minuteOfDay < openMin) {
    return {
      timezone: "Asia/Seoul",
      scheduleSource: policy.scheduleSource,
      branch,
      branchLabel: branchCfg.label,
      kst,
      isWorkingHours: false,
      voiceOpen: true,
      priorityChannel: "voice_available",
      windowState: "before_work",
      reasonLabelKo: `출근 전 시간(${dayHours.open} 이전) — AI 음성상담 이용 가능`,
      configuredHoursLabelKo: hrsText,
      nextOpenLabelKo,
    };
  }

  if (kst.minuteOfDay >= closeMin) {
    return {
      timezone: "Asia/Seoul",
      scheduleSource: policy.scheduleSource,
      branch,
      branchLabel: branchCfg.label,
      kst,
      isWorkingHours: false,
      voiceOpen: true,
      priorityChannel: "voice_available",
      windowState: "after_work",
      reasonLabelKo: `퇴근 후 시간(${dayHours.close} 이후) — AI 음성상담 이용 가능`,
      configuredHoursLabelKo: hrsText,
      nextOpenLabelKo,
    };
  }

  return {
    timezone: "Asia/Seoul",
    scheduleSource: policy.scheduleSource,
    branch,
    branchLabel: branchCfg.label,
    kst,
    isWorkingHours: true,
    voiceOpen: false,
    priorityChannel: "phone_kakao_first",
    windowState: "working_hours",
    reasonLabelKo: `현재 근무시간(${dayHours.open}~${dayHours.close})에는 전화·카카오톡 상담을 우선 운영합니다`,
    configuredHoursLabelKo: hrsText,
    nextOpenLabelKo,
  };
}
