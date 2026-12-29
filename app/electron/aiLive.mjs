// 방마다 "지금 쓰는 중"인 내 AI 의 진행(조각 목록)과 줄 서 있는 요청을 메모리에 들고 있습니다.
// - 화면이 그 방을 보고 있지 않아도 버리지 않고, 방을 열거나 내 AI 창을 열면 snapshot() 으로 지금까지의 진행을 그대로 받아 갑니다.
// - 바뀐 조각은 약 50ms 묶어 바뀐 것만 보냅니다. 글·생각 조각은 늘어난 뒷부분만 보냅니다(from·add). 앞부분이 바뀌었으면 조각을 통째로.
//   묶는 시계는 모든 범위가 하나를 같이 써요: 여러 세션이 함께 흘러도 같은 순간에 보내 화면이 한 장면에 그려요
//   (범위마다 따로 재면 세션 4개가 초당 80번 따로 그려져 칠하기·합성이 4배였어요, PERF-w7). 어느 범위도 50ms 넘게 기다리지 않아요.
// - 작업이 끝나면 진행은 기록(privateLog)으로 넘어가고 여기서는 지웁니다. 디스크에는 쓰지 않고, 로그아웃하면 비웁니다.
// Electron 을 쓰지 않습니다(시험: test/aiLive.test.mjs).
const TEXTY = new Set(['text', 'thinking']);

