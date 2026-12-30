// 북마크를 내 모든 기기가 함께 쓰게 맞춰요(Mac electron/bookmarks.mjs · 폰 bridge/bookmarks.js 가 함께 씀, 서버 쪽 규칙은 server/src/bookmarks.js).
// 기기에는 글 번호만 있고, 서버로도 번호와 누른 때("누른 지 얼마나 됐는지"와, 재 둔 서버 시계로 적은 때)만 보내요.
//
// 기기에 적는 줄 { roomId, messageId, threadId, at?, up?, off?, said?, hid? }(새것이 앞)
//   at   서버와 맞춘 때(서버 시계). 없으면 서버가 모르는 줄. 뺀 것을 알고 다시 넣은 줄이면 그 뺀 때예요
//   up   이 기기에서 누르고 아직 서버의 답을 못 받은 때(이 기기 시계)
//   off  뺐는데 아직 올리지 못함(화면에는 없음)
//   said 보낸 것 가운데 가장 늦게 누른 때(서버 시계). 서버의 때(at)가 이것보다 뒤가 아니면 내가 보낸 것이에요. 넣은 것이 닿았는데 답을 잃고 그사이 뺐을 때 내가 앞서 넣은 것을 다른 기기 것으로 보지 않고, 다른 기기 것을 내 것으로 보지도 않아요
//   hid  이 기기의 목록에서만 뺌(나간 채널의 사본을 지울 때, hide)
//   at 도 up 도 없는 줄은 함께 쓰기 전부터 이 기기에 있던 것이에요. 서버에 없을 때만 더해지고, 다른 기기에서 뺐으면 여기서도 빠져요.
// at 이 있는데 서버 목록에 없으면 다른 기기에서 뺐거나 서버의 자료를 사본으로 되돌린 것이에요. 그 때(at)로 다시 물어, 그 뒤에 뺐으면 빼고 서버가 모르면 차례 그대로 되살려요.
//
// 누르면 기기에 바로 적고(끊겨 있어도) 뒤에서 올려요. 연결될 때마다 전체를 받아 맞춘 뒤 못 올린 것을 올려요.
// 기기가 가득 차 적지 못해도(write 가 던지거나 false) 멈추지 않고 올려요. 적지 못한 목록은 앱을 끌 때까지 저장소가 들고 있고(read 가 돌려줌), 올리지도 못하면 onLost 로 한 번 알려요.
// 주고받는 사이에 온 알림(bookmarks.changed)은 모아 두었다가 답을 얹은 뒤에 얹어요. 서버의 때(at)는 줄마다 늘 앞으로만 가서, 큰 쪽이 나중 것이에요.
import { isAhead } from './settings.mjs';
import { chosenAt, clockSteady, heardClock, learnClock, readClock, relearn } from './settingsSync.mjs';
import { createRetry } from './settingsWriter.mjs';

export const BOOKMARKS_PATH = '/api/me/bookmarks';
const PER_REQUEST = 200;
const GONE_MAX = 200;

const id = (v) => Number.isSafeInteger(v) && v > 0;
const time = (v) => Number.isFinite(v) && v > 0;
const keyOf = (r) => `${r.roomId}:${r.messageId}`;
const pressed = (r) => r.up !== undefined;
const old = (r) => r.up === undefined && r.at === undefined;

/** 기기에 적힌 줄 읽기(모양이 틀린 줄은 버림) */
export function bookmarkRows(saved) {
  if (!Array.isArray(saved)) return [];
  return saved.filter((r) => id(r?.roomId) && id(r.messageId)).map((r) => ({
    roomId: r.roomId, messageId: r.messageId, threadId: id(r.threadId) ? r.threadId : null,
    ...(time(r.at) ? { at: r.at } : {}), ...(time(r.up) ? { up: r.up } : {}), ...(r.off === true && time(r.up) ? { off: true } : {}), ...(time(r.said) && time(r.up) ? { said: r.said } : {}), ...(r.hid === true ? { hid: true } : {}),
  }));
}
/** 서버가 아직 모르는 줄인지(이 기기를 지우면 사라짐) */
export const unsentBookmark = (r) => pressed(r) || old(r);
/** 화면에 보일 북마크(번호만) */
export const shownBookmarks = (rows) => rows.filter((r) => !r.off && !r.hid).map(({ roomId, messageId, threadId }) => ({ roomId, messageId, threadId }));

