// 쓰던 글(채널·DM·스레드·에이전트 작업·작업 공간·새 작업)과 보냈지만 서버의 답을 받지 못한 글을 앱을 완전히 껐다 켜도 남기는 보관(D-18).
// 쓰던 글도 메시지 내용이라 평문으로 두지 않아요: 대화 사본과 같은 보관소 열쇠(기기 보관소에 있음)로 잠가, 계정마다 따로인 IndexedDB(열쇠 기억과 같은 곳)에 둬요.
// 그래서 로그아웃·원격 로그아웃·사용 중지·계정 삭제·계정 빼기로 그 저장소를 지우면 함께 사라져요. 다른 계정으로 바꾸면 저장하고 멈췄다가, 돌아오면 다시 보여요.
// 로그인이 만료되면 이 줄들과 파일, 여는 열쇠만 남겨요(session.js #hold). 같은 사람이 다시 로그인하면 이어지고, 다른 사람이 로그인하면 지워요.
// - 글을 쓰는 동안에는 저장하지 않아요. 잠깐 멈췄을 때(DRAFT_WAIT_MS)와 앱이 뒤로 갈 때(flush)만 바뀐 것을 써요.
// - 비운 글(보냄·지움)은 기다리지 않고 바로 지워요. 앱이 곧바로 꺼져도 보낸 글이 다시 나타나지 않게.
// - 보내기를 누른 글은 서버의 답이 올 때까지 바로 적어 둬요(touch 의 now). 채널·DM·스레드의 글은 다시 이어지면 저절로 가요(roomDraft.js flush). 에이전트에게 맡긴 지시와 질문은 저절로 다시 보내지 않아요.
// - DRAFT_KEEP_MS 가 지난 것과 DRAFT_MAX 개를 넘는 오래된 것은 지워요(쓰던 글부터. 보냈다고 알고 있는 글은 마지막까지 둬요). 나간 채널·지운 작업의 글도 지워요.
// - 붙인 파일은 줄의 kept 에 이름·열쇠·번호를 적고(ui/keptFile.js) 내용은 fileKeep.js 에 둬요. 줄에서 빠진 파일은 다른 줄로 옮겨 간 것이 아니면 지워요.
//   지운 글은 [되돌리기]가 떠 있는 동안(DROP_WAIT_MS)만 더 두고, 보냈거나 뺀 것은 화면이 바로 지워요(files.drop).
// - 읽을 수 없는 줄은 지우지 않고 이름만 바꿔 옆에 둬요(ASIDE + 시각, DRAFT_KEEP_MS·DRAFT_MAX 까지). 다시 읽히고 그 자리가 비어 있으면 돌려놓고, 그동안은 주인 모르는 파일도 치우지 않아요.
// - 저장소·파일 폴더·보관소 열쇠를 이번에만 쓸 수 없으면 "비어 있음"으로 보지 않아요: 이번 실행은 메모리로만 하고(blind), 폴더만 못 읽었으면 글은 그대로 이어 쓰고 파일은 읽지 못한 채 붙여 둬요. 다음에 켜면 그대로 있어요.
// 자리 이름(scope): 'chat:<방>/<스레드 또는 0>' 방 입력칸 · 'unsent:<방>/<스레드 또는 0>' 보내지 못한 글 · 'room:<방>' 채널 작업 공간 · 'solo:<작업>' 에이전트 작업 · 'new' 새 작업 · 'handoff:<답>' 작업으로 맡기기
//   · 'extras:<방>' 만든 채널에 아직 저장하지 못한 링크·봇 지침(ui/roomExtras.js)
import { e2ee } from '@core/index.mjs';

