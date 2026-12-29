// 지난 글 채우기: 로그인한 뒤 뒤에서 천천히, 내가 참여한 방의 지난 글을 방 서버에서 받아 찾기 색인(searchIndex.mjs)에 넣습니다.
// 방 서버에는 화면이 쓰는 것과 같은 메시지 창 API 만 씁니다(GET /api/rooms/:id?before=…, 스레드는 GET /api/rooms/:id/threads/:id).
// 요청은 내용 계층(Content.request)을 거치므로, 받은 글은 거기서 풀려 색인에 들어갑니다. 여기서는 어디까지 받았는지만 챙깁니다.
// Electron 을 쓰지 않는 순수 모듈입니다.
import { threadPages } from './threadReplies.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
//
// 순서 (한 번에 요청 하나, 요청 사이에 gapMs 만큼 쉼)
//   1) 방 목록을 받아 내가 참여한 방(보관된 방 포함)을 색인에 알립니다. 빠진 방의 글은 색인이 지웁니다.
//   2) 따라잡기: 방마다(최근에 글이 온 방부터) 가장 새 쪽을 받고, 전에 받아 둔 곳(head)과 이어질 때까지 앞쪽으로 더 받습니다.
//      앱이 꺼져 있던 동안 온 글과, 가장 새 쪽에서 그사이 고치거나 지운 글이 여기서 맞춰집니다. 연결될 때마다 한 번 합니다.
//   3) 깊이 채우기: 방마다 한 쪽씩 돌아가며, 받아 둔 가장 오래된 곳(tail)보다 앞쪽을 처음 글까지 받습니다. 자리는 색인에 적혀 다음 실행에서 이어 갑니다.
//   받은 쪽의 글 가운데 댓글이 달린 것은, 전에 받아 둔 뒤로 새 댓글이 생겼을 때만 그 스레드를 받습니다.
// 다시 받기
//   · 열쇠를 기다리느라 못 푼 글이 있던 방(색인의 retry 표시)은 열쇠가 온 뒤(또는 앱을 새로 켰을 때) 처음부터 다시 받습니다.
//   · 처음 글까지 다 받은 방도 7일이 지나면 다시 훑습니다(앱이 꺼져 있던 동안 오래된 글이 고쳐지거나 지워지거나 댓글이 달린 것을 맞추려고).
//   · 아직 열쇠가 없는 방은 건너뛰고, 열쇠가 오면 받습니다.
const TOP = Number.MAX_SAFE_INTEGER; // "가장 새 쪽부터"
const STOP = Symbol('stop');
const gone = (e) => e?.status === 403 || e?.status === 404; // 그사이 방에서 빠졌거나 방이 없어짐
const roomFault = (e) => e?.status >= 400 && ![401, 408, 429, 502, 503, 504].includes(e.status); // 서버는 받지만 그 방만 답하지 못함(끊김·과부하·로그인 만료가 아님)
const STUCK = 2; // 같은 오류가 이만큼 이어지면 그 방은 이번에 받을 수 없는 것으로 봄

