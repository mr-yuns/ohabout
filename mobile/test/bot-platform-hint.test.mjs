import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

test('설정 › 에이전트 › 기본값(PH-028, 예전 설정 › 봇): 기본 플랫폼이 비어 있으면 Mac에서 에이전트를 연결할 때 정해진다는 안내를 덧붙임', () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /t\('mobile\.me\.platformFooter', \{ unset: !!\(bot && !platform\) \}\)/);
  assert.ok(ko('mobile.me.platformFooter', { unset: true }).endsWith(' 아직 고르지 않았다면 Mac에서 에이전트를 연결할 때 자동으로 정해져요.'));
  assert.ok(!ko('mobile.me.platformFooter', { unset: false }).includes('아직 고르지 않았다면'));
});

test('설정 › 에이전트 › 기본값(폰): 플랫폼 고르기는 Mac 과 같은 규칙(연결한 것 + 지금 고른 것)이고 줄마다 플랫폼 아이콘이 붙음', () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /const isOn = connectedInInfo\(Array\.isArray\(macAis\) \? macAis : null\)[\s\S]*sheetPlatformIds\(CHAT_PLATFORM_IDS, macAis, platform\)/);
  assert.match(me, /<Choice [^>]*lead=\{<AgentIcon/);
  assert.match(me, /<React\.Fragment key=\{r\.id\}>\s*<NavRow chevron=\{false\} static lead=\{<AgentIcon icon=\{agentIconOf\(r\.id\)\}/);
});
