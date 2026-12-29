import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

test('설정 › 에이전트 › 기본값(PH-028): 기본 플랫폼 아래 글은 Mac 설정과 같은 한 줄', () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  const mac = readFileSync(new URL('../../app/src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  for (const s of [me, mac]) assert.match(s, /t\('settings\.agents\.platformDesc'\)/);
  assert.notEqual(ko('settings.agents.platformDesc'), 'settings.agents.platformDesc');
});

test('설정 › 에이전트 › 기본값(폰): 플랫폼 고르기는 Mac 과 같은 규칙(연결한 것 + 지금 고른 것)이고 줄마다 플랫폼 아이콘이 붙음', () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /const isOn = connectedInInfo\(Array\.isArray\(macAis\) \? macAis : null\)[\s\S]*sheetPlatformIds\(CHAT_PLATFORM_IDS, macAis, platform\)/);
  assert.match(me, /<Choice [\s\S]{0,120}lead=\{<AgentIcon/);
  assert.match(me, /<React\.Fragment key=\{r\.id\}>\s*<NavRow chevron=\{false\} static lead=\{<AgentIcon icon=\{agentIconOf\(r\.id\)\}/);
});
