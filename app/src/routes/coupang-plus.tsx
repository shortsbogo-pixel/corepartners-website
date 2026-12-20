import { createFileRoute } from "@tanstack/react-router";
import coupangHtml from "../site/coupang.html?raw";
import { renderCurrentPublicMissions } from "../lib/public-missions.server";

export const Route = createFileRoute("/coupang-plus")({
  server: {
    handlers: {
      GET: async () => {
        return new Response(await renderCurrentPublicMissions(coupangHtml), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache, must-revalidate",
          },
        });
      },
    },
  },
});
