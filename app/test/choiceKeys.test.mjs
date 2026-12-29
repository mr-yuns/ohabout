// 에이전트가 묻는 선택 카드: ⌘Enter(⌃Enter)로 키보드에서 답 보내기(2026-12-18 소유자 결정)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/dialogs/ChoiceDialog.jsx', import.meta.url), 'utf8');

const keysOf = () => src.slice(src.indexOf('const onKey = (e) => {'), src.indexOf("window.addEventListener('keydown', onKey, true)"));

test('선택 카드: 카드 안 어디서든 ⌘Enter·⌃Enter 로 다음·보내기(답이 있고 보내는 중이 아닐 때만, 조합 중 제외)', () => {
  const key = keysOf();
  assert.match(key, /if \(e\.isComposing \|\| e\.altKey \|\| e\.repeat\) return;/, '한글 조합 중·누르고 있는 키 제외');
  assert.match(key, /if \(e\.key === 'Enter' && \(e\.metaKey \|\| e\.ctrlKey\) && !e\.shiftKey\) \{/);
  assert.match(src, /can: !busy && !!answerOf\(q\)/);
  assert.match(key, /if \(c\.can && c\.take\(\) && c\.send\(\)\) c\.next\(\);/, '앞 요청·앞 질문에서 이어 누른 키는 받지 않음');
  // 입력칸에 쓰던 글이 있으면 그 글을 보내는 키라 듣지 않음
  assert.match(key, /if \(!inside && \(!home\?\.contains\(el\) \|\| String\(el\?\.value \?\? ''\)\.trim\(\)\)\) return;/);
  // 단추와 키가 같은 길(next)을 쓰고, 빠뜨린 질문이 있으면 보내지 않고 그 질문으로 감
  assert.match(src, /disabled=\{!answerOf\(q\) \|\| busy\} why=\{busy \? '' : t\('common\.need\.answer'\)\} onClick=\{async \(\) => next\(\)\}/);
  assert.match(src, /const next = \(\) => \{ if \(!last\) return go\(at \+ 1\); if \(ready\) return send\(\); return go\(qs\.findIndex\(\(x\) => !answerOf\(x\)\)\); \};/);
});
