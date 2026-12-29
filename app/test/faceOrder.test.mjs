// 얼굴(사진·색·상태 메시지)은 마지막으로 바뀐 것이 늘 이겨요: 기억해 둔 옛 구성원 줄이 다시 들어오거나 답이 늦게 와도(2026-12-27, 6차)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac } from './support/macScreen.mjs';
import { faceWorld, ME } from './support/faceWorld.mjs';

const mods = await loadMac({
  Avatar: 'src/ui.jsx#Avatar', useProfile: 'src/lib/profiles.js#useProfile', rememberProfiles: 'src/lib/profiles.js#rememberProfiles', keepPeople: 'src/lib/profiles.js#keepPeople',
  forgetProfiles: 'src/lib/profiles.js#forgetProfiles', clearProfiles: 'src/lib/profiles.js#clearProfiles', putPhoto: 'src/lib/profiles.js#putPhoto',
  createRoomCache: 'src/lib/roomCache.js#createRoomCache', applyRoomEvent: 'src/lib/roomCache.js#applyRoomEvent', mergeFresh: 'src/lib/roomCache.js#mergeFresh',
  mergeMe: 'src/lib/meUpdate.js#mergeMe', roomsAfterMembers: 'src/lib/spaces.js#roomsAfterMembers', rosterReconnected: 'src/lib/useRoomMembers.js#rosterReconnected',
});
const YUNA = 31;
const SERVERS = [['새 서버', true], ['옛 서버(1.0.97)', false]];

for (const [server, numbered] of SERVERS) {
  test(`${server}: 끊긴 사이 올린 첫 사진이, 기억해 둔 채널을 다시 열어도 글자로 굳지 않아요`, async (t) => {
    for (const [who, id] of [['상대', YUNA], ['나(폰에서 올림)', ME]]) await t.test(who, () => {
      const w = faceWorld(mods, { numbered, dms: { 9: YUNA } });
      w.ask('me'); w.ask('rooms');
      w.open(6); w.open(8);
      w.drop();
      w.upload(id);
      w.back();
      assert.deepEqual(w.shown(id), w.want(id), '다시 이어지면 사진');
      w.aiStatus(id); // 사람이 앱을 켜고 끌 때마다 와요: 기억해 둔 방의 구성원 줄이 새 객체가 됨
      w.late = true; // 새 목록이 아직 오지 않은 동안
      w.open(6);
      assert.deepEqual(w.shown(id), w.want(id), '기억해 둔 채널을 연 순간에도 사진');
      w.drain();
      w.late = false;
      w.open(8);
      assert.deepEqual(w.shown(id), w.want(id), '새 목록을 받은 뒤에도 사진');
      w.change(id, { tone: 5, status: '휴가예요' });
      assert.deepEqual(w.shown(id), { photo: 1, tone: 5, status: '휴가예요' }, '색·상태 메시지도 바뀌어요');
    });
  });

  test(`${server}: 사진·색·상태 메시지는 줄이 어디에서 베껴져도 옛 값으로 돌아가지 않아요`, async (t) => {
    const hear = (w) => { while (w.events.length) w.stepEvent(); }; // 소식은 바로, 답은 아직
    const copies = {
      'AI 상태(member.status)': (w) => { w.aiStatus(YUNA); w.aiStatus(ME); hear(w); w.open(6); },
      '진행 흐름(member.flow)': (w) => { w.cache.update(6, (e) => ({ ...e, snap: mods.applyRoomEvent(e.snap, 'member.flow', { userId: YUNA, flow: 'busy' }) })); w.open(6); },
      '워크스페이스 구성원(space.members)': (w) => { w.space(YUNA, true); hear(w); },
      '내 정보 합치기(hello)': (w) => { w.app.user = mods.mergeMe(w.app.user, { id: ME, isAdmin: true }); w.open(6); },
    };
    for (const [name, copy] of Object.entries(copies)) await t.test(name, () => {
      const w = faceWorld(mods, { numbered, dms: { 9: YUNA } });
      w.ask('me'); w.ask('rooms');
      w.open(6); w.open(8);
      for (const id of [YUNA, ME]) {
        w.drop(); w.change(id, { photo: true, tone: 4, status: '회의 중' }); w.on = true;
        w.ask('users'); // 사람 고르기처럼 방 목록이 아닌 곳에서 새 얼굴을 받음
      }
      w.late = true;
      copy(w);
      for (const id of [YUNA, ME]) assert.deepEqual(w.shown(id), { photo: 1, tone: 4, status: '회의 중' });
    });
  });
}

