import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticeChipFor, noticeList, pinnedTime, pickNotice, noticeLine, noticeWho, isNoticeFolded, loadFolded, saveFolded } from '../src/lib/notice.js';

const pin = (messageId, pinnedAt, extra = {}) => ({ messageId, pinnedAt, body: `글 ${messageId}`, authorName: '나래', pinnedByName: '나래', ...extra });
const memory = () => { const d = {}; return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; }, removeItem: (k) => { delete d[k]; } }; };

test('가장 최근에 고정한 글이 맨 앞이고, 이 Mac 에 없는 글은 건너뜀', () => {
  const l = noticeList([pin(1, 100), pin(3, 300, { locked: 'gone' }), pin(2, 200)]);
  assert.deepEqual(l.map((p) => p.messageId), [2, 1]);
  assert.deepEqual(noticeList([pin(1, 100), pin(2, 200, { locked: 'waiting' })]).map((p) => p.messageId), [1], '아직 열리지 않은 공지는 열린 뒤에');
  assert.deepEqual(noticeList([]), []);
  assert.deepEqual(noticeList(undefined), []);
});

test('고정 시각이 같으면 나중 글이 먼저', () => {
  assert.deepEqual(noticeList([pin(1, 100), pin(2, 100)]).map((p) => p.messageId), [2, 1]);
});

test('ISO 고정 시각과 숫자형 고정 시각을 함께 정렬하고 원본 배열은 보존한다', () => {
  const old = pin(1, '2026-11-18T08:00:00.000Z');
  const newer = pin(2, '2026-11-18T09:00:00.000Z');
  const numeric = pin(3, 1794993000000);
  const input = [old, newer, numeric];
  assert.equal(pinnedTime(old), Date.parse(old.pinnedAt));
  assert.equal(pinnedTime(pin(4, 'bad')), 0);
  assert.deepEqual(noticeList(input).map((p) => p.messageId), [3, 2, 1]);
  assert.deepEqual(input.map((p) => p.messageId), [1, 2, 3]);
});

test('펼친 글은 고른 것이 있으면 그것, 없어졌으면 가장 최근 공지', () => {
  const l = noticeList([pin(1, 100), pin(2, 200)]);
  assert.equal(pickNotice(l, 1).messageId, 1);
  assert.equal(pickNotice(l, 9).messageId, 2);
  assert.equal(pickNotice([], 1), null);
});

test('공지 한 줄: 첫 줄만, Markdown 기호 제거, 잠긴 글은 기존 문구', () => {
  assert.equal(noticeLine(pin(1, 1, { body: '\n**배포 일정** 안내\n둘째 줄' })), '배포 일정 안내');
  assert.equal(noticeLine(pin(1, 1, { body: '# 제목\n본문' })), '제목');
  assert.equal(noticeLine(pin(1, 1, { body: '', locked: 'waiting' })), '메시지를 기다리는 중');
});

test('고정한 사람과 글쓴이가 같으면 한 번만, 다르면 둘 다, AI 글은 AI 표시', () => {
  assert.equal(noticeWho(pin(1, 1)), '나래');
  assert.equal(noticeWho(pin(1, 1, { pinnedByName: '다온' })), '나래 · 다온 님이 올림');
  assert.equal(noticeWho(pin(1, 1, { authorIsAi: true, pinnedByName: '다온' })), '나래님의 봇 · 다온 님이 올림');
});

test('접어 둔 기록은 접은 뒤 새 공지가 고정될 때만 다시 펼쳐지고, 최근 공지를 내리기만 하면 접힌 채', () => {
  const before = noticeList([pin(1, 100), pin(2, 200)]);
  assert.equal(isNoticeFolded(before, 2), true);
  const after = noticeList([pin(1, 100), pin(2, 200), pin(5, 300)]);
  assert.equal(isNoticeFolded(after, 2), false);
  // 가장 최근 공지(2)를 내리기만 함: 남은 공지(1)는 접을 때보다 먼저 고정된 것이라 접힌 채(예전에는 다시 펼쳐짐)
  assert.equal(isNoticeFolded(noticeList([pin(1, 100)]), 2), true);
  // 그 뒤 새로 고정하면 다시 펼쳐짐
  assert.equal(isNoticeFolded(noticeList([pin(1, 100), pin(6, 400)]), 2), false);
  assert.equal(isNoticeFolded([], 2), false);
  assert.equal(isNoticeFolded(before, null), false);
});

test('접은 기록은 방마다 저장하고 저장소 오류는 삼킴', () => {
  const s = memory();
  saveFolded('a', 7, s, 1000);
  assert.deepEqual(loadFolded('a', s), { id: 7, at: 1000 });
  assert.equal(loadFolded('b', s), null);
  saveFolded('a', null, s);
  assert.equal(loadFolded('a', s), null);
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.equal(loadFolded('a', broken), null);
  assert.doesNotThrow(() => saveFolded('a', 1, broken));
});

test('방과 미리보기의 공지 칩은 새 공지에만 점을 붙이고 펼친 동안에는 사라져요', () => {
  const notices = [pin(7, 100)];
  assert.equal(noticeChipFor([], null), null);
  assert.deepEqual(noticeChipFor(notices, null), { unseen: true });
  assert.deepEqual(noticeChipFor(notices, 7), { unseen: false });
  assert.equal(noticeChipFor(notices, null, true), null);
});
