// ACP 고를 목록 미리 받기(연결하는 순간·앱을 켤 때, Orca 방식): 버릴 세션을 빈 폴더에서 열어 목록만 받고, 프롬프트는 보내지 않으며,
// 권한은 모두 거절하고, 끝나면 세션을 닫고 프로세스를 끝냅니다. 가짜 ACP 에이전트(test/fixtures/fake-acp-agent.mjs)로 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { createAcpCatalog } from '../electron/ai/acpCatalog.mjs';
import { acpModels } from '../electron/ai/acpOptions.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));

test('목록 미리 받기: 빈 폴더에서 세션만 열고(프롬프트 없음), 응답 뒤에 오는 모델까지 받아 기억한 뒤 세션을 닫음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-probe-'));
  const empty = mkdtempSync(join(tmpdir(), 'acp-empty-'));
  const logFile = join(dir, 'log.jsonl');
  const catalog = createAcpCatalog({ file: join(dir, 'acp-settings.json') });
  let spawnedIn = '';
  const pool = new AcpPool({
    onSettings: (agent, settings) => catalog.take(agent, settings),
    spawnAgent: (_a, cwd) => { spawnedIn = cwd; return spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_SHAPE: 'kiro', FAKE_ACP_LOG: logFile, FAKE_ACP_ASK_ON_NEW: '1' }, stdio: ['pipe', 'pipe', 'pipe'] }); },
  });
  assert.equal(catalog.get('kiro').state, 'none');
  const r = await pool.probe({ agent: 'kiro', cwd: empty });
  assert.equal(spawnedIn, empty, '빈 폴더에서 엶');
  assert.ok(acpModels(r.settings).length > 0, 'Kiro 처럼 응답 뒤 갱신으로 오는 모델까지 받음');
  assert.equal(catalog.get('kiro').state, 'saved');
  assert.ok(acpModels(catalog.get('kiro').settings).length > 0, '기억한 목록에 모델이 있음');
  assert.equal(pool.map.size, 0, '프로세스를 닫음');
  const log = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const methods = log.map((x) => x.method).filter(Boolean);
  assert.ok(methods.includes('session/new'));
  assert.ok(!methods.includes('session/prompt'), '프롬프트를 보내지 않음(사용량 없음)');
  assert.ok(methods.includes('session/close'), '버릴 세션을 닫음');
  assert.deepEqual(log.find((x) => x.answered)?.answered?.outcome, { outcome: 'selected', optionId: 'no' }, '권한은 거절');
  assert.deepEqual(log.find((x) => x.clientCapabilities)?.clientCapabilities?.elicitation, { form: {} }, '입력 요청(폼) 지원을 알림');
  assert.deepEqual(readdirSync(empty), [], '빈 폴더에 아무것도 남기지 않음');
});

test('목록 미리 받기 실패: 로그인이 필요하면 로그인 안내로 실패하고 프로세스를 남기지 않음', async () => {
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_AUTH: '1' }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  await assert.rejects(() => pool.probe({ agent: 'kiro', cwd: tmpdir() }), (e) => e.friendly && /로그인/.test(e.message));
  assert.equal(pool.map.size, 0);
});

test('메인: 연결할 때·켤 때 미리 받고, 화면에 받는 중·실패를 알리며 [다시 받기] 통로가 있음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /for \(const id of found\.filter\(\(x\) => isAcpPlatform\(x\) && !existing\.includes\(x\)\)\) \{ acpWarmed\.add\(id\); void probeAcp\(id, \{ force: true \}\)/);
  assert.match(main, /if \(owner\) warmAcpCatalogs\(result\);/);
  assert.match(main, /await acpPool\.probe\(\{ agent: ai, cwd: dir, signal: AbortSignal\.timeout\(60e3\) \}\)/);
  assert.match(main, /handle\('ai:acpProbe'/);
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(readFileSync(new URL('../src/components/AiOptionsPanel.jsx', import.meta.url), 'utf8'), /info\.probe\?\.state === 'loading'/);
  assert.match(chat, /window\.room\.aiAcpProbe\(ai\)/);
});
