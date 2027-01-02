// 폰 작업 공간 ⋯ 메뉴(정보 시트 아래): Mac WorkspacePanel ⋯ 메뉴와 같은 항목·같은 확인 글, 같은 Mac 길(ws.*). 옛 Mac(info.wsMenu 없음)에는 보이지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone } from './support/screen.mjs';

const { useWorkspaceMenu, extraChoices, autoAnswerNext } = await load('ui/WorkspaceMenu.jsx');

const MENU = { ai: 'claude', session: { has: true, name: '로그인 고치기', busy: false }, folder: true, continueHere: true, extras: [{ path: '/Users/me/docs', name: 'docs' }], autoAnswer: null, autoAnswerOn: false, autoAnswerDefault: false, reviewBeforeShare: true, switchBlock: '' };

const ADOPT_ROWS = [
  { key: 's-1', name: '결제 화면', folder: 'app', at: Date.parse('2027-01-01T09:00:00Z') },
  { key: 's-2', name: '', folder: 'docs', at: 0 },
  { key: 's-3', name: '일하는 작업', folder: 'work', at: 0, why: '지금 일하는 작업이에요.' },
];

/** Mac 흉내: 부른 것을 적고 메뉴 값을 바꿔 돌려줘요 */
function fakeRemote({ wsMenu = true, menu = MENU, info = {}, adoptFail = { n: 0 } } = {}) {
  const calls = [];
  let now = structuredClone(menu);
  const remote = {
    mac: { sid: 'mac-1' }, macGen: 1,
    info: async () => ({ wsMenu, roomFolder: true, defaultFolder: '/Users/me/work', folders: ['/Users/me/work', '/Users/me/app', '/Users/me/docs'], askFolders: ['/Users/me/ask'], folderLevels: { '/Users/me/app': 'warn' }, ...info }),
    ws: {
      menu: async (roomId) => { calls.push(['menu', roomId]); return now; },
      rename: async (roomId, name) => { calls.push(['rename', roomId, name]); now = { ...now, session: { ...now.session, name } }; return { name }; },
      newSession: async (roomId) => { calls.push(['newSession', roomId]); return { started: true }; },
      exportLog: async (roomId) => { calls.push(['export', roomId]); return { blob: new Blob(['# log'], { type: 'text/markdown' }), name: 'log.md' }; },
      autoAnswer: async (roomId, value) => { calls.push(['autoAnswer', roomId, value]); now = { ...now, autoAnswer: value, autoAnswerOn: value ?? now.autoAnswerDefault }; return now; },
      review: async (roomId, on, opts) => { calls.push(['review', roomId, on, ...(opts ? [opts] : [])]); now = { ...now, reviewBeforeShare: on }; return now; },
      extraFolders: async (roomId, change) => { calls.push(['extraFolders', roomId, change]); now = { ...now, extras: change.add ? [...now.extras, { path: change.add, name: change.add.split('/').pop() }] : now.extras.filter((f) => f.path !== change.remove) }; return now; },
      clearLog: async (roomId) => { calls.push(['clearLog', roomId]); return { ok: true }; },
      continueChannelWork: async (roomId) => { calls.push(['continue', roomId]); return { has: true }; },
      adoptable: async (roomId) => { calls.push(['adoptable', roomId]); if (adoptFail.n > 0) { adoptFail.n -= 1; throw new Error('boom'); } return { ai: 'claude', rows: ADOPT_ROWS }; },
      adoptSession: async (roomId, ai, key) => { calls.push(['adoptSession', roomId, ai, key]); return { has: true, platform: ai, folder: '/Users/me/app' }; },
    },
  };
  return { remote, calls };
}

// 정보 시트 안의 항목과 시트 밖의 시트를 한 화면에 그려요(AiChat 이 하는 것과 같게)
function Host({ remote, ws, place, onMemory, chat, onClose }) {
  const m = useWorkspaceMenu({ remote, roomId: 7, ws, place, onMemory, onWs() {}, toast() {} });
  return React.createElement(React.Fragment, null, m.on ? m.actions(onClose, true, chat) : null, m.elements);
}
const CONFIRM = /^(끄기|바꾸기|연결|연결하기|확인|계속)$/; // 확인 시트의 오른쪽 단추(질문의 동사로 이름이 정해져요)
const WS = { has: true, folder: '/Users/me/work', canContinueChannelWork: true, platform: 'claude' };
const PLACE = { id: 7, title: '개발', kind: 'feature' };

