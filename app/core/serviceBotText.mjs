import { koT } from './i18n/index.mjs';

// 서비스 봇의 한국어 글(실패 까닭·연결 상태·외부 요청). 글은 ko 사전(i18n/ko/bots.mjs 의 bots.*)에 있고, 여기서는 읽을 때 ko 로 그려요
// (모듈을 읽을 때 번역기를 부르지 않게 값은 getter). Mac 실행기(electron/serviceBots/post.mjs 진행 카드)·테스트가 한국어 글을 쓰고,
// 화면은 src/lib/svcText.js 가 같은 키를 보는 사람 언어로 그려요.
const koGetters = (ids, key) => {
  const out = {};
  for (const id of ids) Object.defineProperty(out, id, { enumerable: true, get: () => koT(key(id)) });
  return Object.freeze(out);
};

// 서비스 봇 실행이 실패한 까닭(서버 ack·실행 error 와 같은 낱말) → 사람에게 보일 한 줄.
// 둘러보기·기억 정리(PR 13)의 까닭과 서버가 정한 까닭(server/src/svcBots.js: expired·lease·deleted·quit)도 함께예요.
const FAIL_CODES = ['no_settings', 'no_platform', 'platform_unavailable', 'mention_gone', 'empty_request', 'secret_withheld', 'empty', 'repo_missing', 'repo_not_git',
  'isolation', 'open_failed', 'cancelled', 'no_ai', 'run_error', 'codex_guard', 'codex_project', 'codex_home', 'acp_foreign',
  'upkeep_bad', 'memory_changed', 'missed', 'expired', 'lease', 'deleted', 'quit'];
export const FAIL_TEXT = koGetters(FAIL_CODES, (code) => `bots.fail.${code}`);
export const failText = (code) => (Object.hasOwn(FAIL_TEXT, code) ? FAIL_TEXT[code] : FAIL_TEXT.run_error);

// ---------- 외부 연결(서비스 봇 설계안 7.3.2·7.7·7.9, PR 8): Mac·폰 화면이 함께 써요

/** 연결 상태 칩 다섯 가지(서버 svcConnect.js connStatus 의 값) */
const CONN_TONE = { ok: 'ok', relogin: 'bad', admin: 'warn', expiring: 'warn', off: '' };
export const CONN_STATUS = Object.freeze(Object.fromEntries(Object.entries(CONN_TONE).map(([id, tone]) => [id, Object.freeze({ get label() { return koT(`bots.connStatus.${id}`); }, tone })])));
export const connStatusOf = (status) => (Object.hasOwn(CONN_STATUS, status) ? CONN_STATUS[status] : CONN_STATUS.off);

/** 외부 사람 표시: @로그인 → 이름 → 번호 */
export const extWho = (u) => (u?.login ? `@${u.login}` : u?.name || u?.id || koT('bots.ext.who.other'));

/** 내 확인 필요의 외부 요청 한 줄(목업 27·36): 목록 밖 부르기·고리 한도 멈춤 */
export function extAskTitle(a) {
  const bot = a?.botName || koT('bots.serviceBot');
  const where = [a?.providerLabel || a?.provider || '', a?.ref?.label || ''].filter(Boolean).join(' ');
  if (a?.reason === 'loop') return koT('bots.ext.askTitle.loop', { bot, where: where || koT('bots.ext.sameWhere') });
  return koT('bots.ext.askTitle.call', { who: extWho(a?.extUser), where, bot });
}
/** [이번만 실행]·[늘 허용]·[무시] 뒤 알림 글 */
export const EXT_ACT_DONE = koGetters(['once', 'always', 'ignore'], (id) => `bots.extAct.${id}`);
export const extActLoop = () => koT('bots.extAct.loop');

/** 원본 답 상태(실행의 extReply) → 칩 글 */
export function extReplyText(run) {
  const where = run?.ext?.label || koT('bots.ext.original');
  const kind = { sent: 'sent', failed: 'failed', sending: 'sending' }[run?.extReply];
  return kind ? koT(`bots.ext.reply.${kind}`, { where }) : '';
}

/** "ohabout에서 열기" 앱 주소(ohabout://svc-run/<실행>) → 실행 번호(아니면 0) */
export function svcRunFromUrl(raw) {
  const m = /^ohabout:\/\/svc-run\/(\d{1,15})\/?$/.exec(String(raw || '').trim());
  return m ? Number(m[1]) : 0;
}
