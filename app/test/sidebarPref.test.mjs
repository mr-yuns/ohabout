// 앱 왼쪽 사이드바 숨기기: 이 Mac 에 기억, 숨긴 동안의 신호 점, 단축키·보기 메뉴, 배치 계산에 사이드바 너비 0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIDEBAR_HIDDEN_KEY, readSidebarHidden, sidebarAttention, writeSidebarHidden } from '../src/lib/sidebarPref.js';
import { computeLayout, SIDEBAR_W } from '../src/lib/layout.js';
import { readKoSource } from './koSource.mjs';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('숨김 상태: 이 Mac 에 기억하고, 읽지 못하면 보임', () => {
  const s = mem();
  assert.equal(readSidebarHidden(s), false);
  writeSidebarHidden(s, true);
  assert.equal(s.getItem(SIDEBAR_HIDDEN_KEY), '1');
  assert.equal(readSidebarHidden(s), true);
  writeSidebarHidden(s, false);
  assert.equal(readSidebarHidden(s), false);
  const broken = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
  assert.equal(readSidebarHidden(broken), false);
  assert.doesNotThrow(() => writeSidebarHidden(broken, true));
  assert.equal(readSidebarHidden(null), false);
});

test('숨긴 동안의 신호: 승인 대기 > 내 차례 > 안 읽은 메시지(알림 끈 채널은 빼고)', () => {
  const rooms = [{ id: 1, joined: true, unread: 3, muted: true }, { id: 2, joined: true, unread: 0 }];
  assert.equal(sidebarAttention({ rooms }), '');
  assert.equal(sidebarAttention({ rooms: [...rooms, { id: 3, joined: true, unread: 1 }] }), '안 읽은 메시지가 있어요.');
  assert.equal(sidebarAttention({ rooms, turnCount: 2 }), '내 차례가 있어요.');
  assert.equal(sidebarAttention({ rooms, turnCount: 2, approvals: 1 }), '승인을 기다리는 요청이 있어요.');
  assert.equal(sidebarAttention(), '');
});

test('배치: 숨기면 사이드바 너비 0 으로 계산해 좁은 창에서도 칸이 덜 겹침', () => {
  const shown = computeLayout({ width: 900, sidebar: SIDEBAR_W, ai: true });
  const hidden = computeLayout({ width: 900, sidebar: 0, ai: true });
  assert.equal(shown.aiMode, 'dock');
  assert.ok(hidden.chatWidth > shown.chatWidth);
  assert.equal(hidden.aiMode, 'dock');
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const chromeW = config\.windowRoomId \? 0 : RAIL_W \+ \(sideClosed \|\| homeShown \? 0 : sideColW\)/); // 막대(별도 창은 없음) + 접지 않은 사이드바
  // 옆 칸이 쓰는 너비는 한 곳(paneArea)에서 창 너비 - 막대·사이드바로 정하고(대화 화면은 포커스 칸의 너비), 배치 계산 네 곳 모두 그 너비를 씀
  assert.match(app, /const sideW = paneArea\(deskSides \? deskPaneW : 0, winW, chromeW, config\.windowRoomId \? POPOUT_GAPS : PANE_GAPS\);/); // 카드 안 너비(칸 여백·테두리를 뺌)
  // 2026-11: 좁은 창에서 내 AI·대화 정보를 한 칸의 탭으로 볼 때의 너비 계산(compactLay)과 그 경계 끌기(clampAiWidth) 두 곳이 늘어 여섯 곳
  // → 같은 달 사용자 결정으로 늘 칸 하나·탭 둘이 되어 그 두 곳이 배치 계산(layout) 하나로 합쳐졌어요. 이제 배치·닫을 칸·경계 범위·좁은 칸 판단 네 곳.
  // 나란히 놓기(wide)만 창이 넓어질 수 있는 만큼을 더해 봐요(D-21).
  assert.equal((app.match(/width: sideW, sidebar: 0|sideBySide\(sideW, 0\)/g) || []).length, 4, '배치 계산 네 곳 모두(나란히 놓인 좁은 칸 판단 포함)');
  assert.match(app, /const wide = sideBySide\(sideW \+ \(mostW - innerW\), 0\);/);
  assert.doesNotMatch(app, /sidebar: chromeW|sideBySide\(winW, chromeW\)/);
  assert.match(app, /if \(cmd === 'sidebar'\) toggleListRef\.current\?\.\(\);/);
  assert.match(app, /sidebarAttention\(\{ rooms, turnCount: /);
});

test('단축키 ⌘\\ 와 보기 메뉴, 단축키 안내, 신호등 단추와 겹치지 않는 자리', () => {
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const menu = readKoSource(new URL('../electron/menuTemplate.mjs', import.meta.url), 'utf8');
  assert.match(menu, /\{ label: '사이드바 숨기기·보이기', accelerator: 'CmdOrCtrl\+\\\\', click: command\('sidebar'\) \}/);
  assert.equal((menu.match(/accelerator: 'CmdOrCtrl\+\\\\'/g) || []).length, 1, '다른 단축키와 겹치지 않음');
  const help = readKoSource(new URL('../src/dialogs/RoomDialogs.jsx', import.meta.url), 'utf8');
  assert.match(help, /\['⌘\\\\', k\('sidebar'\)\]/);
  const css = readKoSource(new URL('../src/styles.css', import.meta.url), 'utf8');
  // 둘째 칸 접기·펼치기 단추: 신호등(x 16..68) 옆 x 86, 28px 단추의 가운데가 탭 줄 가운데(y 20)
  assert.match(css, /\.list-toggle \{ position: fixed; top: 6px; left: 86px;[^}]*-webkit-app-region: no-drag; \}/);
  // 접으면 맨 위 왼쪽 칸 탭 줄이 단추 뒤(x 118 = 막대 48 + 70)에서 첫 탭을 시작
  assert.match(css, /\.app\.side-hidden \.chat-pane\[data-corner\] \.chat-tabbar \{ padding-left: 70px; \}/);
  assert.match(readKoSource(new URL('../src/home.css', import.meta.url), 'utf8'), /\.solo-body:is\(\.list-closed, \.narrow\) \.session-desk-toolbar \{ padding-left: 70px; \}/);
  assert.match(main, /trafficLightPosition: trafficLights\(process\.getSystemVersion\?\.\(\)\)\.position/); // 신호등을 카드 안 40px 탭 줄 가운데에(크기는 OS 버전마다 달라 trafficLights.mjs 가 정함, trafficLights.test.mjs)
  const desk = readKoSource(new URL('../src/chatDesk.css', import.meta.url), 'utf8');
  assert.doesNotMatch(desk, /side-hidden/);
  // 탭 줄 안의 펼치기 단추와 예전 고정 단추(.side-show)는 없고, 단추는 App 에 하나
  const chat = readKoSource(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(chat, /sideShow/);
  assert.doesNotMatch(css, /side-show/);
});

test('펼치기 단추는 화면의 맨 끝에 그림: 앞에 두면 뒤에 오는 머리글의 창 끌기 영역(.drag)에 덮여 눌리지 않음', () => {
  const src = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const main = src.slice(src.lastIndexOf('    <div className={`app'));
  const at = main.indexOf('className="list-toggle"');
  assert.ok(at > 0);
  for (const later of ['<Sidebar ', '<Home', '<Room', 'className="toast-x"']) {
    const i = main.indexOf(later);
    if (i >= 0) assert.ok(i < at, `${later} 가 펼치기 단추보다 앞에 있어야 함`);
  }
});
