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
    expect(privacyHtml).toContain("Anthropic PBC");
    expect(privacyHtml).toContain("Google LLC");
    expect(privacyHtml).toContain("AI 음성상담");
    expect(privacyHtml).toContain("1833-6972");
    expect(privacyHtml).toContain("2026. 12. 22");

    const homeHtml = fs.readFileSync(path.join(SITE_DIR, "home.html"), "utf8");
    const coupangHtml = fs.readFileSync(path.join(SITE_DIR, "coupang.html"), "utf8");
    const applyTs = fs.readFileSync(path.join(APP_DIR, "src", "routes", "api", "apply.ts"), "utf8");
    expect(homeHtml).toContain('id="inqConsent"');
    expect(homeHtml).toContain('id="inqConsentBox"');
    expect(coupangHtml).toContain('id="riderConsent"');
    expect(coupangHtml).toContain('id="riderConsentBox"');
    expect(applyTs).toContain("consent_required");

    const secHeaders = fs.readFileSync(
      path.join(APP_DIR, "src", "lib", "security-headers.server.ts"),
      "utf8",
    );
    expect(secHeaders).toContain("font-src 'self' data:");
  });

  test("6. 토탈 모빌리티 디자인 시스템(딥 네이비·비비드 블루·카카오 CTA·4축 GNB·Bento Grid·3대 기종·Local SEO)과 제외 키워드 차단이 정상 반영된다", () => {
    const commonCss = fs.readFileSync(
      path.join(APP_DIR, "public", "assets", "site-common.css"),
      "utf8",
    );
    const coupangCss = fs.readFileSync(
      path.join(APP_DIR, "public", "assets", "site-coupang.css"),
      "utf8",
    );
    const homeHtml = fs.readFileSync(path.join(SITE_DIR, "home.html"), "utf8");
    const rentHtml = fs.readFileSync(path.join(SITE_DIR, "rent.html"), "utf8");
    const centerHtml = fs.readFileSync(path.join(SITE_DIR, "center.html"), "utf8");

    const heroSlideAssets = [
      "hero-01-maintenance.webp",
      "hero-02-reception.webp",
      "hero-03-consulting.webp",
      "hero-04-showroom.webp",
      "hero-05-charging.webp",
      "hero-06-delivery.webp",
    ];
    for (const img of [...heroSlideAssets, "hero-visual-bg.webp", "model-gogoro.webp", "model-pcx.webp", "model-nmax.webp"]) {
      const p = path.join(APP_DIR, "public", "assets", img);
      expect(fs.existsSync(p)).toBe(true);
      const sz = fs.statSync(p).size;
      expect(sz).toBeGreaterThan(1024);
      expect(sz).toBeLessThanOrEqual(img.startsWith("hero-") ? 200 * 1024 : 80 * 1024);
    }

    expect(commonCss).toContain("button,input,select,textarea{font-family:inherit}");
    expect(commonCss).toContain("--font-display:'Paperlogy'");
    expect(commonCss).toContain("--font-body:'Wanted Sans Variable'");
    expect(commonCss).toContain("#080F1E");
    expect(commonCss).toContain("#162238");
    expect(commonCss).toContain("#F0C975");
    expect(commonCss).toContain("#FFF6D6");
    expect(commonCss).toContain("#00D2FF");
    expect(commonCss).toContain("#0B1528");
    expect(commonCss).toContain("#0F1E36");
    expect(commonCss).toContain("#E5B85C");
    expect(commonCss).toContain("#2563EB");
    expect(commonCss).toContain("#FEE500");
    expect(commonCss).toContain("--maxw:1200px");
    expect(commonCss).toContain(".hero-stage{");
    expect(commonCss).toContain("var(--focal-desktop");
    expect(commonCss).toContain("var(--focal-mobile");
    expect(commonCss).toContain("clamp(460px,60vw,720px)");
    expect(commonCss).toContain("clamp(500px,76svh,640px)");
    expect(commonCss).toContain("cpHeroKenBurns");
    expect(commonCss).toContain(".btn-gold{");
    expect(commonCss).toContain(".btn-metallic{");
    expect(commonCss).toContain("bento-grid");
    expect(commonCss).toContain("hero-rent-split");
    expect(commonCss).toContain(".btn-kakao{");
    expect(commonCss).toContain(".btn-outline-light{");
    expect(commonCss).toContain(".hero.hero-home .hero-chip{");
    expect(commonCss).toContain("prefers-reduced-motion");
    expect(commonCss.toLowerCase()).not.toContain("#d1fe17");
    expect(coupangCss.toLowerCase()).not.toContain("#d1fe17");

    for (const slideFile of heroSlideAssets) {
      expect(homeHtml).toContain(slideFile);
    }
    expect((homeHtml.match(/<h1\b/gi) ?? []).length).toBe(1);
    expect(homeHtml).toContain("HERO_INTERVAL_MS = 3200");
    expect(homeHtml).toContain('role="tablist"');
    expect(homeHtml).toContain('href="tel:0426720901"');
    expect(homeHtml).toContain('href="#services"');
    expect(homeHtml).toContain("--focal-desktop: 50% 50%; --focal-mobile: 38% 50%;");
    expect(homeHtml).not.toMatch(/id="hero(?:Home|Stage|Copy)"[^>]*aria-live/i);
    expect(homeHtml).toContain("대전 배달 인프라 · 오토바이 센터");
    expect(homeHtml).toContain("쿠팡이츠플러스 · 배달대행 · 오토바이센터");
    expect(homeHtml).toContain("hero-visual-bg.webp");
    expect(homeHtml).toContain("hero-stage");
    expect(homeHtml).toContain("btn-metallic");
    expect(homeHtml).toContain("사업 영역 보기");
    expect(homeHtml).toContain("정비 &amp; 사고 대물보험 처리");
    expect(homeHtml).toContain("배달대행 파트너십");
    expect(homeHtml).toContain("코아바이크 자양센터");
    expect(homeHtml).toContain("진바이크 용전센터");
    expect(homeHtml).toContain("MotorcycleRepair");
    expect(homeHtml).not.toContain("AI SaaS");

    expect(rentHtml).toContain("전기 vs 내연기관");
    expect(rentHtml).toContain("고고로 (Gogoro)");
    expect(rentHtml).toContain("혼다 PCX");
    expect(rentHtml).toContain("야마하 NMAX");
    expect(rentHtml).toContain("model-gogoro.webp");
    expect(rentHtml).toContain("model-pcx.webp");
    expect(rentHtml).toContain("model-nmax.webp");
    expect(rentHtml).toContain("중고 오토바이 매매");

    expect(centerHtml).toContain("사고 대물보험 처리 3단계");
    expect(centerHtml).toContain("코아바이크 자양센터");
    expect(centerHtml).toContain("진바이크 용전센터");

    const forbidden = ["예비창업자", "정부지원사업", "자금조달", "공간입주", "배민플러스 · 준비중", "모집 페이지 준비 중"];
    for (const page of PUBLIC_PAGES) {
      const html = fs.readFileSync(path.join(SITE_DIR, page.file), "utf8");
      expect(html.toLowerCase()).not.toContain("#d1fe17");
      for (const word of forbidden) {
        expect(html).not.toContain(word);
      }
      expect(html).toContain("Paperlogy-dynamic-subset.min.css");
      expect(html).toContain("wanted-sans@v1.0.3/packages/wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.min.css");
      expect(html).not.toContain("wanted-sans@v1.0.1");
      if (page.file !== "privacy.html") {
        expect(html).toContain("site-common.css?v=20261221f1");
        expect(html).toContain("정비·사고처리");
        expect(html).toContain("렌트·리스·매매");
        expect(html).toContain("배달대행 파트너십");
        expect(html).toContain("센터안내·상담");
        expect(html).toContain("카카오톡 빠른 상담");
      }
      if (page.file === "home.html" || page.file === "about.html") {
        expect(html).toContain("배민플러스 배달대행 운영 중");
      }
    }
  });
});
