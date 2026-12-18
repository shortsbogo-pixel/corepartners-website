import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import appCss from "../styles.css?url";
import appMetaJson from "../app-meta.json";

const DEFAULT_TITLE = "코아파트너스 · 대전 배달 인프라 종합기업";
const DEFAULT_DESCRIPTION =
  "대전 쿠팡이츠플러스·배민플러스 공식 협력사, 바로고·꼬르륵 배달대행, 진바이크 용전점·코아바이크 자양점 직영 오토바이 정비·렌트·판매.";

type AppMeta = {
  og_title?: string | null;
  og_description?: string | null;
  og_image_url?: string | null;
  favicon_url?: string | null;
  og_video_url?: string | null;
};

const appMeta = appMetaJson as AppMeta;

function toOwnAssetUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith("/")) return value;
  try {
    const u = new URL(value);
    if (u.hostname.endsWith(".higgsfield.app") || u.hostname.endsWith(".higgsfield-dev.app")) {
      return u.pathname + u.search;
    }
    return value;
  } catch {
    return value;
  }
}

function buildHead(meta: AppMeta) {
  const title = meta.og_title ?? DEFAULT_TITLE;
  const description = meta.og_description ?? DEFAULT_DESCRIPTION;
  const ogImage = toOwnAssetUrl(meta.og_image_url) ?? "https://corepartners.kr/og.png";
  const favicon = toOwnAssetUrl(meta.favicon_url) ?? "/favicon.png";
  const ogVideo = toOwnAssetUrl(meta.og_video_url);

  return {
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title },
      { name: "description", content: description },
      { name: "author", content: "코아파트너스 (CORE PARTNERS)" },
      { property: "og:locale", content: "ko_KR" },
      { property: "og:site_name", content: "코아파트너스" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: ogImage },
      { name: "twitter:image", content: ogImage },
      ...(ogVideo ? [{ property: "og:video", content: ogVideo }] : []),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: favicon, type: "image/png" },
    ],
  };
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#07152a] px-4 text-white">
      <div className="mx-auto max-w-md rounded-2xl border border-white/15 bg-[#0e2647] p-8 text-center shadow-2xl">
        <div className="inline-block rounded-full bg-[#d1fe17]/15 px-3 py-1 text-xs font-bold text-[#d1fe17]">
          404 · CORE PARTNERS
        </div>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight">페이지를 찾을 수 없습니다</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          요청하신 페이지 주소가 변경되었거나 삭제되었습니다. 아래 공식 메뉴에서 원하시는 서비스를 바로
          확인하실 수 있습니다.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            to="/"
            className="rounded-lg bg-[#d1fe17] px-4 py-2.5 text-sm font-bold text-[#07152a] no-underline hover:opacity-90"
          >
            홈으로 이동
          </Link>
          <a
            href="/coupang-plus"
            className="rounded-lg border border-white/25 px-4 py-2.5 text-sm font-semibold text-white no-underline hover:bg-white/10"
          >
            라이더 모집
          </a>
          <a
            href="/rent"
            className="rounded-lg border border-white/25 px-4 py-2.5 text-sm font-semibold text-white no-underline hover:bg-white/10"
          >
            오토바이 렌트
          </a>
          <a
            href="/center"
            className="rounded-lg border border-white/25 px-4 py-2.5 text-sm font-semibold text-white no-underline hover:bg-white/10"
          >
            정비센터 안내
          </a>
        </div>
        <p className="mt-5 text-xs text-slate-400">대표 상담문의: 042-672-0901</p>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#07152a] px-4 text-white">
      <div className="mx-auto max-w-md rounded-2xl border border-white/15 bg-[#0e2647] p-8 text-center shadow-2xl">
        <h1 className="text-xl font-extrabold">일시적인 오류가 발생했습니다</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          페이지를 불러오는 중 일시적인 문제가 발생했습니다. 잠시 후 다시 시도하거나 홈으로 이동해
          주세요.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="rounded-lg bg-[#d1fe17] px-4 py-2.5 text-sm font-bold text-[#07152a] hover:opacity-90"
          >
            다시 시도
          </button>
          <a
            href="/"
            className="rounded-lg border border-white/25 px-4 py-2.5 text-sm font-semibold text-white no-underline hover:bg-white/10"
          >
            홈으로 이동
          </a>
        </div>
        <p className="mt-5 text-xs text-slate-400">대표 상담문의: 042-672-0901</p>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => buildHead(appMeta),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <HeadContent />
      </head>
      <body className="bg-[#07152a] text-white antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  );
}
