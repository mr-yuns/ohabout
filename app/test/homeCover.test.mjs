// 홈·서비스 봇 화면이 책상을 가리는 동안의 규칙(fix-review): 보고 있는 방이 없고, 방을 열면 책상이 다시 보이고, 접어 둔 목록은 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  // 현재 방을 바로 바꾸는 곳은 openRoom·공간 바꾸기(null)·별도 창·새 워크스페이스(null)뿐
  const direct = [...app.matchAll(/setCurrentId\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(direct.sort(), ['config.windowRoomId', 'id, tab', 'null', 'null'].sort());
});

test('책상을 가린 동안 채팅 탭 단축키(⌘W·⌘1~9·분할)는 보이지 않는 탭을 바꾸지 않아요', () => {
  const run = app.slice(app.indexOf('function runChat(command)'), app.indexOf('const leaves = chatLeaves(chatDesk);'));
  assert.match(run, /mainView === 'chat' && !coversDesks\(list\) \? chatDesk : null/);
  assert.match(run, /if \(config\.windowRoomId \|\| mainView !== 'chat' \|\| overlay \|\| coversDesks\(list\)\) return false;/);
});

test('홈을 저절로 떠날 때(방·작업이 열림)는 접어 둔 목록을 펼치지 않아요. 막대 단추는 그대로 펼쳐요', () => {
  assert.match(app, /function showList\(next, expand = true\) \{[\s\S]{0,400}?if \(sideHidden && expand && next !== 'home'\) toggleSidebar\(\);/);
  assert.match(app, /boardLeave\.current = \(next\) => \{ if \(coversDesks\(list\)\) showList\(next, false\); \};/);
  // 왼쪽 막대 탭은 접어 둔 둘째 칸을 펼치지 않고 옮겨요(열림·닫힘 기억, 2026-12-16 소유자)
  assert.match(app, /const railList = \(next\) => showList\(next, false\);/);
  assert.match(app, /<Rail [\s\S]{0,600}?onList=\{railList\}/);
  // 막대 단추·⌘\ 는 기본값(펼침)
  assert.match(app, /const showAgentList = \(\) => showList\('agent'\);/);
});
