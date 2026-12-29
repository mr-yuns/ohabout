// 진짜 폰 채널 화면 + 글마다 높이가 있는 목록 칸 + 답을 붙들어 둘 수 있는 서버. 브라우저처럼 자리가 바뀌면 굴림 알림을 보내요.
import { load, phone, quietRoom } from './screen.mjs';

const noop = () => {};
const quiet = { on: () => noop, off: noop };
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
const { roomDraft, settleUnsent } = await load('ui/roomDraft.js');
const { glidesDown } = await load('ui/setTop.js');
await load('ui/Game.jsx');

// 시험이 넘긴 만큼 앞선 시계(p.later). mock.method 는 부를 때마다 기록을 쌓아, 여는 시험이 많은 파일은 메모리가 모자라요
let ahead = 0;
const real = performance.now.bind(performance);
performance.now = () => real() + ahead;

/** 장면을 붙들어 둬요. 돌려준 함수를 부르면 기다리던 것을 한 번 그려요(없었으면 false) */
export function frames(t) {
  const was = globalThis.requestAnimationFrame;
  let list = [];
  globalThis.requestAnimationFrame = (fn) => list.push(fn);
  t.after(() => { globalThis.requestAnimationFrame = was; });
  return () => { const now = list; list = []; for (const fn of now) fn(0); return now.length > 0; };
}

export const VIEW = 600;
export const post = (id, extra) => ({ id, roomId: 7, kind: 'chat', authorId: 5 + (id % 2), authorName: id % 2 ? '박세찬' : '김하나', body: `글 ${id}.`, bodyRev: 0, createdAt: new Date(Date.UTC(2026, 11, 20) + id * 1000).toISOString(), ...extra });

/** 스스로 자리를 지키는 브라우저처럼(overflow-anchor): 맨 위(first)에 줄이 붙으면 앱이 자리를 읽기 전에 그만큼 먼저 옮겨요. 돌려준 함수는 그렇게 옮긴 횟수 */
export function anchoring(el, first) {
  const { get, set } = Object.getOwnPropertyDescriptor(el, 'scrollTop');
  let head = first(), tall = el.scrollHeight, moves = 0;
  const look = () => {
    if (first() !== head && !el.hasAttribute('data-still') && get.call(el) > 0) { moves += 1; const by = el.scrollHeight - tall; head = first(); set.call(el, get.call(el) + by); }
    head = first(); tall = el.scrollHeight;
  };
  Object.defineProperty(el, 'scrollTop', { configurable: true, get() { look(); return get.call(el); }, set(v) { look(); set.call(el, v); } });
  return () => moves;
}

/** total: 글 수, step: 번호 사이, base: 첫 번호 앞, high(id): 글 높이, threadId: 스레드로 열기(원글 번호), extra(id): 글마다 더할 값
 *  opening: 여는 답을 붙들어 둔 채 돌려줌, unread: 안 읽은 첫 글, saved: 읽다 나간 자리(초안의 position), dm: 1:1
 *  snap: 여는 답에 더할 값(membersLite 등)
 *  watch: 크기를 지켜보는 손(ResizeObserver)을 켜요. p.size.h(목록 칸 높이)나 high 의 답을 바꾸고 p.lay() 를 부르면 브라우저처럼 바뀐 것만 알려요
 *  smooth: 장면(requestAnimationFrame)을 p.frame() 으로 하나씩 넘겨요. p.arrive() 는 굴러가던 것이 닿을 때까지
 *  loose: iOS 웹뷰처럼 글이 줄면 읽는 자리는 새 끝으로 당겨지지만, 조금 뒤 웹뷰가 끝을 넘은 앞 자리로 되돌릴 수 있어요(p.webview). pins: 고정한 글(공지) · mention: 큰 채널의 멘션 명단 줄(없으면 아직 오는 중) · more: 화면에 더 넘길 속성
 *  net: 끊고 이을 수 있는 서버(p.cut·p.link). 보낸 글을 진짜 서버처럼 번호(clientId)로 한 번만 만들어요. drafts: 기기 보관(draftStore.js) */
