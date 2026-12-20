// 알림 규칙: 방별 알림 끄기와 방해 금지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldNotify, shouldBounce, notificationKey } from '../electron/notifyRules.mjs';

test('판정 요청은 같은 채널의 서로 다른 카드마다 알리고 같은 카드 재전송은 억제한다', () => {
  const first = { kind: 'decision_request', roomId: 7, messageId: 101 };
  const second = { kind: 'decision_request', roomId: 7, messageId: 102 };
  assert.notEqual(notificationKey(first), notificationKey(second));
  assert.equal(notificationKey(first), notificationKey({ ...first, body: '재전송' }));
});

test('메시지 번호가 없는 판정 요청은 기존 방·종류 단위 키를 사용한다', () => {
  assert.equal(notificationKey({ kind: 'decision_request', roomId: 7 }), 'decision_request:7:');
});

test('알림을 끈 방: 멘션·나에게 온 질문·판정 요청과, 내 질문의 답·내 판정 요청의 결과·내 글의 스레드 댓글만 알리고 나머지는 조용히(#19)', () => {
  for (const kind of ['mention', 'question', 'decision_request', 'due', 'answer', 'decision']) assert.equal(shouldNotify({ kind, roomId: 1, muted: true }, {}), true);
  assert.equal(shouldNotify({ kind: 'thread', roomId: 1, muted: true, own: true }, {}), true); // 내 글에 달린 댓글
  // 대화방 게임의 내 차례(game_turn)도 알림을 끈 방에서 받아요(design.md 1.4, 방 서버 PUSH_ALWAYS 와 같음).
  assert.equal(shouldNotify({ kind: 'game_turn', roomId: 1, muted: true }, {}), true);
  assert.equal(shouldNotify({ kind: 'thread', roomId: 1, muted: true }, {}), false); // 내가 댓글만 단 남의 글의 스레드
  for (const kind of ['chat', 'invited']) assert.equal(shouldNotify({ kind, roomId: 1, muted: true }, {}), false);
  assert.equal(shouldBounce({ kind: 'answer', roomId: 1, muted: true }, {}), true);
  assert.equal(shouldBounce({ kind: 'thread', roomId: 1, muted: true }, {}), false);
  // 방해 금지·보고 있는 방 규칙은 그대로
  assert.equal(shouldNotify({ kind: 'answer', roomId: 1, muted: true }, { dnd: true }), false);
  assert.equal(shouldNotify({ kind: 'answer', roomId: 1, muted: true }, {}, { focusedRoom: 1 }), false);
  // 끄지 않은 방은 모두 알림
  for (const kind of ['thread', 'answer', 'decision', 'mention']) assert.equal(shouldNotify({ kind, roomId: 1 }, {}), true);
});

test('방해 금지·알림 끄기: 어떤 알림도 띄우지 않음(멘션 포함), 보고 있는 방은 생략', () => {
  assert.equal(shouldNotify({ kind: 'mention', roomId: 1 }, { dnd: true }), false);
  assert.equal(shouldNotify({ kind: 'question', roomId: 1, muted: true }, { dnd: true }), false);
  assert.equal(shouldNotify({ kind: 'question', roomId: 1 }, { notifications: false }), false);
  assert.equal(shouldNotify({ kind: 'question', roomId: 1 }, { dnd: false, notifications: true }), true);
  assert.equal(shouldNotify({ kind: 'question', roomId: 1 }, {}, { focusedRoom: 1 }), false);
  assert.equal(shouldNotify({ kind: 'question', roomId: 1 }, {}, { focusedRoom: 2 }), true);
});

import { badgeCount, badgeLabel } from '../electron/notifyRules.mjs';

test('Dock 튀기기: 보고 있는 방은 조용, 다른 방·창이 뒤에 있으면 튐', () => {
  const m = { kind: 'chat', roomId: 1 };
  assert.equal(shouldBounce(m, {}, { focusedRoom: 1 }), false); // 앞에서 보는 방
  assert.equal(shouldBounce(m, {}, { focusedRoom: 2 }), true); // 다른 방을 보는 중
  assert.equal(shouldBounce(m, {}, { focusedRoom: null }), true); // 창이 뒤에 있음
});

