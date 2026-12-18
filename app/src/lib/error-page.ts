export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>일시적인 연결 오류 | 코아파트너스</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <style>
      body { font: 15px/1.6 'Pretendard', system-ui, -apple-system, sans-serif; background: #07152a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 2rem; background: #0e2647; border: 1px solid rgba(255,255,255,.15); border-radius: 1rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #cbd5e1; margin: 0 0 1.5rem; font-size: 0.92rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.6rem 1.1rem; border-radius: 0.5rem; font: inherit; font-weight: 700; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #d1fe17; color: #07152a; }
      .secondary { background: transparent; color: #fff; border-color: rgba(255,255,255,.28); }
      .tel { margin-top: 1.25rem; font-size: 0.82rem; color: #94a3b8; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>일시적인 연결 오류가 발생했습니다</h1>
      <p>페이지를 불러오는 중 문제가 발생했습니다. 잠시 후 다시 시도하거나 공식 홈페이지로 이동해 주세요.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">다시 시도</button>
        <a class="secondary" href="/">홈으로 이동</a>
      </div>
      <div class="tel">코아파트너스 대표 상담: 042-672-0901</div>
    </div>
  </body>
</html>`;
}