// 이 기기에서 방금 누른 것 → 서버의 때 → 전부터 있던 것(적힌 차례 그대로)
const ordered = (rows) => rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => (b.up || 0) - (a.up || 0) || (b.at || 0) - (a.at || 0) || (old(a) || old(b) ? 0 : b.messageId - a.messageId) || i - j).map(([r]) => r);
const synced = (row, at) => ({ roomId: row.roomId, messageId: row.messageId, threadId: row.threadId ?? null, at, ...(row.hid && at <= (row.at ?? at) ? { hid: true } : {}) });

export class BookmarkSync {
  /**
   * @param {{ read: (scope: string) => any, write: (scope: string, rows: object[]) => boolean | void, api: (method: string, path: string, body?: object) => Promise<any>,
   *           saved?: () => boolean, scope: () => string, online: () => boolean, onChange?: (refs: object[]) => void, onLost?: (why?: Error) => void, now?: () => number, tick?: () => number, waits?: number[] }} o
   *   scope: 지금 계정의 자리(서버·사람, 로그인 전이면 ''). onChange: 다른 기기에서 바뀌어 보이는 것이 달라짐(내가 누른 것은 부른 쪽이 앎) · onLost: 누른 것을 올리지도 적지도 못해 앱을 끄면 사라짐(누른 글마다 한 번) · tick: 시계를 맞춰도 바뀌지 않는 시계
   */
  constructor({ read, write, saved, api, scope, online, onChange = () => {}, onLost = () => {}, now = Date.now, tick = () => performance.now(), waits }) {
    Object.assign(this, { read, write, saved, api, scope, online, onChange, onLost, now, tick });
    this.state = null;
    this.retry = createRetry(() => { void this.sync(); }, waits);
  }

  rows(scope = this.scope()) { return scope ? bookmarkRows(this.read(scope)) : []; }
  refs() { return shownBookmarks(this.rows()); }