export const DRAFT_WAIT_MS = 800;
export const DRAFT_KEEP_MS = 30 * 24 * 3600e3;
export const DRAFT_MAX = 50;
export const DROP_WAIT_MS = 10e3;
const PREFIX = 'draft:';
const ASIDE = 'draft-broken:';
const wasSent = (scope, value) => /^(?:unsent|extras):/.test(scope) || !!(value.asks || value.cid); // 보내기를 누른 글(메시지·지시·질문, 만들기를 누른 채널의 링크·지침)이 든 자리
const onlyNow = (value) => !!value.note?.now && !value.note.svc?.length && !value.text && !value.kept && !value.asks; // 서비스 봇 [지금 하기]의 번호만 있는 자리: 사람이 쓴 글이 아니에요
/** 이 자리의 값에 적힌 파일들 */
export const keptIn = (value) => (Array.isArray(value) ? value : [value, ...(value?.asks || [])]).flatMap((x) => x?.kept || []);
const ON_MAC = 'mac:';
/** 내용은 Mac 에 있고 번호만 적어 두는 파일(줄에서 취소해 돌려받음)의 자리 번호 */
export const macKey = (id) => ON_MAC + id;
/** 저장소의 줄 가운데 이 보관의 것(쓰던 글·보내지 못한 글·옆에 둔 줄) */
export const isDraftRow = (k) => k.startsWith(PREFIX) || k.startsWith(ASIDE);
const roomOf = (scope) => Number(/^(?:chat|unsent|room|extras):(\d+)(?:\/|$)/.exec(scope)?.[1]) || 0;
/** 그때(was) 뒤로 새로 쓴 것이 없는지. 보내지 못한 글은 줄이 늘었는지만 봐요(다시 보내 보면 줄의 모습은 바뀌어요) */
const nothingNew = (was, now) => (Array.isArray(now) ? now.every((x) => was.some((y) => y.cid === x.cid)) : !now || JSON.stringify(was) === JSON.stringify(now));

export class DraftStore {
  #rows = new Map(); // 자리 → { at, sent, bare, kept, value }: 기기에 있는 것(sent: wasSent, bare: onlyNow, kept: 파일 번호, value 는 이번 실행에서 아직 고치지 않은 것만)
  #live = new Map(); // 자리 → 입력칸 { read(): 남길 값 또는 null, clear(), files?(): 붙인 파일의 번호(아직 기기에 남기는 중인 것도) }
  #dirty = new Set();
  #timer = null;
  #closed = false;

  /** backend: 저장소(idb.js openBackend), key: 보관소 열쇠(32바이트), userId: 이 계정, files: 붙인 파일의 내용(fileKeep.js), place: 그 파일을 남기기 전에 찍은 위치를 빼고 묻는 일(core/content.mjs checkPlace), blind: 보관소 열쇠를 이어 쓰지 못해 기기에 남은 것을 이번에는 건드리지 않음 */
  constructor({ backend, key, userId, files = null, place = null, askPlaces = null, blind = false, dropOnMac = () => {}, now = Date.now }) {
    Object.assign(this, { backend, key, files, place, askPlaces, blind, dropOnMac, now });
    this.about = { roomId: userId, kind: 'local.drafts', keyVersion: 1 };
    this.writing = Promise.resolve(); // 쓰고 지우는 순서가 뒤바뀌지 않게 차례로
  }