test('옛 Mac 에는 ⋯ 항목이 없어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote({ wsMenu: false });
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1] }, onClose() {} });
  assert.equal(ui.button('새 작업으로 시작'), null);
  assert.equal(ui.button('기록 삭제'), null);
  assert.deepEqual(calls, []);
});

test('Mac 과 같은 항목: 이어 하기·새 작업·이름·내보내기·추가 폴더·스위치 둘·봇 기억·기록 삭제', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  let memory = 0;
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1], load() {} }, onMemory: () => { memory += 1; }, onClose() {} });
  for (const label of ['현재 작업에서 채널 자료로 이어가기', '새 작업으로 시작', '작업 이름 바꾸기', '작업 내보내기', '추가 폴더', '기록 삭제']) assert.ok(ui.all('button').some((b) => b.textContent.startsWith(label)), label);
  assert.match(ui.text(), /받은 질문 자동 조사/);
  assert.match(ui.text(), /채널에 공유하기 전에 내가 확인/);
  assert.deepEqual(calls[0], ['menu', 7]);
  await ui.press('현재 작업에서 채널 자료로 이어가기');
  assert.deepEqual(calls.at(-1), ['continue', 7]);
  const memoryRow = ui.all('button').find((b) => /기억 보기/.test(b.textContent));
  await ui.on(memoryRow, 'onClick');
  assert.equal(memory, 1);
});

test('새 작업·기록 삭제는 Mac 과 같은 글로 묻고, 지우면 기록을 다시 읽어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  let loaded = 0;
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1], load: async () => { loaded += 1; } }, onClose() {} });
  await ui.press('새 작업으로 시작');
  assert.match(ui.text(), /새 작업으로 시작할까요\?/);
  await ui.press('시작');
  assert.deepEqual(calls.at(-1), ['newSession', 7]);
  await ui.press('기록 삭제');
  assert.match(ui.text(), /작업 공간 기록을 삭제할까요\?/);
  await ui.press('삭제');
  assert.deepEqual(calls.at(-1), ['clearLog', 7]);
  assert.equal(loaded, 1);
});

test('일하는 중이면 기록 삭제가 흐리고 까닭을 말해요', async (t) => {
  const ui = await phone(t);
  const { remote } = fakeRemote();
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1], busy: true }, onClose() {} });
  const row = ui.button(/^기록 삭제/);
  assert.equal(ui.propsOf(row).disabled, true);
});

test('이름 바꾸기·스위치: 자동 조사는 기본값과 같으면 지우고, 공유 전 확인을 끌 때만 Mac 과 같은 글로 물어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [] }, onClose() {} });
  await ui.press(/^작업 이름 바꾸기/);
  await ui.type(ui.all('input').find((i) => i.value === '로그인 고치기'), '결제 고치기');
  await ui.press('저장');
  assert.deepEqual(calls.find((c) => c[0] === 'rename'), ['rename', 7, '결제 고치기']);
  const [auto, review] = ui.all('input').filter((i) => ui.propsOf(i).role === 'switch');
  auto.checked = true;
  await ui.on(auto, 'onChange');
  assert.deepEqual(calls.at(-1), ['autoAnswer', 7, true]);
  assert.match(ui.text(), /이 채널만/);
  review.checked = false;
  await ui.on(review, 'onChange');
  assert.match(ui.text(), /공유/);
  assert.notDeepEqual(calls.at(-1)[0], 'review');
  await ui.press(CONFIRM);
  assert.deepEqual(calls.at(-1), ['review', 7, false, { widen: true }], '끄기는 Mac 과 같은 글로 물어 받은 동의를 실어요');
  assert.equal(autoAnswerNext({ autoAnswerDefault: true }, true), null);
  assert.equal(autoAnswerNext({ autoAnswerDefault: true }, false), false);
});

