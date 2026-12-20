import { bindings } from "./bindings.server";
import { validateMissionConfig } from "./mission-config";
import { PUBLICATION_ID, PUBLICATION_KEY, type PromoPublication } from "./promo-publication";

export async function readPromoPublication(): Promise<PromoPublication | null> {
  const obj = await bindings().STORAGE?.get(PUBLICATION_KEY);
  if (!obj) return null;
  const p = (await obj.json()) as Partial<PromoPublication> | null;
  if (!p?.meta || !PUBLICATION_ID.test(p.meta.v)) throw new Error("Invalid publication");
  const v = validateMissionConfig(p.config);
  if (!v.ok) throw new Error("Invalid publication config");
  return { meta: p.meta, config: v.config };
}
