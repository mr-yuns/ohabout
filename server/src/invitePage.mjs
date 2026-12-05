import { createHash } from 'node:crypto';

const launch = `
const token = window.location.hash.slice(1);
if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
  const open = document.getElementById('open');
  open.href = 'ohabout://invite/' + token;
  open.hidden = false;
} else {
  document.getElementById('invalid').hidden = false;
}
`;
const scriptHash = createHash('sha256').update(launch).digest('base64');

export const invitePageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
};

export const invitePage = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>채널 초대 · ohabout</title>
<style>
  :root { color-scheme: light dark }
  body { font: 1rem/1.55 system-ui, sans-serif; margin: 0; padding: 3rem 1.25rem }
  main { max-width: 30rem; margin: 0 auto }
  h1 { font-size: 1.65rem }
  .open { display: inline-block; padding: .65rem 1rem; color: #fff; background: #264cb4; border-radius: .5rem; text-decoration: none }
  [hidden] { display: none !important }
</style>
</head>
<body>
<main>
  <h1>ohabout 채널 초대</h1>
  <p>초대받은 이메일의 계정으로 로그인하고 초대를 수락하면 채널이 열려요.</p>
  <p><a id="open" class="open" hidden>ohabout에서 열기</a></p>
  <p id="invalid" hidden role="alert">초대 링크가 올바르지 않아요. 받은 링크 전체를 다시 열어 주세요.</p>
  <p>앱이 없다면 <a href="/install">설치 안내</a>를 확인한 뒤 이 링크를 다시 열어 주세요.</p>
</main>
<script>${launch}</script>
</body>
</html>`;
