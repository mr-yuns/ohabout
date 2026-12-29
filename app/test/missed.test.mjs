// "안 읽은 메시지 N개 · [요약]" 띠(S2B-11·S2B-12): 떠 있는 머리글 아래에 보이는지, 채널로 돌아올 때 그때의 안 읽은 글로 새로 정하는지.
// 진짜 Room.jsx 를 그려 머리 아래 줄들의 순서를 얻고, 진짜 CSS 파일의 규칙으로 자리를 계산해요(실제 창의 elementFromPoint 확인은 검사 기록에).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';
import { MISSED_MIN, missedOf } from '../src/lib/missed.js';

const mods = await loadMac({ Room: 'src/components/Room.jsx', ChatPreview: 'src/components/ChatPreview.jsx' });
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ME = 1;
const post = (id, extra) => ({ id, roomId: 7, kind: 'chat', authorId: 5, authorName: '박세찬', body: `글 ${id}`, bodyRev: 0, meta: {}, reactions: [], createdAt: '2026-12-20T01:00:00Z', ...extra });
const posts = (from, to, extra) => Array.from({ length: to - from + 1 }, (_, i) => post(from + i, extra));
const snapOf = (messages, lastReadId, ai = 'claude') => ({ me: { userId: ME, ai, lastReadId }, messages });

// ---------- 언제 보일지

test('처음 연 채널: 서버가 센 안 읽은 수로 정하고, 요약할 구간은 읽은 곳부터', () => {
  const s = snapOf(posts(41, 60), 5);
  assert.deepEqual(missedOf(s, { count: 55, meId: ME }), { afterId: 5, count: 55 }, '받은 한 쪽보다 많아도 서버의 수');
  assert.equal(missedOf(s, { count: MISSED_MIN - 1, meId: ME }), null);
  assert.equal(missedOf(snapOf(posts(41, 60), 5, 'none'), { count: 55, meId: ME }), null, '봇을 쓰지 않으면 권하지 않음');
  assert.equal(missedOf({ messages: [] }, { count: 55 }), null, '들어가지 않은 채널');
});

test('돌아온 채널: 떠난 뒤에 쌓인 글만 세고, 이미 본 글·내 글·스레드 답글은 세지 않음', () => {
  // 1~20 을 보고 떠난 뒤 21~32 가 쌓임. 처음 열 때 받은 읽은 곳(0)은 옛값이고 앱이 읽음으로 알린 곳은 20
  const s = snapOf(posts(1, 32), 0);
  assert.deepEqual(missedOf(s, { unread: 12, readTo: 20, meId: ME }), { afterId: 20, count: 12 });
  assert.equal(missedOf(snapOf(posts(1, 25), 0), { unread: 5, readTo: 20, meId: ME }), null, '본 20개를 다시 세지 않음');
  assert.equal(missedOf(s, { unread: 0, readTo: 20, meId: ME }), null, '다른 기기에서 읽었으면 권하지 않음');
  assert.equal(missedOf(s, { unread: 12, readTo: 32, meId: ME }), null, '읽음이 서버에 닿기 전에 돌아와도 본 글은 본 글');
  assert.equal(missedOf(s, { unread: 12, readTo: Number.MAX_SAFE_INTEGER, meId: ME }), null, '모두 읽음을 보내는 중');
  assert.equal(missedOf(snapOf([...posts(1, 20), ...posts(21, 32, { authorId: ME })], 0), { unread: 12, readTo: 20, meId: ME }), null, '내 글');
  assert.equal(missedOf(snapOf([...posts(1, 20), ...posts(21, 25)], 0), { unread: 25, readTo: 20, meId: ME }), null, '방 목록의 수에는 스레드 답글이 섞여 있어 그대로 쓰지 않음');
});

