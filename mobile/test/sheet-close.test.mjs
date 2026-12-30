import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fieldWatch } from '@app/lib/modal.js';
import { ko } from './support/dict.mjs';

// 폰 앱의 시트도 Mac 앱의 창과 같은 규칙: 바깥을 누르면 닫히고, 쓰던 글이 있으면 먼저 묻습니다(2026-11-29 창 바깥 누르기 전수 점검).
const parts = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');

test('시트 바깥 누르기는 배경에서 누르고 배경에서 뗀 때만(시트 안에서 눌러 끌다 배경에서 떼면 닫지 않음)', () => {
  assert.match(parts, /onPointerDown=\{\(e\) => \{ backPress\.current = e\.target === e\.currentTarget; \}\}/);
  assert.match(parts, /const fromBack = backPress\.current && e\.target === e\.currentTarget;/);
  assert.match(parts, /if \(fromBack\) tryClose\(\);/);
  assert.doesNotMatch(parts, /role="presentation" onClick=\{onClose\}/);
});

test('바깥 누르기·손잡이 끌기·Esc·×(Android 뒤로 가기) 모두 tryClose(쓰던 글이 있으면 묻기)', () => {
  // 2026-12 움직임 2차: 손잡이·제목 줄(또는 맨 위 목록)을 끌어 70px 넘게 또는 빠르게 놓으면 tryClose(sheetShouldClose)
  assert.match(parts, /if \(e\.type === 'touchend' && sheetShouldClose\(s\.off - s\.drop, speed\)\) \{/);
  assert.match(parts, /ctl\.current\.tryClose\(\);/);
  assert.match(parts, /if \(asking\) keepWriting\(\);[^\n]*\n\s*else tryClose\(\);/);
  // 전수 검사 PH-019: × 가 onClose 를 바로 불러 쓰던 글이 묻지 않고 사라졌어요. 묻는 줄이 떠 있으면 Esc 처럼 그 물음만 닫아요.
  // 묻는 동안 × 는 닫지 않고 물음만 닫으니 화면 읽기 이름도 '계속 작성'(검토 지적)
  assert.match(parts, /className="sheet-cancel" data-close aria-label=\{look\.asking \? t\('mobile\.parts\.keepWriting'\) : t\('common\.close'\)\} onClick=\{asking \? keepWriting : tryClose\}/);
  assert.equal(ko('mobile.parts.keepWriting'), '계속 작성'); // Mac 앱의 묻는 창과 같은 말
  assert.equal(ko('mobile.parts.keepWriting'), ko('ui.keepWriting'));
  assert.match(css, /\.sheet-ask \{[^}]*text-align: start;/); // 시트 제목·확인 시트와 같은 왼쪽 선
  // × 는 화면 읽기 기능에는 늘 있고, 눈에는 화면을 거의 채우는 시트(full)에서만 보여요(2026-12 폰 개편 B0)
  assert.match(css, /\.sheet:not\(\.full\) \.sheet-cancel \{ position: absolute; width: 1px; height: 1px;/);
  assert.match(parts, /mobile\.parts\.discardQ/);
  assert.equal(ko('common.close'), '닫기');
  assert.equal(ko('mobile.parts.discardQ'), '닫으면 입력한 내용이 사라져요.');
  assert.match(parts, /<div key=\{`items\$\{turn\.current\}`\} className="sheet-items" hidden=\{look\.asking\} \{\.\.\.\(look\.onPull \? pull\.bind : \{\}\)\}>/);
  // .sheet-items 는 display:flex 라 hidden 만으로는 숨지 않습니다.
  assert.match(css, /\.sheet-items\[hidden\], \.sheet-footer\[hidden\] \{ display: none !important; \}/);
});

test('시트의 글 칸 지켜보기: 글을 고치면 묻고, 검색칸·바로 저장되는 스위치는 묻지 않음', () => {
  const el = (tagName, type, attrs = {}) => ({ tagName, type, value: '', checked: false, isConnected: true, getAttribute: (k) => attrs[k] ?? null, closest: () => null });
  const edit = el('TEXTAREA', '');
  const search = el('INPUT', 'search');
  const sw = el('INPUT', 'checkbox', { role: 'switch' });
  const w = fieldWatch({ textOnly: true });
  w.noteAll({ querySelectorAll: () => [edit, search, sw] });
  search.value = '찾는 말'; sw.checked = true;
  assert.equal(w.changed(), false);
  edit.value = '고친 메시지';
  assert.equal(w.changed(), true);
});
