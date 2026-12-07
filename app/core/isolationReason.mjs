// 안전 실행 확인이 실패한 까닭을 "조각"(실패한 검사 id, 고정 문장 kind, 오류 상세 글)으로 두고, 보는 사람의 언어로 글을 만들어요.
// Mac 은 이 조각을 계정 설정(botIsolation)에 올리고, 폰과 Mac 화면이 각자 언어로 풀어 써요.
import { t } from './i18n/index.mjs';

export const REASON_KINDS = ['prepareFailed', 'noAnswerDot', 'dyld', 'toolsNotFollowed', 'toolsUnfinished'];
export const REASON_FAIL_IDS = ['canary', 'exec', 'write', 'network', 'allowed', 'leak', 'shell', 'noAnswer'];
const KIND_KEY = { prepareFailed: 'prepareFailed', noAnswerDot: 'noAnswerDot', dyld: 'dyldWhy', toolsNotFollowed: 'toolsNotFollowed', toolsUnfinished: 'toolsUnfinished' };

/** 조각 { fail: [id], kind, detail } → 지금 언어의 한 줄(300자까지) */
export function reasonText(r) {
  if (!r || typeof r !== 'object') return '';
  const fails = (Array.isArray(r.fail) ? r.fail : []).map((id) => (id === 'leak' ? t('main.isolationStatus.failLeak') : id === 'shell' ? t('main.isolationStatus.failShell') : id === 'noAnswer' ? t('main.isolationStatus.noAnswer') : t(`main.isolationStatus.fail.${id}`)));
  const detail = typeof r.detail === 'string' ? r.detail : '';
  let why = '';
  if (r.kind === 'toolsUnfinished') why = t('main.isolationStatus.toolsUnfinished', { e: detail ? ` (${detail})` : '' });
  else if (r.kind === 'noAnswerDot') why = `${t('main.isolationStatus.noAnswerDot')}${detail ? ` (${detail})` : ''}`;
  else if (KIND_KEY[r.kind]) why = t(`main.isolationStatus.${KIND_KEY[r.kind]}`);
  else why = detail;
  return [...fails, why].filter(Boolean).join(' · ').slice(0, 300);
}

/** 서버·폰에서 온 조각을 정리(모르는 id·kind 는 버리고 글은 자름) */
export function cleanReason(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fail = (Array.isArray(raw.fail) ? raw.fail : []).filter((id) => REASON_FAIL_IDS.includes(id)).slice(0, 8);
  const kind = REASON_KINDS.includes(raw.kind) ? raw.kind : '';
  const detail = typeof raw.detail === 'string' ? raw.detail.replace(/[\u0000-\u001f]/g, ' ').slice(0, 300) : '';
  return fail.length || kind || detail ? { fail, kind, detail } : null;
}
