/**
 * 방 목록 쪽 받기(설계 H4c·6장·7장, ~/.ohabout-dev/design/paging/DESIGN.md). Mac(App.jsx)과 폰(MobileApp.jsx)이 같이 써요. 시험: test/roomFeed.test.mjs
 *
 * createRoomFeed({ request, shape, onChange, limit })
 * - request(path): 방 서버 GET 을 보내고 JSON 을 돌려주는 Promise.
 * - shape(rows): 받은 줄을 화면에 쓸 모양으로(보는 사람 언어의 1:1 대화 이름 등, core/displayNames.mjs shownRooms).
 * - onChange(feed): 목록·상태·숫자가 바뀔 때마다 불러요(화면 다시 그리기).
 *
 * 받는 길
 * - 첫 쪽: GET /api/rooms?dmSpaces=1&limit=30&counts=1. 맨 앞 30개 + 즐겨찾기·안 읽은 방·기다리는 요청 방(묶음마다 최대 30개)과 배지 수(counts)가 와요.
 *   응답에 hasMore 가 없으면 쪽을 모르는 옛 서버예요: 받은 전체 목록을 그대로 쓰고(끝까지 받음) 배지는 화면이 지금처럼 목록으로 세요.
 * - 다음 쪽: more(). 받는 중이면 그 요청을 기다리고, 끝까지 받았으면 부르지 않아요. 첫 쪽부터 다시 받는 중이면 받는 중으로 보이고 다시 받기가 끝난 뒤 한 번 이어 받아요
 *   (그 다시 받기가 실패했으면 이어 받지 않고 false, 실패는 첫 쪽 실패로 알려요). 실패하면 failed 가 참이고 스스로 다시 받지 않아요(화면 끝의 중립 한 줄 + 앱 맨 위 안내 띠 ↻ 가 첫 쪽부터 다시).
 * - reset({ touch, full }): 첫 쪽부터 다시(새 글·읽음 같은 사건 뒤 숫자 맞추기, 다시 연결). 받는 동안 지난 목록을 그대로 보여 주고,
 *   이미 내려 받은 뒤쪽 줄도 남겨요(목록이 줄었다 늘며 스크롤이 튀지 않게). 남긴 뒤쪽 줄은 ids= 로 다시 물어 맞춰요(touch 를 주면 그 방만).
 *   다음 쪽은 첫 쪽 커서가 아니라 지난번 가장 깊이 받은 커서부터 이어요(pager resume: 끝까지 받았었으면 끝까지 받은 채, '불러오는 중'·[더 불러오기]가 다시 나오지 않게).
 *   full 을 준 다시 받기(끊긴 사이 사건을 놓쳤을 수 있음: 다시 연결·당겨서 새로고침·안내 띠 ↻·처음 받기)만 이어 받지 않고 첫 쪽 끝부터 다시 내려가요
 *   (끊긴 사이 그 아래로 들어간 방·보관을 푼 방도 받게). 사건·내 동작에서 온 다시 받기는 touch 가 없어도 이어 받아요.
 *   첫 쪽 구간 정리로 목록에서 빠진 방(마지막 글이 지워져 아래로 내려간 방 등)과 목록에 없는 touch 방(빠졌거나 보관·구성원이 아니라고 들은 방은 빼고)은
 *   ids= 로 물어 정렬 자리에 다시 넣어요(이어 받으면 그 방이 건너뛴 구간에 있어 다시 오지 않을 수 있어서요). 답이 보관·구성원이 아님이면 빠진 채로 두고,
 *   묻기에 실패하면 지난 줄을 그대로 다시 넣고 그 방만 잠시 뒤(recheckDelay) 한 번 더 물어요(방마다 2번까지, 다음 다시 받기에서도 또 물음, 조용히 빠지지 않게).
 *   그사이 첫 쪽을 새로 썼으면 지난 줄은 넣지 않고 잠시 뒤 묻기로 맞춰요.
 * - lookup(ids): 받은 범위 밖 방을 ids= 로 물어요(100개씩 묶음, 같은 방을 겹쳐 묻지 않음). 답한 줄은 목록에 끼우고(받은 범위 밖이면 정렬 자리에 함께 실은 방처럼),
 *   답에 없는 방(구성원이 아님)·보관한 방은 목록에서 빼요. 그사이 첫 쪽부터 다시 받았으면(늦게 온 답) 빼지 않고, 있는 줄은 마지막 글 번호가 더 새 것일 때만 바꾸고 숫자 기준도 건드리지 않아요.
 * - edit(fn): 화면의 실시간 고침(새 글·읽음·즐겨찾기 등). fn(지금 목록) 이 돌려준 목록과 견줘 바뀐 줄만 pager 에 알려요.
 *
 * 서버 줄과 화면 고침이 겹칠 때(설계 8.6 'P6 검토 뒤')
 * - 쪽·ids= 로 받은 서버 줄은 그대로 써요(마지막 글이 지워져 마지막 글 번호가 줄어도 서버 값). 화면이 올린 값과 견주지 않아요.
 * - 다만 그 요청을 보낸 뒤 화면이 고친 방(받는 동안 온 새 글·읽음 등)은 어느 쪽이 맞는지 알 수 없어요: 서버 줄이 그 사건 앞일 수도 뒤일 수도 있어서요.
 *   그 방은 받는 동안 화면 줄을 그대로 보여 주고, 받은 뒤 그 방만 ids= 로 한 번 더 물어 서버 값으로 맞춰요(묻는 사이 또 고쳤으면 다시, 3번까지).
 *   옛 서버(ids= 없음)는 목록 전체를 한 번 더 받아요(예전 폰 사건 기록 다시 적용의 '한 번 더 받기'와 같음).
 *
 * 배지 수(live)
 * - 서버 counts(그 순간의 모든 방) + 그 뒤 이 화면이 바꾼 줄의 차이(지금 값 - 서버가 알려 준 값). 받은 범위 밖 방은 서버 값 그대로예요.
 * - { home, channel, dm }: Mac 막대·Dock(안 읽음 + 기다리는 요청), bySpace: 공간 배지({ unread, waiting } + 접힌 묶음·'다른 곳'에 쓰는 fav·dmUnread·dmWaiting),
 *   unread{channel, dm}·mentions: 폰 아래 탭(안 읽은 글만·채널 멘션, 서버가 주면).
 * - 받은 적 없는 방의 사건은 부르는 쪽이 lookup 뒤 reset 으로 숫자를 다시 받아요(그 방의 서버 값을 숫자를 받은 순간 기준으로 알 수 없어서).
 */
