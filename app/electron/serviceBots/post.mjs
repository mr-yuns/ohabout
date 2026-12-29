// 서비스 봇이 방에 올리는 글(서비스 봇 설계안 7.6 진행 카드, 4.1 그대로 올리기, 6.3 비밀값 검사). 순수 함수예요.
// 카드의 색·스피너·단추는 화면이 실행 상태(svc_bot_runs.state, 실시간 svc.run)로 그리고, 여기서는 잠긴 본문(사람이 읽을 글)만 만들어요.
// 그래서 옛 화면·폰에서도 카드가 읽히는 글로 보여요. 봇 이름·"서비스 봇" 꼬리표·"△△님의 요청"은 서버가 단 meta(svcBot·svcAskedBy)로 화면이 붙여요.
// 시험: test/serviceBotPolicy.test.mjs (카드·그대로 올리기·비밀값)
import { BRAND_NAME } from '../../core/brand.mjs';
import { screenBotAnswer } from '../secretText.mjs';

export const CARD_TEXT_MAX = 12000;
export const STEPS_SHOWN = 3;

// 실패 까닭 문구는 화면(진행 카드·홈 탭)과 함께 써서 core 에 둬요.
import { FAIL_TEXT, failText } from '../../core/serviceBotText.mjs';
import { getLocale } from '../../core/i18n/index.mjs';
import { sharedText } from '../../core/l10n.mjs';

// 방에 잠그는 글은 쓴 사람(이 Mac)의 언어로 그려요(sharedText). 보는 사람은 번역 칸(l10n)으로 자기 언어로 다시 그려요.
const wT = (key, params) => sharedText(key, params).text;

export { FAIL_TEXT, failText };

/** 걸린 시간 "6분"·"40초"·"1시간 5분" */
export const took = (ms) => wT('notes.svc.took', { ms: Number(ms) || 0 });

// 칩 재료 { pr: { number, url }?, files, ms, branch } → 번역 칸에 실을 날것의 값
const chipParams = ({ pr = null, files = 0, ms = 0, branch = '' } = {}) => ({ pr: pr?.number || 0, url: pr?.url || '', branch: branch || '', files: files || 0, ms: ms || 0 });

/** 끝 카드의 칩 줄: PR #128 · 파일 4개 바뀜 · 6분 */
export function chips(c = {}) {
  return wT('notes.svc.chips', chipParams(c));
}

// 걸음·기다리는 일: '@이름'(앱이 정한 것)은 사전이 보는 사람 언어로 그리고, 그 밖(에이전트가 알린 글)은 그대로 실어요.
const one = (v) => (v == null ? '' : String(v));
// 원본 곳 이름표의 재료(i18n notes 영역의 place 가 같은 이름으로 읽어요)
const WHERE_PARAMS = ['lk', 'repo', 'tail', 'subject', 'title', 'none', 'ms', 'tz', 'day'];
const whereParams = (l) => {
  const kind = /^hooks\.extLabel\.([A-Za-z]{1,20})$/.exec(typeof l?.key === 'string' ? l.key : '')?.[1];
  if (!kind) return {};
  const p = l.params && typeof l.params === 'object' ? l.params : {};
  return { rWk: kind, ...Object.fromEntries(WHERE_PARAMS.filter((n) => ['string', 'number', 'boolean'].includes(typeof p[n])).map((n) => [`rW${n}`, p[n]])) };
};
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== false && v !== 0));
// 원본 답 한 줄의 재료 { reply: 종류, rWhere, rSrc, rReason, rCode, rProblems, rError, rDetail, rSendOff } → 번역 칸 params(빈 칸은 싣지 않음).
// rCode·rError 는 코드('@scope' 등), rReason 은 코드를 모를 때만 쓰는 옛 까닭 글, rProblems 는 나가는 글 검사에 걸린 것들.
// rWl10n 은 원본 곳 이름표(rWhere, 쓴 사람 언어)를 다시 그릴 재료(ref.l10n). 번역 칸은 납작한 값만 받아 rWk(hooks.extLabel 의 종류)·rW<이름>으로 펴요.
const replyParams = (r) => (r?.reply ? { ...compact({ reply: one(r.reply), rWhere: one(r.rWhere), rSrc: one(r.rSrc), rReason: one(r.rReason), rCode: one(r.rCode), rProblems: one(r.rProblems), rError: one(r.rError), rDetail: typeof r.rDetail === 'number' ? r.rDetail : one(r.rDetail), rSendOff: !!r.rSendOff }), ...whereParams(r.rWl10n) } : {});
// 작업 폴더 메모의 재료 { note: 글, noteCode, nBranch, nMr, nMissing, nProblem, nFiles, nMore, nLeft, nKept }(코드가 있으면 화면이 사전 글로 그려요).
// nOver(merged·closed·deleted)·nOverBranch·nOverPr·nOverMr: 이어 고칠 브랜치가 끝나 새 브랜치에서 한 까닭, nOverLeft 는 그 브랜치에 남은 올리지 않은 커밋 수
// nOwn: 주인이 더해 올리지 않은 커밋 수
const noteParams = (o) => ({ note: one(o.note), ...compact({ noteCode: one(o.noteCode), nBranch: one(o.nBranch), nMr: !!o.nMr, nMissing: !!o.nMissing, nProblem: one(o.nProblem), nFiles: one(o.nFiles), nMore: Number(o.nMore) || 0, nLeft: one(o.nLeft), nKept: one(o.nKept), nOver: one(o.nOver), nOverBranch: one(o.nOverBranch), nOverPr: Number(o.nOverPr) || 0, nOverMr: !!o.nOverMr, nOverLeft: Number(o.nOverLeft) || 0, nOwn: Number(o.nOwn) || 0 }) });
// 결과 글의 재료 { result: 봇의 답 또는 '@이름', rN, tail }
export const resultParams = (o) => ({ result: one(o.result), ...compact({ rN: Number(o.rN) || 0, tail: one(o.tail) }) });

