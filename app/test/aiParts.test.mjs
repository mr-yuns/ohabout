// 내 AI 창 화면 쪽 순수 계산: 조각 묶기·예전 기록 호환·줄마다 값·승인 표시 위치·대기 안내·방 키보드 이동
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalBannerText, approvalPlacement, entryFlags, turnEndKey, entryParts, groupLabel, groupParts, inPanel, keepLines, queueNote, runParts, remainLabel, thinkingLabel, todoLabel } from '../src/lib/aiParts.js';
import { RoomHistory, roomKey, sidebarOrder, stepRoom } from '../src/lib/roomNav.js';
import { setLocale } from '../core/i18n/index.mjs';

const tool = (id, group, status = 'done', extra = {}) => ({ id, kind: 'tool', group, status, label: 'x', target: id, ...extra });

test('같은 종류의 도구가 연달아 나오면 한 줄로 묶고, 하나뿐이거나 종류가 바뀌면 그대로', () => {
  const parts = [tool('a', 'read'), tool('b', 'read'), tool('c', 'read'), { id: 't', kind: 'text', text: '글' }, tool('d', 'read'), tool('e', 'command'), tool('f', 'command', 'running'), tool('g', 'read', 'done', { sub: true }), tool('h', 'read'), tool('i', 'other'), tool('j', 'other')];
  const out = groupParts(parts);
  assert.deepEqual(out.map((p) => (p.kind === 'group' ? `G${p.items.map((x) => x.id).join('')}` : p.id)), ['Gabc', 't', 'd', 'Gef', 'g', 'h', 'i', 'j']);
  assert.equal(groupLabel(out[0]), '파일 3개 읽음');
  assert.equal(groupLabel(out[3]), '명령을 실행하는 중 · 2개');
  assert.equal(groupLabel({ group: 'command', items: [tool('a', 'command', 'error'), tool('b', 'command')] }), '명령 2개 실행함 · 1개 실패');
  assert.deepEqual(groupParts([]), []);
});

test('예전 기록(진행 글)은 한 덩어리 "활동" 조각으로 보이고, 새 기록은 조각 그대로', () => {
  assert.deepEqual(entryParts({ id: 'e1', activity: '› 파일 읽기 · a.js' }), [{ id: 'e1:activity', kind: 'activity', text: '› 파일 읽기 · a.js' }]);
  const parts = [tool('a', 'read')];
  assert.equal(entryParts({ id: 'e2', parts, activity: '옛 글' }), parts);
  assert.deepEqual(entryParts({ id: 'e3' }), []);
});

// 예전에는 Claude·Codex 의 생각 칸을 기록 화면에서 모두 숨겼지만, 이제 Orca 처럼 접힌 "생각함" 칸으로 보입니다.
// 지키는 것: 글이 빈 생각(서명만 남은 블록)과 같은 생각·답 글과 같은 생각이 두 번 보이지 않게 하는 것만 뺍니다.
test('저장된 생각 칸은 기록 화면에 보이고, 빈 생각·겹친 생각만 뺀다', () => {
  const parts = [{ id: 'r', kind: 'thinking', text: '내부 추론' }, tool('a', 'read')];
  for (const provider of ['claude', 'codex', 'llm']) assert.deepEqual(entryParts({ id: provider, provider, parts }).map((p) => p.id), ['r', 'a']);
  const noisy = [{ id: 'k0', kind: 'thinking', text: '  ' }, { id: 'k1', kind: 'thinking', text: '먼저 본다' }, tool('a', 'read'), { id: 'k2', kind: 'thinking', text: '먼저 본다' },
    { id: 't', kind: 'text', text: '중간 설명' }, { id: 'k3', kind: 'thinking', text: '중간 설명' }, { id: 'k4', kind: 'thinking', text: '최종 답' }, { id: 'k5', kind: 'thinking', text: '다음 생각' }];
  assert.deepEqual(entryParts({ id: 'e', provider: 'codex', text: '최종 답', parts: noisy }).map((p) => p.id), ['k1', 'a', 't', 'k5']);
});