test('Dock 튀기기: 알림 끈 방·방해 금지·내 글·설정 끔은 튀지 않고, 1:1 대화도 같은 규칙', () => {
  assert.equal(shouldBounce({ kind: 'chat', roomId: 1, muted: true }, {}), false);
  assert.equal(shouldBounce({ kind: 'chat', roomId: 1 }, { dnd: true }), false);
  assert.equal(shouldBounce({ kind: 'chat', roomId: 1 }, { notifications: false }), false);
  assert.equal(shouldBounce({ kind: 'chat', roomId: 1, mine: true }, {}), false);
  assert.equal(shouldBounce({ kind: 'chat', roomId: 1 }, { dockBounce: false }), false);
  assert.equal(shouldBounce({ kind: 'chat', roomId: 5, dm: true }, {}, { focusedRoom: 1 }), true);
  assert.equal(shouldBounce({ kind: 'mention', roomId: 1, muted: true }, {}), true); // 멘션은 끈 방이어도
});

test('배너: 알림이 켜진 방의 일반 새 글도 알리고, 내 글은 알리지 않음', () => {
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1 }, {}, { focusedRoom: 2 }), true);
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1 }, {}, { focusedRoom: 1 }), false);
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1, mine: true }, {}), false);
});

test('Dock 배지: 알림 켠 방의 안 읽은 수 합, 끈 방·참여 안 한 방·방해 금지는 뺌, 99 넘으면 99+', () => {
  const rooms = [{ joined: true, unread: 3 }, { joined: true, unread: 5, muted: true }, { joined: false, unread: 9 }, { joined: true, unread: 2, openRequests: 1 }];
  assert.equal(badgeCount(rooms, {}), 6);
  assert.equal(badgeCount(rooms, { dnd: true }), 0);
  assert.equal(badgeCount(rooms, { dockBadge: false }), 0);
  assert.equal(badgeCount([], {}), 0);
  assert.equal(badgeLabel(0), '');
  assert.equal(badgeLabel(7), '7');
  assert.equal(badgeLabel(99), '99');
  assert.equal(badgeLabel(100), '99+');
});

// ---------- 알림 받는 시간(일정)과 키워드 알림
import { inNotifyHours, notifyHoursOf, osNotifyAllowed, shouldNotifyAiDone, keywordList, matchKeyword, shouldTellMain } from '../electron/notifyRules.mjs';
import { cleanPrefs } from '../electron/ipcGuard.mjs';

// day: 0 일요일 … 6 토요일(2026-11-22 이 일요일), hm: 'HH:MM' 현지 시각
const at = (day, hm) => { const [h, m] = hm.split(':').map(Number); return new Date(2026, 10, 22 + day, h, m); };
const hours = (mode, start, end) => ({ notifyHours: { mode, start, end } });
const SUN = 0, MON = 1, TUE = 2, FRI = 5, SAT = 6;

test('알림 받는 시간: 끔(기본)이면 언제나 받음', () => {
  for (const t of [at(SUN, '03:00'), at(MON, '12:00'), at(SAT, '23:59')]) {
    assert.equal(inNotifyHours({}, t), true);
    assert.equal(inNotifyHours(hours('off', '09:00', '18:00'), t), true);
  }
  assert.deepEqual(notifyHoursOf(undefined), { mode: 'off', start: '09:00', end: '18:00' });
});

test('알림 받는 시간: 평일만 09:00~18:00 은 월~금의 시작 시각부터 끝 시각 직전까지', () => {
  const p = hours('weekdays', '09:00', '18:00');
  assert.equal(inNotifyHours(p, at(MON, '09:00')), true);
  assert.equal(inNotifyHours(p, at(MON, '08:59')), false);
  assert.equal(inNotifyHours(p, at(MON, '17:59')), true);
  assert.equal(inNotifyHours(p, at(MON, '18:00')), false);
  assert.equal(inNotifyHours(p, at(FRI, '12:00')), true);
  assert.equal(inNotifyHours(p, at(SAT, '12:00')), false);
  assert.equal(inNotifyHours(p, at(SUN, '12:00')), false);
});

test('알림 받는 시간: 매일이면 주말에도 같은 시각에 받음', () => {
  const p = hours('daily', '09:00', '18:00');
  assert.equal(inNotifyHours(p, at(SAT, '12:00')), true);
  assert.equal(inNotifyHours(p, at(SUN, '08:00')), false);
});

