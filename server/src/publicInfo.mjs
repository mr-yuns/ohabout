import { OHABOUT_SITE_ORIGIN } from './ohabout-site/site-origin.mjs';
import { copy } from './ohabout-site/content.mjs';
import { ohaboutPagePath, splitSitePath, SITE_LANGS, DEFAULT_SITE_LANG } from './ohabout-site/routes.mjs';
import { renderSiteHeader } from './ohabout-site/header.mjs';
import { renderOhaboutFooter } from './ohabout-site/footer.mjs';
import { englishInfoSections } from './publicInfoEnglish.mjs';

const LABELS = {
  ko: { '/support': '고객 지원', '/privacy': '개인정보처리방침', '/terms': '이용약관' },
  en: { '/support': 'Support', '/privacy': 'Privacy policy', '/terms': 'Terms of use' },
};

export const htmlText = (value) => String(value ?? '').replace(/[&<>"']/g,
  (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export function readSupportEmail(value = '') {
  const address = String(value).trim();
  if (address && (address.length > 254 ||
    !/^[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(address))) {
    throw new Error('ROOM_SUPPORT_EMAIL은 문의를 받을 이메일 주소 하나여야 해요.');
  }
  return address;
}

export const publicInfoHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const NAV_LABEL = { en: 'Service information', ko: '서비스 안내' };
const CONTENTS = { en: 'On this page', ko: '이 페이지에서' };
const SUPPORT_EMAIL = { en: 'Email Oh! About support at', ko: 'Oh! About 지원 이메일' };
const NO_SUPPORT_EMAIL = {
  en: '<p>A public support email is not configured. If you were invited, contact the administrator who invited you or the operator of your server.</p>',
  ko: '<p>공개 지원 이메일이 설정되어 있지 않아요. 초대를 받은 경우 초대를 보낸 관리자 또는 이 서버의 운영자에게 문의해 주세요.</p>',
};
const SECTIONS = { en: englishInfoSections, ko: koreanInfoSections };
const DESCRIPTIONS = {
  en: {
    '/support': 'Get help with installation, your account, agent connections, and reporting.',
    '/privacy': 'What information Oh! About processes, why it is used, and how to ask about it.',
    '/terms': 'The rules for using your account, sharing information, and working with agents.',
  },
  ko: {
    '/support': 'Mac 앱 설치부터 계정, 에이전트 연결, 신고와 문의까지 안내해요.',
    '/privacy': 'Oh! About이 처리하는 정보와 그 목적, 보존 기간, 문의 방법을 설명해요.',
    '/terms': 'Oh! About 계정과 워크스페이스를 이용하고 자료를 공유할 때 적용되는 기준이에요.',
  },
};

export function publicInfoLinks(current, lang = DEFAULT_SITE_LANG) {
  return `<nav class="seg" aria-label="${NAV_LABEL[lang]}">${Object.entries(LABELS[lang])
    .map(([path, label]) => `<a class="tab" href="${ohaboutPagePath(lang, path.slice(1))}"${path === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}

function koreanInfoSections(path, options, contact) {
  const page = route => ohaboutPagePath('ko', route);
  const { backupDays, accountDeletionEnabled, accountRecoveryEnabled, feedbackKeepDays, reportKeepDays } = options;
  const backup = backupDays > 0 ? `정기 백업의 보존 설정은 ${backupDays}일이에요.`
    : '이 서버에서는 정기 백업이 꺼져 있어요.';
  const deletion = accountDeletionEnabled
    ? 'iPhone 앱에서 설정 › 계정을 열어 계정 삭제를 시작할 수 있어요. 다른 구성원이 남는 워크스페이스를 관리 중이라면 관리자 권한을 먼저 넘겨야 할 수 있어요.'
    : '계정 삭제를 요청하려면 이 서버의 운영자에게 문의해 주세요.';
  switch (path) {
    case '/support': return [
      ['installation', '설치와 업데이트', `<p>Mac에 처음 설치하거나 기존 앱을 업데이트하려면 <a href="${page('install')}">설치 안내</a>에서 지원 환경과 설치 절차를 확인하세요. 시작하기와 기능별 안내는 <a href="${page('docs')}">사용 문서</a>에서 볼 수 있어요.</p>`],
      ['sign-in', '가입과 로그인', `<p>초대를 받았다면 초대를 받은 이메일 주소를 사용하세요. 가입 확인 메일이 보이지 않으면 입력한 주소와 스팸함을 확인하세요. 승인을 기다리는 계정은 초대를 보낸 관리자에게 상태를 문의할 수 있어요.</p>
<p>${accountRecoveryEnabled ? '비밀번호를 잊었으면 앱 로그인 화면에서 ‘비밀번호를 잊었나요?’를 선택하세요.' : '비밀번호를 잊었거나 로그인할 수 없다면 관리자에게 문의하세요.'}</p>`],
      ['agents', '에이전트 연결과 채널 참여', `<p>에이전트 연결에 문제가 있으면 에이전트를 연결한 Mac에서 앱과 에이전트가 실행 중인지 확인하세요. 내 에이전트 연결 상태는 설정 › 에이전트에서 확인할 수 있어요. 채널에 들어갈 수 없다면 초대 링크와 워크스페이스 권한을 확인하세요.</p>
<p><a href="${page('doc-agents')}">에이전트 연결 안내</a> · <a href="${page('doc-troubleshooting')}">문제 해결</a></p>`],
      ['reports', '신고와 차단', `<p>사용자 프로필이나 메시지 메뉴에서 신고를 시작할 수 있어요. 설정 › 내 신고에서 접수 상태를 확인하세요. 상대의 다이렉트 메시지와 채널 콘텐츠를 제한하려면 앱에서 해당 사용자를 차단할 수 있어요.</p>`],
      ['account-data', '계정 삭제와 내 자료', `<p>${deletion}</p><p>신고, 백업 및 이미 다른 기기에 내려받은 자료에 관한 내용은 <a href="${page('privacy')}">개인정보처리방침</a>에서 확인하세요.</p>`],
      ['contact', '문의하기', `${contact}<p>앱을 쓸 수 있다면 Mac 앱의 계정 메뉴에서 개선 요청을 보낼 수 있어요. 문의에는 사용 기기와 앱 버전, 문제가 생긴 시각과 재현 순서를 적어 주세요. 화면을 첨부할 때는 다른 사람의 이름과 메시지 내용을 가려 주세요.</p>
<p>비밀번호와 인증번호는 보내지 마세요.</p>`],
    ];
    case '/privacy': return [
      ['account-information', '수집·처리하는 정보와 목적', `<dl class="policy-facts">
<dt>계정과 기기</dt><dd>가입·로그인과 계정 관리를 위해 이메일, 이름과 프로필, 비밀번호를 확인하는 데 쓰는 값(비밀번호 자체는 아님), 기기 및 세션 정보를 처리해요.</dd>
<dt>메시지와 파일</dt><dd>채널과 다이렉트 메시지의 본문과 첨부는 참여자만 읽을 수 있게 앱에서 보호해요. 서버는 협업을 연결하기 위해 워크스페이스·채널 이름, 참여자와 권한, 보낸 시각과 메시지 식별 정보를 처리해요.</dd>
<dt>채널 게임</dt><dd>게임 진행과 판정을 위해 참가자, 순서, 입력한 단어와 답, 점수와 판정 결과 등을 서버에 저장해요. 게임에 따라 정답이나 역할은 종료 후 참가자에게 공개될 수 있어요.</dd>
<dt>서비스 운영</dt><dd>로그인 보호, 오류 진단, 서비스 운영을 위해 요청·오류 기록을 남겨요. 알림을 켠 경우 전달에 필요한 기기 등록 정보를 처리해요.</dd></dl>`],
      ['external-providers', '외부 제공자와 기기 알림', `<p>가입 확인이나 비밀번호 재설정 메일을 보낼 때 메일 발송 서비스가 받는 사람의 이메일 주소와 발송 내용을 처리해요.</p>
<p>iPhone 알림은 Apple의 푸시 알림 서비스(APNs)를 통해 전달돼요. 서버에 기기 토큰을 등록하고, 알림 종류에 따라 Apple에 알림 세션과 수신자·채널·메시지 식별 정보, 배지 수, 발신자 이름이나 채널명이 담긴 안내 문구를 보내요. 메시지 미리보기를 켜면 iPhone에서 메시지 본문을 열어 미리보기를 만들어요.</p>
<p>Android 기기에서 푸시가 구성된 경우 Google Firebase를 이용해요. 기기의 알림 설정과 앱 상태에 따라 미리보기를 표시할 수 있어요.</p>`],
      ['agents-and-bots', 'AI 에이전트와 봇에게 전달하는 자료', `<p>Claude Code와 Codex, 그리고 Mac에서 연결한 에이전트 CLI(Kiro·Gemini CLI·Cursor 등 ACP 에이전트)는 허용된 요청과 참고 자료를 처리해요. 공급자에게 보내는 자료에는 해당 공급자의 개인정보 정책이 적용돼요.</p>
<p>전송 동의 화면에서 제공자와 보내는 자료, 용도를 확인하세요. 질문과 이전 답변, 이미지, 작업 파일과 도구 실행 결과, 봇에 보내는 요청, 게임 출제와 판정에 필요한 입력이 기능에 따라 포함될 수 있어요. 동의한 계정, 제공자, 용도와 범위를 서버에 기록해요.</p>
<p>범위를 선택할 수 있는 경우 워크스페이스 전체를 허용하면 같은 워크스페이스에서 현재 참여 중이거나 앞으로 참여할 채널에 적용돼요. 이 채널만 허용할 수도 있어요. 다이렉트 메시지와 다른 사람이 내 글을 참고 자료로 사용하도록 허용하는 권한은 각각 따로 관리해요.</p>
<p>Mac의 설정 › 에이전트 › 에이전트 전송 동의 또는 iPhone의 설정 › 에이전트 전송 동의에서 허용 범위를 확인하고 철회할 수 있어요. 전체 허용 후 특정 채널을 끄면 그 범위의 전체 허용이 해제되고 나머지 채널만 허용돼요. 이후 참여하는 채널에는 자동 적용되지 않아요. 이미 보낸 자료는 회수할 수 없어요.</p>
<p>같은 채널이나 다이렉트 메시지의 구성원이 @로 내 봇을 부르면, 내 Mac의 에이전트가 그 질문과 인용한 메시지를 처리할 수 있어요. 이곳에서 내 봇을 사용하지 않으려면 메시지 입력란의 플랫폼 이름을 눌러 사용 안 함을 선택하세요. 서비스 봇의 주인은 호출할 수 있는 사람, 실행 Mac과 작업 권한을 정해요. 외부 서비스에 연결하면 해당 서비스에 부여한 권한도 적용돼요.</p>`],
      ['reports-and-feedback', '신고와 개선 요청', `<p>신고에는 신고자와 대상의 식별 정보, 사유, 선택한 발췌문과 설명이 포함돼요. 메시지 신고에는 채널·다이렉트 메시지 번호와 메시지 번호·버전이 추가돼요. 운영자는 접수한 자료를 신고 검토에 사용해요.</p>
<p>개선 요청을 보내면 계정에 요청 유형과 제목, 설명이 연결돼요. iPhone에서는 앱 버전과 확인 가능한 iOS 버전이 포함돼요. Mac의 개선 요청에는 앱과 macOS 버전이 함께 전송될 수 있어요. 직접 선택한 첨부 파일이나 최근 로그도 포함될 수 있어요. 공개 서비스에 GitHub 또는 GitLab이 연결되어 있으면 개선 요청의 종류와 번호를 해당 도구에서 처리해요. 상세 내용과 첨부는 Oh! About에서 확인해요.</p>`],
      ['retention', '보존과 정리', `<dl class="policy-facts">
<dt>로그인 보호</dt><dd>비정상적인 접근을 확인하기 위해 이메일과 로그인 IP 주소 또는 주소 대역, 시각을 기록해요. 실패 기록은 하루가 지나면, 계정별로 기억한 접속 주소는 해당 주소의 마지막 로그인 기록부터 90일이 지나면 정기적으로 정리해요.</dd>
<dt>백업</dt><dd>${backup}</dd>
<dt>신고</dt><dd>처리 중 보관하고 처리를 종료한 날부터 ${reportKeepDays}일 이후 정기 정리해요. 신고자가 계정을 삭제하면 접수 자료를 삭제해요. 대상이 삭제하면 대상과 채널·다이렉트 메시지 식별 정보, 발췌와 메모를 지우고 처리 상태를 남겨요.</dd>
<dt>개선 요청 첨부</dt><dd>${feedbackKeepDays > 0 ? `완료한 요청의 첨부는 완료일부터 ${feedbackKeepDays}일 이후 정기 정리해요.` : '완료한 요청의 첨부는 운영자가 관리해요.'}</dd></dl>`],
      ['your-data', '개인정보 확인과 삭제 요청', `<p>${deletion}</p><p>공동 업무 기록과 익명화한 참조는 공유 공간에 남을 수 있어요. 다른 기기에 이미 저장된 사본은 그 기기가 연결되면 정리돼요.</p><p>개인정보 확인·정정 또는 삭제에 관해서는 <a href="${page('support')}">고객 지원</a>에서 안내하는 경로로 문의할 수 있어요.</p>${contact}`],
    ];
    case '/terms': return [
      ['accounts', '계정과 워크스페이스 권한', `<p>계정으로 로그인하면 초대받거나 허용된 워크스페이스, 채널, 다이렉트 메시지에 참여할 수 있어요. 초대·가입 승인·구성원 권한은 서버 운영자와 워크스페이스 관리자가 관리해요.</p><p>자기 계정으로 로그인하고 비밀번호와 로그인 정보를 보호하세요. 다른 사람의 계정이나 권한을 무단으로 사용하거나 접근 제한을 우회하지 마세요.</p>`],
      ['content', '자료를 올리고 공유할 때', `<p>메시지와 첨부 파일, 에이전트에 제공하는 자료는 자신이 사용할 권한이 있고 해당 상대에게 공유해도 되는 내용이어야 해요. 개인정보나 기밀 자료를 다루는 경우 그 자료의 권한과 구성원의 범위를 먼저 확인하세요.</p>`],
      ['agents', '에이전트와 외부 서비스', `<p>에이전트와 봇은 앱에서 설정한 권한과 작업 자료 범위에서 실행돼요. 외부 프로그램이나 공급자를 연결하면 제공자의 이용 조건과 개인정보 정책도 적용될 수 있어요.</p><p>에이전트가 만든 답과 파일은 오류가 있을 수 있으므로 공유하거나 중요한 결정에 쓰기 전에 확인하세요.</p>`],
      ['acceptable-use', '신고와 이용 제한', `<p>괴롭힘·위협, 스팸·사기, 다른 사람의 개인정보 무단 공개, 무단 접근은 허용되지 않아요. 부적절한 계정이나 메시지는 앱에서 신고할 수 있어요. 운영자는 내용을 확인하고 이용 제한 등 필요한 조치를 취할 수 있어요.</p>`],
      ['leaving', '이용을 중단할 때', `<p>워크스페이스에서 나가거나 계정 삭제를 요청할 수 있어요. 계정 삭제에 앞서 남은 구성원에게 관리 권한을 넘겨야 할 수 있어요. 데이터 처리와 삭제에 관한 상세한 내용은 <a href="${page('privacy')}">개인정보처리방침</a>에서 확인할 수 있어요.</p>`],
      ['contact', '계정과 약관 문의', `<p>계정이나 서비스 이용에 관한 문의는 <a href="${page('support')}">고객 지원</a>에서 상황에 맞는 방법을 확인하세요.</p>${contact}`],
    ];
  }
}
export function publicInfoPage(requestPath, options) {
  const { lang, path } = splitSitePath(requestPath);
  if (!Object.hasOwn(LABELS[lang], path)) return null;
  const title = LABELS[lang][path];
  const address = htmlText(options.supportEmail);
  const contact = address
    ? `<p>${SUPPORT_EMAIL[lang]} <a href="mailto:${address}">${address}</a></p>`
    : NO_SUPPORT_EMAIL[lang];
  const sections = SECTIONS[lang](path, options, contact);
  const body = sections.map(([id, heading, content]) =>
    `<section class="info-section" aria-labelledby="${id}"><h2 id="${id}">${heading}</h2>${content}</section>`).join('');
  const contents = CONTENTS[lang];
  const contentsLinks = sections.map(([id, heading]) => `<a href="#${id}">${heading}</a>`).join('');
  const description = DESCRIPTIONS[lang][path];
  const canonical = OHABOUT_SITE_ORIGIN + ohaboutPagePath(lang, path.slice(1));
  const t = copy[lang];
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#e6f0fe" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#101620" media="(prefers-color-scheme: dark)"><title>${title} · Oh! About</title><meta name="description" content="${htmlText(description)}">
<link rel="canonical" href="${canonical}">
${SITE_LANGS.map(code => `<link rel="alternate" hreflang="${code}" href="${OHABOUT_SITE_ORIGIN}${ohaboutPagePath(code, path.slice(1))}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${OHABOUT_SITE_ORIGIN}${ohaboutPagePath(DEFAULT_SITE_LANG, path.slice(1))}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Oh! About"><meta property="og:url" content="${canonical}"><meta property="og:title" content="${title} · Oh! About">
<link rel="icon" href="/ohabout-assets/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/ohabout-assets/apple-touch-icon.png">
<link rel="stylesheet" href="/ohabout-assets/tokens.css"><link rel="stylesheet" href="/ohabout-assets/site.css"><script src="/ohabout-assets/site.js"></script></head><body>${renderSiteHeader({ lang, route: path.slice(1), t })}
<main id="content" tabindex="-1" class="wrap page">
  <header class="phead"><h1>${title}</h1><p class="lead">${htmlText(description)}</p></header>
  ${publicInfoLinks(path, lang)}
  <div class="policy">
    <aside class="toc" aria-label="${contents}"><b>${contents}</b>${contentsLinks}</aside>
    <article><details class="toc-compact"><summary><b>${contents}</b></summary><nav class="in" aria-label="${contents}">${contentsLinks}</nav></details>${body}</article>
  </div>
</main>
${renderOhaboutFooter({ lang, t })}</body></html>`;
}
