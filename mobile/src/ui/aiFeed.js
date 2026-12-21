// 내 AI 화면의 상태를 React 밖에서 들고 있는 두 가지(시험에서 가짜 remote 로 바로 돌림).
//   ScopeFeed     한 범위(홈 대화·채널의 내 AI)의 기록·진행·도구 활동. watch 로 보기 시작하고, stream 이벤트를 StreamView 에 이어 붙이다가
//                 놓친 조각이 있으면('stale') 다시 watch. 앱이 앞에 오거나(room 'foreground') 보낼 Mac이 새로 켜지면 다시 구독하고,
//                 오래 열어 두면 Mac이 잊기(30분) 전에 다시 지켜봅니다.
//   ApprovalQueue Mac AI의 승인 대기 목록. approval 이벤트로 더하고 approval_closed 로 빼고, Mac이 다시 켜지거나 앱이 앞에 오면 목록을 다시 받음.
import { StreamView } from '../bridge/remote.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { REWATCH_MS, mergeEntries, sameScope, scopeApi, settleMine, toolNote, toolNoteBad } from './aiState.js';

const message = (e) => (e && typeof e.message === 'string' && e.message) || tNow('mobile.message.tryLater');
const rid = () => Math.random().toString(36).slice(2, 10);

class Store {
  #subs = new Set();
  subscribe(fn) { this.#subs.add(fn); return () => this.#subs.delete(fn); }
  set(patch) { this.state = { ...this.state, ...patch }; for (const fn of this.#subs) fn(this.state); }
}

export class ScopeFeed extends Store {
  /**
   * @param {{ remote: object, room?: object, scope: object, rewatchMs?: number, timers?: { set: Function, clear: Function } }} o
   */
  constructor({ remote, room = null, scope, rewatchMs = REWATCH_MS, timers = { set: (fn, ms) => setInterval(fn, ms), clear: (t) => clearInterval(t) } }) {
    super();
    this.remote = remote;
    this.room = room;
    this.scope = scope;
    this.api = scopeApi(remote, scope);
    this.rewatchMs = rewatchMs;
    this.timers = timers;
    this.view = new StreamView();
    this.loaded = false;
    this.running = false;
    this.lastMac = null;
    this.answered = null; // 진행이 끝나기 전에 온 답 줄의 id
    // 입력칸 첨부의 보관(실패 줄과 같은 수명, 입력칸만 다시 그려져도 남게): links 는 실패 줄의 표(tag) → 이어 둔 내용, memo 는 Mac 이 받아 둔 첨부 번호(aiState uploadMemo)
    this.attach = { links: new Map(), memo: null };
    // extra: 범위 상태(Mac 의 작업판 tasks·한도 기다림 wait, 설계 agent-visibility) · skew: 폰 시계 − Mac 시계(경과를 셀 때 뺌) · heardAt: 마지막 진행 소식
    this.state = { entries: [], cursor: null, loading: true, problem: '', live: { on: false, parts: [], since: 0, dropped: 0 }, activity: null, queued: 0, queueSteer: false, queueNext: '', queueAi: '', notice: '', extra: { tasks: [], wait: null }, skew: 0, heardAt: 0 };
    for (const k of ['load', 'rewatch', 'loadOlder', 'send', 'stopRun', 'drop', 'dropTag', 'stopTask', 'limitAction', 'steerQueued']) this[k] = this[k].bind(this);
    this.on = {
      stream: (e) => {
        if (!this.#mine(e)) return;
        const items = e.items || [];
        if (items.some((i) => i.begin)) this.answered = null;
        const r = this.view.apply(items);
        this.state.heardAt = Date.now();
        // 진행이 끝나기 전에 답 줄이 먼저 왔으면, 끝날 때 진행 칸을 그 답에 접어 넣습니다.
        if (!this.view.live && this.answered) this.#fold(this.answered);
        else this.#sync();
        if (r === 'stale') this.rewatch();
      },
      entry: (e) => {
        if (!this.#mine(e) || !e.entry) return;
        let entry = e.entry;
        // 걸린 시간을 못 받은 답·멈춘 줄(옛 Mac 이나 멈춤)은 지금 진행의 시계로 채워, 다시 불러와도 접은 줄의 시간이 달라지지 않게 합니다.
        if ((entry.type === 'ai' || entry.type === 'error') && !(Number(entry.took) > 0) && this.view.since && (this.view.live || this.view.parts.length)) entry = { ...entry, took: Math.max(1000, Date.now() - this.view.since) };
        this.set({ entries: settleMine(this.state.entries, entry), notice: '' });
        if (entry.type !== 'ai' && entry.type !== 'error') return;
        // 끝난 진행의 답이 기록에 생기면 진행 칸을 비우고, 쓴 도구 수·알림을 그 답에 짧게 남깁니다. 진행 중이면 끝날 때 합니다.
        if (this.view.live) this.answered = entry.id;
        else if (this.view.parts.length) this.#fold(entry.id);
      },
      activity: (e) => { if (this.#mine(e)) this.set({ activity: e.activity || null, heardAt: Date.now() }); },
      extra: (e) => { if (this.#mine(e)) this.set(extraOf(e.extra)); },
      // 대기 요청 수(새 Mac): 옛 Mac 은 이 이벤트가 없어 watch 때의 수만 써요
      queue: (e) => { if (this.#mine(e)) this.set(queueOf(e)); },
      error: (e) => { if (this.#mine(e)) this.set({ notice: String(e.message || tNow('mobile.aiState.runFailed')) }); },
      macs: () => {
        const now = this.remote.mac?.sid || null;
        if (now && now !== this.lastMac) this.load();
        this.lastMac = now;
      },
      foreground: () => { if (this.remote.mac) this.load(); },
    };
  }

  #mine(e) { return sameScope(e?.scope, this.scope); }
  // 진행 칸을 답 줄 하나에 접어 넣음: 쓴 도구 수(note)와 알림 글(notices)만 남기고 진행 칸을 비웁니다.
  #fold(id) {
    const parts = this.view.parts;
    const note = toolNote(parts);
    const notices = parts.filter((p) => p.kind === 'notice' && p.text).map((p) => ({ tone: p.tone || '', text: p.text }));
    const questions = parts.filter((p) => p.kind === 'question' && p.state !== 'asking');
    this.view.parts = [];
    this.answered = null;
    // Mac 이 다 끝난 조각으로 만들어 보낸 요약(entry.note)이 있으면 그것을 씁니다(받은 진행 조각은 마지막 묶음이 빠질 수 있음).
    const entries = this.state.entries.map((x) => (x.id === id ? { ...x, ...(note && !x.note ? { note, ...(toolNoteBad(parts) ? { noteBad: true } : {}) } : {}), ...(notices.length ? { notices } : {}), ...(questions.length && !x.questions ? { questions } : {}) } : x));
    this.set({ entries, live: this.#live([]) });
  }
  // 화면이 그리는 진행 모양: 켜짐·조각·시계의 시작(since)·앞을 뺀 단계 수(dropped)와 그 번호(droppedIds)·그 차례(streamId). 뒤의 둘은 끼워 넣은 내 말을 그 자리에 그릴 때 씀
  #live(parts = this.view.parts.slice()) { return { on: this.view.live, parts, since: this.view.since, dropped: this.view.dropped, droppedIds: this.view.droppedIds || null, streamId: this.view.streamId || null }; }
  #sync() { this.set({ live: this.#live() }); }
  // watch 결과로 진행 칸을 새로 채웁니다. withRecent: 이번 실행에서 주고받은 줄도 바로 합침(처음 불러올 때는 지난 쪽 다음에 합침).
  #snap(snap, withRecent = true) {
    this.view.reset(snap);
    const patch = { live: this.#live(), activity: snap?.activity || null, ...queueOf(snap), heardAt: Date.now(), ...extraOf(snap?.extra) };
    if (withRecent && snap?.recent?.length) patch.entries = mergeEntries(this.state.entries, snap.recent);
    this.set(patch);
  }

  /** 화면이 열림: 이벤트를 듣고 처음 불러옵니다. */
  start() {
    if (this.running) return;
    this.running = true;
    for (const ev of ['stream', 'entry', 'activity', 'error', 'macs', 'extra', 'queue']) this.remote.on(ev, this.on[ev]);
    this.room?.on?.('foreground', this.on.foreground);
    this.timer = this.timers.set(this.rewatch, this.rewatchMs);
    this.lastMac = this.remote.mac?.sid || null;
    this.load();
  }

  /** 화면이 닫힘: 듣기를 멈추고 Mac에 그만 본다고 알립니다. */
  stop() {
    if (!this.running) return;
    this.running = false;
    for (const ev of ['stream', 'entry', 'activity', 'error', 'macs', 'extra', 'queue']) this.remote.off(ev, this.on[ev]);
    this.room?.off?.('foreground', this.on.foreground);
    this.timers.clear(this.timer);
    if (this.remote.mac) this.api.unwatch().catch(() => {});
  }

  /** 처음·다시 구독: 지켜보기 시작 → 지난 기록 한 쪽(위) + 이번 실행에서 주고받은 줄(아래). 이미 불러온 지난 쪽은 그대로 둡니다. */
  async load() {
    if (!this.remote.mac) { this.set({ loading: false }); return; }
    this.set({ problem: '' });
    try {
      const snap = await this.api.watch();
      if (!this.running) return;
      this.#snap(snap, false);
      const page = await this.api.history(null);
      if (!this.running) return;
      const patch = { entries: mergeEntries(mergeEntries(this.state.entries, page?.entries || []), snap?.recent || []) };
      if (!this.loaded) patch.cursor = page?.cursor ?? null;
      this.loaded = true;
      this.set(patch);
    } catch (e) {
      if (this.running) this.set({ problem: message(e) });
    } finally {
      if (this.running) this.set({ loading: false });
    }
  }

  /** 다시 지켜보기(놓친 조각이 있을 때·오래 열어 둘 때): 지금 진행 전체를 새로 받습니다. */
  async rewatch() {
    if (!this.remote.mac || !this.running) return;
    try { const snap = await this.api.watch(); if (this.running) this.#snap(snap); } catch { /* 다음 이벤트·앞으로 올 때 다시 */ }
  }

  async loadOlder() {
    if (!this.state.cursor) return false;
    const page = await this.api.history(this.state.cursor);
    this.set({ entries: mergeEntries(this.state.entries, page?.entries || [], { before: true }), cursor: page?.cursor ?? null });
    return true;
  }

  /**
   * 보내기: 내 말을 먼저 '보내는 중'으로 그리고, Mac이 기록에 남긴 내 말이 오면 그 줄로 바꿉니다.
   * att: 옛 그림 한 장 { name, bytes }, 또는 { image } · { files, onProgress, onUploaded, batch }(새 Mac 의 여러 파일, remote.solo.send·room.ask 와 같은 모양)
   */
  async send(text, att = null, tag = '') {
    const o = att?.bytes ? { image: att } : att || {};
    const shown = [...(o.image ? [{ name: o.image.name, image: true }] : []), ...(o.files || []).map((f) => ({ name: f.name, image: !!f.image }))];
    // tag: 입력칸이 이 보내기에 붙인 표(실패 줄의 [다시 보내기]가 그 내용을 입력칸에서 그대로 다시 보내게, dropTag)
    const local = { id: `local-${Date.now()}-${rid()}`, type: 'me', text, local: true, at: new Date().toISOString(), ...(shown.length ? { files: shown } : {}), ...(tag ? { tag } : {}) };
    this.set({ entries: [...this.state.entries, local], notice: '' });
    const mark = (patch) => this.set({ entries: this.state.entries.map((x) => (x.id === local.id ? { ...x, ...patch } : x)) });
    try {
      const r = await this.api.send(text, o);
      // Mac 은 이 범위로 보낸 것이 성공하면(첨부 없는 보내기도) 이 폰이 받아 두고 보내지 않은 파일을 모두 지워요(remoteAi room.ask·solo.send):
      // 폰도 받은 번호를 잊어, 실패 줄을 다시 보낼 때 지워진 번호로 거절되지 않고 파일을 다시 올리게 해요
      this.attach.memo = null;
      mark({ sent: true });
      return r; // { steered: true }(지금 하는 일에 끼워 넣음) · { queued: true }
    } catch (e) {
      mark({ failed: message(e) });
      throw e;
    }
  }

  /**
   * 첫 대기 요청을 지금 하는 일에 끼워 넣기(info.steer 인 Mac): 본 첫 요청 번호(queueNext)를 실어 보내요.
   * → { steered: 넣었는지, changed: 그사이 첫 요청이 바뀌어 넣지 않았는지(새 대기 줄이 곧 와요) }
   */
  async steerQueued() {
    const r = await this.api.steerQueued(this.state.queueNext || '');
    return { steered: r?.steered === true, changed: r?.changed === true };
  }

  stopRun() { return this.api.stop(); }
  /** 백그라운드 작업 하나 멈추기(옛 Mac 이면 bad_op: 화면이 단추를 숨김) */
  async stopTask(id) {
    try { return await this.api.stopTask(id); } catch (e) { if (e?.code === 'bad_op') this.set({ noTaskStop: true }); throw e; }
  }
  /** 한도 기다림 카드의 단추: cancel·now·accept·drop */
  async limitAction(action) {
    try { return await this.api.limitAction(action); } catch (e) { if (e?.code === 'bad_op') this.set({ noLimitAction: true }); throw e; }
  }
  drop(id) {
    const tag = this.state.entries.find((x) => x.id === id)?.tag;
    if (tag) this.attach.links.delete(tag);
    this.set({ entries: this.state.entries.filter((x) => x.id !== id) });
  }
  /** 입력칸이 붙인 표(tag)의 실패 줄 지우기: 같은 내용을 입력칸으로 다시 보낼 때(실패 줄로 또 가지 않게) */
  dropTag(tag) {
    if (!tag) return;
    this.attach.links.delete(tag);
    this.set({ entries: this.state.entries.filter((x) => x.tag !== tag || !x.failed) });
  }
}

/**
 * Mac 이 보낸 범위 상태(slimExtra) → 화면 상태 조각. 없으면(옛 Mac·빈 상태) 작업판·카드를 비웁니다.
 * skew: 받은 때 폰 시계 − 보낸 때 Mac 시계(at). 작업판의 시각은 Mac 시계라 경과를 셀 때 폰 시계에서 이만큼 뺍니다.
 */
export function extraOf(extra) {
  const x = extra && typeof extra === 'object' ? extra : {};
  // steer: 지금 끼워 넣을 수 있는지('now'·'plan', 새 Mac). 없으면 일하는 중 보낸 말은 끝난 뒤 보내요. steerAi: 지금 통로의 플랫폼(대기 요청의 queueAi 와 견줌)
  const steerAi = typeof x.steerAi === 'string' && x.steerAi ? { steerAi: x.steerAi.slice(0, 40) } : {};
  return { extra: { tasks: Array.isArray(x.tasks) ? x.tasks : [], wait: x.wait && typeof x.wait === 'object' && typeof x.wait.state === 'string' ? x.wait : null, ...(x.steer === 'now' || x.steer === 'plan' ? { steer: x.steer, ...steerAi } : {}) }, skew: Number(x.at) > 0 ? Date.now() - Number(x.at) : 0 };
}
/** 대기 요청 수와 첫 요청을 지금 끼워 넣을 수 있는지(watch 결과·queue 이벤트, Mac remoteAi queueView) */
// queueNext: 끼워 넣을 수 있는 첫 요청의 번호(새 Mac). queue.steer 에 실어 보내요. queueAi: 그 요청을 받을 플랫폼(옛 Mac 은 없어 '' → 견주지 않음)
export const queueOf = (v) => ({ queued: Number(v?.queued) || 0, queueSteer: v?.queueSteer === true, queueNext: typeof v?.queueNext === 'string' ? v.queueNext.slice(0, 64) : '', queueAi: typeof v?.queueAi === 'string' ? v.queueAi.slice(0, 40) : '' });

const byId = (a, b) => a.id - b.id;
// timeout 은 옛 Mac(승인 카드가 10분 뒤 끝나던 판)이 보낸 까닭에만 와요. 지금 Mac 은 기한이 없어 abort·answered 만 보내요.
const CLOSED = { timeout: 'mobile.aiState.closedTimeout', abort: 'mobile.aiState.closedAbort', answered: 'mobile.aiState.closedAnswered' };

export class ApprovalQueue extends Store {
  /** @param {{ remote: object, room?: object, toast?: (text: string, tone?: string) => void, onNew?: Function }} o */
  constructor({ remote, room = null, toast = () => {}, onNew = () => {} }) {
    super();
    this.remote = remote;
    this.room = room;
    this.toast = toast;
    this.onNew = onNew;
    this.mine = new Set(); // 이 폰에서 답한 요청(닫힘 알림을 띄우지 않음)
    this.running = false;
    this.lastMac = null;
    this.macGeneration = 0;
    this.refreshing = null;
    this.state = { list: [], openId: null };
    for (const k of ['refresh', 'respond', 'open', 'close']) this[k] = this[k].bind(this);
    this.on = {
      approval: (d) => {
        const a = d?.approval;
        if (!a || !Number.isSafeInteger(a.id) || a.svcBot) return; // 서비스 봇 확인은 폰에 보이지 않아요(결정 D2, Mac 에서 답함)
        this.refreshing?.set(a.id, a);
        this.set({ list: [...this.state.list.filter((x) => x.id !== a.id), a].sort(byId), openId: this.state.openId ?? a.id });
        this.onNew(a);
      },
      approval_closed: ({ id, reason } = {}) => {
        this.refreshing?.set(id, null);
        this.set({ list: this.state.list.filter((x) => x.id !== id), openId: this.state.openId === id ? null : this.state.openId });
        if (this.mine.delete(id)) return;
        if (CLOSED[reason]) this.toast(tNow(CLOSED[reason]), 'info');
      },
      macs: () => {
        const now = this.remote.mac?.sid || null;
        if (now === this.lastMac) return;
        this.lastMac = now;
        this.clearMac();
        if (now) this.refresh();
      },
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    for (const ev of ['approval', 'approval_closed', 'macs']) this.remote.on(ev, this.on[ev]);
    this.room?.on?.('foreground', this.refresh);
    this.lastMac = this.remote.mac?.sid || null;
    this.refresh();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    for (const ev of ['approval', 'approval_closed', 'macs']) this.remote.off(ev, this.on[ev]);
    this.room?.off?.('foreground', this.refresh);
    this.clearMac();
  }

  clearMac() {
    this.macGeneration++;
    this.refreshing = null;
    this.mine.clear();
    this.set({ list: [], openId: null });
  }

  /** strict(당겨서 새로고침): 읽지 못하면 던져요(보이던 목록은 그대로). 평소(앱이 앞에 옴·Mac 이 켜짐)에는 조용히 다음을 기다려요. */
  async refresh(strict = false) {
    if (!this.remote.mac || !this.running) {
      if (strict === true) throw Object.assign(new Error('offline'), { code: 'offline' });
      return;
    }
    // 목록을 요청한 뒤 수신한 이벤트도 적용합니다. 더 새 목록 요청이나 Mac 전환은 이 결과를 무효화합니다.
    const changes = new Map();
    this.refreshing = changes;
    try {
      const items = ((await this.remote.approvals.list()) || []).filter((item) => !item?.svcBot);
      if (this.refreshing !== changes) return;
      const pending = new Map(items.map(item => [item.id, item]));
      for (const [id, item] of changes) {
        if (item) pending.set(id, item);
        else pending.delete(id);
      }
      const list = [...pending.values()].sort(byId);
      this.set({ list, openId: list.some((x) => x.id === this.state.openId) ? this.state.openId : null });
      return list;
    } catch (e) { if (strict === true) throw e; /* Mac이 답하지 않으면 다음에 */ }
    finally { if (this.refreshing === changes) this.refreshing = null; }
  }

  open(id, { fallback = true } = {}) {
    const { list } = this.state;
    if (list.some((x) => x.id === id)) this.set({ openId: id });
    else if (fallback) this.set({ openId: list[0]?.id ?? null });
  }

  close() { this.set({ openId: null }); }

  /** 답하기. 이미 다른 곳에서 답했으면(answered) 알리고 목록에서 뺍니다. 그 밖의 실패는 던집니다(시트가 보여 줌). 다음 요청이 있으면 이어서 엽니다. */
  async respond(a, answer) {
    const sid = this.lastMac;
    const generation = this.macGeneration;
    if (!sid || !this.state.list.includes(a)) {
      throw Object.assign(new Error(tNow('mobile.aiState.macChanged')), { code: 'mac_changed' });
    }
    this.mine.add(a.id);
    let accepted = true;
    try {
      await this.remote.approvals.respond(a.id, answer, sid, a);
    } catch (e) {
      if (generation !== this.macGeneration) return false;
      if (e?.code !== 'answered') { this.mine.delete(a.id); throw e; }
      accepted = false;
      this.toast(tNow('mobile.aiState.handled'), 'info');
    }
    if (generation !== this.macGeneration) return false;
    this.refreshing?.set(a.id, null);
    const list = this.state.list.filter((x) => x.id !== a.id);
    this.set({ list, openId: list[0]?.id ?? null });
    return accepted;
  }
}