test('닫거나 요약한 뒤: 같은 글로는 다시 뜨지 않고, 그 뒤로 다시 많이 쌓이면 그 글만', () => {
  const s = snapOf(posts(1, 32), 20);
  assert.ok(missedOf(s, { count: 12, meId: ME }));
  assert.equal(missedOf(s, { count: 12, doneTo: 32, meId: ME }), null, '읽지 않고 닫았어도');
  assert.equal(missedOf(s, { unread: 12, doneTo: 32, meId: ME }), null);
  assert.equal(missedOf(snapOf(posts(1, 40), 20), { count: 20, doneTo: 32, meId: ME }), null, '닫은 뒤 8개');
  assert.deepEqual(missedOf(snapOf(posts(1, 44), 20), { count: 24, doneTo: 32, meId: ME }), { afterId: 32, count: 12 });
});

test('화면: 채널을 열 때·돌아올 때·창으로 돌아올 때 모두 이 함수로 새로 정하고, 닫기와 요약은 그때의 끝을 기억함', () => {
  const app = read('src/App.jsx');
  assert.match(app, /setMissed\(missedAt\(currentId, hit\.snap\)\);/, '기억해 둔 화면으로 돌아올 때');
  assert.doesNotMatch(app, /hit\.missed|missed: m && m\.roomId/, '떠날 때의 값을 되살리지 않음');
  assert.match(app, /if \(freshOpen\.current\.delete\(id\)\) \{\s*setMarker\(unreadLine\);\s*setMissed\(missedAt\(id, s, true\)\);/, '처음 열 때');
  assert.match(app, /const m = missedAt\(id, s, true\);[^\n]*\n\s*if \(m\) setMissed\(m\);/, '돌아온 뒤 서버의 답이 왔을 때');
  const back = app.slice(app.indexOf('    const back = () => {\n      const s = snapRef.current;'), app.indexOf("window.addEventListener('focus', back);"));
  assert.ok(back.indexOf('missedAt(') > 0 && back.indexOf('missedAt(') < back.indexOf('markRead();'), '읽음으로 바꾸기 전에 셈');
  assert.match(app, /onDismissMissed=\{\(\) => missedOver\(snap\.room\.id\)\}/);
  const run = app.slice(app.indexOf('    summarize: () => {'), app.indexOf('    ticket: async ('));
  assert.match(run, /await window\.room\.aiSummarize\(roomId, m\.afterId\);\n\s*missedOver\(roomId\);/, '요약이 맡겨진 뒤에만 끝난 것으로');
  assert.ok(!/missedOver/.test(run.slice(run.indexOf('} catch'))), '맡기지 못했으면 띠를 남겨 다시 누를 수 있음');
  assert.match(app, /readSent\.current\.clear\(\);\n\s*missedDone\.current\.clear\(\);/, '계정이 바뀌면 비움');
});

// ---------- 어디에 보일지

// 쓰는 꼴만 아는 작은 CSS 계산기: 클래스·:is()·자식(>)·형제(+ ~)·자손. 다른 꼴(상태·속성·매체 조건)이 붙은 규칙은 이 창의 기본 모습에 닿지 않아 건너뛰어요.
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
function rulesOf(css) {
  const out = [];
  let depth = 0, head = '', body = '';
  for (const c of strip(css)) {
    if (c === '{') { depth += 1; if (depth === 1) continue; }
    if (c === '}') { depth -= 1; if (depth === 0) { if (!head.trim().startsWith('@')) out.push([head.trim(), body]); head = ''; body = ''; continue; } }
    if (depth === 0) head += c; else body += c;
  }
  return out;
}
const splitTop = (s) => { const out = []; let d = 0, cur = ''; for (const c of s) { if (c === '(') d += 1; if (c === ')') d -= 1; if (c === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += c; } return [...out, cur.trim()]; };
function compound(sel, node) {
  const is = [...sel.matchAll(/:is\(([^()]*)\)/g)];
  const rest = sel.replace(/:is\([^()]*\)/g, '');
  if (!/^(\.[\w-]+)*$/.test(rest) || !node) return false;
  return (rest.match(/\.[\w-]+/g) || []).every((c) => node.cls.includes(c.slice(1))) && is.every(([, list]) => splitTop(list).some((s) => compound(s, node)));
}
function matches(sel, node) {
  const parts = sel.replace(/\s*([>+~])\s*/g, ' $1 ').trim().split(/ +(?![^(]*\))/);
  const walk = (i, at) => {
    if (i < 0) return true;
    const comb = /^[>+~]$/.test(parts[i]) ? parts[i--] : ' ';
    const list = comb === '+' ? [at.prev] : comb === '~' ? at.before : comb === '>' ? [at.parent] : at.parents;
    return list.some((n) => n && compound(parts[i], n) && walk(i - 1, n));
  };
  return compound(parts.at(-1), node) && walk(parts.length - 2, node);
}
const weight = (sel) => (sel.match(/\.[\w-]+/g) || []).length - [...sel.matchAll(/:is\(([^()]*)\)/g)].reduce((n, [, l]) => n + (l.match(/\.[\w-]+/g) || []).length - Math.max(...splitTop(l).map((s) => (s.match(/\.[\w-]+/g) || []).length)), 0);
const SHEETS = [...read('src/main.jsx').matchAll(/^import '\.\/(.+\.css)';/gm)].flatMap(([, f]) => rulesOf(read(`src/${f}`)));
const topOf = (v) => (/var\(--head-h\)/.test(v) ? 56 : parseFloat(v) || 0);
function box(node) {
  const got = { margin: [0, 0], padding: [0, 0] };
  for (const [heads, body] of SHEETS) for (const sel of splitTop(heads)) {
    if (!/margin|padding/.test(body) || !matches(sel, node)) continue;
    for (const kind of ['margin', 'padding']) for (const [, prop, v] of body.matchAll(new RegExp(`(?:^|[;\\s])(${kind}(?:-top)?):\\s*([^;}]+)`, 'g')))
      if (weight(sel) >= got[kind][1]) got[kind] = [topOf(v), weight(sel)];
  }
  return { margin: got.margin[0], padding: got.padding[0] };
}

const user = { id: ME, name: '나', email: 'me@example.com' };
const members = [{ userId: ME, name: '나', ai: 'claude' }, { userId: 5, name: '박세찬', ai: 'none' }];
const FLOW = { n: '2', label: '기획', text: '기획을 올려 주세요', tone: 'warn', countText: '', checks: 0, aria: '2단계', cta: { kind: 'plan', label: '올리기' } };
const STRIP = { approval: 'approval-strip', store: 'approval-strip store-strip', update: 'approval-strip manage-strip update-strip' };

async function draw(t, { tops = [], flow = false, notice = false, missed = null, on = {} } = {}) {
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  t.after(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
  const s = await mac(t, mods, { room: { api: async () => ({}) } });
  const room = { id: 7, title: '개발', kind: 'discussion', spaceId: 1, createdBy: 1, memberCount: 2 };
  const pins = notice ? [{ messageId: 1, by: 5, at: '2026-12-20T01:00:00Z', message: post(1) }] : [];
  await s.open(mods.Room, { snap: { room, members, me: { ...members[0], lastReadId: 0 }, messages: posts(1, 12), pins, tasks: [], passes: [], decisions: [], artifacts: [], openRequests: [], hasMore: false, hasNewer: false },
    user, info: { ...room, joined: true }, local: null, connected: true, draftKey: 'd7', progress: {}, marker: null, focus: null, pendingQuestions: new Set(), bottomRef: { current: true },
    topStrip: tops.length ? React.createElement(React.Fragment, null, tops.map((k) => React.createElement('div', { key: k, className: STRIP[k] }, k))) : null,
    flowLine: flow ? FLOW : null, missed, onReachBottom() {}, onPost() {}, onToast() {}, onLoadOlder() {}, onSummarize() {}, onDismissMissed() {}, ...on });
  const main = s.all('.main')[0];
  const parent = { cls: String(main.getAttribute('class')).split(' '), before: [], parents: [], prev: null, parent: null };
  const kids = [];
  for (const el of main.children) {
    const cls = String(el.getAttribute('class') || '').split(' ');
    if (cls.includes('room-header')) continue; // 떠 있어 자리를 차지하지 않음
    kids.push({ cls, el, parent, parents: [parent], before: [...kids], prev: kids.at(-1) || null });
    if (cls.includes('thread')) break;
  }
  return { s, kids };
}

test('띠는 어떤 줄과 함께 있어도 떠 있는 머리글 아래에서 시작하고, 자리를 두 번 내리지 않음', async (t) => {
  const TOPS = [[], ['approval'], ['store'], ['store', 'approval', 'update']];
  for (const tops of TOPS) for (const flow of [false, true]) for (const notice of [false, true]) for (const missed of [null, { roomId: 7, afterId: 0, count: 12 }]) {
    const name = `${[...tops, flow && '진행 줄', notice && '공지', missed && '요약 띠'].filter(Boolean).join(' + ') || '줄 없음'}`;
    await t.test(name, async (t2) => {
      const { kids } = await draw(t2, { tops, flow, notice, missed });
      const rows = kids.filter((k) => !k.cls.includes('skip-link'));
      assert.deepEqual(rows.map((k) => k.cls[0]), [...tops.map(() => 'approval-strip'), ...(flow ? ['flow-bar'] : []), ...(notice ? ['notice-bar'] : []), ...(missed ? ['missed-strip'] : []), 'thread']);
      const downs = rows.slice(0, -1).map((k) => box(k).margin);
      if (downs.length) assert.ok(downs[0] >= 56 && downs.slice(1).every((n) => n === 0), `머리글만큼 내린 것은 첫 줄뿐이어야 해요: ${downs.join(', ')}`);
      assert.equal(box(rows.at(-1)).padding, downs.length ? 0 : 56, '글 목록의 위 여백');
    });
  }
});

test('분할 화면의 포커스 없는 칸도 같은 띠를 같은 자리에 그림(칸을 눌러 실제 대화가 되어도 글 목록이 움직이지 않게)', async (t) => {
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  t.after(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
  for (const missed of [null, { roomId: 7, afterId: 0, count: 12 }]) await t.test(missed ? '띠 있음' : '띠 없음', async (t2) => {
    const s = await mac(t2, mods, { room: { api: async () => ({}), aiLog: async () => [] } });
    const room = { id: 7, title: '개발', kind: 'discussion', spaceId: 1, createdBy: 1, memberCount: 2 };
    await s.open(mods.ChatPreview, { title: '개발', user, missed, flowLine: FLOW, snap: { room, members, me: { ...members[0], lastReadId: 0 }, messages: posts(1, 12), pins: [], tasks: [], passes: [], decisions: [], artifacts: [], openRequests: [] } });
    const strips = s.all('.preview-strips')[0];
    assert.deepEqual(strips.children.map((c) => String(c.getAttribute('class')).split(' ')[0]), ['flow-bar', ...(missed ? ['missed-strip'] : [])]);
  });
  assert.match(read('src/App.jsx'), /missed: missedAt\(id, s\), local: entry\.local/);
  assert.match(read('src/chatDesk.css'), /\.chat-preview \.preview-strips \{ display: contents; \}/, '두 화면의 줄이 같은 자리 규칙을 받게');
});

test('띠의 [요약]과 닫기를 누르면 맡긴 일이 불림', async (t) => {
  const did = [];
  const { s } = await draw(t, { missed: { roomId: 7, afterId: 0, count: 12 }, on: { onSummarize: async () => { did.push('요약'); }, onDismissMissed: () => did.push('닫기') } });
  assert.match(s.all('.missed-strip')[0].textContent, /안 읽은 메시지 12개/);
  await s.press('요약');
  await s.press('요약 안내 닫기');
  assert.deepEqual(did, ['요약', '닫기']);
});
