// 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)")을 기기에서 읽고 쓰는 곳. Mac(electron/botMemory.mjs)과 폰(mobile/src/bridge/session.js)이 같이 써요.
// 사람마다·방마다 하나(내 봇의 그 방 기억)예요.
//   기준     서버의 잠긴 값(user_sealed, 키 botmem:<방>). 내 열쇠로 잠가 두어 서버는 읽지 못해요(sealed.mjs).
//   사본     기기의 보관소(storage: read·write, Mac 은 파일, 폰은 앱 저장소)에 서버에서 받은 잠긴 값과 아직 올리지 못한 내 고침을 잠근 채로 둬요.
//            오프라인이면 사본으로 읽고 고침은 사본에 남겼다가 다시 이어지면 올려요(resend, 저장만 실패했으면 조금 뒤 스스로). 본 적 있는 가장 큰 판(maxRev)도 사본에 둬 되돌리기를 막아요.
//   합치기   다른 기기가 먼저 바꿨으면(409) 줄 단위로 합쳐 다시 보내요(botMemoryMerge.mjs).
//   되돌림   서버의 판이 이 기기가 본 판보다 작으면(백업으로 되돌린 서버 등) 서버 값을 그대로 믿지 않고, 이 기기가 아는 기억에 서버 값을 줄 단위로 합쳐
//            서버의 지금 판 위에 다시 올려요(지운 줄·고친 줄은 이 기기 것이 남음). 그때 onRestored 로 알려요(사라진 줄이 있을 때만 화면이 말해요).
//   나간 방   서버가 구성원이 아니라고 하면(403 not_member, 나간 대화·지운 대화) 사본을 지우지 않고 "나간 방"(left)으로 표시한 뒤 저장 시도를 멈춰요.
//            읽기·알림으로는 다시 올리지 않고, 주인·봇이 다시 고칠 때만 한 번 더 올려 봐요(다시 들어왔으면 표시가 풀림).
//   쓰는 쪽  봇(주인 모드 호출의 <ohabout-remember>, Mac 만)과 주인(Mac 설정·작업 공간 패널, 폰 설정·대화 정보). 안전 모드 호출은 쓰지 않아요.
//   계정 전환 reset() 이 세대(gen)를 올려요. 그 전에 시작한 읽기·저장은 결과를 버리고(사본·화면·메모리에 쓰지 않음) 409 다시 보내기도 멈춰요(myStyleStore.mjs 와 같은 방식).
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙). 시험: app/test/botMemory.test.mjs, mobile/test/bot-memory.test.mjs
import { addLines, cleanMemory, deleteLine, editLine, emptyMemory, liveLines, memoryKey, mergeMemory, restoreLine } from './botMemoryMerge.mjs';
import { openAtRest, revAcceptable, saveSealed, sealAtRest } from './sealed.mjs';
import { createRetry } from './settingsWriter.mjs';
import { koT } from './i18n/index.mjs';

const roomOk = (n) => Number.isSafeInteger(n) && n > 0;
// message 는 한국어 그대로, key 로 화면이 보는 사람의 언어로 그려요.
const badRoom = () => Object.assign(new Error(koT('core.botMemory.badRoom')), { key: 'core.botMemory.badRoom' });
// 도중에 계정이 바뀐 호출이 돌려주는 값: 빈 문서, 아무것도 쓰거나 알리지 않아요.
const STALE = (roomId) => ({ doc: emptyMemory(roomId), rev: 0, offline: true, stale: true });

export class BotMemoryStore {
  /**
   * @param {object} o
   * @param {(method:string, path:string, body?:any) => Promise<any>} o.api 방 서버 요청
   * @param {() => ({userId:number, publicKey:string, privateKey:Uint8Array}|null)} o.me 내 열쇠(잠금이 풀려 있을 때)
   * @param {{ read: (roomId:number) => object|null, write: (roomId:number, data:object) => void, list?: () => number[] }|null} o.storage 기기의 사본 보관소(없으면 메모리만). list: 사본이 있는 방(앱을 다시 켠 뒤 남은 고침을 찾음)
   * @param {(roomId:number, doc:object) => void} [o.onChange] 방 기억이 바뀌면(이 Mac·다른 기기) 화면에 알림
   * @param {(roomId:number, r:{ lost:number }) => void} [o.onRestored] 서버가 예전 판으로 돌아가 이 기기의 기억으로 다시 맞춤. lost: 맞추다가 사라진 줄 수
   * @param {() => number} [o.now]
   * @param {number[]} [o.retry] 저장만 실패했을 때 스스로 다시 하는 간격(settingsWriter.mjs createRetry)
   */
  constructor({ api, me, storage = null, onChange = () => {}, onRestored = () => {}, now = Date.now, retry }) {
    this.api = api;
    this.me = me;
    this.storage = storage;
    this.onChange = onChange;
    this.onRestored = onRestored;
    this.now = now;
    this.mem = new Map(); // 방 → { baseRev, maxRev, doc, dirty }(이 실행의 사본)
    this.queue = new Map(); // 방 → 앞 저장이 끝나면 이어 하는 약속(한 방은 한 번에 하나씩)
    this.gen = 0; // reset() 이 올려요: 앞 세대(다른 계정)에서 시작한 일은 결과를 버려요
    this.stale = new Set(); // 서버에 닿지 못해 사본으로 보인 방(다시 이어지면 새로 받아요)
    this.listed = false; // 이 계정의 사본 목록을 한 번 훑었는지
    this.again = createRetry(() => this.resend(), retry); // 이어져 있는데 요청만 실패했을 때도 스스로 다시 해요
  }