/** 끝 카드·실행 기록의 덧붙임 글(쓴 사람 언어): 워크트리 메모 + 원본 답 한 줄 */
export const noteText = (o = {}) => wT('notes.svc.note', { ...noteParams(o), ...replyParams(o.reply) });

/**
 * 실행 요약에 함께 잠글 번역 재료(코드와 날것의 값만): 결과 글·덧붙임 글을 보는 사람 언어로 다시 그려요(core/serviceBotText.mjs runSummaryView).
 * lang 은 요약 글(text)의 언어(쓴 사람 언어): 보는 쪽이 그 언어의 덧붙임 줄을 떼어 내요.
 */
export const summaryL10n = (o = {}) => ({ ...compact({ result: o.code || '', rN: Number(o.rN) || 0, tail: one(o.tail) }), ...noteParams(o), ...replyParams(o.reply), lang: o.lang || getLocale() });

/**
 * 진행 카드의 본문과 번역 칸 → { text, l10n }. text 는 쓴 사람(이 Mac) 언어(찾기가 읽음), l10n 은 보는 사람 언어로 그릴 재료(core/l10n.mjs, lang 포함).
 * @param {{ state:'running'|'needs_owner'|'done'|'failed'|'cancelled'|'requeued', step?:string, steps?:string[], waitFor?:string, result?:string, rN?:number, tail?:string, error?:string, branch?:string, note?:string, noteCode?:string, chips?:object }} c
 *   step·steps·waitFor 는 '@이름'(notes.mjs 의 걸음·기다리는 일) 또는 에이전트가 알린 글. chips 는 { pr, files, ms, branch }(끝 카드).
 *   reply 는 원본 답 한 줄의 재료 { reply: 'sent'|'held'|…, rWhere, rSrc, rReason, rError, rSendOff }(끝 카드).
 */
export function cardNote(c) {
  const of = (key, params = {}) => sharedText(key, params);
  switch (c.state) {
    case 'running': {
      const [s1 = '', s2 = '', s3 = ''] = (c.steps || []).filter(Boolean).slice(-STEPS_SHOWN).map(one);
      return of('notes.svc.card.running', { step: one(c.step), s1, s2, s3 });
    }
    case 'needs_owner':
      return of('notes.svc.card.needsOwner', { wait: one(c.waitFor) });
    case 'done':
      return of('notes.svc.card.done', { ...resultParams(c), ...noteParams(c), ...replyParams(c.reply), ...chipParams(c.chips) });
    case 'cancelled':
      return of('notes.svc.card.cancelled');
    case 'requeued':
      return of('notes.svc.card.requeued');
    default:
      return of('notes.svc.card.failed', { code: c.error && Object.hasOwn(FAIL_TEXT, c.error) ? c.error : 'run_error', ...(c.branch ? { nBranch: one(c.branch) } : {}) }); // branch: 이어 고치지 못한 브랜치
  }
}

/** 진행 카드의 본문(쓴 사람 언어의 글만). */
export const cardText = (c) => cardNote(c).text;

/**
 * 올리기 전 비밀값 검사(secretText.mjs, 설계안 6.3): 가린 글을 돌려주고, 가린 뒤에도 남으면 withheld(올리지 않음).
 * known: 이번 안전 실행들이 옮긴 로그인 값(ai/isolation.mjs knownSecrets)
 */
export function screen(text, known = []) {
  return screenBotAnswer(String(text ?? ''), { known });
}

/** PR 본문: 결과 요약 + 출처 한 줄(경로·비밀값은 이미 검사한 글만 넣어요) */
export function prBody({ result, botName, runId }) {
  return `${String(result || '').trim()}\n\n---\n${BRAND_NAME} 서비스 봇 ‘${String(botName || '').slice(0, 60)}’ 실행 #${runId}`; // hangul-ok: PR body sent to GitHub/GitLab
}

/** PR 제목: 결과의 첫 줄(꾸밈 표시 뺌) */
export function prTitle(result, botName) {
  const first = String(result || '').split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) || '';
  return (first || `${botName} 작업`).slice(0, 72); // hangul-ok: PR title sent to GitHub/GitLab
}
