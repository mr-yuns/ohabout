import { josa } from './roomTerms.mjs';

// 서비스 봇 실행이 실패한 까닭(서버 ack·실행 error 와 같은 낱말) → 사람에게 보일 한 줄.
// Mac 실행기(electron/serviceBots/post.mjs 진행 카드)와 화면(서비스 봇 홈 탭·채널 카드)이 함께 써요. 순수 값만 둬요.
export const FAIL_TEXT = {
  no_settings: '봇 설정을 이 Mac에서 읽지 못했어요.',
  no_platform: '봇이 쓸 에이전트 플랫폼을 정하지 않았어요.',
  platform_unavailable: '이 Mac에서 봇의 에이전트 플랫폼을 쓸 수 없어요.',
  mention_gone: '부른 메시지를 읽을 수 없어요(지웠거나 볼 수 없음).',
  empty_request: '부른 메시지에 할 일이 없어요.',
  secret_withheld: '결과에 비밀값처럼 보이는 것이 있어 올리지 않았어요.',
  empty: '봇이 빈 답을 보냈어요.',
  repo_missing: '봇 저장소 폴더를 찾지 못했어요.',
  repo_not_git: '봇 저장소가 git 저장소가 아니에요.',
  isolation: '안전 모드(격리 실행)를 준비하지 못했어요.',
  open_failed: '요청 내용을 풀지 못했어요.',
  cancelled: '주인이 실행을 멈췄어요.',
  no_ai: '결과를 보낼 곳에서 내 봇이 꺼져 있어요. 내 봇을 켜거나 트리거의 결과를 ‘봇 화면에만’으로 바꿔 주세요.',
  run_error: '에이전트가 일을 끝내지 못했어요.',
  codex_guard: 'Codex 강제 승인 규칙을 실행 폴더에 둘 수 없어 실행하지 않았어요.',
  codex_project: '저장소에 Codex 설정(.codex)이 있어 주인이 허용하지 않아 실행하지 않았어요.',
  codex_home: '봇 전용 Codex 홈을 준비하지 못해 실행하지 않았어요(Codex 로그인이 파일이 아닌 키체인에 있으면 쓸 수 없어요).',
  acp_foreign: '남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 일하지 않아요. Claude·Codex 로 바꿔 주세요.',
  // 둘러보기·기억 정리(PR 13)
  upkeep_bad: '정리한 기억의 모양이 맞지 않아 기억을 바꾸지 않았어요.',
  memory_changed: '정리하는 동안 기억이 바뀌어 이번에는 쓰지 않았어요.',
  missed: '주인 Mac이 꺼져 있어 이 회차는 넘기고 다음 회차로 했어요.',
  // 서버가 정한 까닭(server/src/svcBots.js)
  expired: '주인 Mac이 꺼져 있어 24시간 안에 실행하지 못했어요.',
  lease: '실행 Mac이 응답하지 않아 세 번 다시 해 보고 멈췄어요.',
  deleted: '봇을 지워 멈췄어요.',
  quit: '앱을 꺼서 멈췄어요.',
};
export const failText = (code) => FAIL_TEXT[code] || FAIL_TEXT.run_error;

// ---------- 외부 연결(서비스 봇 설계안 7.3.2·7.7·7.9, PR 8): Mac·폰 화면이 함께 써요

/** 연결 상태 칩 다섯 가지(서버 svcConnect.js connStatus 의 값) */
export const CONN_STATUS = {
  ok: { label: '연결됨', tone: 'ok' },
  relogin: { label: '다시 로그인 필요', tone: 'bad' },
  admin: { label: '관리자 승인 대기', tone: 'warn' },
  expiring: { label: '곧 끝남', tone: 'warn' },
  off: { label: '꺼짐', tone: '' },
};
export const connStatusOf = (status) => CONN_STATUS[status] || CONN_STATUS.off;

/** 외부 사람 표시: @로그인 → 이름 → 번호 */
export const extWho = (u) => (u?.login ? `@${u.login}` : u?.name || u?.id || '외부 사람');

/** 내 확인 필요의 외부 요청 한 줄(목업 27·36): 목록 밖 부르기·고리 한도 멈춤 */
export function extAskTitle(a) {
  const bot = a?.botName || '서비스 봇';
  const where = [a?.providerLabel || a?.provider || '', a?.ref?.label || ''].filter(Boolean).join(' ');
  if (a?.reason === 'loop') return `‘${bot}’${josa(bot, '이/가')} ${where || '같은 곳'}에서 너무 자주 불려 멈췄어요`;
  return `${extWho(a?.extUser)} 님이 ${where ? `${where}에서 ` : ''}‘${bot}’${josa(bot, '을/를')} 불렀어요`;
}
/** [이번만 실행]·[늘 허용]·[무시] 뒤 알림 글 */
export const EXT_ACT_DONE = {
  once: '이번만 실행해요. 안전 모드(읽기 전용)로 시작해요.',
  always: '외부 허용 목록에 더하고 실행해요.',
  ignore: '무시했어요.',
};
export const EXT_ACT_LOOP = '이어서 실행해요.';

/** 원본 답 상태(실행의 extReply) → 칩 글 */
export function extReplyText(run) {
  const where = run?.ext?.label || '원본';
  if (run?.extReply === 'sent') return `${where}에 답함`;
  if (run?.extReply === 'failed') return `${where}에 답하지 못했어요`;
  if (run?.extReply === 'sending') return `${where}에 답하는 중`;
  return '';
}

/** "ohabout에서 열기" 앱 주소(ohabout://svc-run/<실행>) → 실행 번호(아니면 0) */
export function svcRunFromUrl(raw) {
  const m = /^ohabout:\/\/svc-run\/(\d{1,15})\/?$/.exec(String(raw || '').trim());
  return m ? Number(m[1]) : 0;
}