import { createPager } from './pager.js';
import { byRecent } from './roomListEvents.js';

export const ROOM_PAGE = 30; // 사이드바·폰 목록 한 쪽(설계 6장)
export const ROOM_IDS_MAX = 100; // ids= 한 번에 묻는 방(서버 ROOM_IDS_MAX)
const HOME = 'home'; // 1:1 대화는 전체 워크스페이스에 세요(서버 roomCounts 와 같음)

// 마지막 글 번호가 더 큰 쪽이 최신(서버가 정한 값만 견줘요. 화면이 올린 activeAt 은 쓰지 않음, 설계 7장 'P2 재검토에서 남긴 일').
export const lastIdNewer = (a, b) => (a?.last?.id ?? 0) > (b?.last?.id ?? 0);

/**
 * 방 한 줄이 배지에 더하는 값(서버 roomCounts·앱 badgeCount 와 같은 규칙). 참여하지 않았거나 보관한 방은 null.
 * fav: 즐겨찾기 채널(공간 수의 fav), dmSpaces: 1:1 대화가 보이는 공간(dm.spaceIds, 공간 수의 dmUnread·dmWaiting).
 */
export function roomContrib(r) {
  if (!r || !r.joined || r.archived) return null;
  return {
    kind: r.dm ? 'dm' : 'channel', space: r.dm ? HOME : r.spaceId, unread: r.muted ? 0 : r.unread || 0, waiting: r.openRequests || 0, mentions: r.dm ? 0 : r.mentions || 0,
    fav: !r.dm && !!r.favorite, dmSpaces: r.dm ? (r.dm.spaceIds || []).join(',') : '',
  };
}
function addContrib(out, c, sign, homeId) {
  if (!c) return;
  const badge = sign * (c.unread + c.waiting);
  out.home += badge;
  out[c.kind] += badge;
  if (out.unread) out.unread[c.kind] += sign * c.unread;
  if (out.mentions != null) out.mentions += sign * c.mentions;
  const b = out.bySpace[c.space === HOME ? homeId : c.space];
  if (b) {
    b.unread += sign * c.unread;
    b.waiting += sign * c.waiting;
    if (c.fav) b.fav += sign * c.unread;
  }
  for (const sid of c.dmSpaces ? c.dmSpaces.split(',') : []) {
    const d = out.bySpace[sid];
    if (!d) continue;
    d.dmUnread += sign * c.unread;
    d.dmWaiting += sign * c.waiting;
  }
}
/**
 * 스크롤 칸이 다음 쪽을 부를 때인지(설계 6장 스크롤 받기 안전 규칙, Mac 사이드바·폰 채널/DM 목록이 같이 써요).
 * 아래로 스크롤해(prevTop 보다 내려가고 맨 위가 아님) 끝에서 한 화면 앞까지 왔을 때만 참이에요.
 * 맨 위에서 당겨서 새로고침하는 몸짓(scrollTop 0·iOS 튕김의 음수·새로고침 뒤 맨 위로 되돌림)은 짧은 목록이라 끝이 함께 보여도 부르지 않아요.
 */
