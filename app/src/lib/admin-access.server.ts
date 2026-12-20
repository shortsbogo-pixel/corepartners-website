import { adminIdentity, type AccessSettings } from "./admin-access";
import { bindings } from "./bindings.server";

type AdminEnvironment = AccessSettings & { ADMIN_ACCESS_WRITES_ENABLED?: string; ADMIN_ACCESS_LINK_ENABLED?: string };
const settings = () => bindings() as AdminEnvironment;

export function showAdminLink() {
  const e = settings();
  return e.ADMIN_ACCESS_LINK_ENABLED === "1" && !!e.ADMIN_ACCESS_TEAM && !!e.ADMIN_ACCESS_AUD && !!e.ADMIN_ACCESS_EMAILS;
}

export async function requireAdmin(request: Request, write = false): Promise<Response | null> {
  const e = settings();
  const who = !write || e.ADMIN_ACCESS_WRITES_ENABLED === "1" ? await adminIdentity(request, e) : null;
  return who ? null : new Response("승인된 관리자 계정으로 로그인해 주세요.", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
