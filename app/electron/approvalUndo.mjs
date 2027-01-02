// [항상 승인]의 [되돌리기] 목록: 되돌릴 수 있는 승인마다 번호(token)를 하나씩 주고, 대화의 승인 줄과 알림이 그 번호로 되돌려요.
// - 되돌리는 일은 엔진이 준 함수(ai/ruleUndo.mjs, 앱이 기억한 "같은 요청")가 해요. 앱을 끄면 그 함수도 사라져 단추도 보이지 않아요.
// - 이미 되돌린 번호는 이 Mac 에 남겨, 앱을 다시 켜도 지난 대화 줄이 "이제 묻지 않아요"라고 하지 않게 해요.
import { randomUUID } from 'node:crypto';

const KEEP = 300;

export class ApprovalUndo {
  constructor({ load = () => [], save = () => {}, changed = () => {}, token = randomUUID } = {}) {
    Object.assign(this, { save, changed, token });
    this.live = new Map(); // token → { approvalId, run, scope }
    const saved = load();
    this.undone = Array.isArray(saved) ? saved.filter((x) => typeof x === 'string').slice(-KEEP) : [];
  }

  /** 되돌릴 수 있는 승인 하나를 적어요(scope: 그 승인이 난 홈 대화 이름·방 번호, 폰이 보이는 것만 고를 때 씀). → 번호 */
  add(approvalId, run, scope = null) {
    const token = this.token();
    this.live.set(token, { approvalId, run, scope });
    while (this.live.size > KEEP) this.live.delete(this.live.keys().next().value);
    this.changed();
    return token;
  }

  /** 화면에 줄 목록: 지금 되돌릴 수 있는 것과 이미 되돌린 것 */
  view() {
    return { live: [...this.live].map(([token, x]) => ({ token, approvalId: x.approvalId, scope: x.scope })), undone: [...this.undone] };
  }

  /** 되돌려요. 못 하면 까닭을 던지고 단추를 남겨요. 이미 되돌렸거나 모르는 번호면 false */
  async undo(token) {
    const item = this.live.get(token);
    if (!item) return false;
    await item.run();
    this.live.delete(token);
    this.undone = [...this.undone, token].slice(-KEEP);
    this.save(this.undone);
    this.changed();
    return true;
  }

  /** 로그아웃·계정 바꾸기: 되돌릴 길을 비워요(이미 되돌린 기록은 둠) */
  clear() {
    if (!this.live.size) return;
    this.live.clear();
    this.changed();
  }
}
