// 안전 실행 확인이 실패한 까닭을 "조각"(실패한 검사 id, 고정 문장 kind, 오류 상세 글)으로 두고, 보는 사람의 언어로 글을 만들어요.
// Mac 은 이 조각을 계정 설정(botIsolation)에 올리고, 폰과 Mac 화면이 각자 언어로 풀어 써요.
import { t } from './i18n/index.mjs';

export const REASON_KINDS = ['prepareFailed', 'noAnswerDot', 'dyld', 'toolsNotFollowed', 'toolsUnfinished'];
export const REASON_FAIL_IDS = ['canary', 'exec', 'write', 'network', 'allowed', 'leak', 'shell', 'noAnswer'];
const KIND_KEY = { prepareFailed: 'prepareFailed', noAnswerDot: 'noAnswerDot', dyld: 'dyldWhy', toolsNotFollowed: 'toolsNotFollowed', toolsUnfinished: 'toolsUnfinished' };
// 예전 Mac 이 까닭 글로 올린 시스템 오류 원문("ENOSPC: …, open '/Users/…'", "listen EPERM: …"). 알아볼 수 없는 영어에 홈 경로까지 들어 있어 그대로 보이지 않고, 준비하지 못한 것으로 읽어요.
const SYSTEM_ERROR = /^(?:listen )?E[A-Z0-9]{2,}: /;
// 예전 Mac 은 AI 를 돌리다 난 오류의 원문도 올렸어요: 앱 글 뒤 괄호의 stderr 한 줄, 답이 없을 때의 상세, 이 Mac 의 경로가 든 글. 읽을 때 빼요.
const HERE = /(?:^|[\s('"=:])(?:~|\/(?:Users|private|var|tmp|opt|Applications|usr))\/|\/(?:Users|Volumes|home)\/|file:\/\//;
const settled = (kind, detail) => {
  if (!kind && SYSTEM_ERROR.test(detail)) return { kind: 'prepareFailed', detail: '' };
  const said = kind ? detail : detail.replace(/ \(.*\)$/, '');
  if (kind === 'noAnswerDot' || HERE.test(said)) return { kind: kind || 'noAnswerDot', detail: '' };
  return { kind, detail: said };
};

/** 조각 { fail: [id], kind, detail } → 지금 언어의 한 줄(300자까지). 정한 문장(kind)이 있으면 그것이 먼저예요 */
export function reasonText(r) {
  if (!r || typeof r !== 'object') return '';
  const fails = (Array.isArray(r.fail) ? r.fail : []).map((id) => (id === 'leak' ? t('main.isolationStatus.failLeak') : id === 'shell' ? t('main.isolationStatus.failShell') : id === 'noAnswer' ? t('main.isolationStatus.noAnswer') : t(`main.isolationStatus.fail.${id}`)));
  const { kind, detail } = settled(r.kind, typeof r.detail === 'string' ? r.detail : '');
  let why = '';
  if (kind === 'toolsUnfinished') why = t('main.isolationStatus.toolsUnfinished', { e: detail ? ` (${detail})` : '' });
  else if (kind === 'noAnswerDot') why = t('main.isolationStatus.noAnswerDot');
  else if (KIND_KEY[kind]) why = t(`main.isolationStatus.${KIND_KEY[kind]}`);
  else why = detail;
  return [...fails, why].filter(Boolean).join(' · ').slice(0, 300);
}

/** 서버·폰에서 온 조각을 정리(모르는 id·kind 는 버리고 글은 자름) */
export function cleanReason(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fail = (Array.isArray(raw.fail) ? raw.fail : []).filter((id) => REASON_FAIL_IDS.includes(id)).slice(0, 8);
  const { kind, detail } = settled(REASON_KINDS.includes(raw.kind) ? raw.kind : '', typeof raw.detail === 'string' ? raw.detail.replace(/[\u0000-\u001f]/g, ' ').slice(0, 300) : '');
  return fail.length || kind || detail ? { fail, kind, detail } : null;
}
