import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRoomPanes, panesFor, setPanes, roomPanesKey, ROOM_PANES_MAX } from '../src/lib/roomPanes.js';

test('탭마다 칸 상태: 처음 여는 대화는 둘 다 닫힘, 기억한 대화는 그 상태', () => {
  let list = parseRoomPanes('');
  assert.deepEqual(panesFor(list, 1), { ai: false, info: false });
  list = setPanes(list, 1, { ai: true, info: false });
  list = setPanes(list, 2, { ai: false, info: true });
  assert.deepEqual(panesFor(list, 1), { ai: true, info: false });
  assert.deepEqual(panesFor(list, 2), { ai: false, info: true });
  assert.deepEqual(parseRoomPanes(JSON.stringify(list)), list);
});

test('탭마다 칸 상태: 망가진 저장값은 비우고, 상한을 넘으면 오래된 대화부터 버림', () => {
  assert.deepEqual(parseRoomPanes('{oops'), []);
  assert.deepEqual(parseRoomPanes('[["x",{}],[3,null],[4,{"ai":1}]]'), [[4, { ai: true, info: false }]]);
  let list = [];
  for (let i = 1; i <= ROOM_PANES_MAX + 5; i += 1) list = setPanes(list, i, { ai: true });
  assert.equal(list.length, ROOM_PANES_MAX);
  assert.deepEqual(panesFor(list, 1), { ai: false, info: false });
  assert.notEqual(roomPanesKey('https://a', 1), roomPanesKey('https://a', 2));
});

test('App: 대화가 바뀌면 그 대화의 칸 상태를 되살리고, 열고 닫으면 지금 대화에 적음', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  // 2026-12-18: 기억한 값을 enterPanes 로 거쳐 되살려요(새로 연 대화는 작업 공간 탭 닫힘, 아래 시험)
  assert.match(app, /const p = panesOnEnter\(currentId\);\n    askedSide\.current = null;\n    setAiOpen\(p\.ai\);\n    setInfoOpen\(p\.info\);/);
  assert.match(app, /setPanes\(panesList\.current\.list, currentId, \{ ai: aiOpen, info: infoOpen \}\)/);
  assert.doesNotMatch(app, /if \(hit\.panes\) \{ setAiOpen/); // 캐시에 있을 때만 되살리던 옛 방식은 없앰
});

// 2026-11 사용자 결정(칸 하나·탭 둘): { ai, info } 는 '칸이 열려 있고 그 탭을 고름'이라 둘 중 하나만 참이에요.
// 예전처럼 둘 다 참인 값은 기본 탭(내 AI)으로 읽고, 내 AI 를 쓸 수 없는 대화는 대화 정보 탭으로 보여요(둘 다 열린 칸을 그리지 않음).
test('미리보기 칸의 옆 칸: 그 대화의 기억한 탭, 내 AI 는 구성원인 대화에서만(아니면 대화 정보 탭)', async () => {
  const { previewPanes } = await import('../src/lib/roomPanes.js');
  let list = setPanes([], 7, { ai: true, info: true });
  assert.deepEqual(previewPanes(list, 7, true), { ai: true, info: false });
  assert.deepEqual(previewPanes(list, 7, false), { ai: false, info: true });
  assert.deepEqual(previewPanes(list, 8, true), { ai: false, info: false }); // 처음 보는 대화는 닫힘
  list = setPanes(list, 7, { ai: false, info: true });
  assert.deepEqual(previewPanes(list, 7, true), { ai: false, info: true });
});

test('보조 패널 탭: 둘 중 하나만 참, 예전 값(둘 다)은 내 AI, 단추로 처음 열 때는 내 AI(쓸 수 없으면 대화 정보)', async () => {
  const { sideTab, sideOpen, defaultSideTab } = await import('../src/lib/roomPanes.js');
  assert.equal(sideTab({ ai: true, info: true }), 'ai');
  assert.equal(sideTab({ ai: false, info: true }), 'info');
  assert.equal(sideTab({ ai: false, info: false }), null);
  assert.deepEqual(sideOpen('info'), { ai: false, info: true });
  assert.deepEqual(sideOpen(null), { ai: false, info: false });
  assert.equal(defaultSideTab(true), 'ai');
  assert.equal(defaultSideTab(false), 'info');
  assert.deepEqual(parseRoomPanes('[[1,{"ai":true,"info":true}]]'), [[1, { ai: true, info: false }]]);
});