test('놓친 내용 요약이 실패한 줄: 마지막 요약일 때만 다시 시도, 요약을 누른 줄은 고쳐 보내지 않음(S2B-11 흐름)', () => {
  const ask = { id: 3, type: 'me', summary: true, text: '놓친 내용 요약해 줘' }, bad = { id: 4, type: 'error', summaryAfter: 20, text: '한도' };
  const r = entryFlags([{ id: 1, type: 'me', text: '하나' }, { id: 2, type: 'ai', text: '답' }, ask, bad]);
  assert.equal(r.flags[3].resum, true);
  assert.equal(r.lastMe, 0, '요약을 누른 줄이 아니라 내가 보낸 말');
  const again = entryFlags([ask, bad, { ...ask, id: 5 }, { id: 6, type: 'ai', summary: true, text: '요약' }]);
  assert.ok(again.flags.every((f) => !f.resum), '다시 요약했으면 옛 실패 줄에는 없음');
  assert.equal(entryFlags([ask, { ...bad, summaryAfter: 0 }]).flags[1].resum, true, '한 번도 읽지 않은 채널(0)');
  assert.equal(entryFlags([{ id: 1, type: 'me', text: '하나' }, { id: 2, type: 'error', userEntryId: 1, text: 'x' }]).flags[1].resum, false);
});

test('줄마다 값은 뒤에서 한 번만 훑어 계산: 답 못 받은 말, 질문의 마지막 줄, 마지막 말·답', () => {
  const entries = [
    { id: 1, type: 'me', text: '하나' }, { id: 2, type: 'ai', text: '답' },
    { id: 3, type: 'task', questionId: 9 }, { id: 4, type: 'answer', questionId: 9 },
    { id: 5, type: 'me', text: '둘' }, { id: 6, type: 'ai', text: '답2' }, { id: 7, type: 'ai', flowWork: true, text: '' },
  ];
  const r = entryFlags(entries);
  assert.equal(r.lastMe, 4);
  assert.equal(r.lastAi, 5);
  assert.deepEqual(r.flags.map((f) => f.last), [true, true, false, true, true, true, true]);
  assert.ok(r.flags.every((f) => !f.unanswered));
  const open = entryFlags([...entries, { id: 8, type: 'me', text: '셋' }]);
  assert.equal(open.flags[7].unanswered, true);
  assert.equal(open.lastAi, -1); // 마지막 말 뒤에 답이 없음
  assert.equal(entryFlags([...entries, { id: 8, type: 'me', text: '셋' }], { working: true }).flags[7].unanswered, false);
  // 차례 사이 편집 묶음만 뒤에 있어도 묶기 전(낱줄 type 'ai')과 같게 "답을 받지 못했어요"를 붙이지 않고, [다시 하기]는 붙이지 않음
  const bg = entryFlags([...entries, { id: 8, type: 'me', text: '셋' }, { type: 'bgEdits', id: 'bg:9', items: [{ id: 9, type: 'ai', auto: 'edit' }] }]);
  assert.deepEqual([bg.flags[7].unanswered, bg.lastAi], [false, -1]);
  // 마지막 말이 실패로 끝났으면 그 실패 줄에 [다시 하기]가 붙음(조사·흐름 작업의 실패는 제외)
  const failed = entryFlags([...entries, { id: 8, type: 'me', text: '셋' }, { id: 9, type: 'error', userEntryId: 8, text: '연결이 끊겼어요.' }]);
  assert.equal(failed.lastAi, 8);
  // 내 대화 요청이 아닌 실패(할 일 제안·주간 정리 등)에는 붙이지 않음
  assert.equal(entryFlags([...entries, { id: 8, type: 'me', text: '셋' }, { id: 9, type: 'error', text: '할 일을 판단하지 못했어요.' }]).lastAi, -1);
  assert.equal(entryFlags([...entries, { id: 8, type: 'me', text: '셋' }, { id: 9, type: 'error', questionId: 3, text: 'x' }]).lastAi, -1);
  assert.equal(entryFlags([...entries, { id: 8, type: 'me', text: '셋' }, { id: 9, type: 'error', flowTaskId: 3, text: 'x' }]).lastAi, -1);
  // 붙였던 파일을 다시 붙일 길이 없으면 글만 다시 보내지 않게 [다시 하기]를 두지 않음
  const withFiles = (me) => entryFlags([{ id: 8, type: 'me', text: '셋', ...me }, { id: 9, type: 'error', userEntryId: 8, text: 'x' }]).lastAi;
  assert.equal(withFiles({ batch: 'b', files: [{ file: 'a.png' }] }), 1);
  assert.equal(withFiles({ files: [{ src: 'data:' }, { documentRef: {} }, { projectPath: 'a.js' }] }), 1);
  assert.equal(withFiles({ files: [{ src: 'data:' }, { name: 'a.png', imported: true }] }), -1);
  // 400줄에서도 한 번 훑기
  const big = Array.from({ length: 400 }, (_, i) => ({ id: i, type: i % 2 ? 'ai' : 'me', text: 'x' }));
  assert.equal(entryFlags(big).lastMe, 398);
});