export class SearchFill {
  /**
   * @param {object} o
   * @param {import('./searchIndex.mjs').SearchIndex} o.index
   * @param {(method: string, path: string) => Promise<object>} o.request 내용 계층을 거쳐 방 서버에 요청하는 함수(받은 글은 풀려서 색인에 들어감)
   * @param {(roomId: number) => boolean} [o.roomReady] 그 방의 열쇠가 있는지
   * @param {number} [o.gapMs] 요청 사이에 쉬는 시간
   * @param {number} [o.retryMs] 실패한 뒤 다시 해 보기까지 기다리는 시간
   * @param {number} [o.rewalkMs] 다 받은 방을 다시 훑는 간격
   * @param {(roomIds: number[]) => void} [o.onRooms] 방 목록 두 개(보관 안 된 방·보관된 방)를 온전히 받았을 때 내가 참여한 방의 번호를 알려 줄 곳
   *   (빠진 방의 이 Mac 사본을 표시해 두었다가 지우는 데 씀. 목록을 제대로 받지 못했으면 부르지 않음)
   * @param {() => boolean} [o.batchReplies] 방 서버가 여러 스레드의 댓글을 한 번에 주는지(/api/health 의 repliesBatch).
   *   참이면 한 쪽의 스레드들을 GET /api/rooms/:id/replies 로 한 번에(500개씩) 받고, 거짓이면 스레드마다 받습니다.
   * @param {number} [o.batchGapMs] batchReplies 가 참일 때 요청 사이에 쉬는 시간(요청 하나가 스레드 여러 개를 받으므로 더 쉬어서, 1분에 서버가 하는 일을 스레드마다 받던 때와 비슷하게 둠). 없으면 gapMs
   * @param {number} [o.startJitterMs] (다시) 연결된 뒤 첫 요청 전에 0~이만큼 쉽니다(서버를 다시 켠 뒤 모든 Mac 이 같은 순간에 몰리지 않게).
   * @param {() => number} [o.random]
   */
  constructor({ index, request, roomReady = () => true, gapMs = 1000, retryMs = 60e3, rewalkMs = 7 * 24 * 3600e3, now = Date.now, onRooms = null, batchReplies = () => false, batchGapMs = gapMs, startJitterMs = 0, random = Math.random }) {
    this.onRooms = onRooms;
    this.batchGapMs = batchGapMs;
    this.batchReplies = batchReplies;
    this.startJitterMs = startJitterMs;
    this.random = random;
    this.index = index;
    this.request = request;
    this.roomReady = roomReady;
    this.gapMs = gapMs;
    this.retryMs = retryMs;
    this.rewalkMs = rewalkMs;
    this.now = now;
    this.turn = 0; // 멈출 때마다 올립니다(멈춘 뒤에 끝난 요청의 결과를 버리는 데 씀)
    this.running = null;
    this.again = false;
    this.retryTimer = null;
    this.threadReads = new Map();
    this.caught = new Set(); // 이번 연결에서 따라잡기를 마친 방
    this.fresh = true; // 앱을 켠(로그인한) 뒤 첫 바퀴인지
    this.keysCame = false; // 지난 바퀴 뒤로 열쇠가 바뀌었는지
    this.whole = false; // 이 로그인에서 한 바퀴를 끝까지 돌았는지(열쇠를 기다리는 방과 늘 같은 오류를 내는 방은 빼고)
    this.stuck = new Map(); // 지난 바퀴에 받지 못한 방 → { why, n: 같은 오류가 이어진 수 }
    this.quiet = false; // 늘 같은 오류를 내는 방을 뒤에서 다시 해 보는 바퀴인지
  }

  /** 지금 받고 있는지. */
  get busy() {
    return !!this.running;
  }

  /**
   * 화면의 "이전 메시지를 받는 중" 안내: 지금 받고 있거나, 이 Mac 이 아직 한 번도 끝까지 받지 않았으면 참
   * (연결된 뒤 시작하기까지의 몇 초·끊김·실패 뒤에 있는 글을 없다고 하지 않게). 지난번 실행에서 다 받아 두었으면 거짓이에요.
   */
  get filling() {
    if (this.busy && !this.quiet) return true;
    if (this.whole) return false;
    const rooms = [...(this.index.rooms?.keys() || [])];
    return !rooms.length || !rooms.every((id) => this.index.cursor(id).done);
  }

