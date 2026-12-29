// Mac 채널·스레드: 안 읽은 첫 글부터 연 채널은 맨 아래까지 봐야 읽음이에요. 굴리지 않아도 끝이 다 보이게 되면(창이 커짐, 여러 줄 입력이 비워짐, 글이 줄어듦) 그때도 읽음이고, 자리는 옮기지 않아요.
// 진짜 Room.jsx·ThreadPanel.jsx 를 글마다 높이가 있는 작은 목록에 그려 봐요. 폰은 mobile/test/room-open.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { END_PX, endInView } from '../src/lib/toBottom.js';

const mods = await loadMac({ Room: 'src/components/Room.jsx', ThreadPanel: 'src/components/ThreadPanel.jsx' });
const noop = () => {};
const user = { id: 1, name: '나', email: 'me@example.com' };
const members = [{ userId: 1, name: '나', ai: 'none' }, { userId: 5, name: '김하나', ai: 'none' }, { userId: 6, name: '박세찬', ai: 'none' }];
const post = (id, extra) => ({ id, roomId: 7, kind: 'chat', authorId: 5 + (id % 2), authorName: id % 2 ? '박세찬' : '김하나', body: `글 ${id}`, bodyRev: 0, meta: {}, reactions: [], createdAt: new Date(Date.UTC(2026, 11, 20) + id * 600_000).toISOString(), ...extra });

/** 굴러가는 칸(sel)에 글마다 100px 을 줘요. size.h 는 칸 높이, lay() 는 브라우저처럼 크기가 바뀐 것을 알려요 */
async function open(t, sel, draw) {
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  t.after(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
  const s = await mac(t, mods, { room: { api: async () => ({}) } });
  const size = { h: 600 }, watching = new Set();
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(node) { if (node === el) watching.add(this); } unobserve() {} disconnect() { watching.delete(this); } };
  let el = null, top = 0, told = 0;
  const rows = () => (el ? el.querySelectorAll('[data-mid]').filter((x) => !x.parentNode.closest?.('[data-mid]')) : []);
  const tall = () => rows().length * 100;
  const make = s.doc.createElement;
  s.doc.createElement = (tag) => {
    const node = make(tag);
    const mine = () => { if (!el && node.getAttribute('class')?.split(' ').includes(sel)) el = node; return el === node; };
    const at = () => { const i = rows().indexOf(node); return i < 0 ? null : i * 100 - top; };
    return Object.defineProperties(node, {
      clientHeight: { get: () => (mine() ? size.h : 0) }, scrollHeight: { get: () => (mine() ? Math.max(size.h, tall()) : 0) },
      scrollTop: { get: () => (mine() ? (top = Math.max(0, Math.min(top, tall() - size.h))) : 0), set: (v) => { if (mine()) top = Math.max(0, Math.min(v, tall() - size.h)); } },
      getBoundingClientRect: { value: () => { mine(); const y = node === el ? 0 : at() ?? 0; return { top: y, bottom: y + (node === el ? size.h : 100), height: node === el ? size.h : 100, left: 0, right: 700, width: 700 }; } },
      offsetTop: { get: () => { el ||= s.all(`.${sel}`)[0]; const all = el?.querySelectorAll('[data-mid], .new-line') || [], list = rows(); return all.slice(0, Math.max(0, all.indexOf(node))).filter((x) => list.includes(x)).length * 100; } }, // 새 메시지 줄처럼 글이 아닌 것은 높이가 없어요
      scrollIntoView: { value: (o) => { mine(); const i = rows().indexOf(node); if (i >= 0) el.scrollTop = o?.block === 'center' ? i * 100 - (size.h - 100) / 2 : i * 100; } },
    });
  };
  await draw(s);
  const tick = async () => { await s.settle(); for (let i = 0; i < 6 && el.scrollTop !== told; i += 1) { told = el.scrollTop; await s.run(() => s.propsOf(el).onScroll({ currentTarget: el })); } };
  await tick();
  return { s, size, top: () => el.scrollTop, left: () => el.scrollHeight - el.scrollTop - size.h, lay: async () => { await s.run(() => { for (const o of [...watching]) o.fn([]); }); await tick(); }, scroll: async (v) => { el.scrollTop = v; await tick(); }, tick };
}
async function openRoom(t, { n = 20, marker = 15, extra } = {}) {
  let reads = 0;
  const bottomRef = { current: true };
  const room = { id: 7, title: '개발', kind: 'discussion', spaceId: 1, createdBy: 1, memberCount: 3 };
  const props = (more) => ({ snap: { room, members, me: { ...members[0], lastReadId: marker - 1 }, messages: Array.from({ length: n }, (_, i) => post(i + 1)), pins: [], tasks: [], passes: [], decisions: [], artifacts: [], openRequests: [], hasMore: false, hasNewer: false, ...more },
    user, info: { ...room, joined: true }, local: null, connected: true, draftKey: 'd7', progress: {}, marker, focus: null, pendingQuestions: new Set(), bottomRef, onReachBottom: () => { reads += 1; }, onPost: noop, onToast: noop, onLoadOlder: async () => false, onLoadNewer: async () => false, onLatest: async () => {}, onFocusDone: noop, onPanel: noop, onRoomAction: noop, onThread: noop });
  const p = await open(t, 'thread', (s) => s.open(mods.Room, props(extra)));
  return { ...p, bottomRef, reads: () => reads };
}

