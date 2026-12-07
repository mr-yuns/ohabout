// 채널 안 안내 줄(kind 'system', 서버가 남기는 평문)의 글을 Mac·폰이 같은 규칙으로 정합니다.
// - meta.event 를 아는 줄은 지금 서버가 쓰는 문구로 다시 만들어요(옛 방에 저장된 옛 문구가 그대로 보이지 않게).
// - 모르는 줄은 저장된 본문을 쓰되, 서버가 예전에 내던 문구와 글자 하나까지 같을 때만 새 문구로 바꿔요(본문 일부를 치환하지 않음).
// who: true 면 화면이 앞에 "○○ 님이 "를 붙여요(본문에 이름이 이미 든 줄과 서버 관리자가 남긴 줄은 false).
import { josa } from './roomTerms.mjs';

// 안내 줄은 채널에만 남아요(들어옴·나감은 서버 memberNote 가 다이렉트 메시지를 건너뛰고, 나머지는 채널 설정 PATCH 에서만 남김). 그래서 문구가 방 종류로 갈리지 않아요.
const JOIN = '채널에 들어왔어요.';
const LEAVE = '채널에서 나갔어요.';
const GUIDE = { first: '이 채널의 봇 지침을 올렸어요.', changed: '이 채널의 봇 지침을 바꿨어요.', cleared: '이 채널의 봇 지침을 삭제했어요.' };
const LINK = { put: '이 채널의 링크를 넣었어요.', changed: '이 채널의 링크를 바꿨어요.', cleared: '이 채널의 링크를 삭제했어요.' };
const CONTEXT_ON = '질문 조사 때 최근 메시지 참고를 켰어요.';
const CONTEXT_OFF = '질문 조사 때 최근 메시지 참고를 껐어요.';
const CONTEXT_ADMIN = '서버 관리자가 막아 최근 메시지 참고가 꺼졌어요.';
const HISTORY_ON = '새 구성원에게 이전 메시지 보이기를 켰어요.';
const HISTORY_OFF = '새 구성원에게 이전 메시지 보이기를 껐어요.';

/** 서버가 예전(방·채널·대화·채팅 시절)에 저장하던 문구 → 지금 문구. git log -S 로 server/src/server.js 의 지난 문구를 모았어요.
 *  지금 문구와 글자가 같은 옛 본문(예전 "채널" 시절의 들어옴·나감·링크)은 열쇠로 두지 않아요(표에 없으면 본문 그대로 = 지금 문구). */
// hangul-ok-start
export const LEGACY_SYSTEM_TEXT = new Map([
  ['방에 들어왔어요.', JOIN], ['대화에 들어왔어요.', JOIN], ['채팅에 들어왔어요.', JOIN],
  ['방에서 나갔어요.', LEAVE], ['대화에서 나갔어요.', LEAVE], ['채팅에서 나갔어요.', LEAVE],
  ['AI 지침을 올렸어요.', GUIDE.first], ['AI 지침을 바꿨어요.', GUIDE.changed], ['AI 지침을 바꿨어요', GUIDE.changed], ['봇 지침을 바꿨어요.', GUIDE.changed],
  ['AI 지침을 지웠어요.', GUIDE.cleared], ['AI 지침을 지웠어요', GUIDE.cleared], ['AI 지침을 삭제했어요.', GUIDE.cleared], ['봇 지침을 삭제했어요.', GUIDE.cleared],
  ['이 방의 링크를 넣었어요.', LINK.put], ['이 채팅의 링크를 넣었어요.', LINK.put],
  ['이 방의 링크를 바꿨어요.', LINK.changed], ['이 채팅의 링크를 바꿨어요.', LINK.changed],
  ['이 방의 링크를 지웠어요.', LINK.cleared], ['이 채널의 링크를 지웠어요.', LINK.cleared], ['이 채팅의 링크를 삭제했어요.', LINK.cleared],
  ['질문 조사 때 최근 대화 참고를 켰어요.', CONTEXT_ON], ['질문 조사 때 최근 채팅 참고를 켰어요.', CONTEXT_ON],
  ['질문 조사 때 방의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 글과 그 질문의 댓글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 채널의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 글과 그 질문의 댓글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 채널의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 메시지와 그 질문의 답글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 방의 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 채널의 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 최근 채팅 참고를 껐어요.', CONTEXT_OFF],
  ['서버 관리자가 막아 최근 대화 참고가 꺼졌어요.', CONTEXT_ADMIN], ['서버 관리자가 막아 최근 채팅 참고가 꺼졌어요.', CONTEXT_ADMIN],
  ['서버 관리자가 이 기능을 막아, 질문 조사 때 방의 최근 대화 참고가 꺼졌어요. 다시 허용되면 방 설정에서 다시 켤 수 있어요.', CONTEXT_ADMIN],
  ['서버 관리자가 이 기능을 막아, 질문 조사 때 채널의 최근 대화 참고가 꺼졌어요. 다시 허용되면 채널 설정에서 다시 켤 수 있어요.', CONTEXT_ADMIN],
  ['새 구성원에게 이전 대화 보이기를 켰어요.', HISTORY_ON], ['새 구성원에게 이전 대화 보이기를 켰어요. 이제 초대받는 사람은 이전 대화도 봐요.', HISTORY_ON], ['새 구성원에게 이전 채팅 보이기를 켰어요.', HISTORY_ON],
  ['새 구성원에게 이전 대화 보이기를 껐어요.', HISTORY_OFF], ['새 구성원에게 이전 대화 보이기를 껐어요. 이제 초대받는 사람은 들어온 뒤의 대화부터 봐요.', HISTORY_OFF], ['새 구성원에게 이전 채팅 보이기를 껐어요.', HISTORY_OFF],
  // "채팅" 시절(운영 1.0.41)의 봇 지침 문구는 서버가 저장한 적이 없고 화면 상수에만 있었어요. 그 시절 문구를 빠짐없이 알아보려고 함께 둬요.
  ['이 채팅의 봇 지침을 올렸어요.', GUIDE.first], ['이 채팅의 봇 지침을 바꿨어요.', GUIDE.changed], ['이 채팅의 봇 지침을 삭제했어요.', GUIDE.cleared],
]);
// hangul-ok-end