export async function openRoom(t, { total = 1500, start = '', threadId = 0, step = 1, base = 0, high = () => 100, extra = () => null, opening = false, unread = 0, saved = null, dm = false, snap = null, net = false, drafts = null, watch = false, smooth = false, loose = false, pins = [], mention = null, more = {} } = {}) {
  const s = await phone(t);
  const size = { h: VIEW };
  let el = null, top = 0, told = 0;
  const draw = smooth ? frames(t) : null;
  const rows = () => (el ? el.childNodes.filter((c) => c.nodeName?.toLowerCase() === 'article' || /msg-center/.test(c.getAttribute?.('class') || '')) : []);
  const h = (row) => (row.nodeName.toLowerCase() === 'article' ? high(Number(row.id.slice(2)) || 0) : 28); // 가운데 한 줄(지운 글)은 낮아요
  const tall = () => rows().reduce((n, row) => n + h(row), 0);
  const box = (y, height) => ({ top: y, bottom: y + height, height, left: 0, right: 390, width: 390 });
  const make = s.doc.createElement;
  s.doc.createElement = (tag) => Object.defineProperties(make(tag), {
    ...(tag === 'select' && { options: { get() { return this.childNodes; } } }),
    id: { get() { return this.getAttribute('id') || ''; }, set(v) { this.setAttribute('id', v); } },
    scrollIntoView: { value(o) {
      if (!el) return;
      let y = 0;
      for (const node of el.childNodes) { // 새 메시지 줄처럼 글이 아닌 것은 높이가 없어요
        const row = rows().includes(node);
        if (node === this) { el.scrollTo({ top: o?.block === 'start' ? y : y - (size.h - (row ? h(node) : 0)) / 2, behavior: o?.behavior }); return; }
        if (row) y += h(node);
      }
    } },
    getBoundingClientRect: { value() {
      if (this === el) return box(0, size.h);
      if (!el || !/article|div/.test(tag)) return box(0, 0);
      let y = -el.scrollTop;
      for (const row of rows()) { if (row === this) return box(y, h(row)); y += h(row); }
      return box(0, 0);
    } },
    dispatchEvent: { value(e) { if (this !== el || e.type !== 'scroll') return; for (const fn of el.first || []) fn(e); told = el.scrollTop; s.propsOf(el)?.onScroll?.({ currentTarget: el }); } },
    addEventListener: { value(kind, fn, how) { if (kind === 'scroll' && how?.capture) (this.first ??= []).push(fn); else (this.listeners[kind] ??= []).push(fn); } }, // 화면(onScroll)보다 먼저 듣는 손은 따로
    ...(watch && { offsetHeight: { get() { return this === el ? size.h : rows().includes(this) ? h(this) : 0; } } }),
  });
  const watching = new Set(); // 브라우저처럼 지켜보기를 시작한 때와 크기가 달라진 때만 알려요
  if (watch) globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; this.was = new Map(); watching.add(this); } observe(node) { this.was.set(node, null); } unobserve(node) { this.was.delete(node); } disconnect() { watching.delete(this); } };
  const lay = () => { for (const o of [...watching]) { const list = [...o.was].filter(([node, was]) => node.offsetHeight !== was).map(([target]) => ({ target })); for (const { target } of list) o.was.set(target, target.offsetHeight); if (list.length) o.fn(list); } };
  const me = { id: 1, name: '나' }, heard = new Set(), front = new Set(), linked = new Set(), viewed = new Set(), asked = [], reads = [], toasts = [], held = [];
  const mine = (id, more) => post(id, { ...(threadId && { threadId }), ...more }); // 스레드의 글에는 스레드 번호가 있어요
  // hold: 답을 붙들어 둠(답의 내용은 물은 때의 것, fresh 면 보내는 때의 것). fail: 끊김
  const server = { list: Array.from({ length: total }, (_, i) => mine(base + (i + 1) * step, extra(base + (i + 1) * step))), hold: opening, fresh: false, fail: false, floor: 0 };
  const page = (path) => {
    const q = new URLSearchParams(path.split('?')[1]), n = Number(q.get('limit')) || 40, list = server.list.filter((m) => m.id > server.floor), at = (k) => Number(q.get(k));
    const idx = (f) => { const i = list.findIndex(f); return i < 0 ? list.length : i; };
    let from, to;
    if (q.has('before')) { to = idx((m) => m.id >= at('before')); from = Math.max(0, to - n); }
    else if (q.has('after')) { from = idx((m) => m.id > at('after')); to = Math.min(list.length, from + n); }
    else if (q.has('around')) { from = Math.max(0, idx((m) => m.id >= at('around')) - Math.floor(n / 2)); to = Math.min(list.length, from + n); }
    else {
      to = list.length; from = Math.max(0, to - n);
      if (unread && !q.has('latest') && unread < list[from]?.id) return page(`${path}&around=${unread}`); // 안 읽은 첫 글이 한 쪽보다 앞이면 그 둘레부터(server.js 와 같음)
    }
    return { messages: list.slice(from, to).map((m) => ({ ...m })), hasMore: from > 0, hasNewer: to < list.length };
  };
  // 끊고 이을 수 있는 서버(net). posts: 닿은 보내기, ups: 올린 파일, refuse(본문): 거절할 오류, lose: 글은 만들고 답만 잃음, drop: 연결된 채 그 수만큼 닿지 못함
  const offline = () => Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline', status: 0 });
  Object.assign(server, { cut: false, posts: [], ups: [], refuse: () => null, lose: false, drop: 0, made: new Map() });
  const netApi = async (method, path, body) => {
    await null;
    if (server.cut) throw offline();
    const [, sentId] = /\/messages\/sent\/([\w-]+)$/.exec(path) || [];
    if (sentId) return { messages: server.made.has(sentId) ? [server.made.get(sentId)] : [] };
    if (method !== 'POST' || !/\/messages$/.test(path)) return api(method, path, body);
    if (server.drop > 0) { server.drop -= 1; throw offline(); }
    server.posts.push(body);
    if (server.gate) await server.gate;
    const error = server.made.has(body.clientId) ? null : server.refuse(body);
    if (error) throw Object.assign(new Error(error.message), { status: 409, ...error });
    if (!server.made.has(body.clientId)) {
      const m = { ...post(server.list.at(-1).id + step, { authorId: 1, authorName: '나', body: body.body, createdAt: new Date().toISOString(), meta: { ...body.meta, ...(body.files ? { files: body.files.map((id) => ({ id, name: server.ups.find((f) => f.id === id)?.name, size: 3 })) } : {}) } }), ...(body.threadId ? { threadId: body.threadId } : {}) };
      server.made.set(body.clientId, m);
      if ((body.threadId || 0) === threadId) server.list.push(m); // 스레드 답글의 채널 사본은 이 화면의 목록이 아니에요
    }
    if (server.lose || server.cut) throw offline();
    return { messages: [{ ...server.made.get(body.clientId) }] };
  };
  const api = async (method, path, body) => {
    if (/\/read$/.test(path)) { reads.push(body.lastId); return {}; }
    if (method === 'POST' && /\/messages$/.test(path)) { // 보내기: 글은 바로 만들어지고, 답은 붙들어 둘 수 있어요
      const m = mine(server.list.at(-1).id + step, { authorId: 1, authorName: '나', body: body.body, createdAt: new Date().toISOString(), meta: {} });
      server.list.push(m);
      if (server.hold) await new Promise((ok, no) => held.push({ path: 'POST', ok, no }));
      return { messages: [{ ...m }] };
    }
    if (snap?.membersLite && /members\?fields=mention/.test(path)) return mention ? { members: mention } : new Promise(() => {}); // 명단은 아직 오는 중
    if (!/^\/api\/rooms\/7(\/threads\/\d+)?\?/.test(path)) return {};
    asked.push(path);
    if (server.fail) throw Object.assign(new Error('연결이 끊겼어요.'), { status: 0 });
    let got = page(path);
    if (server.hold) { await new Promise((ok, no) => held.push({ path, ok, no })); if (server.fresh) got = page(path); }
    const { messages, ...edge } = got;
    if (/threads/.test(path)) return { root: { ...post(threadId), thread: { count: server.list.length } }, replies: messages, ...edge };
    if (/before|after/.test(path)) return got;
    const lastReadId = unread ? unread - step : total * step + base;
    return { ...snap, room: { id: 7, title: '개발', kind: dm ? 'dm' : 'discussion', spaceId: 1, memberCount: 3, ...(dm && { dm: { userId: 5, name: '김하나' } }), ...server.room }, me: { userId: 1, lastReadId }, firstUnreadId: unread || null, members: [{ userId: 1, name: '나', lastReadId }, { userId: 5, name: '김하나', aiStatus: 'offline' }, { userId: 6, name: '박세찬', aiStatus: 'offline' }], pins, tasks: [], ...(/limit=1&/.test(path) ? {} : got) };
  };
  const room = quietRoom({ epoch: 1, user: me, api, on: (kind, fn) => { if (kind === 'event') heard.add(fn); if (kind === 'foreground') front.add(fn); if (kind === 'state') linked.add(fn); if (kind === 'view') viewed.add(fn); return noop; }, off: (kind, fn) => { heard.delete(fn); viewed.delete(fn); front.delete(fn); linked.delete(fn); },
    content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet } });
  if (net) {
    const uploadFile = async (roomId, bytes, { name }) => { await null; if (server.cut) throw offline(); server.ups.push({ id: `f${server.ups.length + 1}`, name }); return { id: server.ups.at(-1).id }; };
    Object.assign(room, { api: netApi, uploadFile, drafts, conn: { state: { status: 'connected', reason: '' }, get readable() { return !server.cut; } } });
    Object.defineProperty(room, 'connected', { get: () => !server.cut });
  }
  if (saved) roomDraft(room, 1, 7, threadId || null).position = saved;
  const props = { room, roomId: 7, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '개발', app: { user: me, rooms: [] }, onBack: noop, onThread: noop, onTurnChanged: noop, toast: (...a) => toasts.push(a), ...(dm && { dmHint: true }), ...(threadId && { threadId }), ...(start && { focusId: start }), ...more };
  await s.open(RoomScreen, props);
  el = s.all('.messages')[0];
  const max = () => Math.max(0, tall() - size.h);
  let edge = -1; // loose: 마지막으로 당길 때의 끝
  Object.defineProperties(el, { clientHeight: { get: () => size.h }, scrollHeight: { get: () => Math.max(size.h, tall()) }, scrollTop: { configurable: true, get: () => { const end = max(); if (top > end && (!loose || end !== edge)) top = end; edge = end; return top; }, set: (v) => { top = Math.max(0, Math.min(Math.round(v), max())); } } });
  el.scrollTo = ({ top: v, behavior }) => { if (behavior === 'smooth') throw new Error('대화 목록은 앱이 장면마다 굴려요(setTop.js glideEnd·goTo)'); el.scrollTop = v; };
  const tick = async () => { for (let i = 0; i < 3; i += 1) await s.settle(); if (watching.size) await s.run(lay); };
  let looked = 0; // 지금까지 화면에 보인(맨 아래 가까이면 끝까지 본) 가장 뒤의 글
  const look = () => { let y = -el.scrollTop; for (const row of rows()) { if (y < size.h + 80) looked = Math.max(looked, Number(row.id.slice(2)) || 0); y += h(row); } };
  const rest = async (ms = 0) => {
    await tick();
    if (ms) await s.run(() => new Promise((ok) => { setTimeout(ok, ms); }));
    for (let i = 0; i < 12 && el.scrollTop !== told; i += 1) { for (const fn of el.first || []) fn(); told = el.scrollTop; look(); await s.run(() => { s.propsOf(el)?.onScroll?.({ currentTarget: el }); }); await tick(); }
    look();
  };
  const say = (msg) => s.run(() => { for (const fn of [...heard]) fn(msg); });
  const state = () => s.run(() => { for (const fn of [...linked]) fn(room.conn.state); });
  const p = {
    /** 연결을 끊어요(band: 연결 띠가 뜰 만큼 지남. 거짓이면 끊긴 직후) · 다시 이어요(앱이 다시 이어졌을 때 하는 일: 화면은 hello 로 다시 받고, 앱은 settleUnsent 를 불러요) */
    cut: async (band = true) => { server.cut = true; room.conn.state = { status: 'waiting', reason: 'busy' }; await state(); if (band) await s.open(RoomScreen, { ...props, offline: true }); },
    link: async () => { server.cut = false; room.conn.state = { status: 'connected', reason: '' }; await state(); await s.open(RoomScreen, props); await say({ type: 'hello' }); await s.run(() => { void settleUnsent(room, 1); }); await rest(); },
    room, draft: () => roomDraft(room, 1, 7, threadId || null),
    /** 화면 맨 끝의 내 글들: [글, 표시]. 표시는 시계(기다림)·돎(보내는 중)·↻(보내지 못함)·''(간 글) */
    tail: (n) => rows().slice(-n).map((row) => {
      const labels = (x) => [x.getAttribute?.('aria-label'), ...(x.childNodes || []).flatMap(labels)];
      const all = labels(row);
      return [/글 [가-힣]+\./.exec(row.textContent)?.[0] || row.textContent, all.includes('연결되면 보내요') ? '시계' : all.includes('보내지 못했어요. 다시 보내기') ? '↻' : row.textContent.includes('보내는 중') ? '돎' : ''];
    }),
    /** 이 채널을 보고 있다고 서버에 다시 알림(session.js #sendView): 서버는 지금 도는 에이전트를 다시 알려요 */
    view: (id = 7) => s.run(() => { for (const fn of [...viewed]) fn(id); }),
    /** 앱이 뒤로 감 · 다시 앞에 옴 */
    back: () => { room.backgrounded = true; }, fore: () => { room.backgrounded = false; return s.run(() => { for (const fn of [...front]) fn(); }); },
    size, lay: async () => { await s.run(lay); await rest(); },
    s, el, mine, asked, reads, toasts, server, held, rest, say, rows,
    event: (event, data) => say({ type: 'event', roomId: 7, event, data }),
    ids: () => rows().map((row) => Number(row.id.slice(2))),
    n: () => rows().length,
    /** 화면 맨 위에 걸친 글과 그 자리 */
    at: () => { let y = -el.scrollTop; for (const row of rows()) { if (y + h(row) > 0) return `${row.id}@${y}`; y += h(row); } return ''; },
    /** 그 글이 화면에서 있는 높이 */
    where: (id) => { let y = -el.scrollTop; for (const row of rows()) { if (row.id === `m-${id}`) return y; y += h(row); } return null; },
    seen: () => { let y = -el.scrollTop; const out = []; for (const row of rows()) { if (y + h(row) > 0 && y < size.h) out.push(Number(row.id.slice(2))); y += h(row); } return out; },
    looked: () => looked,
    fromEnd: () => el.scrollHeight - el.scrollTop - size.h,
    /** iOS 웹뷰가 앱이 정한 자리를 앞 자리로 되돌림(손을 대지 않아도 굴림 알림이 와요) */
    webview: async (v) => { if (loose && el.scrollTop >= 0) top = v; else el.scrollTop = v; await rest(); },
    /** 시계를 넘겨요. 시계를 붙들어 두는 시험은 제 것으로 바꿔요 */
    later: (ms) => { ahead += ms; },
    /** 사람이 한참 뒤에 굴리고 멈춤(바로 뒤에 온 것은 웹뷰가 되돌렸거나 앞 배치로 센 것으로 읽혀요: setTop.js) */
    scroll: async (v) => { p.later(250); p.hand(); p.later(5000); el.scrollTop = v; if (v > 1e8) told = -1; await rest(); p.later(250); },
    /** 장면을 하나 넘겨요. 굴러가던 것이 없으면 false */
    frame: async (ms = 16) => { let more = glidesDown(el); p.later(ms); await s.run(() => (draw ? void (more = draw()) : new Promise((ok) => { setTimeout(ok, 1); }))); await rest(); return more; },
    /** 굴러가던 것이 닿을 때까지 */
    arrive: async () => { for (let i = 0; i < 60 && await p.frame(); i += 1); },
    hand: () => { for (const fn of el.listeners.wheel || []) fn({}); },
    touch: (n, y, kind = n ? 'touchstart' : 'touchend') => s.run(() => { for (const fn of el.listeners[kind] || []) fn({ target: el, touches: Array.from({ length: n }, () => ({ target: el, clientY: y })) }); }),
    drag: (y) => p.touch(1, y, 'touchmove'),
    come: async (id, more) => { const m = mine(id, more); server.list.push(m); await p.event('message.created', { ...m }); await rest(); },
    /** 붙들어 둔 답을 하나 보내요(ok 가 거짓이면 끊김) */
    let: async (i = 0, ok = true) => { const [x] = held.splice(i, 1); if (ok) x?.ok(); else x?.no(Object.assign(new Error('연결이 끊겼어요.'), { status: 0 })); await rest(); return x?.path; },
    /** 글을 적어 보내요(답은 held 에 'POST' 로). 만들어진 글을 돌려줘요 */
    send: async (text) => { await s.type('.composer-input', text); await s.run(() => { s.propsOf(s.all('.composer-send')[0]).onClick({ preventDefault() {}, stopPropagation() {} }); }); await rest(); return server.list.at(-1); },
    /** 그 말이 화면에 보이는 수 */
    count: (text) => rows().filter((row) => row.textContent.includes(text)).length,
    letAll: async () => { while (held.length) await p.let(); },
    bottomButton: () => s.all('.to-bottom')[0],
    /** 서버의 진짜 목록과 견줘 빠지거나 겹치거나 차례가 틀린 곳. 없으면 '' */
    wrong: () => {
      const ids = p.ids().filter((id) => id && id !== threadId), all = server.list.filter((m) => m.id > server.floor && m.locked !== 'gone').map((m) => m.id), i = all.indexOf(ids[0]);
      for (let k = 0; k < ids.length; k += 1) if (ids[k] !== all[i + k]) return `${k}번째 ${ids[k]}(있어야 할 것 ${all[i + k]}), 앞 ${ids[k - 1]}`;
      return '';
    },
  };
  await rest();
  if (!opening) await p.scroll(1e9);
  return p;
}
/** 위로 넘겨 앞 글을 이어 받아요: 받아 둔 첫 글이 till 앞이 될 때까지 */
export async function up(p, till) { for (let i = 0; i < 90 && p.ids()[0] > till; i += 1) await p.scroll(40); }
