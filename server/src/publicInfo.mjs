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

/** 개인정보처리방침의 시행일. 처리방침의 내용을 바꾸면 함께 고쳐요. */
const PRIVACY_EFFECTIVE = { date: '2026-12-30', en: 'Effective December 30, 2026', ko: '시행일 2026년 12월 30일' };

export function publicInfoLinks(current, lang = DEFAULT_SITE_LANG) {
  return `<nav class="seg" aria-label="${NAV_LABEL[lang]}">${Object.entries(LABELS[lang])
    .map(([path, label]) => `<a class="tab" href="${ohaboutPagePath(lang, path.slice(1))}"${path === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}

function koreanInfoSections(path, options, contact) {
  const page = route => ohaboutPagePath('ko', route);
  const { backupDays, accountDeletionEnabled, accountRecoveryEnabled, feedbackKeepDays, reportKeepDays } = options;
  const backup = '백업에는 지운 자료의 사본이 남아 있을 수 있어요. '
    + (backupDays > 0 ? `정기 백업은 ${backupDays}일 동안 보관해요.` : '이 서버에서는 정기 백업이 꺼져 있어요.')
    + ' 서버를 업데이트하기 전이나 문제가 생겼을 때 따로 만든 백업은 정해진 기한 없이 남을 수 있어요.';
  const deletion = accountDeletionEnabled
    ? 'Mac은 설정 › 계정의 맨 아래에서, iPhone은 설정 상단의 프로필 카드를 누른 뒤 계정 삭제를 선택하세요. 다른 구성원이 남는 워크스페이스를 관리 중이라면 관리자 권한을 먼저 넘겨야 할 수 있어요.'
    : '계정 삭제를 요청하려면 이 서버의 운영자에게 문의해 주세요.';
  switch (path) {
    case '/support': return [
      ['installation', '설치와 업데이트', `<p>Mac에 처음 설치하거나 기존 앱을 업데이트하려면 <a href="${page('install')}">설치 안내</a>에서 지원 환경과 설치 절차를 확인하세요. 시작하기와 기능별 안내는 <a href="${page('docs')}">사용 문서</a>에서 볼 수 있어요.</p>`],
      ['sign-in', '가입과 로그인', `<p>초대를 받았다면 초대를 받은 이메일 주소를 사용하세요. 가입 확인 메일이 보이지 않으면 입력한 주소와 스팸함을 확인하세요. 승인을 기다리는 계정은 초대를 보낸 관리자에게 상태를 문의할 수 있어요.</p>
<p>${accountRecoveryEnabled ? '비밀번호를 잊었으면 앱 로그인 화면에서 ‘비밀번호를 잊었나요?’를 선택하세요. 이메일로 받은 인증번호로 새 비밀번호를 정하면 참여하던 채널과 다이렉트 메시지를 다시 볼 수 있어요. 다른 구성원의 앱이 켜져 있어야 해서 시간이 걸릴 수 있어요. 내 메모와 봇 기억은 로그인된 기기에서 승인한 경우에만 이어서 볼 수 있어요. 이메일을 받을 수 없으면 관리자에게 새 이메일로 초대해 달라고 요청하세요.' : '비밀번호를 잊었다면 관리자에게 임시 비밀번호를 요청하세요. 새 비밀번호를 정할 때 인증번호도 필요해요.'}</p>`],
      ['agents', '에이전트 연결과 채널 참여', `<p>에이전트 연결에 문제가 있으면 에이전트를 연결한 Mac에서 앱과 에이전트가 실행 중인지 확인하세요. 내 에이전트 연결 상태는 설정 › 에이전트에서 확인할 수 있어요. 채널에 들어갈 수 없다면 초대 링크와 워크스페이스 권한을 확인하세요.</p>
<p><a href="${page('doc-agents')}">에이전트 연결 안내</a> · <a href="${page('doc-troubleshooting')}">문제 해결</a></p>`],
      ['reports', '신고와 차단', `<p>사용자 프로필이나 메시지 메뉴에서 신고를 시작할 수 있어요. 설정 › 내 신고에서 접수 상태를 확인하세요. 상대의 다이렉트 메시지와 채널 콘텐츠를 제한하려면 앱에서 해당 사용자를 차단할 수 있어요.</p>`],
      ['account-data', '계정 삭제와 내 자료', `<p>${deletion}</p><p>신고, 백업 및 이미 다른 기기에 내려받은 자료에 관한 내용은 <a href="${page('privacy')}">개인정보처리방침</a>에서 확인하세요.</p>`],
      ['contact', '문의하기', `${contact}<p>앱을 쓸 수 있다면 Mac의 계정 메뉴나 iPhone의 설정에서 의견 보내기를 선택하세요. 문의에는 사용 기기와 앱 버전, 문제가 생긴 시각과 재현 순서를 적어 주세요. 화면을 첨부할 때는 다른 사람의 이름과 메시지 내용을 가려 주세요.</p>
<p>비밀번호와 인증번호, 연결 토큰은 보내지 마세요.</p>`],
    ];
    case '/privacy': return [
      ['account-information', '수집·처리하는 정보와 목적', `<dl class="policy-facts">
<dt>계정과 기기</dt><dd>가입·로그인과 계정 관리를 위해 이메일, 이름과 프로필, 비밀번호를 확인하는 데 쓰는 값(비밀번호 자체는 아님), 로그인한 기기의 이름과 마지막 사용 시각을 처리해요. 앱 설정과 차단한 사람, 북마크했거나 해제한 메시지의 번호와 시각, 최근 7일 동안 이메일로 찾은 사람도 저장해요.</dd>
<dt>메시지와 파일</dt><dd>채널과 다이렉트 메시지의 본문과 첨부는 앱에서 잠근 뒤 보내고, 서버에는 잠근 그대로 보관해요. 서버는 메시지를 전달하기 위해 워크스페이스·채널의 이름과 설명, 참여자와 역할, 보낸 시각, 멘션·반응·읽은 위치를 처리해요.</dd>
<dt>메시지를 볼 수 있는 사람</dt><dd><p>비공개 채널은 초대받은 사람이, 공개 채널은 워크스페이스의 누구나 참여해 볼 수 있어요. 새로 참여한 사람은 채널 설정에 따라 이전 메시지도 볼 수 있어요.</p><p>비밀번호를 잊어 이메일로 새로 정하면 참여하던 채널과 다이렉트 메시지를 다시 볼 수 있어요. 그래서 내 이메일을 쓸 수 있는 사람이 이 과정을 악용하면 메시지를 볼 수 있어요. 서버를 직접 바꿀 수 있는 사람도 이 과정이나 브라우저에서 연 초대 링크, 채널의 공개 범위를 악용하면 볼 수 있어요.</p></dd>
<dt>초대 링크</dt><dd>받는 사람의 이메일과 역할, 만든 사람을 보관해요. 링크는 7일 동안 쓸 수 있고, 받은 사람이 그 이메일로 로그인해 수락하면 다른 구성원의 확인 없이 채널에 참여해요.</dd>
<dt>질문과 할 일</dt><dd>내용은 메시지처럼 잠가 보관해요. 질문의 담당자와 기한, 판정 결과, 할 일의 상태는 서버가 알아요. 직접 만든 진행 방식의 이름과 단계, 에이전트 지침은 잠그지 않고 저장해요.</dd>
<dt>투표</dt><dd>질문과 선택지는 메시지처럼 잠가 보관해요. 서버는 선택지 수와 마감 시각, 누가 몇 번째 선택지를 언제 골랐는지 저장하고, 고른 사람의 이름은 채널 구성원에게 보여요. 선택을 취소하거나 투표를 삭제하면 해당 표를 지워요.</dd>
<dt>채널 게임</dt><dd>게임 진행과 판정을 위해 참가자, 순서, 입력한 단어와 답, 점수와 판정 결과를 서버에 저장해요. 게임에 따라 정답이나 역할은 끝난 뒤 참가자에게 보일 수 있어요.</dd>
<dt>메모와 봇 기억</dt><dd>내 메모와 개인 봇이 기억해 둔 내용은 앱에서 잠근 뒤 서버에 보관하고, 다른 구성원에게 보여 주지 않아요. 서비스 봇의 기억 파일은 봇을 실행하는 Mac에 저장하고, 그 Mac의 이름은 봇 주인에게만 보여 줘요.</dd>
<dt>사진과 동영상</dt><dd><p>촬영 위치와 장소 이름은 앱에서 빼고 보내요. 찍은 시각과 카메라 정보는 남아요. 빼지 못한 위치를 찾으면 보내기 전에 물어요. 일부 형식과 카메라 제조사가 따로 적은 정보, 압축 파일이나 문서 안의 사진은 확인하지 못해 그대로 보내요.</p><p>iPhone에서 사진 접근을 허용하면 최근 사진과 동영상을 기기 안에서만 보여 주고, 고른 것만 보내요.</p></dd>
<dt>에이전트 사용 한도</dt><dd>Mac의 설정 › 작업 공간에서 ‘폰에서 작업 공간 사용’을 켜 두면 기본 플랫폼과 사용 한도의 마지막 값을 내 기기에서만 열 수 있게 잠가 보관해요. 서버는 값을 읽은 때와 크기만 알아요. 설정을 끄면 그 Mac이 올린 값을 지워요.</dd>
<dt>서비스 운영</dt><dd>로그인 보호와 오류 진단을 위해 계정 번호와 IP 주소, 앱이나 브라우저의 종류, 요청한 기능과 시각이 담긴 접속·오류 기록을 남겨요. 알림을 켜면 전달에 필요한 기기 등록 정보를 처리해요.</dd>
<dt>관리 기록</dt><dd>가입 승인, 권한 변경, 사용 중지, 채널 삭제처럼 관리에 관한 일은 한 사람과 대상의 이름, 이메일, 시각과 함께 기록해요. 앱 관리자는 전체 기록을, 회사 관리자와 서브 관리자는 자기 회사의 관리 기록을 볼 수 있어요.</dd></dl>`],
      ['external-providers', '외부 제공자와 기기 알림', `<dl class="policy-facts">
<dt>이메일</dt><dd><p>가입 확인이나 비밀번호 재설정 메일을 보낼 때 메일 발송 서비스가 받는 사람의 이메일 주소와 발송 내용을 처리해요.</p>${options.supportEmail ? '<p>고객 지원 주소로 보낸 메일은 Amazon Web Services에서 받아 원본을 1년 동안 보관하고, 운영자의 Gmail로 전달해요. Gmail에 있는 문의는 요청하면 지워요.</p>' : ''}</dd>
<dt>iPhone 알림</dt><dd>Apple의 푸시 알림 서비스(APNs)를 통해 전달돼요. 서버에 기기 토큰을 등록하고, 알림을 전달하는 데 필요한 번호(알림 세션·수신자·채널·메시지 등)와 배지 수, 안내 문구를 Apple에 보내요. 안내 문구에는 발신자·채널·워크스페이스·진행 단계·게임·봇의 이름이나 에이전트 작업 제목이 들어갈 수 있어요. 메시지 미리보기를 켜면 iPhone에서 메시지 본문을 열어 미리보기를 만들어요.</dd>
<dt>Android 알림</dt><dd>푸시가 구성된 경우 Google Firebase를 이용해요. 안내 문구에 담기는 내용은 iPhone과 같아요. 기기의 알림 설정과 앱 상태에 따라 미리보기를 표시할 수 있어요.</dd>
<dt>링크 미리보기</dt><dd>Mac이 메시지에 있는 링크의 사이트에 직접 접속해 제목과 설명을 가져와요. 그래서 그 사이트가 내 IP 주소를 알 수 있어요. Mac의 설정 › 화면에서 끌 수 있어요.</dd>
<dt>GitHub, GitLab, Jira, Slack</dt><dd><p>서비스 봇에 연결하면 서버가 그 서비스에서 온 소식을 받아 잠근 뒤 보관하고, 봇의 답을 그 서비스에 전달해요. 이 과정에서 서버가 내용을 잠깐 처리해요. 연결에 쓰는 토큰은 서버가 잠가 보관해요.</p><p>목록과 알림에 쓰는 PR·MR의 제목과 주소, 저장소·브랜치·채널 이름, 보낸 사람 이름, 그 서비스의 계정과 내 계정의 연결은 잠그지 않고 보관해요. Jira는 이메일 주소가 같은 계정을 자동으로 이을 수 있어요.</p></dd>
<dt>Gmail, Google Calendar</dt><dd>내 Mac이 직접 확인하고, 새 메일과 일정 내용은 Mac에서 잠근 뒤 서버를 거쳐 전달해요. Google 로그인 정보는 Mac에만 두고, 서버에는 연결한 이메일 주소와 Mac 이름, 허용한 권한과 연결 상태를 보관해요. 회사가 함께 쓰는 Google 앱의 연결 정보는 서버가 잠가 보관하고, 같은 회사 구성원이 연결할 때 그 사람의 Mac에 보내요.</dd></dl>`],
      ['agents-and-bots', 'AI 에이전트와 봇에게 전달하는 자료', `<dl class="policy-facts">
<dt>받는 곳</dt><dd>Claude Code와 Codex, 그리고 Mac에서 연결한 에이전트 CLI(Kiro·Gemini CLI·Cursor 등)가 허용된 요청과 참고 자료를 처리해요. 제공자에게 보낸 자료에는 그 제공자의 개인정보 정책이 적용돼요. 답을 만들며 웹을 찾으면 찾는 말과 여는 주소가 검색 서비스와 그 사이트로 전달돼요.</dd>
<dt>보내는 자료</dt><dd>기능에 따라 질문과 이전 답변, 이미지, 작업 파일과 도구 실행 결과, 봇에 보내는 요청과 첨부한 파일, 봇을 부른 채널에서 내가 쓴 글과 내 봇의 답, 게임 출제와 판정에 필요한 입력이 포함될 수 있어요. 처음 보내기 전에 동의 화면에서 제공자와 자료, 용도를 확인하세요. Mac에서 직접 시킨 일(에이전트 작업, 작업 공간, 문장 다듬기)과 거기에 붙인 이미지와 파일은 따로 묻지 않고 보내요. iPhone에서는 처음 시킬 때 한 번 물어요. 서비스 봇의 자동 실행은 처음 켤 때 한 번 묻고, 허용을 철회하면 꺼져요.</dd>
<dt>허용 범위</dt><dd>워크스페이스 전체를 허용하면 지금 참여 중이거나 앞으로 참여할 채널에 적용돼요. 한 채널만 허용할 수도 있어요. 다이렉트 메시지는 하나씩 따로 허용해요.</dd>
<dt>내가 쓴 글</dt><dd>채널이나 다이렉트 메시지에서 봇을 처음 부를 때 동의하면, 그곳에서 내가 쓴 글과 내 봇의 답(지난 것 포함) 가운데 요청과 관련 있는 것도 참고 자료로 보내요. 동료가 그곳에서 봇을 부르거나 에이전트에게 물을 때, 놓친 내용을 요약할 때도 써요. 동의하지 않은 사람의 글은 보내지 않아요. 설정에서 내가 쓴 글만 끌 수 있고, 끈 곳에서는 다시 켤 때까지 보내지 않아요.</dd>
<dt>확인과 철회</dt><dd><p>Mac은 설정 › 에이전트에 보내는 자료, iPhone은 설정 › 에이전트 › 에이전트에 보내는 자료에서 확인하고 철회할 수 있어요. 전체를 허용한 뒤 특정 채널을 끄면 나머지 채널만 허용되고, 이후 참여하는 채널에는 자동 적용되지 않아요. 작업 공간은 처음부터 켜져 있어서, 한 채널에서 꺼도 새로 참여하는 채널에서는 켜져 있어요. 끄면 그곳에서 바로 멈춰요.</p><p>철회하면 그 허용으로 하던 작업도 멈춰요. 이미지나 파일만 철회하면 다음에 보낼 때부터 적용돼요. 이미 보낸 자료는 회수할 수 없어요.</p></dd>
<dt>동의 기록</dt><dd>동의한 계정, 제공자, 용도와 범위를 서버에 기록해요. 철회한 기록은 다시 허용할 때까지 보관하고, 나간 채널의 기록도 계정을 삭제할 때까지 남을 수 있어요.</dd>
<dt>내 봇을 부르는 사람</dt><dd><p>같은 채널이나 다이렉트 메시지의 구성원이 @로 내 봇을 부르면, 내 Mac의 에이전트가 그 질문과 인용한 메시지를 처리할 수 있어요. 원하지 않으면 그곳의 메시지 입력란에서 플랫폼 이름을 눌러 사용 안 함을 선택하세요.</p><p>서비스 봇의 주인은 부를 수 있는 사람, 실행 Mac과 작업 권한을 정해요. 외부 서비스에 연결하면 해당 서비스에 부여한 권한도 적용돼요.</p></dd></dl>`],
      ['reports-and-feedback', '신고와 의견', `<dl class="policy-facts">
<dt>신고</dt><dd>신고한 사람과 대상, 사유, 선택한 발췌문과 설명이 포함돼요. 메시지 신고에는 어느 메시지인지 알 수 있는 번호가 추가돼요. 접수한 자료는 앱 관리자가 검토해요.</dd>
<dt>의견</dt><dd>종류와 제목, 내용이 계정에 연결되고, 앱 관리자가 읽을 수 있어요. iPhone에서는 앱 버전과 확인 가능한 iOS 버전이 포함돼요. Mac에서 보낸 의견에는 앱과 macOS 버전이 함께 전송될 수 있어요. 직접 선택한 첨부 파일이나 최근 로그도 포함될 수 있어요. 공개 서비스에 GitHub 또는 GitLab이 연결되어 있으면 의견의 종류와 번호를 해당 도구에서 처리해요. 내용과 첨부는 보내지 않아요.</dd></dl>`],
      ['retention', '보존과 정리', `<dl class="policy-facts">
<dt>메시지와 파일</dt><dd>삭제할 때까지 보관해요. 메시지를 삭제하면 내용과 첨부, 반응을 지우고, 보낸 사람과 시각, 멘션 같은 기록은 남겨요. 다이렉트 메시지는 두 사람이 모두 나가면 그때까지의 내용과 첨부를 지워요. 워크스페이스를 삭제하면 아무도 볼 수 없지만, 되살릴 수 있게 메시지와 파일을 계속 보관해요.</dd>
<dt>초대 링크</dt><dd>채널을 여는 데 쓰는 값은 링크를 쓰거나 사용 중지하거나 기한이 지나면 한 시간 안에 지워요. 받는 사람의 이메일 등 나머지 기록은 그때부터 30일 이후 정기 정리해요.</dd>
<dt>봇</dt><dd><p>다른 사람이 내 봇을 부른 기록과 서비스 봇의 실행 기록은 90일 동안 보관해요. 실행 기록에는 시작한 때와 이유, 요청이 온 곳, 결과와 사용량이 남아요. 시킨 말과 답의 요약, 바뀐 기억은 봇 주인만 열 수 있게 잠가요.</p><p>요청의 원문은 처리가 끝나면 지워요. 처리하지 못했거나 멈춘 요청은 마지막으로 보낸 때부터 최대 8일 동안 잠근 채 보관해요. 서비스 봇이나 계정을 삭제하면 이 기록도 지워요.</p></dd>
<dt>외부 서비스 연결</dt><dd>PR·MR의 제목과 주소, 브랜치 이름은 그 저장소를 고른 봇이 있는 동안 보관하고, 끝난 PR·MR은 마지막으로 바뀐 지 7일이 지나면 지워요. 연결을 끊으면 토큰과 기다리는 요청을 지우고, 고른 저장소와 자동 실행 설정은 다시 연결할 때를 위해 남겨요. 외부 서비스에 설치된 앱이나 웹훅은 그 서비스에서 삭제해 주세요.</dd>
<dt>로그인 보호</dt><dd>비정상적인 접근을 확인하기 위해 이메일과 로그인 IP 주소 또는 주소 대역, 시각을 기록해요. 실패 기록은 하루가 지나면, 계정별로 기억한 접속 주소는 해당 주소의 마지막 로그인 기록부터 90일이 지나면 정기적으로 정리해요. 가입 인증번호를 요청하면 이메일을 알아볼 수 없게 바꾼 값과 주소 대역, 시각을 기록하고, 하루가 지난 뒤 새 요청이 들어올 때 지워요.</dd>
<dt>로그아웃된 기기</dt><dd><p>로그아웃된 기기의 이름과 마지막 사용 시각은 30일 동안 보관해요. 직접 로그아웃한 기기는 그 시각과 까닭, 직접 바꾼 이름만 30일 동안 보관해요.</p><p>기기 목록에서 로그아웃하거나, 로그아웃된 기기의 보내지 않은 글을 삭제하거나, 계정을 삭제하면 로그인을 구분하는 값과 까닭, 시각을 최대 1년 보관해요. 늦게 켜진 기기에서도 보내지 않은 글을 삭제하기 위해서예요. 기기의 이름과 마지막 사용 시각, 누구의 기기인지는 그때부터 30일 뒤에 지우고, 계정을 삭제하면 바로 지워요.</p></dd>
<dt>접속·오류 기록</dt><dd>정해진 크기를 넘으면 오래된 것부터 지워요. 계정을 삭제해도 이미 남은 계정 번호와 IP 주소는 그때까지 남아요.</dd>
<dt>웹사이트 방문 수</dt><dd>쿠키 없이 방문과 앱 다운로드의 날짜별 횟수만 저장해요. 같은 사람을 여러 번 세지 않도록 접속 주소와 브라우저 종류를 알아볼 수 없게 바꾼 값을 메모리에만 두고, 날이 바뀌면 지워요.</dd>
<dt>관리 기록</dt><dd>정해진 삭제 기한이 없어요. 계정을 삭제하면 그 사람의 이름과 이메일을 지워요.</dd>
<dt>신고</dt><dd>처리 중 보관하고 처리를 종료한 날부터 ${reportKeepDays}일 이후 정기 정리해요. 신고한 사람이 계정을 삭제하면 처리 중인 신고는 신고한 사람의 번호와 이름을 지우고 신고된 메시지의 발췌는 그대로 보관해요. 처리를 종료한 신고는 삭제해요. 대상이 계정을 삭제하면 대상과 메시지의 번호, 발췌와 메모를 지우고 처리 상태를 남겨요. 두 사람이 모두 계정을 삭제하면 신고도 삭제해요.</dd>
<dt>의견의 첨부</dt><dd>${feedbackKeepDays > 0 ? `완료한 의견의 첨부는 완료일부터 ${feedbackKeepDays}일 이후 정기 정리해요.` : '완료한 의견의 첨부는 운영자가 관리해요.'}</dd>
<dt>Mac에 남는 기록</dt><dd>받은 메시지의 사본과 에이전트 작업 기록, 에이전트가 파일을 고치기 전의 사본, 앱 로그를 Mac에 저장해요. 파일 사본은 되돌리기에 쓰고, 최근 30번 고친 것까지만 보관해요. Mac의 설정 › 앱 정보에서 내 자료를 삭제하거나 계정을 삭제하면 앱 로그를 뺀 이 기록을 지워요. 여러 계정을 쓰는 Mac에 이전 버전의 앱이 남긴 파일 사본은 누구의 것인지 알 수 없으면 바로 지우지 않고, 새 사본이 쌓이면 지워요. Kiro, Gemini CLI 같은 에이전트의 마지막 요청에 붙인 파일은 다음 요청을 보내거나 작업 기록을 삭제하면 지워요. 끝나지 않은 서비스 봇 실행의 진행 기록은 끝나면 지우고, 실패한 것은 9일이 지난 뒤 앱이 연결될 때 지워요.</dd>
<dt>백업</dt><dd>${backup}</dd></dl>`],
      ['your-data', '개인정보 확인과 삭제 요청', `<dl class="policy-facts">
<dt>계정 삭제</dt><dd>${deletion}</dd>
<dt>지우는 것</dt><dd>프로필, 내가 쓴 메시지와 첨부, 메모와 북마크, 봇, 설정을 지워요. 아무도 남지 않은 회사와 워크스페이스의 이름과 설정도 함께 지워요.</dd>
<dt>남는 것</dt><dd><p>다른 구성원이 쓴 글, 공동 업무 기록과 익명화한 참조, 다른 사람이 연 게임에 낸 단어와 답은 공유 공간에 남을 수 있어요. 삭제 결과를 알리고 백업을 되살릴 때 다시 지우기 위해 계정 번호와 요청 시각 등 최소한의 기록도 보관해요.</p><p>다른 기기에 이미 저장된 사본은 그 기기가 연결되면 정리돼요. 에이전트 제공자 등 외부 서비스에 이미 보낸 자료는 그 서비스의 정책에 따라 처리돼요.</p></dd>
<dt>문의</dt><dd><p>개인정보 확인·정정 또는 삭제에 관해서는 <a href="${page('support')}">고객 지원</a>에서 안내하는 경로로 문의할 수 있어요.</p>${contact}</dd></dl>`],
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
  <header class="phead"><h1>${title}</h1><p class="lead">${htmlText(description)}</p>${path === '/privacy' ? `<p class="effective"><time datetime="${PRIVACY_EFFECTIVE.date}">${PRIVACY_EFFECTIVE[lang]}</time></p>` : ''}</header>
  ${publicInfoLinks(path, lang)}
  <div class="policy">
    <aside class="toc" aria-label="${contents}"><b>${contents}</b>${contentsLinks}</aside>
    <article><details class="toc-compact"><summary><b>${contents}</b></summary><nav class="in" aria-label="${contents}">${contentsLinks}</nav></details>${body}</article>
  </div>
</main>
${renderOhaboutFooter({ lang, t })}</body></html>`;
}
