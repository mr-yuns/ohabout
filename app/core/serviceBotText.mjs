import { has, i18nFor, t } from './i18n/index.mjs';

// 서비스 봇의 글(실패 까닭·연결 상태·외부 요청). 글은 사전(i18n/*/bots.mjs 의 bots.*)에 있고, 여기서는 읽을 때 이 기기의 지금 언어(t)로 그려요
// (모듈을 읽을 때 번역기를 부르지 않게 값은 getter). 저장하지 않는 글이에요: Mac 실행기는 실패 까닭을 코드로 싣고(post.mjs 진행 카드),
// 화면은 src/lib/svcText.js 가 같은 키를 보는 사람 언어로 그려요.
const getters = (ids, key) => {
  const out = {};
  for (const id of ids) Object.defineProperty(out, id, { enumerable: true, get: () => t(key(id)) });
  return Object.freeze(out);
};

// 서비스 봇 실행이 실패한 까닭(서버 ack·실행 error 와 같은 낱말) → 사람에게 보일 한 줄.
// 둘러보기·기억 정리(PR 13)의 까닭과 서버가 정한 까닭(server/src/svcBots.js: expired·lease·deleted·quit)도 함께예요.
const FAIL_CODES = ['no_settings', 'no_platform', 'platform_unavailable', 'ai_consent', 'consent_off', 'caller_consent', 'mention_gone', 'empty_request', 'secret_withheld', 'empty', 'repo_missing', 'repo_not_git', 'git_config', 'tree_busy',
  'isolation', 'open_failed', 'cancelled', 'no_ai', 'run_error', 'codex_guard', 'codex_project', 'codex_home', 'codex_network', 'memory_hold', 'acp_foreign', 'acp_unchecked', 'acp_tools',
  'missed', 'newer', 'expired', 'lease', 'deleted', 'quit', 'disconnected', 'asker_gone', 'unplaced', 'left_room', 'room_deleted', 'trigger_deleted', 'lost_track', 'branch_open', 'branch_ahead', 'branch_behind', 'branch_agent'];
/** 서버가 저절로 멈춘 실행(state cancelled)의 까닭. ai_consent 는 허용을 거둬 건너뛴 둘러보기·기억 정리예요. 주인이 누른 멈춤이나 모르는 까닭은 화면이 "멈췄어요"라고만 해요 */
export const STOP_CODES = Object.freeze(['disconnected', 'asker_gone', 'unplaced', 'left_room', 'room_deleted', 'trigger_deleted', 'deleted', 'missed', 'newer', 'ai_consent']);
export const FAIL_TEXT = getters(FAIL_CODES, (code) => `bots.fail.${code}`);
/** 주인만 볼 까닭(이 Mac 의 사정)은 채널에서 다른 실패와 같은 말로 */
export const roomFail = (code) => (code === 'memory_hold' ? 'run_error' : code);
/** params: 까닭에 넣을 값({ branch } 이어 고치지 못한 브랜치) */
export const failText = (code, params) => t(`bots.fail.${Object.hasOwn(FAIL_TEXT, code) ? code : 'run_error'}`, params);

// ---------- 외부 연결(서비스 봇 설계안 7.3.2·7.7·7.9, PR 8): Mac·폰 화면이 함께 써요

/** 연결 상태 칩 다섯 가지(서버 svcConnect.js connStatus 의 값) */
const CONN_TONE = { ok: 'ok', relogin: 'bad', admin: 'warn', expiring: 'warn', off: '' };
export const CONN_STATUS = Object.freeze(Object.fromEntries(Object.entries(CONN_TONE).map(([id, tone]) => [id, Object.freeze({ get label() { return t(`bots.connStatus.${id}`); }, tone })])));
export const connStatusOf = (status) => (Object.hasOwn(CONN_STATUS, status) ? CONN_STATUS[status] : CONN_STATUS.off);

/** 외부 사람 표시: @로그인 → 이름 → 번호 */
export const extWho = (u) => (u?.login ? `@${u.login}` : u?.name || u?.id || t('bots.ext.who.other'));

/**
 * 외부 출처의 이름표(ref.label, 예: "owner/repo 태그 v1")를 tr 의 언어로. tr: 그릴 함수(보는 사람의 t, 저장할 글이면 쓴 사람 언어의 함수).
 * ref.l10n = { key: 'hooks.extLabel.<종류>', params } 이 있으면 사전으로 다시 그리고, 없으면(옛 자료·모르는 열쇠) 저장된 label 그대로예요.
 */
