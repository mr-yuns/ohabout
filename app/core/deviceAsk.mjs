// 새 기기 로그인 요청을 쓰던 기기에서 묻는 순서(소유자 결정 61번). Mac 메인 프로세스와 폰이 같이 써요.
// 화면은 push 로 받은 상태를 그리기만 해요. 답은 떠 있는 창의 번호(id)와 지금 상태에 맞는 것만 받고, 처리하는 동안에는 다시 받지 않아요.
//   ask       이 로그인, 내가 한 건가요? → approve · reject · close
//   partial   옮길 수 없는 채널이 있음(said) → anyway · close
//   approved  승인했고 새 기기가 아직 마치지 않음 → reject(승인 취소) · close
//   password  최근에 거절한 적이 있어 서버가 비밀번호를 달라고 함(said) → reject(비밀번호와 함께) · close
//   declined  거절했거나(undo: 승인을 취소함) → close
// auto: 요청이 와서 저절로 연 물음(화면이 글쇠가 조용해질 때까지 보이지 않아요, lib/deviceAskWhen.js). 사람이 띠·알림·설정에서 열면 false.
// busy: 처리하는 중인 답('approve'·'reject'). warn: 방금 실패한 까닭. rest: 이때(ms)까지 화면이 승인 단추를 꺼 둬요(electron/devicePress.mjs).
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙).
const ALLOWED = { ask: ['approve', 'reject', 'close'], partial: ['anyway', 'close'], approved: ['reject', 'close'], password: ['reject', 'close'], declined: ['close'] };
const GONE = ['recovery_device_expired', 'replacement_request_stale'];

export class DeviceAsk {
  /**
   * @param {object} o
   * @param {() => Promise<{ requests: object[], approved: object[] }>} o.view 지금 요청(deviceApproval.mjs view)
   * @param {(requestId: string, o: { partial: boolean }) => Promise<any>} o.approve
   * @param {(requestId: string, password: string) => Promise<any>} o.reject
   * @param {(ask: object|null, end?: { done: 'approved'|'gone', said: string }) => void} o.push 화면에 그릴 것. null 이면 닫음(end: 닫으며 알릴 것)
   * @param {(error: Error) => string} [o.explain] 오류를 화면의 말로
   * @param {(requestId: string) => number} [o.restUntil] 그 요청의 승인을 쉬는 동안이 끝나는 때(ms, 없으면 0)
   */
  constructor({ view, approve, reject, push, explain = (e) => e.message, newId, now = Date.now, restUntil = () => 0 }) {
    Object.assign(this, { view, approve, reject, push, explain, newId, now, restUntil });
    this.ask = null;
    this.shownAt = 0; // 지금 묻는 것(ask·partial·approved)을 보인 때. 그보다 먼저 누른 것은 이 물음의 답이 아니에요(부르는 쪽이 견줘요)
  }

  #set(patch) { this.ask = { ...this.ask, ...patch }; this.push(this.ask); }
  #close(end) { this.ask = null; this.push(null, end); }

  /** 그 요청(번호를 주지 않으면 가장 앞의 것)을 묻는 창을 열어요. 물을 것이 없으면 false. auto 는 이미 묻고 있는 것을 바꾸지 않아요 */
  async show(requestId = '', { auto = false } = {}) {
    if (this.ask?.busy || (auto && this.ask)) return true;
    const { requests = [], approved = [] } = (await this.view()) || {};
    if (this.ask?.busy || (auto && this.ask)) return true;
    const all = [...requests.map((r) => ({ ...r, undo: false })), ...approved.map((r) => ({ ...r, undo: true }))];
    const r = requestId ? all.find((x) => x.requestId === requestId) : all[0];
    if (!r) return false;
    if (this.ask?.requestId === r.requestId && this.ask.undo === r.undo) { this.#set({ auto: false }); return true; }
    this.ask = { id: this.newId(), requestId: r.requestId, device: r.device || '', askedAt: r.askedAt || 0, carry: r.carry || 'all', state: r.undo ? 'approved' : 'ask', busy: '', said: '', warn: '', undo: r.undo, auto, rest: this.restUntil(r.requestId) };
    this.shownAt = this.now();
    this.push(this.ask);
    return true;
  }

  /** 화면의 답. 받지 않는 답이면 false */
  async answer(id, action, password = '') {
    const ask = this.ask;
    if (!ask || !id || ask.id !== id || ask.busy || !ALLOWED[ask.state].includes(action)) return false;
    if (action === 'close') { this.#close(); return true; }
    const yes = action !== 'reject';
    this.#set({ busy: yes ? 'approve' : 'reject', warn: '' });
    try {
      if (yes) await this.approve(ask.requestId, { partial: action === 'anyway' });
      else await this.reject(ask.requestId, password);
    } catch (e) {
      if (this.ask?.id !== id) return true;
      const said = this.explain(e);
      if (e?.code === 'recovery_carry_partial') { this.shownAt = this.now(); this.#set({ state: 'partial', busy: '', said }); }
      else if (e?.code === 'password_required') this.#set({ state: 'password', busy: '', said });
      else if (GONE.includes(e?.code)) this.#close({ done: 'gone', said });
      else this.#set({ busy: '', warn: said });
      return true;
    }
    if (this.ask?.id !== id) return true;
    if (yes) this.#close({ done: 'approved', said: '' });
    else this.#set({ state: 'declined', busy: '', said: '' });
    return true;
  }

  /** 서버의 소식: 다른 기기에서 답했거나 시간이 지났으면 묻던 창을 거둬요. list: 방금 읽은 목록(있으면 다시 읽지 않음) */
  async sync(list = null) {
    const id = this.ask?.id;
    if (!id) return;
    const { requests = [], approved = [] } = list || (await this.view()) || {};
    const ask = this.ask;
    if (ask?.id !== id || ask.busy || ask.state === 'declined') return;
    if (!(ask.undo ? approved : requests).some((r) => r.requestId === ask.requestId)) this.#close();
  }

  clear() { if (this.ask) this.#close(); }
}
