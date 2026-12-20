import { bindings } from "./bindings.server";
import { readPromoPublication } from "./promo-publication.server";
import { DEFAULT_MISSION_CONFIG, isOvernight } from "./mission-config";
import { loadMissionConfig } from "./mission-config.server";
import { renderPublicMission, resolvePublicMission } from "./public-missions";

async function loadPromoMetadata(): Promise<unknown> {
  try {
    const obj = await bindings().STORAGE?.get("promo-meta");
    return obj ? await obj.json() : null;
  } catch {
    return null;
  }
}

export async function loadCurrentPublicMissions(now = new Date(), options: { includeOvernight?: boolean } = {}) {
  try {
    const p = await readPromoPublication();
    if (p) {
      const stored = { config: p.config, source: "saved" as const, savedAt: p.meta.savedAt };
      const current = resolvePublicMission(stored, p.meta, now);
      if (current.kind !== "verified" && options.includeOvernight && p.config.owl.enabled) {
        const end = Date.parse(p.meta.end);
        if (Number.isFinite(end) && now.getTime() > end) {
          const day = new Date(end + 9 * 3600000).getUTCDay();
          const groups = p.config.owl.groups.filter(g => g.days.includes(day) && isOvernight(g));
          const until = Math.max(0, ...groups.map(g => {
            const [h, m] = g.to.split(":").map(Number);
            return (h * 60 + m + 1) * 60_000;
          }));
          if (now.getTime() <= end + until) return resolvePublicMission(stored, p.meta, new Date(end));
        }
      }
      return current;
    }
    const [stored, promo] = await Promise.all([loadMissionConfig(), loadPromoMetadata()]);
    return resolvePublicMission(stored, promo, now);
  } catch {
    return resolvePublicMission({ config: DEFAULT_MISSION_CONFIG, source: "default" }, null, now);
  }
}

export async function renderCurrentPublicMissions(html: string): Promise<string> {
  return renderPublicMission(html, await loadCurrentPublicMissions());
}