test('추가 폴더: Mac 이 보여 준 폴더만(위험 폴더·지금 폴더·이미 더한 것 빼고), 더하기 전에 Mac 과 같은 글로 묻고, 빼기도 같은 길', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  const info = await remote.info();
  assert.deepEqual(extraChoices(info, MENU, '/Users/me/work'), ['/Users/me/ask']);
  assert.deepEqual(extraChoices(info, MENU, '/Users/me/other'), ['/Users/me/work', '/Users/me/ask']); // 기본 폴더('' 값)는 실제 경로로
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [] }, onClose() {} });
  await ui.press(/^추가 폴더/);
  assert.match(ui.text(), /작업 공간에서 함께 읽을 폴더예요/);
  assert.match(ui.text(), /1\/5/);
  await ui.press('폴더 더하기');
  assert.ok(!ui.all('button').some((b) => b.textContent.includes('app')), '위험 폴더는 고를 수 없어요');
  await ui.press(/^ask/);
  assert.match(ui.text(), /추가 폴더를 연결할까요\?/);
  assert.match(ui.text(), /~\/ask/);
  await ui.press(CONFIRM);
  assert.deepEqual(calls.at(-1), ['extraFolders', 7, { add: '/Users/me/ask', widen: true }], '더하기도 물어 받은 동의를 실어요');
  assert.match(ui.text(), /2\/5/);
  await ui.press('docs 추가 폴더 빼기');
  assert.deepEqual(calls.at(-1), ['extraFolders', 7, { remove: '/Users/me/docs' }]);
});

test('내보내기는 Mac 이 만든 글을 받아 파일 보기(공유·저장)로 열어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1] }, onClose() {} });
  await ui.press(/^작업 내보내기/);
  await ui.settle();
  assert.deepEqual(calls.at(-1), ['export', 7]);
  assert.ok(ui.all('.viewer').length, '파일 보기 창');
});

test('에이전트 작업 가져오기: 옛 Mac(info.wsAdopt 없음)에는 없어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote();
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1] }, onClose() {} });
  assert.equal(ui.button(/^에이전트 작업 가져오기/), null);
  assert.ok(!calls.some((c) => c[0] === 'adoptable'));
});

test('에이전트 작업 가져오기: Mac 목록을 보여 고른 작업을 가져와요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote({ info: { wsAdopt: true } });
  let loaded = 0;
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1], load: async () => { loaded += 1; } }, onClose() {} });
  await ui.press(/^에이전트 작업 가져오기/);
  await ui.settle();
  assert.deepEqual(calls.find((c) => c[0] === 'adoptable'), ['adoptable', 7]);
  assert.ok(ui.button(/^결제 화면/), '이름 있는 작업');
  assert.ok(ui.button(/^이름 없는 작업/), '이름 없는 작업은 Mac 과 같은 글로');
  assert.match(ui.text(), /지금 일하는 작업이에요\./, '이어 갈 수 없는 까닭은 묶음 위에 한 번');
  assert.equal(ui.propsOf(ui.button(/^일하는 작업/)).disabled, true);
  await ui.press(/^결제 화면/);
  await ui.settle();
  assert.deepEqual(calls.find((c) => c[0] === 'adoptSession'), ['adoptSession', 7, 'claude', 's-1']);
  assert.equal(loaded, 1, '가져온 뒤 기록을 다시 읽어요');
});

test('에이전트 작업 가져오기: 목록을 못 읽으면 다시 시도 단추로 다시 읽어요', async (t) => {
  const ui = await phone(t);
  const { remote, calls } = fakeRemote({ info: { wsAdopt: true }, adoptFail: { n: 1 } });
  await ui.open(Host, { remote, ws: WS, place: PLACE, chat: { entries: [1] }, onClose() {} });
  await ui.press(/^에이전트 작업 가져오기/);
  await ui.settle();
  assert.equal(ui.button(/^결제 화면/), null);
  await ui.press('다시 시도');
  await ui.settle();
  assert.equal(calls.filter((c) => c[0] === 'adoptable').length, 2);
  assert.ok(ui.button(/^결제 화면/));
});
