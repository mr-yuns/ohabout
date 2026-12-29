// 홈·서비스 봇 화면이 책상을 가리는 동안의 규칙(fix-review): 보고 있는 방이 없고, 방을 열면 책상이 다시 보이고, 접어 둔 목록은 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as workspace from '../src/lib/workspace.js';
import { viewedRoom } from '../src/lib/workspace.js';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('홈·서비스 봇 화면이 책상을 가린 동안은 보고 있는 방이 없어요(읽음·알림이 다른 방처럼)', () => {
  assert.equal(viewedRoom({ list: 'home', mainView: 'chat', chatRoom: 7 }), null);
  assert.equal(viewedRoom({ list: 'svcbot', mainView: 'chat', chatRoom: 7 }), null);
  // 돌아오면 마지막 채팅 탭이 다시 보고 있는 방
  assert.equal(viewedRoom({ list: 'channel', mainView: 'chat', chatRoom: 7 }), 7);
  assert.equal(viewedRoom({ list: 'dm', mainView: 'chat', chatRoom: 7 }), 7);
  assert.equal(viewedRoom({ list: 'channel', mainView: 'work', chatRoom: 7 }), null);
  // 별도 창은 목록 축을 쓰지 않아 늘 제 방
  assert.equal(viewedRoom({ popout: true, popoutRoom: 3, list: 'home', mainView: 'chat', chatRoom: 7 }), 3);
  // App 은 이 함수로 currentId 를 정하고, currentId 로 메인 프로세스(OS 알림)·읽음·앱 안 알림 줄을 맞춰요
  assert.match(app, /const currentId = viewedRoom\(\{ popout: !!config\.windowRoomId, popoutRoom, list, mainView, chatRoom \}\);/);
  assert.match(app, /window\.room\.setCurrentRoom\(currentId\)/);
  assert.match(app, /if \(roomId !== currentRef\.current && document\.hasFocus\(\)/);
});

test('홈·서비스 봇 화면에서 만든 채널(⌘N 포함)은 openRoom 으로 열어 책상을 다시 보여요', () => {
  const from = app.indexOf("overlay?.type === 'new' && (");
  const created = app.slice(from, app.indexOf("overlay?.type === 'flowStart'", from));
  assert.match(created, /else openRoom\(s\.room\.id\);/);
  assert.doesNotMatch(created, /setCurrentId\(s\.room\.id\)/);
  // openRoom 은 책상을 가린 목록이면 채널·다이렉트 메시지 목록으로 옮겨요
  const open = app.slice(app.indexOf('const openRoom = useCallback('), app.indexOf('async function acceptInvitation'));
  assert.match(open, /boardLeave\.current\?\.\(row\?\.dm \? 'dm' : 'channel'\);\n\s+setCurrentId\(id, tab\);/); // tab: 목록에서 누른 미리보기·고정(U-039)
  // 현재 방을 바로 바꾸는 곳은 openRoom·공간 바꾸기(null)·별도 창(읽었을 때·읽지 못했을 때 모두 자기 채널)·새 워크스페이스(null)뿐
  const direct = [...app.matchAll(/setCurrentId\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(direct.sort(), ['config.windowRoomId', 'config.windowRoomId', 'id, tab', 'null', 'null'].sort());
});

test('책상을 가린 동안 채팅 탭 단축키(⌘W·⌘1~9·분할)는 보이지 않는 탭을 바꾸지 않아요', () => {
  const run = app.slice(app.indexOf('function runChat(command)'), app.indexOf('const leaves = chatLeaves(chatDesk);'));
  assert.match(run, /mainView === 'chat' && !coversDesks\(list\) \? chatDesk : null/);
  assert.match(run, /if \(config\.windowRoomId \|\| mainView !== 'chat' \|\| overlay \|\| coversDesks\(list\)\) return false;/);
});

test('홈을 저절로 떠날 때(방·작업이 열림)는 접어 둔 목록을 펼치지 않아요. 막대 단추는 그대로 펼쳐요', () => {
  assert.match(app, /function showList\(next, expand = true\) \{[\s\S]{0,400}?if \(sideHidden && !tight && expand && next !== 'home'\) toggleSidebar\(\);/);
  assert.match(app, /boardLeave\.current = \(next\) => \{ if \(coversDesks\(list\)\) showList\(next, false\); \};/);
  // 왼쪽 막대 탭은 접어 둔 값을 바꾸지 않아요(열림·닫힘 기억, 2026-12-16 소유자)
  assert.match(app, /const railList = \(next\) => \{[\s\S]{0,600}?showList\(next, false\);/);
  assert.match(app, /<Rail [\s\S]{0,600}?onList=\{railList\}/);
  // 막대 단추·⌘\ 는 기본값(펼침)
  assert.match(app, /const showAgentList = \(\) => showList\('agent'\);/);
});

// 막대 단추를 누른 결과(workspace.js railPress). 기본: 목록을 직접 접어 두고, 채팅만 보이며 탭이 하나 열려 있음
const press = (next, now = {}) => {
  const { focus = 'chat', show = focus === 'work' ? 'agent' : 'chat', ...rest } = now;
  return workspace.railPress({ list: 'channel', focus, work: { ...workspace.initialWork(), show }, chatTabs: 1, agentTabs: 0, hidden: true, ...rest }, next);
};

test('접어 둔 채 막대를 눌러 본문이 바뀌면 접힌 그대로 둠(2026-12-16 소유자: 옮길 때마다 목록이 나오지 않게)', () => {
  for (const closed of [{ hidden: true }, { hidden: false, tight: true }]) {
    const floats = (next, now) => press(next, { ...closed, ...now }).float;
    // 홈·서비스 봇 화면에서 나오면 열어 둔 대화·작업이 앞으로 와요
    for (const next of ['channel', 'dm']) assert.equal(floats(next, { list: 'home' }), false, `홈 → ${next}`);
    assert.equal(floats('agent', { list: 'home', focus: 'work', agentTabs: 2 }), false, '홈 → 에이전트');
    assert.equal(floats('channel', { list: 'svcbot' }), false, '서비스 봇 → 채널');
    assert.equal(floats('svcbot', {}), false, '채널 → 서비스 봇');
    // 보던 쪽이 비어 있으면 그 종류의 책상으로 바뀌어요(deskForList)
    assert.deepEqual(press('agent', { ...closed, chatTabs: 0, agentTabs: 2 }), { focus: 'work', float: false }, '빈 채팅 → 열어 둔 작업');
    assert.deepEqual(press('dm', { ...closed, list: 'agent', focus: 'work', chatTabs: 1 }), { focus: 'chat', float: false }, '빈 에이전트 → 열어 둔 대화');
    // 덮고 있던 스레드·북마크가 걷히는 것도 본문이 바뀐 것
    assert.equal(floats('dm', { cover: 'threads' }), false);
    // 겹쳐 열려 있던 목록도 본문이 바뀌면 닫혀요
    assert.equal(floats('svcbot', { floating: true }), false);
  }
});

test('접어 둔 채 막대를 눌러도 본문이 그대로면 그 목록을 겹쳐 엶: 이미 그 화면, 열어 둔 것이 없음, 다른 목록이지만 본문이 이어짐', () => {
  for (const closed of [{ hidden: true }, { hidden: false, tight: true }]) {
    const floats = (next, now) => press(next, { ...closed, ...now }).float;
    assert.equal(floats('channel', {}), true, '채널에서 채널');
    assert.equal(floats('dm', { list: 'dm' }), true, '다이렉트 메시지에서 다시');
    assert.equal(floats('agent', { list: 'agent', focus: 'work', agentTabs: 1 }), true, '에이전트에서 다시');
    assert.equal(floats('channel', { cover: 'threads' }), true, '같은 목록이면 덮은 화면도 그대로');
    // 그 종류로 열어 둔 것이 없음
    for (const next of ['channel', 'dm', 'agent']) assert.equal(floats(next, { list: 'home', chatTabs: 0 }), true, `홈 → 빈 ${next}`);
    assert.deepEqual(press('agent', { ...closed, chatTabs: 0 }), { focus: 'work', float: true }, '빈 채팅 → 빈 에이전트');
    // 열어 둔 대화·작업은 목록을 옮겨도 그대로 이어져요(작업 공간 하나)
    assert.equal(floats('dm', {}), true);
    assert.deepEqual(press('agent', { ...closed, agentTabs: 2 }), { focus: 'chat', float: true });
    assert.equal(floats('agent', { show: 'both', agentTabs: 1 }), true, '나란히 보는 중');
    // 겹친 목록에서 다른 목록으로 옮기면 겹친 채 목록만 바뀌어요
    assert.equal(floats('dm', { floating: true }), true);
  }
  assert.equal(press('svcbot', { list: 'svcbot' }).float, true, '서비스 봇에서 다시');
});

test('겹쳐 연 채 같은 단추를 다시 누르면 닫힘. 펼쳐 두었거나 홈이면 겹쳐 열지 않음', () => {
  for (const closed of [{ hidden: true }, { hidden: false, tight: true }]) {
    for (const list of ['channel', 'dm', 'agent']) assert.equal(press(list, { ...closed, list, floating: true }).float, false, list);
  }
  assert.equal(press('svcbot', { list: 'svcbot', floating: true }).float, false);
  for (const next of ['channel', 'dm', 'agent', 'svcbot']) assert.equal(press(next, { list: next, hidden: false }).float, false, `펼쳐 둠: ${next}`);
  assert.equal(press('svcbot', { list: 'svcbot', hidden: false, tight: true }).float, false, '서비스 봇 목록은 자리가 없다고 접히지 않음');
  assert.deepEqual([press('home', {}).float, press('home', { list: 'home' }).float], [false, false], '홈은 목록이 없음');
});

test('App 은 누르기 앞뒤를 견준 값(railPress)으로만 겹쳐 열고, 고르거나 바깥을 누르면 닫음', () => {
  assert.match(app, /const \{ focus, float \} = railPress\(\{ list, work, focus: mainView, [^}]*hidden: sideHidden, tight, floating \}, next\);/);
  assert.match(app, /showList\(next, false\);[\s\S]{0,200}?setListFloat\(float\);\n  \};/);
  assert.match(app, /const floating = !config\.windowRoomId && sideClosed && list !== 'home' && listFloat;/);
  assert.match(app, /if \(floating\) \{ setListFloat\(false\); return; \}/, '겹쳐 연 동안 목록 단추는 닫기만 하고 접어 둔 값을 바꾸지 않음');
  assert.match(readFileSync(new URL('../src/components/ServiceBots.jsx', import.meta.url), 'utf8'), /onSel=\{\(id, t = 'home', extra = \{\}\) => \{ onListFloat\?\.\(false\); onView\(/, '서비스 봇도 목록에서 고르면 닫힘(화면이 스스로 고른 봇으로는 닫히지 않음)');
  assert.match(app, /listHidden=\{sideHidden && !floating\} listFloat=\{floating\}/);
  // 여는 순간의 초점(고른 줄, 없으면 첫 줄)과 가린 본문에 초점이 가지 않는 것도 네 목록이 같음
  assert.match(app, /querySelector\('\.room-row\.active, \.solo-row\[aria-current="true"\], \.svc-row\[aria-current="true"\]'\) \|\| el\?\.querySelector\('\.room-row, \[data-nav="row"\], \.svc-row'\)/);
  assert.match(app, /if \(floating === floatWas\.current && !moved\) return;/, '겹쳐 연 채 다른 목록으로 옮겨도');
  assert.match(readFileSync(new URL('../src/components/ServiceBots.jsx', import.meta.url), 'utf8'), /<main className="svc-main" inert=\{listFloat \|\| undefined\}/);
});
