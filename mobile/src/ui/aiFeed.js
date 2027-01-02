// 내 AI 화면의 상태를 React 밖에서 들고 있는 두 가지(시험에서 가짜 remote 로 바로 돌림).
//   ScopeFeed     한 범위(홈 대화·채널의 내 AI)의 기록·진행·도구 활동. watch 로 보기 시작하고, stream 이벤트를 StreamView 에 이어 붙이다가
//                 놓친 조각이 있으면('stale') 다시 watch. 앱이 앞에 오거나(room 'foreground') 보낼 Mac이 새로 켜지면 다시 구독하고,
//                 오래 열어 두면 Mac이 잊기(30분) 전에 다시 지켜봅니다.
//   ApprovalQueue Mac AI의 승인 대기 목록. approval 이벤트로 더하고 approval_closed 로 빼고, Mac이 다시 켜지거나 앱이 앞에 오면 목록을 다시 받음.
import { StreamView } from '../bridge/remote.js';
import { has as tHas, t as tNow } from '@core/i18n/index.mjs';
import { boardOf } from '@app/lib/aiTasks.js';
import { askFrom, forgetAsk, keepAsks } from './askDraft.js';
import { macsComing } from './macWhy.js';
import { REWATCH_MS, answerLost, askOf, asksOf, mergeEntries, placeByTime, sameScope, scopeApi, settleMine, toolNote, toolNoteBad } from './aiState.js';

// 무엇을 하려는지 Mac 도 모르는 요청(macOnly 'blank'): 옛 폰에는 답할 수 없는 것으로 오지만, 여기서는 [거절]만 받아요(승인은 Mac 도 받지 않음)
export const denyOnly = (a) => (a?.macOnly === 'blank' ? { ...a, macOnly: undefined, canRespond: true, blank: true } : a);
// 옛 Mac(1.0.97 과 그 뒤 개발판)은 봇의 승인 방식을 넓히는 확인도 PC 작업 확인(pcWork)으로 보내요. PC 작업 확인에는 늘 할 일 글만 있고 칸(parts)이 없으니,
// 칸이 있거나 글이 빈 입력("{}")뿐인 것은 그 확인이에요: 새 Mac 이 보내는 모양으로 바꿔 Mac 에서만 답하게 해요
const oldPermission = (a) => (a?.svcBot?.pcWork && (a.parts || String(a.detail ?? '').trim() === '{}')
  ? { ...a, svcBot: { ...a.svcBot, pcWork: undefined, permission: true }, canRespond: false, macOnly: 'settings' } : a);
/** Mac 에서 받은 승인 요청을 이 폰이 그릴 모양으로(온 것도, 목록으로 받은 것도 여기를 지나요) */
export const fromMac = (a) => denyOnly(oldPermission(a));

const message = (e) => (e?.key && tHas(e.key) ? tNow(e.key, e.params) : e && typeof e.message === 'string' && e.message) || tNow('mobile.message.tryLater');
const rid = () => Math.random().toString(36).slice(2, 10);