  /** 기기에 둔 글을 읽어요(입력칸을 그리기 전에 기다림). 오래된 줄은 지우고, 풀리지 않거나 자리가 다른 줄은 옆에 둬요. */
  async open() {
    let list = [];
    if (!this.blind) try { list = await this.backend.entries(); } catch { this.blind = true; }
    if (this.blind) { this.files = null; return; } // 이번 실행만 메모리로(어느 파일이 쓰이는지 몰라 파일도 건드리지 않음)
    const fresh = (at) => at > this.now() - DRAFT_KEEP_MS;
    for (const [k, sealed] of list) {
      if (!k.startsWith(PREFIX)) continue;
      const scope = k.slice(PREFIX.length);
      const row = this.#read(scope, sealed);
      if (row && fresh(row.at)) this.#rows.set(scope, row);
      else this.#write(async () => { if (!row) await this.backend.set(`${ASIDE}${this.now()}:${scope}`, sealed); await this.backend.delete(k); });
      if (!row) this.#lost = true;
    }
    const aside = list.filter(([k]) => k.startsWith(ASIDE)).map(([k, sealed]) => { const [, at, scope] = /^(\d+):(.*)$/s.exec(k.slice(ASIDE.length)) || []; return { k, sealed, at: Number(at) || 0, scope }; }).sort((a, b) => b.at - a.at);
    for (const [i, { k, sealed, at, scope }] of aside.entries()) {
      const row = i < DRAFT_MAX && fresh(at) ? this.#read(scope, sealed) : null;
      if (row && fresh(row.at) && !this.#rows.has(scope)) {
        this.#rows.set(scope, row);
        this.#write(async () => { await this.backend.set(PREFIX + scope, sealed); await this.backend.delete(k); });
      } else if (i < DRAFT_MAX && fresh(at)) this.#lost = true;
      else this.#write(() => this.backend.delete(k));
    }
    this.#trim();
    const files = new Map([...this.#rows.values()].flatMap((row) => keptIn(row.value)).map((f) => [f.key, f.size]));
    await this.files?.open(files, !this.#lost);
  }
  #lost = false; // 읽지 못한 줄이 있음: 주인 모르는 파일을 치우지 않음
  /** 기기에 남은 글이 없는 것이 확실한지(읽지 못한 것이 있으면 아님) */
  get empty() { return !this.blind && !this.#lost && !this.#rows.size; }
  /** 줄 하나. 풀리지 않거나 그 자리의 것이 아니면 null */
  #read(scope, sealed) {
    try {
      const { at, value, scope: mine } = JSON.parse(new TextDecoder().decode(e2ee.decryptBytes(this.key, sealed, this.about)));
      return mine === scope && value ? { at, sent: wasSent(scope, value), bare: onlyNow(value), kept: keptIn(value).map((f) => f.key), value } : null;
    } catch { return null; }
  }

  /** 입력칸 하나를 이어요: 기기에 둔 값(없으면 null)을 돌려주고, 그 뒤로는 live 의 지금 값을 저장해요. */
  attach(scope, live) {
    this.#live.set(scope, live);
    return this.#rows.get(scope)?.value ?? null;
  }

  /** 기기에서 읽어 아직 고치지 않은 자리 가운데 test(자리, 값) 인 것 */
  kept(test) {
    return [...this.#rows].filter(([scope, row]) => row.value && test(scope, row.value)).map(([scope]) => scope);
  }

  /** 이 폰에만 있는 글이 있는지(아직 쓰기 전의 것도) */
  get any() { return [...this.#rows.values()].some((row) => !row.bare) || [...this.#dirty].some((scope) => !onlyNow(this.#live.get(scope)?.read() || {})); }

  /** 글이 바뀌었어요(글쇠마다 부름: 표시만 하고 쓰지 않아요). empty 면 기다리지 않고 지우고, now 면 기다리지 않고 써요. */
  touch(scope, empty, now = false) {
    if (this.#closed) return;
    if (empty || now) this.#dirty.delete(scope);
    if (empty) { this.#delete(scope); return; }
    if (now) { this.#save(scope); this.#trim(); return; }
    this.#dirty.add(scope);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), DRAFT_WAIT_MS);
    this.#timer.unref?.();
  }

  /** 바뀐 것을 지금 써요(앱이 뒤로 갈 때). 다 쓰면 풀리는 Promise */
  flush() {
    clearTimeout(this.#timer);
    if (this.#closed) return this.writing;
    for (const scope of this.#dirty) this.#save(scope);
    this.#dirty.clear();
    this.#trim();
    return this.writing;
  }

  /** 이 자리의 글을 입력칸과 기기에서 지워요(지운 작업). */
  drop(scope) {
    const kept = this.#rows.get(scope)?.kept;
    for (const had of this.#leaving) had.delete(scope);
    this.#dirty.delete(scope);
    this.#live.get(scope)?.clear();
    this.#delete(scope);
    this.#free(kept, false);
  }

  #scopes() { return new Set([...this.#rows.keys(), ...this.#live.keys()]); }
  /** 이 자리의 지금 글(없으면 null) */
  #value(scope) { return this.#live.has(scope) ? this.#live.get(scope).read() : this.#rows.get(scope)?.value ?? null; }

  /** 이 방의 글을 모두 지워요(나간 채널: 본문·스레드·작업 공간). */
  dropRoom(roomId) {
    for (const scope of this.#scopes()) if (roomOf(scope) === roomId) this.drop(scope);
  }

  /**
   * 이 폰에서 방을 나가기 시작할 때 부르고, 끝나면 돌려받은 함수를 나갔는지(left)와 함께 불러요. 나갔으면 시작할 때 있던 글만 지워요:
   * 답을 기다리는 사이 서버 알림이 먼저 지웠고(drop) 다시 열어 쓴 글이나, 그사이 고친 자리는 남겨요.
   */
  leaving(roomId) {
    const had = new Map([...this.#scopes()].filter((scope) => roomOf(scope) === roomId).map((scope) => [scope, this.#value(scope)]).filter(([, value]) => value));
    const filesOf = (scope) => this.#live.get(scope)?.files?.() || [];
    const files = new Map([...had.keys()].map((scope) => [scope, new Set(filesOf(scope))]));
    const added = (scope) => filesOf(scope).some((id) => !files.get(scope).has(id)); // 기다리는 사이 붙여 아직 기기에 남기는 중인 파일은 값(kept)에 없어요
    this.#leaving.add(had);
    return (left) => {
      this.#leaving.delete(had);
      if (left) for (const [scope, was] of had) if (nothingNew(was, this.#value(scope)) && !added(scope)) this.drop(scope);
    };
  }
  #leaving = new Set();

  /** 방 목록을 받았을 때: 내 시작점(fromId)까지의 원글에 단 글을 지워요. 끊긴 사이 다른 기기에서 나간 대화예요(room.cleared 를 받지 못함). 그 스레드에는 이제 보낼 수 없어요. 방 본문의 글은 언제 쓴 것인지 몰라 둬요. */
  dropCleared(rooms) {
    const from = new Map(rooms.map((r) => [r.id, r.fromId || 0]));
    for (const scope of this.#scopes()) {
      const [, roomId, threadId] = /^(?:chat|unsent):(\d+)\/([1-9]\d*)$/.exec(scope) || [];
      if (threadId && Number(threadId) <= (from.get(Number(roomId)) || 0) && this.#value(scope)) this.drop(scope);
    }
  }

  /** 줄에서 빠진 파일을 지워요. 다른 줄이 쓰면 둬요(입력칸 → 보낼 줄). wait: [되돌리기]를 누를 수 있는 동안 기다림 */
  #free(ids, wait) {
    if (!ids?.length) return;
    const erase = () => {
      const used = new Set([...this.#rows.values()].flatMap((row) => row.kept));
      if (this.#closed) return;
      const gone = ids.filter((id) => !used.has(id));
      this.files?.drop(gone);
      const far = gone.filter((id) => id.startsWith(ON_MAC)).map((id) => id.slice(ON_MAC.length));
      if (far.length) this.dropOnMac(far);
    };
    if (wait) setTimeout(erase, DROP_WAIT_MS).unref?.(); else erase();
  }

  /** 기기에 둔 글 가운데 들어가 있지 않은 채널의 것(채널 번호들). 이번 실행에서 쓴 글은 빼요(막 만든 채널은 아직 joined 가 모를 수 있어요). */
  outside(joined) {
    return [...new Set([...this.#rows].filter(([scope, row]) => row.value && !this.#dirty.has(scope)).map(([scope]) => roomOf(scope)))].filter((id) => id && !joined(id));
  }

  /** 앱이 꺼져 있는 동안 나간 채널의 글을 지워요(outside 와 같은 것). */
  prune(joined) {
    const gone = new Set(this.outside(joined));
    for (const [scope, row] of this.#rows) if (row.value && !this.#dirty.has(scope) && gone.has(roomOf(scope))) this.drop(scope);
  }

  /** 더 쓰지 않아요(로그인이 끝남). 쓰던 것이 끝나면 풀려요. */
  stop() {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#dirty.clear();
    this.#live.clear();
    return Promise.all([this.writing, this.files?.stop()]);
  }

  #save(scope) {
    const value = this.#live.get(scope)?.read();
    if (!value) { this.#delete(scope); return; }
    const at = this.now();
    const [was, kept] = [this.#rows.get(scope)?.kept || [], keptIn(value).map((f) => f.key)];
    const sealed = e2ee.encryptBytes(this.key, new TextEncoder().encode(JSON.stringify({ scope, at, value })), this.about);
    this.#rows.set(scope, { at, sent: wasSent(scope, value), bare: onlyNow(value), kept });
    this.#write(() => this.backend.set(PREFIX + scope, sealed));
    this.#free(was.filter((id) => !kept.includes(id)), true);
  }

  #trim() {
    if (this.#rows.size <= DRAFT_MAX) return;
    const old = [...this.#rows].sort((a, b) => a[1].sent - b[1].sent || a[1].at - b[1].at).slice(0, this.#rows.size - DRAFT_MAX);
    for (const [scope] of old) this.#delete(scope);
  }

  #delete(scope) {
    const kept = this.#rows.get(scope)?.kept;
    if (!this.#rows.delete(scope)) return;
    this.#write(() => this.backend.delete(PREFIX + scope));
    this.#free(kept, true);
  }

  #write(task) {
    if (this.blind) return;
    this.writing = this.writing.then(task).catch(() => {}); // 못 쓰면 이번 실행만 메모리에 남아요
  }
}