const ADMIN_LINES = new Set([CONTEXT_ADMIN]);

// "(으)로": 받침이 없거나 ㄹ 받침이면 '로', 그 밖의 받침이면 '으로'. 한글로 끝나지 않으면 '(으)로'(roomTerms.mjs 의 josa).
// 서버가 저장하는 글(stageRoles.mjs stageMovedText)과 글자 하나까지 같아야 해서, 영문 끝 글자는 읽는 소리로 짐작하지 않고 '(으)로'로 둬요.
const toward = (word) => (/[가-힣]$/.test(String(word || '').trim()) ? josa(word, '으로/로') : '(으)로');
/** 진행 단계가 바뀌었다는 안내 한 줄. Mac·폰 화면이 이 함수로 같은 문구를 그려요. 방 서버가 남기는 본문은 electron/stageRoles.mjs(서버 사본)의 같은 함수(시험이 같은 글인지 확인). */
export const stageMovedText = (label) => `진행 단계를 ‘${label}’${toward(label)} 넘겼어요.`;

/**
 * 안내 줄 하나의 글.
 * @param {{ body?: string, meta?: object }} m 메시지(kind 'system')
 * @param {{ stageMoved?: (label: string) => string }} [opts] 단계 이동 문구를 만드는 함수(기본: stageMovedText, 폰도 이 기본값으로 Mac 과 같은 글)
 * @returns {{ text: string, who: boolean }}
 */
export function systemText(m, { stageMoved = stageMovedText } = {}) {
  const meta = m?.meta && typeof m.meta === 'object' ? m.meta : {};
  const body = typeof m?.body === 'string' ? m.body : '';
  const saved = LEGACY_SYSTEM_TEXT.get(body.trim()) || body;
  switch (meta.event) {
    case 'member_join': return { text: JOIN, who: true };
    case 'member_leave': return { text: LEAVE, who: true };
    case 'ai_guide': return { text: meta.cleared ? GUIDE.cleared : meta.first ? GUIDE.first : GUIDE.changed, who: true };
    case 'link': return { text: meta.cleared ? LINK.cleared : saved === LINK.put ? LINK.put : LINK.changed, who: true };
    case 'flow': return { text: meta.on ? '작업 흐름을 켰어요.' : '작업 흐름을 껐어요.', who: true };
    case 'bot_chain': return { text: meta.on ? '봇끼리 서로 부르기를 켰어요.' : '봇끼리 서로 부르기를 껐어요.', who: true };
    case 'history_visible': return { text: meta.on ? HISTORY_ON : HISTORY_OFF, who: true };
    case 'question_context':
      if (meta.by === 'admin') return { text: CONTEXT_ADMIN, who: false };
      return { text: meta.on ? CONTEXT_ON : CONTEXT_OFF, who: true };
    case 'stage': return { text: stageMoved && meta.to?.label ? stageMoved(meta.to.label) : saved, who: true };
    case 'bot_chain_stop': return { text: saved, who: false }; // 본문에 멈춘 사람(또는 그 사람의 봇)의 이름이 들어 있어요
    default: return { text: saved, who: !ADMIN_LINES.has(saved) };
  }
}
