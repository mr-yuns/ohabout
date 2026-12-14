// 대화방 길게 누르기 메뉴(자주 쓰는 반응 한 줄 + [+] 전체 이모지 시트), 첫 안내 한 번, 계정·비밀번호·폰 알림 안내가 소스에 이어져 있는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('메시지 메뉴: 맨 위는 반응 한 줄(7개 + [+]), 전체 이모지 판은 다른 시트, 그 아래 동작이 바로 이어져요', () => {
  const src = read('ui/RoomScreen.jsx');
  assert.match(src, /QUICK_EMOJI\.slice\(0, 7\)/);
  assert.match(src, /aria-label=\{t\('mobile\.room\.moreEmoji'\)\}/);
  assert.equal(ko('mobile.room.moreEmoji'), '이모지 더 보기');
  const menu = src.slice(src.indexOf('className="react-bar"'), src.indexOf("t('chat.report.message')}</SheetAction>"));
  assert.doesNotMatch(menu, /<EmojiPicker/, '메뉴 안에는 전체 이모지 판이 없어요');
  assert.match(src, /<Sheet open=\{active && !!moreReact\} onClose=\{\(\) => setMoreReact\(null\)\} title=\{t\('mobile\.room\.addEmoji'\)\}>/);
  assert.equal(ko('mobile.room.addEmoji'), '이모지 추가');
  assert.match(read('ui/room.css'), /\.react-bar \{ display: grid; grid-template-columns: repeat\(8,/);
});

test('길게 누르기 안내: 처음 내 글을 보낸 직후 한 번만, 해요체', () => {
  const src = read('ui/RoomScreen.jsx');
  assert.match(src, /localStorage\.getItem\(MENU_TIP_KEY\)/);
  assert.match(src, /toast\(t\('mobile\.room\.menuTip'\)\)/);
  assert.equal(ko('mobile.room.menuTip'), '길게 누르면 수정·삭제할 수 있어요.');
  assert.match(src, /await receiveSent\(out, item\.cid\);\n\s+tipMessageMenu\(toast, t\);/);
});

test('설정: 이름·직함 30자 표시, 비밀번호 최소 글자 안내, 폰 알림을 쓸 수 없으면 스위치를 꺼 둬요', () => {
  const src = read('ui/Me.jsx');
  assert.match(src, /label=\{t\('account\.profile\.name'\)\} hint=\{`\$\{name\.length\}\/30`\}><input value=\{name\} maxLength=\{30\}/);
  assert.match(src, /label=\{t\('mobile\.me\.titleOptional'\)\} hint=\{`\$\{title\.length\}\/30`\}><input value=\{title\} maxLength=\{30\}/);
  assert.match(src, /hint=\{min \? t\('mobile\.me\.pwMin', \{ min \}\) : undefined\}/);
  assert.equal(ko('mobile.me.titleOptional'), '직함(선택)');
  assert.equal(ko('mobile.me.pwMin', { min: 8 }), '8자 이상');
  assert.match(src, /const unavailable = state === 'off'/);
  assert.match(src, /<Switch checked=\{prefs\.enabled && !unavailable\} disabled=\{unavailable\}/);
});

test('홈 숫자 카드: 0개인 항목은 적지 않아요', () => {
  // Mac 홈과 같은 말(승인 N개)·같은 4장(PR-05), 0개면 '없어요' 글
  // 0개면 '없어요' 글, 있으면 종류별 수(waitTasksSub: 승인 N · 질문 N, Mac 과 같은 말), Mac 이 꺼져 있으면 '—'(U-101)
  assert.match(read('ui/Home.jsx'), /waitN \? waitTasksSub\(\{ approvals: [^}]+\}\) : t\('home\.board\.waitNone'\)/);
  assert.equal(ko('home.board.wait.approval', { n: 3 }), '승인 3개');
});

test('iOS keeps message text selectable except behind the open message action sheet', () => {
  const css = read('mobile.css');
  assert.match(css, /^\.msg-body \{[^}]*user-select: text;/m);
  assert.match(read('ui/RoomScreen.jsx'), /className="sheet-msg"/);
  assert.match(css, /body:has\(\.sheet-msg\) \.messages article\.msg \.msg-body \{ -webkit-user-select: none; user-select: none; \}/);
});
