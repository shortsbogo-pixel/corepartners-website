import { createFileRoute } from "@tanstack/react-router";
import homeHtml from "../site/home.html?raw";
import { showAdminLink } from "../lib/admin-access.server";
import { renderCurrentPublicMissions } from "../lib/public-missions.server";

export const Route = createFileRoute("/")({
  server: {
    handlers: {
      GET: async () => {
        const html = await renderCurrentPublicMissions(homeHtml);
        const link = showAdminLink() ? ' <a href="/admin#mission-update" rel="nofollow">관리자</a>' : "";
        return new Response(html.replace("<!--admin-link-->", link), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache, must-revalidate",
          },
        });
      },
    },
  },
});
