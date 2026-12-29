// Google 처음 연결 다섯 걸음(서비스 봇 설계안 7.9). 글은 사전 bots.gsetup.<id> 에 있고, 여기에는 순서와 그 걸음의 Google 화면 주소만 둬요.
//   gcloud: 이 Mac 에 gcloud 가 있고 로그인돼 있으면 대신 해 줄 수 있는 걸음(프로젝트 만들기·API 켜기). 나머지는 Google 이 API 로 열어 두지 않았어요.
const C = 'https://console.cloud.google.com';
const p = (projectId) => (projectId ? `?project=${encodeURIComponent(projectId)}` : '');
export const GOOGLE_STEPS = [
  { id: 'project', gcloud: 'project', links: () => [`${C}/projectcreate`] },
  { id: 'apis', gcloud: 'apis', links: (id) => [`${C}/apis/library/gmail.googleapis.com${p(id)}`, `${C}/apis/library/calendar-json.googleapis.com${p(id)}`] },
  { id: 'consent', links: (id) => [`${C}/auth/branding${p(id)}`] },
  { id: 'client', links: (id) => [`${C}/auth/clients/create${p(id)}`] },
  { id: 'login', links: () => [] },
];

/** 프로젝트 번호 모양(gcloud·콘솔 규칙: 소문자로 시작, 6~30자) */
export const isProjectId = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v);
