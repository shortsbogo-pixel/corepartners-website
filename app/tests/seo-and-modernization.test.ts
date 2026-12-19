import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { renderErrorPage } from "../src/lib/error-page";

const APP_DIR = path.resolve(import.meta.dir, "..");
const SITE_DIR = path.join(APP_DIR, "src", "site");

const PUBLIC_PAGES = [
  { file: "home.html", canonical: "https://corepartners.kr/" },
  { file: "about.html", canonical: "https://corepartners.kr/about" },
  { file: "center.html", canonical: "https://corepartners.kr/center" },
  { file: "coupang.html", canonical: "https://corepartners.kr/coupang-plus" },
  { file: "docs.html", canonical: "https://corepartners.kr/docs" },
  { file: "privacy.html", canonical: "https://corepartners.kr/privacy" },
  { file: "rent.html", canonical: "https://corepartners.kr/rent" },
  { file: "store.html", canonical: "https://corepartners.kr/store" },
] as const;

describe("PROJECT A V1.2.2 — Higgsfield 런타임 분리 및 SEO·한국어 브랜딩 회귀 검증", () => {
  test("1. 프로덕션 셸(__root.tsx, vite.config.ts)에 미사용 Higgsfield 런타임·브랜딩이 남지 않는다", () => {
    const rootTsx = fs.readFileSync(path.join(APP_DIR, "src", "routes", "__root.tsx"), "utf8");
    const viteCfg = fs.readFileSync(path.join(APP_DIR, "vite.config.ts"), "utf8");

    expect(rootTsx).not.toContain("@higgsfield/quanta");
    expect(rootTsx).not.toContain("design-inspector/runtime");
    expect(rootTsx).not.toContain("Higgsfield App");
    expect(rootTsx).not.toContain("@Higgsfield");
    expect(rootTsx).toContain('<html lang="ko">');
    expect(rootTsx).toContain("페이지를 찾을 수 없습니다");

    expect(viteCfg).not.toContain("higgsfieldDesignInspectorVitePlugin");
    expect(viteCfg).not.toContain("higgsfieldDesignSourceBabelPlugin");
  });

  test("2. SSR 비상 오류 페이지(error-page.ts)가 한국어 코아파트너스 브랜딩 및 noindex를 포함한다", () => {
    const html = renderErrorPage();
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).toContain("코아파트너스");
    expect(html).toContain("042-672-0901");
  });

  test("3. 8대 공개 HTML 페이지 모두 한국어 선언, 고유 title, 고유 og:title, canonical, viewport를 갖춘다", () => {
    const seenTitles = new Set<string>();
    const seenOgTitles = new Set<string>();

    for (const page of PUBLIC_PAGES) {
      const html = fs.readFileSync(path.join(SITE_DIR, page.file), "utf8");
      expect(html).toMatch(/<html\s+lang="ko"/i);
      expect(html).toContain(`<link rel="canonical" href="${page.canonical}">`);
      expect(html).toContain('name="viewport"');

      const titleMatch = /<title>([^<]+)<\/title>/i.exec(html);
      expect(titleMatch?.[1]).toBeTruthy();
      seenTitles.add(titleMatch![1]!.trim());

      const ogTitleMatch = /<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(html);
      expect(ogTitleMatch?.[1]).toBeTruthy();
      seenOgTitles.add(ogTitleMatch![1]!.trim());
    }

    expect(seenTitles.size).toBe(PUBLIC_PAGES.length);
    expect(seenOgTitles.size).toBe(PUBLIC_PAGES.length);
  });

  test("4. robots.txt는 /admin 및 /api/ 크롤링을 차단하고 sitemap.xml은 8개 canonical URL을 포함한다", () => {
    const robotsSrc = fs.readFileSync(path.join(APP_DIR, "src", "routes", "robots[.]txt.ts"), "utf8");
    const sitemapSrc = fs.readFileSync(path.join(APP_DIR, "src", "routes", "sitemap[.]xml.ts"), "utf8");

    expect(robotsSrc).toContain("Disallow: /admin");
    expect(robotsSrc).toContain("Disallow: /api/");
    expect(robotsSrc).toContain("Sitemap: ${SITE}/sitemap.xml");

    for (const page of PUBLIC_PAGES) {
      const pathPart = page.canonical.replace("https://corepartners.kr", "");
      expect(sitemapSrc).toContain(`path: '${pathPart}'`);
    }
    expect(sitemapSrc).not.toContain("/admin");
  });

  test("5. 8대 공개 HTML에 구식 Higgsfield 표기가 없고 privacy.html 호스팅 수탁자 및 CSP data: 폰트가 현행화되었다", () => {
    for (const page of PUBLIC_PAGES) {
      const html = fs.readFileSync(path.join(SITE_DIR, page.file), "utf8");
      expect(html.toLowerCase()).not.toContain("higgsfield");
    }
    const privacyHtml = fs.readFileSync(path.join(SITE_DIR, "privacy.html"), "utf8");
    expect(privacyHtml).toContain("Cloudflare, Inc.");

    const secHeaders = fs.readFileSync(
      path.join(APP_DIR, "src", "lib", "security-headers.server.ts"),
      "utf8",
    );
    expect(secHeaders).toContain("font-src 'self' data:");
  });

  test("6. 다크 네이비·웜 골드 메인 히어로 개편(플래시/빛줄기/패럴랙스/WebP)과 배민플러스 표기가 정상 반영된다", () => {
    const commonCss = fs.readFileSync(
      path.join(APP_DIR, "public", "assets", "site-common.css"),
      "utf8",
    );
    const coupangCss = fs.readFileSync(
      path.join(APP_DIR, "public", "assets", "site-coupang.css"),
      "utf8",
    );
    const homeHtml = fs.readFileSync(path.join(SITE_DIR, "home.html"), "utf8");
    const heroWebpPath = path.join(APP_DIR, "public", "assets", "hero-visual-bg.webp");

    expect(fs.existsSync(heroWebpPath)).toBe(true);
    const heroWebpSize = fs.statSync(heroWebpPath).size;
    expect(heroWebpSize).toBeGreaterThan(1024);
    expect(heroWebpSize).toBeLessThanOrEqual(180 * 1024);

    expect(commonCss).toContain("#0B1528");
    expect(commonCss).toContain("#112240");
    expect(commonCss).toContain("#E5B85C");
    expect(commonCss).toContain("#C5A059");
    expect(commonCss).toContain("#CBD5E1");
    expect(commonCss).toContain("#2FA4B8");
    expect(commonCss).toContain("cpFlareBreathe");
    expect(commonCss).toContain("cpBokehFloat");
    expect(commonCss).toContain("cpHorizonFlash");
    expect(commonCss).toContain("cpStreakFlow");
    expect(commonCss).toContain("cpGoldSweep");
    expect(commonCss).toContain("hero-stage");
    expect(commonCss).toContain("btn-metallic");
    expect(commonCss).toContain("prefers-reduced-motion");
    expect(commonCss.toLowerCase()).not.toContain("#d1fe17");
    expect(coupangCss.toLowerCase()).not.toContain("#d1fe17");

    expect(homeHtml).toContain("hero-visual-bg.webp?v=20261219g3");
    expect(homeHtml).toContain("hero-stage");
    expect(homeHtml).toContain("hero-bokeh");
    expect(homeHtml).toContain("hero-horizon-flash");
    expect(homeHtml).toContain("hero-flare");
    expect(homeHtml).toContain("hero-streaks");
    expect(homeHtml).toContain("btn-metallic");
    expect(homeHtml).toContain("대전 배달 인프라 · 오토바이 센터");
    expect(homeHtml).toContain("쿠팡이츠플러스");
    expect(homeHtml).toContain("배달대행 · 오토바이센터");
    expect(homeHtml).toContain("대표문의");
    expect(
      homeHtml.includes("사업 영역 보기") || homeHtml.includes("라이더 지원하기"),
    ).toBe(true);
    expect(homeHtml).toContain("배달대행 (쿠팡·배민·바로고)");
    expect(homeHtml).toContain("오토바이 센터 2개소");
    expect(homeHtml).not.toContain("AI SaaS");
    expect(homeHtml).toContain("prefers-reduced-motion");

    for (const page of PUBLIC_PAGES) {
      const html = fs.readFileSync(path.join(SITE_DIR, page.file), "utf8");
      expect(html.toLowerCase()).not.toContain("#d1fe17");
      expect(html).not.toContain("배민플러스 · 준비중");
      expect(html).not.toContain("모집 페이지 준비 중");
      if (page.file !== "privacy.html") {
        expect(html).toContain("site-common.css?v=20261219g3");
      }
      if (page.file === "home.html" || page.file === "about.html") {
        expect(html).toContain("배민플러스 배달대행 운영 중");
      }
    }
  });
});
