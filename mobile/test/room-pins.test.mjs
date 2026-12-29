// 채널 정보의 공지와 알림 스위치(D-34 15번): Mac 채널 정보와 같은 줄·같은 말. 공지를 누르면 그 글로 가고, 스위치는 바로 바뀌고 실패하면 되돌아와요.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { messageActions } from '../../app/src/lib/msgActions.js';
import { load, phone, quietRoom } from './support/screen.mjs';

const { default: RoomDetails } = await load('ui/RoomDetails.jsx');
const INFO = { id: 7, title: '배포 준비', visibility: 'private', kind: 'discussion' };
const SNAP = { room: INFO, members: [{ userId: 1, name: '나' }], me: { userId: 1 } };
const pin = (messageId, body, more = {}) => ({ messageId, body, authorName: '김하늘', pinnedByName: '김하늘', pinnedAt: '2026-12-01T00:00:00Z', ...more });

async function open(t, { pins = null, patch = async (body) => ({ prefs: { favorite: false, muted: body.muted } }), more = {} } = {}) {
  const calls = []; const said = []; const went = [];
  const page = await phone(t);
  const room = quietRoom({ api: async (method, path, body) => {
    if (method === 'PATCH') { calls.push([path, body]); return patch(body, calls.length); }
    return { ...SNAP, prefs: { muted: false }, messages: [], hasMore: false };
  } });
  const props = { room, roomId: 7, userId: 1, snapshot: SNAP, messages: [], hasMore: false, open: true, muted: false, onClose: () => went.push('close'), onJump: (id) => went.push(id), onProfile() {}, toast: (text, tone) => said.push([text, tone]), pins, ...more };
  await page.open(RoomDetails, props);
  await page.settle();
  return { page, calls, said, went, again: (next) => page.open(RoomDetails, { ...props, ...next }) };
}
const bell = (page) => page.all('label').find((x) => /알림/.test(x.textContent)).querySelector('input');
const on = (page) => page.propsOf(bell(page)).checked;

test('공지: 목록에 첫 줄과 쓴 사람이 보이고, 누르면 정보를 닫고 그 글로 가요', async (t) => {
  const { page, went } = await open(t, { pins: { list: [pin(31, '**회귀 시험** 다 돌렸어요\n둘째 줄'), pin(12, '롤백 담당', { pinnedByName: '박서준' })], onShow: null } });
  await page.press(/^공지/);
  assert.match(page.text(), /회귀 시험 다 돌렸어요/);
  assert.doesNotMatch(page.text(), /둘째 줄|공지 다시 보이기/);
  await page.press(/롤백 담당/);
  assert.deepEqual(went, ['close', 12]);
});

test('공지: 숨긴 공지는 여기서 다시 보이게 하고, 없으면 "없음"이라 누르지 못해요', async (t) => {
  let shown = 0;
  const { page, again } = await open(t, { pins: { list: [pin(31, '회귀 시험')], onShow: () => { shown += 1; } } });
  await page.press(/^공지/);
  await page.press(/공지 다시 보이기/);
  assert.equal(shown, 1);
  await again({ pins: { list: [], onShow: null } });
  await page.settle();
  const row = page.all('button').find((x) => /^공지/.test(x.textContent));
  assert.match(row.textContent, /없음/);
  assert.equal(page.propsOf(row).disabled, true);
});

test('알림 스위치: 누르면 답을 기다리지 않고 바뀌고, 저장하지 못하면 되돌리고 까닭을 말해요', async (t) => {
  let fail;
  const { page, calls, said } = await open(t, { patch: () => new Promise((_, no) => { fail = () => no(new Error('저장하지 못했어요.')); }) });
  assert.equal(on(page), true);
  await page.on(bell(page), 'onChange', { target: { checked: false } });
  assert.equal(on(page), false, '바로 바뀜');
  assert.deepEqual(calls, [['/api/rooms/7/prefs', { muted: true }]]);
  await page.run(() => fail());
  await page.settle();
  assert.equal(on(page), true, '되돌아옴');
  assert.deepEqual(said, [['저장하지 못했어요.', 'bad']]);
});

test('알림 스위치: 연달아 누르면 차례대로 보내고, 모두 실패하면 처음 값으로 돌아가요', async (t) => {
  const ends = [];
  const { page, calls } = await open(t, { patch: () => new Promise((_, no) => ends.push(() => no(new Error('끊김')))) });
  await page.on(bell(page), 'onChange', { target: { checked: false } });
  await page.on(bell(page), 'onChange', { target: { checked: true } });
  await page.on(bell(page), 'onChange', { target: { checked: false } });
  assert.equal(calls.length, 1, '앞 요청이 끝나기 전에는 보내지 않음(뒤바뀌지 않게)');
  for (let i = 0; i < 3; i += 1) { await page.run(() => ends[i]?.()); await page.settle(); }
  assert.equal(calls.length, 3);
  assert.equal(on(page), true);
});

test('공지 내리기: 공지를 숨겼어도, 채널 정보에서 왔어도 그 글을 길게 누른 메뉴에 있어요(Mac과 같은 말·같은 권한)', () => {
  const pinOf = (o) => messageActions({ canPost: true, pinned: true, ...o }).list.find((a) => a.id === 'pin')?.label;
  assert.equal(pinOf({ platform: 'phone' }), '공지 내리기');
  assert.equal(pinOf({ platform: 'phone' }), pinOf({ platform: 'mac' }));
  assert.equal(pinOf({ platform: 'phone', canPost: false }), undefined, '쓸 수 없는 채널');
  // 숨긴 것(foldedNotice)은 띠만 감춰요. 메뉴는 공지 전부(pinnedIds)를 봐요
  const src = fs.readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(src, /canPost: canWrite, inThread: !!threadId, pinned: pinnedIds\.has\(m\.id\)/);
  assert.match(src, /id === 'pin'\) \{ if \(pinnedIds\.has\(m\.id\)\) askUnpin\(m\.id\); else void pin\(m, true\); \}/);
  const from = src.split('\n').find((l) => /const pinnedIds = /.test(l));
  assert.ok(from && !/fold/i.test(from), from);
});
