// 개선 요청(앱 안에서 관리자에게 보내는 글)의 순수한 규칙: 종류별 기본 틀, 보낼 수 있는지, 첨부 확인, 이름표.
// 한도는 방 서버(server.js)와 같은 값입니다.
import { t, getLocale } from '../../core/i18n/index.mjs';

export const FEEDBACK_TITLE_MAX = 80;
export const FEEDBACK_BODY_MAX = 5000;
export const FEEDBACK_FILE_MAX = 100 * 1024 * 1024; // 첨부 하나(방 첨부의 20MB 와 따로)
export const FEEDBACK_FILES_MAX = 5;

export const FEEDBACK_KINDS = [
  { value: 'request', get label() { return t('settings.feedback.kindRequest'); } },
  { value: 'issue', get label() { return t('settings.feedback.kindIssue'); } },
];
export const FEEDBACK_STATUSES = [
  { value: 'new', get label() { return t('settings.feedback.statusNew'); } },
  { value: 'seen', get label() { return t('settings.feedback.statusSeen'); } },
  { value: 'done', get label() { return t('settings.feedback.statusDone'); } },
];
export const kindLabel = (kind) => FEEDBACK_KINDS.find((k) => k.value === kind)?.label || kind;
export const statusLabel = (status) => FEEDBACK_STATUSES.find((s) => s.value === status)?.label || status;

// 종류에 따라 내용 칸에 처음 채워 두는 틀
export const FEEDBACK_TEMPLATES = {
  request: '원하는 것:\n\n필요한 이유:\n\n참고(화면·예시):\n', // hangul-ok: phase 3 (starter text the user sends to the server)
  issue: '어떤 일이 있었나요:\n\n다시 해 보는 순서:\n1. \n2. \n\n기대한 결과:\n\n실제 결과:\n', // hangul-ok: phase 3 (starter text the user sends to the server)
};
export const templateOf = (kind) => FEEDBACK_TEMPLATES[kind] ?? '';

/**
 * 종류를 바꿀 때의 내용: 틀 그대로(손대지 않은 상태)면 새 종류의 틀로 바꾸고, 한 글자라도 고쳤으면 그대로 둡니다.
 * @returns {string}
 */
export function bodyAfterKindChange(body, fromKind, toKind) {
  return body === templateOf(fromKind) ? templateOf(toKind) : body;
}

/** 보낼 수 없는 까닭(보낼 수 있으면 빈 문자열). 서버도 같은 규칙으로 한 번 더 확인합니다. */
export function feedbackProblem({ kind, title, body }) {
  if (!FEEDBACK_KINDS.some((k) => k.value === kind)) return t('settings.feedback.needKind');
  const ttl = String(title || '').trim();
  if (!ttl) return t('settings.feedback.needTitle');
  if (ttl.length > FEEDBACK_TITLE_MAX) return t('settings.feedback.titleMax', { n: FEEDBACK_TITLE_MAX });
  const b = String(body || '');
  // 틀만 남아 있으면(아무것도 적지 않았으면) 보내지 않습니다.
  if (!b.trim() || b.trim() === templateOf(kind).trim()) return t('settings.feedback.needBody');
  if (b.length > FEEDBACK_BODY_MAX) return t('settings.feedback.bodyMax', { n: FEEDBACK_BODY_MAX });
  return '';
}

// 붙일 수 있는 파일: 확장자 → 종류
const FILE_KIND = { png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', mp4: 'video', mov: 'video', webm: 'video' };
export const FEEDBACK_ACCEPT = Object.keys(FILE_KIND).map((e) => `.${e}`).join(',');
const extOf = (name) => {
  const s = String(name || '');
  const dot = s.lastIndexOf('.');
  return dot > 0 ? s.slice(dot + 1).toLowerCase() : '';
};
/** 'image' · 'video' · null(붙일 수 없는 형식) */
export const feedbackFileKind = (name) => FILE_KIND[extOf(name)] || null;
const mbText = (n) => `${Math.floor(n / 1024 / 1024)}MB`;

/** 첨부 하나를 확인합니다. 문제가 있으면 안내 문장, 없으면 빈 문자열. */
export function checkFeedbackFile({ name, size }) {
  const label = String(name || t('settings.feedback.fileDefault')).slice(0, 60);
  if (!feedbackFileKind(name)) return t('settings.feedback.fileType', { name: label });
  if (!(size > 0)) return t('settings.feedback.fileEmpty', { name: label });
  if (size > FEEDBACK_FILE_MAX) return t('settings.feedback.fileBig', { name: label, max: mbText(FEEDBACK_FILE_MAX) });
  return '';
}

/** 화면 아래 한 줄: 함께 보내는 앱 정보 안내(아직 못 읽었으면 빈 문자열) */
export function envNote(env) {
  const versions = [env?.appVersion && t('settings.feedback.envVersion', { v: env.appVersion }), env?.os].filter(Boolean);
  return versions.length ? t('settings.feedback.envNote', { list: new Intl.ListFormat(getLocale()).format(versions) }) : '';
}

/** "최근 로그 붙이기"로 덧붙일 진단 묶음: 앱·macOS·AI 판과 최근 기록. 내용 칸과 합쳐 한도(FEEDBACK_BODY_MAX)를 넘지 않게 오래된 줄부터 뺍니다. */
export function diagnosticsBlock(env, log, room = FEEDBACK_BODY_MAX) {
  const ai = env?.ai ? `Claude SDK ${env.ai.sdk || '?'} · claude ${env.ai.claude || '?'} · codex ${env.ai.codex || '?'}` : '';
  const meta = [env?.appVersion && `앱 ${env.appVersion}`, env?.os].filter(Boolean).join(' · '); // hangul-ok: phase 3 (diagnostics text posted to the server)
  const head = ['', '---', '진단 정보', ...[meta, ai].filter(Boolean), '최근 로그'].join('\n'); // hangul-ok: phase 3 (diagnostics text posted to the server)
  let lines = String(log || '').split('\n').filter(Boolean);
  const size = () => head.length + 1 + lines.join('\n').length;
  while (lines.length && size() > room) lines = lines.slice(1);
  if (size() > room) return '';
  return `${head}\n${lines.join('\n') || '(남은 기록이 없어요)'}`; // hangul-ok: phase 3 (diagnostics text posted to the server)
}

/** 보낼 내용: 사람이 쓴 내용 뒤에 진단 묶음을 붙입니다(붙이지 않으면 그대로). */
export function bodyWithDiagnostics(body, block) {
  return block ? `${String(body).replace(/\s+$/, '')}\n${block}` : body;
}
