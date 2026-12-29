import { isSolo } from './soloScope.mjs';

// 알림 이동은 로그인과 방 목록·이벤트 구독이 준비된 주 창에 전달합니다.
export class PrimaryNavigation {
  bind(contents) {
    this.contents = contents;
    this.ready = false;
    this.pending = null;
  }

  send(channel, payload) {
    if (this.ready && this.contents && !this.contents.isDestroyed()) {
      this.contents.send(channel, payload);
      return;
    }
    this.pending = { channel, payload };
  }

  markReady(contents) {
    if (contents !== this.contents || contents.isDestroyed()) return false;
    this.ready = true;
    const pending = this.pending;
    this.pending = null;
    if (pending) contents.send(pending.channel, pending.payload);
    return true;
  }

  suspend(contents) {
    if (contents === this.contents) this.ready = false;
  }

  clear() {
    this.pending = null;
    this.ready = false;
  }

  detach(contents) {
    if (contents !== this.contents) return;
    this.clear();
    this.contents = null;
  }
}

/**
 * 따로 뗀 창(그 창의 방 roomId)에 보일 승인 요청(순수 함수, 2026-12-23 소유자 결정 27: 뗀 창에서도 바로 승인).
 * 그 방과 그 창에 열 수 있는 에이전트 작업의 요청은 주 창과 똑같은 내용 전체를 줘요(가려진 내용을 끝까지 봐야 승인되는 것도 같은 카드가 맡음).
 * 서비스 봇의 확인은 봇 화면이 주 창에만 있어 기다린다는 것만 알리고(primaryOnly) 주 창에서 답해요. 다른 방의 요청은 null.
 */
export function windowApproval(item, roomId) {
  if (!roomId || (item.roomId !== roomId && !isSolo(item.roomId))) return null;
  return item.svcBot ? { id: item.id, roomId: item.roomId, choice: !!item.choice, form: !!item.form, primaryOnly: true } : item;
}
/** 그 창이 이 요청에 답할 수 있는지: 주 창은 모두, 뗀 창은 내용 전체를 받은 것만 */
export const windowMayAnswer = (item, { main = false, roomId = null } = {}) => main || windowApproval(item, roomId) === item;
/** 화면을 새로 읽은 창에 줄 기다리는 요청들. draft: 그 요청에 쓰던 답(메모리에만 있어요). 답할 수 있는 창에만 실어요 */
export const windowRequests = (waiting, { main = false, roomId = null } = {}) => [...waiting].map(({ item, draft }) => {
  const shown = main ? item : windowApproval(item, roomId);
  return shown && draft && windowMayAnswer(item, { main, roomId }) ? { ...item, draft } : shown;
}).filter(Boolean);
/**
 * 끝난 질문에 쓰던 글을 입력칸에 돌려놓을 창 하나(순수 함수). contents: 그 요청에 답할 수 있던 창들(주 창 먼저).
 * 이 Mac 의 어느 창에서든 답했으면(here) 없어요. 다른 기기가 답했으면, 창마다 같은 글을 들고 있어(approval:draft) 마지막에 쓴 창만, 그 창이 닫혔으면 맨 앞 창이 맡아요.
 */
export const draftKeeper = (contents, { here = false, writer = null } = {}) => (here ? null : contents.includes(writer) ? writer : contents[0] || null);