test('App: 칸마다 옆 칸(포커스 칸은 그 칸 안, 미리보기 칸은 그 대화의 것), 실제 대화가 필요한 일은 칸을 포커스로 바꾼 뒤', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const desk = fs.readFileSync(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  // 포커스를 바꾼 첫 그림에 앞 대화의 칸 상태가 보이지 않게 그리기 전에 되살림
  assert.match(app, /useLayoutEffect\(\(\) => \{\n    if \(config\.windowRoomId \|\| currentId == null \|\| currentId === panesRoom\.current\) return;/);
  // 대화 화면에서는 오른쪽 칸들을 포커스 칸 안에, 별도 창은 창 오른쪽에
  assert.match(app, /\{!deskSides && sidePanes\}/);
  assert.match(app, /livePanels=\{sidePanes\} liveOverlay=\{layout\.overlay < sideW - 160 \? layout\.overlay : 0 [^\n]*?\} previewPanels=\{previewPanels\} previewChat=\{previewChat\} sidesOf=\{previewSides\}/);
  assert.match(desk, /if \(focused\) return livePanels;\n\s+return entryOf\(pane\.active\)\?\.snap \? previewPanels\(pane\.active, width\) : null;/);
  // 미리보기 칸: 그 칸의 너비로 같은 계산, 내 AI 는 방 번호로 바로(PreviewAiPanel), 글·스레드로 가기와 창은 포커스부터
  // 2026-11 칸 하나·탭 둘: 미리보기 칸도 보조 패널을 내 AI 칸 자리 하나로 계산해요.
  assert.match(app, /const lay = computeLayout\(\{ width, sidebar: 0, ai: true, aiWidth, squeeze: !paneRule \}\);\n(?:[^\n]*\n){1,2}\s*if \(lay\.aiMode !== 'dock'\) return null;/);
  assert.match(app, /<PreviewAiPanel visible=\{!!view\.chat\} roomId=\{id\} initialLocal=\{entry\.local\}/);
  // 미리보기 칸의 대화 정보도 그 칸의 준비 상태(캐시의 local)로 작업 공간 플랫폼을 봐요(봇 플랫폼으로 떨어지지 않게)
  assert.match(app, /<InfoPanel snap=\{s\} user=\{user\} prefs=\{prefs\} local=\{local\?\.roomId === s\.room\.id \? local : entry\?\.local \|\| null\}/);
  // 미리보기 칸에는 스레드가 없어 보조 패널이 겹쳐 뜨지 않아요. 겹친 칸을 닫던 leaveInfo 는 쓸 일이 없어 없앴어요.
  assert.match(app, /onJump=\{\(mid\) => openRoom\(id, mid\)\}/);
  assert.match(app, /onOpenThread=\{\(rootId\) => openRoom\(id, undefined, rootId\)\}/);
  assert.match(app, /onOpen=\{\(type\) => inPane\(id, type\)\}/);
  assert.match(app, /function inPane\(id, type, arg\) \{\n\s+pendingAction\.current = \{ roomId: id, type, arg \};\n\s+openRoom\(id\);/);
  assert.match(app, /runRoomAction\(a\.type, a\.arg\);/);
  // 미리보기 칸의 옆 칸·그 단추·칸 밖에 뜬 메뉴를 누를 때는 칸을 포커스로 바꾸지 않음(읽기·굴리기는 미리보기 그대로)
  assert.match(desk, /const keepsFocus = \(e\) => !e\.currentTarget\.contains\(e\.target\) \|\| !!e\.target\.closest\?\.\('\[data-pane-keep\]'\);/);
  assert.match(desk, /onPointerDownCapture=\{\(e\) => \{\n\s+if \(keepsFocus\(e\)\) return;\n\s+const toInput = !focused && onShell\(e\);\n[^\n]*pressThrough\([^\n]*\n\s+focusPane\(pid\);/);
  // 포커스 칸과 미리보기 칸의 옆 칸 이름(key)이 같아, 포커스를 바꿔도 열린 칸이 다시 미끄러져 들어오지 않음
  // (2026-11 칸 하나·탭 둘: 예전 key "ai"·"info" 두 칸이 key "side" 한 칸이 됨. 머리 줄 단추도 하나)
  assert.match(app, /<Leave key="side" kind="float" data-pane-keep className=\{`pane pane-\$\{open\.info \? 'info' : 'ai right'\}`\}/);
  assert.match(app, /<Leave key="side" kind="float" className=\{`pane pane-\$\{showInfo \? 'info' : 'ai right'\}/);
  assert.match(fs.readFileSync(new URL('../src/components/ChatPreview.jsx', import.meta.url), 'utf8'), /<RoomHeader preview [^\n]*\n[^\n]*\n\s+onPanel=\{\(\) => onPanel\?\.\(\)\}/);
  // 칸 안 겹쳐 뜨기: 칸(위치를 가진 상자)에 붙음
  const css = fs.readFileSync(new URL('../src/chatDesk.css', import.meta.url), 'utf8');
  assert.match(css, /\.desk-canvas > \.chat-pane \{ position: absolute;[^}]*display: flex; background: var\(--bg\); \}/);
  assert.match(css, /\.chat-pane-main \{ order: 2; flex: 1;/);
});

test('enterPanes: 채널을 열면 채팅방이 먼저(2026-12-18) — 새로 연 대화는 작업 공간 탭을 닫고, 함께 고른 탭·분할 칸에 보이던 대화는 그대로', async () => {
  const { enterPanes } = await import('../src/lib/roomPanes.js');
  const ai = { ai: true, info: false }; const info = { ai: false, info: true }; const closed = { ai: false, info: false };
  assert.deepEqual(enterPanes(ai), closed, '목록·탭으로 새로 열면 작업 공간 탭은 닫힘');
  assert.deepEqual(enterPanes(info), info, '대화 정보 탭은 기억한 그대로');
  assert.deepEqual(enterPanes(closed), closed);
  assert.deepEqual(enterPanes(ai, { wasShown: true }), ai, '분할한 다른 칸에 보이던 대화로 포커스만 옮기면 그대로');
  assert.deepEqual(enterPanes(closed, { asked: 'ai' }), ai, '알림·승인·내 AI 열기로 함께 고른 탭');
  assert.deepEqual(enterPanes(ai, { asked: null }), closed);
});

test('App: 방별 칸 되살리기가 enterPanes 를 쓰고, 지난 그림의 분할 칸 대화와 함께 고른 탭을 넘김', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const panesOnEnter = \(id\) => enterPanes\(panesFor\(panesList\.current\.list, id\), \{ asked: askedSide\.current\?\.roomId === id \? askedSide\.current\.tab : undefined, wasShown: shownBefore\.current\.has\(id\) \}\);/);
  assert.match(app, /if \(openingRoomRef\.current\) askedSide\.current = \{ roomId: openingRoomRef\.current, tab \};/);
  assert.match(app, /useLayoutEffect\(\(\) => \{ shownBefore\.current = new Set\(previewRooms\); \}\);/);
});
