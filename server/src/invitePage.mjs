import { createHash } from 'node:crypto';
import { standalonePage } from './ohabout-site/standalone.mjs';
import { DEFAULT_SITE_LANG } from './ohabout-site/routes.mjs';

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

const TEXT = {
  ko: {
    title: '채널 초대 · Oh! About', heading: 'Oh! About 채널 초대',
    intro: '초대받은 이메일의 계정으로 로그인하고 초대를 수락하면 채널이 열려요.',
    open: 'Oh! About에서 열기',
    invalid: '초대 링크가 올바르지 않아요. 받은 링크 전체를 다시 열어 주세요.',
    noApp: '앱이 없다면 <a href="/install">설치 안내</a>를 확인한 뒤 이 링크를 다시 열어 주세요.',
  },
  en: {
    title: 'Channel invite · Oh! About', heading: 'Oh! About channel invite',
    intro: 'Sign in with the account for the invited email address and accept the invite to open the channel.',
    open: 'Open in Oh! About',
    invalid: 'This invite link is not valid. Open the full link you received again.',
    noApp: 'If you do not have the app, check the <a href="/install">install guide</a> and then open this link again.',
  },
};

// 초대 링크 주소(/invite#토큰)는 앱이 만들어 고정이라 언어를 주소에 담을 수 없어요. 언어는 visitorLang 이 정해 주고, 이 쪽은 언어별 쪽 하나씩을 내줘요.
export const invitePageFor = lang => invitePages[Object.hasOwn(invitePages, lang) ? lang : DEFAULT_SITE_LANG];
const invitePages = Object.fromEntries(Object.entries(TEXT).map(([lang, t]) => [lang, standalonePage({
  title: t.title, glyph: 'users', lang,
  body: `<h1>${t.heading}</h1>
<p>${t.intro}</p>
<div class="acts"><a id="open" class="btn" hidden>${t.open}</a></div>
<p id="invalid" class="warn" hidden role="alert">${t.invalid}</p>
<p class="small">${t.noApp}</p>`,
  script: `<script>${launch}</script>`,
})]));
