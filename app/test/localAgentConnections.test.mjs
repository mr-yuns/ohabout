import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { detectLocalAgents, localAgentIds, readyLocalAgents } from '../electron/localAgentConnections.mjs';

test('새 계정에는 로컬 연결이 없고 확인되지 않은 종류는 설정에서 제외한다', () => {
  assert.deepEqual(localAgentIds(undefined), []);
  assert.deepEqual(localAgentIds(['codex', 'codex', 'unknown', 'claude']), ['claude', 'codex']);
});

test('지정된 연결만 확인하며 이미 로그인한 공급자만 반환한다', async () => {
  const probes = {
    claude: async () => ({ available: true, login: 'local' }),
    codex: async () => ({ available: true, login: 'needed' }),
  };
  assert.deepEqual(await readyLocalAgents(probes), ['claude']);
  assert.deepEqual(await readyLocalAgents(probes, ['codex']), []);
  assert.deepEqual(await readyLocalAgents({ ...probes, codex: async () => { throw new Error('unavailable'); } }), ['claude']);
});

test('처음 설정의 찾기: 연결하지 않은 에이전트도 설치·로그인을 살펴 보여 주고, 연결한 것은 그대로 둬요', async () => {
  // 새 계정: checkAi 는 연결하지 않은 것을 모두 available: false 로 돌려줘요(그대로 쓰면 "이 Mac 에서 찾지 못했어요").
  const check = { claude: { connected: false, available: false, login: 'disconnected' }, codex: { connected: true, available: true, login: 'local', path: '/x/codex' }, grok: { connected: false, available: false, login: 'disconnected' }, kiro: { connected: false, available: false, login: 'disconnected' } };
  const probes = {
    claude: async () => ({ available: true, login: 'local', path: '/x/claude' }),
    codex: async () => { throw new Error('연결한 것은 다시 살피지 않아요'); },
    grok: async () => ({ available: true, login: 'needed' }),
    kiro: async () => { throw new Error('boom'); },
  };
  const got = await detectLocalAgents(probes, check, ['claude', 'codex', 'grok', 'kiro']);
  assert.deepEqual(got, {
    claude: { connected: false, available: true, login: 'local' },
    codex: check.codex,
    grok: { connected: false, available: true, login: 'needed' },
    kiro: { connected: false, available: false, login: 'unknown' },
  });
  assert.equal(got.claude.path, undefined, '연결 전에는 경로를 화면에 보내지 않아요');
});

test('처음 설정의 에이전트 단계는 연결 전 찾기 통로(ai:detectLocal)를 써요', () => {
  const onboarding = readFileSync(new URL('../src/components/Onboarding.jsx', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(onboarding, /window\.room\.detectLocalAgents\(\)/);
  assert.doesNotMatch(onboarding, /window\.room\.checkAi\(/, '연결한 것만 사용 가능으로 알리는 checkAi 로는 새 계정이 아무것도 찾지 못해요');
  assert.match(preload, /detectLocalAgents: \(\) => call\('ai:detectLocal'\)/);
  assert.match(main, /handle\('ai:detectLocal'/);
});
