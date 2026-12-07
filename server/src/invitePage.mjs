import { createHash } from 'node:crypto';
import { standalonePage } from './ohabout-site/standalone.mjs';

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

export const invitePage = standalonePage({
  title: '채널 초대 · ohabout', glyph: 'users',
  body: `<h1>ohabout 채널 초대</h1>
<p>초대받은 이메일의 계정으로 로그인하고 초대를 수락하면 채널이 열려요.</p>
<div class="acts"><a id="open" class="btn" hidden>ohabout에서 열기</a></div>
<p id="invalid" class="warn" hidden role="alert">초대 링크가 올바르지 않아요. 받은 링크 전체를 다시 열어 주세요.</p>
<p class="small">앱이 없다면 <a href="/install">설치 안내</a>를 확인한 뒤 이 링크를 다시 열어 주세요.</p>`,
  script: `<script>${launch}</script>`,
});