test('승인 표시 위치: 보는 방은 승인 칸(창이 닫혀 있으면 가운데 창도), 다른 방은 위쪽 알림 줄로만', () => {
  const a = { id: 1, roomId: 10, roomTitle: '결제' };
  const b = { id: 2, roomId: 20, roomTitle: '주문' };
  const c = { id: 3, roomId: 10, choice: true };
  assert.deepEqual(approvalPlacement([a], { currentId: 10, aiShown: false }), { modal: a, banner: [] });
  assert.deepEqual(approvalPlacement([a], { currentId: 10, aiShown: true }), { modal: null, banner: [] }); // 말풍선 안 승인 칸만
  assert.deepEqual(approvalPlacement([b], { currentId: 10, aiShown: true }), { modal: null, banner: [b] }); // 다른 방은 끼어들지 않음
  assert.deepEqual(approvalPlacement([a], { currentId: 10, aiShown: false, dismissed: new Set([1]) }), { modal: null, banner: [a] }); // 닫으면 알림 줄에 남음
  assert.equal(approvalPlacement([c], { currentId: 10, aiShown: true }).modal, c); // 되묻는 선택지는 창으로
  // 알림 줄 글은 "{주어} 승인을 기다려요 · ‘대화 제목’"(최종 디자인 검토 B4: 두 앱 같은 글, 긴 제목은 끝에 두어 CSS 말줄임)
  assert.equal(approvalBannerText([b, a], 10), '다른 작업 1개가 승인·답을 기다려요 · ‘주문’', '여러 작업: 지금 연 작업은 빼고 "다른 작업 N개"(U-008)');
  assert.equal(approvalBannerText([b, { ...b, id: 9 }], 10), '내 에이전트가 승인을 기다려요 · ‘주문’', '같은 작업의 요청 여러 건은 작업 하나');
  assert.equal(approvalBannerText([a], 10), '내 에이전트가 승인을 기다려요');
  assert.equal(approvalBannerText([{ ...b, choice: true }], 10), '내 에이전트가 묻고 있어요 · ‘주문’');
  // 작업이 여럿이면 주어 없이 작업 수(첫 건의 에이전트로 모두를 부르지 않음), 영어 제목의 "Agent · "도 뗌(최종 검토 M5)
  const codex = { id: 5, roomId: 'solo:codex:x', ai: 'codex', roomTitle: 'Agent · 주문 내역 CSV 내보내기 추가' };
  const claudeAsk = { id: 6, roomId: 'solo:claude:y', ai: 'claude', choice: true, roomTitle: '에이전트 · 질문' };
  const mixed = [codex, { ...codex, id: 7 }, { ...codex, id: 8 }, claudeAsk];
  assert.equal(approvalBannerText(mixed, 10), '다른 작업 2개가 승인·답을 기다려요 · ‘주문 내역 CSV 내보내기 추가’');
  assert.equal(approvalBannerText([codex, b], 'solo:codex:x'), '다른 작업 1개가 승인·답을 기다려요 · ‘주문’', '보는 대화는 빼고 셈');
  assert.equal(approvalBannerText(mixed, null), '작업 2개가 승인·답을 기다려요 · ‘주문 내역 CSV 내보내기 추가’', '지금 연 작업이 없으면(폰) "다른" 없이');
  assert.equal(approvalBannerText([codex], 10), 'Codex가 승인을 기다려요 · ‘주문 내역 CSV 내보내기 추가’');
  setLocale('en');
  try {
    assert.equal(approvalBannerText(mixed, 10), '2 other tasks are waiting for approval or an answer · "주문 내역 CSV 내보내기 추가"');
    assert.equal(approvalBannerText([codex, b], 'solo:codex:x'), '1 other task is waiting for approval or an answer · "주문"');
    assert.equal(approvalBannerText([{ ...codex, roomTitle: 'Home · Fix cart' }], 10), 'Codex needs approval · "Fix cart"');
  } finally { setLocale('ko'); }
});

