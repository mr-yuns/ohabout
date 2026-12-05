import assert from 'node:assert/strict';
import test from 'node:test';
import { localAgentIds, readyLocalAgents } from '../electron/localAgentConnections.mjs';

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
