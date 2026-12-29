// 없앤 기능(API 키로 연결한 LLM)이 이 Mac 에 남긴 자료 정리(electron/retiredLlm.mjs): 앱 데이터 폴더 한 번 지우기와 config.json 값 지우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanRetiredLlmConfig, wipeRetiredLlmData } from '../electron/retiredLlm.mjs';

const HASH = 'a'.repeat(64);

function userData(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-retired-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text = 'x') => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
  // 지울 것: 공급자 키·MCP 설정·폴더 없는 대화(지금 이름과 예전 이름)
  put('llm-providers/keys.bin', 'HDL1:{"llm-1":"sk-secret"}');
  put('llm-providers/org-keys.bin', 'HDL1:{"org-1":"sk-org"}');
  put('llm-providers/providers.json', '[]');
  put('llm-providers/llm-0000000a.key', 'sealed');
  put(`llm-mcp/${HASH}/7/servers.bin`, 'token');
  put('solo-llm/scope/7/key.bin', 'k');
  put('solo-internal/scope/7/session-1.bin', 's');
  put(`gateway-mcp/${HASH}/7/servers.bin`, 'old');
  // 남길 것: 다른 보관소·로그인 열쇠·모양이 다른 "-mcp" 폴더
  put('session-key.bin', 'HDL1:login');
  put('chats/s/7/key.bin', 'HDL1:chat');
  put('solo/abc-7.json', '{}');
  put('config.json', '{}');
  put('other-mcp/readme.txt', 'not a store');
  return dir;
}

test('처음 켤 때 공급자 키·MCP 설정·폴더 없는 대화 폴더를 지우고 표시 파일을 남긴다', (t) => {
  const dir = userData(t);
  const removed = wipeRetiredLlmData(dir);
  assert.deepEqual(removed.sort(), ['gateway-mcp', 'llm-mcp', 'llm-providers', 'solo-internal', 'solo-llm']);
  for (const gone of ['llm-providers', 'llm-mcp', 'solo-llm', 'solo-internal', 'gateway-mcp']) assert.equal(existsSync(join(dir, gone)), false, gone);
  // 다른 보관소와 로그인 열쇠, servers.bin 모양이 아닌 "-mcp" 폴더는 그대로
  for (const kept of ['session-key.bin', 'chats/s/7/key.bin', 'solo/abc-7.json', 'config.json', 'other-mcp/readme.txt']) assert.ok(existsSync(join(dir, kept)), kept);
  assert.equal(readFileSync(join(dir, 'llm-removed'), 'utf8'), '1\n');
});

test('표시 파일이 있으면 다시 지우지 않는다(한 번만)', (t) => {
  const dir = userData(t);
  wipeRetiredLlmData(dir);
  mkdirSync(join(dir, 'llm-providers'));
  writeFileSync(join(dir, 'llm-providers', 'keys.bin'), 'new');
  assert.equal(wipeRetiredLlmData(dir), null);
  assert.ok(existsSync(join(dir, 'llm-providers', 'keys.bin')));
});

test('지울 것이 없는 새 설치도 표시 파일만 남긴다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-retired-empty-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(wipeRetiredLlmData(dir), []);
  assert.ok(existsSync(join(dir, 'llm-removed')));
  assert.equal(wipeRetiredLlmData(''), null);
});

test('정리는 macOS 키체인을 건드리지 않는다(Electron safeStorage 를 쓰지 않음)', () => {
  const src = readFileSync(new URL('../electron/retiredLlm.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from 'electron'|safeStorage|keytar|security delete/);
  // 메인 프로세스: 두 번 실행 막기 잠금을 잡은 뒤, 보관소(홈 세션 정보)를 열기 전에 지웁니다.
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const wipe = main.indexOf('wipeRetiredLlmData(app.getPath(\'userData\'))');
  assert.ok(wipe > main.indexOf('app.requestSingleInstanceLock()'));
  assert.ok(wipe < main.indexOf('new SoloStore('));
});

test('config.json: 모든 범위의 기본 AI llm 은 안 씀으로, 모델·회사 공용 연결·방별 폴더와 동의는 지운다', () => {
  const data = {
    prefs: { defaultAi: 'llm', llmModel: 'llm-1/gpt', orgAgentConnections: ['org-1'], models: { claude: 'opus', llm: 'x' }, aiOptions: { claude: { effort: 'high' }, llm: { model: 'x' } }, theme: 'dark' },
    prefsByScope: {
      a: { defaultAi: 'internal', internalModel: 'm' },
      b: { defaultAi: 'claude', llmModel: 'llm-2/q' },
    },
    rooms: {
      s1: {
        1: { folder: '/w', llmFolder: '/p', llmAutoConsent: { model: 'x' }, llmAutoFolder: '/p', llmAutoWithoutFolder: true, aiOptions: { llm: { model: 'x' }, codex: { approval: 'auto' } } },
        2: { internalFolder: '/old', internalAutoFolder: '/old', internalAutoWithoutFolder: false },
      },
    },
  };
  assert.equal(cleanRetiredLlmConfig(data), true);
  assert.deepEqual(data.prefs, { defaultAi: 'none', models: { claude: 'opus' }, aiOptions: { claude: { effort: 'high' } }, theme: 'dark' });
  assert.deepEqual(data.prefsByScope, { a: { defaultAi: 'none' }, b: { defaultAi: 'claude' } });
  assert.deepEqual(data.rooms.s1[1], { folder: '/w', aiOptions: { codex: { approval: 'auto' } } });
  assert.deepEqual(data.rooms.s1[2], {});
  // 두 번째부터는 바꿀 것이 없음(저장하지 않음)
  assert.equal(cleanRetiredLlmConfig(data), false);
  assert.equal(cleanRetiredLlmConfig(null), false);
  assert.equal(cleanRetiredLlmConfig({ prefs: { defaultAi: 'codex' } }), false);
});
