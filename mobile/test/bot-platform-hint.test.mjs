import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('설정 › 봇: 기본 플랫폼이 비어 있으면 Mac에서 에이전트를 연결할 때 정해진다는 안내를 덧붙임', () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /\$\{bot && !platform \? ' 아직 고르지 않았다면 Mac에서 에이전트를 연결할 때 자동으로 정해져요\.' : ''\}/);
});