test('알림 받는 시간: 자정을 넘는 구간(22:00~07:00)은 시작한 날의 구간', () => {
  const daily = hours('daily', '22:00', '07:00');
  assert.equal(inNotifyHours(daily, at(TUE, '22:00')), true);
  assert.equal(inNotifyHours(daily, at(TUE, '23:30')), true);
  assert.equal(inNotifyHours(daily, at(TUE, '03:00')), true);
  assert.equal(inNotifyHours(daily, at(TUE, '07:00')), false);
  assert.equal(inNotifyHours(daily, at(TUE, '12:00')), false);
  const weekdays = hours('weekdays', '22:00', '07:00');
  assert.equal(inNotifyHours(weekdays, at(FRI, '23:00')), true);
  assert.equal(inNotifyHours(weekdays, at(SAT, '03:00')), true, '금요일 밤에 시작한 구간');
  assert.equal(inNotifyHours(weekdays, at(SAT, '23:00')), false);
  assert.equal(inNotifyHours(weekdays, at(MON, '03:00')), false, '일요일 밤에 시작한 구간');
  assert.equal(inNotifyHours(weekdays, at(TUE, '03:00')), true);
});

test('알림 받는 시간: 시작=끝이면 하루 종일(평일만이면 평일 하루 종일)', () => {
  assert.equal(inNotifyHours(hours('daily', '09:00', '09:00'), at(SUN, '03:00')), true);
  assert.equal(inNotifyHours(hours('weekdays', '09:00', '09:00'), at(MON, '03:00')), true);
  assert.equal(inNotifyHours(hours('weekdays', '09:00', '09:00'), at(SAT, '12:00')), false);
});

test('알림 받는 시간: 모르는 모드·잘못된 시각은 기본값으로 맞춤', () => {
  assert.deepEqual(notifyHoursOf({ mode: 'weekend', start: '25:00', end: '9:00' }), { mode: 'off', start: '09:00', end: '18:00' });
  assert.deepEqual(notifyHoursOf({ mode: 'daily', start: '22:30', end: '07:00' }), { mode: 'daily', start: '22:30', end: '07:00' });
  assert.deepEqual(cleanPrefs({ notifyHours: { mode: 'weekdays', start: 'x', end: '18:30' } }), { notifyHours: { mode: 'weekdays', start: '09:00', end: '18:30' } });
  assert.deepEqual(cleanPrefs({ notifyHours: 'daily' }), {});
});

test('일정 밖: 배너·Dock 튀기기는 멈추고(멘션 포함) 배지는 그대로', () => {
  const p = hours('weekdays', '09:00', '18:00');
  const night = { now: at(MON, '20:00') };
  assert.equal(shouldNotify({ kind: 'mention', roomId: 1 }, p, night), false);
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1 }, p, night), false);
  assert.equal(shouldBounce({ kind: 'mention', roomId: 1 }, p, night), false);
  assert.equal(shouldNotify({ kind: 'mention', roomId: 1 }, p, { now: at(MON, '10:00') }), true);
  assert.equal(badgeCount([{ joined: true, unread: 3 }], p), 3);
});

test('일정 밖: 내 AI 알림 가운데 승인 요청만 그대로 알리고, 승인 요청도 알림 끄기·방해 금지는 따름', () => {
  const p = hours('daily', '09:00', '18:00');
  const night = at(TUE, '23:00');
  assert.equal(osNotifyAllowed(p, night), false, '초안 확인·작업 흐름·다시 알림');
  assert.equal(shouldNotifyAiDone(p, { appFocused: false, now: night }), false);
  assert.equal(osNotifyAllowed(p, night, { approval: true }), true);
  assert.equal(osNotifyAllowed({ ...p, dnd: true }, night, { approval: true }), false);
  assert.equal(osNotifyAllowed({ ...p, notifications: false }, night, { approval: true }), false);
  assert.equal(osNotifyAllowed(p, at(TUE, '10:00')), true);
});

test('키워드 목록: 쉼표·줄바꿈으로 나누고 앞뒤 빈칸을 떼며, 대소문자만 다른 것은 하나로, 최대 20개·한 개 40자', () => {
  assert.deepEqual(keywordList(' 배포, 장애\nDeploy,,deploy \n'), ['배포', '장애', 'Deploy']);
  assert.equal(keywordList(Array.from({ length: 30 }, (_, i) => `k${i}`).join(',')).length, 20);
  assert.equal(keywordList('가'.repeat(50))[0].length, 40);
  assert.deepEqual(keywordList(42), []);
  assert.deepEqual(cleanPrefs({ notifyKeywords: '배포, 장애' }), { notifyKeywords: ['배포', '장애'] });
  assert.deepEqual(cleanPrefs({ notifyKeywords: ['a', 'A'] }), { notifyKeywords: ['a'] });
});

