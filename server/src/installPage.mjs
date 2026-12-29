import { createHash } from 'node:crypto';
import { htmlText } from './publicInfo.mjs';
import { copy as siteText } from './ohabout-site/content.mjs';
import { icon } from './ohabout-site/icons.mjs';
import { DEFAULT_SITE_LANG, isSiteLang } from './ohabout-site/routes.mjs';
import { standalonePage } from './ohabout-site/standalone.mjs';

// 명령 [복사]: 공식 설치 안내(ohabout-site/site.js 의 data-copy)와 같은 동작. http 로 연 서버에서는 clipboard 를 쓸 수 없어 글자를 선택해 복사해요.
const COPY_SCRIPT = `
const button = document.getElementById('copy');
if (button) {
  const code = document.getElementById('command'), failed = document.getElementById('copy-failed'), word = button.querySelector('span'), normal = word.textContent;
  let reset;
  button.hidden = false;
  button.addEventListener('click', async () => {
    clearTimeout(reset);
    let copied = false;
    try {
      await navigator.clipboard.writeText(code.textContent);
      copied = true;
    } catch {
      const range = document.createRange(), selected = window.getSelection();
      range.selectNodeContents(code);
      selected.removeAllRanges();
      selected.addRange(range);
      try { copied = document.execCommand('copy'); } catch {}
      if (copied) selected.removeAllRanges();
    }
    failed.hidden = copied;
    word.textContent = copied ? button.dataset.success : normal;
    reset = setTimeout(() => { word.textContent = normal; }, 2000);
  });
}
`;
const scriptHash = createHash('sha256').update(COPY_SCRIPT).digest('base64');

// 공식 사이트를 내지 않는 서버(ROOM_OFFICIAL_SITE)의 /install: 이 서버에서 Mac 앱을 설치하는 방법만 보여 줍니다.
// 초대 페이지(invitePage.mjs)의 [설치 안내] 링크와 서버 주소를 브라우저로 연 사람이 여기로 옵니다.
export const installPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
};

const TEXT = {
  ko: {
    title: '설치 안내 · Oh! About', heading: 'Oh! About 설치 안내',
    command: (origin) => `curl -fsSL "${origin}/install.sh?lang=ko" | bash`,
    version: (v, needs) => `버전 <strong>${v}</strong> · ${needs}`,
    terminal: '터미널을 열고 아래 명령을 실행하면 앱을 설치하고 이 서버에 연결해요. 이미 설치했다면 새 버전으로 업데이트해요.',
    zipTitle: '터미널 없이 설치하기',
    zip: (href, origin) => `<a href="${href}">앱 파일(ZIP)</a>을 다운로드해 압축을 풀고, OhAbout을 응용 프로그램 폴더로 끌어다 놓은 뒤 그곳에서 열어요. 로그인 화면의 서버 주소는 <code>${origin}</code>로 바꿔 주세요.`,
    none: '설치할 앱이 아직 없어요. 잠시 뒤에 다시 시도하거나 이 서버의 관리자에게 문의해 주세요.',
    afterApproval: '설치한 뒤 초대받은 이메일 주소로 가입하거나 로그인해요. 승인 대기가 표시되면 승인 후 로그인해요. 회사에서 바로 가입을 허용하면 같은 도메인의 이메일을 인증한 뒤 바로 가입할 수 있어요.',
    afterOpen: '설치한 뒤 초대받은 이메일 주소로 가입하거나 로그인해요. 회사 계정에는 회사 관리자가 정한 가입 정책이 적용돼요. 개인 계정은 가입한 뒤 바로 로그인할 수 있어요.',
    contact: '계정이나 승인에 관한 것은 이 서버의 관리자에게 문의해 주세요.',
  },
  en: {
    title: 'Install guide · Oh! About', heading: 'Install Oh! About',
    // zsh 는 따옴표 없는 ? 를 글로로 읽어 오류를 내므로 주소를 따옴표로 묶어요.
    command: (origin) => `curl -fsSL "${origin}/install.sh?lang=en" | bash`,
    version: (v, needs) => `Version <strong>${v}</strong> · ${needs}`,
    terminal: 'Open Terminal and run the command below to install the app and connect it to this server. If you already have the app, this updates it.',
    zipTitle: 'Install without Terminal',
    zip: (href, origin) => `Download the <a href="${href}">app file (ZIP)</a>, unzip it, drag OhAbout into your Applications folder, then open it from there. On the sign-in screen, change the server address to <code>${origin}</code>.`,
    none: 'There is no app to install yet. Please try again later or contact this server\'s administrator.',
    afterApproval: 'After installing, sign up or sign in with the email address you were invited with. If you see a pending status, sign in after approval. If your company allows automatic signup, verify your company email to join directly.',
    afterOpen: 'After installing, sign up or sign in with the email address you were invited with. The company administrator sets the signup policy for company accounts. Personal accounts can sign in right after signing up.',
    contact: 'For anything about your account or approval, contact this server\'s administrator.',
  },
};

// origin: 설치 스크립트가 붙을 이 서버의 주소(originOf). info: 올라온 앱의 version.json(없으면 null). approval: 가입에 관리자 승인이 필요한지.
// lang: 방문자 언어(visitorLang). 사이트가 내용을 가진 언어가 아니면 기본 언어로 보여 줘요. 필요한 Mac·처음 열 때의 안내·복사 단추 글은 공식 설치 안내의 것을 써요.
export function installPage({ origin, info = null, approval = true, lang = DEFAULT_SITE_LANG }) {
  if (!isSiteLang(lang)) lang = DEFAULT_SITE_LANG;
  const t = TEXT[lang], site = siteText[lang];
  const after = approval ? t.afterApproval : t.afterOpen;
  const app = info
    ? `<p class="small">${t.version(htmlText(info.version), info.arch === 'arm64' ? site.requirements : htmlText(info.arch))}</p>
<p>${t.terminal}</p>
<div class="term"><code id="command">${htmlText(t.command(origin))}</code><button id="copy" type="button" class="copy" data-success="${site.copied}" hidden>${icon('copy')}<span aria-live="polite">${site.copy}</span></button></div>
<p id="copy-failed" class="small" role="alert" hidden>${site.copyFailed}</p>
<details class="fold"><summary>${t.zipTitle}</summary><div class="in"><p>${t.zip(`/download/${encodeURIComponent(info.file)}`, htmlText(origin))}</p><p>${site.firstOpen}</p></div></details>
<p>${after}</p>
<p class="small">${t.contact}</p>`
    : `<p role="status">${t.none}</p>`;
  return standalonePage({ title: t.title, glyph: 'download', lang, body: `<h1>${t.heading}</h1>\n${app}`, script: info ? `<script>${COPY_SCRIPT}</script>` : '' });
}
