import { htmlText } from './publicInfo.mjs';

// 공식 사이트를 내지 않는 서버(ROOM_OFFICIAL_SITE)의 /install: 이 서버에서 Mac 앱을 설치하는 방법만 보여 줍니다.
// 초대 페이지(invitePage.mjs)의 [설치 안내] 링크와 서버 주소를 브라우저로 연 사람이 여기로 옵니다.
export const installPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

// origin: 설치 스크립트가 붙을 이 서버의 주소(originOf). info: 올라온 앱의 version.json(없으면 null). approval: 가입에 관리자 승인이 필요한지.
export function installPage({ origin, info = null, approval = true }) {
  const command = `curl -fsSL ${origin}/install.sh | bash`;
  const app = info
    ? `<p>이 서버에 올라온 앱: <strong>${htmlText(info.version)}</strong> · ${htmlText(info.arch)}</p>
  <p>Mac에서 터미널을 열고 아래 한 줄을 실행하면 앱을 설치하고 이 서버에 연결해요. 이미 설치했다면 같은 명령으로 업데이트해요.</p>
  <pre><code>${htmlText(command)}</code></pre>
  <p>터미널을 쓰지 않으려면 <a href="/download/${encodeURIComponent(info.file)}">앱 파일(ZIP)</a>을 내려받아 압축을 풀고 응용 프로그램 폴더로 옮겨요. 이때는 로그인 화면의 서버를 <code>${htmlText(origin)}</code> 로 바꿔 주세요.</p>`
    : '<p role="status">이 서버에 올라온 앱이 아직 없어요. 서버 관리자에게 알려 주세요.</p>';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>설치 안내 · ohabout</title>
<style>
  :root { color-scheme: light dark }
  body { font: 1rem/1.55 system-ui, sans-serif; margin: 0; padding: 3rem 1.25rem }
  main { max-width: 36rem; margin: 0 auto }
  h1 { font-size: 1.65rem }
  pre { padding: .75rem 1rem; border: 1px solid #8884; border-radius: .5rem; overflow-x: auto }
</style>
</head>
<body>
<main>
  <h1>ohabout 설치 안내</h1>
  ${app}
  <p>설치한 뒤 초대받은 이메일 주소로 가입하거나 로그인해요. ${approval ? '이 서버에서는 관리자가 승인한 뒤에 로그인할 수 있어요.' : '회사 계정은 관리자 승인이 필요해요. 개인 계정은 가입한 뒤 바로 로그인할 수 있어요.'}</p>
  <p>계정이나 승인에 관한 것은 이 서버의 관리자에게 문의해 주세요.</p>
</main>
</body>
</html>`;
}
