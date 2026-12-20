import { applyMissionConfig, type MissionConfig } from "./mission-config.ts";
import { PUBLICATION_ID } from "./promo-publication.ts";
import { buildPromoMeta, isBannerVersion, type PromoMeta } from "./promo-meta.ts";

type Stored = { config: MissionConfig; source: "saved" | "default"; savedAt?: string };
type PublicMission =
  | { kind: "verified"; meta: PromoMeta; config: MissionConfig }
  | { kind: "december"; meta: PromoMeta | null }
  | { kind: "pending" };

const startDec = "2026-12-16";
const endDec = "2026-12-22";
const kstDate = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);

export function resolvePublicMission(stored: Stored, raw: unknown, now: Date): PublicMission {
  const day = kstDate(now.getTime());
  const m = raw && typeof raw === "object" ? raw as Partial<PromoMeta> & {savedAt?: string} : {};
  const start = typeof m.start === "string" ? m.start : "";
  const end = typeof m.end === "string" ? m.end.slice(0, 10) : "";
  const label = typeof m.label === "string" ? m.label.trim().slice(0, 60) : "";
  const dates = buildPromoMeta({ label, start, end }, now);
  const current = !!start && !!end && dates.ok && start <= day && day <= end;
  const meta = current && dates.ok ? {
    ...dates.meta,
    updated: typeof m.updated === "string" && /^\d{4}\.\d{2}\.\d{2}$/.test(m.updated) ? m.updated : "",
    v: typeof m.v === "string" && (isBannerVersion(m.v) || PUBLICATION_ID.test(m.v)) ? m.v : "",
  } : null;
  const savedMs = Date.parse(stored.savedAt ?? "");
  const promoMs = Date.parse(m.savedAt ?? "");
  const savedDay = Number.isFinite(savedMs) ? kstDate(savedMs) : "";
  // Legacy metadata and rules must come from the same confirmed publish event.
  if (meta && stored.source === "saved" && savedDay && savedMs <= now.getTime() &&
      savedMs === promoMs) {
    return { kind: "verified", meta, config: stored.config };
  }
  if (startDec <= day && day <= endDec) {
    return { kind: "december", meta: meta?.start === startDec && end === endDec ? meta : null };
  }
  return { kind: "pending" };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

export function renderPublicMission(html: string, state: PublicMission): string {
  const meta = state.kind === "pending" ? null : state.meta;
  const label = meta?.label || (state.kind === "december" ? "2026년 12월 3주차" : state.kind === "verified" ? "이번 주 미션" : "다음 공지 확인 중");
  const period = meta?.period || (state.kind === "december" ? "2026.12.16 ~ 2026.12.22" : "");
  const replaceText = (markup: string, id: string, value: string) =>
    markup.replace(new RegExp(`(<(?:p|span|strong|div|b|em)\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(<\\/(?:p|span|strong|div|b|em)>)`),
      (_whole, open: string, close: string) => open + esc(value) + close);
  let out = state.kind === "verified" ? applyMissionConfig(html, state.config) : html;
  if (state.kind !== "verified") {
    out = out
      .replace(/<section id="(?:benefits|weekly|income)"[^>]*>[\s\S]*?<\/section>/g, "")
      .replace(/<a href="\/coupang-plus#weekly" data-mc-weekly>[^<]*<\/a>/g, "")
      .replace(/href="(?:\/coupang-plus)?#(?:benefits|income)"/g, 'href="/coupang-plus#promo"')
      .replace(/<div class="stat"><b class="tnum"><!--mc:stat-total-->[\s\S]*?<\/div>/g, "")
      .replace(/<p>콜비 정산 \+ 미션 보상[^\n]*<!--mc:total-->[^\n]*<\/p>/g, '<p>콜비 정산 · <a href="/coupang-plus#promo">최신 미션 조건 확인</a> · 배민플러스 배달대행 운영 중 · 직영 센터 정비 지원</p>')
      .replace(/<meta property="og:description"[^>]*><!--\/mc:og-desc-->/g, '<meta property="og:description" content="대전 쿠팡이츠플러스 라이더 모집·최신 미션 공지·정산·지원 안내."><!--/mc:og-desc-->')
      .replace(/ 현재 고정 미션의 주간 최대 합계는[\s\S]*?안내합니다\./, ' 최신 미션 조건은 이번 주 공지를 확인해 주세요.')
      .replace(/\/\*mc:timetable\*\/[\s\S]*?\/\*\/mc:timetable\*\//, "/*mc:timetable*/[]/*/mc:timetable*/")
      .replace(/<div class="msb reveal">[\s\S]*?(?=<div class="promo reveal" id="promoBox">)/,
        state.kind === "december"
          ? '<div class="msb"><h3>올빼미 미션</h3><ul><li>수·목 합산 20건: 12,000원</li><li>월·화 합산 20건: 12,000원</li><li>금·토·일 각 12건: 각 8,000원 (요일별 집계)</li></ul><p>이 기간에는 주간 누적·디너 미션을 운영하지 않습니다. 상세 시간과 기타 미션은 공식 공지에서 확인해 주세요.</p></div>'
          : '<div class="msb"><p>게시할 미션 조건을 확인 중입니다. 최신 조건은 앱 공지 또는 042-672-0901로 확인해 주세요.</p></div>');
  }
  // Render dates and banner version from the same server decision, before paint.
  out = out.replace(/<script>\s*\/\* (?:주간 배너 · 주차 라벨 · 적용 기간|hero weekly-mission strip)[\s\S]*?<\/script>/g, "");
  out = out.replace(/(<p id="promoLabel">)[^\n]*?<\/p>/, (_m, p: string) => p + esc(label) + "</p>");
  for (const [id, value] of Object.entries({
    promoPeriod: period ? "적용 기간 " + period : "적용 기간 확인 중",
    promoUpdated: meta?.updated ? "최종 업데이트 " + meta.updated : "",
    msbWk: label,
    msbRg: period,
    msLabel: label,
    msPeriod: period ? "적용 기간 " + period : "최신 조건은 앱 공지를 확인해 주세요",
  })) out = replaceText(out, id, value);
  out = out.replace(/(<p class="pcap" id="promoCap">)[^\n]*?<\/p>/, (_m, p: string) => p + esc(label + " · 적용 기간 " + period) + "</p>");
  return state.kind === "verified" && meta?.v
    ? out.replace('id="promoImg" src="/promo-banner"', `id="promoImg" src="/promo-banner?v=${meta.v}"`)
    : out.replace(/<div class="promo reveal" id="promoBox">[\s\S]*?(?=<div class="rnote">)/, "");
}
