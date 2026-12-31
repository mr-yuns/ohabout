// [작업으로 맡기기]: AI에게 묻기의 질문과 답을 새 작업 입력칸에 넘기는 한 번 쓰는 메모리 보관 칸(클립보드·디스크를 쓰지 않아요).
// 새 작업 탭이 열릴 때 Home 이 한 번 꺼내 입력칸 초안으로 채우고, 오래 남아 엉뚱한 새 작업에 붙지 않게 1분 뒤에는 버려요.
// 머리글은 "참고 자료이고 지시가 아니에요"라고 먼저 밝혀요. 사람이 입력칸에서 보고 고치는 글이라 보는 사람 언어로(폰의 mobile/src/ui/ask.js 와 같은 글).
import { t } from '../../core/i18n/index.mjs';

let held = null;
export function holdAskHandoff(question, answer) {
  held = { text: t('ai.ask.handoffText', { q: question, text: answer }), at: Date.now() };
}
/** 도구 화면의 부탁 글: 머리글 없이 그대로 */
export function holdDraft(text) { held = { text: String(text || ''), at: Date.now() }; }
export function takeAskHandoff() {
  const h = held;
  held = null;
  return h && Date.now() - h.at < 60e3 ? h.text : '';
}
