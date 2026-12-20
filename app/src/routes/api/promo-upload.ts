import { createFileRoute } from "@tanstack/react-router";
import { requireAdmin } from "../../lib/admin-access.server";
import { bindings } from "../../lib/bindings.server";
import { validateMissionConfig } from "../../lib/mission-config";
import { publishPromo } from "../../lib/promo-publication";
import { buildPromoMeta, cleanField } from "../../lib/promo-meta";

const ALLOWED = new Set(["image/webp", "image/png", "image/jpeg"]);
const MAX_BYTES = 5 * 1024 * 1024;

// Publish the reviewed banner and mission terms as one version.
export const Route = createFileRoute("/api/promo-upload")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await requireAdmin(request, true);
        if (denied) return denied;
        const storage = bindings().STORAGE;
        if (!storage) return new Response("Storage not available", { status: 500 });

        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return new Response("잘못된 요청입니다.", { status: 400 });
        }
        const bad = (msg: string) =>
          new Response(msg, {
            status: 400,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });

        // ── 1) 배너 이미지(선택)
        const fileRaw = form.get("banner");
        const file = fileRaw instanceof File && fileRaw.size > 0 ? fileRaw : null;
        if (file) {
          if (!ALLOWED.has(file.type))
            return bad("webp / png / jpg 이미지만 업로드할 수 있습니다.");
          if (file.size > MAX_BYTES) return bad("파일이 너무 큽니다 (최대 5MB).");
        }

        // ── 2) 주차 라벨·기간
        const now = new Date();
        const label = cleanField(form.get("label"), 60);
        const start = cleanField(form.get("start"), 20);
        const end = cleanField(form.get("end"), 20);
        const built = buildPromoMeta({ label, start, end }, now);
        if (!built.ok) return bad(built.error);

        // ── 3) 미션 조건(선택)
        const missionsRaw = String(form.get("missions_json") ?? "").trim();
        let missions = null;
        if (missionsRaw) {
          if (String(form.get("confirm") ?? "") !== "1") {
            return bad(
              "미션 조건을 저장하려면 '배너와 조건을 대조해 확인했습니다'에 체크해 주세요.",
            );
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(missionsRaw);
          } catch {
            return bad("미션 조건 형식이 올바르지 않습니다.");
          }
          const v = validateMissionConfig(parsed);
          if (!v.ok) return bad("미션 조건을 확인해 주세요:\n- " + v.errors.join("\n- "));
          missions = v.config;
        }

        if (!file || !missions || !start || !end)
          return bad("게시하려면 배너 이미지, 시작·종료일, 확인된 미션 조건이 모두 필요합니다.");
        const today = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
        if (today < start || today > end)
          return bad("현재 적용 기간의 배너만 게시할 수 있습니다. 예정 배너는 시작일에 게시해 주세요.");

        try {
          await publishPromo(
            (k, body, contentType) => storage.put(k, body, { httpMetadata: { contentType } }),
            await file.arrayBuffer(),
            file.type,
            { meta: { ...built.meta, v: crypto.randomUUID(), savedAt: now.toISOString() }, config: missions },
          );
        } catch {
          return new Response("게시를 완료하지 못했습니다. 관리자 화면에서 현재 게시본을 확인해 주세요.", { status: 503 });
        }

        // back to the admin page with a success flag
        return Response.redirect(
          new URL(`/admin?promo=ok&saved=${encodeURIComponent(now.toISOString())}#mission-update`, request.url).toString(),
          303,
        );
      },
    },
  },
});