test('끝이 다 보이는지: 목록 아래 여백보다 조금만 남을 때까지', () => {
  const el = (left) => ({ scrollHeight: 5000, clientHeight: 600, scrollTop: 5000 - 600 - left });
  assert.deepEqual([el(-20), el(0), el(END_PX), el(END_PX + 1), null, { ...el(0), clientHeight: 0 }].map(endInView), [true, true, true, false, false, false]);
});

test('Mac 채널: 안 읽은 첫 글로 연 뒤 칸이 커져 끝이 다 보이면 굴리지 않아도 맨 아래', async (t) => {
  const p = await openRoom(t);
  assert.equal(p.left(), 120, '새 메시지 줄부터 보이고, 끝은 아직 아래에');
  assert.deepEqual([p.bottomRef.current, p.reads()], [false, 0]);
  const was = p.top();
  p.size.h = 660; await p.lay();
  assert.deepEqual([p.bottomRef.current, p.reads()], [false, 0], '마지막 글이 아직 잘려 보임');
  p.size.h = 720; await p.lay();
  assert.deepEqual([p.bottomRef.current, p.reads(), p.top()], [true, 1, was]);
});
test('Mac 채널: 더 새 글을 받지 않은 예전 범위의 끝은 다 보여도 맨 아래가 아님', async (t) => {
  const p = await openRoom(t, { extra: { hasNewer: true } });
  p.size.h += p.left(); await p.lay();
  assert.deepEqual([p.left(), p.bottomRef.current, p.reads()], [0, false, 0]);
});
test('Mac 스레드: 고른 댓글로 연 뒤 칸이 커져 끝이 다 보이면 굴리지 않아도 맨 아래(막 옮긴 동안은 그 자리를 지킴)', async (t) => {
  const seen = [];
  const thread = { rootId: 100, viewId: 1, nonce: 1, focusId: 110, root: post(100, { thread: { count: 20 } }), replies: Array.from({ length: 20 }, (_, i) => post(101 + i, { threadId: 100 })), hasMore: false, hasNewer: false };
  const room = { id: 7, title: '개발', kind: 'discussion', spaceId: 1, createdBy: 1 };
  const real = performance.now, opened = performance.now(); // 막 옮긴 동안(FOUND_MS)은 멈춘 시계로 재요. 그리는 데 오래 걸려도 그 사이가 지나지 않게
  t.after(() => { performance.now = real; });
  performance.now = () => opened;
  const p = await open(t, 'thread-scroll', (s) => s.open(mods.ThreadPanel, { thread, snap: { room, members, me: members[0], messages: [], tasks: [] }, user, connected: true, onReadPosition: (v) => seen.push(v), onToast: noop, onClose: noop, onThread: noop, pending: [] }));
  assert.equal(seen.at(-1), false);
  const was = p.top();
  p.size.h += p.left();
  await p.lay();
  assert.equal(seen.at(-1), false, '막 옮긴 동안');
  performance.now = () => opened + 4000;
  await p.lay();
  assert.deepEqual([seen.at(-1), p.top()], [true, was]);
});
