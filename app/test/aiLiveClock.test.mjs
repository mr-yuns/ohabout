// 일하는 중 시계의 글(사전 키)과 보기 방식 메뉴 항목의 역할
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('보기 방식 메뉴 항목은 여럿 중 하나를 고르는 메뉴 항목(menuitemradio)', () => {
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(ui, /radio \? 'menuitemradio' : 'menuitemcheckbox'/);
  assert.match(chat, /<MenuItem key=\{m\} radio checked=\{view === m\}/);
});

test('일하는 중 시계의 글은 사전 키로(label · time, 반짝 글씨 뒤의 · time)', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /t\('ai\.live\.after', \{ time \}\)/);
  assert.match(chat, /t\('ai\.live\.doing', \{ label, time \}\)/);
  assert.match(chat, /since > 0 && live\.parts\.length > 0 && <LiveClock key=\{live\.streamId\} since=\{since\} bare \/>/);
});
