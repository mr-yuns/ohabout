// 팀 공간 화면 규칙 시험: 방이 어느 공간에 보이는지, 공간별 안 읽음·판정 대기 수
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inSpaceRoom, spaceBadges } from '../src/lib/spaces.js';
import { latestListRead } from '../src/lib/latest.js';

const all = { id: 1, isDefault: true, memberIds: [1, 2, 3] };
const team = { id: 2, isDefault: false, memberIds: [1, 2] };

test('권한 변경 전의 늦은 목록 응답은 최신 구성원과 이동 화면을 되돌리지 않는다', async () => {
  const read = latestListRead(), shown = [];
  let before, after;
  const apply = list => { shown.push(list); return list; };
  const old = read(() => new Promise(r => { before = r; }), apply, () => true);
  const fresh = read(() => new Promise(r => { after = r; }), apply, () => true);
  await Promise.resolve();
  after(['전체']);
  assert.deepEqual(await fresh, ['전체']);
  before(['전체','이전 팀']);
  assert.deepEqual(await old, ['전체']);
  assert.deepEqual(shown, [['전체']]);
});

test('로그아웃 전에 보낸 목록 요청은 새 계정의 화면이나 호출자에게 반영되지 않는다', async () => {
  const read = latestListRead();
  let finish, loggedIn = true;
  const old = read(() => new Promise(r => { finish = r; }), () => assert.fail('옛 계정 결과 적용'), () => loggedIn);
  await Promise.resolve();
  loggedIn = false;
  finish(['이전 팀']);
  await assert.rejects(old, { code: 'cancelled' });
});

test('한꺼번에 여러 채널에서 빠지면 이미 떠난 채널을 이전 목록 응답이 되살리지 않는다', async () => {
  const read = latestListRead();
  let finish;
  const pending = read(() => new Promise(r => { finish = r; }), () => assert.fail('낡은 목록 적용'), () => true);
  await Promise.resolve();
  read.replace([1, 2]);
  read.replace([1]);
  finish([1, 2, 3]);
  assert.deepEqual(await pending, [1]);
});

test('방은 속한 공간에서만 보임', () => {
  assert.equal(inSpaceRoom({ id: 10, spaceId: 1 }, all), true);
  assert.equal(inSpaceRoom({ id: 10, spaceId: 1 }, team), false);
  assert.equal(inSpaceRoom({ id: 11, spaceId: 2 }, team), true);
  assert.equal(inSpaceRoom({ id: 11, spaceId: 2 }, all), false);
  assert.equal(inSpaceRoom({ id: 11, spaceId: 2 }, null), true); // 공간 목록을 받기 전에는 가리지 않음
});

test('1:1 대화는 전체 공간에서는 늘, 팀 공간에서는 상대가 구성원일 때만 보임', () => {
  const withMember = { id: 20, spaceId: 1, dm: { userId: 2, name: '정기획' } };
  const withOutsider = { id: 21, spaceId: 1, dm: { userId: 3, name: '외부인' } };
  assert.equal(inSpaceRoom(withMember, all), true);
  assert.equal(inSpaceRoom(withOutsider, all), true);
  assert.equal(inSpaceRoom(withMember, team), true);
  assert.equal(inSpaceRoom(withOutsider, team), false);
});

test('공간별 안 읽음·판정 대기: 알림을 끈 방과 참여하지 않은 방은 빼고, 1:1 대화는 전체 공간에만 셈', () => {
  const rooms = [
    { id: 10, spaceId: 1, joined: true, unread: 3, openRequests: 1 },
    { id: 11, spaceId: 2, joined: true, unread: 2, openRequests: 0 },
    { id: 12, spaceId: 2, joined: true, muted: true, unread: 9, openRequests: 2 },
    { id: 13, spaceId: 2, joined: false, unread: 5, openRequests: 0 },
    { id: 20, spaceId: 1, joined: true, unread: 4, openRequests: 0, dm: { userId: 2, name: '정기획' } },
    { id: 30, spaceId: 99, joined: true, unread: 7, openRequests: 0 }, // 목록에 없는 공간의 방은 세지 않음
  ];
  assert.deepEqual(spaceBadges(rooms, [all, team]), { 1: { unread: 7, waiting: 1 }, 2: { unread: 2, waiting: 2 } });
  assert.deepEqual(spaceBadges([], [all]), { 1: { unread: 0, waiting: 0 } });
});
