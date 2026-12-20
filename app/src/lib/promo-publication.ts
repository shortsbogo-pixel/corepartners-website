import type { MissionConfig } from "./mission-config.ts";
import type { PromoMeta } from "./promo-meta.ts";

export const PUBLICATION_KEY = "promo-publication/current";
export const PUBLICATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const imageKey = (id: string) => `promo-publication/images/${id}`;
export type PromoPublication = {
  meta: PromoMeta & {savedAt: string};
  config: MissionConfig;
};

type Put = (key: string, body: string | ArrayBuffer, type: string) => Promise<unknown>;

// Only the final write changes what public readers see. Image URLs bind to
// immutable bytes, so even a reader with the old HTML gets the old image.
export async function publishPromo(put: Put, image: ArrayBuffer, type: string, p: PromoPublication) {
  if (!PUBLICATION_ID.test(p.meta.v)) throw new Error("Invalid publication version");
  await put(imageKey(p.meta.v), image, type);
  await put(`promo-publication/history/${p.meta.v}`, JSON.stringify(p), "application/json");
  await put(PUBLICATION_KEY, JSON.stringify(p), "application/json");
}
