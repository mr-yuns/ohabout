import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { LOCAL_AGENTS, detectLocalAgents, localAgentIds, probeLocalAgents, readyLocalAgents } from '../electron/localAgentConnections.mjs';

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
  assert.match(onboarding, /window\.room\.detectLocalAgents\(ids\)/);
  const steps = onboarding.slice(onboarding.indexOf('const refreshCheck'), onboarding.indexOf('const canAll')).replace(/^.*\/\/ .*$/gm, ''); // 찾기·연결·줄 상태
  assert.match(steps, /const statusOf[^]*const startScan/);
  assert.doesNotMatch(steps, /checkAi|st\.linked/, '연결한 것만 사용 가능으로 알리는 checkAi 로는 새 계정이 아무것도 찾지 못해요');
  assert.match(preload, /detectLocalAgents: \(o\) => call\('ai:detectLocal', o\)/);
  assert.match(main, /handle\('ai:detectLocal'/);
});

test('연결하지 못한 까닭: 설치되지 않은 것(missing)을 로그인이 필요한 것과 나눠 알려요', async () => {
  const { probeLocalAgents } = await import('../electron/localAgentConnections.mjs');
  const probes = { claude: async () => ({ available: true, login: 'local' }), codex: async () => ({ available: true, login: 'needed' }), grok: async () => ({ available: false, login: 'missing' }), kiro: async () => { throw new Error('x'); } };
  assert.deepEqual(await probeLocalAgents(probes, ['claude', 'codex', 'grok', 'kiro']), { ready: ['claude'], missing: ['grok'] });
});

test('앱으로 돌아왔을 때의 조용한 찾기는 알려 준 것만 살피고, 연결한 것 다시 확인이나 세션 열기를 하지 않아요', async () => {
  const seen = [];
  const probe = (id) => async () => { seen.push(id); return { available: true, login: 'local' }; };
  const rows = await detectLocalAgents(Object.fromEntries(LOCAL_AGENTS.map((id) => [id, probe(id)])), {}, ['codex', '없는 것']);
  assert.deepEqual(seen, ['codex']);
  assert.deepEqual(rows, { codex: { connected: false, available: true, login: 'local' } });
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.slice(main.indexOf("handle('ai:detectLocal'"), main.indexOf('return found;', main.indexOf("handle('ai:detectLocal'")));
  assert.match(body, /const only = Array\.isArray\(o\) \? localAgentIds\(o\)\.filter\(\(id\) => !localAgentAllowed\(id\)\) : null;/);
  assert.match(body, /only \? await detectLocalAgents\(localAgentProbes, \{\}, only\) : await detectLocalAgents\(localAgentProbes, await checkAi\(true, \{ login \}\)\)/);
});

test('모두 연결: 살피기가 끝난 에이전트부터 하나씩 알리고, 가장 느린 것을 기다리지 않아요', async () => {
  let slow;
  const probes = {
    claude: () => new Promise((ok) => { slow = ok; }),
    codex: async () => ({ available: true, login: 'local' }),
    kiro: async () => ({ available: true, login: 'needed' }),
    grok: async () => { throw new Error('boom'); },
  };
  const told = [];
  const all = probeLocalAgents(probes, ['claude', 'codex', 'kiro', 'grok'], (id) => told.push(id));
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(told, ['codex'], '연결할 수 있는 것만');
  slow({ available: true, login: 'ok' });
  assert.deepEqual((await all).ready.sort(), ['claude', 'codex']);
  assert.deepEqual(told, ['codex', 'claude']);
});

test('[모두 연결]: 끝난 것부터 저장하고, 느린 것을 기다리는 동안 끊은 것은 되살리지 않아요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.slice(main.indexOf("handle('ai:connectLocal'"), main.indexOf("handle('ai:detectLocal'"));
  assert.match(body, /if \(!existing\.includes\(id\)\) store\.setScopedPrefs\(\{ localAgents: [^\n]+, id\]\) \}\);\n    if \([^\n]+\.includes\(id\)\) send\('ai:ready', id\);/);
  assert.match(body, /found = ready\.filter\(\(id\) => kept\.includes\(id\)\)/);
  assert.equal(body.match(/setScopedPrefs/g).length, 1);
});