  // 계정마다 따로: 앞 계정에서 늦게 온 답은 그 계정의 상태(state)가 바뀐 것을 보고 버려요
  #here() {
    const scope = this.scope();
    if (!scope) return null;
    if (this.state?.scope !== scope) { this.retry.stop(); this.state = { scope, busy: false, again: false, fresh: false, none: false, heard: [], full: new Set(), lost: new Set(), kept: true, loose: new Map(), clock: null, gone: new Map() }; } // clock: 재 둔 서버 시계(settingsSync.mjs learnClock), gone: 요즘 빠진 글 → 서버에 적힌 뺀 때, kept: 마지막 목록을 기기에 적었는지(못 적은 까닭은 why), loose: 눌렀는데 적지 못한 글(글 → 알렸는지), full: 자리가 없어 서버가 받지 않은 줄, lost: 서버 목록에 없어 다시 물을 줄
    return this.state;
  }

  #save(s, rows, tell) {
    const before = tell && JSON.stringify(shownBookmarks(this.rows(s.scope)));
    try { s.kept = this.write(s.scope, rows) !== false; } catch (e) { s.kept = false; s.why = e; }
    if (s.kept) s.loose.clear();
    const refs = shownBookmarks(rows);
    if (tell && JSON.stringify(refs) !== before) this.onChange(refs);
    return refs;
  }

  // 글을 확인하는 사이(up 에 누름), 그 뒤에 뺀 것이 이미 맞춰졌는지. 올려도 서버가 받지 않을 것이라(server/src/bookmarks.js 와 같은 셈) 더하면 잠깐 보였다 사라져요
  #beaten(s, key, up) {
    const at = s.gone.get(key), now = this.now();
    return at !== undefined && clockSteady(s.clock, now, this.tick()) && up + s.clock.skew <= at && !isAhead(at, now + s.clock.skew);
  }
  // 빠진 글의 뺀 때를 기억해요
  #gone(s, key, at) {
    const last = Math.max(at, s.gone.get(key) || 0);
    s.gone.delete(key);
    s.gone.set(key, last);
    if (s.gone.size > GONE_MAX) s.gone.delete(s.gone.keys().next().value);
  }

  /** 누른 순간(up)과 그때 못 올리고 있던 앞의 것(last), 그때 알던 뺀 때(seen). 넣기는 글을 확인한 뒤에 적으니, 누르자마자 재 두었다가 set 에 건네요: 확인을 기다리는 사이 나중에 누른 것을 이기지 않게 */
  press(roomId, messageId) { const row = this.rows().find((r) => r.roomId === roomId && r.messageId === messageId); return { up: this.now(), last: row?.up, seen: this.#here()?.gone.get(keyOf({ roomId, messageId })) }; }

  /** 넣기·빼기: 기기에 바로 적고 뒤에서 올려요. 남은 목록을 돌려줘요. press: 누른 순간(없으면 지금) */
  set(roomId, messageId, on, threadId = null, press = this.press(roomId, messageId)) {
    const s = this.#here();
    if (!s) return [];
    const rows = this.rows(s.scope), row = rows.find((r) => r.roomId === roomId && r.messageId === messageId);
    if ((!on && (!row || row.off)) || (row?.up !== undefined && row.up !== press.last)) return shownBookmarks(rows); // 뒤엣것: 글을 확인하는 사이 이 기기에서 또 누름
    // 뺀 것을 알고 다시 넣음(seen): 그 때를 바탕(at)으로 보내면 서버가 늘 받아요. 때를 견주면, 서버 시계가 조금 뒤로 간 바로 뒤에는 방금 뺀 것에 져서 사라져요
    if (on && !row && s.gone.get(keyOf({ roomId, messageId })) !== press.seen && this.#beaten(s, keyOf({ roomId, messageId }), press.up)) return shownBookmarks(rows);
    const at = row ? row.at : press.seen;
    const next = { roomId, messageId, threadId: threadId ?? row?.threadId ?? null, ...(at ? { at } : {}), up: press.up, ...(on ? {} : { off: true }), ...(row?.said ? { said: row.said } : {}) };
    s.full.delete(keyOf(next));
    const refs = this.#save(s, [next, ...rows.filter((r) => r !== row)], false);
    if (!s.kept && !s.loose.has(keyOf(next))) s.loose.set(keyOf(next), false);
    void this.sync();
    return refs;
  }

  // 지금 올리지 못하는데 기기에도 적지 못했으면 알려요. 누른 화면의 "추가했어요" 다음에 보이게 한 박자 뒤에
  #warn(s) {
    if (s.loose.size && this.saved?.()) { s.kept = true; s.loose.clear(); } // 저장소가 스스로 다시 적었음
    if (!s.loose.size) return;
    const waiting = new Set(this.rows(s.scope).filter(pressed).map(keyOf));
    let fresh = false;
    for (const [key, told] of s.loose) {
      if (!waiting.has(key)) s.loose.delete(key); // 그사이 올라감
      else if (!told) { s.loose.set(key, true); fresh = true; }
    }
    if (fresh) setTimeout(() => this.onLost(s.why), 0);
  }

  /** 이 기기를 지우면 사라질 북마크가 보이는 것 가운데 있는지: 서버가 아직 모르거나, 목록에 없어 다시 묻는 중이거나, 자리가 없어 받지 않았거나, 함께 쓰기를 모르는 옛 서버임 */
  onlyHere() {
    const s = this.#here();
    return !!s && this.rows(s.scope).some((r) => !r.off && !r.hid && (s.none || unsentBookmark(r) || s.lost.has(keyOf(r)) || s.full.has(keyOf(r))));
  }

  /** 나간 채널: upTo 번호까지의 북마크를 이 기기의 목록에서만 빼요. 바뀐 것이 없으면 null */
  hide(roomId, upTo) {
    const s = this.#here(), rows = s ? this.rows(s.scope) : [];
    const gone = (r) => r.roomId === roomId && r.messageId <= upTo && !r.off && !r.hid;
    return rows.some(gone) ? this.#save(s, rows.map((r) => (gone(r) ? { ...r, hid: true } : r)), false) : null;
  }

  /** 서버에 연결됨: 그사이 바뀐 것을 처음부터 다시 맞춰요 */
  connected() {
    const s = this.#here();
    if (!s) return Promise.resolve();
    s.fresh = false;
    s.none = false;
    s.full.clear();
    return this.sync();
  }

  /** 다른 기기에서 바뀌었다는 알림(내가 올린 것의 되돌아온 알림도 여기로 옴) */
  heard(items) {
    const s = this.#here();
    if (!s || !Array.isArray(items)) return;
    const good = items.filter((x) => id(x?.roomId) && id(x.messageId) && time(x.at) && typeof x.on === 'boolean');
    for (const x of good) s.clock = heardClock(s.clock, x.at, this.now(), this.tick());
    if (s.busy) s.heard.push(...good); else this.#apply(s, good);
  }

  /** 다른 기기와 맞추기(겹쳐 부르면 한 번 더) */
  async sync() {
    const s = this.#here();
    if (!s) return;
    if (s.none || !this.online()) { this.#warn(s); return; }
    if (s.busy) { s.again = true; return; }
    s.busy = true;
    const here = () => this.state === s && this.scope() === s.scope;
    try {
      do {
        s.again = false;
        if (!s.fresh) {
          s.fresh = true; // 받는 사이 끊겼다 이어지면(connected) 도로 거짓이 돼 한 번 더 받아요
          s.heard = [];
          try {
            const asked = this.now(), began = this.tick();
            const { items, now } = await this.api('GET', BOOKMARKS_PATH);
            if (!here()) return;
            s.clock = learnClock(s.clock, readClock(asked, now, this.now()), this.tick(), began);
            this.#adopt(s, items);
          } catch (e) { s.fresh = false; throw e; }
        }
        for (;;) {
          const rows = this.rows(s.scope);
          const sent = rows.map((r, i) => [r, rows.length - i]).filter(([r]) => (unsentBookmark(r) || s.lost.has(keyOf(r))) && !s.full.has(keyOf(r))).slice(0, PER_REQUEST);
          if (!sent.length) break;
          const now = this.now(), tick = this.tick();
          if (s.clock && !clockSteady(s.clock, now, tick)) { s.fresh = false; s.again = true; break; } // 잰 뒤에 기기 시계가 바뀌었거나 잠들었다 깸: 다시 받으며 새로 잼
          const asked = sent.map(([r, seq]) => ({ roomId: r.roomId, messageId: r.messageId, on: !r.off,
            ...(pressed(r) ? { ago: Math.max(0, now - r.up), ...chosenAt(r.up, s.clock, now, tick), ...(r.at ? { base: r.at } : {}) } : { seq: r.at || seq }) }));
          this.#say(s, asked);
          const { items, now: there } = await this.api('POST', BOOKMARKS_PATH, { items: asked });
          if (!here()) return;
          s.clock = relearn(s.clock, now, tick, there, this.now(), this.tick());
          this.#settle(s, sent.map(([r]) => r), items);
        }
      } while (s.again && this.online());
      this.retry.done();
    } catch (e) {
      if (!here()) return;
      if (e?.status === 404) s.none = true; // 함께 쓰기를 모르는 옛 서버: 지금처럼 이 기기 안에서만
      else this.retry.failed(e);
    } finally {
      s.busy = false;
      const heard = s.heard;
      s.heard = [];
      if (heard.length && here()) this.#apply(s, heard);
      if (s.again && here()) void this.sync(); // 실패하는 사이 다시 이어졌거나 또 눌렀으면 기다리지 않고 바로
      else if (here()) this.#warn(s);
    }
  }

  // 서버의 전체 목록: 이 기기에서 누르고 답을 못 받은 것과 서버에 없는 것은 그대로 두고(곧 올리거나 다시 물음), 나머지는 서버와 같게
  #adopt(s, items) {
    if (!Array.isArray(items)) throw Object.assign(new Error('bookmarks'), { status: 502 });
    const got = new Map(items.filter((x) => id(x?.[0]) && id(x[1]) && time(x[2])).map(([roomId, messageId, at]) => [keyOf({ roomId, messageId }), { roomId, messageId, at }]));
    const next = [];
    s.lost.clear();
    for (const r of this.rows(s.scope)) {
      const item = got.get(keyOf(r));
      got.delete(keyOf(r));
      next.push(pressed(r) || !item ? r : synced(r, item.at));
      if (!item && !unsentBookmark(r)) s.lost.add(keyOf(r));
    }
    this.#save(s, ordered([...next, ...[...got.values()].map((item) => synced(item, item.at))]), true);
    this.#drain(s);
  }

  // 보내기 바로 앞에 적어 둠: 답을 잃거나 앱이 꺼져도 무엇을 보냈는지 알게
  #say(s, asked) {
    const said = new Map(asked.filter((x) => x.chosenAt).map((x) => [keyOf(x), Math.max(Date.parse(x.chosenAt), (x.base || 0) + 1)])); // 바탕보다 앞서면(서버 시계가 조금 뒤로 감) 서버는 바탕보다 1 뒤로 적어요
    if (said.size) this.#save(s, this.rows(s.scope).map((r) => (said.has(keyOf(r)) ? { ...r, said: Math.max(said.get(keyOf(r)), r.said || 0) } : r)), false);
  }

  // 올린 것의 답
  #settle(s, sent, items) {
    const got = new Map((Array.isArray(items) ? items : []).filter((x) => id(x?.roomId) && id(x.messageId) && time(x.at)).map((x) => [keyOf(x), x]));
    const was = new Map(sent.map((r) => [keyOf(r), r]));
    const next = [];
    for (const r of this.rows(s.scope)) {
      const item = got.get(keyOf(r)), mine = was.get(keyOf(r));
      if (mine) s.lost.delete(keyOf(r));
      if (!mine) next.push(r);
      else if (!item) { s.full.add(keyOf(r)); next.push(r); } // 자리가 없어 받지 않음: 이 기기에 그대로 두고, 다음에 연결되면 다시
      else if (mine.said && item.on === !!mine.off && item.at <= mine.said) next.push({ ...r, at: item.at }); // 남아 있는 것은 답을 못 받았던 내 앞의 것: 그것을 보고 누른 것으로 다시 올려요
      else if (r.up !== mine.up) next.push(item.on === !mine.off && !(item.at > r.said) ? { ...r, at: item.at } : r); // 보내는 사이 또 누름: 방금 것이 들어간 뒤에 누른 것. 내가 보낸 때보다 뒤면 다른 기기가 나중에 누른 것이라, 이어 누른 것도 그것과 견줘요
      else if (item.on) next.push({ ...synced(r, item.at), ...(r.hid && !mine.off ? { hid: true } : {}) });
    }
    this.#save(s, ordered(next), true);
    this.#drain(s);
  }

  #drain(s) { const heard = s.heard; s.heard = []; this.#apply(s, heard); }

  #apply(s, items) {
    if (!items.length) return;
    const rows = new Map(this.rows(s.scope).map((r) => [keyOf(r), r]));
    for (const x of items) {
      const key = keyOf(x), row = rows.get(key);
      if (row && (pressed(row) || x.at <= (row.at || 0))) continue; // 내가 누른 것은 서버의 답이 정함 · 이미 아는 것
      if (x.on) rows.set(key, synced({ ...row, roomId: x.roomId, messageId: x.messageId }, x.at)); else { rows.delete(key); this.#gone(s, key, x.at); }
    }
    this.#save(s, ordered([...rows.values()]), true);
  }
}