export class AiLive {
  /**
   * emit(roomId, payload): 화면에 보낼 것. payload 는
   *   { streamId, seq, begin, kind, auto?, startedAt }          시작(auto: 요청 없이 스스로 이어 답하는 차례)
   *   { streamId, seq, changes: [{ id, part } | { id, part, from, add }] }  바뀐 조각(새 조각은 순서대로 끝에 붙임)
   *   { streamId, seq, end: true }                               끝
   *   { queue: [...] }                                           줄 서 있는 요청이 바뀜
   *   { extra: { tasks?, suggestion?, goal? } }                   진행과 따로 사는 범위의 상태가 바뀜(바뀐 칸만)
   *     tasks: 열어 둔 세션의 백그라운드 작업(#4) · suggestion: 다음 요청 제안(#18) · goal: Codex 목표(#11)
   */
  constructor({ emit, delay = 50, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) }, now = Date.now } = {}) {
    this.emitFn = emit || (() => {});
    this.delay = delay;
    this.timers = timers;
    this.now = now;
    this.rooms = new Map(); // roomId → { streamId, kind, startedAt, parts, at, seq, dirty, sent }
    this.timer = null; // 모든 범위가 같이 쓰는 묶음 시계
    this.queues = new Map(); // roomId → [{ id, kind, label, text, files, batch, held }]
    this.extras = new Map(); // roomId → { tasks, suggestion, goal } 진행이 끝나도 남는 범위의 상태(메모리만)
  }

  /** 진행과 따로 사는 범위의 상태를 바꿉니다(바뀐 칸만 보냄). 값이 빈 칸은 지웁니다. */
  setExtra(roomId, patch = {}) {
    const cur = { ...(this.extras.get(roomId) || {}) };
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
      if (empty ? !(k in cur) : JSON.stringify(cur[k]) === JSON.stringify(v)) continue;
      if (empty) delete cur[k]; else cur[k] = v;
      changed = true;
    }
    if (!changed) return;
    if (Object.keys(cur).length) this.extras.set(roomId, cur); else this.extras.delete(roomId);
    this.emitFn(roomId, { extra: this.extra(roomId) });
  }

  extra(roomId) {
    return { ...(this.extras.get(roomId) || {}) };
  }

  begin(roomId, streamId, { kind = 'chat', auto = false } = {}) {
    this.end(roomId);
    const st = { streamId, kind, ...(auto ? { auto: true } : {}), startedAt: this.now(), parts: [], at: new Map(), seq: 1, dirty: new Set(), sent: new Map() };
    this.rooms.set(roomId, st);
    this.emitFn(roomId, { streamId, seq: st.seq, begin: true, kind, ...(auto ? { auto: true } : {}), startedAt: st.startedAt });
  }

  /** 조각 하나가 생기거나 바뀜(새 객체). 그 방의 지금 진행이 아니면 버립니다. */
  change(roomId, streamId, part) {
    const st = this.rooms.get(roomId);
    if (!st || st.streamId !== streamId || !part?.id) return;
    const i = st.at.get(part.id);
    if (i === undefined) {
      st.at.set(part.id, st.parts.length);
      st.parts.push(part);
    } else st.parts[i] = part;
    st.dirty.add(part.id);
    if (!this.timer) this.timer = this.timers.set(() => this.flushAll(), this.delay);
  }

  /** 묶어 둔 것이 있는 범위를 모두 보냅니다(같이 쓰는 시계가 다 됨). */
  flushAll() {
    if (this.timer) this.timers.clear(this.timer);
    this.timer = null;
    // 한 방을 보내다 오류가 나도 나머지 방은 이번 차례에 보내요. 묶어 둔 것이 남으면 시계를 다시 걸고, 첫 오류는 그대로 알려요.
    let error = null;
    for (const roomId of [...this.rooms.keys()]) {
      try { this.flush(roomId); } catch (e) { error ??= e; }
    }
    if (!this.timer && [...this.rooms.values()].some((st) => st.dirty.size)) this.timer = this.timers.set(() => this.flushAll(), this.delay);
    if (error) throw error;
  }

  // 묶어 둔 것이 남은 범위가 없으면 시계를 멈춥니다.
  idle() {
    if (!this.timer || [...this.rooms.values()].some((st) => st.dirty.size)) return;
    this.timers.clear(this.timer);
    this.timer = null;
  }

  /** 지금 진행에서 id 가 같은 조각을 찾아 고칩니다(승인 대기 칸의 결과 등). */
  patch(roomId, streamId, id, patch) {
    const st = this.rooms.get(roomId);
    const i = st?.at.get(id);
    if (!st || st.streamId !== streamId || i === undefined) return;
    this.change(roomId, streamId, { ...st.parts[i], ...patch });
  }

  /** 지금 진행에서 조각 하나를 뺍니다(다른 카드로 이어 물은 승인 칸). 화면에는 진행이 끝나 기록으로 다시 그릴 때 빠져요. */
  remove(roomId, streamId, id) {
    const st = this.rooms.get(roomId);
    if (!st || st.streamId !== streamId || !st.at.has(id)) return;
    st.parts.splice(st.at.get(id), 1);
    st.at = new Map(st.parts.map((p, i) => [p.id, i]));
    st.dirty.delete(id);
    st.sent.delete(id);
  }

  flush(roomId) {
    const st = this.rooms.get(roomId);
    if (!st || !st.dirty.size) return;
    const changes = [];
    const dirty = st.dirty;
    st.dirty = new Set();
    for (const id of dirty) {
      const part = st.parts[st.at.get(id)];
      const sent = st.sent.get(id); // 그 조각으로 보낸 글 전체
      // 뒤에 이어 쓴 것이면 늘어난 뒷부분만(from·add). 앞부분이 바뀌었으면(Codex 앱 표시를 걷어 내 글을 고쳐 씀 등) 조각을 통째로 보냅니다.
      // 통째 조각은 Mac(aiParts.js applyLive)·폰(remote.js)이 예전부터 그 조각을 바꿔 끼우는 모양이라 옛 기기에서도 깨지지 않아요.
      if (TEXTY.has(part.kind) && sent !== undefined && part.text.length >= sent.length && part.text.startsWith(sent)) {
        const { text, ...rest } = part;
        changes.push({ id, part: rest, from: sent.length, add: text.slice(sent.length) });
      } else changes.push({ id, part });
      if (TEXTY.has(part.kind)) st.sent.set(id, part.text);
    }
    st.seq += 1;
    this.idle();
    this.emitFn(roomId, { streamId: st.streamId, seq: st.seq, changes });
  }

  /** 그 방의 진행을 끝냅니다(기록으로 넘어간 뒤). 묶어 두고 아직 보내지 않은 조각은 보내지 않습니다. */
  end(roomId) {
    const st = this.rooms.get(roomId);
    if (!st) return;
    this.rooms.delete(roomId);
    this.idle();
    this.emitFn(roomId, { streamId: st.streamId, seq: st.seq + 1, end: true });
  }

  /** 지금까지의 조각(기록에 남길 때·오류로 끝날 때) */
  parts(roomId) {
    return this.rooms.get(roomId)?.parts.slice() || [];
  }

  streamId(roomId) {
    return this.rooms.get(roomId)?.streamId || null;
  }

  /**
   * 지금 진행이 시작된 뒤 지난 시간을 기록 줄에 붙일 모양으로: { took: ms }(접은 줄의 "작업함 · 3분 12초"). 그 진행이 아니거나 모르면 {}.
   * streamId 를 주면 그 진행일 때만 셉니다(다른 진행이 시작된 뒤 늦게 남기는 줄에 엉뚱한 시간이 붙지 않게).
   */
  tookOf(roomId, streamId = null) {
    const st = this.rooms.get(roomId);
    if (!st || (streamId && st.streamId !== streamId) || !st.startedAt) return {};
    const took = Math.max(0, this.now() - st.startedAt);
    return took ? { took } : {};
  }

  /** 화면이 방을 열 때 받아 가는 지금 상태. 진행이 없으면 live 는 null 입니다. */
  snapshot(roomId) {
    const st = this.rooms.get(roomId);
    const queue = this.queue(roomId);
    const extra = this.extra(roomId);
    if (!st) return { live: null, queue, extra };
    // 이 상태를 받은 화면은 이 seq 보다 오래된 조각 묶음을 버립니다. 그래서 아직 보내지 않은 것도 다음 묶음에 다시 실립니다.
    return { live: { streamId: st.streamId, kind: st.kind, ...(st.auto ? { auto: true } : {}), startedAt: st.startedAt, seq: st.seq, parts: st.parts.slice() }, queue, extra };
  }

  setQueue(roomId, items) {
    if (items?.length) this.queues.set(roomId, items.map((x) => ({ ...x })));
    else this.queues.delete(roomId);
    this.emitFn(roomId, { queue: this.queue(roomId) });
  }

  queue(roomId) {
    return (this.queues.get(roomId) || []).map(({ id, kind, label, text, files, batch, held, quotes, steerAi, via }) => ({
      id, kind, label, text: text || '', files: files || [], ...(batch ? { batch } : {}), held: !!held, // batch: 붙인 파일을 화면이 여는 자리(기록 줄과 같음)
      // 실행부가 실제로 받을 수 있는지는 queueAction('steer')가 마지막으로 확인합니다.
      // 화면은 첨부·인용 요청을 즉시 이어 넣을 수 있는 요청으로 표시하지 않습니다.
      ...(steerAi ? { canSteer:true, steerAi } : {}), // steerAi: 이 요청을 받을 플랫폼(지금 통로의 플랫폼과 같아야 끼워 넣음)
      ...(quotes ? { quotes } : {}),
      ...(via === 'desk' ? { via } : {}), // 에이전트 탭에서 이어 간 작업 공간이 보낸 요청(PR 7)
    }));
  }

  /** 삭제된 방: 그 방의 진행과 줄 선 요청을 지웁니다(다른 방은 그대로). */
  drop(roomId) {
    this.end(roomId);
    if (this.queues.has(roomId)) this.setQueue(roomId, []);
    this.extras.delete(roomId);
  }

  /** 로그아웃·계정 바뀜: 모두 비웁니다. */
  clear() {
    for (const roomId of [...this.rooms.keys()]) this.end(roomId);
    for (const roomId of [...this.queues.keys()]) this.setQueue(roomId, []);
    for (const roomId of [...this.extras.keys()]) { this.extras.delete(roomId); this.emitFn(roomId, { extra: {} }); }
  }
}