test('새 서버: 지우기 전에 보낸 답이 늦게 와도 지운 사진이 되살아나지 않고, 올리기 전에 보낸 답이 늦게 와도 사진이 남아요', () => {
  const w = faceWorld(mods);
  w.open(6);
  w.late = true;
  for (const what of [{ photo: true, tone: 3 }, { photo: false, tone: 1, status: '자리 비움' }, { photo: true }, { status: '' }]) {
    w.ask('users'); w.ask('mention'); // 바뀌기 전의 값을 실은 답
    w.change(YUNA, what);
    while (w.events.length) w.stepEvent();
    assert.deepEqual(w.shown(YUNA), w.want(YUNA));
    w.drain();
    assert.deepEqual(w.shown(YUNA), w.want(YUNA), JSON.stringify(what));
  }
});

test('옛 서버: 소식으로 지운 사진은 늦게 온 답이 되살리지 않고, 늦은 답 때문에 글자가 되어도 다음 목록에서 사진으로 돌아와요', () => {
  const w = faceWorld(mods, { numbered: false });
  w.open(6);
  w.late = true;
  w.upload(YUNA); w.drain();
  w.ask('users'); // 사진 1 을 실은 답
  w.remove(YUNA); w.drain((n) => n - 1); // 소식이 먼저, 답이 나중
  assert.equal(w.shown(YUNA).photo, 0, '지운 사진');
  w.ask('users'); // 사진이 없던 때의 답
  w.upload(YUNA);
  while (w.events.length) w.stepEvent();
  assert.equal(w.shown(YUNA).photo, 3);
  w.drain(); // 번호만으로는 "아직 없음"과 "지움"을 가를 수 없어 잠깐 글자일 수 있어요
  w.ask('users'); w.drain();
  assert.deepEqual(w.shown(YUNA), w.want(YUNA), '굳지 않아요');
});

test('옛 서버: 색·상태 메시지만 바꾼 소식(사진 0)이 첫 사진보다 늦게 온 채 끊겨도, 다시 이어지면 사진이에요', () => {
  for (const what of [{ tone: 3 }, { status: '회의 중' }]) {
    const w = faceWorld(mods, { numbered: false });
    w.open(6);
    w.late = true;
    w.change(YUNA, what);
    const old = w.events.length;
    w.upload(YUNA);
    w.ask('users'); w.stepAnswer(0); // 사진을 실은 답이 먼저
    assert.equal(w.shown(YUNA).photo, 1);
    for (let i = 0; i < old; i++) w.stepEvent(); // 그다음 앞의 소식. 사진 소식은 끊겨서 놓침
    w.drop(); w.back(); w.drain();
    assert.deepEqual(w.shown(YUNA), w.want(YUNA), JSON.stringify(what));
  }
});

test('서버가 새 판으로 바뀌거나 옛 판으로 되돌아가도 얼굴이 굳지 않아요', () => {
  const row = (o) => ({ id: YUNA, name: '최유나', tone: 2, statusText: '', ...o });
  const w = faceWorld(mods);
  for (let v = 1; v < 12; v++) mods.putPhoto(YUNA, v, `data:image/png;base64,${YUNA}v${v}`);
  const see = (o) => { mods.keepPeople({ users: [row(o)] }); return w.shown(YUNA); };
  assert.equal(see({ photoV: 7 }).photo, 7); // 옛 서버
  assert.equal(see({ photoV: 7, faceV: 0 }).photo, 7); // 새 판이 된 서버: 번호는 0 부터
  assert.equal(see({ photoV: 0, faceV: 1 }).photo, 0);
  assert.equal(see({ photoV: 9, faceV: 2 }).photo, 9);
  assert.equal(see({ photoV: 10 }).photo, 10); // 옛 판으로 되돌린 서버에서 바꿈(번호 없음)
  assert.equal(see({ photoV: 0 }).photo, 0);
  assert.deepEqual(see({ photoV: 11, faceV: 2, tone: 5 }), { photo: 11, tone: 5, status: '' }); // 다시 새 판: 번호가 그대로여도 받은 값
});

