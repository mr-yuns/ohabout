// 홈·봇 화면의 작은 고침(fix-review 14): 빈 방 미리보기 글, [새 작업], 옛 응답 버리기, roomTitle 이 그릴 때마다 바뀌지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomPreview } from '../src/lib/homeBoard.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('빈 방의 미리보기는 채널·다이렉트 메시지 모두 "아직 메시지가 없어요.", 머리 주석은 지금 배치', () => {
  assert.equal(roomPreview({ title: 'x', dm: {} }), '아직 메시지가 없어요.');
  assert.equal(roomPreview({ title: 'x' }), '아직 메시지가 없어요.');
  const lib = read('src/lib/homeBoard.js');
  assert.doesNotMatch(lib, /대화를 시작해 보세요|꼭 답해야 할 것만|에이전트\(한 줄 전체\)/);
});

test('에이전트 카드 빈 화면의 [새 작업]은 목록만 여는 게 아니라 새 작업을 시작해요(목록의 [새 작업]과 같은 newChat)', () => {
  const board = read('src/components/HomeBoard.jsx');
  assert.match(board, /최근 작업이 없어요\. <button type="button" className="link-btn" onClick=\{onNewAgent\}>새 작업<\/button>/);
  const app = read('src/App.jsx');
  assert.match(app, /function newBoardAgent\(\) \{\n\s+goHome\(\);\n\s+homeNewRef\.current\?\.\(\);/);
  assert.match(app, /onNewAgent=\{newBoardAgent\}/);
  assert.match(app, /<Home work=\{workCtl\} homeOpenRef=\{homeOpenRef\} homeNewRef=\{homeNewRef\}/);
  assert.match(read('src/components/Home.jsx'), /if \(homeNewRef\) homeNewRef\.current = \(\) => \{ void newChat\(\); \};/);
});

test('첫 개인 작업은 에이전트 연결을 확인한 뒤 [새 작업]과 같은 길로 시작 화면을 열고 선택을 완료로 세지 않아요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(i === 3\) \{ goHome\(\); setFirstTaskRequested\(true\); return; \}/);
  assert.match(app, /firstTaskRequested=\{firstTaskRequested\} onFirstTaskOpened=\{\(\) => setFirstTaskRequested\(false\)\}/);
  assert.match(read('src/components/Home.jsx'), /if \(!firstTaskRequested \|\| !check\) return;\s+onFirstTaskOpened\?\.\(\);\s+void newChat\(\);/);
});

test('봇 홈 탭 inbox 는 옛 응답을 버려요. App 의 roomTitle 은 방 목록이 바뀔 때만 새 함수', () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(fns\.rooms !== rooms \|\| fns\.archived !== archived\) \{/);
  assert.doesNotMatch(app, /\b(?:roomOk|svcRoomOk|okKey)\b/, '홈 서비스 봇 칸이 없어 워크스페이스 거르기도 없어요(r3)');
  const home = read('src/components/ServiceBotHome.jsx');
  assert.match(home, /const n = \+\+inboxRead\.current;/);
  assert.match(home, /if \(n === inboxRead\.current\) \{ setInbox\(items\); setInboxFailed\(false\); \}/);
});
