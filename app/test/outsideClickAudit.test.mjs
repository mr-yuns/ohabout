import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closeIntent, controlValue, fieldWatch, scratchField } from '../src/lib/modal.js';
import { listenForMenuDismissal, menuDismissedBy } from '../src/lib/menuNav.js';
import { stripNested } from '../src/lib/motion.js';
import { readKoSource } from './koSource.mjs';

// 창 바깥 누르기 전수 점검(2026-11-29)에서 찾은 결함이 다시 생기지 않게 합니다.
const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

// 시험용 가짜 요소: getAttribute·closest·isConnected 만 흉내 냅니다.
function el(tagName, { type = '', value = '', checked = false, attrs = {}, inside = [] } = {}) {
  const node = { tagName, type, value, checked, isConnected: true, attrs: { ...attrs } };
  node.getAttribute = (k) => (k in node.attrs ? node.attrs[k] : null);
  node.setAttribute = (k, v) => { node.attrs[k] = String(v); };
  // inside: 이 요소를 감싼 것들의 선택자(closest 가 맞추는 것)
  node.closest = (sel) => (sel.split(',').map((x) => x.trim()).some((x) => inside.includes(x)) ? {} : null);
  return node;
}
const box = (...children) => ({ querySelectorAll: () => children });

test('닫기 의도: onClose 가 없는(저장 중) 창은 아무 일 없이 지나가지 않고 흔들기', () => {
  assert.equal(closeIntent({ closable: false }), 'nudge');
  assert.equal(closeIntent({ closable: false, dirty: true }), 'nudge');
  assert.equal(closeIntent({ closable: true, dirty: false }), 'close');
});

test('상태로만 고르는 칸(라디오·스위치·Select)도 바꾸면 쓰던 내용으로 봄', () => {
  const radio = el('BUTTON', { attrs: { role: 'radio', 'aria-checked': 'true' } });
  const other = el('BUTTON', { attrs: { role: 'radio', 'aria-checked': 'false' } });
  const sw = el('BUTTON', { attrs: { role: 'switch', 'aria-checked': 'false' } });
  const select = el('BUTTON', { attrs: { 'data-value': '1h' } });
  const w = fieldWatch();
  w.noteAll(box(radio, other, sw, select)); // 사람이 처음 누르기 직전
  assert.equal(w.changed(), false);
  radio.setAttribute('aria-checked', 'false'); other.setAttribute('aria-checked', 'true');
  assert.equal(w.changed(), true);
  radio.setAttribute('aria-checked', 'true'); other.setAttribute('aria-checked', 'false');
  assert.equal(w.changed(), false); // 되돌리면 고친 것이 아님
  select.setAttribute('data-value', 'tomorrow');
  assert.equal(w.changed(), true);
  select.setAttribute('data-value', '1h');
  sw.setAttribute('aria-checked', 'true');
  assert.equal(w.changed(), true);
});

test('사람이 손대기 전에 프로그램이 채운 값(미리 고른 값·불러온 초안)은 고친 것으로 보지 않음', () => {
  const ai = el('BUTTON', { attrs: { role: 'radio', 'aria-checked': 'false' } });
  const note = el('TEXTAREA', { value: '' });
  const w = fieldWatch();
  ai.setAttribute('aria-checked', 'true'); // 확인 결과가 와서 창이 스스로 골라 둠
  note.value = '입력칸에서 넘어온 글';
  w.noteAll(box(ai, note)); // 그 뒤 첫 누르기
  assert.equal(w.changed(), false);
  note.value += ' 더 씀';
  assert.equal(w.changed(), true);
});

test('검색칸·보기만 바꾸는 칸은 쓰던 내용이 아님(검색어만 치고 바깥을 누르면 바로 닫힘)', () => {
  const people = el('INPUT', { type: 'text', attrs: { 'aria-label': '사람 검색' } });
  const search = el('INPUT', { type: 'search' });
  const adopt = el('INPUT', { type: 'text', attrs: { placeholder: '이름·폴더 검색' } });
  const inMenuSearch = el('INPUT', { type: 'text', inside: ['.menu-search'] });
  const mode = el('BUTTON', { attrs: { role: 'radio', 'aria-checked': 'true' }, inside: ['[data-scratch]'] });
  const title = el('INPUT', { type: 'text', attrs: { 'aria-label': '대화 이름' } });
  for (const f of [people, search, adopt, inMenuSearch, mode]) assert.equal(scratchField(f), true);
  assert.equal(scratchField(title), false);
  const w = fieldWatch();
  w.noteAll(box(people, search, adopt, inMenuSearch, mode, title));
  people.value = 'zz'; search.value = 'zz'; adopt.value = 'zz'; inMenuSearch.value = 'zz';
  mode.setAttribute('aria-checked', 'false');
  assert.equal(w.changed(), false);
  title.value = '새 이름';
  assert.equal(w.changed(), true);
});