test('키워드 찾기: 대소문자 무시, 낱말 부분 일치, 빈 본문은 없음', () => {
  assert.equal(matchKeyword('어제 Redeployed 했어요', ['deploy']), 'deploy');
  assert.equal(matchKeyword('배포가 끝났어요', ['장애', '배포']), '배포');
  assert.equal(matchKeyword('안녕하세요', ['배포']), '');
  assert.equal(matchKeyword('', ['배포']), '');
});

test('키워드 알림: 알림을 끈 채널이어도 남이 쓴 메시지 본문에 키워드가 있으면 알림', () => {
  const me = { id: 1 };
  const muted = { id: 7, title: '운영', joined: true, muted: true };
  const data = (extra = {}) => ({ id: 10, kind: 'chat', authorId: 2, authorName: '다라', body: `${'앞 '.repeat(80)}오늘 배포 합니다`, meta: {}, ...extra });
  const tell = shouldTellMain(data(), muted, me, ['배포']);
  assert.equal(tell.keyword, '배포', '알림에 보이는 120자 밖에 있어도 본문 전체로 찾음');
  assert.equal(shouldNotify({ kind: 'chat', ...tell }, {}), true);
  assert.equal(shouldBounce({ kind: 'chat', ...tell }, {}), true);
  // 키워드가 없으면 끈 채널은 그대로 조용
  const plain = shouldTellMain(data({ body: '안녕하세요' }), muted, me, ['배포']);
  assert.equal(plain.keyword, undefined);
  assert.equal(shouldNotify({ kind: 'chat', ...plain }, {}), false);
  // 내 글·못 푼 글은 키워드를 보지 않음
  assert.equal(shouldTellMain(data({ authorId: 1 }), muted, me, ['배포']), null);
  assert.equal(shouldTellMain(data({ blockedByViewer: true }), muted, me, ['배포']), null);
  assert.equal(shouldTellMain(data({ locked: 'waiting', body: '' }), muted, me, ['배포']).keyword, undefined);
  // 보고 있는 채널·방해 금지·알림 끄기·일정 밖이면 알리지 않음
  const m = { kind: 'chat', ...tell };
  assert.equal(shouldNotify(m, {}, { focusedRoom: 7 }), false);
  assert.equal(shouldNotify(m, { dnd: true }), false);
  assert.equal(shouldNotify(m, { notifications: false }), false);
  assert.equal(shouldNotify(m, hours('daily', '09:00', '18:00'), { now: at(TUE, '23:00') }), false);
});

// 알림 받는 시간 밖이라 띄우지 않은 알림은 일정이 다시 시작될 때 "N개가 있어요"로 묶어 알립니다.
// 시간 안이었다면 20초 간격(같은 사람·같은 방) 때문에 1개만 떴을 연속 글은 1개로 셉니다.
test('알림 받는 시간 밖에 묶어 알릴 수는 20초 간격을 통과한 것만 셈', async () => {
  const { passGap } = await import('../electron/notifyRules.mjs');
  const { readFileSync } = await import('node:fs');
  const hours = { mode: 'daily', start: '09:00', end: '18:00' };
  const count = (now) => {
    const shown = new Map();
    const held = new Map();
    let n = 0;
    for (let i = 0; i < 10; i += 1) { // 같은 사람이 같은 방에 10초 안에 10개
      const m = { kind: 'chat', roomId: 5, from: '민지', body: `글 ${i}`, muted: false, mine: false };
      const t = now.getTime() + i * 1000;
      const key = notificationKey(m);
      if (shouldNotify(m, { notifyHours: hours }, { now })) { if (passGap(shown, key, t, 20e3)) n += 1; } else if (shouldNotify(m, {}, { now }) && passGap(held, key, t, 20e3)) n += 1;
    }
    return n;
  };
  assert.equal(count(new Date(2026, 10, 23, 10, 0)), 1); // 시간 안: 띄운 알림 1개
  assert.equal(count(new Date(2026, 10, 23, 20, 0)), 1); // 시간 밖: 묶어 알릴 수도 1개
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(check\(\{ \.\.\.prefs, notifyHours: null \}\) && counts\(\)\) holdOutside\(\);/);
  assert.match(main, /allowedNow\(\(prefs\) => shouldNotify\(m, prefs, ctx\), \(\) => passGap\(lastHeld, key, now, NOTIFY_GAP_MS\)\)/);
});