export function nearListEnd(el, prevTop = 0) {
  const top = el?.scrollTop || 0;
  return top > 0 && top > prevTop && el.scrollHeight - top - el.clientHeight <= el.clientHeight;
}

/**
 * 굴림(wheel) 몸짓 하나에 한 번만(Mac 사이드바 짧은 목록의 끝에서 아래로 굴림, 설계 8.6). 트랙패드 관성으로 굴림 사건이 이어져도
 * 한 번 부른 몸짓에서는 다시 부르지 않아요. gap(ms) 동안 굴림 사건이 없으면 다음 사건부터 새 몸짓이에요.
 * 돌려주는 함수 (at: 사건 시각 ms, want: 이번 사건으로 부를 조건) → 지금 부를지. 굴림 사건마다 불러야 몸짓의 끝을 알아요.
 */
export function wheelGesture(gap = 300) {
  let last = -Infinity;
  let fired = false;
  return (at, want) => {
    if (at - last >= gap) fired = false;
    last = at;
    if (!want || fired) return false;
    fired = true;
    return true;
  };
}

const sameContrib = (a, b) => (!a && !b) || (!!a && !!b && a.kind === b.kind && a.space === b.space && a.unread === b.unread && a.waiting === b.waiting && a.mentions === b.mentions && a.fav === b.fav && a.dmSpaces === b.dmSpaces);

// 첫 쪽 구간 정리로 빠진 방을 묻지 못했을 때 그 방만 다시 묻기까지 기다리는 시간(ms)과 방마다 다시 묻는 횟수
export const RECHECK_DELAY_MS = 3000;
const RECHECK_TRIES = 2;