export function extLabelText(ref, tr = t) {
  const k = ref?.l10n?.key;
  if (typeof k === 'string' && /^hooks\.extLabel\.[A-Za-z]{1,20}$/.test(k) && has(k)) {
    const p = ref.l10n.params;
    try {
      const s = tr(k, p && typeof p === 'object' && !Array.isArray(p) ? p : {});
      if (typeof s === 'string' && s) return s;
    } catch { /* 사전 함수가 던지면 저장된 label 로 */ }
  }
  return typeof ref?.label === 'string' ? ref.label : '';
}

/** 내 확인 필요의 외부 요청 한 줄(목업 27·36): 목록 밖 부르기·고리 한도 멈춤 */
export function extAskTitle(a) {
  const bot = a?.botName || t('bots.serviceBot');
  const where = [a?.provider === 'email' ? t('bots.autos.mail') : a?.providerLabel || a?.provider || '', extLabelText(a?.ref, t)].filter(Boolean).join(' ');
  if (a?.reason === 'loop') return t('bots.ext.askTitle.loop', { bot, where: where || t('bots.ext.sameWhere') });
  return t('bots.ext.askTitle.call', { who: extWho(a?.extUser), where, bot });
}
/** [이번만 실행]·[늘 허용]·[무시] 뒤 알림 글 */

/** 원본 답 상태(실행의 extReply) → 칩 글 */
export function extReplyText(run) {
  const where = extLabelText(run?.ext, t) || t('bots.ext.original');
  const kind = { sent: 'sent', failed: 'failed', sending: 'sending' }[run?.extReply];
  return kind ? t(`bots.ext.reply.${kind}`, { where }) : '';
}

/** "ohabout에서 열기" 앱 주소(ohabout://svc-run/<실행>) → 실행 번호(아니면 0) */
export function svcRunFromUrl(raw) {
  const m = /^ohabout:\/\/svc-run\/(\d{1,15})\/?$/.exec(String(raw || '').trim());
  return m ? Number(m[1]) : 0;
}

/** 실행 요약에 담는 답 글의 글자 수: 폰이 한 번에 받는 크기(remoteSvc.mjs SVC_PAGE_BYTES)에 들게(한글 3바이트). 더 긴 답 전체는 실행한 Mac 의 기록(home.mjs writeRunLog)에 있어요 */
export const RUN_TEXT_MAX = 30000;
/** 요약이 답의 앞부분만 담았으면(cut) 보이는 글자 수, 다 담았으면 0. cut 칸을 두기 전의 요약은 4,000자에서 말없이 잘렸어요(S2B-27) */
export const runCut = (s) => { const n = String(s?.text || '').length; return s?.cut === true || n === 4000 ? n : 0; };

/**
 * 잠근 실행 요약(run.summary)의 결과 글·덧붙임 글을 보는 사람 언어(t)로 다시 그려요. 실행기(serviceBots/runner.mjs)는 쓴 사람 언어의 글(text·note)과 함께
 * 번역 재료 l10n(결과 코드 result·rN·덧붙임 tail·작업 폴더 메모와 원본 답의 코드·날것의 값, 글의 언어 lang, post.mjs summaryL10n)을 잠가요. 재료가 없는 옛 요약은 그대로.
 * 봇이 쓴 결과(코드가 아님)는 text 에서 그 언어(lang, 없으면 옛 자료라 'ko')의 덧붙임 줄을 떼어 결과로 써요(RUN_TEXT_MAX 로 잘려 덧붙임이 없으면 text 그대로).
 */
export function runSummaryView(s, t) {
  const l = s && typeof s === 'object' ? s.l10n : null;
  if (!l || typeof l !== 'object' || Array.isArray(l)) return s;
  const { lang, ...p } = l;
  const raw = String(s.text ?? '');
  const tailKey = typeof p.tail === 'string' && /^\w+$/.test(p.tail) ? `notes.svc.tail.${p.tail}` : '';
  const tr = i18nFor(typeof lang === 'string' && lang ? lang : 'ko');
  const tailW = tailKey && tr?.has(tailKey) ? tr.t(tailKey) : '';
  const bare = tailW && raw.endsWith(tailW) ? raw.slice(0, raw.length - tailW.length).replace(/\n\n$/, '') : raw;
  const result = p.result || bare;
  // 덧붙임 줄을 떼지 못했으면(잘림·모르는 언어) text 에 남은 줄을 두 번 그리지 않게 tail 을 비워요
  const dropTail = tailKey && (tr ? tailW && !raw.endsWith(tailW) : true);
  return { ...s, text: raw || p.result ? t('notes.svc.runText', { ...p, result, ...(dropTail ? { tail: '' } : {}) }) : raw, note: t('notes.svc.note', p) };
}
