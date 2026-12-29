// 앱 화면 안의 확인 모달을 메인 프로세스가 띄우고 답을 받는 통로(순수 로직. 시험: test/confirmGate.test.mjs).
// 질문은 메인 프로세스가 정하고, 화면은 보여 주기만 합니다. 답은 주 창의 우리 화면에서 온 것만, 번호가 맞을 때 한 번만 받습니다.
import { randomUUID } from 'node:crypto';

export class ConfirmGate {
  constructor({ newId = randomUUID } = {}) {
    this.newId = newId;
    this.contents = null; // 주 창의 화면
    this.ready = false; // 확인 모달이 마운트돼 질문을 받을 수 있음
    this.pending = new Map(); // id → { resolve, dismissable, checkbox, signal, onAbort }
  }

  bind(contents) {
    this.reset();
    this.contents = contents;
    this.ready = false;
  }

  markReady(contents) {
    if (!contents || contents !== this.contents || contents.isDestroyed()) return false;
    this.ready = true;
    return true;
  }

  /** 화면이 다시 읽히거나 닫힘: 기다리던 질문은 닫힌 것으로 끝냅니다. */
  suspend(contents) {
    if (contents !== this.contents) return;
    this.ready = false;
    this.reset();
  }

  detach(contents) {
    if (contents !== this.contents) return;
    this.suspend(contents);
    this.contents = null;
  }

  get available() {
    return !!(this.ready && this.contents && !this.contents.isDestroyed());
  }

  /** 질문 하나를 화면에 보내고 답을 기다립니다. 결과: { ok, checked, dismissed } */
  ask({ message, checkbox = '', dismissable = false, force = false, signal, approve = '', reject = '', later = false, danger = false, keys = false, person = null } = {}) {
    if (!this.available) return Promise.resolve({ ok: false, checked: false, dismissed: true });
    const id = this.newId();
    return new Promise((resolve) => {
      // approve: 동작 단추 이름(예: 작업 공간 닫기), danger: 빨간 단추, reject: 왼쪽 단추 이름(없으면 [취소]), later: 다른 창이 닫힌 뒤에 띄움. 화면은 이 값만 보여 주고 답은 그대로 approve/reject 예요.
      const payload = { id, message: String(message || ''), ...(checkbox ? { checkbox: String(checkbox) } : {}), dismissable: !!dismissable, ...(force ? { force: true } : {}), ...(approve ? { approve: String(approve).slice(0, 40) } : {}), ...(reject ? { reject: String(reject).slice(0, 40) } : {}), ...(later ? { later: true } : {}), ...(danger ? { danger: true } : {}), ...(keys ? { keys: true } : {}), ...(person ? { person } : {}) };
      const entry = { resolve, dismissable, checkbox: !!checkbox, payload, signal, onAbort: null };
      this.pending.set(id, entry);
      if (signal) {
        entry.onAbort = () => this.cancel(id);
        if (signal.aborted) return this.cancel(id);
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.contents.send('ui:confirm', payload);
    });
  }

  /** 이미 대기 중인 질문을 사용자가 목록에서 직접 연 것으로 승격합니다. */
  promote(signal) {
    if (!signal || !this.available) return false;
    const entry = [...this.pending.values()].find((request) => request.signal === signal);
    if (!entry) return false;
    this.contents.send('ui:confirm', { ...entry.payload, force: true });
    return true;
  }

  /** 떠 있는 질문의 고를 것(person)이 줄었어요(메시지 보기 요청, viewAsks.mjs). 같은 번호로 다시 보내면 화면이 그 줄만 바꿔요. */
  update(signal, person) {
    if (!signal || !this.available) return false;
    const entry = [...this.pending.values()].find((request) => request.signal === signal);
    if (!entry?.payload.person) return false;
    entry.payload = { ...entry.payload, person };
    this.contents.send('ui:confirm', entry.payload);
    return true;
  }

  /** 화면에 떠 있는 질문을 거둡니다(답하지 않은 것으로 끝남). */
  cancel(id) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    this.finish(id, { ok: false, checked: false, dismissed: true });
    if (this.contents && !this.contents.isDestroyed()) this.contents.send('ui:confirmCancel', { id });
    return true;
  }

  /** 화면의 답. 주 창의 우리 화면이 보낸 것이고 번호가 맞는 질문 하나에만 한 번 받습니다. 모르는 번호·이미 답한 번호는 무시합니다. */
  answer(sender, payload) {
    if (!sender || sender !== this.contents) return false;
    const id = typeof payload?.id === 'string' ? payload.id : '';
    const entry = this.pending.get(id);
    if (!entry) return false;
    const dismissed = entry.dismissable && payload.dismissed === true;
    if (entry.payload.person) {
      // 고른 곳은 물었던 곳 안에서만 받아요. 하나도 없는 승인은 답하지 않은 것(닫기)으로 봐요.
      const picked = !dismissed && payload.ok === true && Array.isArray(payload.picked) ? entry.payload.person.places.map((p) => p.id).filter((x) => payload.picked.includes(x)) : [];
      const none = payload.ok === true && !picked.length;
      this.finish(id, { ok: picked.length > 0, checked: false, dismissed: dismissed || none, picked });
      return true;
    }
    this.finish(id, { ok: !dismissed && payload.ok === true, checked: !dismissed && entry.checkbox && payload.checked === true, dismissed });
    return true;
  }

  finish(id, result) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
    entry.resolve(result);
  }

  // gone: 사람이 닫은 것이 아니라 화면이 사라져서 끝남(물은 쪽이 화면이 다시 준비됐을 때 다시 물을 수 있게 구분)
  reset() {
    for (const id of [...this.pending.keys()]) this.finish(id, { ok: false, checked: false, dismissed: true, gone: true });
  }
}