export function createRoomFeed({ request, shape = (rows) => rows, onChange = () => {}, limit = ROOM_PAGE, recheckDelay = RECHECK_DELAY_MS } = {}) {
  if (typeof request !== 'function') throw new TypeError('createRoomFeed: request');
  let mode = 'unknown'; // 'paged'(쪽을 아는 서버) · 'full'(옛 서버: 한 번에 전체)
  let counts = null; // 서버가 준 배지 수(첫 쪽)
  let base = new Map(); // id → 서버가 알려 준 그 방의 배지 몫(counts 를 받은 순간 또는 그 뒤 처음 본 서버 값)
  let cur = new Map(); // id → 지금 몫(목록에서 빠진 방은 null)
  const outside = new Map(); // id → 받은 범위 밖이지만 아는 방(ids= 로 받음). 쪽으로 다시 받으면 pager 쪽으로 옮겨요
  const looked = new Map(); // id → 'room' · 'archived' · 'gone'(ids= 답)
  const dropped = new Set(); // 목록에 있다가 빠진 방(나감·보관·서버가 뺌). 다시 들어오면 지워요
  let rooms = [];
  let runs = 0; // 첫 쪽을 쓴 횟수: 늦게 온 ids= 답이 그 뒤의 목록을 지우지 않게
  let closed = false;
  let quiet = 0; // edit 안에서 여러 번 바뀌어도 한 번만 알려요
  let dirty = false;
  const removedNow = new Set(); // 이 화면이 뺀 방(나감·삭제): 서버 몫은 그대로 두고 지금 몫만 0 → 배지에서 빠져요
  let pageRows = null; // 방금 받은 쪽의 서버 줄(id → 줄)과 첫 쪽인지
  let touchAll = false; // 다음 첫 쪽 뒤에 남긴 뒤쪽 줄을 모두 다시 물을지
  let fullWant = false; // 다음 첫 쪽은 이어 받지 않고 첫 쪽 끝부터 다시 내려가야 하는지(reset full, 받은 첫 쪽을 쓰면 지워요)
  let lastOk = true; // 마지막 첫 쪽부터 다시 받기가 됐는지(그동안 기다린 more() 가 이어 받을지)
  let touchSet = new Set(); // 아니면 다시 물을 방 번호(reset 을 여러 번 불렀으면 합쳐요)
  let call = null; // 지금 첫 쪽 요청(실패를 그 요청을 부른 쪽에 돌려주려고)
  let moreBusy = null; // 받는 중인 다음 쪽(화면 끝의 '받는 중' 줄)
  let moreFailed = false; // 다음 쪽 받기에 실패함(화면 끝의 중립 한 줄·안내 띠 ↻, 스스로 다시 받지 않음)
  let first = null; // 마지막 첫 쪽 응답에서 방 줄을 뺀 나머지(관리자의 pendingUsers 등)
  let seq = 0; // 화면 고침(edit)마다 늘려요
  const editedAt = new Map(); // id → 그 방을 마지막으로 고친 seq(요청을 보낸 뒤 고쳤는지 보려고)
  const tries = new Map(); // id → 고침과 겹쳐 다시 물은 횟수(끝없이 묻지 않게)
  const exact = new Map(); // id → 'snap'(그 counts 와 같은 응답의 줄: 숫자 기준을 바꾸지 않음) · 'server'(그 뒤 서버가 알려 준 값) · 'late'(늦게 온 ids= 답으로 처음 넣음: 정해진 값이 아니라 쪽·다시 묻기로 바꿔요)
  let resets = 0; // reset 을 부른 횟수(다음 쪽 실패를 가리려고)
  let resetting = false; // 첫 쪽부터 다시 받는 중
  let fullAgain = 0; // 옛 서버: 고침과 겹쳐 전체를 다시 받은 횟수(1번까지)
  let lastReset = Promise.resolve(); // 마지막 첫 쪽부터 다시 받기(그동안 부른 more() 가 끝나길 기다려요)
  const later = new Map(); // id → 묻기 실패 뒤 다시 물은 횟수(RECHECK_TRIES 까지)
  const waiting = new Set(); // 잠시 뒤 다시 물으려고 기다리는 방(겹쳐 잡지 않게)
  const timers = new Set(); // 잠시 뒤 다시 묻기 타이머(close 에서 지워요)

  const fetchPage = (cursor) => {
    const my = call;
    const since = seq; // 이 요청을 보낸 뒤의 고침은 서버 줄과 겹칠 수 있어요
    const path = cursor
      ? `/api/rooms?dmSpaces=1&limit=${limit}&cursor=${encodeURIComponent(cursor)}`
      : `/api/rooms?dmSpaces=1&limit=${limit}&counts=1`;
    let asked;
    try { asked = Promise.resolve(request(path)); } catch (e) { asked = Promise.reject(e); }
    return asked.then((r) => {
      if (!r || !Array.isArray(r.rooms)) throw Object.assign(new Error('rooms'), { code: 'bad_room_list' });
      const rows = shape(r.rooms);
      if (!cursor) mode = 'hasMore' in r ? 'paged' : 'full';
      if (mode === 'full') return { items: rows, next: null, hasMore: false, counts: null, raw: r, since };
      return { items: rows, next: r.next ?? null, hasMore: !!r.hasMore, counts: r.counts || null, raw: r, since, ...(cursor ? {} : { edge: rows[Math.min(limit, rows.length) - 1] ?? null }) };
    }).catch((e) => {
      if (!cursor && my) my.error = e;
      throw e;
    });
  };

  const pager = createPager({
    fetchPage,
    cmp: byRecent,
    resume: true,
    onPage: (page, { fresh }) => {
      if (closed) return;
      pageRows = { fresh, rows: new Map((page.items || []).map((r) => [r.id, r])), counts: page.counts, raw: page.raw, since: page.since };
    },
    onChange: () => { if (!closed) changed(); },
  });

  const inPager = (id) => pager.items.some((r) => r.id === id);
  const find = (id) => rooms.find((r) => r.id === id) || null;

  // 목록을 다시 세우고 배지 몫을 맞춰요(pager 가 바뀌거나 ids= 답·edit 뒤).
  function rebuild() {
    const held = new Set(pager.items.map((r) => r.id));
    for (const id of [...outside.keys()]) if (held.has(id)) outside.delete(id);
    const next = [...pager.items, ...outside.values()].sort(byRecent);
    const nextIds = new Set(next.map((r) => r.id));
    const page = pageRows;
    pageRows = null;
    if (page?.fresh) {
      // 첫 쪽: 배지 수를 새로 받았으면 그 순간의 서버 값을 기준으로 다시 세요. 남겨 둔 뒤쪽 줄은 지금 값을 기준으로 두고 곧 다시 물어요.
      if (mode === 'paged') counts = page.counts || null;
      const { rooms: _rows, ...rest } = page.raw || {};
      first = rest;
      moreFailed = false;
      fullWant = false;
      runs += 1;
      base = new Map();
      cur = new Map();
      exact.clear();
      removedNow.clear();
      for (const r of next) {
        base.set(r.id, roomContrib(page.rows.get(r.id) || r));
        if (page.rows.has(r.id)) exact.set(r.id, 'snap');
      }
    } else {
      for (const r of rooms) {
        if (nextIds.has(r.id)) continue;
        cur.set(r.id, null);
        // 서버가 빼서 빠진 방(쪽 구간 정리·ids= 답): 서버가 알려 준 몫이 있으면 counts 에서 그 몫을 빼고(지금 몫 0), 화면이 짐작한 값뿐이면 서버 수에도 없다고 봐요
        if (!removedNow.has(r.id) && !exact.has(r.id)) base.set(r.id, null);
      }
      removedNow.clear();
      for (const r of next) {
        // 늦은 ids= 답으로 처음 넣은 방은 그 기준이 지난 첫 쪽 때 값일 수 있어, 쪽으로 오면 그 쪽 줄로 바꿔요(검토 overlap.mjs [1])
        if (base.has(r.id) && !(exact.get(r.id) === 'late' && page?.rows.has(r.id))) continue;
        // 처음 본 방: 쪽으로 받았으면 그 서버 값, 화면이 만든 줄(새 방)이면 0
        base.set(r.id, page?.rows.has(r.id) ? roomContrib(page.rows.get(r.id)) : null);
        if (page?.rows.has(r.id)) exact.set(r.id, 'server');
      }
    }
    // 첫 쪽 구간 정리로 빠진 방: 아래로 내려갔을 수 있어 다시 물어요(답이 오기 전에는 '빠진 방'으로 보지 않아요)
    const recheck = page?.fresh && mode === 'paged' ? rooms.filter((r) => !nextIds.has(r.id)).map((r) => r.id) : [];
    const prev = new Map(rooms.filter((r) => recheck.includes(r.id)).map((r) => [r.id, r])); // 묻지 못하면 다시 넣을 지난 줄
    for (const r of rooms) if (!nextIds.has(r.id) && !recheck.includes(r.id)) dropped.add(r.id);
    for (const r of next) { cur.set(r.id, roomContrib(r)); dropped.delete(r.id); }
    rooms = next;
    if (page?.fresh && mode === 'paged') {
      // 남겨 둔 뒤쪽 줄(첫 쪽에 없던 방)은 다시 물어 맞춰요: 다른 기기에서 읽음·보관·나감이 있었을 수 있어요.
      // 목록에 없는 touch 방(다른 기기에서 보관을 푼 방 등)과 첫 쪽 구간 정리로 빠진 방도 함께 물어 정렬 자리에 넣어요.
      const all = touchAll;
      const touch = touchSet;
      touchAll = false;
      touchSet = new Set();
      const tail = next.filter((r) => !page.rows.has(r.id) && (all || touch.has(r.id))).map((r) => r.id);
      const lost = [...touch].filter((id) => !nextIds.has(id) && !feed.left(id));
      const ask = [...new Set([...tail, ...recheck, ...lost])];
      const at = runs;
      if (ask.length) Promise.resolve().then(() => feed.lookup(ask)).catch(() => recheckFailed(prev, at));
    }
    if (page) {
      // 요청을 보낸 뒤 화면이 고친 방(받는 동안 온 새 글·읽음 등): 받은 서버 줄이 그 사건 앞인지 뒤인지 몰라 그 방만 한 번 더 물어요
      const mixed = [...page.rows.keys()].filter((id) => (editedAt.get(id) || 0) > page.since);
      for (const id of mixed) tries.delete(id); // 받기마다 새로 3번까지
      if (mixed.length && mode === 'paged') Promise.resolve().then(() => reask(mixed));
      else if (mode === 'full' && page.fresh) {
        // 옛 서버: 전체를 한 번만 더 받아요(그 뒤에도 겹치면 화면 줄 그대로)
        if (mixed.length && fullAgain < 1) {
          fullAgain += 1;
          Promise.resolve().then(() => feed.reset()).catch(() => {});
        } else fullAgain = 0;
      }
    }
  }
  // 첫 쪽 구간 정리로 빠진 방을 묻지 못함: 지난 줄을 그대로 다시 넣고(숫자 기준도 그 줄로, 서버 counts 에 이미 든 몫이라 두 번 세지 않게)
  // 그 방만 잠시 뒤 한 번 더 물어요(방마다 RECHECK_TRIES 번까지, 기다리는 방은 겹쳐 잡지 않음). 다음 다시 받기에서도 또 물어요(touch).
  // 그사이 첫 쪽을 새로 썼으면 지난 줄은 넣지 않고(새 첫 쪽이 더 새 것일 수 있음) 잠시 뒤 묻기로만 맞춰요. 그것도 실패하면 그때 지난 줄을 넣어요.
  function recheckFailed(prev, at) {
    if (closed) return;
    if (at === runs) {
      batch(() => {
        for (const [id, row] of prev) {
          if (find(id) || feed.left(id)) continue;
          base.set(id, roomContrib(row));
          exact.set(id, 'server');
          place(row);
        }
      });
    }
    for (const id of prev.keys()) if (!feed.left(id)) touchSet.add(id);
    const ids = [...prev.keys()].filter((id) => !waiting.has(id) && !feed.left(id) && (later.get(id) || 0) < RECHECK_TRIES);
    if (!ids.length) return;
    for (const id of ids) { later.set(id, (later.get(id) || 0) + 1); waiting.add(id); }
    const timer = setTimeout(() => {
      timers.delete(timer);
      for (const id of ids) waiting.delete(id);
      const want = ids.filter((id) => !feed.left(id));
      if (closed || !want.length) return;
      const now = runs;
      feed.lookup(want).then(() => { for (const id of want) later.delete(id); }, () => recheckFailed(new Map(want.map((id) => [id, prev.get(id)])), now));
    }, recheckDelay);
    timers.add(timer);
  }
  // 화면 고침과 겹친 방을 ids= 로 다시 물어요(방마다 3번까지, 넘으면 화면 줄을 그대로 둠)
  function reask(list) {
    const want = list.filter((id) => (tries.get(id) || 0) < 3);
    for (const id of want) tries.set(id, (tries.get(id) || 0) + 1);
    if (want.length && !closed) feed.lookup(want).catch(() => {});
  }
  function changed() {
    if (quiet) { dirty = true; return; }
    rebuild();
    onChange(feed);
  }
  function batch(fn) {
    quiet += 1;
    try { fn(); } finally {
      quiet -= 1;
      if (!quiet && dirty) { dirty = false; rebuild(); onChange(feed); }
    }
  }
  // 줄 하나를 목록에 둬요: 받은 범위 안(또는 이미 pager 에 있음)이면 pager, 아니면 범위 밖의 아는 방으로.
  function place(row) {
    const id = row.id;
    if (inPager(id) || pager.inRange(row) || !pager.started) pager.upsert(row);
    if (!inPager(id)) outside.set(id, row);
    else outside.delete(id);
    dirty = true;
  }
  function drop(id) {
    pager.remove(id);
    outside.delete(id);
    dirty = true;
  }

  // ids= 묶음 묻기: 같은 차례에 부른 것을 모아 100개씩, 이미 묻는 중인 방은 그 답을 기다려요.
  const asking = new Map(); // id → Promise<row|null>
  let queue = null; // { ids: Set, waiters: Map(id → {resolve, reject}) }
  function flush() {
    const q = queue;
    queue = null;
    const ids = [...q.ids];
    const at = runs;
    const since = seq;
    for (let i = 0; i < ids.length; i += ROOM_IDS_MAX) {
      const part = ids.slice(i, i + ROOM_IDS_MAX);
      Promise.resolve().then(() => request(`/api/rooms?ids=${part.join(',')}`)).then((r) => {
        if (!r || !Array.isArray(r.rooms)) throw Object.assign(new Error('rooms'), { code: 'bad_room_list' });
        const got = new Map(shape(r.rooms).map((x) => [x.id, x]));
        if (!closed) applyLookup(part, got, at, since);
        for (const id of part) { asking.delete(id); q.waiters.get(id)?.resolve(got.get(id) || null); }
      }).catch((e) => {
        for (const id of part) { asking.delete(id); q.waiters.get(id)?.reject(e); }
      });
    }
  }
  function applyLookup(ids, got, at, since) {
    const late = at !== runs; // 묻는 사이 첫 쪽부터 다시 받음: 그 뒤의 첫 쪽이 더 새 것일 수 있어요
    const again = [];
    batch(() => {
      for (const id of ids) {
        const row = got.get(id);
        const have = find(id);
        if (!late && (editedAt.get(id) || 0) > since) { again.push(id); continue; } // 묻는 사이 화면이 고침: 다시 물어요
        if (!row || row.archived) {
          looked.set(id, row ? 'archived' : 'gone');
          if (!late && have) drop(id);
          continue;
        }
        looked.set(id, 'room');
        if (late) {
          // 늦게 온 답: 없는 줄만 넣고, 있는 줄은 마지막 글 번호가 더 새 것일 때만 바꿔요(숫자 기준은 새 첫 쪽 것 그대로)
          if (have && !lastIdNewer(row, have)) continue;
          if (!have && !base.has(id)) {
            // 처음 넣는 방: 이 답은 새 첫 쪽(counts) 앞의 값일 수 있어 기준으로 굳히지 않고, 한 번 더 물어 그때 값으로 맞춰요
            base.set(id, roomContrib(row));
            exact.set(id, 'late');
            again.push(id);
          }
          place(row);
          continue;
        }
        tries.delete(id);
        // 서버가 지금 알려 준 값을 기준으로(다시 물은 뒤쪽 줄이 숫자에 두 번 들지 않게). 첫 쪽(counts 와 같은 응답)의 방은 그때 값이 기준이에요
        if (exact.get(id) !== 'snap') { base.set(id, roomContrib(row)); exact.set(id, 'server'); }
        place(row);
      }
    });
    if (again.length) Promise.resolve().then(() => reask(again)); // 이 답의 '묻는 중' 표시를 지운 뒤에
  }

  const feed = {
    get rooms() { return rooms; },
    /** 'unknown'(아직 받지 않음) · 'paged' · 'full'(옛 서버) */
    get mode() { return mode; },
    /** 쪽으로 받는 중이고 아직 끝까지 받지 않았는지: 그동안 배지는 live(), 받은 범위 밖 방은 lookup 으로 */
    get partial() { return mode === 'paged' && !pager.done; },
    get done() { return pager.done; },
    get started() { return pager.started; },
    get loading() { return pager.loading; },
    /** 다음 쪽을 받는 중인지 */
    get loadingMore() { return !!moreBusy; },
    /** 다음 쪽 받기에 실패했는지(첫 쪽 실패는 reset 이 던짐) */
    get failed() { return moreFailed; },
    /** 마지막 첫 쪽 응답의 방 줄 밖 값(예: 관리자에게 주는 pendingUsers) */
    get first() { return first; },
    get counts() { return counts; },
    /** ids= 로 물은 방의 답: 'room' · 'archived' · 'gone'(구성원이 아님), 묻지 않았으면 undefined */
    looked(id) { return looked.get(id); },
    /** 이 방이 목록에서 빠졌는지(목록에 있다가 빠짐, 또는 ids= 답이 보관·구성원이 아님). 아직 받지 않은 방은 거짓이에요(기억해 둔 방 모습을 버릴지 정할 때). */
    left(id) { return dropped.has(id) || looked.get(id) === 'gone' || looked.get(id) === 'archived'; },
    /** 첫 쪽부터 다시. 받은 목록을 돌려주고, 받지 못하면 던져요(지난 목록은 그대로). touch: 다시 물을 뒤쪽 방 번호(주지 않으면 모두), full: 이어 받지 않고 첫 쪽 끝부터 다시 내려감(끊긴 사이 사건을 놓쳤을 수 있을 때) */
    reset({ touch, full = false } = {}) {
      if (closed) return Promise.resolve(rooms);
      if (full) fullWant = true;
      if (!touch) touchAll = true;
      else for (const id of touch) touchSet.add(Number(id));
      const me = { error: null };
      call = me;
      const mine = ++resets;
      resetting = true;
      // full(끊긴 사이 사건을 놓쳤을 수 있음)만 첫 쪽 끝부터 다시 내려가요. 그 밖은 지난번 가장 깊은 커서부터 이어요
      const settled = (ok) => { if (mine === resets) { resetting = false; lastOk = ok; } };
      const done = pager.reset({ resume: !fullWant }).then((ok) => { settled(!!ok); return ok; }, (e) => { settled(false); throw e; });
      lastReset = done;
      return done.then((ok) => {
        if (!ok && me.error) throw me.error;
        return rooms;
      });
    },
    /** 첫 쪽부터 다시 받는 중인지(안내 띠 ↻ 가 같은 일을 겹쳐 부르지 않게) */
    get resetting() { return resetting; },
    /**
     * 다음 쪽(스크롤로 끝에 다가왔을 때·[더 불러오기]). 동시에 하나만, 끝까지 받았으면 false.
     * want(줄 → 참거짓)·max: 보고 있는 목록(채널만·DM만)에 보일 줄이 하나도 늘지 않은 쪽이면 같은 몸짓 안에서 다음 쪽을 이어 받아요(차례로 하나씩, 최대 max 쪽).
     * 첫 쪽이 DM 위주라 채널 목록이 짧을 때 [더 불러오기]를 눌러도 아무것도 늘지 않는 일이 없게요.
     */
    more({ want = null, max = 1 } = {}) {
      if (closed || !pager.started) return Promise.resolve(false);
      if (moreBusy) return moreBusy;
      if (resetting) {
        // 첫 쪽부터 다시 받는 중에 부르면([더 불러오기]·스크롤) 받는 중으로 보이고, 다시 받기가 끝나면 한 번 이어 받아요(요청은 겹치지 않음)
        const settle = () => (resetting ? lastReset.then(settle, settle) : Promise.resolve());
        const wait = settle().then(() => {
          if (moreBusy === wait) moreBusy = null;
          // 다시 받기가 실패했으면 이어 받지 않아요(실패는 첫 쪽 실패로 알려요)
          if (closed || !lastOk) { if (!closed) changed(); return false; }
          const r = feed.more({ want, max });
          if (!moreBusy) changed();
          return r;
        });
        moreBusy = wait;
        changed();
        return wait;
      }
      if (pager.done) return Promise.resolve(false);
      moreFailed = false;
      const round = resets;
      const seen = () => (want ? rooms.filter(want).length : 0);
      const before = seen();
      const step = (left) => pager.more().then((ok) => (ok && want && left > 1 && !closed && !pager.done && !pager.loading && seen() <= before ? step(left - 1) : ok));
      const asked = step(Math.max(1, max));
      const mine = asked.then((ok) => {
        // 받는 사이 첫 쪽부터 다시 받기로 바뀌었으면(그 실패는 reset 이 알림) 다음 쪽 실패로 보이지 않아요
        if (!ok && pager.error && round === resets) moreFailed = true;
        return ok;
      }).finally(() => {
        if (moreBusy === mine) moreBusy = null;
        if (!closed) changed();
      });
      moreBusy = mine;
      if (!closed) changed();
      return mine;
    },
    /** 받은 범위 밖 방의 줄을 물어요. id → 줄(구성원이 아니면 null) Map 을 돌려줘요. 쪽을 모르는 서버에서는 묻지 않고 지금 목록에서 찾아요. */
    lookup(ids) {
      const want = [...new Set((ids || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
      if (closed || mode !== 'paged' || !want.length) return Promise.resolve(new Map(want.map((id) => [id, find(id)])));
      const waits = want.map((id) => {
        if (asking.has(id)) return asking.get(id).then((row) => [id, row]);
        if (!queue) { queue = { ids: new Set(), waiters: new Map() }; Promise.resolve().then(flush); }
        const p = new Promise((resolve, reject) => queue.waiters.set(id, { resolve, reject }));
        queue.ids.add(id);
        asking.set(id, p);
        return p.then((row) => [id, row]);
      });
      return Promise.all(waits).then((pairs) => new Map(pairs));
    },
    /** 화면의 실시간 고침: fn(지금 목록) → 새 목록. 바뀐 줄만 받은 결과에 얹어요. */
    edit(fn) {
      if (closed) return;
      const before = rooms;
      const after = fn(before);
      if (!Array.isArray(after) || after === before) return;
      const old = new Map(before.map((r) => [r.id, r]));
      const kept = new Set();
      batch(() => {
        for (const row of after) {
          if (!row || !Number.isSafeInteger(row.id)) continue;
          kept.add(row.id);
          if (old.get(row.id) === row) continue;
          editedAt.set(row.id, ++seq);
          place(row);
        }
        for (const r of before) {
          if (kept.has(r.id)) continue;
          editedAt.set(r.id, ++seq);
          removedNow.add(r.id);
          drop(r.id);
        }
      });
    },
    /**
     * 배지 수: 서버 counts + 이 화면이 바꾼 차이. 쪽을 모르는 서버거나 아직 받지 않았으면 null(화면이 목록으로 세요).
     * homeId: 전체 워크스페이스 번호(1:1 대화를 세는 곳).
     */
    live(homeId) {
      if (!counts) return null;
      const out = { home: counts.home || 0, channel: counts.channel || 0, dm: counts.dm || 0, bySpace: {}, ...(counts.unread ? { unread: { channel: counts.unread.channel || 0, dm: counts.unread.dm || 0 } } : {}), ...(counts.mentions != null ? { mentions: counts.mentions } : {}) };
      for (const [id, v] of Object.entries(counts.bySpace || {})) out.bySpace[id] = { unread: v?.unread || 0, waiting: v?.waiting || 0, fav: v?.fav || 0, dmUnread: v?.dmUnread || 0, dmWaiting: v?.dmWaiting || 0 };
      for (const [id, was] of base) {
        const now = cur.has(id) ? cur.get(id) : was;
        if (sameContrib(was, now)) continue;
        addContrib(out, was, -1, homeId);
        addContrib(out, now, 1, homeId);
      }
      out.home = Math.max(0, out.home);
      out.channel = Math.max(0, out.channel);
      out.dm = Math.max(0, out.dm);
      for (const b of Object.values(out.bySpace)) for (const k of Object.keys(b)) b[k] = Math.max(0, b[k]);
      if (out.unread) { out.unread.channel = Math.max(0, out.unread.channel); out.unread.dm = Math.max(0, out.unread.dm); }
      if (out.mentions != null) out.mentions = Math.max(0, out.mentions);
      return out;
    },
    /** 계정이 바뀌면 버려요: 그 뒤의 답은 아무것도 바꾸지 않아요. */
    close() { closed = true; for (const t of timers) clearTimeout(t); timers.clear(); },
  };
  return feed;
}