class Store {
  #subs = new Set();
  subscribe(fn) { this.#subs.add(fn); return () => this.#subs.delete(fn); }
  set(patch) { this.state = { ...this.state, ...patch }; for (const fn of this.#subs) fn(this.state); }
}

// [전체 보기]로 받은 줄(wholes)은 줄인 칸(WHOLE_KEYS)만 바꿔 그려요. 받은 뒤 그 줄이 새로 바뀌면(짧은 줄의 그 칸이 달라지면) 받은 줄은 버려요(shortSig)
export const WHOLE_KEYS = ['text', 'cut', 'parts', 'partsDropped', 'counts', 'steers', 'shown', 'shownFrom', 'hideParts', 'said', 'output', 'quoted', 'quotedCut'];
// 작업 공간 작업 카드 줄(WorkCards.jsx)은 카드의 긴 칸도(답 글·넘긴 방의 글·맡긴 일 결과). 상태·고치던 글(draft·base) 같은 지금 칸은 늘 지금 줄의 것
const WORK_ROWS = new Set(['aitask', 'plan', 'result', 'brief', 'task', 'decision', 'answer']);
const WORK_WHOLE_KEYS = [...WHOLE_KEYS, 'share', 'sources', 'original', 'postedBody', 'context', 'contextMore', 'result', 'edited', 'memo'];
export const wholeKeys = (e) => (WORK_ROWS.has(e?.type) ? WORK_WHOLE_KEYS : WHOLE_KEYS);
export const shortSig = (e) => JSON.stringify(wholeKeys(e).map((k) => e?.[k] ?? null));
const WHOLES_MAX = 20;

export class ScopeFeed extends Store {
  /**
   * @param {{ remote: object, room?: object, scope: object, rewatchMs?: number, timers?: { set: Function, clear: Function } }} o
   */
  constructor({ remote, room = null, scope, rewatchMs = REWATCH_MS, timers = { set: (fn, ms) => setInterval(fn, ms), clear: (t) => clearInterval(t) } }) {
    super();
    this.remote = scope.kind === 'solo' && remote.forTask ? remote.forTask() : remote; // 작업은 만든 Mac 하고만(bridge/remote.js TaskRemote). 채널 작업 공간은 고른 Mac 을 따라가요
    this.room = room;
    this.scope = scope;
    this.api = scopeApi(this.remote, scope);
    this.rewatchMs = rewatchMs;
    this.timers = timers;
    this.view = new StreamView();
    this.loaded = false;
    this.read = null; // 마지막으로 읽은 것 { at: 읽기 시작한 때, mac, full: 지난 기록까지 읽었는지 }. 답을 놓친 요청이 갔는지 견줄 때 써요(aiDraft.js)
    this.reading = null; // 읽는 중인 load { mac, gen, done }
    this.arriving = new Set(); // 하는 중인 읽기마다, 그 읽기를 시작한 뒤 새로 온 줄의 번호들(#came)
    this.gone = new Set(); // 줄로 돌아가 뺀 말의 번호들(#unsaid)
    this.missed = null; // 읽지 못한 뒤로 새로 온 줄의 번호들(그 앞에 빠진 줄이 있을 수 있어, 다음 읽기도 새로 온 줄로 봐요)
    this.from = null; // 보이는 기록의 Mac. 화면에는 늘 이 Mac 의 줄과 진행만 있어요(#turn)
    this.before = ''; // 다시 로그인하기 전의 번호(from 과 같은 기기로 본 것)
    this.running = false;
    this.lastMac = null;
    this.answered = null; // 진행이 끝나기 전에 온 답 줄의 id
    // 입력칸 첨부의 보관(실패 줄과 같은 수명, 입력칸만 다시 그려져도 남게): links 는 실패 줄의 표(tag) → 이어 둔 내용, memo 는 Mac 이 받아 둔 첨부 번호(aiState uploadMemo)
    this.attach = { links: new Map(), memo: null };
    this.pageOf = new Map(); // 기록 줄 번호 → 그 줄을 받은 쪽(cursor, 첫 쪽은 null). 줄의 나머지를 물을 때 Mac 이 그 쪽에서 찾아요(turn.part·turn.entry)
    this.macOf = () => ''; // 지시 번호 → 보낼 Mac(aiDraft.js follow)
    this.heard = () => {}; // 지금 보지 않는 Mac 의 소식(mac, { asked, log }): 화면에 넣지 않고, 그 Mac 으로 보낸 지시가 갔는지만 봐요(aiDraft.js follow)
    this.passed = () => {}; // 화면에서 뺀, 그 Mac 이 받은 내 말(줄, mac)
    this.onAway = () => {}; // 지금 보지 않는 Mac 으로 간 내 말을 화면에서 뺐어요(mac)
    this.gotFar = async () => false; // 다른 Mac 으로 다시 가는 지시를 그 Mac 이 이미 받았는지(번호를 모르는 Mac 만 기록을 읽어 봄, aiDraft.js follow)
    // stale: Mac 이 끊긴 뒤 아직 다시 받지 못함(보이는 진행이 지금 모습인지 모름 → 화면이 고리·시계를 멈춤)
    // extra: 범위 상태(Mac 의 작업판 tasks·한도 기다림 wait, 설계 agent-visibility) · skew: 폰 시계 − Mac 시계(경과를 셀 때 뺌) · heardAt: 마지막 진행 소식
    this.state = blank();
    for (const k of ['load', 'rewatch', 'check', 'loadOlder', 'send', 'stopRun', 'drop', 'dropTag', 'stopTask', 'limitAction', 'steerQueued', 'sendQueued', 'cancelQueued', 'partData', 'loadEntry']) this[k] = this[k].bind(this);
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
        if (!e.entry || !sameScope(e.scope, this.scope)) return;
        if (!this.#here(e.mac)) { this.heard(e.mac, { log: [e.entry] }); return; }
        let entry = e.entry;
        if (entry.gone) { this.#unsaid(entry.id); return; }
        // 걸린 시간을 못 받은 답·멈춘 줄(옛 Mac 이나 멈춤)은 지금 진행의 시계로 채워, 다시 불러와도 접은 줄의 시간이 달라지지 않게 합니다.
        if ((entry.type === 'ai' || entry.type === 'error') && !(Number(entry.took) > 0) && this.view.since && (this.view.live || this.view.parts.length)) entry = { ...entry, took: Math.max(1000, Date.now() - this.view.since) };
        // 차례 번호를 안 보내는 옛 Mac: 지금 진행의 번호로 채워 펼친 목록이 끝나도 이어지게(steerOrder.js foldOf)
        if ((entry.type === 'ai' || entry.type === 'error') && !entry.turn && this.view.streamId && this.view.parts.length) entry = { ...entry, turn: this.view.streamId };
        this.#came([entry]);
        this.set({ entries: settleMine(this.state.entries, entry, !!this.state.asked), notice: '' });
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
        const apart = !!this.before && this.remote.sameMac(this.before) !== this.from; // 이름으로 같은 Mac 이라 봤는데, 알려 준 기기 번호가 다름
        if (apart) this.from = this.before;
        const now = this.remote.mac?.sid || null;
        const lost = !now && !!this.lastMac;
        const back = now && (apart || now !== this.lastMac);
        this.lastMac = now;
        if (lost) this.set({ stale: true });
        if (back && !this.loaded) this.set({ loading: true, problem: '' }); // 아직 한 번도 읽지 못한 대화: Mac 소식이 온 뒤의 첫 읽기도 처음 여는 것처럼(뼈대)
        if (back || (!now && !this.loaded)) this.load(); // 목록을 받았더니 꺼져 있으면 기다리던 첫 읽기를 끝내요
      },
      foreground: () => { if (this.remote.mac) this.load(); },
    };
  }

  #mine(e) { return sameScope(e?.scope, this.scope) && this.#here(e.mac); }
  // 화면에 보이는 Mac 인지. 꺼져 있으면 보이던 기록의 Mac. 읽는 사이 다른 Mac 을 골랐으면 앞 Mac 의 답은 화면에 쓰지 않아요(새 Mac 은 따로 읽어요)
  #here(sid) { return !sid || sid === (this.remote.mac?.sid || this.from); }
  // 끊긴 사이 줄로 돌아간 말: 새로 읽은 줄들(read)의 자리에 있어야 하는데 없는 "진행 중에 보냄" 줄을 빼요. came: 읽는 동안 온 줄
  #still(list, read, came = null) {
    const has = new Set(read.map((e) => e?.id)), from = Math.min(...read.map((e) => Date.parse(e?.at)).filter(Number.isFinite));
    return list.filter((e) => !this.gone.has(e.id) && !(e.steered && !has.has(e.id) && !came?.has(e.id) && Date.parse(e.at) >= from));
  }
  // 다른 Mac 을 보게 됨: 앞 Mac 의 대화와 진행은 바로 가리고 처음 여는 것처럼 읽어요. 내 말은 보내는 중이거나 보내지 못한 것만 남겨요(받은 것은 그 Mac 의 기록에 있어요)
  #turn() {
    const { remote: { mac }, from: was } = this;
    if (!mac || mac.sid === was) return;
    this.from = mac.sid;
    const same = !!was && this.remote.sameMac?.(was) === mac.sid; // 다시 로그인해 번호만 바뀐 같은 Mac
    this.before = same ? was : '';
    if (!was || same) return;
    this.view.reset(null);
    this.answered = null;
    this.loaded = false;
    this.arriving.delete(this.missed);
    this.missed = null;
    const mine = this.state.entries.filter((e) => e.local);
    for (const e of mine) if (e.sent) this.passed(e, was);
    this.set({ ...blank(), entries: mine.filter((e) => !e.sent), turns: (this.state.turns || 0) + 1 });
  }
  // 지금 보지 않는 Mac(to)이 받은, 폰이 그린 줄을 화면에서 빼고 어디로 갔는지 알려요
  #leave(row, to) {
    if (!row) return;
    this.drop(row.id);
    if (this.running) this.onAway(to);
  }
  // 끼워 넣었지만 에이전트가 읽지 않아 줄로 돌아간 말(Mac orchestrator wordUnsay): 그 줄을 빼요
  #unsaid(id) {
    for (const ids of this.arriving) ids.delete(id);
    this.gone.add(id); // 읽는 중이던 기록에 아직 들어 있어도 되살리지 않게
    this.set({ entries: this.state.entries.filter((x) => x.id !== id) });
  }
  // 새로 온 줄을 적어요(붙이기 전에). 위로 올려 받은 옛 쪽(loadOlder)은 여기 적지 않아 제자리에 남아요
  #came(list) { for (const e of list) if (e?.id && !this.state.entries.some((x) => x.id === e.id)) for (const ids of this.arriving) ids.add(e.id); }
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
  #live(parts = this.view.parts.slice()) { return { on: this.view.live, auto: !!this.view.auto, parts, since: this.view.since, dropped: this.view.dropped, droppedIds: this.view.droppedIds || null, streamId: this.view.streamId || null }; }
  #sync() { this.set({ live: this.#live() }); }
  // watch 결과로 진행 칸을 새로 채웁니다. withRecent: 이번 실행에서 주고받은 줄도 바로 합침(처음 불러올 때는 지난 쪽 다음에 합침).
  #snap(snap, withRecent = true) {
    this.view.reset(snap);
    const patch = { live: this.#live(), stale: false, asked: Array.isArray(snap?.asked) ? snap.asked : null, activity: snap?.activity || null, ...queueOf(snap), heardAt: Date.now(), ...extraOf(snap?.extra) };
    if (withRecent && snap?.recent?.length) { this.#came(snap.recent); patch.entries = this.#still(mergeEntries(this.state.entries, snap.recent), snap.recent); }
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
  load() {
    this.#turn();
    const [mac, gen] = [this.remote.mac?.sid || '', this.remote.macGen];
    if (this.reading?.mac === mac && this.reading.gen === gen) return this.reading.done; // 같은 읽기를 겹쳐 하지 않아요
    const now = { mac, gen };
    now.done = this.#load().finally(() => { if (this.reading === now) this.reading = null; });
    this.reading = now;
    return now.done;
  }
  async #load() {
    if (!this.remote.mac) { this.set({ loading: !this.loaded && macsComing(this.remote) }); return; } // 내 Mac 목록을 받기 전이면 꺼진 것이 아니라 아직 읽는 중이에요
    const read = { at: Date.now(), mac: this.remote.mac.sid };
    const ids = new Set(this.missed); // 읽기 시작한 뒤에 온 줄(앞의 읽기가 실패했으면 그때부터)
    this.arriving.add(ids);
    try { // 실패 글은 읽고 나서 지워요(다시 읽는 동안 그 줄이 사라졌다 돌아오지 않게)
      const snap = await this.api.watch();
      if (!this.running) return;
      if (!this.#here(read.mac)) { this.heard(read.mac, { asked: snap?.asked, log: snap?.recent }); return; }
      this.read = read;
      this.#snap(snap, false);
      const page = await this.api.history(null);
      if (!this.running) return;
      if (!this.#here(read.mac)) { this.heard(read.mac, { log: page?.entries }); return; }
      const [log, recent] = [page?.entries || [], snap?.recent || []];
      for (const e of log) if (e?.id != null) this.pageOf.set(String(e.id), null);
      if (log.length || recent.length || snap?.live) this.remote.foundOn?.(read.mac);
      const now = this.state.entries;
      const came = now.filter((e) => !e.local && ids.has(e.id)); // 늦게 온 쪽에는 없을 수 있어 견줄 때 빼고, 지우지 않고 끝에 둬요
      const was = new Set(now.filter((e) => !e.local && !ids.has(e.id)).map((e) => e.id));
      // 끊긴 사이 한 쪽 넘게 쌓였으면 이어지지 않아요: 새 쪽부터 다시 보이고 사이는 위로 올려 불러와요(말없이 빠지지 않게)
      const fresh = !was.size || (log.length > 0 && ![...log, ...recent].some((e) => was.has(e.id))); // 보이던 줄 없이 새로 그림: 폰이 그린 줄은 보낸 때의 자리에
      const merged = mergeEntries(mergeEntries(fresh ? now.filter((e) => e.local) : came.length ? now.filter((e) => !came.includes(e)) : now, log), recent);
      const entries = came.length ? mergeEntries(merged, came.map((e) => ({ ...e, ...merged.find((x) => x.id === e.id) }))) : merged;
      const shown = this.#still(entries, [...log, ...recent], ids);
      const patch = { read: true, problem: '', entries: fresh || came.length ? placeByTime(shown.filter((e) => !e.local), shown.filter((e) => e.local), this.state.skew) : shown };
      if (!this.loaded || fresh) patch.cursor = page?.cursor ?? null;
      this.loaded = true;
      this.arriving.delete(this.missed);
      this.missed = null;
      this.read = { ...read, full: true };
      this.set(patch);
    } catch (e) {
      if (this.running && this.#here(read.mac)) {
        this.arriving.delete(this.missed);
        this.arriving.add(this.missed = new Set([...(this.missed || []), ...ids]));
        this.set({ problem: message(e) });
      }
    } finally {
      this.arriving.delete(ids);
      if (this.running && this.#here(read.mac)) this.set({ loading: false });
    }
  }

  /** 다시 지켜보기(놓친 조각이 있을 때·오래 열어 둘 때): 지금 진행 전체를 새로 받습니다. */
  async rewatch() {
    if (!this.remote.mac || !this.running) return;
    const read = { at: Date.now(), mac: this.remote.mac.sid };
    try {
      const snap = await this.api.watch();
      if (!this.running) return;
      if (!this.#here(read.mac)) { this.heard(read.mac, { asked: snap?.asked, log: snap?.recent }); return; }
      this.read = read;
      this.#snap(snap);
    } catch { /* 다음 이벤트·앞으로 올 때 다시 */ }
  }

  /** 지금 보지 않는 Mac(to)의 이 범위 기록 한 쪽. 읽지 못하면 null */
  async logOf(to) {
    try { return (await this.api.history(null, to))?.entries || []; } catch { return null; }
  }

  /** 답을 놓친 요청이 갔는지 물어요: 받은 번호를 알려 주는 Mac 이면 지금 모습만, 옛 Mac 이거나 글로 견줄 것이 있으면(log) 기록까지 읽어요. */
  check(log = false) { return this.reading?.done || (this.state.asked && !log ? this.rewatch() : this.load()); }

  /** 위로 올려 지난 기록 한 쪽 더. place: 줄을 위에 붙이기 바로 앞에 불러요(화면이 보던 자리를 재게). still: 받은 뒤 넘기던 것이 멈추기를 기다려요(setTop.js stopped) */
  async loadOlder(place = () => {}, still = () => {}) {
    const { state: { cursor }, from } = this;
    if (!cursor || !this.#here(from)) return false; // 다른 Mac 을 막 골랐으면 그 Mac 의 기록을 읽은 뒤에
    const page = await this.api.history(cursor);
    await still();
    if (this.state.cursor !== cursor || this.from !== from || !this.#here(from)) return false; // 그사이 새 쪽부터 다시 보이게 됨(load)
    if (page?.entries?.length) place();
    for (const e of page?.entries || []) if (e?.id != null && !this.pageOf.has(String(e.id))) this.pageOf.set(String(e.id), cursor);
    this.set({ entries: mergeEntries(this.state.entries, page?.entries || [], { before: true }), cursor: page?.cursor ?? null });
    return true;
  }

  /**
   * 보내기: 내 말을 먼저 '보내는 중'으로 그리고, Mac이 기록에 남긴 내 말이 오면 그 줄로 바꿉니다.
   * att: 옛 그림 한 장 { name, bytes }, 또는 { image } · { files, onProgress, onUploaded, batch }(새 Mac 의 여러 파일, remote.solo.send·room.ask 와 같은 모양)
   */
  async send(text, att = null, tag = '') {
    const o = att?.bytes ? { image: att } : att || {};
    const shown = [...(o.image ? [{ name: o.image.name, image: true, blob: new Blob([o.image.bytes]) }] : []), ...(o.files || []).map((f) => ({ name: f.name, image: !!f.image, ...(f.image && f.blob ? { blob: f.blob } : {}) }))]; // blob: 내 말풍선의 작은 사진(이 폰에 있는 것 그대로)
    // tag: 입력칸이 이 지시에 붙인 번호(Mac 에도 askId 로 보내 두 번 일하지 않게 함. 실패 줄의 [다시 보내기]가 그 내용을 입력칸에서 그대로 다시 보내게, dropTag)
    const local = { id: `local-${Date.now()}-${rid()}`, type: 'me', text, local: true, at: new Date().toISOString(), ...(shown.length ? { files: shown } : {}), ...(o.tiles ? { tiles: true } : {}), ...(tag ? { tag } : {}) };
    this.set({ entries: [...this.state.entries, local], notice: '' });
    const mark = (patch) => this.set({ entries: this.state.entries.map((x) => (x.id === local.id ? { ...x, ...patch } : x)) });
    try {
      const to = (tag && this.macOf(tag)) || this.remote.mac?.sid || ''; // 이 지시가 가는 Mac(aiDraft.js asking). 다시 보낼 때는 지금 보는 Mac 이 아닐 수 있고, 그러면 하는 일에 끼워 넣지 않아요
      const away = !!to && to !== this.remote.mac?.sid;
      const r = away && await this.gotFar(tag) ? { known: true } : await this.api.send(text, tag ? { ...o, askId: tag, ...(away ? { to, now: false } : {}) } : o);
      // Mac 은 이 범위로 보낸 것이 성공하면(첨부 없는 보내기도) 이 폰이 받아 두고 보내지 않은 파일을 모두 지워요(remoteAi room.ask·solo.send):
      // 폰도 받은 번호를 잊어, 실패 줄을 다시 보낼 때 지워진 번호로 거절되지 않고 파일을 다시 올리게 해요
      this.attach.memo = null;
      if (!this.#here(to)) { // 답이 온 지금 다른 Mac 을 보고 있음: 진짜 줄은 받은 Mac 의 기록에 있어요
        const row = this.state.entries.find((x) => x.id === local.id);
        if (row && !r?.known) this.passed(row, to);
        this.#leave(row, to);
        return { ...r, steered: false };
      }
      if (r?.known) { // 앞서 답만 끊겼고 Mac 은 이미 받은 지시: 다시 일하지 않았고, 남은 기록 줄이 있으면 그것으로 바꿔요
        const rest = this.state.entries.filter((x) => x.id !== local.id);
        if (r.entry) this.#came([r.entry]);
        this.set({ entries: r.entry ? settleMine(this.state.entries, r.entry, true) : rest });
        if (!r.entry) void this.load();
      } else mark({ sent: true });
      return r; // { steered: true }(지금 하는 일에 끼워 넣음) · { queued: true }
    } catch (e) {
      if (e?.code === 'cancelled') this.drop(local.id); // 물음에서 취소함: 실패 줄 없이 부른 쪽이 글을 입력칸에 되돌려요
      else mark({ failed: e?.file ? tNow('mobile.aiParts.fileSendFailed', { name: e.file, reason: message(e) }) : message(e), failedCode: e?.code || '', ...(tag && answerLost(e) ? { back: true } : {}) }); // back: 갔는지 아직 모름(aiDraft.js 가 확인해요)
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

  /** 멈춘 뒤 보류된 요청(queueItems 의 held) 보내기 → 보냈는지. 그사이 보냈거나 취소했으면 false(새 대기 줄이 곧 와요) */
  async sendQueued(id) { return (await this.api.sendQueued(id))?.sent === true; }

  /** 대기 줄의 요청 취소(queueId 를 싣는 Mac). id: 펼친 줄에서 누른 요청, 없으면 첫 요청 → { cancelled, text: 돌려받은 글, files: 돌려받은 첨부 [{ id, name, size, image }], tag: 이 폰이 보낸 지시의 번호 }. 보내며 미리 그린 말풍선도 함께 거둬요(Mac 기록에는 없는 글) */
  async cancelQueued(id = '') {
    const r = await this.api.cancelQueued(id || this.state.queueId);
    if (r?.cancelled === true && (r.text || r.files?.length || r.askId)) { // 셋 다 없으면 Mac 의 질문 카드로 다시 묻는 가린 답(이 폰이 보낸 글이 아님)
      const mine = this.state.entries.find((x) => x.local && x.sent && !x.failed && (r.askId && x.tag ? x.tag === r.askId : x.text === r.text));
      if (mine) this.drop(mine.id);
    }
    return { cancelled: r?.cancelled === true, text: typeof r?.text === 'string' ? r.text : '', files: Array.isArray(r?.files) ? r.files : [], tag: r?.askId || '' };
  }

  stopRun() { return this.api.stop(); }
  /** 한 일의 나머지(Mac turn.part): at 은 기록 줄 { entry } 또는 도는 차례 { stream }, o: { full } */
  partData(at, id, o) {
    const place = at?.task ? { task: at.task } : at?.stream ? { stream: at.stream } : { entry: at?.entry, cursor: this.pageOf.get(String(at?.entry)) || null };
    return this.api.part(place, id, o);
  }
  /** 기록 줄 하나 전체(Mac turn.entry, [전체 보기]): 받으면 그 줄을 받은 것으로 바꿔 그려요(wholes). 지워졌거나 옛 Mac 이면 던져요 */
  async loadEntry(id) {
    const from = this.from;
    const e = await this.api.entry(String(id), this.pageOf.get(String(id)) || null);
    if (!e || this.from !== from) return false;
    const now = this.state.entries.find((x) => String(x?.id) === String(id));
    const wholes = new Map(this.state.wholes);
    wholes.delete(String(id));
    wholes.set(String(id), { of: shortSig(now), e });
    while (wholes.size > WHOLES_MAX) wholes.delete(wholes.keys().next().value);
    this.set({ wholes });
    return true;
  }
  /** 백그라운드 작업 하나 멈추기(옛 Mac 이면 bad_op: 화면이 단추를 숨김) */
  async stopTask(id) {
    try { return await this.api.stopTask(id); } catch (e) { if (e?.code === 'bad_op') this.set({ noTaskStop: true }); throw e; }
  }
  /** 한도 기다림 카드의 단추: cancel·now·accept·drop */
  async limitAction(action) {
    try { return await this.api.limitAction(action); } catch (e) { if (e?.code === 'bad_op') this.set({ noLimitAction: true }); throw e; }
  }
  /** 보내는 중인 지시(tag)를 지금 보지 않는 Mac(to)이 받은 것을 답보다 먼저 알았어요 */
  left(tag, to) { this.#leave(this.state.entries.find((x) => x.local && !x.failed && x.tag === tag), to); }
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

// suggestion: Claude 가 낸 다음 요청 제안(입력칸 위 칩) · goal: Codex 목표 { objective, status }(목표 줄). Mac AiChat 과 같은 것
const goalOf = (x) => ({
  ...(typeof x.suggestion === 'string' && x.suggestion.trim() ? { suggestion: x.suggestion.trim().slice(0, 500) } : {}),
  ...(x.goal && typeof x.goal === 'object' && typeof x.goal.objective === 'string' && x.goal.objective.trim() ? { goal: { objective: x.goal.objective.slice(0, 2000), status: typeof x.goal.status === 'string' ? x.goal.status : '' } } : {}),
});
/**
 * Mac 이 보낸 범위 상태(slimExtra) → 화면 상태 조각. 없으면(옛 Mac·빈 상태) 작업판·카드를 비웁니다.
 * known: 작업판을 받았는지(ACP 처럼 작업판을 주지 않는 플랫폼은 없음 → feedBoard 가 '모름'으로 봄).
 * skew: 받은 때 폰 시계 − 보낸 때 Mac 시계(at). 작업판의 시각은 Mac 시계라 경과를 셀 때 폰 시계에서 이만큼 뺍니다.
 */
export function extraOf(extra) {
  const x = extra && typeof extra === 'object' ? extra : {};
  // steer: 지금 끼워 넣을 수 있는지('now'·'plan', 새 Mac). 없으면 일하는 중 보낸 말은 끝난 뒤 보내요. steerAi: 지금 통로의 플랫폼(대기 요청의 queueAi 와 견줌)
  const steerAi = typeof x.steerAi === 'string' && x.steerAi ? { steerAi: x.steerAi.slice(0, 40) } : {};
  return { extra: { tasks: Array.isArray(x.tasks) ? x.tasks : [], ...(Array.isArray(x.tasks) ? { known: true } : {}), wait: x.wait && typeof x.wait === 'object' && typeof x.wait.state === 'string' ? x.wait : null, ...(x.steer === 'now' || x.steer === 'plan' ? { steer: x.steer, ...steerAi } : {}), ...(x.modeLater === true ? { modeLater: true } : {}), ...goalOf(x) }, skew: Number(x.at) > 0 ? Date.now() - Number(x.at) : 0 };
}
/** 화면이 쓰는 작업판(번호 → 줄, 모르면 null). 도는지·끝났는지를 Mac 과 같은 규칙 하나(boardOf)로 봐요. s: ScopeFeed 의 상태 */
export const feedBoard = (s) => boardOf({ streamId: s.live.on ? s.live.streamId || 'live' : null, extra: s.extra.known ? s.extra : null });
/** 대기 요청 수와 첫 요청을 지금 끼워 넣을 수 있는지(watch 결과·queue 이벤트, Mac remoteAi queueView) */
// queueNext: 끼워 넣을 수 있는 첫 요청의 번호(새 Mac). queue.steer 에 실어 보내요. queueAi: 그 요청을 받을 플랫폼(옛 Mac 은 없어 '' → 견주지 않음)
// queueHeld: 멈춘 뒤 보류된 요청의 수([보내기]를 눌러야 감). 옛 Mac 은 알려 주지 않아 0
// queueItems: 둘 이상이거나 보류된 것이 있을 때 요청마다의 글(앞부분)과 번호(보내기·취소용). 그 밖이거나 옛 Mac 이면 빈 것
const NO_ITEMS = [];
/** 아직 읽지 않은 대화. read: 기록을 한 번이라도 읽었는지(읽지 못했을 뿐인 대화를 '새 작업'으로 그리지 않게) */
const blank = () => ({ entries: [], cursor: null, read: false, loading: true, problem: '', live: { on: false, auto: false, parts: [], since: 0, dropped: 0 }, stale: false, asked: null, activity: null, queued: 0, queueHeld: 0, queueSteer: false, queueNext: '', queueAi: '', queueId: '', queueItems: NO_ITEMS, notice: '', extra: { tasks: [], wait: null }, skew: 0, heardAt: 0, noTaskStop: false, noLimitAction: false, wholes: new Map() });
export const queueOf = (v) => ({ queued: Number(v?.queued) || 0, queueHeld: Number(v?.held) || 0, queueSteer: v?.queueSteer === true, queueNext: typeof v?.queueNext === 'string' ? v.queueNext.slice(0, 64) : '', queueAi: typeof v?.queueAi === 'string' ? v.queueAi.slice(0, 40) : '', queueId: typeof v?.queueId === 'string' ? v.queueId.slice(0, 64) : '', queueItems: Array.isArray(v?.items) ? v.items.slice(0, 10).map((q) => ({ id: typeof q?.id === 'string' ? q.id.slice(0, 64) : '', text: String(q?.text ?? '').slice(0, 80), files: Number(q?.files) || 0, ...(q?.held === true ? { held: true } : {}) })) : NO_ITEMS });

const byId = (a, b) => a.id - b.id;
// timeout 은 옛 Mac(승인 카드가 10분 뒤 끝나던 판)이 보낸 까닭에만 와요. 지금 Mac 은 기한이 없어 abort·answered 만 보내요.
const CLOSED = { timeout: 'mobile.aiState.closedTimeout', abort: 'mobile.aiState.closedAbort', answered: 'mobile.aiState.closedAnswered' };

export class ApprovalQueue extends Store {
  /** onMac: 요청을 보내는 Mac(sid, 꺼졌으면 null)이 정해지거나 바뀔 때마다. 새 Mac 의 목록을 받기 전에 불러요
   * @param {{ remote: object, room?: object, toast?: (text: string, tone?: string) => void, onNew?: Function, onMac?: (sid: string|null) => void }} o */
  constructor({ remote, room = null, toast = () => {}, onNew = () => {}, onMac = () => {} }) {
    super();
    this.remote = remote;
    this.room = room;
    this.toast = toast;
    this.onNew = onNew;
    this.onMac = onMac;
    this.mine = new Set(); // 이 폰에서 답한 요청(닫힘 알림을 띄우지 않음)
    this.halts = new Map(); // 이 폰에서 누른 멈추기 하나하나: scope → 멈춰서 닫힐 요청 번호들. Mac 의 답을 기다리는 동안은 null(그사이 온 요청도 함께 닫힘)
    this.saying = new Set(); // 이 폰에서 보낸 말 하나하나 { scope, send, ids: 그 말로 닫힐 수 있는 요청 번호들. Mac 의 답을 기다리는 동안은 null }
    this.running = false;
    this.lastMac = null;
    this.macGeneration = 0;
    this.refreshing = null;
    this.state = { list: [], openId: null };
    for (const k of ['refresh', 'respond', 'open', 'close']) this[k] = this[k].bind(this);
    this.on = {
      approval: (d) => {
        const a = fromMac(d?.approval);
        if (!a || !Number.isSafeInteger(a.id)) return;
        askFrom(a, d.mac || this.remote.mac?.sid);
        this.refreshing?.set(a.id, a);
        const known = this.state.list.some((x) => x.id === a.id);
        this.set({ list: [...this.state.list.filter((x) => x.id !== a.id), a].sort(byId) }); // 시트는 저절로 열지 않아요: 글을 쓰던 손가락이 [이번만 승인]을 누르지 않게 카드·띠로만 알려요
        if (!known) this.onNew(a); // 떠 있는 카드의 내용만 바뀜(계획 카드의 승인 방식)
      },
      approval_closed: ({ id, reason, said, mac } = {}) => {
        this.refreshing?.set(id, null);
        const closed = this.state.list.find((x) => x.id === id);
        forgetAsk(mac || this.remote.mac?.sid, id, closed);
        const bot = !!closed?.svcBot;
        const halted = this.#halted(id) && reason === 'abort'; // 멈추기를 눌렀어도 다른 곳에서 답한 것은 알려요
        const typed = said === true && this.#said(id); // 이 폰에서 보낸 말(계획에 고칠 점)로 닫힘
        const other = this.state.openId != null && this.state.openId !== id; // 다른 요청의 시트를 보는 중이면 알림이 제목을 가리지 않게 조용히
        this.set({ list: this.state.list.filter((x) => x.id !== id), openId: this.state.openId === id ? null : this.state.openId });
        this.#dropAlert(closed);
        if (this.mine.delete(id) || halted || typed || other) return;
        if (CLOSED[reason]) this.toast(tNow(bot && reason === 'abort' ? 'mobile.aiState.closedBot' : CLOSED[reason]), 'info');
      },
      far_approval_closed: ({ id, mac } = {}) => forgetAsk(mac, id), // 지금 보지 않는 Mac 의 질문이 끝남
      // 이 폰에서 멈춘 일의 요청은 내가 닫은 것이에요. 멈춘 것이 없었으면 없던 일로 해요
      stopping: ({ scope, on, stopped } = {}) => {
        const ids = on ? null : this.#asksIn(scope);
        if (on || (stopped && ids.size)) this.halts.set(scope, ids);
        else this.halts.delete(scope);
      },
      // 이 폰에서 보낸 말. 가지 않았거나(ok 아님) 기다리는 요청이 없었으면 잊어요
      saying: ({ scope, send, on, ok } = {}) => {
        if (on) { this.saying.add({ scope, send, ids: null }); return; }
        const row = [...this.saying].find((x) => x.send === send);
        if (!row) return; // 이미 카드를 닫음
        row.ids = this.#asksIn(scope);
        if (!ok || !row.ids.size) this.saying.delete(row);
      },
      macs: () => {
        const now = this.remote.mac?.sid || null;
        if (now === this.lastMac) return;
        this.lastMac = now;
        this.clearMac();
        this.onMac(now);
        if (now) this.refresh();
      },
    };
  }

  /** 어디서 답했든 그 서비스 봇의 확인이 더 없으면, 알림 센터에 남은 그 봇의 알림도 지워요 */
  #dropAlert(a) {
    const botId = a?.svcBot?.botId;
    if (botId && !this.state.list.some((x) => x.svcBot?.botId === botId)) this.room?.badge?.clearBot?.(botId);
  }

  #asksIn(scope) {
    return new Set(asksOf(this.state.list, scope).filter((a) => !scope.runId || a.svcBot?.runId === scope.runId).map((a) => a.id));
  }

  /** 목록에서 빼기 전에 물어요: 이 폰에서 멈춘 일의 요청인지 */
  #halted(id) {
    let mine = false;
    for (const [scope, ids] of this.halts) {
      if (!(ids || this.#asksIn(scope)).has(id)) continue;
      mine = true;
      if (ids?.delete(id) && !ids.size) this.halts.delete(scope);
    }
    return mine;
  }

  /** 목록에서 빼기 전에 물어요: 이 폰에서 보낸 말이 닫은 요청인지. 말 하나는 카드 하나만 닫아요 */
  #said(id) {
    const row = [...this.saying].find((x) => (x.ids || this.#asksIn(x.scope)).has(id));
    return !!row && this.saying.delete(row);
  }

  start() {
    if (this.running) return;
    this.running = true;
    for (const ev of Object.keys(this.on)) this.remote.on(ev, this.on[ev]);
    this.room?.on?.('foreground', this.refresh);
    this.lastMac = this.remote.mac?.sid || null;
    this.onMac(this.lastMac);
    this.refresh();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    for (const ev of Object.keys(this.on)) this.remote.off(ev, this.on[ev]);
    this.room?.off?.('foreground', this.refresh);
    this.clearMac();
    this.onMac(null);
  }

  clearMac() {
    this.macGeneration++;
    this.refreshing = null;
    this.mine.clear();
    this.halts.clear();
    this.saying.clear();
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
    const { sid } = this.remote.mac;
    try {
      const items = ((await this.remote.approvals.list()) || []).map((a) => askFrom(fromMac(a), sid));
      if (this.refreshing !== changes) return;
      const pending = new Map(items.map(item => [item.id, item]));
      for (const [id, item] of changes) {
        if (item) pending.set(id, item);
        else pending.delete(id);
      }
      const list = [...pending.values()].sort(byId);
      keepAsks(sid, list);
      const gone = this.state.list.filter((x) => !pending.has(x.id)); // 앱이 뒤에 있는 동안 다른 기기에서 답한 것
      this.set({ list, openId: list.some((x) => x.id === this.state.openId) ? this.state.openId : null });
      for (const a of gone) this.#dropAlert(a);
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

  /** 답하기. 이미 다른 곳에서 답했으면(answered) 알리고 목록에서 뺍니다. 그 밖의 실패는 던집니다(시트가 보여 줌). 다음 요청은 저절로 열지 않아요. */
  async respond(shown, answer) {
    const a = askOf(shown); // 카드는 이름을 붙인 사본을 보일 수 있어요. 그사이 바뀐 요청이면 목록에 없는 옛 것이라 보내지 않아요
    const sid = this.lastMac;
    const generation = this.macGeneration;
    if (!sid || !this.state.list.includes(a)) {
      throw Object.assign(new Error(tNow('mobile.aiState.macChanged')), { code: 'mac_changed' });
    }
    this.mine.add(a.id);
    let accepted = true;
    try {
      await this.remote.approvals.respond(a.id, answer, sid, a);
      forgetAsk(sid, a.id, a);
    } catch (e) {
      if (generation !== this.macGeneration) return false;
      if (e?.code === 'consent_declined') { this.mine.delete(a.id); return false; } // 보내지 않기로 했어요: 고른 답을 둔 채 그대로
      if (e?.code === 'changed') { this.mine.delete(a.id); throw Object.assign(new Error(tNow('main.app.planChanged')), { code: 'changed' }); } // 계획 카드의 방식이 막 바뀜: 새 카드가 와 있어요
      if (e?.code !== 'answered') { this.mine.delete(a.id); throw e; }
      accepted = false;
      forgetAsk(sid, a.id, a);
      this.toast(tNow('mobile.aiState.handled'), 'info');
    }
    if (generation !== this.macGeneration) return false;
    this.refreshing?.set(a.id, null);
    const list = this.state.list.filter((x) => x.id !== a.id);
    this.set({ list, openId: null }); // 다음 요청은 [다음 요청 보기]를 눌러 열어요
    this.#dropAlert(a);
    return accepted;
  }
}
