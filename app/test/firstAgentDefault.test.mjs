// 처음 연결한 대화용 에이전트를 기본 플랫폼으로 정하는 규칙(electron/localAgentConnections.mjs firstDefaultPick)과 홈 첫 안내 조건
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firstDefaultPick } from '../electron/localAgentConnections.mjs';
import { cleanPrefs, defaultAiOf } from '../electron/ipcGuard.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { needsAgentConnect } from '../src/lib/homeBoard.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('처음 연결하고 기본 AI·봇 플랫폼이 모두 비어 있으면 연결한 에이전트로 정함', () => {
  assert.equal(firstDefaultPick({ found: ['claude'] }), 'claude');
  assert.equal(firstDefaultPick({ found: ['codex'], existing: [] }), 'codex');
});

test('여럿을 한꺼번에 연결하면 플랫폼 순서의 첫 대화용 에이전트', () => {
  const [a, b] = CHAT_PLATFORM_IDS;
  assert.equal(firstDefaultPick({ found: [b, a] }), a);
  assert.equal(firstDefaultPick({ found: ['claude', 'codex'] }), 'claude');
});

test('이미 고른 값은 덮지 않음(기본 AI·봇 플랫폼 중 하나라도 있거나 사용 안 함을 골랐을 때)', () => {
  assert.equal(firstDefaultPick({ found: ['claude'], defaultAi: 'codex' }), '');
  assert.equal(firstDefaultPick({ found: ['claude'], defaultAi: 'none' }), '');
  assert.equal(firstDefaultPick({ found: ['claude'], botPlatform: 'codex' }), '');
  assert.equal(firstDefaultPick({ found: ['claude'], botPlatform: 'none' }), '');
});

test('이미 대화용 에이전트를 연결해 둔 계정은 다시 정하지 않고, 연결한 것이 없으면 정할 것도 없음', () => {
  assert.equal(firstDefaultPick({ found: ['codex'], existing: ['claude'] }), '');
  assert.equal(firstDefaultPick({ found: [] }), '');
  assert.equal(firstDefaultPick({}), '');
});

test("처음 설정의 '나중에 선택하기'는 '사용 안 함'이 아니라 '아직 정하지 않음': 비워 두고, 나중에 첫 에이전트를 연결하면 그것이 정해져요", () => {
  assert.deepEqual(cleanPrefs({ defaultAi: '' }), { defaultAi: '' });
  assert.deepEqual(cleanPrefs({ defaultAi: 'none' }), { defaultAi: 'none' });
  assert.deepEqual(cleanPrefs({ defaultAi: '모르는 것' }), {});
  assert.equal(defaultAiOf({ defaultAi: '' }), '');
  assert.equal(firstDefaultPick({ found: ['codex'], defaultAi: defaultAiOf({ defaultAi: '' }), botPlatform: '' }), 'codex');
  const ob = read('src/components/Onboarding.jsx');
  assert.match(ob, /const setPlat = async \(id\) => \{[^]*?api\('PUT', '\/api\/me\/bot', \{ platform: id \}\); onPrefs\?\.\(\{ defaultAi: id \}\); \}/);
  assert.match(ob, /onClick=\{\(\) => setPlat\(''\)\}/);
  assert.match(read('electron/main.mjs'), /defaultAi: !preferredAi \|\| localAgentAllowed\(preferredAi\) \? preferredAi : 'none'/, '화면에도 정하지 않은 것과 사용 안 함을 나눠 알려요(새 채널을 "정했음"으로 적지 않게)');
});

test('홈 첫 안내: 확인이 끝났고 연결한 에이전트가 없을 때만', () => {
  assert.equal(needsAgentConnect(null), false);
  assert.equal(needsAgentConnect({}), true);
  assert.equal(needsAgentConnect({ claude: { connected: false }, codex: { connected: false } }), true);
  assert.equal(needsAgentConnect({ claude: { connected: true }, codex: { connected: false } }), false);
});

test('연결 처리기는 비어 있을 때만 서버 봇 플랫폼과 기본 AI 를 정하고 알림을 보냄', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /const \{ bot \} = await secureConn\.api\('GET', '\/api\/me\/bot'\);\n  const picked = firstDefaultPick\(\{ found, existing, defaultAi, botPlatform: bot\?\.platform \|\| '' \}\);/);
  assert.match(main, /await secureConn\.api\('PUT', '\/api\/me\/bot', \{ platform: picked \}\);/);
  assert.match(main, /send\('ai:defaultSet', \{ ai: picked, label: platformName\(picked\) \}\);/);
  assert.match(read('src/App.jsx'), /기본 플랫폼을 \{with\} 정했어요\./);
  // 연결 권유는 홈 에이전트 칸 안 한 곳(맨 위 띠 없음)
  const board = read('src/components/HomeBoard.jsx');
  assert.match(board, /onConnectAgents && needsAgentConnect\(check\)\s*\? <div className="board-empty">연결된 에이전트가 없어요\. <button type="button" className="link-btn" onClick=\{onConnectAgents\}>에이전트 연결<\/button><\/div>/);
  assert.doesNotMatch(board, /board-connect/);
});
