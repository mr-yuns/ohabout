// ⌘+클릭으로 바로 글 고르기: "선택" 단추 없이 ⌘ 를 누른 채 글을 클릭하면 그 글을 고른 채 고르기 모드를 시작합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { messageActions } from '../src/lib/msgActions.js';

const msg = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');

test('⌘+클릭: 고르기 모드가 아니고 "선택"이 있는 글에서만, ⌘ 하나만 누른 왼쪽 클릭이면 고르기 시작', () => {
  assert.match(msg, /const cmdPickProps = !picking && menuOk && ctx\.onPickStart && acts\.list\.some\(\(a\) => a\.id === 'pick'\) \? \{/);
  assert.match(msg, /if \(!e\.metaKey \|\| e\.shiftKey \|\| e\.altKey \|\| e\.ctrlKey \|\| e\.button !== 0\) return;/);
  assert.match(msg, /e\.target\.closest\?\.\('input, textarea, \[contenteditable="true"\], \[contenteditable=""\]'\)/);
  assert.match(msg, /e\.preventDefault\(\); \/\/ ⌘\+클릭이 링크·단추를 누르지 않게\n\s+e\.stopPropagation\(\);\n\s+window\.getSelection\?\.\(\)\?\.removeAllRanges\(\);\n\s+ctx\.onPickStart\(m\);/);
  assert.match(msg, /\{\.\.\.pickProps\} \{\.\.\.cmdPickProps\}>/);
});

test('"선택" 단추 설명에 ⌘+클릭을 알림, 스레드 안에서는 선택 없음', () => {
  const pick = messageActions({ pickable: true }).list.find((a) => a.id === 'pick');
  assert.match(pick.tip, /⌘ 를 누른 채 메시지를 클릭해도 바로 선택돼요/);
  assert.equal(messageActions({ pickable: true, inThread: true }).list.some((a) => a.id === 'pick'), false);
});

test('글자가 긁히지 않게: ⌘ 로 시작할 때와 고르기 모드의 연달아 누르기·⌘·Shift 누르기는 글자 고르기를 막음', () => {
  assert.match(msg, /if \(e\.detail > 1 \|\| e\.metaKey \|\| e\.shiftKey\) e\.preventDefault\(\);/);
  assert.match(msg, /onMouseDown: \(e\) => \{\n\s+if \(!e\.metaKey \|\| e\.shiftKey \|\| e\.altKey \|\| e\.ctrlKey \|\| e\.button !== 0\) return;/);
});
