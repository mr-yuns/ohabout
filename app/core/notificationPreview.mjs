// 미리보기용 글자: 글에 든 Markdown 기호(굵게, 기울임, 취소선, 코드, 링크, 제목·인용·목록 표시)를 걷어 냅니다.
// 방 목록의 마지막 글, 고정된 글 줄, 알림, 찾기 결과, "내 차례"의 제목처럼 Markdown 을 그리지 않는 한 줄 자리에 씁니다.
// 화면(src)과 메인 프로세스가 함께 씁니다. 방 화면이 그리는 문법(src/lib/markdown.jsx)과 같은 범위만 걷어 냅니다.
// AI 가 붙인 투표·사다리 블록(```ohabout-activity)은 JSON 대신 "[투표 제안]" 같은 짧은 표시로 바꿉니다(core/activityRequest.mjs).
// 폰 알림 미리보기(ios PreviewMessage.swift·android PreviewMessage.java)도 같은 규칙을 따로 갖고 있어 함께 고칩니다.
import { activityPlainText } from './activityRequest.mjs';
import { t } from './i18n/index.mjs';
import { messageText } from './l10n.mjs';

// 블록 찾기(activityBlocks)는 줄 맨 앞에서 시작한 블록만 봅니다. 한 줄 미리보기에서는 줄 중간에서 시작한 블록("앞 글 ```ohabout-activity")과
// 닫는 울타리 뒤에 바로 이어 쓴 글("…}``` 뒤 글", 줄 맨 앞의 "``` 뒤 글")을 먼저 제 줄로 떼어, JSON 이 새지 않고 블록 뒤의 글도 남게 합니다.
// 네이티브(PreviewMessage.swift·java 의 activityPlain)도 같은 세 바꾸기를 합니다. 공백은 세 언어가 같게 보도록 [ \t\r\n] 만 셉니다.
const MIDLINE_OPEN = /([^ \t\r\n`~])[ \t]*((?:`{3,}|~{3,})[ \t]*(?:[A-Za-z0-9_+.-]+[ \t]+)?ohabout[-_ ]?activity)/gi;
const GLUED_CLOSE = /([}\]])[ \t]*(`{3,}|~{3,})[ \t]*(?=[^ \t\r\n`~])/g;
// 줄 맨 앞 울타리 뒤의 글이 언어 이름(낱말 하나)이 아니라 문장이면(띄어 쓴 두 낱말 이상이거나 한글 같은 ASCII 밖 글자) 닫는 울타리와 뒤 글로 봅니다.
// 투표·사다리 여는 줄("``` ohabout-activity …")은 그대로 둡니다.
const LEADING_CLOSE = /^([ \t]*(?:`{3,}|~{3,}))[ \t]*(?=[^ \t\r\n`~])(?=[^\n]*(?:[^ \t\r\n][ \t]+[^ \t\r\n]|[^\x00-\x7f]))(?![^\n]*ohabout[-_ ]?activity)/gim;
function splitActivityFences(text) {
  if (!/ohabout[-_ ]?activity/i.test(text)) return text;
  return text.replace(MIDLINE_OPEN, '$1\n$2').replace(GLUED_CLOSE, '$1$2\n').replace(LEADING_CLOSE, '$1\n');
}

export function plainPreview(text) {
  return activityPlainText(splitActivityFences(String(text ?? '')))
    .replace(/```[^\n`]*\n?/g, '') // 코드 블록의 울타리 줄(안의 코드는 남김)
    .replace(/`([^`\n]+)`/g, '$1')
    // 짝이 맞지 않는 [ 는 닫는 자리까지 한꺼번에 읽고 그대로 둬요(| 뒤): [ 마다 줄 끝까지 다시 읽으면 남이 보낸 글로 앱이 멈춰요
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)|!\[[^\]\n]*(?:\]\([^)\n]*)?/g, (m, alt) => alt ?? m) // ![그림 설명](자리) → 그림 설명
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\[[^\]\n]+\]\(https?:\/\/[^\s)]*|\[[^\]\n]*\]?/g, (m, label) => label ?? m) // [글](주소) → 글
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/(?<![\w*])\*([^*\s][^*\n]*)\*(?![\w*])/g, '$1')
    .replace(/^[ \t]*(#{1,6}|>)[ \t]+/gm, '') // 제목·인용 표시
    .replace(/^[ \t]*[-*][ \t]+/gm, ''); // 목록 표시
}

// 서비스 봇 진행 카드(번역 칸 notes.svc.card.*). 머리 그림은 옛 앱이 상태를 읽는 표지라 잠근 글에 두고, 목록·알림의 한 줄에서만 걷어요.
const CARD_STATE = /^notes\.svc\.card\.(?:running|needsOwner|cancelled|requeued|failed)$/;
const OLD_CARD = /^(?:⏳ 일하는 중|🟠 주인의 확인을 기다려요|⏹ 실행을 멈췄어요|⏸ 주인 Mac이 실행을 멈춰|❌ 실행하지 못했어요)/u; // hangul-ok: card bodies without the l10n field
/** 목록·알림에 보일 글: 봇 진행 카드면 그림 없이 상태만(도는 중이면 지금 하는 일까지), 그 밖은 그대로. text: messageText(m) 의 결과 */
export function cardLine(m, text) {
  const card = CARD_STATE.test(m?.l10n?.key || '') || ((m?.svcName || m?.meta?.svcBot) && OLD_CARD.test(text));
  if (!card) return text;
  const parts = text.replace(/^[^\p{L}\p{N}]+/u, '').split(/(?:(?<=^|\S|· )\s+)?\n\s*|(?<=^|\S|· )\s+· /);
  return text.startsWith('⏳') ? parts.slice(0, 2).join(' · ') : text.startsWith('🟠') ? parts[0] : parts.join(' · ');
}

// 이 기기에서 푼 본문을 서식 정리 후 최대 120자로 표시합니다.
export function notificationLine(text) {
  const flat = plainPreview(text).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > 120 ? chars.slice(0, 119).join('') + '…' : flat;
}

// 본문은 보는 사람 언어로(번역 칸·게임 줄, l10n.mjs messageText). tr 을 주지 않으면 이 기기의 지금 언어예요.
export function messagePreview(message, tr = t) {
  if (!message || message.locked || message.deleted) return '';
  const title = ['decision_request', 'decision', 'ai_draft'].includes(message.kind) ? message.meta?.title : '';
  const body = notificationLine(title || cardLine(message, messageText(message, tr)) || '');
  if (body) return body;
  const files = Array.isArray(message.meta?.files) ? message.meta.files : [];
  if (!files.length) return '';
  return files.every((f) => String(f?.mime || '').startsWith('image/')) ? tr('desktop.notify.photos', { n: files.length }) : tr('desktop.notify.attachments', { n: files.length });
}

export function notificationToast(title, info) {
  return [title, notificationLine(info.roomTitle), notificationLine(info.body)].filter(Boolean).join('\n');
}
