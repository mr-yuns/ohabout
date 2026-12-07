import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closeIntent, fieldWatch } from '../src/lib/modal.js';
import { readKoSource } from './koSource.mjs';

// 창 닫기: 앱 안의 창은 바깥을 누르면 닫히고, 쓰던 내용이 있으면 먼저 묻고, 꼭 답해야 하는 창은 흔들어 알립니다.
test('닫기 의도: 엄격한 창은 흔들기, 쓰던 내용이 있으면 묻기, 아니면 바로 닫기', () => {
  assert.equal(closeIntent({}), 'close');
  assert.equal(closeIntent({ dirty: true }), 'ask');
  assert.equal(closeIntent({ strict: true, dirty: false }), 'nudge');
  assert.equal(closeIntent({ strict: true, dirty: true }), 'nudge');
});

test('입력칸 지켜보기: 처음 포커스 때 값과 달라졌을 때만 고친 것으로 봄(지운 칸은 빼고, 체크박스는 checked)', () => {
  const w = fieldWatch();
  const input = { tagName: 'INPUT', type: 'text', value: '처음', isConnected: true };
  const box = { tagName: 'INPUT', type: 'checkbox', checked: false, isConnected: true };
  const file = { tagName: 'INPUT', type: 'file', value: '', isConnected: true };
  const div = { tagName: 'DIV', isConnected: true };
  [input, box, file, div].forEach((el) => w.note(el));
  assert.equal(w.changed(), false);
  input.value = '고침';
  assert.equal(w.changed(), true);
  input.value = '처음';
  assert.equal(w.changed(), false); // 썼다가 되돌리면 고친 것이 아님
  box.checked = true;
  assert.equal(w.changed(), true);
  box.isConnected = false; // 화면에서 사라진 칸은 비교하지 않음
  assert.equal(w.changed(), false);
  w.note(input); // 두 번째 포커스는 처음 값을 바꾸지 않음
  input.value = '다시';
  assert.equal(w.changed(), true);
});

// 전수 점검(창 바깥 누르기)으로 바뀐 점: 배경 누르기는 창 안에서 연 메뉴가 떠 있으면 메뉴만 닫고(menuDismissedBy),
// 칸 지켜보기는 창 상자의 onFocus 대신 useFieldGuard(포커스 + 누르기·키 직전 적기)로 합니다.
test('Modal: 바깥 누르기·Esc 는 tryClose(엄격한 창 흔들기·쓰던 내용 묻기)로, 묻는 창은 [계속 쓰기]·[닫기]', () => {
  const ui = readKoSource(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /if \(e\.target !== e\.currentTarget\) return;\s*\/\/[^\n]*\n\s*e\.preventDefault\(\);\s*if \(!menuDismissedBy\(e\.nativeEvent\)\) tryClose\(\);/);
  assert.match(ui, /useEscape\(lockEscape && !lockOutside \? \(\) => \{\} : tryClose\);/);
  // 말씨 기준(docs/glossary.md): 글을 짓는 '쓰다' → '작성'
  assert.match(ui, /rejectLabel="계속 작성" approveLabel="닫기" danger/);
  assert.match(ui, /const fieldsChanged = useFieldGuard\(box\);/);
});

// 2026-11 사용자 보고: 내 AI 칸 카드의 [수정] 창이 칸 안에 갇혀 그려지고 바깥을 누르면 흔들렸습니다.
// 내 AI 칸(.pane-ai)에 움직임용 transform 이 걸려 position: fixed 배경이 그 칸 안에 갇혔기 때문입니다. 창은 늘 body 아래에 그립니다.
test('Modal 은 body 아래에 포털로 그림(transform 이 걸린 칸 안에서 열어도 화면 전체를 덮음). 서버 쪽 렌더에서는 그 자리에', () => {
  const ui = readKoSource(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  const modal = ui.slice(ui.indexOf('export function Modal('), ui.indexOf('export function FullPage('));
  assert.match(modal, /return typeof document !== 'undefined' && document\.body \? createPortal\(node, document\.body\) : node;/);
});
