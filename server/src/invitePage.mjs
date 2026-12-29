import { createHash } from 'node:crypto';
import { standalonePage } from './ohabout-site/standalone.mjs';
import { DEFAULT_SITE_LANG } from './ohabout-site/routes.mjs';

// 이 글은 언어와 상관없이 브라우저로 그대로 나가요. 주석은 밖에 적어요.
// - 같은 탭에서 # 뒤만 다른 초대로 바뀌면 다시 읽어, 단추가 앞 초대를 가리키지 않게 해요.
// - 앱이 없는 폰에는 설치할 것이 없어, 설치 안내 대신 Mac에서 열도록 링크를 복사하게 해요. iPad 는 Mac 과 같은 이름을 대서 터치로 가려요.
// - http 로 연 서버에서는 clipboard 를 쓸 수 없어 글자를 선택해 복사해요(설치 안내의 [복사]와 같음).
const launch = `
window.onhashchange = () => window.location.reload();
const token = window.location.hash.slice(1);
if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
  const open = document.getElementById('open');
  open.href = 'ohabout://invite/' + token;
  open.hidden = false;
  if (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    document.getElementById('mac').hidden = true;
    document.getElementById('phone').hidden = false;
    const copy = document.getElementById('copy'), failed = document.getElementById('copy-failed'), word = copy.textContent;
    const link = window.location.origin + window.location.pathname + '#' + token;
    let reset;
    copy.addEventListener('click', async () => {
      clearTimeout(reset);
      let copied = false;
      try {
        await navigator.clipboard.writeText(link);
        copied = true;
      } catch {
        const text = document.createElement('span'), range = document.createRange(), selected = window.getSelection();
        text.className = 'copy-text';
        text.textContent = link;
        document.body.append(text);
        range.selectNodeContents(text);
        selected.removeAllRanges();
        selected.addRange(range);
        try { copied = document.execCommand('copy'); } catch {}
        selected.removeAllRanges();
        text.remove();
      }
      failed.hidden = copied;
      copy.textContent = copied ? copy.dataset.success : word;
      reset = setTimeout(() => { copy.textContent = word; }, 2000);
    });
  }
} else {
  document.getElementById('invalid').hidden = false;
  for (const part of document.querySelectorAll('[data-valid]')) part.hidden = true;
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
    phone: '앱이 없다면 Mac에서 이 링크를 열어 주세요.', copy: '링크 복사', copied: '복사됨',
    copyFailed: '링크를 복사하지 못했어요. 주소창의 주소를 복사해 주세요.',
  },
  en: {
    title: 'Channel invite · Oh! About', heading: 'Oh! About channel invite',
    intro: 'Sign in with the account for the invited email address and accept the invite to open the channel.',
    open: 'Open in Oh! About',
    invalid: 'This invite link is not valid. Open the full link you received again.',
    noApp: 'If you do not have the app, check the <a href="/install">install guide</a> and then open this link again.',
    phone: 'No app? Open this link on a Mac.', copy: 'Copy link', copied: 'Copied',
    copyFailed: 'Could not copy the link. Copy it from the address bar.',
  },
};

// 초대 링크 주소(/invite#토큰)는 앱이 만들어 고정이라 언어를 주소에 담을 수 없어요. 언어는 visitorLang 이 정해 주고, 이 쪽은 언어별 쪽 하나씩을 내줘요.
export const invitePageFor = lang => invitePages[Object.hasOwn(invitePages, lang) ? lang : DEFAULT_SITE_LANG];
const invitePages = Object.fromEntries(Object.entries(TEXT).map(([lang, t]) => [lang, standalonePage({
  title: t.title, glyph: 'users', lang,
  body: `<h1>${t.heading}</h1>
<p data-valid>${t.intro}</p>
<div class="acts" data-valid><a id="open" class="btn" hidden>${t.open}</a></div>
<p id="invalid" class="warn" hidden role="alert">${t.invalid}</p>
<p id="mac" class="small" data-valid>${t.noApp}</p>
<div id="phone" class="then" hidden><p class="small">${t.phone}</p>
<div class="acts"><button id="copy" type="button" class="btn quiet" aria-live="polite" data-success="${t.copied}">${t.copy}</button></div>
<p id="copy-failed" class="small" role="alert" hidden>${t.copyFailed}</p></div>`,
  script: `<script>${launch}</script>`,
})]));
