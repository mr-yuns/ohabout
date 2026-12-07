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

// 별도 창은 해당 채널·개인 세션의 대기 여부와 이동 경로만 받습니다. 요청 본문과 응답 권한은 주 창에 둡니다.
export function approvalHint(item, roomId) {
  if (!roomId || (item.roomId !== roomId && !isSolo(item.roomId))) return null;
  return { id: item.id, roomId: item.roomId, choice: !!item.choice, form: !!item.form, primaryOnly: true };
}