  // 이 기기의 사본 읽기: 서버 값(잠긴 채로)과 올리지 못한 고침(잠긴 채로)을 풀어요. 풀지 못하면 없는 것으로 봐요.
  #readLocal(roomId) {
    if (this.mem.has(roomId)) return this.mem.get(roomId);
    const me = this.me();
    let out = { baseRev: 0, maxRev: 0, doc: emptyMemory(roomId), dirty: false };
    if (me && this.storage) {
      try {
        const raw = this.storage.read(roomId);
        if (!raw) throw new Error('none');
        const key = memoryKey(roomId);
        const base = raw.base && raw.baseRev > 0 ? openAtRest(raw.base, me, { key, rev: raw.baseRev }) : null;
        const mine = raw.mine && raw.mineRev > 0 ? openAtRest(raw.mine, me, { key, rev: raw.mineRev }) : null;
        out = { baseRev: raw.baseRev || 0, maxRev: Math.max(raw.maxRev || 0, raw.baseRev || 0), doc: cleanMemory(mine || base || emptyMemory(roomId), roomId), dirty: !!mine, serverDoc: base ? cleanMemory(base, roomId) : null, ...(raw.left ? { left: true } : {}) };
      } catch { /* 처음이거나 다른 계정의 파일 */ }
    }
    if (me) this.mem.set(roomId, out); // 열쇠가 풀리기 전에 읽은 빈 값은 두지 않아요(두면 남은 고침을 못 보고 덮어써요)
    return out;
  }

  // 사본 쓰기: 서버 값과 내 고침을 내 열쇠로 잠가 둬요.
  #writeLocal(roomId, st) {
    this.mem.set(roomId, st);
    const me = this.me();
    if (!me || !this.storage) return;
    try {
      const key = memoryKey(roomId);
      const data = {
        baseRev: st.baseRev, maxRev: st.maxRev, ...(st.left ? { left: true } : {}),
        ...(st.serverDoc && st.baseRev > 0 ? { base: sealAtRest(st.serverDoc, me, { key, rev: st.baseRev }) } : {}),
        ...(st.dirty ? { mineRev: st.baseRev + 1, mine: sealAtRest(st.doc, me, { key, rev: st.baseRev + 1 }) } : {}),
      };
      this.storage.write(roomId, data);
    } catch { /* 사본을 쓰지 못해도 서버 값은 그대로 */ }
  }

  #serial(roomId, fn) {
    const prev = this.queue.get(roomId) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.queue.set(roomId, next);
    return next.finally(() => { if (this.queue.get(roomId) === next) this.queue.delete(roomId); });
  }

  /**
   * 방 기억 읽기. 서버의 값을 받아 이 기기의 올리지 못한 고침과 합쳐요(올리지 못한 것이 있으면 이때 올려 봐요).
   * 서버에 닿지 못하면 사본을 돌려줘요(offline: true).
   * @returns {Promise<{ doc: object, rev: number, offline?: boolean, pending?: boolean }>}
   */
  load(roomId) {
    if (!roomOk(roomId)) return Promise.reject(badRoom());
    const gen = this.gen;
    return this.#serial(roomId, async () => {
      if (gen !== this.gen) return STALE(roomId);
      const st = this.#readLocal(roomId);
      const me = this.me();
      if (!me) return { doc: st.doc, rev: st.baseRev, offline: true };
      if (st.left) return { doc: st.doc, rev: st.baseRev, left: true }; // 나간 방: 사본만 보이고 서버에 다시 올리지 않아요
      const key = memoryKey(roomId);
      let r;
      try { r = await this.api('GET', `/api/me/sealed/${key}`); } catch {
        if (gen !== this.gen) return STALE(roomId);
        this.stale.add(roomId);
        this.again.failed();
        return { doc: st.doc, rev: st.baseRev, offline: true, pending: st.dirty };
      }
      if (gen !== this.gen) return STALE(roomId);
      this.stale.delete(roomId);
      const rev = Number(r?.rev) || 0;
      if (!revAcceptable(rev, st.maxRev)) return this.#restore(roomId, st, r, gen);
      const server = rev && r.body ? cleanMemory(openAtRest(r.body, me, { key, rev }), roomId) : emptyMemory(roomId);
      if (st.dirty) return this.#push(roomId, { ...st, serverDoc: server, baseRev: rev, maxRev: Math.max(st.maxRev, rev) }, mergeMemory(server, st.doc, { now: this.now(), roomId }), { gen });
      const next = { baseRev: rev, maxRev: Math.max(st.maxRev, rev), doc: server, dirty: false, serverDoc: server };
      const changed = JSON.stringify(st.doc) !== JSON.stringify(server);
      this.#writeLocal(roomId, next);
      if (changed) this.onChange(roomId, server);
      return { doc: server, rev };
    });
  }

  // 서버가 이 기기가 본 판보다 예전 판(r: 서버에서 받은 { rev, body })이에요: 이 기기의 기억에 서버 값을 합쳐 서버의 지금 판 위에 다시 올려요.
  // 본 판(maxRev)은 서버의 지금 판으로 내려 다시 맞춘 뒤로는 그 판부터 되돌림을 막아요.
  async #restore(roomId, st, r, gen) {
    const me = this.me();
    const key = memoryKey(roomId);
    const rev = Number(r?.rev) || 0;
    let server = emptyMemory(roomId);
    try { if (rev && r.body) server = cleanMemory(openAtRest(r.body, me, { key, rev }), roomId); } catch { /* 풀지 못하는 값은 버리고 이 기기의 기억으로 덮어요 */ }
    if (gen !== this.gen) return STALE(roomId);
    const doc = mergeMemory(server, st.doc, { now: this.now(), roomId });
    const kept = new Set(liveLines(doc).map((l) => l.id));
    this.onRestored(roomId, { lost: liveLines(st.doc).filter((l) => !kept.has(l.id)).length });
    const out = await this.#push(roomId, { ...st, serverDoc: server, baseRev: rev, maxRev: rev }, doc, { restoring: true, gen });
    return { ...out, restored: true };
  }

  // 고친 문서를 올려요(409 면 합쳐 다시). 서버에 닿지 못하면 사본에 남겨 두고 pending 으로 돌려줘요.
  async #push(roomId, st, doc, { restoring = false, gen = this.gen } = {}) {
    const me = this.me();
    const key = memoryKey(roomId);
    const local = { ...st, doc, dirty: true };
    this.#writeLocal(roomId, local);
    this.onChange(roomId, doc);
    if (!me) return { doc, rev: st.baseRev, pending: true, offline: true };
    try {
      const out = await saveSealed({ api: this.api, me, key, value: doc, baseRev: st.baseRev, seenMax: st.maxRev, merge: (server, mine) => mergeMemory(server, mine, { now: this.now(), roomId }), alive: () => gen === this.gen });
      if (gen !== this.gen) return STALE(roomId); // 보내는 사이 계정이 바뀌었어요: 이 기기의 사본·화면은 이제 이 계정 것이 아니에요
      const saved = cleanMemory(out.value, roomId); // 올라갔으면 "나간 방" 표시도 풀려요(새 상태에 left 없음)
      this.#writeLocal(roomId, { baseRev: out.rev, maxRev: Math.max(st.maxRev, out.rev), doc: saved, dirty: false, serverDoc: saved });
      if (out.merged) this.onChange(roomId, saved);
      return { doc: saved, rev: out.rev, merged: out.merged };
    } catch (e) {
      if (gen !== this.gen) return STALE(roomId);
      // 올리는 사이 서버가 예전 판으로 돌아갔어요: 지금 서버 값을 받아 한 번 다시 맞춰요(그래도 안 되면 이 기기에 남겨 두고 다음에 다시).
      if (e?.code === 'rollback' && !restoring) {
        const r = await this.api('GET', `/api/me/sealed/${key}`).catch(() => null);
        if (gen !== this.gen) return STALE(roomId);
        if (r) return this.#restore(roomId, { ...local, doc }, r, gen);
      }
      // 구성원이 아니에요(나간 대화·지운 대화): 사본은 그대로 두고 "나간 방"으로 표시해 다시 시도하지 않아요.
      if (e?.code === 'not_member') {
        this.#writeLocal(roomId, { ...local, left: true });
        return { doc, rev: st.baseRev, left: true };
      }
      this.again.failed();
      return { doc, rev: st.baseRev, pending: true, offline: true };
    }
  }

  /** 방 기억을 고쳐요. fn(doc) → 새 문서. 서버 값을 먼저 받아(가능하면) 그 위에 고친 뒤 올려요. */
  update(roomId, fn) {
    if (!roomOk(roomId)) return Promise.reject(badRoom());
    const gen = this.gen;
    return this.load(roomId).catch(() => null).then(() => this.#serial(roomId, async () => {
      if (gen !== this.gen) return STALE(roomId);
      const st = { ...this.#readLocal(roomId) };
      delete st.left; // 직접 고칠 때는 한 번 더 올려 봐요(다시 들어온 대화면 그대로 저장)
      const next = cleanMemory(fn(cleanMemory(st.doc, roomId)), roomId);
      return this.#push(roomId, st, next, { gen });
    }));
  }

  /** 봇이 기억한 줄을 더해요(근거 확인은 botTurn 이 함). msg: 그 줄을 기억한 봇 답의 글 번호 */
  async addFromBot(roomId, remembers, { msg = null } = {}) {
    if (!remembers?.length) return [];
    let added = [];
    await this.update(roomId, (doc) => {
      const r = addLines(doc, remembers.map((x) => ({ ...x, msg })), { by: 'bot', now: this.now() });
      added = r.added;
      return r.doc;
    });
    return added;
  }

  /** 주인이 줄을 더하거나(add)·고치거나(edit)·지우거나(remove)·방금 지운 줄을 되살려요(restore, line: 지우기 전 줄). */
  edit(roomId, { op, id = '', text = '', line = null }) {
    return this.update(roomId, (doc) => (op === 'add' ? addLines(doc, [{ text }], { by: 'owner', now: this.now() }).doc
      : op === 'edit' ? editLine(doc, id, text, { now: this.now() })
        : op === 'remove' ? deleteLine(doc, id, { now: this.now() })
          : op === 'restore' && line ? restoreLine(doc, line, { now: this.now() }) : doc));
  }

  /** 방 기억이 있는 대화 목록(서버, 내용 없이 키·판·시각만) */
  async rooms() {
    const r = await this.api('GET', '/api/me/sealed?prefix=botmem:');
    return (r?.items || []).map((x) => ({ roomId: Number(String(x.key).split(':')[1]), rev: x.rev, updatedAt: x.updatedAt })).filter((x) => roomOk(x.roomId));
  }

  /** 서버에 올리지 못하고 이 기기에만 남은 고침을 올려 봐요(비밀번호를 다시 정하기 전에: 그 뒤에는 이 기기의 사본을 열 수 없어요). */
  async flush() {
    const ids = new Set(this.mem.keys());
    for (const { roomId } of await this.rooms()) ids.add(roomId);
    for (const roomId of ids) if (this.#readLocal(roomId).dirty) await this.load(roomId);
  }

  /** 서버에 다시 이어졌을 때: 이 기기에만 남은 고침을 올리고, 끊긴 채 보인 방을 새로 받아요. 할 것이 없으면 서버에 묻지 않아요. */
  async resend() {
    if (!this.me()) return;
    const gen = this.gen;
    const ids = new Set(this.stale);
    for (const [roomId, st] of this.mem) if (st.dirty) ids.add(roomId);
    if (!this.listed) {
      this.listed = true;
      for (const roomId of this.storage?.list?.() || []) if (roomOk(roomId) && this.#readLocal(roomId).dirty) ids.add(roomId);
    }
    for (const roomId of ids) {
      if (gen !== this.gen) return;
      if (this.#readLocal(roomId).left) this.stale.delete(roomId);
      else await this.load(roomId).catch(() => {});
    }
    if (gen === this.gen && !this.stale.size && ![...this.mem.values()].some((st) => st.dirty && !st.left)) this.again.done();
  }

  /** 다른 기기가 바꿨다는 알림(sealed.changed): 그 방을 다시 읽어요(내가 방금 쓴 판이면 넘어감). */
  changed(msg) {
    const m = /^botmem:(\d+)$/.exec(String(msg?.key || ''));
    if (!m) return;
    const roomId = Number(m[1]);
    const st = this.mem.get(roomId);
    if (st && st.baseRev >= Number(msg.rev) && !st.dirty) return;
    this.load(roomId).catch(() => {});
  }

  /** 지금 아는 살아 있는 줄(사본, 서버에 묻지 않음) */
  cached(roomId) {
    return liveLines(this.#readLocal(roomId).doc);
  }

  /** 계정이 바뀌거나 로그아웃: 메모리의 사본을 비워요(기기의 잠긴 사본은 그 계정의 열쇠로만 열림). */
  reset() {
    this.gen += 1;
    this.mem.clear();
    this.queue.clear();
    this.stale.clear();
    this.listed = false;
    this.again.stop();
  }
}