test('겹쳐 뜬 칸(textOnly)은 글 쓰는 칸만 봄: 바로 저장되는 스위치·체크는 묻지 않음', () => {
  const sw = el('BUTTON', { attrs: { role: 'switch', 'aria-checked': 'false' } });
  const check = el('INPUT', { type: 'checkbox' });
  const task = el('INPUT', { type: 'text', value: '할 일' });
  const w = fieldWatch({ textOnly: true });
  w.noteAll(box(sw, check, task));
  sw.setAttribute('aria-checked', 'true'); check.checked = true;
  assert.equal(w.changed(), false);
  task.value = '할 일 고침';
  assert.equal(w.changed(), true);
});

test('칸 값 읽기: 파일·숨김 칸은 보지 않고, 체크·라디오는 checked', () => {
  assert.equal(controlValue(el('INPUT', { type: 'file' })), undefined);
  assert.equal(controlValue(el('INPUT', { type: 'hidden', value: 'x' })), undefined);
  assert.equal(controlValue(el('INPUT', { type: 'checkbox', checked: true })), 'true');
  assert.equal(controlValue(el('DIV')), undefined);
});

test('바깥 한 번 누르기는 맨 위 하나만: 메뉴를 닫은 mousedown 은 표시되어 아래 창·칸이 닫지 않음', () => {
  const root = new EventTarget();
  let closed = 0;
  const dispose = listenForMenuDismissal({ contains: () => false }, null, () => { closed += 1; }, root);
  const down = new Event('mousedown');
  root.dispatchEvent(down);
  assert.equal(closed, 1);
  assert.equal(menuDismissedBy(down), true);
  assert.equal(menuDismissedBy(new Event('mousedown')), false); // 다른 누르기는 표시 없음
  assert.equal(menuDismissedBy(undefined), false);
  dispose();
});

test('닫힐 때 복제본: 창 복제본에서 안에 겹쳐 뜬 창(닫을까요?)을 빼 같은 카드가 두 겹으로 남지 않음', () => {
  const removed = [];
  const inner = { remove: () => removed.push('inner') };
  const ghost = { querySelectorAll: (sel) => (sel === '.overlay' ? [inner] : []) };
  assert.equal(stripNested(ghost), ghost);
  assert.deepEqual(removed, ['inner']);
  assert.match(read('src/lib/motion.js'), /if \(kind === 'overlay'\) stripNested\(ghost\);/);
});

test('배경 누르기를 받는 곳(창·검색 팔레트·겹쳐 뜬 칸·좁은 목록)은 모두 메뉴를 먼저 닫음', () => {
  assert.match(read('src/ui.jsx'), /if \(!menuDismissedBy\(e\.nativeEvent\)\) tryClose\(\);/);
  assert.match(read('src/dialogs/SearchPalette.jsx'), /e\.target === e\.currentTarget && !menuDismissedBy\(e\.nativeEvent\)\) onClose\(\)/);
  assert.match(read('src/App.jsx'), /className="pane-scrim" onMouseDown=\{\(e\) => \{ e\.preventDefault\(\); closeInfoPane\(e\); \}\}/);
  const home = read('src/components/Home.jsx');
  assert.match(home, /className="solo-scrim" onMouseDown=\{\(e\) => \{ if \(!menuDismissedBy\(e\.nativeEvent\)\) setListOpen\(false\); \}\}/);
  assert.match(home, /if \(!menuDismissedBy\(e\.nativeEvent\)\) toggleInfo\(\);/);
});

test('[계속 쓰기]는 포커스를 첫 칸으로 옮기지 않음(묻기 전 칸으로 한 번만 돌아감)', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /onReject=\{\(\) => setAsking\(false\)\}/);
  assert.doesNotMatch(ui, /requestAnimationFrame\(\(\) => box\.current\?\.querySelector\('\[data-autofocus\], input, textarea'\)/);
});

test('창마다: 넓게 보기·사진 자르기·의견 창은 알맞게 알림(옛 맡기기 창은 3b에 없앰)', () => {
  assert.throws(() => read('src/components/AiTaskDialog.jsx'), /ENOENT/);
  assert.match(read('src/components/FlowPanel.jsx'), /size="plan-review" dirty=\{false\}/);
  assert.match(read('src/dialogs/PhotoCrop.jsx'), /dirty=\{zoom !== 1 \|\| pos\.x !== first\.current\.x \|\| pos\.y !== first\.current\.y\}/);
  assert.match(read('src/dialogs/FeedbackDialog.jsx'), /onClose=\{busy \? undefined : onClose\}/);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /<Seg scratch aria-label="초대 방식"/);
  assert.match(read('src/dialogs/WhatsNewDialog.jsx'), /<Select scratch size="sm" aria-label="버전"/);
});

test('Select 는 고른 값을 data-value 로 알려 창이 바뀐 값을 볼 수 있음', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /data-value=\{value === undefined \|\| value === null \? '' : String\(value\)\}/);
  assert.match(ui, /data-scratch=\{scratch \|\| undefined\}/);
});