test('분할된 홈 질문과 입력 폼은 각 대화에 남고, 숨긴 세션의 요청만 알린다', () => {
  const left = { id: 1, roomId: 'solo:claude:left', choice: true };
  const right = { id: 2, roomId: 'solo:codex:right', form: true, roomTitle: '오른쪽' };
  const hidden = { id: 3, roomId: 'solo:codex:hidden', choice: true };
  const approvals = [left, right, hidden];
  assert.deepEqual(approvalPlacement(approvals, { currentId: right.roomId, aiShown: true, visibleScopes: [left.roomId, right.roomId] }), { modal: null, banner: [hidden] });
  assert.deepEqual(approvalPlacement(approvals, { currentId: 7, aiShown: true }), { modal: null, banner: approvals });
  assert.match(approvalBannerText([right], 7), /입력을 기다려요/);
});

test('MA5b-11 채널의 되묻는 질문: 창을 닫으면 작업 공간 칸에 남아 거기서 답하고, 칸이 닫혀 있으면 알림 줄로 가요', () => {
  const ask = { id: 5, roomId: 10, choice: true };
  const place = (o) => approvalPlacement([ask], { currentId: 10, ...o });
  assert.deepEqual(place({ aiShown: true }), { modal: ask, banner: [] }, '먼저 창으로');
  assert.equal(inPanel(ask), false, '창이 떠 있는 동안 칸에 겹쳐 그리지 않음');
  const dismissed = new Set([5]);
  assert.equal(inPanel(ask, dismissed), true, '닫으면 칸에');
  assert.deepEqual(place({ aiShown: true, dismissed }), { modal: null, banner: [] });
  assert.deepEqual(place({ aiShown: true, visibleScopes: [10], dismissed }), { modal: null, banner: [] });
  assert.deepEqual(place({ aiShown: false, dismissed }), { modal: null, banner: [ask] }, '칸이 안 보이면 알림 줄에');
  assert.equal(inPanel({ id: 1 }), true, '승인은 늘 칸에');
  // 화면도 같은 판정을 써요(판정이 갈리면 질문이 어디에도 안 보임)
  assert.equal((readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8').match(/inPanel\(a, dismissedApprovals\)/g) || []).length, 2);
});

test('별도 창의 대기 요청은 대화 AI를 열면 대화 안에, 닫으면 이동 알림에만 보입니다', () => {
  const choice = { id: 4, roomId: 10, choice: true, primaryOnly: true };
  assert.deepEqual(approvalPlacement([choice], { currentId: 10, aiShown: true }), { modal: null, banner: [] });
  assert.deepEqual(approvalPlacement([choice], { currentId: 10, aiShown: false }), { modal: null, banner: [choice] });
});

test('짧은 안내 글: 생각한 시간, 승인 남은 시간, 할 일 수, 대기 이유', () => {
  assert.equal(thinkingLabel({ done: false }), '생각하는 중');
  assert.equal(thinkingLabel({ done: true, ms: 3200 }), '생각함 · 3초');
  assert.equal(thinkingLabel({ done: true, ms: 200 }), '생각함 · 1초');
  assert.equal(thinkingLabel({ done: true, ms: 75000 }), '생각함 · 1분 15초');
  assert.equal(remainLabel(1000 + 552000, 1000), '9분 12초 남음');
  assert.equal(remainLabel(1000 + 9000, 1000), '9초 남음');
  assert.equal(remainLabel(0), '');
  assert.equal(todoLabel([{ status: 'done' }, { status: 'running' }, { status: 'pending' }]), '할 일 1/3');
  assert.equal(queueNote({}, 'question'), '앞의 작업이 끝나면 보내요(질문 조사 중).');
  assert.equal(queueNote({}, ''), '앞의 작업이 끝나면 보내요.');
  assert.equal(queueNote({}, 'toString'), '앞의 작업이 끝나면 보내요.');
  assert.equal(queueNote({ held: true }, ''), '멈춘 뒤라 바로 보내지 않았어요.');
});

test('방 키보드 이동: 사이드바 순서(즐겨찾기 → 방 → 1:1)로 위아래, 안 읽은 방만, n번째', () => {
  const rooms = [
    { id: 1, joined: true, title: 'a' }, { id: 2, joined: true, title: 'b', favorite: true }, { id: 3, joined: true, title: 'c', unread: 2 },
    { id: 4, joined: true, title: 'd', dm: { userId: 9 }, unread: 1 }, { id: 5, joined: false, title: 'e' },
  ];
  const order = sidebarOrder(rooms);
  assert.deepEqual(order, [2, 1, 3, 4]);
  assert.deepEqual(sidebarOrder(rooms), [2, 1, 3, 4]); // 구성원이 아닌 방(둘러보기는 없어짐)은 순서에 없음
  assert.equal(stepRoom(order, rooms, 1, -1), 2);
  assert.equal(stepRoom(order, rooms, 1, 1), 3);
  assert.equal(stepRoom(order, rooms, 4, 1), null); // 끝에서 멈춤
  assert.equal(stepRoom(order, rooms, null, 1), 2);
  assert.equal(stepRoom(order, rooms, 1, 1, { unread: true }), 3);
  assert.equal(stepRoom(order, rooms, 3, 1, { unread: true }), 4);
  assert.equal(stepRoom(order, rooms, 4, 1, { unread: true }), 3); // 돌아가며 찾음
  assert.equal(stepRoom(order, rooms.map((r) => ({ ...r, unread: 0 })), 1, 1, { unread: true }), null);
  // 전체 공간이면 공간 묶음 순서, 접은 묶음은 건너뜀
  const spaces = [{ id: 100, isDefault: true, name: '전체' }, { id: 200, name: '팀' }];
  const grouped = [{ id: 11, joined: true, spaceId: 200 }, { id: 12, joined: true, spaceId: 100 }, { id: 13, joined: true, spaceId: 200 }];
  assert.deepEqual(sidebarOrder(grouped, { space: spaces[0], spaces }), [12, 11, 13]);
  assert.deepEqual(sidebarOrder(grouped, { space: spaces[0], spaces, folded: (id) => id === 200 }), [12]);
});

test('방 키보드 이동: 키 읽기와 방문 기록(뒤로·앞으로)', () => {
  assert.deepEqual(roomKey({ altKey: true, key: 'ArrowUp' }), { kind: 'step', dir: -1, unread: false });
  assert.deepEqual(roomKey({ altKey: true, shiftKey: true, key: 'ArrowDown' }), { kind: 'step', dir: 1, unread: true });
  assert.deepEqual(roomKey({ metaKey: true, key: '[' }), { kind: 'back' });
  assert.deepEqual(roomKey({ metaKey: true, key: ']' }), { kind: 'forward' });
  assert.equal(roomKey({ metaKey: true, key: '3', code: 'Digit3' }), null); // ⌘1~9 는 탭 고르기(runChat·작업 화면)
  assert.equal(roomKey({ key: 'ArrowUp' }), null);
  assert.equal(roomKey({ metaKey: true, key: '0', code: 'Digit0' }), null);
  assert.equal(roomKey({ ctrlKey: true, altKey: true, key: 'ArrowUp' }), null);
  assert.equal(roomKey({ metaKey: true, shiftKey: true, key: '[' }), null);
  const h = new RoomHistory();
  [1, 2, 2, 3].forEach((id) => h.visit(id));
  assert.equal(h.back(), 2);
  assert.equal(h.back(), 1);
  assert.equal(h.back(), null);
  assert.equal(h.forward(), 2);
  h.visit(5); // 뒤로 간 뒤 새 방: 앞쪽 기록은 버림
  assert.equal(h.forward(), null);
  assert.equal(h.back(), 2);
  h.forget(2);
  assert.deepEqual(h.list, [1, 5]);
  assert.equal(h.list[h.at], 1);
});

test('쓰는 중인 답에 조각이 붙어도 안이 그대로인 묶음·이어진 일 줄은 지난번 객체를 그대로 써요(다시 그리지 않게)', () => {
  const a = tool('a', 'read'), b = tool('b', 'read'), c = tool('c', 'command'), t1 = { id: 't1', kind: 'text', text: '글' };
  const keep = new Map();
  const lines = (parts) => keepLines(runParts(groupParts(parts)), keep);
  const first = lines([a, b, c, t1]);
  assert.equal(first[0].kind, 'run');
  assert.equal(first[0].items[0].kind, 'group');
  // 글 조각만 늘어남: 앞의 이어진 일 줄(안의 묶음 포함)은 같은 객체
  const second = lines([a, b, c, { ...t1, text: '글이 더' }]);
  assert.equal(second[0], first[0]);
  assert.equal(second[0].items[0], first[0].items[0]);
  // 묶음 안 조각이 바뀜(끝남): 그 묶음과 바깥 줄만 새 객체, 바뀌지 않은 조각은 그대로
  const c2 = { ...c, status: 'error' };
  const third = lines([a, b, c2, t1]);
  assert.notEqual(third[0], second[0]);
  assert.equal(third[0].items[0], second[0].items[0]);
  assert.equal(third[0].items[1], c2);
  // 줄에 조각이 더해짐: 새 객체, 내용은 groupParts·runParts 결과와 같음
  const d = tool('d', 'command');
  const fourth = lines([a, b, c2, d, t1]);
  assert.notEqual(fourth[0], third[0]);
  assert.deepEqual(fourth, runParts(groupParts([a, b, c2, d, t1])));
  // 사라진 줄은 기억에서도 빠짐
  lines([t1]);
  assert.equal(keep.size, 0);
});

test('예약 실행의 답·실패에는 [다시 하기]를 두지 않아요: 누르면 그 앞의 내 요청이 다시 가요', () => {
  const mine = [{ id: 1, type: 'me', text: '고쳐 줘' }, { id: 2, type: 'ai', text: '고쳤어요' }];
  const run = { id: 3, type: 'me', text: '매일 점검', scheduled: true };
  for (const end of [{ id: 4, type: 'ai', text: '점검했어요' }, { id: 4, type: 'error', userEntryId: 3, text: '실패' }]) {
    const f = entryFlags([...mine, run, end]);
    assert.equal(f.lastAi, -1, end.type);
    assert.equal(f.lastMe, 0, '고쳐 보내기는 내 말에 그대로');
  }
  assert.equal(entryFlags([...mine, run, { id: 4, type: 'ai', text: '답' }, { id: 5, type: 'me', text: '이어서' }, { id: 6, type: 'ai', text: '답' }]).lastAi, 5, '그 뒤에 내가 물은 것은 그대로');
  assert.equal(entryFlags([...mine, { id: 3, type: 'me', text: '덧붙임', steered: true }, { id: 4, type: 'ai', text: '답' }]).lastAi, 3);
});

test('차례가 끝났을 때 화면 읽기에 알릴 글: 다 씀·멈춤·실패를 가려요(MR-01)', () => {
  assert.equal(turnEndKey({ id: 2, type: 'ai', text: '답' }, 1), 'ai.chat.streamEnd');
  assert.equal(turnEndKey({ id: 2, type: 'error', stopped: true }, 1), 'ai.chat.streamStopped');
  assert.equal(turnEndKey({ id: 2, type: 'error' }, 1), 'ai.chat.streamFailed');
  assert.equal(turnEndKey({ id: 2, type: 'error', limit: { resetAt: null } }, 1), 'ai.chat.streamFailed');
  assert.equal(turnEndKey({ id: 1, type: 'error' }, 1), 'ai.chat.streamEnd', '이 차례가 남긴 줄이 아니면 앞 실패를 되풀이하지 않음');
  assert.equal(turnEndKey(undefined, null), 'ai.chat.streamEnd');
});