/**
 * 북마크한 메시지의 내용을 채널마다 50개씩 묶어 읽어요(수백 개여도 요청 몇 번). 서버는 읽을 수 있는 것만 돌려줘요.
 * @param {(method: string, path: string) => Promise<any>} request
 * @returns {Promise<(ref: object) => { message?: object, error?: Error }>} 둘 다 없으면 지워졌거나 읽을 수 없는 글
 */
export async function readBookmarked(request, refs, { each = 50, pool = 4 } = {}) {
  const rooms = new Map();
  for (const r of refs) rooms.set(r.roomId, [...(rooms.get(r.roomId) || []), r.messageId]);
  const jobs = [...rooms].flatMap(([roomId, ids]) => Array.from({ length: Math.ceil(ids.length / each) }, (_, i) => ({ roomId, ids: ids.slice(i * each, (i + 1) * each) })));
  const got = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(pool, jobs.length) }, async () => {
    while (next < jobs.length) {
      const { roomId, ids } = jobs[next++];
      try {
        const { messages } = await request('GET', `/api/rooms/${roomId}/quote-originals?ids=${ids.join(',')}`);
        for (const message of messages) got.set(keyOf({ roomId, messageId: message.id }), { message });
      } catch (error) { for (const messageId of ids) got.set(keyOf({ roomId, messageId }), { error }); }
    }
  }));
  return (ref) => got.get(keyOf(ref)) || {};
}
