// Google 처음 연결 다섯 걸음(서비스 봇 설계안 7.9 마법사·7.3.5 [Google 연결 안내] 카드, 목업 06·43). 설정 › 연결 마법사와 봇 대화 카드가 같은 걸음을 써요.
// 세 가지 방식(Orca 와 같은 방식, 화면은 ohabout 것):
//   do      대신 해 주기: 이 Mac 에 gcloud 가 있고 로그인돼 있으면 1·2걸음(프로젝트 만들기·API 켜기)을 대신 해요. 3·4걸음은 Google 이 API 로 열어 두지 않아
//           그 걸음의 콘솔 화면을 프로젝트를 골라 둔 채로 열어 드려요. 약관 동의는 늘 본인이 눌러요.
//   guide   안내만: 걸음마다 무엇을 누를지 글로만(브라우저를 열지 않음)
//   browser 내 브라우저에서: 걸음마다 그 콘솔 화면을 내 브라우저로 열어요
// hangul-ok-start: 한국어 원문(걸음 순서·링크 주소가 이 표의 뼈대). 화면은 src/lib/svcText.js 가 bots.google.* 사전으로 덮어 그리고, 링크 이름은 LINK_KEYS 가 이 한국어 이름으로 짝지어요.
export const GOOGLE_MODES = [
  { id: 'do', label: '대신 해 주기', desc: '이 Mac의 gcloud로 프로젝트·API를 만들어요' },
  { id: 'guide', label: '안내만', desc: '무엇을 누를지 글로만 알려 드려요' },
  { id: 'browser', label: '내 브라우저에서', desc: '걸음마다 콘솔 화면을 열어 드려요' },
];

const C = 'https://console.cloud.google.com';
const p = (projectId) => (projectId ? `?project=${encodeURIComponent(projectId)}` : '');
export const GOOGLE_STEPS = [
  {
    id: 'project', short: '프로젝트', title: '1. Google Cloud 프로젝트 만들기',
    body: 'Cloud 콘솔에서 새 프로젝트를 만들어요. 이름은 무엇이든 돼요(예: ohabout-bots). 처음이면 Google Cloud 약관 동의가 나와요. 약관은 직접 읽고 눌러 주세요.',
    links: (id) => [{ label: 'Cloud 콘솔 열기', url: `${C}/projectcreate` }, ...(id ? [{ label: '이 프로젝트 열기', url: `${C}/home/dashboard${p(id)}` }] : [])],
    gcloud: 'project',
  },
  {
    id: 'apis', short: 'API 켜기', title: '2. Gmail API·Google Calendar API 켜기',
    body: '만든 프로젝트에서 Gmail API 와 Google Calendar API 를 각각 [사용]으로 켜요.',
    links: (id) => [{ label: 'Gmail API', url: `${C}/apis/library/gmail.googleapis.com${p(id)}` }, { label: 'Calendar API', url: `${C}/apis/library/calendar-json.googleapis.com${p(id)}` }],
    gcloud: 'apis',
  },
  {
    id: 'consent', short: '동의 화면', title: '3. 동의 화면 만들기',
    body: '회사 Google Workspace 계정이면 사용자 유형을 **내부**로 선택해요. ‘외부’면 만든 뒤 **프로덕션으로 게시**해야 7일마다 끊기지 않아요(게시하면 ‘확인되지 않은 앱’ 경고가 한 번 떠요. 내가 만든 앱이라 [계속]을 누르면 돼요).',
    warn: '‘외부 · 테스트’ 상태로 두면 Google 이 7일마다 로그인을 끊어요. 그때 연결 카드가 빨강으로 바뀌고 [다시 연결]을 눌러야 해요.',
    links: (id) => [{ label: '동의 화면 열기', url: `${C}/auth/branding${p(id)}` }],
  },
  {
    id: 'client', short: 'OAuth 클라이언트', title: '4. OAuth 클라이언트 ‘데스크톱 앱’ 만들기',
    body: 'Cloud 콘솔 › API 및 서비스 › 사용자 인증 정보 › 사용자 인증 정보 만들기 › OAuth 클라이언트 ID 에서 유형을 **데스크톱 앱**으로 선택해요. 받은 JSON 을 끌어 놓거나 값을 붙여 넣어요.',
    links: (id) => [{ label: '클라이언트 만들기 열기', url: `${C}/auth/clients/create${p(id)}` }],
  },
  {
    id: 'login', short: '로그인', title: '5. Google로 로그인',
    body: '[Google로 로그인]을 누르면 브라우저에서 동의 화면이 열려요. 허용하면 이 Mac 으로 돌아와 연결돼요. 로그인 정보는 이 Mac의 키체인에만 저장하고 서버로 보내지 않아요.',
    links: () => [],
  },
];
export const googleStep = (id) => GOOGLE_STEPS.find((s) => s.id === id) || null;
// hangul-ok-end

/** 프로젝트 번호 모양(gcloud·콘솔 규칙: 소문자로 시작, 6~30자) */
export const isProjectId = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v);
