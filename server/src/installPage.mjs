import { htmlText } from './publicInfo.mjs';
import { DEFAULT_SITE_LANG, isSiteLang } from './ohabout-site/routes.mjs';

// 공식 사이트를 내지 않는 서버(ROOM_OFFICIAL_SITE)의 /install: 이 서버에서 Mac 앱을 설치하는 방법만 보여 줍니다.
// 초대 페이지(invitePage.mjs)의 [설치 안내] 링크와 서버 주소를 브라우저로 연 사람이 여기로 옵니다.
export const installPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const TEXT = {
  ko: {
    title: '설치 안내 · Oh! About', heading: 'Oh! About 설치 안내',
    command: (origin) => `curl -fsSL "${origin}/install.sh?lang=ko" | bash`,
    version: (v, arch) => `<p>이 서버에 올라온 앱: <strong>${v}</strong> · ${arch}</p>`,
    terminal: '<p>Mac에서 터미널을 열고 아래 한 줄을 실행하면 앱을 설치하고 이 서버에 연결해요. 이미 설치했다면 같은 명령으로 업데이트해요.</p>',
    zip: (href, origin) => `<p>터미널을 쓰지 않으려면 <a href="${href}">앱 파일(ZIP)</a>을 내려받아 압축을 풀고, OhAbout을 응용 프로그램 폴더로 끌어다 놓은 뒤 그곳에서 열어요. 이때는 로그인 화면의 서버를 <code>${origin}</code> 로 바꿔 주세요.</p><p>처음 열 때 macOS가 인터넷에서 받은 앱을 열지 물어볼 수 있어요. [열기]를 눌러 주세요. 열리지 않으면 시스템 설정 › 개인정보 보호 및 보안에서 [그래도 열기]를 눌러요.</p>`,
    none: '<p role="status">설치할 앱이 아직 없어요. 잠시 뒤에 다시 시도하거나 이 서버의 관리자에게 문의해 주세요.</p>',
    afterApproval: '설치한 뒤 초대받은 이메일 주소로 가입하거나 로그인해요. 승인 대기가 표시되면 승인 후 로그인해요. 회사에서 바로 가입을 허용하면 같은 도메인의 이메일을 인증한 뒤 바로 가입할 수 있어요.',
    afterOpen: '설치한 뒤 초대받은 이메일 주소로 가입하거나 로그인해요. 회사 계정에는 회사 관리자가 정한 가입 정책이 적용돼요. 개인 계정은 가입한 뒤 바로 로그인할 수 있어요.',
    contact: '<p>계정이나 승인에 관한 것은 이 서버의 관리자에게 문의해 주세요.</p>',
  },
  en: {
    title: 'Install guide · Oh! About', heading: 'Install Oh! About',
    // zsh 는 따옴표 없는 ? 를 글로로 읽어 오류를 내므로 주소를 따옴표로 묶어요.
    command: (origin) => `curl -fsSL "${origin}/install.sh?lang=en" | bash`,
    version: (v, arch) => `<p>App on this server: <strong>${v}</strong> · ${arch}</p>`,
    terminal: '<p>Open Terminal on your Mac and run the line below to install the app and connect it to this server. If you have already installed it, the same command updates it.</p>',
    zip: (href, origin) => `<p>If you would rather not use Terminal, download the <a href="${href}">app file (ZIP)</a>, unzip it, drag OhAbout into your Applications folder, then open it from there. Then change the server on the sign-in screen to <code>${origin}</code>.</p><p>The first time, macOS may ask whether to open an app downloaded from the internet. Choose Open. If it won\'t open, go to System Settings › Privacy &amp; Security and choose Open Anyway.</p>`,
    none: '<p role="status">There is no app to install yet. Please try again later or contact this server\'s administrator.</p>',
    afterApproval: 'After installing, sign up or sign in with the email address you were invited with. If you see a pending status, sign in after approval. If your company allows automatic signup, verify your company email to join directly.',
    afterOpen: 'After installing, sign up or sign in with the email address you were invited with. The company administrator sets the signup policy for company accounts. Personal accounts can sign in right after signing up.',
    contact: '<p>For anything about your account or approval, contact this server\'s administrator.</p>',
  },
};

// origin: 설치 스크립트가 붙을 이 서버의 주소(originOf). info: 올라온 앱의 version.json(없으면 null). approval: 가입에 관리자 승인이 필요한지.
// lang: 방문자 언어(visitorLang). 사이트가 내용을 가진 언어가 아니면 기본 언어로 보여 줘요.
export function installPage({ origin, info = null, approval = true, lang = DEFAULT_SITE_LANG }) {
  if (!isSiteLang(lang)) lang = DEFAULT_SITE_LANG;
  const t = TEXT[lang];
  const command = t.command(origin);
  const app = info
    ? `${t.version(htmlText(info.version), htmlText(info.arch))}
  ${t.terminal}
  <pre><code>${htmlText(command)}</code></pre>
  ${t.zip(`/download/${encodeURIComponent(info.file)}`, htmlText(origin))}`
    : t.none;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title}</title>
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
  <h1>${t.heading}</h1>
  ${app}
  <p>${approval ? t.afterApproval : t.afterOpen}</p>
  ${t.contact}
</main>
</body>
</html>`;
}