  /**
   * 채우기를 시작합니다(이미 도는 중이면 끝난 뒤 한 번 더 돕니다).
   *   connected  방 서버에 (다시) 연결됨: 모든 방을 따라잡습니다.
   *   keys       열쇠가 바뀜: 열쇠가 없어 건너뛴 방과, 못 푼 글이 있던 방을 다시 받습니다.
   *   rooms      방 목록이 바뀜: 빠진 방을 지우고 새로 들어간 방을 받습니다.
   */
  start(why = 'connected') {
    if (why === 'connected') this.caught.clear();
    if (why === 'keys') this.keysCame = true;
    this.quiet = why === 'retry' && this.whole && (!this.running || this.quiet);
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const jitter = why === 'connected' && this.startJitterMs > 0 ? Math.round(this.random() * this.startJitterMs) : 0;
    const startTurn = this.turn;
    this.running = (async () => {
      try {
        if (jitter) {
          await new Promise((r) => { const t = setTimeout(r, jitter); t.unref?.(); });
          // 기다리는 동안 로그아웃·만료로 멈췄으면(stop) 시작하지 않아요: 멈춘 뒤 방 목록을 받거나 다시 시도를 걸지 않게.
          if (startTurn !== this.turn) return;
        }
        do {
          this.again = false;
          try {
            await this.#pass();
            this.whole = true;
          } catch (e) {
            if (e === STOP) continue;
            // 연결이 끊겼거나 서버가 잠시 받지 않으면 조금 뒤에 이어서 합니다(로그인이 끝난 경우는 stop 이 불립니다).
            if (!this.again) {
              const turn = this.turn;
              this.retryTimer = setTimeout(() => { if (turn === this.turn) this.start('retry'); }, this.retryMs);
              this.retryTimer.unref?.();
            }
          }
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** 로그아웃·로그인 만료·앱 종료: 멈춥니다. 다시 start 하면 처음(방 목록)부터 합니다. */
  stop() {
    this.turn += 1;
    this.threadReads.clear();
    this.again = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.caught.clear();
    this.fresh = true;
    this.keysCame = false;
    this.whole = false;
    this.stuck.clear();
  }

  // 검색창에서 선택한 스레드는 전체 채널을 훑는 순서를 기다리지 않고 읽습니다.
  // 동시 요청은 합치고 받은 본문은 평소와 같이 Content가 Mac의 색인에만 넣습니다.
  prepareThread(roomId, rootId) {
    const turn = this.turn;
    return this.#fillReplies(turn, roomId, rootId, true);
  }

  #fillReplies(turn, roomId, rootId, interactive = false) {
    const key = `${roomId}:${rootId}`;
    if (this.threadReads.has(key)) return this.threadReads.get(key);
    const current = () => { if (turn !== this.turn) throw Object.assign(localError(t('main.searchFill.signStatusChanged')), { code: 'session_changed' }); };
    const get = async path => {
      current();
      const response = interactive ? await this.request('GET', path) : await this.#get(turn, path);
      current();
      return response;
    };
    const run = (async () => {
      await this.index.ready;
      current();
      if (!this.index.rooms.has(roomId)) {
        // 막 참여한 방이 아직 백그라운드 목록에 없을 때 서버에서 참여 여부를 확인합니다.
        const snap = await get(`/api/rooms/${roomId}?limit=1`);
        if (!snap.me || snap.room?.id !== roomId) throw Object.assign(localError(t('main.searchFill.onlySearchChannelsDirect')), {code:'not_member'});
        if (!this.index.rooms.has(roomId)) {
          const rooms = [...this.index.rooms].map(([id, room]) => ({ ...room, id }));
          this.index.setRooms([...rooms, snap.room]);
        }
      }
      const beforeRead = this.index.lastIndexedId(roomId, rootId);
      let last = 0;
      let partial = false;
      for await (const page of threadPages((_, path) => get(path), roomId, rootId)) {
        current();
        if (!this.index.rooms.has(roomId)) throw Object.assign(localError(t('main.searchFill.onlySearchChannelsDirect')), {code:'not_member'});
        const end = page.replies.at(-1)?.id ?? last;
        partial ||= !!page.root?.locked || page.replies.some(m => !!m.locked)
          || (page.hasNewer === undefined && (page.root?.thread?.lastId || 0) > end);
        this.index.reconcile(roomId, rootId, last + 1, end, new Set(page.replies.map(reply => reply.id)));
        last = end;
      }
      if (!partial) {
        if (last < beforeRead) this.index.reconcile(roomId, rootId, last + 1, beforeRead, new Set());
        this.index.setThreadSeen(roomId, rootId, last);
      }
      return { partial: partial || rootId < this.index.floor };
    })().finally(() => {
      if (this.threadReads.get(key) === run) this.threadReads.delete(key);
    });
    this.threadReads.set(key, run);
    return run;
  }

  async #get(turn, path) {
    const gap = this.batchReplies() ? this.batchGapMs : this.gapMs;
    await new Promise((r) => { const t = setTimeout(r, gap); t.unref?.(); });
    if (turn !== this.turn) throw STOP;
    const out = await this.request('GET', path);
    if (turn !== this.turn) throw STOP;
    return out;
  }

  async #pass() {
    const turn = this.turn;
    await this.index.ready;
    if (turn !== this.turn) throw STOP;
    const redo = this.fresh || this.keysCame; // 못 푼 글이 있던 방을 다시 받을 때인지
    const lists = [await this.#get(turn, '/api/rooms'), await this.#get(turn, '/api/rooms?archived=1')];
    // 방 목록이 아닌 답(방 서버가 아닌 것이 200 으로 답함 등)이면 이번 바퀴를 그만둡니다. 빈 목록으로 보고 색인과 사본을 지우지 않게.
    if (!lists.every((l) => Array.isArray(l?.rooms))) throw Object.assign(localError(t('main.searchFill.couldntGetListChannels')), { code: 'bad_room_list' });
    this.fresh = false;
    this.keysCame = false;
    const rooms = lists.flatMap((l) => l.rooms).filter((r) => r && r.joined)
      .sort((a, b) => String(b.last?.createdAt || '').localeCompare(String(a.last?.createdAt || '')));
    this.index.setRooms(rooms.map((r) => ({ id: r.id, spaceId: r.spaceId, title: r.title, dm: r.kind === 'dm' || !!r.dm })));
    this.onRooms?.(rooms.map((r) => r.id));
    // 빠진 방은 따라잡은 방에서도 뺍니다(다시 들어오면 처음부터 받게).
    for (const id of this.caught) if (!rooms.some((r) => r.id === id)) this.caught.delete(id);
    const skip = new Set();
    const failed = new Map(); // 이번 바퀴에 받지 못한 방
    let fault = null;
    const each = async (room, fn) => {
      try {
        await fn();
      } catch (e) {
        if (!gone(e) && !roomFault(e)) throw e;
        skip.add(room.id);
        if (gone(e)) return;
        // 이 방만 두고 나머지를 이어 받아요. 다음 바퀴에서 다시 받습니다.
        fault ||= e;
        const why = `${e.status} ${e.code || ''}`, was = this.stuck.get(room.id);
        failed.set(room.id, { why, n: was?.why === why ? was.n + 1 : 1 });
      }
    };
    // 따라잡기
    for (const room of rooms) {
      if (!this.roomReady(room.id)) continue;
      if (this.caught.has(room.id) && !(redo && this.index.cursor(room.id).retry)) continue;
      await each(room, async () => {
        await this.#catchUp(turn, room.id, redo);
        this.caught.add(room.id);
      });
    }
    // 깊이 채우기: 방마다 한 쪽씩 돌아가며
    for (let moved = true; moved;) {
      moved = false;
      for (const room of rooms) {
        if (skip.has(room.id) || !this.caught.has(room.id)) continue;
        const cur = this.index.cursor(room.id);
        if (cur.done || !cur.tail) continue;
        if (cur.tail <= this.index.floor) {
          // 색인이 한도를 넘어 이보다 오래된 글은 두지 않습니다.
          this.index.setCursor(room.id, { done: true, walkedAt: this.now() });
          continue;
        }
        await each(room, async () => {
          const page = await this.#page(turn, room.id, cur.tail);
          this.index.setCursor(room.id, { ...(page.min ? { tail: page.min } : {}), ...(page.hasMore ? {} : { done: true, walkedAt: this.now() }) });
          moved = true;
        });
      }
    }
    this.stuck = failed;
    if (!fault) return;
    if ([...failed.values()].every((x) => x.n >= STUCK)) this.whole = true;
    throw fault; // 조금 뒤에 다시
  }

  async #catchUp(turn, roomId, redo) {
    let cur = this.index.cursor(roomId);
    // 구버전은 500번째 이후를 받지 않아도 마지막 답글까지 찾았다고 기록했습니다.
    const legacyThreads = !cur.threadPages && cur.head > 0;
    if (legacyThreads || (cur.retry && redo) || (cur.done && this.now() - cur.walkedAt > this.rewalkMs)) {
      this.index.clearThreads(roomId);
      cur = this.index.setCursor(roomId, { tail: 0, done: false, retry: false, threadPages: true });
    }
    let before = TOP;
    let top = 0;
    let page;
    for (;;) {
      page = await this.#page(turn, roomId, before);
      top ||= page.max;
      // 처음 받는 방이면 한 쪽만(나머지는 깊이 채우기가 천천히), 받아 둔 곳이 있으면 거기와 이어질 때까지 받습니다.
      if (!cur.head || !page.hasMore || page.min <= cur.head) break;
      before = page.min;
    }
    const patch = { head: top, threadPages: true };
    if (!cur.tail) {
      if (page.min) patch.tail = page.min;
      if (!page.hasMore) Object.assign(patch, { done: true, walkedAt: this.now() });
    }
    this.index.setCursor(roomId, patch);
  }

  // 메시지 창 한 쪽(before 보다 앞의 글 120건)을 받습니다. 글은 내용 계층이 풀어 색인에 넣었고, 여기서는 그 구간을 서버와 맞춥니다.
  async #page(turn, roomId, before) {
    const beforeRead = before === TOP ? this.index.lastIndexedId(roomId, 0) : 0;
    const out = await this.#get(turn, `/api/rooms/${roomId}?before=${before}`);
    if (!Array.isArray(out?.messages)) throw localError(t('main.searchFill.couldntGetMessageList'));
    const list = out.messages;
    const min = list[0]?.id ?? 0;
    const max = list.at(-1)?.id ?? 0;
    // 최신 쪽에는 복원본에서 빠진 끝 글도 대조합니다. 기다리는 중 도착한 새 글은 지우지 않습니다.
    const through = before === TOP ? Math.max(max, beforeRead) : before - 1;
    this.index.reconcile(roomId, 0, out.hasMore ? min : 0, through, new Set(list.map(m => m.id)));
    const indexedReplies = this.index.lastIndexedReplies(roomId);
    // 전에 받아 둔 뒤로 새 댓글이 생긴 스레드(한 스레드를 받아도 다른 스레드의 판단은 바뀌지 않아 먼저 다 고릅니다)
    const stale = list.filter((message) => {
      const lastReplyId = message.thread?.lastId ?? 0;
      const indexedLast = indexedReplies.get(message.id) ?? 0;
      return lastReplyId !== this.index.threadSeen(roomId, message.id) || indexedLast > lastReplyId;
    });
    // 검색창에서 지금 따로 받고 있는 스레드는 그 요청에 맡깁니다.
    const batch = this.batchReplies() ? stale.filter((m) => !this.threadReads.has(`${roomId}:${m.id}`)) : [];
    if (batch.length) await this.#fillRepliesBatch(turn, roomId, batch);
    for (const message of stale) if (!batch.includes(message)) await this.#fillReplies(turn, roomId, message.id);
    return { min, max, hasMore: !!out.hasMore };
  }

  // 한 쪽의 여러 스레드 댓글을 한 번에 받습니다(GET /api/rooms/:id/replies, 번호순 500개씩). 스레드마다 받을 때(#fillReplies)와 같은 일을 합니다:
  // 받은 댓글로 그 스레드의 색인 구간을 서버와 맞추고, 못 푼 글이 없으면 어디까지 받았는지(threadSeen)를 적습니다.
  // 서버가 받지 않은 원글(roots 에 없음: 그사이 받을 수 없게 됨)은 건드리지 않습니다.
  async #fillRepliesBatch(turn, roomId, roots) {
    const ids = roots.map((m) => m.id);
    const beforeRead = new Map(ids.map((id) => [id, this.index.lastIndexedId(roomId, id)]));
    const got = new Map(ids.map((id) => [id, []]));
    const partial = new Set(roots.filter((m) => m.locked).map((m) => m.id));
    let accepted = null;
    let after = 0;
    for (;;) {
      const page = await this.#get(turn, `/api/rooms/${roomId}/replies?roots=${ids.join(',')}&after=${after}&limit=500`);
      if (!Array.isArray(page?.replies) || !Array.isArray(page?.roots)) throw localError(t('main.threadReplies.couldntLoadThreadReplies'));
      accepted ??= new Set(page.roots);
      let previous = after;
      for (const reply of page.replies) {
        if (!Number.isSafeInteger(reply.id) || reply.id <= previous || !got.has(reply.threadId)) throw localError(t('main.threadReplies.couldntContinueLoadingReplies'));
        previous = reply.id;
        got.get(reply.threadId).push(reply.id);
        if (reply.locked) partial.add(reply.threadId);
      }
      if (!page.hasNewer) break;
      if (!page.replies.length) throw localError(t('main.threadReplies.couldntLoadNextReplies'));
      after = previous;
    }
    for (const id of ids) {
      if (!accepted.has(id)) continue;
      const replies = got.get(id);
      const last = replies.at(-1) ?? 0;
      this.index.reconcile(roomId, id, 1, last, new Set(replies));
      if (partial.has(id)) continue;
      if (last < beforeRead.get(id)) this.index.reconcile(roomId, id, last + 1, beforeRead.get(id), new Set());
      this.index.setThreadSeen(roomId, id, last);
    }
  }

}
