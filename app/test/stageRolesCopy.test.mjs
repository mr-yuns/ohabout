// 서버와 앱의 stageRoles 사본이 같은 입력에 같은 판정을 내는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as app from '../electron/stageRoles.mjs';
import * as server from '../../server/src/stageRoles.mjs';

const CASES = [
  [{ ai: 'none', agent: 'on', aiStatus: 'online' }, true],
  [{ ai: 'none', aiStatus: 'online' }, false], // 옛 구성원, 봇 꺼짐
  [{ ai: 'claude', aiStatus: 'online' }, true], // 옛 구성원, 봇 켜짐
  [{ ai: 'claude', agent: 'off', aiStatus: 'online' }, false],
  [{ ai: 'none', agent: 'on', aiStatus: 'online', disabled: true }, false],
  [{ ai: 'none', agent: 'on', aiStatus: 'offline' }, false],
];

test('both copies judge flowAble and agentOn the same', () => {
  for (const [m, able] of CASES) {
    assert.equal(app.flowAble(m), able, JSON.stringify(m));
    assert.equal(server.flowAble(m), able, JSON.stringify(m));
    assert.equal(app.agentOn(m), server.agentOn(m));
  }
  assert.equal(app.agentOn(null), false);
});

test('the two files stay identical', () => {
  assert.equal(readFileSync(new URL('../electron/stageRoles.mjs', import.meta.url), 'utf8'), readFileSync(new URL('../../server/src/stageRoles.mjs', import.meta.url), 'utf8'));
});