test('알림 끔(키워드만): 멘션·질문·답장·판정 요청·스레드 답글도 막고 키워드가 든 새 글만 알림', () => {
  for (const kind of ['mention', 'question', 'reply', 'decision_request']) assert.equal(shouldNotify({ kind, roomId: 1, muted: true, muteOff: true }, {}), false, kind);
  assert.equal(shouldNotify({ kind: 'thread', roomId: 1, muted: true, muteOff: true, own: true }, {}), false);
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1, muted: true, muteOff: true, keyword: '배포' }, {}), true);
  assert.equal(shouldNotify({ kind: 'chat', roomId: 1, muted: true, muteOff: true }, {}), false);
  // 내가 부탁했거나 맡은 일의 결과(답·판정 결과·할 일·기한)는 알림 끔 채널에서도 받음
  for (const kind of ['answer', 'decision', 'due', 'assign', 'returned', 'stage_nominated']) assert.equal(shouldNotify({ kind, roomId: 1, muted: true, muteOff: true }, {}), true, kind);
  // 멘션만(muted 만)은 그대로
  assert.equal(shouldNotify({ kind: 'mention', roomId: 1, muted: true }, {}), true);
});

test('알림 끔 방의 멘션·나에게 온 답글도 키워드가 맞으면 chat 알림(muteOff, keyword)으로 넘기고, 아니면 서버 알림에 맡김', async () => {
  const { shouldTellMain } = await import('../electron/notifyRules.mjs');
  const me = { id: 1, name: '나' };
  const off = { id: 7, title: '배포', joined: true, muted: true, mute: 'off' };
  const mention = { id: 9, kind: 'chat', authorId: 2, authorName: '다라', body: '@나 배포 시각 정해요', meta: { mentions: [1] } };
  const tell = shouldTellMain(mention, off, me, ['배포']);
  assert.equal(tell.muteOff, true);
  assert.equal(tell.keyword, '배포');
  assert.equal(shouldNotify({ ...tell, kind: 'chat' }, {}), true);
  assert.equal(shouldTellMain({ ...mention, body: '@나 점심 어때요' }, off, me, ['배포']), null);
  assert.equal(shouldTellMain({ ...mention, replyToMe: true, meta: {} }, off, me, ['배포']).keyword, '배포');
  // 멘션만 방(muted)은 멘션 글을 여기서 다루지 않음(서버 알림이 와요)
  assert.equal(shouldTellMain(mention, { ...off, mute: 'mention' }, me, ['배포']), null);
  // muteOff 는 muted 일 때만
  assert.equal(shouldTellMain({ ...mention, meta: {} }, { ...off, muted: false }, me, ['배포']).muteOff, undefined);
});

test('단계 담당자 지목 알림: macOS 알림과 앱 안 알림 줄 모두 누르면 그 채널의 진행 단계(단계 카드의 수락·거절)를 엶', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const main = read('../electron/main.mjs');
  assert.doesNotMatch(main, /const FLOW_NOTIFY = \[[^\]]*'stage_nominated'/, '지목은 진행 현황(확인할 것)이 아니라 진행 단계로');
  assert.match(main, /const flowOpen = \(kind\) => \(FLOW_NOTIFY\.includes\(kind\) \? \{ flow: true \} : kind === 'stage_nominated' \? \{ stages: true \} : \{\}\);/);
  assert.equal((main.match(/\.\.\.flowOpen\(m\.kind\)/g) || []).length, 2, '별도 창·주 창 둘 다');
  assert.match(read('../src/App.jsx'), /msg\.kind === 'stage_nominated'\) notify\(stageNominatedNotifyText\(msg\), msg\.roomId, 'info', 'stages'\)/);
  const { NOTIFY_TITLE } = await import('../electron/notifyTitle.mjs');
  assert.equal(typeof NOTIFY_TITLE.stage_nominated, 'function', 'main.mjs notify() 는 제목이 없는 종류를 띄우지 않아요');
});
