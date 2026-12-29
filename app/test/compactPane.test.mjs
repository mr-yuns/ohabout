// 오른쪽 보조 패널: 단추 하나, 칸 하나, 탭 둘(App.jsx sidePanes·previewPanels, Room.jsx·ChatPreview.jsx 머리 줄).
// 2026-11 사용자 지적: 두 탭이 aiWidth·infoWidth 를 따로 써 바꿀 때마다 칸 너비가 달라지고, 칸이 다시 미끄러져 들어왔음.
// 2026-11 사용자 결정: 내 AI·대화 정보는 늘 한 칸의 두 탭이라 머리 줄 단추도 하나로 합치고, 누르면 내 AI 탭이 먼저 보여요.
//   (예전 시험은 좁은 창에서만 합친 칸(compactPaneSwitch·compactLay·compactW)과 따로 그리던 두 칸(panelAi·panelInfo)을 봤어요.
//    그 조건과 두 칸이 없어져 칸 하나 기준으로 고쳤어요.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
const room = readKoSource(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
const preview = readKoSource(new URL('../src/components/ChatPreview.jsx', import.meta.url), 'utf8');

test('한 칸의 두 탭: 같은 너비(내 AI 너비)를 함께 쓰고, 칸(Leave)은 하나에 본문만 바뀜', () => {
  assert.match(app, /<Leave key="side" kind="float" className=\{`pane pane-\$\{showInfo \? 'info' : 'ai right'\}\$\{layout\.aiMode === 'overlay' \? ' float' : ''\}`\} style=\{\{ width: layout\.aiWidth, '--float-w': `\$\{layout\.aiWidth\}px` \}\}/);
  assert.match(app, /\{showInfo \? infoBody : aiBody\}/);
  // 경계를 끌면 두 탭이 같이 바뀌는 너비 하나(aiWidth). 대화 정보 너비(infoWidth)는 따로 두지 않아요.
  assert.match(app, /\{split\('right', layout\.aiMode === 'dock', layout\.aiWidth, '보조 패널 크기 조절'\)\}/);
  assert.doesNotMatch(app, /setInfoWidth|readInfoWidth/);
  // 자리는 늘 오른쪽(내 AI 를 왼쪽으로 옮기던 자리 바꾸기는 칸 하나가 되어 없앴어요. 탭을 바꿔도 칸이 반대편으로 옮겨 가지 않게)
  assert.doesNotMatch(app, /aiSide\b|onSwap=/);
});

test('머리 줄 단추 하나: 열리면 눌린 모양, 열려 있으면 닫고, 닫혀 있으면 기본 탭(내 AI)으로 열기', () => {
  // 예전 [🔒 내 AI] 글 단추와 대화 정보 아이콘 단추 둘이 아이콘 단추 하나로(대화 정보 아이콘 자리)
  assert.doesNotMatch(room, /<Icon\.Lock size=\{14\} \/>내 AI\{aiDot/);
  assert.doesNotMatch(room, /label="채팅 정보"|채팅/);
  assert.match(room, /<IconButton data-pane-keep=\{preview \|\| undefined\} className="side-pane-btn" label="작업 공간·\{info\}" shortcut=\{me \? '⌘J' : ''\} active=\{aiOn \|\| infoOn\} aria-pressed=\{aiOn \|\| infoOn\} onClick=\{\(\) => onPanel\('side'\)\}>/);
  // 확인할 답 알림 점(예전 [내 AI] 단추의 점)은 내 AI 탭이 보이지 않는 동안 합친 단추에
  assert.match(room, /\{me && aiDot && !aiOn && <i className="head-dot" aria-hidden="true" \/>\}/);
  assert.doesNotMatch(preview, /<Icon\.Lock size=\{14\} \/>내 AI\n/);
  // 미리보기 칸은 실제 대화와 같은 머리 줄 부품(RoomHeader)을 써서 같은 단추(칸을 포커스로 바꾸지 않음: data-pane-keep)
  assert.match(preview, /<RoomHeader preview /);
  assert.match(preview, /onPanel=\{\(\) => onPanel\?\.\(\)\}/);
  // 단추('side'): 칸이 열려 있으면(어느 탭이든) 칸 전체를 닫고, 닫혀 있으면 기본 탭으로
  assert.match(app, /const tab = name === 'ai' \? 'ai' : defaultSideTab\(!!snapRef\.current\?\.me\);/);
  assert.match(app, /else openSide\(\(name === 'ai' \? r\.ai : r\.ai \|\| r\.open\) \? null : tab\);/);
  // 미리보기 칸의 단추도 같은 규칙
  assert.match(app, /setRoomTab\(id, open\.ai \|\| open\.info \? null : defaultSideTab\(!!roomCache\.current\.peek\(id\)\?\.snap\?\.me\)\);/);
  assert.match(app, /onSide=\{toggleRoomSide\}/);
  // 에이전트 쪽을 보다가 채팅 칸의 단추를 누르면 그 대화를 새로 여는 셈이라, 고른 탭을 넘겨야 옆 칸이 바로 닫히지 않고 목록을 접거나 창을 넓혀 나란히 놓여요(S2A-69)
  assert.match(app, /setMainView\('chat'\);[^\n]*\n\s+openRoom\(id\);\n\s+openSide\(tab\);/);
});

test('탭은 늘 [내 AI | 대화 정보], 내 AI 를 쓸 수 없는 대화는 내 AI 탭을 누를 수 없음(대화 정보 탭을 보임)', () => {
  // 칸 닫기는 탭 묶음 줄 오른쪽 끝(스레드 칸 닫기와 같은 첫 줄)
  assert.match(app, /<SideTabs tab=\{showInfo \? 'info' : 'ai'\} aiOk=\{!!snap\.me\} aiDot=\{aiDot\} room=\{snap\.room\} onPick=\{openSide\} onClose=\{\(\) => openSide\(null\)\} \/>/);
  assert.match(app, /<SideTabs tab=\{open\.info \? 'info' : 'ai'\} aiOk=\{!!s\.me\} room=\{s\.room\} onPick=\{\(tab\) => setRoomTab\(id, tab\)\} onClose=\{\(\) => setRoomTab\(id, null\)\} \/>/);
  assert.match(app, /aria-disabled=\{!aiOk \|\| undefined\} title=\{why\} onClick=\{\(\) => \{ if \(aiOk\) onPick\('ai'\); \}\}/);
  // 잠금 아이콘(나에게만 보임)은 내 AI 탭으로 옮김
  assert.match(app, /<Icon\.Lock size=\{12\} \/>작업 공간/);
  // 나란히 놓인 좁은 채팅 칸에서는 기억한 열림(aiOpen·infoOpen) 대신 잠깐 연 것(aiOn·infoOn = sidePeek)
  assert.match(app, /const showAi = sideShown && aiOn && !!snap\.me;\n  const showInfo = sideShown && !showAi;/);
  assert.match(app, /const aiOn = sideNarrow \? peekTab === 'ai' : aiOpen;\n  const infoOn = sideNarrow \? peekTab === 'info' : infoOpen;/);
});

test('다른 곳에서 열면 같은 칸을 열고 그 탭을 고름, 닫는 곳은 칸 전체를 닫음', () => {
  // 대화 정보 쪽(⋯ 메뉴의 파일·링크·대화 정보, 진행 단계·할 일 보기, AI 지침): showRight → 대화 정보 탭
  assert.match(app, /if \(closing\) return openSide\(null\);\n    if \(section\) setInfoFocus\(/);
  assert.match(app, /\n    openSide\('info'\);\n  \}/);
  // 내 AI 쪽("내 AI에게 묻기", 내 역할과 AI, 알림·내 차례·승인 보기): showAiPane·openSide('ai')
  assert.match(app, /if \(!wideRef\.current\) setThread\(null\);\n    openSide\('ai'\);\n  \}/);
  assert.match(app, /if \(ai\) \{ if \(!wideRef\.current\) setThread\(null\); openSide\('ai'\); \}/);
  assert.match(app, /return openSide\('ai'\); \} \/\/ 공유 전에/);
  // ⌘J: 내 AI 탭을 보고 있으면 칸을 닫고, 아니면 내 AI 탭
  assert.match(app, /openSide\(rightRef\.current\.ai \? null : 'ai'\);/);
  // × 는 어느 탭에서든 칸 전체를 닫음(포커스 칸·미리보기 칸)
  assert.equal((app.match(/onClose=\{\(\) => openSide\(null\)\}/g) || []).length, 3);
  assert.equal((app.match(/onClose=\{\(\) => setRoomTab\(id, null\)\}/g) || []).length, 3); // 탭 묶음 줄의 닫기 포함
  // 열고 닫기는 openSide 하나로만(두 값을 따로 바꾸면 '둘 다 열림'이 생김). 선언·openSide·대화가 바뀔 때 되살리기, 작업을 막 가져온 칸을 이어서 여는 것(S2A-83)만 예외예요.
  assert.equal((app.match(/setAiOpen\(/g) || []).length, 3);
  assert.equal((app.match(/setInfoOpen\(/g) || []).length, 3);
  assert.match(app, /if \(next\) \{ setAiOpen\(next === 'ai'\); setInfoOpen\(next === 'info'\); \}/);
});

test('스레드와 함께: 보조 패널은 탭 모양을 그대로 두고 칸 하나로 셈(나란히 놓을 자리가 모자라면 오래된 칸부터 닫음)', () => {
  assert.doesNotMatch(app, /!openThreadNow && showAi && showInfo/);
  assert.match(app, /open: panesForClosing\(\{ thread: !!openThreadNow, side: sideShown, peek: !!peekTab \}\)/);
  assert.match(app, /if \(list\.includes\('ai'\)\) openSide\(null\);/);
  // 탭을 바꿔도 연 시각은 그대로(칸을 연 때만 적음)
  assert.match(app, /if \(\(sideOpenNow && !was\.side\) \|\| \(peekOpenNow && !was\.peek\)\) paneOpenedAt\.current\.ai = Date\.now\(\); \/\/ 열리는 순간/);
});
