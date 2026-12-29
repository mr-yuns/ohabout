// 에이전트 대화 화면 쪽 순수 계산: 생각 제목·diff 줄 번호·명령 꼬리·새 언어 문법 강조
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thinkingTitle, diffRows, toolMeta, durationLabel } from '../src/lib/aiParts.js';
import { highlight, langLabel } from '../src/lib/highlight.js';

test('생각 제목: 줄 하나가 통째로 굵은 글인 마지막 것', () => {
  assert.equal(thinkingTitle('**Reading files**\n\n본문\n\n**Planning the fix**\n\n- a'), 'Planning the fix');
  assert.equal(thinkingTitle('문장 안의 **굵은 글** 은 제목이 아님'), '');
  assert.equal(thinkingTitle(''), '');
});

test('diff 줄: 번호 머리가 있으면 옛·새 줄 번호, 첫 묶음이 1줄부터면 ⋯ 없음, 번호 없는 @@ 는 건너뛴 표시만', () => {
  const r = diffRows('@@ -1,2 +1,2 @@\n a\n-b\n+c\n@@ -9,1 +9,1 @@\n-x\n+y');
  assert.equal(r.numbered, true);
  assert.deepEqual(r.rows.map((x) => [x.kind, x.text, x.old, x.new]), [['ctx', 'a', 1, 1], ['del', 'b', 2, 0], ['add', 'c', 0, 2], ['hunk', '', 0, 0], ['del', 'x', 9, 0], ['add', 'y', 0, 9]]);
  const s = diffRows(' a\n-b\n@@\n+c\n… (3줄 더 있어요)');
  assert.equal(s.numbered, false);
  assert.deepEqual(s.rows.map((x) => x.kind), ['ctx', 'del', 'hunk', 'add', 'meta']);
});

test('명령 꼬리: 0이 아닌 종료 코드와 걸린 시간(하는 중이면 없음)', () => {
  assert.equal(toolMeta({ kind: 'tool', group: 'command', status: 'error', exit: 1, ms: 3200 }), '종료 1 · 3.2초');
  assert.equal(toolMeta({ kind: 'tool', group: 'command', status: 'done', exit: 0, ms: 61000 }), '1분 1초');
  assert.equal(toolMeta({ kind: 'tool', group: 'command', status: 'running', exit: 1 }), '');
  assert.equal(toolMeta({ kind: 'tool', group: 'read', status: 'done', ms: 5000 }), '', '읽기는 시간 없음');
  assert.equal(durationLabel(0), '');
});

test('문법 강조: diff·TOML·Dockerfile·Ruby·PHP·Kotlin', () => {
  const d = highlight('--- a/x\n@@ -1 +1 @@\n-a\n+b', 'diff');
  assert.deepEqual(d.map((t) => t.type), ['com', 'kw', 'del', 'ins']);
  assert.deepEqual(highlight('name = "x"\nok = true', 'toml').filter((t) => t.type).map((t) => [t.type, t.text]), [['prop', 'name'], ['str', '"x"'], ['prop', 'ok'], ['kw', 'true']]);
  assert.deepEqual(highlight('FROM node AS b', 'Dockerfile').filter((t) => t.type === 'kw').map((t) => t.text), ['FROM', 'AS']);
  assert.ok(highlight('def a; end', 'rb').some((t) => t.type === 'kw' && t.text === 'def'));
  assert.ok(highlight('<?php function a() {}', 'php').some((t) => t.type === 'kw' && t.text === 'function'));
  assert.ok(highlight('fun main() { val x = 1 }', 'kt').some((t) => t.type === 'kw' && t.text === 'val'));
  assert.equal(langLabel('kt'), 'Kotlin');
});