/** 같은 씨앗이면 같은 차례(떨어지면 그 씨앗으로 다시 볼 수 있게) */
const dice = (seed) => { let a = seed >>> 0; return (n) => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n; }; };
const act = (w, roll) => {
  const id = [ME, YUNA, 32][roll(3)];
  switch (roll(16)) {
    case 0: case 1: w.upload(id); break;
    case 2: w.remove(id); break;
    case 3: w.change(id, { tone: roll(6) }); break;
    case 4: w.change(id, { status: `상태${roll(99)}` }); break;
    case 5: case 6: w.aiStatus(id, ['online', 'offline'][roll(2)]); break;
    case 7: case 8: w.open([6, 7, 8][roll(3)]); break;
    case 9: w.space(id, !!roll(2)); break;
    case 10: if (w.on) w.drop(); else w.back(); break;
    case 11: w.ask(['users', 'rooms', 'mention', 'me'][roll(4)]); break;
    case 12: w.ask('pane', [6, 7, 8][roll(3)]); break;
    default: if (roll(2)) w.stepEvent(); else if (w.pending.length) w.stepAnswer(roll(w.pending.length));
  }
};
const start = (numbered, late) => { const w = faceWorld(mods, { numbered, people: [ME, YUNA, 32], rooms: [6, 7, 8], dms: { 9: YUNA } }); w.ask('me'); w.ask('rooms'); w.open(6); w.late = late; return w; };
const GAMES = 400, MOVES = 60;

test('차례를 마구 섞어도(새 서버): 받은 것 가운데 마지막으로 바뀐 얼굴이 늘 보여요', () => {
  for (let seed = 1; seed <= GAMES; seed++) {
    const roll = dice(seed);
    const w = start(true, true);
    const best = new Map(); // 사람 → 받은 줄 가운데 얼굴 번호가 가장 큰 것
    let at = 0;
    for (let i = 0; i < MOVES; i++) {
      act(w, roll);
      for (; at < w.landed.length; at++) { const [id, row] = w.landed[at]; const b = best.get(id); if (!b || row.faceV > b.faceV || (row.faceV === b.faceV && b.statusText === undefined)) best.set(id, row); }
      for (const [id, row] of best) {
        const see = w.shown(id), want = w.want(id, row);
        if (row.statusText === undefined) want.status = see.status; // 멘션 명단에는 상태 메시지가 없어요
        assert.deepEqual(see, want, `씨앗 ${seed}, ${i}번째, 사람 ${id}`);
      }
    }
    if (!w.on) w.back();
    w.drain(roll);
    for (const id of [ME, YUNA]) assert.deepEqual(w.shown(id), w.want(id), `씨앗 ${seed}: 다 받은 뒤`);
  }
});

test('차례를 마구 섞어도(옛 서버): 답이 늦지 않으면 늘 마지막에 받은 얼굴이고, 늦은 답이 섞여도 다음 목록에서 맞아요', () => {
  for (let seed = 1; seed <= GAMES; seed++) {
    for (const late of [false, true]) {
      const roll = dice(seed);
      const w = start(false, late);
      const last = new Map();
      let at = 0;
      for (let i = 0; i < MOVES; i++) {
        act(w, roll);
        if (late) continue;
        for (; at < w.landed.length; at++) { const [id, row] = w.landed[at]; last.set(id, row.statusText === undefined ? { ...row, statusText: last.get(id)?.statusText } : row); }
        for (const [id, row] of last) assert.deepEqual(w.shown(id), w.want(id, row), `씨앗 ${seed}, ${i}번째, 사람 ${id}`);
      }
      if (!w.on) w.back();
      w.drain(roll);
      w.late = false;
      w.ask('users'); // 새로 받은 목록
      for (const id of [ME, YUNA, 32]) assert.deepEqual(w.shown(id), w.want(id), `씨앗 ${seed}: 다시 받은 뒤`);
    }
  }
});

test('차례를 마구 섞어도 계정을 지운 사람의 얼굴은 되살아나지 않아요', () => {
  for (const [, numbered] of SERVERS) for (let seed = 1; seed <= 60; seed++) {
    const roll = dice(seed);
    const w = start(numbered, true);
    w.change(YUNA, { photo: true, tone: 5, status: '회의 중' });
    for (let i = 0; i < 20; i++) act(w, roll);
    mods.forgetProfiles([YUNA]);
    for (let i = 0; i < 40; i++) { act(w, roll); assert.deepEqual(w.shown(YUNA), { photo: 0, tone: YUNA % 6, status: '' }, `씨앗 ${seed}`); }
  }
});
